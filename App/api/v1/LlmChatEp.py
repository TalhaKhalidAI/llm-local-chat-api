from typing import Any
from App.services.llm_service import LlmService, get_llm_service, llm_service
from App.repository.llmRepository import llmChatRepo
from App.core.orchestrator import (
    ChatOrchestrator,
    deduplicate_citations,
    detect_upload_kind,
    strip_leaked_tool_calls,
    strip_ungrounded_citations,
)
from App.api.dependencies.auth import decode_jwt, get_admin_user, get_current_active_user
from App.api.dependencies.permissions import (
    has_effective_permission,
    is_real_admin,
    require_permission,
)
from App.models.Permissions import Permission
from App.services.chat_persistence_service import ChatPersistenceService
from App.core.exceptions import (
    FileTooLargeError,
    ImageTooLargeError,
    InvalidCollectionError,
    InvalidFileError,
    InvalidImageError,
    MissingRequestFieldError,
    ModelNotLoadedError,
    PermissionDeniedError,
    VisionModelLoadError,
    VisionModelNotFoundError,
    VisionModelNotLoadedError,
)
from fastapi import APIRouter, Request, Depends, Query, Path as FastAPIPath, File, Form, UploadFile
from sqlalchemy.ext.asyncio import AsyncSession
from App.api.dependencies.sqlite_connector import get_db
from App.repository.chatRepository import ChatRepository
from App.repository.userRepository import UserRepository
from App.models.L import ChatChoice, ChatMessage, ChatRequest, ChatResponse
from App.core.settings import settings
from fastapi.responses import Response, StreamingResponse
from uuid import uuid4
import asyncio
import time
import json
import logging
from langchain_text_splitters import RecursiveCharacterTextSplitter

logger = logging.getLogger(__name__)

llmRouter = APIRouter(tags=["LLM Chat Model"])
text_splitter = RecursiveCharacterTextSplitter(
    chunk_size=2000,      # Max chars per chunk
    chunk_overlap=200,    # Overlap to maintain context
    separators=[
        "\n\n",          # Split on paragraphs first
        "\n",            # Then new lines
        ". ",            # Then sentences
        ",",             # Then clauses
        " ",             # Then words
        ""               # Finally characters
    ],
    length_function=len,
)
# ============================================
# Repository / Service / Orchestrator Singletons
# ============================================
# Share the exact same underlying llm_repo engine across LlmService, ChatOrchestrator, and VisionDescriberTool
_repo = llm_service.repo

def get_repo() -> LlmService:
    """Dependency to get the LLM Service instance."""
    return llm_service

_orchestrator = ChatOrchestrator(llm=llm_service.repo)

def get_orchestrator() -> ChatOrchestrator:
    """Dependency to get the orchestrator instance."""
    return _orchestrator

def split_large_messages(messages, splitter, max_chunk_size: int = 4000) -> str:
    """
    Build prompt from messages with automatic splitting of large content.
    Supports both ChatMessage objects and plain dicts.
    """
    prompt = ""
    
    for msg in messages:
        role = msg["role"] if isinstance(msg, dict) else msg.role
        raw_content = msg["content"] if isinstance(msg, dict) else msg.content
        content = raw_content if isinstance(raw_content, str) else json.dumps(raw_content)
        
        # Check if content needs splitting
        if len(content) > max_chunk_size:
            logger.info(f"📝 Splitting {role} message: {len(content)} chars -> chunks")
            chunks = splitter.split_text(content)
            
            # Add each chunk with part numbering
            for i, chunk in enumerate(chunks):
                part_label = f" (Part {i+1}/{len(chunks)})" if len(chunks) > 1 else ""
                
                if role == "system":
                    prompt += f"[SYSTEM]{part_label} {chunk}\n"
                elif role == "user":
                    prompt += f"[USER]{part_label} {chunk}\n"
                elif role == "assistant":
                    prompt += f"[ASSISTANT]{part_label} {chunk}\n"
            
            logger.info(f"✅ Split into {len(chunks)} chunks")
        else:
            # Normal content - no splitting needed
            if role == "system":
                prompt += f"[SYSTEM] {content}\n"
            elif role == "user":
                prompt += f"[USER] {content}\n"
            elif role == "assistant":
                prompt += f"[ASSISTANT] {content}\n"
    
    prompt += "[ASSISTANT] "
    return prompt

def _inject_tools_into_messages(
    messages: list[dict],
    tools: list[dict] | None,
    tool_choice: str | dict | None,
) -> list[dict]:
    """Inject OpenAI tool definitions cleanly if tools are requested and tool_choice != 'none'."""
    if not tools or tool_choice == "none":
        return messages
    tool_defs = json.dumps(tools, indent=2)
    forced_hint = ""
    if tool_choice == "required":
        forced_hint = "You MUST call one of the available tools and output ONLY the JSON object.\n"
    elif isinstance(tool_choice, dict):
        fn_name = (tool_choice.get("function") or {}).get("name") or tool_choice.get("name")
        if fn_name:
            forced_hint = f"You MUST call the tool '{fn_name}' and output ONLY the JSON object.\n"

    tool_instruction = (
        "[TOOL CALLING INSTRUCTIONS]:\n"
        "You have access to external tools/functions listed below. "
        "Whenever a tool can fulfill the user's request (such as fetching live data, weather, calculations, or actions), "
        "do NOT guess or fabricate the answer in prose — respond ONLY with a raw JSON object in this exact format:\n"
        '{"name": "<tool_name>", "arguments": {<key>: <value>}}\n'
        f"{forced_hint}\n"
        f"Available tools:\n{tool_defs}"
    )
    out = [dict(m) for m in messages]
    if out and out[0].get("role") == "system":
        out[0]["content"] = f"{out[0]['content']}\n\n{tool_instruction}".strip()
    else:
        out.insert(0, {"role": "system", "content": tool_instruction})
    return out


def _extract_tool_calls(content: str, tools: list[dict] | None) -> list[dict] | None:
    """Parse JSON tool call output (even if wrapped in markdown fences, <tool_call> tags, or brief prose) into OpenAI `tool_calls` format."""
    if not tools or not content:
        return None
    tool_names = {
        (t.get("function", {}) if isinstance(t, dict) else {}).get("name") or t.get("name")
        for t in tools
        if isinstance(t, dict)
    }
    tool_names.discard(None)
    if not tool_names:
        return None

    candidates: list[str] = [content.strip()]
    import re as _re
    for m in _re.finditer(r"```(?:json)?\s*(\{.*?\})\s*```", content, flags=_re.DOTALL | _re.IGNORECASE):
        candidates.append(m.group(1).strip())
    for m in _re.finditer(r"<tool_call>\s*(\{.*?\})\s*</tool_call>", content, flags=_re.DOTALL | _re.IGNORECASE):
        candidates.append(m.group(1).strip())

    decoder = json.JSONDecoder()
    for idx_pos, ch in enumerate(content):
        if ch == "{":
            try:
                parsed_obj, _ = decoder.raw_decode(content[idx_pos:])
                if isinstance(parsed_obj, dict):
                    candidates.append(json.dumps(parsed_obj))
            except Exception:
                continue

    for cand in candidates:
        try:
            obj = json.loads(cand)
        except Exception:
            continue
        if isinstance(obj, dict):
            fn_block = obj.get("function") if isinstance(obj.get("function"), dict) else obj
            name = fn_block.get("name")
            if name in tool_names:
                args = fn_block.get("arguments", fn_block.get("parameters", {}))
                return [{
                    "id": f"call_{uuid4().hex[:12]}",
                    "type": "function",
                    "function": {
                        "name": name,
                        "arguments": args if isinstance(args, str) else json.dumps(args),
                    },
                }]
    return None


def _resolve_tenant(
    req: Request,
    explicit_user_id: str | None = None,
    explicit_session_id: str | None = None,
) -> tuple[str, str]:
    """
    Resolve `(user_id, session_id)` for strict multi-tenant ChromaDB & RAM isolation:
      1. JWT `Authorization: Bearer <token>` (`sub` / `user_id`) if present
      2. Explicit `user_id` / `session_id` in request body, form, or query params
      3. `X-User-ID` and `X-Session-ID` HTTP headers
      4. Auto-generated random UUID (`user_<hex>` / `sess_<hex>`) if omitted by client
    """
    jwt_user: str | None = None
    auth_hdr = req.headers.get("authorization", "")
    if auth_hdr.lower().startswith("bearer "):
        token = auth_hdr.split(" ", 1)[1].strip()
        payload = decode_jwt(token) if token else None
        if isinstance(payload, dict):
            jwt_user = str(payload.get("sub") or payload.get("user_id") or "") or None

    clean_uid = explicit_user_id.strip() if (explicit_user_id and explicit_user_id.strip() not in ("", "string", "null", "None")) else None
    clean_sid = explicit_session_id.strip() if (explicit_session_id and explicit_session_id.strip() not in ("", "string", "null", "None")) else None

    uid = (
        jwt_user
        or clean_uid
        or req.headers.get("x-user-id")
        or f"user_{uuid4().hex[:16]}"
    )
    sid = (
        clean_sid
        or req.headers.get("x-session-id")
        or f"sess_{uuid4().hex[:16]}"
    )
    return str(uid).strip(), str(sid).strip()


def _parse_system_prompts_chain(system_prompts_raw: str | None) -> list[dict[str, str]]:
    """
    Parse `system_prompts` form field containing a JSON list of objects (or strings)
    for chaining multiple system instructions before the main user prompt.
    Accepted formats:
      - `[{"content": "You are Dr. Aris..."}, {"content": "Always respond in Markdown."}]`
      - `[{"role": "system", "content": "..."}, {"system": "..."}]`
      - `["System prompt 1", "System prompt 2"]`
      - Single JSON object `{"content": "..."}` or plain string fallback
    """
    if not system_prompts_raw or not system_prompts_raw.strip() or system_prompts_raw.strip() == "string":
        return []
    raw = system_prompts_raw.strip()
    parsed: Any = None
    try:
        # strict=False cleanly accepts literal newlines inside JSON string values (common with pasted .md prompts)
        parsed = json.loads(raw, strict=False)
    except Exception:
        # If user pasted raw markdown inside a broken `[{"content": "..."}]` wrapper, strip the broken JSON shell cleanly
        import re as _re
        m_wrap = _re.match(
            r'^\s*\[\s*\{\s*"(?:content|system|prompt|text)"\s*:\s*"(.*)"\s*\}\s*\]\s*$',
            raw,
            _re.DOTALL,
        )
        cleaned_raw = m_wrap.group(1).strip() if m_wrap else raw
        return [{"role": "system", "content": cleaned_raw}] if cleaned_raw else []

    if isinstance(parsed, dict):
        parsed = [parsed]
    if not isinstance(parsed, list):
        return [{"role": "system", "content": str(parsed)}]

    chain: list[dict[str, str]] = []
    for item in parsed:
        if isinstance(item, str) and item.strip():
            chain.append({"role": "system", "content": item.strip()})
        elif isinstance(item, dict):
            txt = (
                item.get("content")
                or item.get("system")
                or item.get("prompt")
                or item.get("text")
                or ""
            )
            if isinstance(txt, str) and txt.strip() and txt.strip() != "string":
                chain.append({"role": "system", "content": txt.strip()})
    return chain


async def _require_loaded_model(service: LlmService, requested_model: str | None = None) -> str:
    """Ensure a model is already loaded (never auto-load on chat/vision endpoints)."""
    is_ready = await service.is_ready()
    loaded_models = await service.get_loaded_models_list()
    if not is_ready or not loaded_models:
        raise ModelNotLoadedError("No model is currently loaded. Please load a model first via POST /app/v1/load_model.")
    active = loaded_models[0]
    if requested_model and requested_model not in ("string", active):
        raise ModelNotLoadedError(
            f"Requested model '{requested_model}' is not loaded (active model: '{active}'). "
            "Load it first via POST /app/v1/load_model."
        )
    return active


def _require_loaded_vision_model(orch: ChatOrchestrator) -> None:
    """Ensure a vision model is resident in memory or VISION_API_URL is configured in settings/.env."""
    effective_url = (settings.VISION_API_URL or "").strip() or None
    if not orch.vision_tool.is_loaded() and not effective_url:
        raise VisionModelNotLoadedError(
            "Vision model is not loaded locally and no VISION_API_URL was configured in .env. "
            "Please load a vision model via POST /app/v1/vision/load_model or set VISION_API_URL in .env."
        )


_WEATHER_INTENT_RE = None


def _has_weather_intent(text: str) -> bool:
    import re as _re
    return bool(_re.search(r"\b(weather|temperature|forecast|humidity|rain|snow|wind|celsius|fahrenheit|climate|mausam)\b", text or "", _re.IGNORECASE))


def _has_design_intent(text: str) -> bool:
    import re as _re
    return bool(
        _re.search(
            r"\b(design|redesign|mock[- ]?up|wireframe|ui|ux|interface|landing page|webpage|website|dashboard|app screen|mobile screen|chart|diagram)\b",
            text or "",
            _re.IGNORECASE,
        )
    )


def _merge_agentic_and_client_tools(
    orch: ChatOrchestrator,
    client_tools: list[dict] | None,
    allow_web: bool = True,
    allow_rag: bool = True,
    has_local_images: bool = False,
    allow_weather: bool = False,
) -> list[dict]:
    """Combine built-in orchestrator agentic tools with any external client-supplied OpenAI tools without duplicates."""
    vision_ok = orch.vision_tool.is_loaded() or bool((settings.VISION_API_URL or "").strip())
    internal = orch.get_agentic_tools(
        has_local_docs=allow_rag,
        allow_web=allow_web,
        allow_vision=vision_ok,
        has_local_images=has_local_images,
        allow_weather=allow_weather,
    )
    if not client_tools:
        return internal
    existing_names = {
        (t.get("function") or {}).get("name") or t.get("name")
        for t in client_tools
        if isinstance(t, dict)
    }
    merged = list(client_tools)
    for it in internal:
        if it["function"]["name"] not in existing_names:
            merged.append(it)
    return merged


