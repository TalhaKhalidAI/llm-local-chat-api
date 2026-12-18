# App/models/chatCrudModels.py
"""
Production-grade Pydantic v2 request/response models with strict validation
for Conversations, Messages, MessageToolCalls, MessageCitations, and UsageLedger.

Key design guarantees:
- `extra="forbid"` on every request schema to reject spoofed/unknown fields.
- Every PUT UpdateRequest tracks `model_fields_set` so omitted fields are ignored,
  empty `{}` payloads are rejected, non-nullable fields reject `null`, and nullable
  fields can be explicitly cleared with `null`.
"""

from datetime import datetime
from enum import Enum
import json
import re
from typing import Any, Dict, List, Optional
import uuid

from pydantic import BaseModel, ConfigDict, Field, field_validator, model_validator

_CONTROL_CHAR_RE = re.compile(r"[\x00-\x1f\x7f]")
_TOOL_NAME_RE = re.compile(r"^[a-zA-Z0-9_.\-:]+$")

MAX_TITLE_LEN = 255
MAX_MODEL_LEN = 255
MAX_SUMMARY_LEN = 16000
MAX_CONTENT_LEN = 200000
MAX_OBSERVATION_LEN = 100000
MAX_ARGUMENTS_JSON_BYTES = 65536
MAX_URL_LEN = 4096
MAX_SNIPPET_LEN = 8000


def _clean_single_line(value: str, field_name: str, max_len: int) -> str:
    cleaned = value.strip()
    if not cleaned:
        raise ValueError(f"{field_name} cannot be empty or whitespace only")
    if len(cleaned) > max_len:
        raise ValueError(f"{field_name} must be at most {max_len} characters")
    if _CONTROL_CHAR_RE.search(cleaned):
        raise ValueError(f"{field_name} cannot contain control characters or newlines")
    return cleaned


def _clean_multiline_optional(
    value: Optional[str], field_name: str, max_len: int
) -> Optional[str]:
    if value is None:
        return None
    if "\x00" in value:
        raise ValueError(f"{field_name} cannot contain null bytes")
    cleaned = value.strip()
    if not cleaned:
        return None
    if len(cleaned) > max_len:
        raise ValueError(f"{field_name} must be at most {max_len} characters")
    return cleaned


def _validate_uuid_str(value: Optional[str], field_name: str) -> Optional[str]:
    if value is None:
        return None
    raw = value.strip()
    if not raw:
        return None
    try:
        return str(uuid.UUID(raw))
    except (ValueError, TypeError, AttributeError):
        raise ValueError(f"{field_name} must be a valid UUID string")


# ============================================================================
# SHARED ENUMS
# ============================================================================


class MessageRole(str, Enum):
    USER = "user"
    ASSISTANT = "assistant"
    TOOL = "tool"


class MessageStatus(str, Enum):
    STREAMING = "streaming"
    COMPLETED = "completed"
    CANCELLED = "cancelled"
    FAILED = "failed"


class FinishReason(str, Enum):
    STOP = "stop"
    LENGTH = "length"
    TOOL_CALLS = "tool_calls"


class ToolCallStatus(str, Enum):
    SUCCESS = "success"
    ERROR = "error"


class CitationSourceType(str, Enum):
    WEB = "web"
    DOCUMENT = "document"
    IMAGE = "image"
    CODE = "code"


# ============================================================================
# 1. CONVERSATION MODELS
# ============================================================================


