# App/services/chat_persistence_service.py
"""
ChatGPT-style Auto-Persistence Orchestration Service for LLM Chat Endpoints:
  - POST /app/v1/chat/completions
  - POST /app/v1/chat/completions/upload
  - POST /app/v1/chat/completions/code

Responsibilities (without touching any LLM / Orchestrator / RAG / Vision / AST logic):
  1. `prepare_turn(...)`:
     - On 1st message (no existing conversation_id/session_id):
       * Resolves optional `project_id` OR auto-creates/reuses user's `"Default Project"`.
       * Auto-creates a new `Conversation` under that project with title derived from first prompt.
     - On follow-up messages (same `conversation_id` or `session_id`):
       * Verifies ownership (owner or Sole Admin) and continues inside the EXACT same
         `conversation_id` and `project_id`!
       * Auto-chains `parent_message_id` from the latest active message on the branch.
     - Persists the user's `Message` (`role="user"`) immediately and returns `ChatTurnContext`.
  2. `finalize_turn(...)`:
     - Opens a fresh `AsyncSessionLocal` (safe for both JSON and long-running SSE streams!)
     - Atomically persists the assistant `Message`, `MessageToolCall`s, `MessageCitation`s,
       and `UsageLedger` entry via `ChatRepository.save_assistant_turn(...)`.
"""

from dataclasses import dataclass
import re
import time
from typing import Any, Callable, Dict, List, Optional, Sequence
import uuid

from sqlalchemy.ext.asyncio import AsyncSession

from App.api.dependencies.permissions import is_real_admin
from App.api.dependencies.sqlite_connector import AsyncSessionLocal
from App.core.LoggingInit import get_core_logger
from App.core.exceptions import (
    ConversationNotFoundError,
    InvalidResourceIdError,
    MessageNotFoundError,
    PermissionDeniedError,
    ProjectNotFoundError,
)
from App.repository.chatRepository import ChatRepository

logger = get_core_logger(__name__)

DEFAULT_PROJECT_NAME = "Default Project"
_WS_RE = re.compile(r"\s+")


def _clean_optional_str(val: Optional[str]) -> Optional[str]:
    if val is None:
        return None
    s = str(val).strip()
    if not s or s.lower() in ("string", "null", "none"):
        return None
    return s


def _try_parse_uuid(val: Optional[str]) -> Optional[str]:
    if not val:
        return None
    try:
        return str(uuid.UUID(val.strip()))
    except (ValueError, TypeError, AttributeError):
        return None


def _derive_conversation_title(user_text: str) -> str:
    cleaned = _WS_RE.sub(" ", (user_text or "").strip())
    if not cleaned:
        return "New Chat"
    if len(cleaned) <= 60:
        return cleaned
    return cleaned[:57].rstrip() + "..."


def _normalize_tool_calls(
    agent_trace: Optional[Sequence[Dict[str, Any]]],
    client_tool_calls: Optional[Sequence[Dict[str, Any]]] = None,
) -> List[Dict[str, Any]]:
    rows: List[Dict[str, Any]] = []
    if agent_trace:
        for idx, step in enumerate(agent_trace, start=1):
            if not isinstance(step, dict):
                continue
            tool_name = str(step.get("tool") or step.get("tool_name") or "tool")[:128]
            args = step.get("arguments") or step.get("args") or {}
            if not isinstance(args, dict):
                args = {"raw": args}
            obs = step.get("observation") or step.get("observation_preview")
            status = str(step.get("status") or "success")
            if status not in ("success", "error"):
                status = "success"
            rows.append({
                "step_index": int(step.get("step") or step.get("step_index") or idx),
                "tool_name": tool_name,
                "arguments": args,
                "observation": str(obs) if obs is not None else None,
                "status": status,
                "duration_ms": step.get("duration_ms"),
            })
    elif client_tool_calls:
        for idx, tc in enumerate(client_tool_calls, start=1):
            if not isinstance(tc, dict):
                continue
            fn = tc.get("function") if isinstance(tc.get("function"), dict) else tc
            t_name = str(fn.get("name") or "client_tool")[:128]
            raw_args = fn.get("arguments") or {}
            if isinstance(raw_args, str):
                import json
                try:
                    parsed = json.loads(raw_args)
                    args = parsed if isinstance(parsed, dict) else {"raw": parsed}
                except Exception:
                    args = {"raw": raw_args}
            elif isinstance(raw_args, dict):
                args = raw_args
            else:
                args = {"raw": str(raw_args)}
            rows.append({
                "step_index": idx,
                "tool_name": t_name,
                "arguments": args,
                "observation": None,
                "status": "success",
                "duration_ms": None,
            })
    return rows


