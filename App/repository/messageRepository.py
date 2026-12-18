# App/repository/messageRepository.py
"""
Data Access Layer (Repository) for `messages` (Branching Chat Tree).

Supports:
- Full async CRUD with partial updates (`_UNSET` sentinel)
- Strict `user_id` ownership join (`Conversation.user_id`) + cross-user access (`user_id=None`) for Sole Admin
- Soft delete (idempotent already-deleted guard) + Hard delete + Restore + Trash listing
- DeepSeek / ChatGPT tree branching (`get_conversation_tree`, `get_active_branch`,
  `get_recent_branch_messages`, `get_siblings`, `create_edited_branch`, `create_regenerated_branch`)
- Convenience delegates to `MessageToolCallRepository` & `MessageCitationRepository`
"""

from datetime import datetime, timezone
from typing import Any, Dict, List, Optional, Sequence
import uuid

from sqlalchemy import and_, asc, desc, func, select
from sqlalchemy.ext.asyncio import AsyncSession
from sqlalchemy.orm import selectinload

from App.api.databases.Chat import Conversation, Message, Project, UsageLedger
from App.repository.messageCitationRepository import MessageCitationRepository
from App.repository.messageToolCallRepository import MessageToolCallRepository

_UNSET: Any = object()


def _utcnow() -> datetime:
    return datetime.now(timezone.utc)