class ConversationCreateRequest(BaseModel):
    model_config = ConfigDict(extra="forbid")

    title: str = Field(
        default="New Chat",
        min_length=1,
        max_length=MAX_TITLE_LEN,
        json_schema_extra={"example": "FastAPI Architecture Chat"},
    )
    default_model: str = Field(
        ...,
        min_length=1,
        max_length=MAX_MODEL_LEN,
        json_schema_extra={"example": "Meta-Llama-3.1-8B-Instruct-Q4_K_M.gguf"},
    )
    project_id: Optional[str] = Field(
        default=None,
        description="Optional parent project UUID owned by the conversation owner",
        json_schema_extra={"example": None},
    )
    summary: Optional[str] = Field(
        default=None,
        max_length=MAX_SUMMARY_LEN,
        json_schema_extra={"example": None},
    )
    is_pinned: bool = Field(default=False)
    is_archived: bool = Field(default=False)
    user_id: Optional[int] = Field(
        default=None,
        gt=0,
        description="Optional target user ID (Sole Admin or promoted user with admin.users.update only)",
        json_schema_extra={"example": None},
    )

    @field_validator("title")
    @classmethod
    def validate_title(cls, v: str) -> str:
        return _clean_single_line(v, "title", MAX_TITLE_LEN)

    @field_validator("default_model")
    @classmethod
    def validate_model(cls, v: str) -> str:
        return _clean_single_line(v, "default_model", MAX_MODEL_LEN)

    @field_validator("project_id")
    @classmethod
    def validate_project_id(cls, v: Optional[str]) -> Optional[str]:
        return _validate_uuid_str(v, "project_id")

    @field_validator("summary")
    @classmethod
    def validate_summary(cls, v: Optional[str]) -> Optional[str]:
        return _clean_multiline_optional(v, "summary", MAX_SUMMARY_LEN)


class ConversationUpdateRequest(BaseModel):
    """PUT partial update for Conversation — omitted fields are ignored."""

    model_config = ConfigDict(extra="forbid")

    title: Optional[str] = Field(default=None, max_length=MAX_TITLE_LEN)
    default_model: Optional[str] = Field(default=None, max_length=MAX_MODEL_LEN)
    project_id: Optional[str] = Field(
        default=None, description="UUID to move into project, or null to detach"
    )
    summary: Optional[str] = Field(
        default=None,
        max_length=MAX_SUMMARY_LEN,
        description="Rolling summary text, or null to clear",
    )
    is_pinned: Optional[bool] = Field(default=None)
    is_archived: Optional[bool] = Field(default=None)

    @field_validator("title")
    @classmethod
    def validate_title(cls, v: Optional[str]) -> Optional[str]:
        return None if v is None else _clean_single_line(v, "title", MAX_TITLE_LEN)

    @field_validator("default_model")
    @classmethod
    def validate_model(cls, v: Optional[str]) -> Optional[str]:
        return (
            None
            if v is None
            else _clean_single_line(v, "default_model", MAX_MODEL_LEN)
        )

    @field_validator("project_id")
    @classmethod
    def validate_project_id(cls, v: Optional[str]) -> Optional[str]:
        return _validate_uuid_str(v, "project_id")

    @field_validator("summary")
    @classmethod
    def validate_summary(cls, v: Optional[str]) -> Optional[str]:
        return _clean_multiline_optional(v, "summary", MAX_SUMMARY_LEN)

    @model_validator(mode="after")
    def validate_partial_fields(self) -> "ConversationUpdateRequest":
        if not self.model_fields_set:
            raise ValueError(
                "Provide at least one field to update: title, default_model, "
                "project_id, summary, is_pinned, or is_archived"
            )
        for non_null_field in ("title", "default_model", "is_pinned", "is_archived"):
            if (
                non_null_field in self.model_fields_set
                and getattr(self, non_null_field) is None
            ):
                raise ValueError(f"'{non_null_field}' cannot be null")
        return self


class ConversationResponse(BaseModel):
    model_config = ConfigDict(from_attributes=True)

    id: str
    user_id: int
    project_id: Optional[str] = None
    title: str
    default_model: str
    summary: Optional[str] = None
    is_pinned: bool = False
    is_archived: bool = False
    is_deleted: bool = False
    deleted_at: Optional[datetime] = None
    created_at: datetime
    updated_at: datetime
    message_count: int = 0