def _map_compact_react_arg(tool_name: str, raw_arg: str) -> dict[str, Any]:
    """Convert compact GBNF ReAct `query_or_arg` string into structured tool arguments (unwrapping nested JSON if needed)."""
    import re as _re
    arg = (raw_arg or "").strip()
    # Unwrap accidental JSON object strings emitted by small models, e.g. '{"location": "London"}'
    if arg.startswith("{") and arg.endswith("}"):
        try:
            parsed = json.loads(arg)
            if isinstance(parsed, dict) and parsed:
                for k in ("url", "location", "city", "query", "filter", "arg"):
                    if k in parsed and isinstance(parsed[k], str) and parsed[k].strip():
                        arg = parsed[k].strip()
                        break
                else:
                    first_str = next((str(v).strip() for v in parsed.values() if isinstance(v, (str, int, float))), "")
                    if first_str:
                        arg = first_str
        except Exception:
            pass
    if tool_name == "search_document":
        return {"query": arg or "overview", "top_k": 3}
    if tool_name == "search_images":
        return {"query": arg or "image"}
    if tool_name == "get_weather":
        clean_city = _re.sub(r"^(?:weather\s+(?:in|for|at)\s+|live\s+weather\s+(?:in|for)\s+)", "", arg, flags=_re.IGNORECASE).strip(" ?!.,'\"")
        return {"location": clean_city or arg}
    if tool_name == "web_search":
        return {"query": arg}
    if tool_name == "research_person":
        return {"query": arg}
    if tool_name == "scrape_website":
        m_u = _re.search(r"https?://[^\s<>'\"\)\]]+", arg)
        return {"url": m_u.group(0).rstrip(".,;:") if m_u else arg}
    if tool_name == "query_table_data":
        return {"filter": arg}
    if tool_name == "read_document_pages":
        nums = [int(x) for x in _re.findall(r"\d+", arg)]
        if len(nums) >= 2:
            return {"start_page": nums[0], "end_page": nums[1]}
        if len(nums) == 1:
            return {"start_page": nums[0], "end_page": nums[0]}
        return {"start_page": 1, "end_page": 2}
    if tool_name == "inspect_page_visual":
        m = _re.match(r"^\s*(\d+)\s*[:\-,\s]\s*(.*)$", arg)
        if m:
            return {"page_num": int(m.group(1)), "question": m.group(2).strip() or "Describe this page."}
        return {"page_num": 1, "question": arg or "Describe this page."}
    if tool_name == "generate_design":
        kind = "webpage"
        if _re.search(r"\b(chart|graph|plot|visuali[sz]ation)\b", arg, _re.IGNORECASE):
            kind = "chart"
        elif _re.search(r"\b(diagram|flowchart|architecture diagram)\b", arg, _re.IGNORECASE):
            kind = "diagram"
        elif _re.search(r"\b(mobile|phone|ios|android)\b", arg, _re.IGNORECASE):
            kind = "mobile_screen"

        breakpoint = "desktop"
        if kind == "mobile_screen" or _re.search(r"\b(mobile|phone)\b", arg, _re.IGNORECASE):
            breakpoint = "mobile"
        elif _re.search(r"\btablet\b", arg, _re.IGNORECASE):
            breakpoint = "tablet"
        return {"kind": kind, "breakpoint": breakpoint, "brief": arg}
    return {"query": arg}


def _normalize_tool_args_key(tool_name: str, args: dict[str, Any]) -> str:
    """Hash `(tool_name, normalized_args)` per turn to catch identical or near-identical duplicate calls."""
    import hashlib as _hashlib
    import re as _re

    norm: dict[str, Any] = {}
    for k in sorted(args.keys()):
        if k in ("focus_query", "hint_urls"):
            continue
        v = args[k]
        if isinstance(v, str):
            norm[k] = _re.sub(r"\s+", " ", v.strip().lower())
        else:
            norm[k] = v
    payload = f"{tool_name.strip().lower()}:{json.dumps(norm, sort_keys=True)}"
    return _hashlib.sha256(payload.encode("utf-8", errors="ignore")).hexdigest()[:24]


def _compact_observation_for_planner(obs_entry: str, max_chars: int = 750) -> str:
    """Keep planner prompt fast on mobile/CPU by summarizing older/long tool outputs to top concise snippets."""
    if len(obs_entry) <= max_chars:
        return obs_entry
    head_end = obs_entry.find(">\n")
    if head_end != -1:
        header = obs_entry[: head_end + 2]
        body = obs_entry[head_end + 2 :]
        budget = max(200, max_chars - len(header) - 40)
        return f"{header}{body[:budget].rstrip()}... [truncated]\n</tool_output>"
    return obs_entry[:max_chars].rstrip() + "... [truncated]"