class MessageRepository:
    """Full CRUD, soft/hard delete & tree-branching repository for `messages`."""

    def __init__(self, db: AsyncSession):
        self.db = db
        self._tool_calls = MessageToolCallRepository(db)
        self._citations = MessageCitationRepository(db)

    async def _get_owned_conversation(
        self,
        conversation_id: str,
        user_id: Optional[int] = None,
        include_deleted: bool = False,
    ) -> Optional[Conversation]:
        conditions = [Conversation.id == conversation_id]
        if user_id is not None:
            conditions.append(Conversation.user_id == user_id)
        if not include_deleted:
            conditions.append(Conversation.is_deleted == False)
        stmt = select(Conversation).where(and_(*conditions))
        return (await self.db.execute(stmt)).scalars().first()

    # ---------- Core CRUD ----------

    async def create_message(
        self,
        conversation_id: str,
        role: str,
        content: str,
        user_id: Optional[int] = None,
        parent_message_id: Optional[str] = None,
        model_used: Optional[str] = None,
        status: str = "completed",
        finish_reason: Optional[str] = None,
        prompt_tokens: int = 0,
        completion_tokens: int = 0,
        latency_ms: Optional[int] = None,
        user_feedback: Optional[int] = None,
        message_id: Optional[str] = None,
    ) -> Optional[Message]:
        """Insert a message into an active conversation (validates optional parent belongs to same chat)."""
        conv = await self._get_owned_conversation(
            conversation_id, user_id=user_id, include_deleted=False
        )
        if not conv:
            return None

        if parent_message_id is not None:
            parent_check = await self.db.execute(
                select(Message.id).where(
                    and_(
                        Message.id == parent_message_id,
                        Message.conversation_id == conversation_id,
                        Message.is_deleted == False,
                    )
                )
            )
            if parent_check.scalar_one_or_none() is None:
                return None

        msg = Message(
            id=message_id or str(uuid.uuid4()),
            conversation_id=conversation_id,
            parent_message_id=parent_message_id,
            role=str(role).strip()[:32],
            content=content,
            model_used=model_used,
            status=str(status or "completed")[:32],
            finish_reason=finish_reason,
            prompt_tokens=max(0, int(prompt_tokens or 0)),
            completion_tokens=max(0, int(completion_tokens or 0)),
            latency_ms=latency_ms,
            user_feedback=user_feedback,
        )
        self.db.add(msg)
        conv.updated_at = _utcnow()
        await self.db.flush()
        await self.db.refresh(msg)
        return msg

    async def get_by_id(
        self,
        message_id: str,
        user_id: Optional[int] = None,
        include_relations: bool = True,
        include_deleted: bool = False,
    ) -> Optional[Message]:
        conditions = [Message.id == message_id]
        if user_id is not None:
            conditions.append(Conversation.user_id == user_id)
        if not include_deleted:
            conditions.append(Message.is_deleted == False)
            conditions.append(Conversation.is_deleted == False)

        stmt = (
            select(Message)
            .join(Conversation, Message.conversation_id == Conversation.id)
            .where(and_(*conditions))
        )
        if include_relations:
            stmt = stmt.options(
                selectinload(Message.tool_calls),
                selectinload(Message.citations),
            )
        return (await self.db.execute(stmt)).scalars().first()

    async def list_messages(
        self,
        conversation_id: str,
        user_id: Optional[int] = None,
        role: Optional[str] = None,
        status: Optional[str] = None,
        include_relations: bool = True,
        include_deleted: bool = False,
        skip: int = 0,
        limit: int = 100,
    ) -> List[Message]:
        if not await self._get_owned_conversation(
            conversation_id, user_id=user_id, include_deleted=include_deleted
        ):
            return []

        conditions = [Message.conversation_id == conversation_id]
        if not include_deleted:
            conditions.append(Message.is_deleted == False)
        if role:
            conditions.append(Message.role == role)
        if status:
            conditions.append(Message.status == status)

        stmt = (
            select(Message)
            .where(and_(*conditions))
            .order_by(asc(Message.created_at), asc(Message.id))
            .offset(skip)
            .limit(limit)
        )
        if include_relations:
            stmt = stmt.options(
                selectinload(Message.tool_calls),
                selectinload(Message.citations),
            )
        result = await self.db.execute(stmt)
        return list(result.scalars().all())

    async def count_messages(
        self,
        conversation_id: str,
        user_id: Optional[int] = None,
        include_deleted: bool = False,
    ) -> int:
        if not await self._get_owned_conversation(
            conversation_id, user_id=user_id, include_deleted=include_deleted
        ):
            return 0
        conditions = [Message.conversation_id == conversation_id]
        if not include_deleted:
            conditions.append(Message.is_deleted == False)
        stmt = select(func.count(Message.id)).where(and_(*conditions))
        result = await self.db.execute(stmt)
        return int(result.scalar() or 0)

    async def list_deleted_messages(
        self,
        conversation_id: str,
        user_id: Optional[int] = None,
        skip: int = 0,
        limit: int = 50,
    ) -> List[Message]:
        if not await self._get_owned_conversation(
            conversation_id, user_id=user_id, include_deleted=True
        ):
            return []
        stmt = (
            select(Message)
            .where(
                and_(
                    Message.conversation_id == conversation_id,
                    Message.is_deleted == True,
                )
            )
            .order_by(desc(Message.deleted_at))
            .offset(skip)
            .limit(limit)
        )
        result = await self.db.execute(stmt)
        return list(result.scalars().all())

    async def update_message(
        self,
        message_id: str,
        user_id: Optional[int] = None,
        content: Any = _UNSET,
        status: Any = _UNSET,
        finish_reason: Any = _UNSET,
        model_used: Any = _UNSET,
        prompt_tokens: Any = _UNSET,
        completion_tokens: Any = _UNSET,
        latency_ms: Any = _UNSET,
        user_feedback: Any = _UNSET,
    ) -> Optional[Message]:
        """Partial update on an active message (e.g. streaming -> completed/cancelled/failed)."""
        msg = await self.get_by_id(
            message_id, user_id=user_id, include_relations=False, include_deleted=False
        )
        if not msg:
            return None

        if content is not _UNSET and content is not None:
            msg.content = content
        if status is not _UNSET and status is not None:
            msg.status = str(status)[:32]
        if finish_reason is not _UNSET:
            msg.finish_reason = finish_reason
        if model_used is not _UNSET:
            msg.model_used = model_used
        if prompt_tokens is not _UNSET and prompt_tokens is not None:
            msg.prompt_tokens = max(0, int(prompt_tokens))
        if completion_tokens is not _UNSET and completion_tokens is not None:
            msg.completion_tokens = max(0, int(completion_tokens))
        if latency_ms is not _UNSET:
            msg.latency_ms = latency_ms
        if user_feedback is not _UNSET:
            msg.user_feedback = user_feedback

        await self.db.flush()
        await self.db.refresh(msg)
        return msg

    async def set_feedback(
        self,
        message_id: str,
        feedback: Optional[int],
        user_id: Optional[int] = None,
    ) -> Optional[Message]:
        """Set thumbs up (`1`), thumbs down (`-1`), or clear (`None`)."""
        if feedback is not None and feedback not in (-1, 1):
            raise ValueError("user_feedback must be -1, 1, or None")
        return await self.update_message(
            message_id, user_id=user_id, user_feedback=feedback
        )

    async def delete_message(
        self,
        message_id: str,
        user_id: Optional[int] = None,
        soft_delete: bool = True,
    ) -> bool:
        """
        Soft or hard delete a message.
        - `soft_delete=True`: idempotent (returns False if already soft-deleted).
        - `soft_delete=False`: permanent delete (cascades tool_calls & citations).
        """
        msg = await self.get_by_id(
            message_id, user_id=user_id, include_relations=False, include_deleted=True
        )
        if not msg:
            return False

        if soft_delete:
            if msg.is_deleted:
                return False
            msg.is_deleted = True
            msg.deleted_at = _utcnow()
            await self.db.flush()
        else:
            await self.db.delete(msg)
            await self.db.flush()
        return True

    async def restore_message(
        self, message_id: str, user_id: Optional[int] = None
    ) -> Optional[Message]:
        """Restore a soft-deleted message (requires parent conversation to be active)."""
        conditions = [
            Message.id == message_id,
            Conversation.is_deleted == False,
            Message.is_deleted == True,
        ]
        if user_id is not None:
            conditions.append(Conversation.user_id == user_id)

        stmt = (
            select(Message)
            .join(Conversation, Message.conversation_id == Conversation.id)
            .where(and_(*conditions))
        )
        msg = (await self.db.execute(stmt)).scalars().first()
        if not msg:
            return None
        msg.is_deleted = False
        msg.deleted_at = None
        await self.db.flush()
        await self.db.refresh(msg)
        return msg

    # ---------- Tree Branching (DeepSeek / ChatGPT Edit & Regenerate) ----------

    async def get_conversation_tree(
        self,
        conversation_id: str,
        user_id: Optional[int] = None,
        include_relations: bool = True,
        include_deleted: bool = False,
    ) -> List[Message]:
        if not await self._get_owned_conversation(
            conversation_id, user_id=user_id, include_deleted=include_deleted
        ):
            return []

        conditions = [Message.conversation_id == conversation_id]
        if not include_deleted:
            conditions.append(Message.is_deleted == False)

        stmt = (
            select(Message)
            .where(and_(*conditions))
            .order_by(asc(Message.created_at), asc(Message.id))
        )
        if include_relations:
            stmt = stmt.options(
                selectinload(Message.tool_calls),
                selectinload(Message.citations),
            )
        result = await self.db.execute(stmt)
        return list(result.scalars().all())

    async def get_active_branch(
        self,
        conversation_id: str,
        user_id: Optional[int] = None,
        leaf_message_id: Optional[str] = None,
        include_relations: bool = True,
    ) -> List[Message]:
        """Reconstruct linear root -> leaf path excluding soft-deleted nodes."""
        all_msgs = await self.get_conversation_tree(
            conversation_id,
            user_id=user_id,
            include_relations=include_relations,
            include_deleted=False,
        )
        if not all_msgs:
            return []

        by_id = {m.id: m for m in all_msgs}
        if leaf_message_id is not None:
            leaf = by_id.get(leaf_message_id)
            if leaf is None:
                return []
        else:
            leaf = all_msgs[-1]

        path: List[Message] = []
        visited = set()
        curr: Optional[Message] = leaf
        while curr is not None and curr.id not in visited:
            visited.add(curr.id)
            path.append(curr)
            curr = by_id.get(curr.parent_message_id) if curr.parent_message_id else None

        path.reverse()
        return path

    async def get_recent_branch_messages(
        self,
        conversation_id: str,
        user_id: Optional[int] = None,
        limit: int = 10,
        leaf_message_id: Optional[str] = None,
        include_relations: bool = False,
    ) -> List[Message]:
        branch = await self.get_active_branch(
            conversation_id=conversation_id,
            user_id=user_id,
            leaf_message_id=leaf_message_id,
            include_relations=include_relations,
        )
        if limit <= 0:
            return []
        return branch[-limit:]

    async def get_siblings(
        self, message_id: str, user_id: Optional[int] = None
    ) -> List[Message]:
        """Return active sibling versions sharing the same `parent_message_id` (`< 1 / 3 >`)."""
        msg = await self.get_by_id(
            message_id, user_id=user_id, include_relations=False, include_deleted=False
        )
        if not msg:
            return []

        parent_cond = (
            Message.parent_message_id.is_(None)
            if msg.parent_message_id is None
            else Message.parent_message_id == msg.parent_message_id
        )
        stmt = (
            select(Message)
            .where(
                and_(
                    Message.conversation_id == msg.conversation_id,
                    Message.is_deleted == False,
                    parent_cond,
                )
            )
            .order_by(asc(Message.created_at), asc(Message.id))
        )
        result = await self.db.execute(stmt)
        return list(result.scalars().all())

    async def create_edited_branch(
        self,
        original_message_id: str,
        new_content: str,
        user_id: Optional[int] = None,
    ) -> Optional[Message]:
        orig = await self.get_by_id(
            original_message_id,
            user_id=user_id,
            include_relations=False,
            include_deleted=False,
        )
        if not orig:
            return None
        return await self.create_message(
            conversation_id=orig.conversation_id,
            user_id=user_id,
            role=orig.role,
            content=new_content,
            parent_message_id=orig.parent_message_id,
            model_used=orig.model_used,
            status="completed",
        )

    async def create_regenerated_branch(
        self,
        original_assistant_message_id: str,
        user_id: Optional[int] = None,
        content: str = "",
        model_used: Optional[str] = None,
        status: str = "streaming",
    ) -> Optional[Message]:
        orig = await self.get_by_id(
            original_assistant_message_id,
            user_id=user_id,
            include_relations=False,
            include_deleted=False,
        )
        if not orig:
            return None
        return await self.create_message(
            conversation_id=orig.conversation_id,
            user_id=user_id,
            role="assistant",
            content=content,
            parent_message_id=orig.parent_message_id,
            model_used=model_used or orig.model_used,
            status=status,
        )

    # ---------- Convenience Delegates for Tool Calls & Citations ----------

    async def add_tool_call(
        self,
        message_id: str,
        user_id: Optional[int],
        step_index: int,
        tool_name: str,
        arguments: Dict[str, Any],
        observation: Optional[str] = None,
        status: str = "success",
        duration_ms: Optional[float] = None,
        tool_call_id: Optional[str] = None,
    ):
        return await self._tool_calls.create_tool_call(
            message_id=message_id,
            step_index=step_index,
            tool_name=tool_name,
            arguments=arguments,
            observation=observation,
            status=status,
            duration_ms=duration_ms,
            user_id=user_id,
            tool_call_id=tool_call_id,
        )

    async def add_tool_calls_bulk(
        self,
        message_id: str,
        user_id: Optional[int],
        tool_calls: Sequence[Dict[str, Any]],
    ):
        return await self._tool_calls.create_tool_calls_bulk(
            message_id=message_id, tool_calls=tool_calls, user_id=user_id
        )

    async def get_tool_calls_for_message(
        self, message_id: str, user_id: Optional[int] = None
    ):
        return await self._tool_calls.list_for_message(message_id, user_id=user_id)

    async def update_tool_call(
        self,
        tool_call_id: str,
        user_id: Optional[int] = None,
        observation: Any = _UNSET,
        status: Any = _UNSET,
        duration_ms: Any = _UNSET,
    ):
        return await self._tool_calls.update_tool_call(
            tool_call_id=tool_call_id,
            user_id=user_id,
            observation=observation,
            status=status,
            duration_ms=duration_ms,
        )

    async def delete_tool_calls_for_message(
        self, message_id: str, user_id: Optional[int] = None
    ) -> int:
        return await self._tool_calls.delete_for_message(message_id, user_id=user_id)

    async def add_citation(
        self,
        message_id: str,
        user_id: Optional[int],
        citation_index: int,
        source_type: str,
        title: str,
        url_or_path: str,
        snippet: Optional[str] = None,
        citation_id: Optional[str] = None,
    ):
        return await self._citations.create_citation(
            message_id=message_id,
            citation_index=citation_index,
            source_type=source_type,
            title=title,
            url_or_path=url_or_path,
            snippet=snippet,
            user_id=user_id,
            citation_id=citation_id,
        )

    async def add_citations_bulk(
        self,
        message_id: str,
        user_id: Optional[int],
        citations: Sequence[Dict[str, Any]],
    ):
        return await self._citations.create_citations_bulk(
            message_id=message_id, citations=citations, user_id=user_id
        )

    async def get_citations_for_message(
        self, message_id: str, user_id: Optional[int] = None
    ):
        return await self._citations.list_for_message(message_id, user_id=user_id)

    async def delete_citations_for_message(
        self, message_id: str, user_id: Optional[int] = None
    ) -> int:
        return await self._citations.delete_for_message(message_id, user_id=user_id)

    async def replace_citations_for_message(
        self,
        message_id: str,
        user_id: Optional[int],
        citations: Sequence[Dict[str, Any]],
    ):
        return await self._citations.replace_for_message(
            message_id=message_id, citations=citations, user_id=user_id
        )

    async def get_hierarchy_data(
        self,
        *,
        user_id: Optional[int] = None,
        project_id: Optional[str] = None,
        conversation_id: Optional[str] = None,
        role: Optional[str] = None,
        status: Optional[str] = None,
        include_deleted: bool = False,
    ) -> tuple[List[Project], List[Conversation], List[Message], Dict[str, List[UsageLedger]]]:
        """
        Fetch projects, conversations, messages (with tool_calls & citations), and usage_ledger
        rows scoped by optional user_id / project_id / conversation_id / role / status.
        Used to construct `{user_id: {project_id: {conversation_id: {message_id: {...}}}}}`.
        """
        # 1. Projects (only when not narrowed to a single conversation_id)
        proj_conds = []
        if user_id is not None:
            proj_conds.append(Project.user_id == user_id)
        if project_id is not None:
            proj_conds.append(Project.id == project_id)
        if not include_deleted:
            proj_conds.append(Project.is_deleted == False)

        projects: List[Project] = []
        if conversation_id is None:
            proj_stmt = select(Project).order_by(asc(Project.created_at))
            if proj_conds:
                proj_stmt = proj_stmt.where(and_(*proj_conds))
            projects = list((await self.db.execute(proj_stmt)).scalars().all())

        # 2. Conversations
        conv_conds = []
        if user_id is not None:
            conv_conds.append(Conversation.user_id == user_id)
        if project_id is not None:
            conv_conds.append(Conversation.project_id == project_id)
        if conversation_id is not None:
            conv_conds.append(Conversation.id == conversation_id)
        if not include_deleted:
            conv_conds.append(Conversation.is_deleted == False)

        conv_stmt = select(Conversation).order_by(asc(Conversation.created_at))
        if conv_conds:
            conv_stmt = conv_stmt.where(and_(*conv_conds))
        conversations = list((await self.db.execute(conv_stmt)).scalars().all())

        if not conversations:
            return projects, [], [], {}

        conv_ids = [c.id for c in conversations]

        # 3. Messages with eager-loaded tool_calls & citations
        msg_conds = [Message.conversation_id.in_(conv_ids)]
        if role is not None:
            msg_conds.append(Message.role == role)
        if status is not None:
            msg_conds.append(Message.status == status)
        if not include_deleted:
            msg_conds.append(Message.is_deleted == False)

        msg_stmt = (
            select(Message)
            .where(and_(*msg_conds))
            .options(
                selectinload(Message.tool_calls),
                selectinload(Message.citations),
            )
            .order_by(asc(Message.created_at))
        )
        messages = list((await self.db.execute(msg_stmt)).scalars().all())

        # 4. UsageLedger rows linked to those messages
        usage_by_msg: Dict[str, List[UsageLedger]] = {}
        if messages:
            msg_ids = [m.id for m in messages]
            usage_stmt = (
                select(UsageLedger)
                .where(UsageLedger.message_id.in_(msg_ids))
                .order_by(asc(UsageLedger.created_at))
            )
            for u in (await self.db.execute(usage_stmt)).scalars().all():
                if u.message_id:
                    usage_by_msg.setdefault(u.message_id, []).append(u)

        return projects, conversations, messages, usage_by_msg