class ConversationListResponse(BaseModel):
    conversations: List[ConversationResponse]
    total: int
    skip: int
    limit: int


class ResourceDeleteResponse(BaseModel):
    status: str
    delete_mode: str
    already_deleted: bool
    resource_id: str
    message: str


# ============================================================================
# 2. MESSAGE TOOL CALL MODELS
# ============================================================================


class MessageToolCallCreateRequest(BaseModel):
    model_config = ConfigDict(extra="forbid")

    message_id: str = Field(..., description="Target active message UUID")
    step_index: int = Field(..., ge=1, le=500, json_schema_extra={"example": 1})
    tool_name: str = Field(
        ..., min_length=1, max_length=128, json_schema_extra={"example": "web_search"}
    )
    arguments: Dict[str, Any] = Field(
        default_factory=dict,
        json_schema_extra={"example": {"query": "FastAPI async SQLAlchemy"}},
    )
    observation: Optional[str] = Field(default=None, max_length=MAX_OBSERVATION_LEN)
    status: ToolCallStatus = Field(default=ToolCallStatus.SUCCESS)
    duration_ms: Optional[float] = Field(default=None, ge=0.0, le=3_600_000.0)

    @field_validator("message_id")
    @classmethod
    def validate_message_id(cls, v: str) -> str:
        val = _validate_uuid_str(v, "message_id")
        if not val:
            raise ValueError("message_id is required")
        return val

    @field_validator("tool_name")
    @classmethod
    def validate_tool_name(cls, v: str) -> str:
        cleaned = _clean_single_line(v, "tool_name", 128)
        if not _TOOL_NAME_RE.match(cleaned):
            raise ValueError(
                "tool_name may only contain letters, digits, '_', '.', '-', ':'"
            )
        return cleaned

    @field_validator("arguments")
    @classmethod
    def validate_arguments(cls, v: Dict[str, Any]) -> Dict[str, Any]:
        encoded = json.dumps(v, ensure_ascii=False).encode("utf-8")
        if len(encoded) > MAX_ARGUMENTS_JSON_BYTES:
            raise ValueError(
                f"arguments JSON payload exceeds {MAX_ARGUMENTS_JSON_BYTES} bytes"
            )
        return v

    @field_validator("observation")
    @classmethod
    def validate_observation(cls, v: Optional[str]) -> Optional[str]:
        if v is None:
            return None
        if "\x00" in v:
            raise ValueError("observation cannot contain null bytes")
        if len(v) > MAX_OBSERVATION_LEN:
            raise ValueError(
                f"observation must be at most {MAX_OBSERVATION_LEN} characters"
            )
        return v


class MessageToolCallUpdateRequest(BaseModel):
    """PUT partial update for MessageToolCall — omitted fields are ignored."""

    model_config = ConfigDict(extra="forbid")

    step_index: Optional[int] = Field(default=None, ge=1, le=500)
    tool_name: Optional[str] = Field(default=None, max_length=128)
    arguments: Optional[Dict[str, Any]] = Field(default=None)
    observation: Optional[str] = Field(default=None, max_length=MAX_OBSERVATION_LEN)
    status: Optional[ToolCallStatus] = Field(default=None)
    duration_ms: Optional[float] = Field(default=None, ge=0.0, le=3_600_000.0)

    @field_validator("tool_name")
    @classmethod
    def validate_tool_name(cls, v: Optional[str]) -> Optional[str]:
        if v is None:
            return None
        cleaned = _clean_single_line(v, "tool_name", 128)
        if not _TOOL_NAME_RE.match(cleaned):
            raise ValueError(
                "tool_name may only contain letters, digits, '_', '.', '-', ':'"
            )
        return cleaned

    @field_validator("arguments")
    @classmethod
    def validate_arguments(cls, v: Optional[Dict[str, Any]]) -> Optional[Dict[str, Any]]:
        if v is None:
            return None
        encoded = json.dumps(v, ensure_ascii=False).encode("utf-8")
        if len(encoded) > MAX_ARGUMENTS_JSON_BYTES:
            raise ValueError(
                f"arguments JSON payload exceeds {MAX_ARGUMENTS_JSON_BYTES} bytes"
            )
        return v

    @field_validator("observation")
    @classmethod
    def validate_observation(cls, v: Optional[str]) -> Optional[str]:
        if v is None:
            return None
        if "\x00" in v:
            raise ValueError("observation cannot contain null bytes")
        if len(v) > MAX_OBSERVATION_LEN:
            raise ValueError(
                f"observation must be at most {MAX_OBSERVATION_LEN} characters"
            )
        return v

    @model_validator(mode="after")
    def validate_partial_fields(self) -> "MessageToolCallUpdateRequest":
        if not self.model_fields_set:
            raise ValueError(
                "Provide at least one field to update: step_index, tool_name, "
                "arguments, observation, status, or duration_ms"
            )
        for non_null_field in ("step_index", "tool_name", "arguments", "status"):
            if (
                non_null_field in self.model_fields_set
                and getattr(self, non_null_field) is None
            ):
                raise ValueError(f"'{non_null_field}' cannot be null")
        return self