def _budget_observations_for_synthesis(
    observations_log: list[str],
    max_total_chars: int = 5200,
    max_per_obs_chars: int = 1800,
) -> str:
    """Keep final synthesis prompt within CPU token budget while preserving recent numbered citations."""
    if not observations_log:
        return ""
    trimmed: list[str] = []
    for entry in observations_log[-4:]:
        trimmed.append(_compact_observation_for_planner(entry, max_chars=max_per_obs_chars))
    bundle = "\n\n".join(trimmed)
    if len(bundle) > max_total_chars:
        per_entry = max(500, max_total_chars // len(trimmed))
        trimmed = [_compact_observation_for_planner(e, max_chars=per_entry) for e in trimmed]
        bundle = "\n\n".join(trimmed)
    return f"<agent_tool_observations>\n{bundle}\n</agent_tool_observations>"


def _extract_json_dict_fallback(raw: str) -> dict[str, Any] | None:
    """Extract first valid JSON dict from planner output if model wrapped it in prose or markdown."""
    if not raw:
        return None
    try:
        obj = json.loads(raw.strip())
        if isinstance(obj, dict):
            return obj
    except Exception:
        pass
    decoder = json.JSONDecoder()
    for i, ch in enumerate(raw):
        if ch == "{":
            try:
                obj, _ = decoder.raw_decode(raw[i:])
                if isinstance(obj, dict):
                    return obj
            except Exception:
                continue
    return None


async def _execute_hybrid_react_loop(
    *,
    service: LlmService,
    orch: ChatOrchestrator,
    orch_ctx: Any,
    base_messages: list[dict],
    active_tools: list[dict] | None,
    tool_choice: Any,
    gen_kwargs: dict[str, Any],
    user_id: str,
    session_id: str,
    max_steps: int = 3,
    is_agentic: bool = False,
    client_tools: list[dict] | None = None,
    prepare_for_final_stream: bool = False,
) -> dict[str, Any]:
    """
    Hybrid Tool & Multi-Step Autonomous ReAct Engine:
      1. When `is_agentic=True` (and no custom external client tools override):
         Uses a C++ GBNF Grammar-Constrained ReAct Planner (`LlamaGrammar.from_json_schema`)
         with a compact ~90-token tool menu so even quantized 7B/16B GGUF models (`Q4_K_M`)
         NEVER stall in chatty prose ("Let's start with step 1") and execute each reasoning hop
         in ~2 seconds!
      2. When external `client_tools` are provided:
         Supports arbitrary OpenAI `tools` JSON schemas and returns `finish_reason="tool_calls"`.
    """
    from App.core.orchestrator import IntentRouter

    total_usage = {"prompt_tokens": 0, "completion_tokens": 0, "total_tokens": 0}
    agent_trace: list[dict[str, Any]] = []
    seen_calls: set[str] = set()
    steps_limit = max(1, min(int(max_steps or 3), 6))
    user_q = orch_ctx.user_query if orch_ctx is not None else next(
        (m.get("content", "") for m in reversed(base_messages) if m.get("role") == "user"),
        "",
    )
    is_design_request = _has_design_intent(user_q) and tool_choice != "none"

    has_external_client_tools = bool(
        client_tools
        and any(
            ((t.get("function") or {}).get("name") or t.get("name")) not in orch.INTERNAL_TOOL_NAMES
            for t in client_tools
            if isinstance(t, dict)
        )
    )

    # =========================================================================
    # PATH A: External OpenAI Function-Calling Tools (e.g., convert_currency)
    # =========================================================================
    if (has_external_client_tools or not is_agentic) and not (
        is_agentic and is_design_request
    ):
        working_msgs = [dict(m) for m in base_messages]
        msgs_with_tools = _inject_tools_into_messages(working_msgs, active_tools, tool_choice)
        step_prompt = await service.format_messages_native(msgs_with_tools, tools=active_tools)
        async with orch.vram_gate:
            ai_msg = await service.chat_with_metadata(prompt=step_prompt, **gen_kwargs)
        step_content = ai_msg.content if hasattr(ai_msg, "content") else str(ai_msg)
        meta = getattr(ai_msg, "response_metadata", {}) or {}
        u = meta.get("usage", {"prompt_tokens": 0, "completion_tokens": 0, "total_tokens": 0})
        total_usage = dict(u)

        parsed_calls = _extract_tool_calls(step_content, active_tools)
        if not parsed_calls:
            return {
                "stream_messages": None,
                "content": strip_leaked_tool_calls(step_content),
                "tool_calls": None,
                "finish_reason": meta.get("finish_reason", "stop"),
                "usage": total_usage,
                "agent_trace": agent_trace,
            }
        t_name = parsed_calls[0]["function"]["name"]
        if t_name not in orch.INTERNAL_TOOL_NAMES:
            return {
                "stream_messages": None,
                "content": "",
                "tool_calls": parsed_calls,
                "finish_reason": "tool_calls",
                "usage": total_usage,
                "agent_trace": agent_trace,
            }

    # =========================================================================
    # PATH B: True Multi-Step GBNF Grammar-Constrained ReAct Agent (`is_agentic=True`)
    # =========================================================================
    import re as _re
    from App.core.orchestrator import extract_urls_from_text

    # Extract <conversation_memory> & remembered real URLs so the ReAct Planner is NEVER blind to prior session turns!
    planner_memory_blocks: list[str] = []
    remembered_urls: list[str] = []
    for bm in base_messages:
        c_str = str(bm.get("content") or "")
        for mem_m in _re.finditer(r"<conversation_memory>([\s\S]*?)</conversation_memory>", c_str):
            mem_txt = mem_m.group(1).strip()
            if mem_txt:
                planner_memory_blocks.append(mem_txt[:700])
                remembered_urls.extend(extract_urls_from_text(mem_txt))
        if bm.get("role") == "user":
            remembered_urls.extend(extract_urls_from_text(c_str))
    remembered_urls = [u for u in dict.fromkeys(remembered_urls) if not orch.web_tool._is_placeholder_url(u)][:5]

    memory_section = ""
    if planner_memory_blocks or remembered_urls:
        mem_parts: list[str] = []
        if planner_memory_blocks:
            mem_parts.append("\n".join(planner_memory_blocks)[:1150])
        if remembered_urls:
            mem_parts.append("Remembered Real URLs in this session: " + ", ".join(remembered_urls))
        memory_section = "\n\n[Session Conversation Memory]:\n" + "\n".join(mem_parts)

    internal_tool_names = [
        (t.get("function") or {}).get("name")
        for t in (active_tools or [])
        if isinstance(t, dict) and (t.get("function") or {}).get("name") in orch.INTERNAL_TOOL_NAMES
    ]
    if not internal_tool_names:
        internal_tool_names = ["web_search", "scrape_website", "research_person"]
        if _has_weather_intent(user_q):
            internal_tool_names.append("get_weather")
    elif not _has_weather_intent(user_q) and "get_weather" in internal_tool_names:
        # Prevent unrelated small-model weather hallucinations when user never asked about weather
        internal_tool_names = [n for n in internal_tool_names if n != "get_weather"]

    _full_tool_catalog = {
        "search_document": "- search_document: Search ONLY user-uploaded files, CV, and local session documents in ChromaDB. Do NOT use for live internet jobs, news, or external websites (`query_or_arg` = search keywords)",
        "read_document_pages": "- read_document_pages: Read exact page numbers from uploaded document (`query_or_arg` = e.g. '1' or '2-4')",
        "query_table_data": "- query_table_data: Compute exact sum/average/filter on CSV or table columns (`query_or_arg` = column or filter)",
        "get_weather": "- get_weather: Get real-time live weather for a specific city (`query_or_arg` = exact city name ONLY)",
        "web_search": "- web_search: Search live internet & news for recent facts/jobs/winners (`query_or_arg` = search query)",
        "scrape_website": "- scrape_website: Deeply scrape a REAL public URL (GitHub profile/repo -> drills into repos, README, file tree & code; Website -> crawls relevant sub-links; `query_or_arg` = real https:// URL ONLY, NEVER invent example.com or USERNAME)",
        "research_person": "- research_person: Multi-platform public profile search across GitHub (with repo inspection), LinkedIn public index, Indeed/career sites, and portfolios (`query_or_arg` = person name + optional handle/role)",
        "search_images": "- search_images: Search previously uploaded/described images & OCR in this session (`query_or_arg` = visual/OCR keywords)",
        "inspect_page_visual": "- inspect_page_visual: OCR/vision analysis on a PDF page (`query_or_arg` = '1: question')",
        "generate_design": "- generate_design: Generate self-contained HTML/SVG for a UI, webpage, app screen, chart, or diagram (`query_or_arg` = user's complete design brief)",
    }
    tool_catalog_lines = [_full_tool_catalog[n] for n in internal_tool_names if n in _full_tool_catalog]

    # Pure memory recall (e.g. "what was my git repo url", "what is my name") should NOT force a Step-1 web call!
    is_pure_memory_recall = bool(
        _re.search(r"\b(what was my|whats my|what's my|what is my|remember my|my previous|did i (say|give|share))\b", user_q, _re.IGNORECASE)
        and not _re.search(r"\b(scrap|scrape|crawl|fetch|check|latest|weather|search|linkedin|indeed|code|inside|analyze)\b", user_q, _re.IGNORECASE)
        and not extract_urls_from_text(user_q)
    )
    has_person_research_intent = bool(
        _re.search(r"\b(linkedin|indeed|profile|profiles|research|find (him|her|this person|about)|who is|background of)\b", user_q, _re.IGNORECASE)
    )
    has_design_intent = is_design_request and not is_pure_memory_recall
    explicit_external_need = bool(
        not is_pure_memory_recall
        and (
            tool_choice == "required"
            or bool(extract_urls_from_text(user_q))
            or _has_weather_intent(user_q)
            or has_person_research_intent
            or IntentRouter.RAG_PATTERNS.search(user_q)
            or IntentRouter.WEB_PATTERNS.search(user_q)
            or (orch_ctx is not None and orch_ctx.document_report is not None)
            or has_design_intent
        )
    )

    from App.core.orchestrator import _citation_dedup_key

    observations_log: list[str] = []
    planner_obs_log: list[str] = []
    seen_cit_keys: set[tuple[str, str]] = {
        _citation_dedup_key(c) for c in (orch_ctx.citations if orch_ctx is not None else [])
    }
    dup_warned = False

    for step_idx in range(1, steps_limit + 1):
        # On Step 1, only force action='call_tool' when the query itself explicitly needs external tools (never on pure memory recall)
        if step_idx == 1 and has_design_intent:
            action_enum = ["call_tool"]
            tool_enum = ["generate_design"]
        elif step_idx == 1 and explicit_external_need:
            action_enum = ["call_tool"]
            tool_enum = list(internal_tool_names)
        else:
            action_enum = ["call_tool", "final_answer"]
            tool_enum = ["none"] + list(internal_tool_names)

        react_schema = {
            "type": "object",
            "properties": {
                "action": {"type": "string", "enum": action_enum},
                "tool_name": {"type": "string", "enum": tool_enum},
                "query_or_arg": {"type": "string", "minLength": 1},
            },
            "required": ["action", "tool_name", "query_or_arg"],
            "additionalProperties": False,
        }

        obs_section = (
            "\n\n[Completed Tool Observations So Far]:\n"
            + "\n\n".join(planner_obs_log[-3:])
            if planner_obs_log
            else "\n\n[Completed Tool Observations So Far]: None yet."
        )
        planner_msgs = [
            {
                "role": "system",
                "content": (
                    "You are an autonomous ReAct Tool Planner. Decide the single next step as JSON.\n"
                    "Available Tools:\n" + "\n".join(tool_catalog_lines) + "\n\n"
                    "Rules:\n"
                    "1. USE SESSION MEMORY & SESSION DOCS FIRST: If [Session Conversation Memory] ALREADY answers the user's question (e.g. 'what was my URL / name?' or 'what do you remember about my app?'), set action='final_answer' directly — OR if `search_document` is available and the user asks detailed questions about a previously scraped repo/doc in this session (e.g. features, modules, use-cases of their app), call `search_document` FIRST before searching the generic web!\n"
                    "2. FOLLOW-UP SEARCH QUERY REWRITE: When calling `web_search` for a vague follow-up (like 'has anyone made such app?' or 'competitors to my app'), ALWAYS rewrite `query_or_arg` into a specific standalone descriptive search query using the actual product purpose/tech from [Session Conversation Memory] (e.g. 'offline-first QR verification warehouse audit platform alternatives') — NEVER search vague phrases like 'make such app' or a bare ambiguous name!\n"
                    "3. NEVER INVENT FAKE URLs: If the user asks to scrape/inspect their GitHub/site/repo without repeating the URL, use the EXACT real URL from [Session Conversation Memory]! NEVER output placeholder URLs like example.com or github.com/USERNAME/REPO.\n"
                    "4. DEEP GITHUB / PERSON RESEARCH: Use `scrape_website` on a real GitHub profile or repo URL to drill into repos, READMEs, file trees, and code. Use `research_person` when asked to research a person across GitHub, LinkedIn, Indeed, and portfolios.\n"
                    "5. DESIGN REQUESTS: For UI, web, app-screen, chart, or diagram design requests, call `generate_design` immediately and pass the user's request as `query_or_arg`.\n"
                    "6. MULTI-HOP & LOOP GUARD: If a question requires finding a fact in a document first and then calling another tool, call `search_document` on Step 1 first. Never repeat a tool call that already succeeded in [Completed Tool Observations So Far]. Once answered, set action='final_answer', tool_name='none', query_or_arg='done'."
                ),
            },
            {
                "role": "user",
                "content": f"User Request: {user_q}{memory_section}{obs_section}\n\nOutput the next ReAct JSON decision:",
            },
        ]

        planner_prompt = await service.format_messages_native(planner_msgs, tools=None)
        planner_kwargs = {
            "temperature": 0.1,
            "max_tokens": 96,
            "response_format": {"type": "json_schema", "json_schema": {"name": "react_step", "schema": react_schema}},
        }
        async with orch.vram_gate:
            plan_msg = await service.chat_with_metadata(prompt=planner_prompt, **planner_kwargs)

        plan_raw = plan_msg.content if hasattr(plan_msg, "content") else str(plan_msg)
        meta_p = getattr(plan_msg, "response_metadata", {}) or {}
        u_p = meta_p.get("usage", {"prompt_tokens": 0, "completion_tokens": 0, "total_tokens": 0})
        total_usage["prompt_tokens"] += u_p.get("prompt_tokens", 0)
        total_usage["completion_tokens"] += u_p.get("completion_tokens", 0)
        total_usage["total_tokens"] += u_p.get("total_tokens", 0)

        decision = _extract_json_dict_fallback(plan_raw)
        if decision is None:
            logger.warning(f"Planner JSON parse fallback on raw={plan_raw!r}")
            break

        action = decision.get("action")
        t_name = decision.get("tool_name")
        raw_arg = str(decision.get("query_or_arg", "")).strip()

        if action == "final_answer" or not t_name or t_name == "none" or t_name not in orch.INTERNAL_TOOL_NAMES:
            logger.info(f"✅ [Agent Step {step_idx}] Planner selected final_answer")
            break

        t_args = _map_compact_react_arg(t_name, raw_arg)
        if t_name == "scrape_website" and user_q:
            t_args["focus_query"] = user_q
        elif t_name == "research_person" and remembered_urls:
            t_args["hint_urls"] = remembered_urls
        sig_key = _normalize_tool_args_key(t_name, t_args)
        if sig_key in seen_calls:
            logger.info(f"🔁 [Agent Step {step_idx}] Duplicate call {t_name}({t_args}) [hash={sig_key}] prevented")
            if not dup_warned and step_idx < steps_limit and len(internal_tool_names) > 1:
                dup_warned = True
                planner_obs_log.append(
                    f"<system_notice>Already executed {t_name} with these arguments; do NOT repeat {t_name}. "
                    f"Either use another tool or set action='final_answer'.</system_notice>"
                )
                continue
            break
        seen_calls.add(sig_key)

        t_step0 = time.perf_counter()
        next_cit_idx = (len(orch_ctx.citations) + 1) if orch_ctx is not None else 1
        tool_obs, new_cits = await orch.execute_internal_tool_with_citations(
            tool_name=t_name,
            arguments=t_args,
            user_id=user_id,
            session_id=session_id,
            start_citation_idx=next_cit_idx,
            existing_citation_keys=seen_cit_keys,
        )
        step_ms = round((time.perf_counter() - t_step0) * 1000, 2)
        if orch_ctx is not None and new_cits:
            for c in new_cits:
                seen_cit_keys.add(_citation_dedup_key(c))
            orch_ctx.citations.extend(new_cits)
            orch_ctx.citations = deduplicate_citations(orch_ctx.citations)

        logger.info(f"🤖 [Agent Step {step_idx}/{steps_limit}] {t_name}({t_args}) -> {len(tool_obs)} chars in {step_ms}ms")
        agent_trace.append({
            "step": step_idx,
            "tool": t_name,
            "arguments": t_args,
            "duration_ms": step_ms,
            "citations_added": len(new_cits),
            "observation_preview": tool_obs[:240],
        })
        obs_entry = f"<tool_output step='{step_idx}' tool='{t_name}' args='{json.dumps(t_args)}'>\n{tool_obs}\n</tool_output>"
        observations_log.append(obs_entry)
        planner_obs_log.append(_compact_observation_for_planner(obs_entry, max_chars=750))

    # Assemble clean synthesis messages with budgeted <tool_output> blocks (CPU/mobile token guard)
    synthesis_messages = [dict(m) for m in base_messages]
    if observations_log:
        obs_bundle = _budget_observations_for_synthesis(observations_log)
        for i in range(len(synthesis_messages) - 1, -1, -1):
            if synthesis_messages[i].get("role") == "user":
                synthesis_messages[i] = {
                    "role": "user",
                    "content": (
                        f"{obs_bundle}\n\n"
                        f"User Question: {synthesis_messages[i]['content']}\n"
                        "(Answer directly and completely using the verified <agent_tool_observations> above. Cite numbered sources [1], [2] inline where used.)"
                    ),
                }
                break

    if prepare_for_final_stream:
        return {
            "stream_messages": synthesis_messages,
            "content": "",
            "tool_calls": None,
            "finish_reason": "stop",
            "usage": total_usage,
            "agent_trace": agent_trace,
        }

    synth_prompt = await service.format_messages_native(synthesis_messages, tools=None)
    async with orch.vram_gate:
        ai_final = await service.chat_with_metadata(prompt=synth_prompt, **gen_kwargs)
    raw_final_content = ai_final.content if hasattr(ai_final, "content") else str(ai_final)
    meta_f = getattr(ai_final, "response_metadata", {}) or {}
    u_f = meta_f.get("usage", {"prompt_tokens": 0, "completion_tokens": 0, "total_tokens": 0})
    total_usage["prompt_tokens"] += u_f.get("prompt_tokens", 0)
    total_usage["completion_tokens"] += u_f.get("completion_tokens", 0)
    total_usage["total_tokens"] += u_f.get("total_tokens", 0)

    final_content = strip_leaked_tool_calls(raw_final_content)
    if not final_content.strip() and raw_final_content.strip():
        # Model emitted only a raw tool-call JSON block during synthesis; retry once in plain text
        retry_msgs = [dict(m) for m in synthesis_messages]
        retry_msgs.append({
            "role": "user",
            "content": "Do NOT output JSON or call tools. Write your final answer in clear natural text based on the observations above.",
        })
        retry_prompt = await service.format_messages_native(retry_msgs, tools=None)
        async with orch.vram_gate:
            ai_retry = await service.chat_with_metadata(prompt=retry_prompt, **gen_kwargs)
        retry_raw = ai_retry.content if hasattr(ai_retry, "content") else str(ai_retry)
        meta_r = getattr(ai_retry, "response_metadata", {}) or {}
        u_r = meta_r.get("usage", {"prompt_tokens": 0, "completion_tokens": 0, "total_tokens": 0})
        total_usage["prompt_tokens"] += u_r.get("prompt_tokens", 0)
        total_usage["completion_tokens"] += u_r.get("completion_tokens", 0)
        total_usage["total_tokens"] += u_r.get("total_tokens", 0)
        final_content = strip_leaked_tool_calls(retry_raw)

    return {
        "stream_messages": None,
        "content": final_content,
        "tool_calls": None,
        "finish_reason": meta_f.get("finish_reason", "stop"),
        "usage": total_usage,
        "agent_trace": agent_trace,
    }


from dataclasses import dataclass, field


@dataclass
class _ActiveStreamSession:
    conversation_id: str
    user_id: str
    project_id: str
    user_message_id: str
    stream_task_id: str
    chunks: list[str] = field(default_factory=list)
    subscribers: set[asyncio.Queue] = field(default_factory=set)
    done: bool = False
    cancelled: bool = False
    task: asyncio.Task | None = None


_ACTIVE_STREAMS: dict[str, _ActiveStreamSession] = {}
_STOPPED_CONVERSATIONS: dict[str, float] = {}


async def _subscribe_sse(session: _ActiveStreamSession):
    q: asyncio.Queue[str | None] = asyncio.Queue()
    for existing in list(session.chunks):
        q.put_nowait(existing)
    if session.done:
        return
    session.subscribers.add(q)
    try:
        while True:
            item = await q.get()
            if item is None:
                break
            yield item
    finally:
        session.subscribers.discard(q)


def _stream_deferred_turn(
    *,
    req: Request,
    service: LlmService,
    orch: ChatOrchestrator,
    persistence: ChatPersistenceService,
    turn_ctx: Any,
    model_name: str,
    prepare_fn: Any,
    include_usage: bool = True,
) -> StreamingResponse:
    """
    Register the active stream session immediately after prepare_turn so that
    client disconnects/refreshes during Web/RAG/Agent pre-work never abort the
    turn, and reconnecting via GET /chat/stream/{conversation_id} always finds it.
    """
    response_id = f"chatcmpl-{uuid4().hex[:8]}"
    request_id = getattr(req.state, "request_id", None) or response_id
    stream_task_id = f"strm-{uuid4().hex[:10]}"
    created = int(time.time())

    prev = _ACTIVE_STREAMS.get(turn_ctx.conversation_id)
    if prev is not None and not prev.done:
        prev.cancelled = True
        if prev.task and not prev.task.done():
            prev.task.cancel()

    session = _ActiveStreamSession(
        conversation_id=turn_ctx.conversation_id,
        user_id=str(turn_ctx.tenant_user_id),
        project_id=turn_ctx.project_id,
        user_message_id=turn_ctx.user_message_id,
        stream_task_id=stream_task_id,
    )
    _ACTIVE_STREAMS[turn_ctx.conversation_id] = session

    def chunk(delta, finish_reason=None, usage=None):
        payload = {
            "id": response_id,
            "object": "chat.completion.chunk",
            "created": created,
            "model": model_name,
            "user_id": turn_ctx.tenant_user_id,
            "session_id": turn_ctx.conversation_id,
            "project_id": turn_ctx.project_id,
            "conversation_id": turn_ctx.conversation_id,
            "user_message_id": turn_ctx.user_message_id,
            "choices": [{
                "index": 0,
                "delta": delta,
                "finish_reason": finish_reason,
            }],
        }
        if usage is not None:
            payload["usage"] = usage
        return "data: " + json.dumps(payload) + "\n\n"

    def emit(raw: str):
        session.chunks.append(raw)
        for sub in list(session.subscribers):
            sub.put_nowait(raw)

    async def run_turn():
        collected: list[str] = []
        completed_normally = False
        stream_usage: dict[str, Any] | None = None
        orch_ctx = None
        agent_trace = None
        usage_prefix = None

        stopped_at = _STOPPED_CONVERSATIONS.pop(turn_ctx.conversation_id, None)
        if stopped_at is not None and (time.monotonic() - stopped_at) < 30.0:
            session.cancelled = True

        try:
            emit(chunk({"role": "assistant"}))
            if not session.cancelled:
                prep = await prepare_fn(session)
                prompt = prep["prompt"]
                gen_kwargs = prep["gen_kwargs"]
                orch_ctx = prep.get("orch_ctx")
                agent_trace = prep.get("agent_trace")
                usage_prefix = prep.get("usage_prefix")

                if not session.cancelled:
                    async with orch.vram_gate:
                        async for token in service.stream_llm(prompt, chat_id=stream_task_id, **gen_kwargs):
                            if session.cancelled:
                                await service.cancel_request(stream_task_id)
                                break
                            collected.append(token)
                            emit(chunk({"content": token}))

            if not session.cancelled:
                completed_normally = True
                raw_usage = service.pop_last_usage(stream_task_id)
                if raw_usage is not None or usage_prefix is not None:
                    stream_usage = {
                        key: (raw_usage or {}).get(key, 0) + (usage_prefix or {}).get(key, 0)
                        for key in ("prompt_tokens", "completion_tokens", "total_tokens")
                    }
                if include_usage:
                    emit(chunk({}, finish_reason="stop", usage=stream_usage))
                else:
                    emit(chunk({}, finish_reason="stop"))
                emit("data: [DONE]\n\n")
        except asyncio.CancelledError:
            session.cancelled = True
            await service.cancel_request(stream_task_id)
        except Exception as exc:
            logger.error("Deferred stream %s failed: %s", stream_task_id, exc, exc_info=True)
        finally:
            if not completed_normally:
                await service.cancel_request(stream_task_id)
                raw_usage = service.pop_last_usage(stream_task_id)
                if raw_usage is not None or usage_prefix is not None:
                    stream_usage = {
                        key: (raw_usage or {}).get(key, 0) + (usage_prefix or {}).get(key, 0)
                        for key in ("prompt_tokens", "completion_tokens", "total_tokens")
                    }
            if orch_ctx is not None and orch_ctx.citations:
                orch_ctx.citations = deduplicate_citations(orch_ctx.citations)
            final_answer = "".join(collected)
            if final_answer:
                final_answer = strip_leaked_tool_calls(final_answer)
                final_answer = strip_ungrounded_citations(
                    final_answer, orch_ctx.citations if orch_ctx else None
                )
            await persistence.finalize_turn(
                turn_ctx=turn_ctx,
                content=final_answer,
                model_used=model_name,
                request_id=request_id,
                finish_reason="stop" if completed_normally else None,
                status="completed" if completed_normally else "cancelled",
                usage=stream_usage,
                agent_trace=agent_trace,
                citations=orch_ctx.citations if orch_ctx else None,
            )
            if orch_ctx is not None:
                await orch.memory.record_chat_turn(
                    query=orch_ctx.user_query,
                    answer=final_answer,
                    model_used=model_name,
                    route=orch_ctx.route,
                    user_id=turn_ctx.tenant_user_id,
                    session_id=turn_ctx.conversation_id,
                )
            session.done = True
            for sub in list(session.subscribers):
                sub.put_nowait(None)
            if _ACTIVE_STREAMS.get(turn_ctx.conversation_id) is session:
                _ACTIVE_STREAMS.pop(turn_ctx.conversation_id, None)

    session.task = asyncio.create_task(run_turn())

    return StreamingResponse(
        _subscribe_sse(session),
        media_type="text/event-stream",
        headers={
            "Cache-Control": "no-cache",
            "X-Accel-Buffering": "no",
            "X-Project-ID": turn_ctx.project_id,
            "X-Conversation-ID": turn_ctx.conversation_id,
            "X-User-Message-ID": turn_ctx.user_message_id,
        },
    )


def _stream_completion_response(
    *,
    req: Request,
    service: LlmService,
    orch: ChatOrchestrator,
    persistence: ChatPersistenceService,
    turn_ctx: Any,
    prompt: str,
    model_name: str,
    gen_kwargs: dict[str, Any],
    orch_ctx: Any,
    agent_trace: list[dict[str, Any]] | None,
    usage_prefix: dict[str, Any] | None = None,
    include_usage: bool = True,
) -> StreamingResponse:
    response_id = f"chatcmpl-{uuid4().hex[:8]}"
    request_id = getattr(req.state, "request_id", None) or response_id
    stream_task_id = f"strm-{uuid4().hex[:10]}"
    created = int(time.time())

    prev = _ACTIVE_STREAMS.get(turn_ctx.conversation_id)
    if prev is not None and not prev.done:
        prev.cancelled = True
        if prev.task and not prev.task.done():
            prev.task.cancel()

    session = _ActiveStreamSession(
        conversation_id=turn_ctx.conversation_id,
        user_id=str(turn_ctx.tenant_user_id),
        project_id=turn_ctx.project_id,
        user_message_id=turn_ctx.user_message_id,
        stream_task_id=stream_task_id,
    )
    _ACTIVE_STREAMS[turn_ctx.conversation_id] = session

    def chunk(delta, finish_reason=None, usage=None):
        payload = {
            "id": response_id,
            "object": "chat.completion.chunk",
            "created": created,
            "model": model_name,
            "user_id": turn_ctx.tenant_user_id,
            "session_id": turn_ctx.conversation_id,
            "project_id": turn_ctx.project_id,
            "conversation_id": turn_ctx.conversation_id,
            "user_message_id": turn_ctx.user_message_id,
            "choices": [{
                "index": 0,
                "delta": delta,
                "finish_reason": finish_reason,
            }],
        }
        if usage is not None:
            payload["usage"] = usage
        return "data: " + json.dumps(payload) + "\n\n"

    def emit(raw: str):
        session.chunks.append(raw)
        for sub in list(session.subscribers):
            sub.put_nowait(raw)

    def combined_usage(usage):
        if usage is None and usage_prefix is None:
            return None
        keys = ("prompt_tokens", "completion_tokens", "total_tokens")
        return {
            key: (usage or {}).get(key, 0) + (usage_prefix or {}).get(key, 0)
            for key in keys
        }

    async def run_stream():
        collected: list[str] = []
        completed_normally = False
        stream_usage: dict[str, Any] | None = None
        stopped_at = _STOPPED_CONVERSATIONS.pop(turn_ctx.conversation_id, None)
        if stopped_at is not None and (time.monotonic() - stopped_at) < 30.0:
            session.cancelled = True
        try:
            emit(chunk({"role": "assistant"}))
            if not session.cancelled:
                async with orch.vram_gate:
                    async for token in service.stream_llm(prompt, chat_id=stream_task_id, **gen_kwargs):
                        if session.cancelled:
                            await service.cancel_request(stream_task_id)
                            break
                        collected.append(token)
                        emit(chunk({"content": token}))
            if not session.cancelled:
                completed_normally = True
                stream_usage = combined_usage(service.pop_last_usage(stream_task_id))
                if include_usage:
                    emit(chunk({}, finish_reason="stop", usage=stream_usage))
                else:
                    emit(chunk({}, finish_reason="stop"))
                emit("data: [DONE]\n\n")
        except asyncio.CancelledError:
            session.cancelled = True
            await service.cancel_request(stream_task_id)
        except Exception as exc:
            logger.error("Managed stream %s failed: %s", stream_task_id, exc, exc_info=True)
        finally:
            if not completed_normally:
                await service.cancel_request(stream_task_id)
                stream_usage = combined_usage(service.pop_last_usage(stream_task_id))
            if orch_ctx is not None and orch_ctx.citations:
                orch_ctx.citations = deduplicate_citations(orch_ctx.citations)
            final_answer = "".join(collected)
            if final_answer:
                final_answer = strip_leaked_tool_calls(final_answer)
                final_answer = strip_ungrounded_citations(
                    final_answer, orch_ctx.citations if orch_ctx else None
                )
            await persistence.finalize_turn(
                turn_ctx=turn_ctx,
                content=final_answer,
                model_used=model_name,
                request_id=request_id,
                finish_reason="stop" if completed_normally else None,
                status="completed" if completed_normally else "cancelled",
                usage=stream_usage,
                agent_trace=agent_trace,
                citations=orch_ctx.citations if orch_ctx else None,
            )
            if orch_ctx is not None:
                await orch.memory.record_chat_turn(
                    query=orch_ctx.user_query,
                    answer=final_answer,
                    model_used=model_name,
                    route=orch_ctx.route,
                    user_id=turn_ctx.tenant_user_id,
                    session_id=turn_ctx.conversation_id,
                )
            session.done = True
            for sub in list(session.subscribers):
                sub.put_nowait(None)
            if _ACTIVE_STREAMS.get(turn_ctx.conversation_id) is session:
                _ACTIVE_STREAMS.pop(turn_ctx.conversation_id, None)

    session.task = asyncio.create_task(run_stream())

    return StreamingResponse(
        _subscribe_sse(session),
        media_type="text/event-stream",
        headers={
            "Cache-Control": "no-cache",
            "X-Accel-Buffering": "no",
            "X-Project-ID": turn_ctx.project_id,
            "X-Conversation-ID": turn_ctx.conversation_id,
            "X-User-Message-ID": turn_ctx.user_message_id,
        },
    )


@llmRouter.post("/chat/stop/{conversation_id}")
async def stop_active_stream(
    conversation_id: str,
    current_user: dict = Depends(get_current_active_user),
    service: LlmService = Depends(get_repo),
):
    """Explicitly cancel an active background generation stream for a conversation."""
    session = _ACTIVE_STREAMS.get(conversation_id)
    if session is None or session.done:
        _STOPPED_CONVERSATIONS[conversation_id] = time.monotonic()
        return {"stopped": False, "conversation_id": conversation_id}
    user_id = str(current_user.get("id") or "")
    is_admin = bool(current_user.get("is_admin"))
    if session.user_id != user_id and not is_admin:
        raise HTTPException(status_code=403, detail="Not authorized to stop this conversation stream")
    session.cancelled = True
    await service.cancel_request(session.stream_task_id)
    for sub in list(session.subscribers):
        sub.put_nowait(None)
    return {"stopped": True, "conversation_id": conversation_id}


@llmRouter.get("/chat/stream/{conversation_id}")
async def resume_active_stream(
    conversation_id: str,
    current_user: dict = Depends(get_current_active_user),
):
    """Reconnect to an in-progress generation stream after a page refresh."""
    session = _ACTIVE_STREAMS.get(conversation_id)
    if session is None or session.done:
        return Response(status_code=204)
    user_id = str(current_user.get("id") or "")
    is_admin = bool(current_user.get("is_admin"))
    if session.user_id != user_id and not is_admin:
        raise HTTPException(status_code=403, detail="Not authorized to access this conversation stream")
    return StreamingResponse(
        _subscribe_sse(session),
        media_type="text/event-stream",
        headers={
            "Cache-Control": "no-cache",
            "X-Accel-Buffering": "no",
            "X-Project-ID": session.project_id,
            "X-Conversation-ID": session.conversation_id,
            "X-User-Message-ID": session.user_message_id,
        },
    )


def _extract_latest_user_text(messages: list[ChatMessage]) -> str:
    """Extract the latest user message text (handles plain string and multimodal content arrays)."""
    for m in reversed(messages or []):
        if getattr(m, "role", None) == "user":
            content = getattr(m, "content", "")
            if isinstance(content, str) and content.strip():
                return content.strip()
            if isinstance(content, list):
                parts = [
                    str(p.get("text", "")).strip()
                    for p in content
                    if isinstance(p, dict) and p.get("type") == "text" and p.get("text")
                ]
                joined = " ".join(p for p in parts if p)
                if joined:
                    return joined
    return ""


@llmRouter.post("/chat/completions")
async def completion(
    req: Request,
    request: ChatRequest | None = Form(default=None, description="ChatRequest JSON"),
    image: UploadFile | None = File(
        default=None,
        description="Optional file or image upload (auto-detects Images, PDF, Scanned PDF, DOCX, XLSX, CSV, ZIP, JSON, TXT, Code strictly in RAM)",
    ),
    agentic_mode: bool | None = Form(
        default=None,
        description="Optional Form override: True enables autonomous multi-step ReAct Agentic tool loop",
    ),
    max_agent_steps: int | None = Form(
        default=None,
        description="Optional Form override: Max ReAct agent hops (1..6) when agentic_mode=True",
    ),
    project_id: str | None = Form(
        default=None,
        description="Optional Project UUID (auto-uses/creates Default Project on 1st message)",
    ),
    conversation_id: str | None = Form(
        default=None,
        description="Optional existing Conversation UUID to continue",
    ),
    parent_message_id: str | None = Form(
        default=None,
        description="Optional parent Message UUID for branching",
    ),
    current_user: dict = Depends(get_current_active_user),
    db: AsyncSession = Depends(get_db),
    service: LlmService = Depends(get_repo),
):
    uploaded_bytes: bytes | None = None
    uploaded_filename: str | None = None
    uploaded_kind: str | None = None
    ctype = req.headers.get("content-type", "").lower()

    if ctype.startswith("application/json"):
        body = await req.json()
        request = ChatRequest(**body)
    else:
        if request is None:
            raise MissingRequestFieldError("Missing 'request' JSON form field")
        if agentic_mode is not None:
            request.agentic_mode = agentic_mode
        if max_agent_steps is not None:
            request.max_agent_steps = max(1, min(int(max_agent_steps), 6))
        if project_id is not None:
            request.project_id = project_id
        if conversation_id is not None:
            request.conversation_id = conversation_id
        if parent_message_id is not None:
            request.parent_message_id = parent_message_id
        if image is not None and image.filename:
            uploaded_bytes = await image.read()
            uploaded_filename = image.filename
            if not uploaded_bytes:
                raise InvalidFileError("Uploaded file is empty")
            if len(uploaded_bytes) > MAX_IMAGE_UPLOAD_BYTES:
                raise FileTooLargeError("Uploaded file exceeds 15MB limit")
            uploaded_kind, _ = detect_upload_kind(uploaded_bytes, uploaded_filename)

    active_model = await _require_loaded_model(service, request.model)
    request.model = active_model

    # Auto-create/continue Project -> Conversation -> User Message (authenticated user only)
    persistence = ChatPersistenceService(db)
    latest_user_text = _extract_latest_user_text(request.messages)
    turn_ctx = await persistence.prepare_turn(
        current_user=current_user,
        model_name=active_model,
        user_text=latest_user_text or (uploaded_filename or "New Chat"),
        project_id=getattr(request, "project_id", None),
        conversation_id=getattr(request, "conversation_id", None),
        session_id=getattr(request, "session_id", None) or req.headers.get("x-session-id"),
        parent_message_id=getattr(request, "parent_message_id", None),
        parent_message_id_explicit=getattr(request, "parent_message_id_explicit", False),
    )
    tenant_user_id = turn_ctx.tenant_user_id
    tenant_session_id = turn_ctx.conversation_id
    if turn_ctx.project_custom_instructions:
        request.messages = [
            ChatMessage(role="system", content=turn_ctx.project_custom_instructions),
            *request.messages,
        ]
    logger.info(
        f"Chat request - Model: {request.model}, User: {tenant_user_id}, Project: {turn_ctx.project_id}, "
        f"Conversation: {tenant_session_id}, Messages: {len(request.messages)}, Upload: {uploaded_filename} ({uploaded_kind})"
    )

    # Check if request includes image and ensure vision model is loaded (or remote url available)
    has_image_input = (uploaded_kind == "image") or bool(getattr(request, "image_base64", None))
    if not has_image_input and request.messages:
        for m in request.messages:
            if isinstance(m.content, list):
                for p in m.content:
                    if isinstance(p, dict) and p.get("type") == "image_url":
                        has_image_input = True
                        break
    if has_image_input:
        _require_loaded_vision_model(_orchestrator)

    use_stream = request.stream if request.stream is not None else settings.STREAM_RESPONSE
    if use_stream:
        async def _prepare_for_stream(session: _ActiveStreamSession) -> dict[str, Any]:
            is_agentic_inner = bool(
                getattr(request, "agentic_mode", False)
                or (
                    request.tool_choice != "none"
                    and _has_design_intent(latest_user_text)
                )
            )
            max_steps_inner = int(getattr(request, "max_agent_steps", 3) or 3)
            orch_ctx_inner = None
            should_orch = settings.ORCH_ENABLED and (
                is_agentic_inner
                or getattr(request, "use_orchestrator", True)
                or getattr(request, "use_web", None) is True
                or getattr(request, "use_rag", None) is True
                or uploaded_bytes is not None
                or getattr(request, "image_base64", None) is not None
            )
            eff_force_web = getattr(request, "use_web", None)
            if eff_force_web is None and request.tools and request.tool_choice != "none" and not is_agentic_inner:
                eff_force_web = False

            if should_orch:
                orch_ctx_inner = await _orchestrator.prepare_context(
                    request.messages,
                    file_bytes=uploaded_bytes,
                    filename=uploaded_filename,
                    image_base64=getattr(request, "image_base64", None),
                    force_web=eff_force_web,
                    force_rag=getattr(request, "use_rag", None),
                    user_id=tenant_user_id,
                    session_id=tenant_session_id,
                    model_name=active_model,
                    agentic_mode=is_agentic_inner,
                )
                raw_msgs = orch_ctx_inner.enriched_messages
            else:
                from App.core.orchestrator import get_model_base_prompt
                base_persona = get_model_base_prompt(active_model)
                user_sys = [
                    m.content for m in request.messages
                    if m.role == "system" and isinstance(m.content, str) and m.content.strip()
                ]
                non_sys = [
                    {
                        "role": m.role,
                        "content": m.content if isinstance(m.content, str) else json.dumps(m.content),
                    }
                    for m in request.messages
                    if m.role != "system"
                ]
                sys_body = base_persona
                if user_sys:
                    sys_body += "\n\n[User Custom Instructions]:\n" + "\n\n".join(f"- {s}" for s in user_sys)
                raw_msgs = [{"role": "system", "content": sys_body}] + non_sys

            if not raw_msgs:
                raw_msgs = [{"role": "user", "content": "Hello"}]

            if is_agentic_inner:
                has_docs = (
                    (getattr(request, "use_rag", None) is not False)
                    and (
                        (orch_ctx_inner is not None and orch_ctx_inner.document_report is not None)
                        or await _orchestrator.memory.has_tenant_documents(tenant_user_id, tenant_session_id)
                    )
                )
                has_imgs = (
                    has_image_input
                    or await _orchestrator.memory.has_tenant_images(tenant_user_id, tenant_session_id)
                )
                q_tools = orch_ctx_inner.user_query if orch_ctx_inner is not None else ""
                tools_inner = _merge_agentic_and_client_tools(
                    _orchestrator,
                    request.tools,
                    allow_web=(getattr(request, "use_web", None) is not False),
                    allow_rag=has_docs,
                    has_local_images=has_imgs,
                    allow_weather=_has_weather_intent(q_tools),
                )
            else:
                tools_inner = request.tools

            base_for_agent = [dict(m) for m in raw_msgs]
            if not is_agentic_inner:
                raw_msgs = _inject_tools_into_messages(raw_msgs, tools_inner, request.tool_choice)
                prompt_inner = await service.format_messages_native(raw_msgs, tools=tools_inner)
            else:
                prompt_inner = ""

            gk: dict[str, Any] = {}
            for key in ("temperature", "max_tokens", "top_p", "top_k", "stop", "repeat_penalty", "response_format"):
                val = getattr(request, key, None)
                if val is not None:
                    gk[key] = val

            trace_inner: list[dict[str, Any]] | None = None
            if not session.cancelled and is_agentic_inner and tools_inner:
                loop_pre = await _execute_hybrid_react_loop(
                    service=service,
                    orch=_orchestrator,
                    orch_ctx=orch_ctx_inner,
                    base_messages=base_for_agent,
                    active_tools=tools_inner,
                    tool_choice=request.tool_choice,
                    gen_kwargs=gk,
                    user_id=tenant_user_id,
                    session_id=tenant_session_id,
                    max_steps=max_steps_inner,
                    is_agentic=is_agentic_inner,
                    client_tools=request.tools,
                    prepare_for_final_stream=True,
                )
                trace_inner = loop_pre.get("agent_trace")
                if loop_pre["stream_messages"] is not None:
                    prompt_inner = await service.format_messages_native(loop_pre["stream_messages"])

            return {
                "prompt": prompt_inner,
                "gen_kwargs": gk,
                "orch_ctx": orch_ctx_inner,
                "agent_trace": trace_inner,
            }

        include_usage = bool(request.stream_options and request.stream_options.get("include_usage"))
        return _stream_deferred_turn(
            req=req,
            service=service,
            orch=_orchestrator,
            persistence=persistence,
            turn_ctx=turn_ctx,
            model_name=request.model,
            prepare_fn=_prepare_for_stream,
            include_usage=include_usage,
        )

    # ============================================
    # 1. ORCHESTRATION (RAG + WEB SEARCH + DIRECT URL SCRAPE + VISION + UNIVERSAL DOC PARSER)
    # ============================================
    is_agentic = bool(
        getattr(request, "agentic_mode", False)
        or (
            request.tool_choice != "none"
            and _has_design_intent(latest_user_text)
        )
    )
    max_agent_steps = int(getattr(request, "max_agent_steps", 3) or 3)
    orch_ctx = None
    should_orchestrate = settings.ORCH_ENABLED and (
        is_agentic
        or getattr(request, "use_orchestrator", True)
        or getattr(request, "use_web", None) is True
        or getattr(request, "use_rag", None) is True
        or uploaded_bytes is not None
        or getattr(request, "image_base64", None) is not None
    )
    effective_force_web = getattr(request, "use_web", None)
    if effective_force_web is None and request.tools and request.tool_choice != "none" and not is_agentic:
        # Do not pre-empt explicit external function-calling tools with background web scraping unless use_web=True
        effective_force_web = False

    if should_orchestrate:
        orch_ctx = await _orchestrator.prepare_context(
            request.messages,
            file_bytes=uploaded_bytes,
            filename=uploaded_filename,
            image_base64=getattr(request, "image_base64", None),
            force_web=effective_force_web,
            force_rag=getattr(request, "use_rag", None),
            user_id=tenant_user_id,
            session_id=tenant_session_id,
            model_name=active_model,
            agentic_mode=is_agentic,
        )
        raw_messages = orch_ctx.enriched_messages
        logger.info(
            f"🧭 Orchestrator route={orch_ctx.route.model_dump()} | user={tenant_user_id} | session={tenant_session_id} | "
            f"doc={f'{orch_ctx.document_report.file_type}:{orch_ctx.document_report.doc_profile}' if orch_ctx.document_report else None} | "
            f"citations={len(orch_ctx.citations)} | metrics={orch_ctx.metrics_ms}"
        )
    else:
        from App.core.orchestrator import get_model_base_prompt
        base_persona = get_model_base_prompt(active_model)
        user_sys = [
            m.content for m in request.messages
            if m.role == "system" and isinstance(m.content, str) and m.content.strip()
        ]
        non_sys = [
            {
                "role": m.role,
                "content": m.content if isinstance(m.content, str) else json.dumps(m.content),
            }
            for m in request.messages
            if m.role != "system"
        ]
        sys_body = base_persona
        if user_sys:
            sys_body += "\n\n[User Custom Instructions]:\n" + "\n\n".join(f"- {s}" for s in user_sys)
        raw_messages = [{"role": "system", "content": sys_body}] + non_sys

    if not raw_messages:
        raw_messages = [{"role": "user", "content": "Hello"}]

    if is_agentic:
        has_tenant_docs_for_tools = (
            (getattr(request, "use_rag", None) is not False)
            and (
                (orch_ctx is not None and orch_ctx.document_report is not None)
                or await _orchestrator.memory.has_tenant_documents(tenant_user_id, tenant_session_id)
            )
        )
        has_tenant_imgs_for_tools = (
            has_image_input
            or await _orchestrator.memory.has_tenant_images(tenant_user_id, tenant_session_id)
        )
        q_for_tools = orch_ctx.user_query if orch_ctx is not None else ""
        active_tools = _merge_agentic_and_client_tools(
            _orchestrator,
            request.tools,
            allow_web=(getattr(request, "use_web", None) is not False),
            allow_rag=has_tenant_docs_for_tools,
            has_local_images=has_tenant_imgs_for_tools,
            allow_weather=_has_weather_intent(q_for_tools),
        )
    else:
        active_tools = request.tools
    base_messages_for_agent = [dict(m) for m in raw_messages]
    if not is_agentic:
        raw_messages = _inject_tools_into_messages(raw_messages, active_tools, request.tool_choice)
        prompt = await service.format_messages_native(raw_messages, tools=active_tools)
    else:
        prompt = ""

    logger.info(f"📝 Prompt: {len(prompt)} chars")
    logger.info(f"📄 Preview: {prompt[:150]}...")

    # ============================================
    # 2. CALL THE LOADED LLM (NO AUTO-LOAD)
    # ============================================
    gen_kwargs = {}
    if getattr(request, 'temperature', None) is not None:
        gen_kwargs["temperature"] = request.temperature
    if getattr(request, 'max_tokens', None) is not None:
        gen_kwargs["max_tokens"] = request.max_tokens
    if getattr(request, 'top_p', None) is not None:
        gen_kwargs["top_p"] = request.top_p
    if getattr(request, 'top_k', None) is not None:
        gen_kwargs["top_k"] = request.top_k
    if getattr(request, 'stop', None) is not None:
        gen_kwargs["stop"] = request.stop
    if getattr(request, 'repeat_penalty', None) is not None:
        gen_kwargs["repeat_penalty"] = request.repeat_penalty
    if getattr(request, 'response_format', None) is not None:
        gen_kwargs["response_format"] = request.response_format

    use_stream = request.stream if request.stream is not None else settings.STREAM_RESPONSE
    if use_stream:
        stream_agent_trace: list[dict[str, Any]] | None = None
        if is_agentic and active_tools:
            loop_pre = await _execute_hybrid_react_loop(
                service=service,
                orch=_orchestrator,
                orch_ctx=orch_ctx,
                base_messages=base_messages_for_agent,
                active_tools=active_tools,
                tool_choice=request.tool_choice,
                gen_kwargs=gen_kwargs,
                user_id=tenant_user_id,
                session_id=tenant_session_id,
                max_steps=max_agent_steps,
                is_agentic=is_agentic,
                client_tools=request.tools,
                prepare_for_final_stream=True,
            )
            stream_agent_trace = loop_pre.get("agent_trace")
            if loop_pre["stream_messages"] is not None:
                prompt = await service.format_messages_native(loop_pre["stream_messages"])
        include_usage = bool(request.stream_options and request.stream_options.get("include_usage"))
        return _stream_completion_response(
            req=req,
            service=service,
            orch=_orchestrator,
            persistence=persistence,
            turn_ctx=turn_ctx,
            prompt=prompt,
            model_name=request.model,
            gen_kwargs=gen_kwargs,
            orch_ctx=orch_ctx,
            agent_trace=stream_agent_trace,
            include_usage=include_usage,
        )

    agent_trace: list[dict[str, Any]] | None = None
    if is_agentic or active_tools:
        t_ag0 = time.perf_counter()
        loop_res = await _execute_hybrid_react_loop(
            service=service,
            orch=_orchestrator,
            orch_ctx=orch_ctx,
            base_messages=base_messages_for_agent,
            active_tools=active_tools,
            tool_choice=request.tool_choice,
            gen_kwargs=gen_kwargs,
            user_id=tenant_user_id,
            session_id=tenant_session_id,
            max_steps=max_agent_steps if is_agentic else 1,
            is_agentic=is_agentic,
            client_tools=request.tools,
        )
        content = loop_res["content"]
        tool_calls = loop_res["tool_calls"]
        finish_reason = loop_res["finish_reason"]
        exact_usage = loop_res["usage"]
        agent_trace = loop_res["agent_trace"] if is_agentic else (loop_res["agent_trace"] or None)
        if orch_ctx is not None and is_agentic:
            orch_ctx.metrics_ms["agent_loop_ms"] = round((time.perf_counter() - t_ag0) * 1000, 2)
    else:
        async with _orchestrator.vram_gate:
            ai_msg = await service.chat_with_metadata(
                prompt=prompt,
                **gen_kwargs
            )
        content = ai_msg.content if hasattr(ai_msg, "content") else str(ai_msg)
        meta = getattr(ai_msg, "response_metadata", {}) or {}
        exact_usage = meta.get("usage", {"prompt_tokens": 0, "completion_tokens": 0, "total_tokens": 0})
        tool_calls = None
        finish_reason = meta.get("finish_reason", "stop")

    if orch_ctx is not None and orch_ctx.citations:
        orch_ctx.citations = deduplicate_citations(orch_ctx.citations)
    if content and not tool_calls:
        content = strip_leaked_tool_calls(content)
        content = strip_ungrounded_citations(content, orch_ctx.citations if orch_ctx else None)

    if orch_ctx is not None and content:
        await _orchestrator.memory.record_chat_turn(
            query=orch_ctx.user_query,
            answer=content,
            model_used=request.model,
            route=orch_ctx.route,
            user_id=tenant_user_id,
            session_id=tenant_session_id,
        )

    response_id = f"chatcmpl-{uuid4().hex[:8]}"
    req_id = getattr(req.state, "request_id", None) or response_id
    assistant_msg_id = await persistence.finalize_turn(
        turn_ctx=turn_ctx,
        content=content,
        model_used=request.model,
        request_id=req_id,
        finish_reason=finish_reason,
        status="completed",
        usage=exact_usage,
        agent_trace=agent_trace,
        citations=orch_ctx.citations if orch_ctx else None,
        tool_calls_out=tool_calls,
    )

    logger.info(f"✅ LLM response received (agentic={is_agentic}, steps={len(agent_trace or [])}): {(content or '')[:100]}...")

    return ChatResponse(
        id=response_id,
        object="chat.completion",
        created=int(time.time()),
        model=request.model,
        user_id=tenant_user_id,
        session_id=tenant_session_id,
        project_id=turn_ctx.project_id,
        conversation_id=turn_ctx.conversation_id,
        user_message_id=turn_ctx.user_message_id,
        assistant_message_id=assistant_msg_id,
        choices=[
            ChatChoice(
                index=0,
                message=ChatMessage(
                    role="assistant",
                    content=None if tool_calls else content,
                    tool_calls=tool_calls,
                ),
                finish_reason=finish_reason,
            )
        ],
        usage=exact_usage,
        agentic_mode=is_agentic,
        agent_trace=agent_trace,
        citations=[c.model_dump() for c in orch_ctx.citations] if (orch_ctx and orch_ctx.citations) else None,
    )


# @llmRouter.post("/chat/completions")
# async def completion(request: ChatRequest, req: Request, service: LlmService = Depends(get_repo)):
#     try:
#         logger.info(f"Chat request - Model: {request.model}, Messages: {len(request.messages)}")
        
#         # ============================================
#         # 1. CHECK IF REPOSITORY IS READY
#         # ============================================
#         if not await service.is_ready():
#             logger.warning("Repository not ready - attempting to initialize...")
#             try:
#                 await service.initialize(model_name=request.model)
#                 logger.info(f"Repository initialized with model: {request.model}")
#             except Exception as e:
#                 logger.error(f"Failed to initialize repository: {e}")
#                 return ChatResponse(
#                     id=f"chatcmpl-{uuid4().hex[:8]}",
#                     object="chat.completion",
#                     created=int(time.time()),
#                     model=request.model,
#                     choices=[
#                         ChatChoice(
#                             index=0,
#                             message=ChatMessage(
#                                 role="assistant",
#                                 content=f"Error: Model '{request.model}' not loaded. Error: {str(e)}"
#                             ),
#                             finish_reason="error"
#                         )
#                     ],
#                     usage={"prompt_tokens": 0, "completion_tokens": 0, "total_tokens": 0}
#                 )
        
#         # ============================================
#         # 2. BUILD PROMPT FROM MESSAGES
#         # ============================================
#         prompt = ""
#         for msg in request.messages:
#             if msg.role == "system":
#                 prompt += f"[SYSTEM] {msg.content}\n"
#             elif msg.role == "user":
#                 prompt += f"[USER] {msg.content}\n"
#             elif msg.role == "assistant":
#                 prompt += f"[ASSISTANT] {msg.content}\n"
        
#         prompt += "[ASSISTANT] "
        
#         if not prompt or prompt == "[ASSISTANT] ":
#             prompt = "[USER] Hello\n[ASSISTANT] "
        
#         # ============================================
#         # 3. CALL THE LLM with safe parameter handling
#         # ============================================
#         logger.info(f"Sending prompt to LLM: {prompt[:100]}...")
        
#         # Build kwargs safely
#         gen_kwargs = {
#             "temperature": request.temperature,
#             "max_tokens": request.max_tokens,
#         }
        
#         # Only add optional params if they exist
#         if hasattr(request, 'top_p') and request.top_p is not None:
#             gen_kwargs["top_p"] = request.top_p
        
#         if hasattr(request, 'top_k') and request.top_k is not None:
#             gen_kwargs["top_k"] = request.top_k
        
#         if hasattr(request, 'stop') and request.stop is not None:
#             gen_kwargs["stop"] = request.stop
        
#         response = await service.chat(
#             prompt=prompt,
#             **gen_kwargs
#         )
        
#         content = response if isinstance(response, str) else str(response)
        
#         logger.info(f"LLM response received: {content[:100]}...")
        
#         return ChatResponse(
#             id=f"chatcmpl-{uuid4().hex[:8]}",
#             object="chat.completion",
#             created=int(time.time()),
#             model=request.model,
#             choices=[
#                 ChatChoice(
#                     index=0,
#                     message=ChatMessage(
#                         role="assistant",
#                         content=content
#                     ),
#                     finish_reason="stop"
#                 )
#             ],
#             usage={
#                 "prompt_tokens": len(prompt.split()),
#                 "completion_tokens": len(content.split()),
#                 "total_tokens": len(prompt.split()) + len(content.split())
#             }
#         )
        
#     except Exception as e:
#         logger.error(f"Error in chat completion: {e}")
#         logger.error(traceback.format_exc())
#         raise HTTPException(
#             status_code=status.HTTP_500_INTERNAL_SERVER_ERROR,
#             detail=f"Error occurred during chat with LLM: {str(e)}"
#         )

# ============================================
# LOAD MODEL ENDPOINT
# ============================================

@llmRouter.post("/load_model")
async def load_model(
    model_name: str,
    current_user: dict = Depends(require_permission([Permission.ADMIN_MODELS_LOAD])),
    service: LlmService = Depends(get_repo),
):
    """
    Load a specific model into the repository.
    If the model is already loaded, just return a message saying so.
    """
    is_ready = await service.is_ready()
    loaded_models = await service.get_loaded_models_list()

    if is_ready and model_name in loaded_models:
        logger.info(f"Model '{model_name}' is already loaded")
        return {
            "status": "already_loaded",
            "message": f"Model '{model_name}' is already loaded and ready to use",
            "model": model_name,
            "ready": True,
            "loaded_models": loaded_models,
        }

    if is_ready and loaded_models:
        current_model = loaded_models[0]
        logger.info(f"Unloading current model '{current_model}' to load '{model_name}'")
        await service.shutdown()
        logger.info(f"Model '{current_model}' unloaded successfully")

    logger.info(f"Loading model '{model_name}'...")
    await service.initialize(model_name=model_name)

    return {
        "status": "success",
        "message": f"Model '{model_name}' loaded successfully",
        "model": model_name,
        "ready": await service.is_ready(),
        "loaded_models": await service.get_loaded_models_list(),
    }


# ============================================
# UNLOAD MODEL ENDPOINT
# ============================================

@llmRouter.post("/unload_model")
async def unload_model(
    current_user: dict = Depends(require_permission([Permission.ADMIN_MODELS_UNLOAD])),
    service: LlmService = Depends(get_repo),
):
    """
    Unload the currently loaded model.
    If no model is loaded, just return a message saying so.
    """
    is_ready = await service.is_ready()
    loaded_models = await service.get_loaded_models_list()

    if not is_ready or not loaded_models:
        logger.info("No model is currently loaded")
        return {
            "status": "already_unloaded",
            "message": "ℹ️ No model is currently loaded. Nothing to unload.",
            "ready": False,
            "loaded_models": [],
        }

    current_model = loaded_models[0]
    logger.info(f"Unloading model '{current_model}'...")
    await service.shutdown()
    logger.info(f"Model '{current_model}' unloaded successfully")

    return {
        "status": "success",
        "message": f"✅ Model '{current_model}' unloaded successfully",
        "unloaded_model": current_model,
        "ready": await service.is_ready(),
        "loaded_models": await service.get_loaded_models_list(),
    }


# ============================================
# HEALTH CHECK ENDPOINT
# ============================================

@llmRouter.get("/health")
async def health_check(service: LlmService = Depends(get_repo)):
    """Check if the LLM service is ready."""
    is_ready = await service.is_ready()
    loaded_models = await service.get_loaded_models_list()
    return {
        "status": "healthy" if is_ready else "unhealthy",
        "ready": is_ready,
        "models_loaded": len(loaded_models),
        "loaded_models": loaded_models,
        "message": "LLM service is ready" if is_ready else "No model loaded. Call /load_model first.",
    }


# ============================================
# MODELS LIST ENDPOINT
# ============================================

@llmRouter.get("/models")
async def get_dir_models(
    current_user: dict = Depends(require_permission([Permission.ADMIN_MODELS_VIEW])),
    service: LlmService = Depends(get_repo),
):
    """Get list of available models from the directory."""
    models = await service.get_models_cdir()
    return {
        "object": "list",
        "data": [
            {
                "id": model["filename"],
                "object": "model",
                "created": int(time.time()),
                "owned_by": "local",
                "path": model["path"],
            }
            for model in models
        ],
    }


# ============================================
# ACTIVE MODEL ENDPOINT
# ============================================

@llmRouter.get("/active_model")
async def get_active_model(
    current_user: dict = Depends(get_current_active_user),
    service: LlmService = Depends(get_repo),
):
    """View the currently active/loaded model and runtime hardware configuration."""
    is_ready = await service.is_ready()
    loaded_models = await service.get_loaded_models_list()
    return {
        "ready": is_ready,
        "active_model": loaded_models[0] if loaded_models else None,
        "loaded_models": loaded_models,
        "orchestrator_enabled": settings.ORCH_ENABLED,
        "vision_model": settings.ORCH_VISION_MODEL,
        "config": {
            "n_ctx": service.n_ctx,
            "n_gpu_layers": service.n_gpu_layers,
            "n_batch": service.n_batch,
            "n_threads": service.n_threads,
            "continuous_batch_slots": service.continuous_batch_slots,
        },
    }


# ============================================
# VECTOR DB HISTORY & SEARCH ENDPOINTS
# ============================================

async def _resolve_history_view_target_uid(
    current_user: dict,
    requested_user_id: str | None,
    db: AsyncSession,
) -> str | None:
    """
    Enforce RBAC for viewing/searching ChromaDB vector history:
      - Sole Admin: can view ANY user's history (or omit `user_id` to view all users).
      - Normal User: can ONLY view their own history (`current_user["id"]`).
      - Promoted User (`admin.users.promote` + `admin.history.view`):
        can view their own history OR any specific user explicitly assigned in their
        `referred_account_ids` — NEVER the Sole Admin and NEVER unassigned users.
    """
    clean_req = (requested_user_id or "").strip()
    if clean_req in ("", "string", "null", "None"):
        clean_req = ""

    caller_uid = str(current_user["id"])

    # 1. Sole Admin sees anyone (or all users when omitted)
    if is_real_admin(current_user):
        return clean_req or None

    # 2. Omitted or own user_id -> always allowed for authenticated user
    if not clean_req or clean_req == caller_uid:
        return caller_uid

    # 3. Requesting another user's history -> requires admin.users.promote + admin.history.view
    if not has_effective_permission(
        current_user, Permission.ADMIN_HISTORY_VIEW, bypass_admin=False
    ):
        raise PermissionDeniedError(
            "You can only view your own vector history. Viewing another user's history "
            "requires 'admin.users.promote' and 'admin.history.view' with assigned user IDs."
        )

    # 4. Target must be a valid integer ID explicitly assigned in referred_account_ids
    if not clean_req.isdigit():
        raise PermissionDeniedError(
            "You can only view vector history for numeric user IDs explicitly assigned to you."
        )

    target_uid_int = int(clean_req)
    assigned_ids = {int(x) for x in (current_user.get("referred_account_ids") or [])}
    if target_uid_int not in assigned_ids:
        raise PermissionDeniedError(
            f"User ID {target_uid_int} is not assigned to you for history viewing."
        )

    # 5. Sole Admin history is NEVER accessible to promoted non-admin users
    target_user = await UserRepository(db).get_by_id_include_deleted(target_uid_int)
    if target_user and (target_user.is_admin or target_user.user_role == "admin"):
        raise PermissionDeniedError(
            "Only the sole admin can view the sole admin's vector history."
        )

    return str(target_uid_int)


def _clean_optional_query_param(val: str | None) -> str | None:
    cleaned = (val or "").strip()
    if cleaned in ("", "string", "null", "None"):
        return None
    return cleaned


@llmRouter.get("/history")
async def view_vector_history(
    req: Request,
    collection: str = Query(default="chat_history", description="chat_history | web_cache | image_index | docs_rag"),
    user_id: str | None = Query(
        default=None,
        description="Optional user_id filter (Admin: any/all users; Normal user: own only; Promoted + admin.history.view: own or assigned referred_account_ids, never admin)",
    ),
    session_id: str | None = Query(default=None, description="Optional session_id filter"),
    limit: int = Query(default=20, ge=1, le=100),
    offset: int = Query(default=0, ge=0),
    current_user: dict = Depends(get_current_active_user),
    db: AsyncSession = Depends(get_db),
    orch: ChatOrchestrator = Depends(get_orchestrator),
):
    """View stored records from the local ChromaDB vector store with strict RBAC isolation."""
    if collection == "web_cache" and not is_real_admin(current_user):
        raise PermissionDeniedError("Only the sole admin can view the shared web_cache collection.")
    effective_uid = await _resolve_history_view_target_uid(current_user, user_id, db)
    clean_sid = _clean_optional_query_param(session_id)
    return await orch.memory.list_entries(
        collection_name=collection,
        limit=limit,
        offset=offset,
        user_id=effective_uid,
        session_id=clean_sid,
    )


@llmRouter.get("/history/search")
async def search_vector_history(
    req: Request,
    q: str = Query(..., min_length=1, description="Semantic search query"),
    collection: str = Query(default="chat_history", description="chat_history | web_cache | image_index | docs_rag"),
    user_id: str | None = Query(
        default=None,
        description="Optional user_id filter (Admin: any/all users; Normal user: own only; Promoted + admin.history.view: own or assigned referred_account_ids, never admin)",
    ),
    session_id: str | None = Query(default=None, description="Optional session_id filter"),
    n_results: int = Query(default=5, ge=1, le=20),
    current_user: dict = Depends(get_current_active_user),
    db: AsyncSession = Depends(get_db),
    orch: ChatOrchestrator = Depends(get_orchestrator),
):
    """Semantic search across ChromaDB history with strict RBAC isolation."""
    if collection not in orch.memory.VALID_COLLECTIONS:
        raise InvalidCollectionError(
            f"Invalid collection '{collection}'. Choose from {orch.memory.VALID_COLLECTIONS}"
        )
    if collection == "web_cache" and not is_real_admin(current_user):
        raise PermissionDeniedError("Only the sole admin can search the shared web_cache collection.")
    effective_uid = await _resolve_history_view_target_uid(current_user, user_id, db)
    clean_sid = _clean_optional_query_param(session_id)
    where = None if collection == "web_cache" else orch.memory.build_tenant_where(user_id=effective_uid, session_id=clean_sid)
    hits = await orch.memory.query(collection_name=collection, query=q, n_results=n_results, where=where)
    if collection != "web_cache" and effective_uid is not None:
        hits = [
            h for h in hits
            if isinstance(h, dict)
            and str((h.get("metadata") or {}).get("user_id", "")) == str(effective_uid)
        ]
    return {"query": q, "collection": collection, "user_id": effective_uid, "session_id": clean_sid, "count": len(hits), "results": hits}


def _resolve_strict_user_id(req: Request, explicit_user_id: str | None = None) -> str:
    """
    Resolve a non-empty tenant `user_id` for destructive delete endpoints.
    Priority: verified JWT (Bearer or CSO cookie) > explicit `user_id` > `X-User-ID`.
    Never falls back to a random UUID.
    """
    jwt_token: str | None = None
    auth_hdr = req.headers.get("authorization", "")
    if auth_hdr.lower().startswith("bearer "):
        jwt_token = auth_hdr.split(" ", 1)[1].strip()
    elif req.cookies.get("CSO"):
        jwt_token = req.cookies.get("CSO", "").strip()

    if jwt_token:
        payload = decode_jwt(jwt_token)
        if isinstance(payload, dict):
            jwt_uid = payload.get("id") or payload.get("user_id") or payload.get("sub")
            if jwt_uid is not None and str(jwt_uid).strip():
                return str(jwt_uid).strip()

    for candidate in (explicit_user_id, req.headers.get("x-user-id")):
        if candidate and candidate.strip() not in ("", "string", "null", "None"):
            return candidate.strip()

    raise MissingRequestFieldError(
        "user_id is required (authenticate via Bearer/CSO JWT, pass `user_id` query param, or send `X-User-ID` header)."
    )


@llmRouter.delete("/history/{session_id}")
async def delete_conversation_history(
    req: Request,
    session_id: str = FastAPIPath(..., min_length=1, description="Conversation / session_id to delete"),
    user_id: str | None = Query(
        default=None,
        description="Optional target user_id (Admin only; normal users can only delete their own)",
    ),
    collection: str | None = Query(
        default=None,
        description="Optional single collection (`chat_history | docs_rag | image_index`). Omit to wipe all 3.",
    ),
    include_sql: bool = Query(
        default=True,
        description="Also delete matching SQL conversation record (if user_id is numeric SQL user ID)",
    ),
    hard_delete: bool = Query(
        default=False,
        description="If true, permanently hard-delete SQL row; otherwise soft-delete (restorable)",
    ),
    current_user: dict = Depends(get_current_active_user),
    orch: ChatOrchestrator = Depends(get_orchestrator),
    db: AsyncSession = Depends(get_db),
):
    """
    Delete a single conversation's vectors (ChromaDB), in-RAM docs, and optional SQL record:
      - Normal user: can ONLY delete their own conversation history.
      - Sole Admin: can delete ANY user's conversation history (by `user_id`, or auto-resolved from `session_id`).
    """
    sid = session_id.strip()
    clean_uid = _clean_optional_query_param(user_id)
    clean_col = _clean_optional_query_param(collection)
    caller_uid = str(current_user["id"])
    chat_repo = ChatRepository(db)

    if is_real_admin(current_user):
        if clean_uid:
            uid = clean_uid
        else:
            existing_conv = await chat_repo.conversations.get_by_id(
                sid, user_id=None, include_deleted=True
            )
            uid = str(existing_conv.user_id) if existing_conv else caller_uid
    else:
        if clean_uid and clean_uid != caller_uid:
            raise PermissionDeniedError(
                "Normal users can only delete their own conversation history."
            )
        existing_conv = await chat_repo.conversations.get_by_id(
            sid, user_id=None, include_deleted=True
        )
        if existing_conv and str(existing_conv.user_id) != caller_uid:
            raise PermissionDeniedError(
                "You cannot delete another user's conversation history."
            )
        uid = caller_uid

    cols = [clean_col] if clean_col else None
    chroma_res = await orch.memory.delete_session(
        user_id=uid,
        session_id=sid,
        collections=cols,
    )

    sql_deleted = False
    if include_sql and uid.isdigit():
        sql_deleted = await chat_repo.conversations.delete_conversation(
            conversation_id=sid,
            user_id=int(uid),
            soft_delete=not hard_delete,
        )

    nothing_to_delete = (
        chroma_res["total_vectors_deleted"] == 0
        and chroma_res["ram_docs_cleared"] == 0
        and not sql_deleted
    )
    return {
        "status": "already_deleted" if nothing_to_delete else "deleted",
        "delete_mode": "hard" if hard_delete else "soft",
        "message": (
            f"Conversation '{sid}' is already deleted or does not exist."
            if nothing_to_delete
            else f"Conversation '{sid}' deleted successfully."
        ),
        **chroma_res,
        "already_deleted": nothing_to_delete,
        "sql_conversation_deleted": sql_deleted,
    }


@llmRouter.delete("/history")
async def delete_all_conversation_history(
    req: Request,
    user_id: str | None = Query(
        default=None,
        description="Target user_id to wipe all history for (Sole Admin only; defaults to admin's own ID if omitted)",
    ),
    collection: str | None = Query(
        default=None,
        description="Optional single collection (`chat_history | docs_rag | image_index`). Omit to wipe all 3.",
    ),
    include_sql: bool = Query(
        default=True,
        description="Also delete all matching SQL conversations for this user (if user_id is numeric SQL user ID)",
    ),
    hard_delete: bool = Query(
        default=False,
        description="If true, permanently hard-delete SQL rows; otherwise soft-delete (restorable)",
    ),
    current_user: dict = Depends(get_admin_user),
    orch: ChatOrchestrator = Depends(get_orchestrator),
    db: AsyncSession = Depends(get_db),
):
    """
    Delete ALL conversations' vectors (ChromaDB), in-RAM docs, and optional SQL records for a user.
    Restricted strictly to the Sole Admin (`403` for all normal & promoted users).
    """
    clean_uid = _clean_optional_query_param(user_id)
    clean_col = _clean_optional_query_param(collection)
    uid = clean_uid or str(current_user["id"])
    cols = [clean_col] if clean_col else None
    chroma_res = await orch.memory.delete_all_user_sessions(
        user_id=uid,
        collections=cols,
    )

    sql_deleted_count = 0
    if include_sql and uid.isdigit():
        sql_deleted_count = await ChatRepository(db).conversations.delete_all_conversations(
            user_id=int(uid),
            archived_only=False,
            soft_delete=not hard_delete,
        )

    nothing_to_delete = (
        chroma_res["total_vectors_deleted"] == 0
        and chroma_res["ram_docs_cleared"] == 0
        and sql_deleted_count == 0
    )
    return {
        "status": "already_deleted" if nothing_to_delete else "deleted",
        "delete_mode": "hard" if hard_delete else "soft",
        "message": (
            "All conversations for this user are already deleted (nothing to delete)."
            if nothing_to_delete
            else "All conversations deleted successfully."
        ),
        **chroma_res,
        "already_deleted": nothing_to_delete,
        "sql_conversations_deleted": sql_deleted_count,
    }


# ============================================
# WEB SEARCH TEST ENDPOINT
# ============================================

@llmRouter.get("/web_search/test")
async def test_web_search(
    q: str = Query(..., min_length=2, description="Test query for DuckDuckGo + ChromaDB ingestion"),
    bypass_cache: bool = Query(default=True, description="Set true to test live DuckDuckGo search"),
    orch: ChatOrchestrator = Depends(get_orchestrator),
):
    """Test DuckDuckGo web search, safe scraping, and ChromaDB ingestion."""
    t0 = time.perf_counter()
    results = await orch.web_tool.search_and_ingest(q, bypass_cache=bypass_cache)
    elapsed_ms = round((time.perf_counter() - t0) * 1000, 2)
    return {
        "status": "ok" if results else "no_results",
        "query": q,
        "bypass_cache": bypass_cache,
        "elapsed_ms": elapsed_ms,
        "count": len(results),
        "results": results,
    }


# ============================================
# VISION MODEL LIFECYCLE ENDPOINTS
# ============================================

@llmRouter.post("/vision/load_model")
async def load_vision_model_endpoint(
    model_name: str | None = Form(default=None, description="Optional vision GGUF model filename"),
    mmproj_name: str | None = Form(default=None, description="Optional vision mmproj projector filename"),
    gpu_layers: int | None = Form(default=None, description="GPU layers (0=CPU resident, -1=GPU)"),
    current_user: dict = Depends(require_permission([Permission.ADMIN_MODELS_LOAD])),
    orch: ChatOrchestrator = Depends(get_orchestrator),
):
    """Load a Vision GGUF model into memory and keep it resident for rapid subsequent OCR/vision inference."""
    result = await orch.vision_tool.load_model(
        model_name=model_name,
        mmproj_name=mmproj_name,
        gpu_layers=gpu_layers,
    )
    return {"status": "ok", "message": "Vision model loaded successfully", "data": result}


@llmRouter.post("/vision/unload_model")
async def unload_vision_model_endpoint(
    current_user: dict = Depends(require_permission([Permission.ADMIN_MODELS_UNLOAD])),
    orch: ChatOrchestrator = Depends(get_orchestrator),
):
    """Unload resident Vision model and free system memory."""
    result = await orch.vision_tool.unload_model()
    return {"status": "ok", "message": result.get("message", "Vision model unloaded"), "data": result}


@llmRouter.get("/vision/models")
async def list_vision_models_endpoint(
    current_user: dict = Depends(require_permission([Permission.ADMIN_MODELS_VIEW])),
    orch: ChatOrchestrator = Depends(get_orchestrator),
):
    """List available vision GGUF models and mmproj projectors strictly from VISION_MODEL_PATH."""
    return orch.vision_tool.list_vision_models()


@llmRouter.get("/vision/active_model")
async def get_active_vision_model_endpoint(
    current_user: dict = Depends(get_current_active_user),
    orch: ChatOrchestrator = Depends(get_orchestrator),
):
    """Get the currently loaded resident vision model and status."""
    return orch.vision_tool.get_active_model()


# ============================================
# IN-RAM IMAGE UPLOAD ENDPOINTS (NO DISK SAVE)
# ============================================

MAX_IMAGE_UPLOAD_BYTES = 15 * 1024 * 1024  # 15 MB RAM guard


@llmRouter.post("/vision/describe")
async def describe_uploaded_image(
    req: Request,
    image: UploadFile = File(..., description="Image file processed strictly in RAM"),
    prompt: str = Form(default="", description="Optional focus hint for the Vision model"),
    user_id: str | None = Form(default=None),
    session_id: str | None = Form(default=None),
    orch: ChatOrchestrator = Depends(get_orchestrator),
):
    """
    Pure Vision (VLM) OCR & description endpoint:
    Upload an image -> decode in RAM with Vision model (local or VISION_API_URL) -> index in ChromaDB isolated by (user_id, session_id).
    """
    _require_loaded_vision_model(orch)
    uid, sid = _resolve_tenant(req, explicit_user_id=user_id, explicit_session_id=session_id)
    image_bytes = await image.read()
    if not image_bytes:
        raise InvalidImageError("Uploaded image is empty")
    if len(image_bytes) > MAX_IMAGE_UPLOAD_BYTES:
        raise ImageTooLargeError("Image exceeds 15MB limit")

    t_vis0 = time.perf_counter()
    report = await orch.vision_tool.describe_and_index(
        image_bytes=image_bytes,
        user_hint=prompt,
        user_id=uid,
        session_id=sid,
    )
    vision_ms = round((time.perf_counter() - t_vis0) * 1000, 2)

    return {
        "status": "ok",
        "user_id": uid,
        "session_id": sid,
        "vision_report": report.model_dump(),
        "metrics_ms": {"vision_ms": vision_ms},
    }


@llmRouter.post("/chat/completions/upload")
async def chat_with_uploaded_image(
    req: Request,
    model: str = Form(...),
    prompt: str = Form(..., description="Main user prompt/question"),
    system_prompts: str | None = Form(
        default='[{"content": "You are a helpful AI assistant."}]',
        description='JSON list of system prompt objects for multi-chain system instructions, e.g. [{"content": "You are an expert..."}, {"content": "Be concise."}]',
    ),
    image: UploadFile | None = File(
        default=None,
        description="Optional file or image processed strictly in RAM (auto-detects Image, PDF, DOCX, XLSX, CSV, ZIP, TXT, Code)",
    ),
    project_id: str | None = Form(
        default=None,
        description="Optional Project UUID (leave empty on 1st message to auto-use/create Default Project)",
    ),
    conversation_id: str | None = Form(
        default=None,
        description="Optional Conversation UUID (leave empty on 1st message to auto-create; pass returned conversation_id to continue same chat)",
    ),
    parent_message_id: str | None = Form(
        default=None,
        description="Optional parent Message UUID for branching (auto-chains latest message when omitted)",
    ),
    parent_message_id_explicit: bool = Form(default=False),
    agentic_mode: bool = Form(
        default=False,
        description="False = Fast 1-pass pre-fetch mode; True = Multi-step ReAct Agentic mode where LLM chooses & chains DB/Web/Weather tools",
    ),
    max_agent_steps: int = Form(default=3, description="Max autonomous tool-calling iterations when agentic_mode=True (1..6)"),
    use_web: bool | None = Form(default=None),
    use_rag: bool | None = Form(default=None),
    temperature: float | None = Form(default=None),
    max_tokens: int | None = Form(default=None),
    stream: bool = Form(
        default=False,
        description="Return the completion as an SSE stream; false preserves the JSON response.",
    ),
    current_user: dict = Depends(get_current_active_user),
    db: AsyncSession = Depends(get_db),
    service: LlmService = Depends(get_repo),
    orch: ChatOrchestrator = Depends(get_orchestrator),
):
    """Chat with optional uploaded file/image + chained JSON list of system prompts + main user prompt (authenticated + auto-persisted)."""
    active_model = await _require_loaded_model(service, model)

    persistence = ChatPersistenceService(db)
    turn_ctx = await persistence.prepare_turn(
        current_user=current_user,
        model_name=active_model,
        user_text=prompt,
        project_id=project_id,
        conversation_id=conversation_id,
        session_id=req.headers.get("x-session-id"),
        parent_message_id=parent_message_id,
        parent_message_id_explicit=parent_message_id_explicit,
    )
    uid = turn_ctx.tenant_user_id
    sid = turn_ctx.conversation_id

    uploaded_bytes: bytes | None = None
    uploaded_filename: str | None = None
    if image is not None and image.filename:
        uploaded_bytes = await image.read()
        uploaded_filename = image.filename
        if not uploaded_bytes:
            raise InvalidFileError("Uploaded file is empty")
        if len(uploaded_bytes) > MAX_IMAGE_UPLOAD_BYTES:
            raise FileTooLargeError("Uploaded file exceeds 15MB limit")
        up_kind, _ = detect_upload_kind(uploaded_bytes, uploaded_filename)
        if up_kind == "image":
            _require_loaded_vision_model(orch)

    sys_chain = _parse_system_prompts_chain(system_prompts)
    if turn_ctx.project_custom_instructions:
        sys_chain.insert(0, {"content": turn_ctx.project_custom_instructions})
    messages_chain: list[dict[str, str]] = []
    if sys_chain:
        # Combine chained system prompts in order into the system role (and keep individual entries if supported)
        combined_sys = "\n\n".join(f"[System Instruction {i+1}]\n{s['content']}" if len(sys_chain) > 1 else s["content"] for i, s in enumerate(sys_chain))
        messages_chain.append({"role": "system", "content": combined_sys})
    messages_chain.append({"role": "user", "content": prompt})

    orch_ctx = await orch.prepare_context(
        messages_chain,
        file_bytes=uploaded_bytes,
        filename=uploaded_filename,
        force_web=use_web,
        force_rag=use_rag,
        user_id=uid,
        session_id=sid,
        model_name=active_model,
        agentic_mode=agentic_mode,
    )
    gen_kwargs = {k: v for k, v in {"temperature": temperature, "max_tokens": max_tokens}.items() if v is not None}

    agent_trace: list[dict[str, Any]] | None = None
    stream_prompt: str | None = None
    upload_usage: dict[str, Any] = {"prompt_tokens": 0, "completion_tokens": 0, "total_tokens": 0}
    if agentic_mode:
        has_up_docs = (use_rag is not False) and (
            orch_ctx.document_report is not None
            or await orch.memory.has_tenant_documents(uid, sid)
        )
        has_up_imgs = (
            orch_ctx.vision_report is not None
            or await orch.memory.has_tenant_images(uid, sid)
        )
        active_upload_tools = _merge_agentic_and_client_tools(
            orch,
            None,
            allow_web=(use_web is not False),
            allow_rag=has_up_docs,
            has_local_images=has_up_imgs,
            allow_weather=_has_weather_intent(prompt),
        )
        t_ag0 = time.perf_counter()
        loop_res = await _execute_hybrid_react_loop(
            service=service,
            orch=orch,
            orch_ctx=orch_ctx,
            base_messages=orch_ctx.enriched_messages,
            active_tools=active_upload_tools,
            tool_choice=None,
            gen_kwargs=gen_kwargs,
            user_id=uid,
            session_id=sid,
            max_steps=max_agent_steps,
            is_agentic=True,
            client_tools=None,
            prepare_for_final_stream=stream,
        )
        agent_trace = loop_res["agent_trace"]
        upload_usage = loop_res.get("usage") or upload_usage
        orch_ctx.metrics_ms["agent_loop_ms"] = round((time.perf_counter() - t_ag0) * 1000, 2)
        if stream:
            stream_prompt = await service.format_messages_native(loop_res["stream_messages"])
            content = ""
            extracted_calls = None
            finish_reason = "stop"
        else:
            content = loop_res["content"]
            extracted_calls = loop_res["tool_calls"]
            finish_reason = loop_res["finish_reason"]
    else:
        formatted_prompt = await service.format_messages_native(orch_ctx.enriched_messages)
        if stream:
            stream_prompt = formatted_prompt
            content = ""
        else:
            async with orch.vram_gate:
                response = await service.chat(prompt=formatted_prompt, **gen_kwargs)
            content = response if isinstance(response, str) else str(response)
        extracted_calls = None
        finish_reason = "stop"

    if stream:
        if stream_prompt is None:
            raise RuntimeError("Streaming was requested but no final prompt was prepared.")
        return _stream_completion_response(
            req=req,
            service=service,
            orch=orch,
            persistence=persistence,
            turn_ctx=turn_ctx,
            prompt=stream_prompt,
            model_name=active_model,
            gen_kwargs=gen_kwargs,
            orch_ctx=orch_ctx,
            agent_trace=agent_trace,
            usage_prefix=upload_usage if agentic_mode else None,
        )

    if orch_ctx.citations:
        orch_ctx.citations = deduplicate_citations(orch_ctx.citations)
    if content and not extracted_calls:
        content = strip_leaked_tool_calls(content)
        content = strip_ungrounded_citations(content, orch_ctx.citations)

    if content:
        await orch.memory.record_chat_turn(
            query=orch_ctx.user_query,
            answer=content,
            model_used=active_model,
            route=orch_ctx.route,
            user_id=uid,
            session_id=sid,
        )
    response_id = f"chatcmpl-{uuid4().hex[:8]}"
    req_id = getattr(req.state, "request_id", None) or response_id
    assistant_msg_id = await persistence.finalize_turn(
        turn_ctx=turn_ctx,
        content=content,
        model_used=active_model,
        request_id=req_id,
        finish_reason=finish_reason,
        status="completed",
        usage=upload_usage,
        agent_trace=agent_trace,
        citations=orch_ctx.citations,
        tool_calls_out=extracted_calls,
    )
    msg_out: dict[str, Any] = {"role": "assistant", "content": None if extracted_calls else content}
    if extracted_calls:
        msg_out["tool_calls"] = extracted_calls
    return {
        "id": response_id,
        "object": "chat.completion",
        "created": int(time.time()),
        "model": active_model,
        "user_id": uid,
        "session_id": sid,
        "project_id": turn_ctx.project_id,
        "conversation_id": turn_ctx.conversation_id,
        "user_message_id": turn_ctx.user_message_id,
        "assistant_message_id": assistant_msg_id,
        "system_prompts_count": len(sys_chain),
        "agentic_mode": agentic_mode,
        "agent_trace": agent_trace,
        "choices": [{"index": 0, "message": msg_out, "finish_reason": finish_reason}],
        "usage": upload_usage,
        "vision_report": orch_ctx.vision_report.model_dump() if orch_ctx.vision_report else None,
        "document_report": (
            orch_ctx.document_report.model_dump(exclude={"full_text", "pages"})
            if orch_ctx.document_report
            else None
        ),
        "citations": [c.model_dump() for c in orch_ctx.citations],
        "metrics_ms": orch_ctx.metrics_ms,
    }


@llmRouter.post("/chat/completions/code")
async def chat_with_uploaded_code(
    req: Request,
    model: str = Form(...),
    prompt: str = Form(..., description="Main coding question/instruction (user prompt)"),
    system_prompts: str | None = Form(
        default='[{"content": "You are a principal software architect and polyglot compiler/AST engineer."}]',
        description='JSON list of system prompt objects for multi-chain coding instructions, e.g. [{"content": "You are a senior Rust/Python architect."}, {"content": "Focus on time complexity and clean code."}]',
    ),
    code_file: UploadFile | None = File(
        default=None,
        description="Upload ANY code file in ANY programming language (processed 100% in RAM via AST splitting & token-saving skeleton compression)",
    ),
    project_id: str | None = Form(
        default=None,
        description="Optional Project UUID (leave empty on 1st message to auto-use/create Default Project)",
    ),
    conversation_id: str | None = Form(
        default=None,
        description="Optional Conversation UUID (leave empty on 1st message to auto-create; pass returned conversation_id to continue same chat)",
    ),
    parent_message_id: str | None = Form(
        default=None,
        description="Optional parent Message UUID for branching (auto-chains latest message when omitted)",
    ),
    agentic_mode: bool = Form(
        default=False,
        description="False = Fast AST analysis; True = Multi-step ReAct Agentic mode with AST/RAG/Web tools",
    ),
    max_agent_steps: int = Form(default=3, description="Max ReAct agent hops when agentic_mode=True (1..6)"),
    use_web: bool | None = Form(default=None),
    use_rag: bool | None = Form(default=True),
    temperature: float | None = Form(default=0.2),
    max_tokens: int | None = Form(default=1024),
    stream: bool = Form(
        default=False,
        description="Return the completion as an SSE stream; false preserves the JSON response.",
    ),
    current_user: dict = Depends(get_current_active_user),
    db: AsyncSession = Depends(get_db),
    service: LlmService = Depends(get_repo),
    orch: ChatOrchestrator = Depends(get_orchestrator),
):
    """
    Dedicated Coding & AST Analysis Endpoint (authenticated + auto-persisted):
    - Accepts code files in ANY language in the world (Python, JS/TS, C/C++, Rust, Go, Java, C#, PHP, Ruby, Solidity, SQL, Bash, etc.).
    - Splits code into AST nodes in RAM and indexes every function/class/symbol into ChromaDB (`docs_rag`) isolated by `(user_id, session_id)`.
    - Automatically compresses large code files into an AST Skeleton + top relevant AST symbols when code length exceeds the context window budget.
    """
    from App.core.orchestrator import UniversalCodeASTProcessor, ParsedPage, ParsedDocumentReport

    active_model = await _require_loaded_model(service, model)

    persistence = ChatPersistenceService(db)
    turn_ctx = await persistence.prepare_turn(
        current_user=current_user,
        model_name=active_model,
        user_text=prompt,
        project_id=project_id,
        conversation_id=conversation_id,
        session_id=req.headers.get("x-session-id"),
        parent_message_id=parent_message_id,
    )
    uid = turn_ctx.tenant_user_id
    sid = turn_ctx.conversation_id

    t0 = time.perf_counter()
    ast_report: dict | None = None
    code_context_block = ""
    vision_report_obj = None
    is_image_code = False

    # Calculate safe token-saving character budget based on active model's per-sequence KV context window
    per_seq_ctx = max(512, service.n_ctx // max(1, service.continuous_batch_slots))
    reserve_gen = min(int(max_tokens or 1024), max(256, per_seq_ctx // 3))
    max_code_chars = max(1400, (per_seq_ctx - reserve_gen - 450) * 3)

    if code_file is not None and code_file.filename:
        code_bytes = await code_file.read()
        if not code_bytes:
            raise InvalidFileError("Uploaded code file is empty")
        if len(code_bytes) > MAX_IMAGE_UPLOAD_BYTES:
            raise FileTooLargeError("Uploaded code file exceeds 15MB limit")

        # Auto-detect if user uploaded an image / screenshot of code instead of raw text
        fname_lower = code_file.filename.lower()
        if (
            fname_lower.endswith((".png", ".jpg", ".jpeg", ".webp", ".bmp", ".gif", ".tiff"))
            or (code_file.content_type and code_file.content_type.startswith("image/"))
            or code_bytes[:8].startswith((b"\x89PNG", b"\xff\xd8\xff", b"GIF8", b"RIFF"))
        ):
            _require_loaded_vision_model(orch)
            is_image_code = True
            logger.info(f"Code endpoint detected image file '{code_file.filename}'. Running In-RAM Vision OCR...")
            vision_report_obj = await orch.vision_tool.describe(
                image_bytes=code_bytes,
                user_hint=f"Extract and transcribe all code, functions, and text accurately from this image. {prompt}",
                user_id=uid,
                session_id=sid,
            )
            extracted_code = vision_report_obj.visible_text.strip()
            if not extracted_code or len(extracted_code) < 5:
                extracted_code = f"// Code extracted from {code_file.filename}\n// Summary: {vision_report_obj.summary}"
            code_bytes = extracted_code.encode("utf-8")

        ast_report = await asyncio.to_thread(
            UniversalCodeASTProcessor.process_code_in_ram,
            code_bytes,
            code_file.filename,
            prompt,
            max_code_chars,
        )
        code_context_block = ast_report["context_payload"]

        # Index each AST node into ChromaDB `docs_rag` isolated by (uid, sid) so follow-up questions in the same session can query any symbol!
        ast_pages = [
            ParsedPage(
                page_number=idx,
                title=f"{node['kind']}: {node['symbol']} (L{node['start_line']}-L{node['end_line']})",
                text=f"// Symbol: {node['symbol']} | Signature: {node['signature']}\n{node['code']}",
            )
            for idx, node in enumerate(ast_report["ast_nodes"], start=1)
        ] or [ParsedPage(page_number=1, title=code_file.filename, text=code_bytes.decode("utf-8", errors="ignore")[:2400])]

        doc_rep = ParsedDocumentReport(
            doc_id=f"code_{uuid4().hex[:16]}",
            filename=code_file.filename,
            file_type="code",
            doc_profile="structured_code_or_json",
            mime_type="text/plain",
            user_id=uid,
            session_id=sid,
            total_pages=len(ast_pages),
            total_chars=ast_report["raw_chars"],
            total_chunks=len(ast_pages),
            toc_summary=ast_report["skeleton"][:800],
            pages=ast_pages,
            full_text=code_context_block,
        )
        await orch.memory.index_parsed_document(doc_rep)

    sys_chain = _parse_system_prompts_chain(system_prompts)
    if turn_ctx.project_custom_instructions:
        sys_chain.insert(0, {"content": turn_ctx.project_custom_instructions})
    if is_image_code:
        sys_chain.insert(0, {
            "content": (
                "The user uploaded an image/screenshot of code. It has ALREADY been transcribed into source code text via Vision OCR in the code context block. "
                "You have full access to the code. You MUST analyze this code, identify and explain all bugs/errors, and provide the corrected code. "
                "DO NOT claim 'I cannot view images' or 'I am a text-based model'."
            )
        })
    messages_chain: list[dict[str, str]] = []
    if sys_chain:
        combined_sys = "\n\n".join(
            f"[System Instruction {i+1}]\n{s['content']}" if len(sys_chain) > 1 else s["content"]
            for i, s in enumerate(sys_chain)
        )
        messages_chain.append({"role": "system", "content": combined_sys})
    else:
        messages_chain.append({
            "role": "system",
            "content": "You are a principal software architect and polyglot AST engineer. Provide accurate, production-ready code and explanations.",
        })

    user_content = f"{code_context_block}\n\nCoding Task / Question: {prompt}".strip() if code_context_block else prompt
    messages_chain.append({"role": "user", "content": user_content})

    # Also allow retrieving previously uploaded code AST chunks or session memory in the same (uid, sid)
    orch_ctx = await orch.prepare_context(
        messages_chain,
        force_web=use_web,
        force_rag=bool(use_rag and code_file is None),
        user_id=uid,
        session_id=sid,
        model_name=active_model,
        agentic_mode=agentic_mode,
    )
    gen_kwargs = {k: v for k, v in {"temperature": temperature, "max_tokens": max_tokens}.items() if v is not None}
    code_agent_trace: list[dict[str, Any]] | None = None
    code_tool_calls: list[dict] | None = None
    stream_prompt: str | None = None
    if agentic_mode:
        has_code_docs = (use_rag is not False) and (
            code_file is not None
            or await orch.memory.has_tenant_documents(uid, sid)
        )
        has_code_imgs = is_image_code or await orch.memory.has_tenant_images(uid, sid)
        active_code_tools = _merge_agentic_and_client_tools(
            orch,
            None,
            allow_web=(use_web is not False),
            allow_rag=has_code_docs,
            has_local_images=has_code_imgs,
            allow_weather=_has_weather_intent(prompt),
        )
        t_ag0 = time.perf_counter()
        loop_res = await _execute_hybrid_react_loop(
            service=service,
            orch=orch,
            orch_ctx=orch_ctx,
            base_messages=orch_ctx.enriched_messages,
            active_tools=active_code_tools,
            tool_choice=None,
            gen_kwargs=gen_kwargs,
            user_id=uid,
            session_id=sid,
            max_steps=max_agent_steps,
            is_agentic=True,
            client_tools=None,
            prepare_for_final_stream=stream,
        )
        code_agent_trace = loop_res["agent_trace"]
        orch_ctx.metrics_ms["agent_loop_ms"] = round((time.perf_counter() - t_ag0) * 1000, 2)
        if stream:
            stream_prompt = await service.format_messages_native(loop_res["stream_messages"])
            content = ""
            meta = {"finish_reason": "stop"}
            exact_usage = loop_res["usage"]
        else:
            content = loop_res["content"]
            code_tool_calls = loop_res["tool_calls"]
            meta = {"finish_reason": loop_res["finish_reason"]}
            exact_usage = loop_res["usage"]
    else:
        formatted_prompt = await service.format_messages_native(orch_ctx.enriched_messages)
        if stream:
            stream_prompt = formatted_prompt
            content = ""
            meta = {"finish_reason": "stop"}
            exact_usage = {"prompt_tokens": 0, "completion_tokens": 0, "total_tokens": 0}
        else:
            async with orch.vram_gate:
                ai_msg = await service.chat_with_metadata(prompt=formatted_prompt, **gen_kwargs)
            content = ai_msg.content if hasattr(ai_msg, "content") else str(ai_msg)
            meta = getattr(ai_msg, "response_metadata", {}) or {}
            exact_usage = meta.get("usage", {"prompt_tokens": 0, "completion_tokens": 0, "total_tokens": 0})

    if stream:
        if stream_prompt is None:
            raise RuntimeError("Streaming was requested but no final prompt was prepared.")
        return _stream_completion_response(
            req=req,
            service=service,
            orch=orch,
            persistence=persistence,
            turn_ctx=turn_ctx,
            prompt=stream_prompt,
            model_name=active_model,
            gen_kwargs=gen_kwargs,
            orch_ctx=orch_ctx,
            agent_trace=code_agent_trace,
            usage_prefix=exact_usage if agentic_mode else None,
        )

    if orch_ctx.citations:
        orch_ctx.citations = deduplicate_citations(orch_ctx.citations)
    if content and not code_tool_calls:
        content = strip_leaked_tool_calls(content)
        content = strip_ungrounded_citations(content, orch_ctx.citations)

    await orch.memory.record_chat_turn(
        query=prompt,
        answer=content,
        model_used=active_model,
        route=orch_ctx.route,
        user_id=uid,
        session_id=sid,
    )

    response_id = f"chatcmpl-{uuid4().hex[:8]}"
    req_id = getattr(req.state, "request_id", None) or response_id
    assistant_msg_id = await persistence.finalize_turn(
        turn_ctx=turn_ctx,
        content=content,
        model_used=active_model,
        request_id=req_id,
        finish_reason=meta.get("finish_reason", "stop"),
        status="completed",
        usage=exact_usage,
        agent_trace=code_agent_trace,
        citations=orch_ctx.citations,
        tool_calls_out=code_tool_calls,
    )

    elapsed_ms = round((time.perf_counter() - t0) * 1000, 2)
    return {
        "id": response_id,
        "object": "chat.completion",
        "created": int(time.time()),
        "model": active_model,
        "user_id": uid,
        "session_id": sid,
        "project_id": turn_ctx.project_id,
        "conversation_id": turn_ctx.conversation_id,
        "user_message_id": turn_ctx.user_message_id,
        "assistant_message_id": assistant_msg_id,
        "system_prompts_count": len(sys_chain),
        "agentic_mode": agentic_mode,
        "agent_trace": code_agent_trace,
        "choices": [
            {
                "index": 0,
                "message": (
                    {"role": "assistant", "content": None, "tool_calls": code_tool_calls}
                    if code_tool_calls
                    else {"role": "assistant", "content": content}
                ),
                "finish_reason": meta.get("finish_reason", "stop"),
            }
        ],
        "usage": exact_usage,
        "vision_report": vision_report_obj.model_dump() if vision_report_obj else None,
        "ast_report": (
            {
                "filename": ast_report["filename"],
                "language": ast_report["language"],
                "raw_chars": ast_report["raw_chars"],
                "compact_chars": ast_report["compact_chars"],
                "compressed_via_ast": ast_report["compressed_via_ast"],
                "max_code_chars_budget": max_code_chars,
                "total_ast_nodes": ast_report["total_ast_nodes"],
                "selected_ast_symbols": ast_report["selected_ast_symbols"],
            }
            if ast_report
            else None
        ),
        "citations": [c.model_dump() for c in orch_ctx.citations],
        "metrics_ms": {**orch_ctx.metrics_ms, "total_code_ep_ms": elapsed_ms},
    }