def _normalize_citations(citations: Optional[Sequence[Any]]) -> List[Dict[str, Any]]:
    rows: List[Dict[str, Any]] = []
    if not citations:
        return rows
    for idx, c in enumerate(citations, start=1):
        if hasattr(c, "model_dump"):
            item = c.model_dump()
        elif isinstance(c, dict):
            item = c
        else:
            continue
        raw_type = str(item.get("source_type") or "web").lower()
        if raw_type == "rag":
            raw_type = "document"
        if raw_type not in ("web", "document", "image", "code"):
            raw_type = "document"
        rows.append({
            "citation_index": int(item.get("index") or item.get("citation_index") or idx),
            "source_type": raw_type,
            "title": str(item.get("title") or "Source")[:512],
            "url_or_path": str(item.get("url_or_path") or item.get("url") or ""),
            "snippet": item.get("snippet"),
        })
    return rows


@dataclass
class ChatTurnContext:
    user_id: int
    tenant_user_id: str
    project_id: str
    project_custom_instructions: Optional[str]
    conversation_id: str
    user_message_id: str
    is_new_project: bool
    is_new_conversation: bool
    started_at: float


class ChatPersistenceService:
    """Auto-creates/continues Project -> Conversation -> Messages -> ToolCalls/Citations/Usage."""

    def __init__(
        self,
        db: AsyncSession,
        session_factory: Callable[[], AsyncSession] = AsyncSessionLocal,
    ):
        self.db = db
        self.repo = ChatRepository(db)
        self.session_factory = session_factory

    async def _get_or_create_default_project(self, user_id: int) -> tuple[Any, bool]:
        existing = await self.repo.projects.get_by_name_ci(
            user_id=user_id, name=DEFAULT_PROJECT_NAME, include_deleted=False
        )
        if existing:
            return existing, False
        created = await self.repo.projects.create_project(
            user_id=user_id,
            name=DEFAULT_PROJECT_NAME,
            custom_instructions=None,
        )
        return created, True

    async def prepare_turn(
        self,
        *,
        current_user: Dict[str, Any],
        model_name: str,
        user_text: str,
        project_id: Optional[str] = None,
        conversation_id: Optional[str] = None,
        session_id: Optional[str] = None,
        parent_message_id: Optional[str] = None,
        parent_message_id_explicit: bool = False,
    ) -> ChatTurnContext:
        """
        Resolve or auto-create Project + Conversation and persist the user's Message.
        Commits immediately so streaming responses never lose the pre-turn state.
        """
        started_at = time.perf_counter()
        caller_uid = int(current_user["id"])
        caller_is_admin = is_real_admin(current_user)

        clean_proj_id = _clean_optional_str(project_id)
        clean_conv_id = _clean_optional_str(conversation_id)
        clean_sess_id = _clean_optional_str(session_id)
        clean_parent_id = _clean_optional_str(parent_message_id)

        is_new_project = False
        is_new_conversation = False
        conv = None
        project = None

        # 1. Check if continuing an existing conversation (via conversation_id or session_id)
        lookup_cid = clean_conv_id or clean_sess_id
        if lookup_cid:
            parsed_cid = _try_parse_uuid(lookup_cid)
            if clean_conv_id and not parsed_cid:
                raise InvalidResourceIdError(
                    f"Invalid conversation_id '{clean_conv_id}': must be a valid UUID"
                )
            if parsed_cid:
                existing_conv = await self.repo.conversations.get_by_id(
                    parsed_cid, user_id=None, include_project=True, include_deleted=False
                )
                if existing_conv:
                    if existing_conv.user_id != caller_uid and not caller_is_admin:
                        raise PermissionDeniedError(
                            "You cannot continue another user's conversation."
                        )
                    conv = existing_conv
                    project = existing_conv.project
                elif clean_conv_id:
                    raise ConversationNotFoundError(
                        f"Conversation '{parsed_cid}' not found"
                    )

        # 2. If continuing an existing conversation without a project, ensure one exists
        owner_uid = conv.user_id if conv is not None else caller_uid
        if project is None:
            if clean_proj_id:
                parsed_pid = _try_parse_uuid(clean_proj_id)
                if not parsed_pid:
                    raise InvalidResourceIdError(
                        f"Invalid project_id '{clean_proj_id}': must be a valid UUID"
                    )
                found_proj = await self.repo.projects.get_by_id(
                    parsed_pid, user_id=None, include_deleted=False
                )
                if not found_proj:
                    raise ProjectNotFoundError(f"Project '{parsed_pid}' not found")
                if found_proj.user_id != owner_uid and not caller_is_admin:
                    raise PermissionDeniedError(
                        "You cannot attach another user's project."
                    )
                project = found_proj
            else:
                project, is_new_project = await self._get_or_create_default_project(
                    owner_uid
                )

            if conv is not None and conv.project_id is None:
                await self.repo.conversations.update_conversation(
                    conv.id, user_id=owner_uid, project_id=project.id
                )

        # 3. Auto-create Conversation on 1st message
        if conv is None:
            conv = await self.repo.conversations.create_conversation(
                user_id=owner_uid,
                default_model=model_name,
                title=_derive_conversation_title(user_text),
                project_id=project.id,
            )
            is_new_conversation = True

        # 4. Resolve parent_message_id (explicit or latest active message on branch)
        resolved_parent_id: Optional[str] = None
        if clean_parent_id:
            parsed_parent = _try_parse_uuid(clean_parent_id)
            if not parsed_parent:
                raise InvalidResourceIdError(
                    f"Invalid parent_message_id '{clean_parent_id}': must be a valid UUID"
                )
            parent_msg = await self.repo.messages.get_by_id(
                parsed_parent,
                user_id=owner_uid,
                include_relations=False,
                include_deleted=False,
            )
            if not parent_msg or parent_msg.conversation_id != conv.id:
                raise MessageNotFoundError(
                    f"Parent message '{parsed_parent}' not found in conversation '{conv.id}'"
                )
            resolved_parent_id = parent_msg.id
        elif not is_new_conversation and not parent_message_id_explicit:
            recent = await self.repo.messages.get_recent_branch_messages(
                conversation_id=conv.id,
                user_id=owner_uid,
                limit=1,
                include_relations=False,
            )
            if recent:
                resolved_parent_id = recent[-1].id

        # 5. Save User Message
        safe_user_content = (user_text or "").strip() or "(empty message)"
        user_msg = await self.repo.messages.create_message(
            conversation_id=conv.id,
            role="user",
            content=safe_user_content,
            user_id=owner_uid,
            parent_message_id=resolved_parent_id,
            model_used=model_name,
            status="completed",
        )

        # Flush & commit pre-turn state immediately (safe for StreamingResponse!)
        await self.db.commit()

        return ChatTurnContext(
            user_id=owner_uid,
            tenant_user_id=str(owner_uid),
            project_id=project.id,
            project_custom_instructions=project.custom_instructions,
            conversation_id=conv.id,
            user_message_id=user_msg.id,
            is_new_project=is_new_project,
            is_new_conversation=is_new_conversation,
            started_at=started_at,
        )

    async def finalize_turn(
        self,
        *,
        turn_ctx: ChatTurnContext,
        content: Optional[str],
        model_used: str,
        request_id: str,
        finish_reason: Optional[str] = "stop",
        status: str = "completed",
        usage: Optional[Dict[str, Any]] = None,
        agent_trace: Optional[Sequence[Dict[str, Any]]] = None,
        citations: Optional[Sequence[Any]] = None,
        tool_calls_out: Optional[Sequence[Dict[str, Any]]] = None,
    ) -> Optional[str]:
        """
        Persist assistant Message + ToolCalls + Citations + UsageLedger atomically
        using a fresh AsyncSession (works identically for JSON & SSE streaming).
        """
        latency_ms = max(0, int((time.perf_counter() - turn_ctx.started_at) * 1000))
        u = usage or {}
        prompt_tokens = max(0, int(u.get("prompt_tokens") or 0))
        completion_tokens = max(0, int(u.get("completion_tokens") or 0))
        safe_content = content if (content is not None and content != "") else (
            "[tool_calls]" if tool_calls_out else ""
        )

        norm_tools = _normalize_tool_calls(agent_trace, tool_calls_out)
        norm_cits = _normalize_citations(citations)

        try:
            async with self.session_factory() as session:
                chat_repo = ChatRepository(session)
                msg = await chat_repo.save_assistant_turn(
                    conversation_id=turn_ctx.conversation_id,
                    user_id=turn_ctx.user_id,
                    content=safe_content,
                    model_used=model_used,
                    request_id=request_id,
                    parent_message_id=turn_ctx.user_message_id,
                    status=status,
                    finish_reason=finish_reason,
                    prompt_tokens=prompt_tokens,
                    completion_tokens=completion_tokens,
                    latency_ms=latency_ms,
                    tool_calls=norm_tools or None,
                    citations=norm_cits or None,
                )
                await session.commit()
                return msg.id if msg else None
        except Exception as exc:
            logger.error(
                f"Failed to persist assistant turn for conversation={turn_ctx.conversation_id}: {exc}"
            )
            return None