class MessageToolCallResponse(BaseModel):
    model_config = ConfigDict(from_attributes=True)

    id: str
    message_id: str
    step_index: int
    tool_name: str
    arguments: Dict[str, Any]
    observation: Optional[str] = None
    status: str
    duration_ms: Optional[float] = None
    created_at: datetime


class MessageToolCallListResponse(BaseModel):
    tool_calls: List[MessageToolCallResponse]
    total: int


# ============================================================================
# 3. MESSAGE CITATION MODELS
# ============================================================================


class MessageCitationCreateRequest(BaseModel):
    model_config = ConfigDict(extra="forbid")

    message_id: str = Field(..., description="Target active message UUID")
    citation_index: int = Field(..., ge=1, le=500, json_schema_extra={"example": 1})
    source_type: CitationSourceType = Field(
        default=CitationSourceType.WEB, json_schema_extra={"example": "web"}
    )
    title: str = Field(
        ..., min_length=1, max_length=512, json_schema_extra={"example": "FastAPI Docs"}
    )
    url_or_path: str = Field(
        ...,
        min_length=1,
        max_length=MAX_URL_LEN,
        json_schema_extra={"example": "https://fastapi.tiangolo.com"},
    )
    snippet: Optional[str] = Field(default=None, max_length=MAX_SNIPPET_LEN)

    @field_validator("message_id")
    @classmethod
    def validate_message_id(cls, v: str) -> str:
        val = _validate_uuid_str(v, "message_id")
        if not val:
            raise ValueError("message_id is required")
        return val

    @field_validator("title")
    @classmethod
    def validate_title(cls, v: str) -> str:
        return _clean_single_line(v, "title", 512)

    @field_validator("url_or_path")
    @classmethod
    def validate_url(cls, v: str) -> str:
        return _clean_single_line(v, "url_or_path", MAX_URL_LEN)

    @field_validator("snippet")
    @classmethod
    def validate_snippet(cls, v: Optional[str]) -> Optional[str]:
        return _clean_multiline_optional(v, "snippet", MAX_SNIPPET_LEN)

    @model_validator(mode="after")
    def validate_web_url_scheme(self) -> "MessageCitationCreateRequest":
        if self.source_type == CitationSourceType.WEB:
            low = self.url_or_path.lower()
            if not (low.startswith("http://") or low.startswith("https://")):
                raise ValueError(
                    "url_or_path must start with http:// or https:// when source_type is 'web'"
                )
        return self


class MessageCitationUpdateRequest(BaseModel):
    """PUT partial update for MessageCitation — omitted fields are ignored."""

    model_config = ConfigDict(extra="forbid")

    citation_index: Optional[int] = Field(default=None, ge=1, le=500)
    source_type: Optional[CitationSourceType] = Field(default=None)
    title: Optional[str] = Field(default=None, max_length=512)
    url_or_path: Optional[str] = Field(default=None, max_length=MAX_URL_LEN)
    snippet: Optional[str] = Field(default=None, max_length=MAX_SNIPPET_LEN)

    @field_validator("title")
    @classmethod
    def validate_title(cls, v: Optional[str]) -> Optional[str]:
        return None if v is None else _clean_single_line(v, "title", 512)

    @field_validator("url_or_path")
    @classmethod
    def validate_url(cls, v: Optional[str]) -> Optional[str]:
        return None if v is None else _clean_single_line(v, "url_or_path", MAX_URL_LEN)

    @field_validator("snippet")
    @classmethod
    def validate_snippet(cls, v: Optional[str]) -> Optional[str]:
        return _clean_multiline_optional(v, "snippet", MAX_SNIPPET_LEN)

    @model_validator(mode="after")
    def validate_partial_fields(self) -> "MessageCitationUpdateRequest":
        if not self.model_fields_set:
            raise ValueError(
                "Provide at least one field to update: citation_index, "
                "source_type, title, url_or_path, or snippet"
            )
        for non_null_field in ("citation_index", "source_type", "title", "url_or_path"):
            if (
                non_null_field in self.model_fields_set
                and getattr(self, non_null_field) is None
            ):
                raise ValueError(f"'{non_null_field}' cannot be null")
        if (
            self.source_type == CitationSourceType.WEB
            and self.url_or_path is not None
            and not self.url_or_path.lower().startswith(("http://", "https://"))
        ):
            raise ValueError(
                "url_or_path must start with http:// or https:// when source_type is 'web'"
            )
        return self


class MessageCitationResponse(BaseModel):
    model_config = ConfigDict(from_attributes=True)

    id: str
    message_id: str
    citation_index: int
    source_type: str
    title: str
    url_or_path: str
    snippet: Optional[str] = None


class MessageCitationListResponse(BaseModel):
    citations: List[MessageCitationResponse]
    total: int


# ============================================================================
# 4. MESSAGE MODELS
# ============================================================================


class MessageCreateRequest(BaseModel):
    model_config = ConfigDict(extra="forbid")

    conversation_id: str = Field(..., description="Target active conversation UUID")
    parent_message_id: Optional[str] = Field(
        default=None,
        description="Optional parent message UUID in the same conversation",
        json_schema_extra={"example": None},
    )
    role: MessageRole = Field(..., json_schema_extra={"example": "user"})
    content: str = Field(
        ...,
        max_length=MAX_CONTENT_LEN,
        json_schema_extra={"example": "Explain hybrid RAG."},
    )
    model_used: Optional[str] = Field(
        default=None,
        max_length=MAX_MODEL_LEN,
        json_schema_extra={"example": None},
    )
    status: MessageStatus = Field(default=MessageStatus.COMPLETED)
    finish_reason: Optional[FinishReason] = Field(default=None)
    prompt_tokens: int = Field(default=0, ge=0, le=10_000_000)
    completion_tokens: int = Field(default=0, ge=0, le=10_000_000)
    latency_ms: Optional[int] = Field(default=None, ge=0, le=3_600_000)
    user_feedback: Optional[int] = Field(
        default=None, description="-1 (thumbs down), 1 (thumbs up), or null"
    )

    @field_validator("conversation_id")
    @classmethod
    def validate_conversation_id(cls, v: str) -> str:
        val = _validate_uuid_str(v, "conversation_id")
        if not val:
            raise ValueError("conversation_id is required")
        return val

    @field_validator("parent_message_id")
    @classmethod
    def validate_parent_id(cls, v: Optional[str]) -> Optional[str]:
        return _validate_uuid_str(v, "parent_message_id")

    @field_validator("model_used")
    @classmethod
    def validate_model_used(cls, v: Optional[str]) -> Optional[str]:
        return None if v is None else _clean_single_line(v, "model_used", MAX_MODEL_LEN)

    @field_validator("user_feedback")
    @classmethod
    def validate_feedback(cls, v: Optional[int]) -> Optional[int]:
        if v is not None and v not in (-1, 1):
            raise ValueError("user_feedback must be -1, 1, or null")
        return v

    @model_validator(mode="after")
    def validate_content_for_status(self) -> "MessageCreateRequest":
        if "\x00" in self.content:
            raise ValueError("content cannot contain null bytes")
        if self.status != MessageStatus.STREAMING and not self.content.strip():
            raise ValueError(
                "content cannot be empty unless status is 'streaming'"
            )
        return self


class MessageUpdateRequest(BaseModel):
    """PUT partial update for Message — omitted fields are ignored."""

    model_config = ConfigDict(extra="forbid")

    content: Optional[str] = Field(default=None, max_length=MAX_CONTENT_LEN)
    model_used: Optional[str] = Field(default=None, max_length=MAX_MODEL_LEN)
    status: Optional[MessageStatus] = Field(default=None)
    finish_reason: Optional[FinishReason] = Field(default=None)
    prompt_tokens: Optional[int] = Field(default=None, ge=0, le=10_000_000)
    completion_tokens: Optional[int] = Field(default=None, ge=0, le=10_000_000)
    latency_ms: Optional[int] = Field(default=None, ge=0, le=3_600_000)
    user_feedback: Optional[int] = Field(default=None)

    @field_validator("model_used")
    @classmethod
    def validate_model_used(cls, v: Optional[str]) -> Optional[str]:
        return None if v is None else _clean_single_line(v, "model_used", MAX_MODEL_LEN)

    @field_validator("user_feedback")
    @classmethod
    def validate_feedback(cls, v: Optional[int]) -> Optional[int]:
        if v is not None and v not in (-1, 1):
            raise ValueError("user_feedback must be -1, 1, or null")
        return v

    @model_validator(mode="after")
    def validate_partial_fields(self) -> "MessageUpdateRequest":
        if not self.model_fields_set:
            raise ValueError(
                "Provide at least one field to update: content, model_used, status, "
                "finish_reason, prompt_tokens, completion_tokens, latency_ms, or user_feedback"
            )
        for non_null_field in (
            "content",
            "status",
            "prompt_tokens",
            "completion_tokens",
        ):
            if (
                non_null_field in self.model_fields_set
                and getattr(self, non_null_field) is None
            ):
                raise ValueError(f"'{non_null_field}' cannot be null")
        if self.content is not None:
            if "\x00" in self.content:
                raise ValueError("content cannot contain null bytes")
            if (
                self.status != MessageStatus.STREAMING
                and not self.content.strip()
            ):
                raise ValueError("content cannot be empty or whitespace only")
        return self


class MessageBranchEditRequest(BaseModel):
    model_config = ConfigDict(extra="forbid")

    content: str = Field(..., min_length=1, max_length=MAX_CONTENT_LEN)

    @field_validator("content")
    @classmethod
    def validate_content(cls, v: str) -> str:
        if "\x00" in v or not v.strip():
            raise ValueError("content cannot be empty or contain null bytes")
        return v


class MessageFeedbackRequest(BaseModel):
    model_config = ConfigDict(extra="forbid")

    user_feedback: Optional[int] = Field(
        ..., description="-1 (thumbs down), 1 (thumbs up), or null to clear"
    )

    @field_validator("user_feedback")
    @classmethod
    def validate_feedback(cls, v: Optional[int]) -> Optional[int]:
        if v is not None and v not in (-1, 1):
            raise ValueError("user_feedback must be -1, 1, or null")
        return v


class MessageResponse(BaseModel):
    model_config = ConfigDict(from_attributes=True)

    id: str
    conversation_id: str
    parent_message_id: Optional[str] = None
    role: str
    content: str
    model_used: Optional[str] = None
    status: str
    finish_reason: Optional[str] = None
    prompt_tokens: int = 0
    completion_tokens: int = 0
    latency_ms: Optional[int] = None
    user_feedback: Optional[int] = None
    is_deleted: bool = False
    deleted_at: Optional[datetime] = None
    created_at: datetime
    tool_calls: List[MessageToolCallResponse] = Field(default_factory=list)
    citations: List[MessageCitationResponse] = Field(default_factory=list)


class MessageListResponse(BaseModel):
    messages: List[MessageResponse]
    total: int
    skip: int = 0
    limit: int = 100


# ============================================================================
# 5. USAGE LEDGER MODELS
# ============================================================================


class UsageLedgerCreateRequest(BaseModel):
    model_config = ConfigDict(extra="forbid")

    model: str = Field(..., min_length=1, max_length=MAX_MODEL_LEN)
    prompt_tokens: int = Field(..., ge=0, le=10_000_000)
    completion_tokens: int = Field(..., ge=0, le=10_000_000)
    total_tokens: Optional[int] = Field(default=None, ge=0, le=20_000_000)
    request_id: str = Field(..., min_length=1, max_length=128)
    conversation_id: Optional[str] = Field(
        default=None, json_schema_extra={"example": None}
    )
    message_id: Optional[str] = Field(
        default=None, json_schema_extra={"example": None}
    )
    user_id: Optional[int] = Field(
        default=None,
        gt=0,
        description="Optional target user ID (Sole Admin or promoted user with admin.users.update only)",
        json_schema_extra={"example": None},
    )

    @field_validator("model")
    @classmethod
    def validate_model(cls, v: str) -> str:
        return _clean_single_line(v, "model", MAX_MODEL_LEN)

    @field_validator("request_id")
    @classmethod
    def validate_request_id(cls, v: str) -> str:
        return _clean_single_line(v, "request_id", 128)

    @field_validator("conversation_id")
    @classmethod
    def validate_conv_id(cls, v: Optional[str]) -> Optional[str]:
        return _validate_uuid_str(v, "conversation_id")

    @field_validator("message_id")
    @classmethod
    def validate_msg_id(cls, v: Optional[str]) -> Optional[str]:
        return _validate_uuid_str(v, "message_id")


class UsageLedgerResponse(BaseModel):
    model_config = ConfigDict(from_attributes=True)

    id: int
    user_id: int
    conversation_id: Optional[str] = None
    message_id: Optional[str] = None
    model: str
    prompt_tokens: int
    completion_tokens: int
    total_tokens: int
    request_id: str
    created_at: datetime


class UsageLedgerListResponse(BaseModel):
    entries: List[UsageLedgerResponse]
    total: int
    skip: int
    limit: int


class ModelUsageBreakdown(BaseModel):
    model: str
    requests: int
    prompt_tokens: int
    completion_tokens: int
    total_tokens: int


class UsageSummaryResponse(BaseModel):
    user_id: Optional[int] = None
    total_requests: int
    prompt_tokens: int
    completion_tokens: int
    total_tokens: int
    by_model: List[ModelUsageBreakdown] = Field(default_factory=list)


class ConversationUsageSummaryResponse(BaseModel):
    conversation_id: str
    total_requests: int
    prompt_tokens: int
    completion_tokens: int
    total_tokens: int


class MessageHierarchyItem(MessageResponse):
    """Full message row including tool_calls, citations, and linked usage_ledger entries."""

    usage_ledger: List[UsageLedgerResponse] = Field(default_factory=list)


# Nested hierarchy: {user_id: {project_id: {conversation_id: {message_id: MessageHierarchyItem}}}}
MessagesHierarchyResponse = Dict[
    str, Dict[str, Dict[str, Dict[str, MessageHierarchyItem]]]
]
