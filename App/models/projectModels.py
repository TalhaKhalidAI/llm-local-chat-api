# App/models/projectModels.py
"""
Production-grade Pydantic v2 schemas for Project Workspaces CRUD.
"""

from datetime import datetime
import re
from typing import List, Optional
from pydantic import BaseModel, ConfigDict, Field, field_validator, model_validator

_CONTROL_CHAR_RE = re.compile(r"[\x00-\x1f\x7f]")

MAX_PROJECT_NAME_LEN = 120
MAX_CUSTOM_INSTRUCTIONS_LEN = 8000


def _validate_clean_name(value: str) -> str:
    cleaned = value.strip()
    if not cleaned:
        raise ValueError("Project name cannot be empty or whitespace only")
    if len(cleaned) > MAX_PROJECT_NAME_LEN:
        raise ValueError(
            f"Project name must be at most {MAX_PROJECT_NAME_LEN} characters"
        )
    if _CONTROL_CHAR_RE.search(cleaned):
        raise ValueError("Project name cannot contain control characters or newlines")
    return cleaned


def _validate_custom_instructions(value: Optional[str]) -> Optional[str]:
    if value is None:
        return None
    if "\x00" in value:
        raise ValueError("custom_instructions cannot contain null bytes")
    cleaned = value.strip()
    if not cleaned:
        return None
    if len(cleaned) > MAX_CUSTOM_INSTRUCTIONS_LEN:
        raise ValueError(
            f"custom_instructions must be at most {MAX_CUSTOM_INSTRUCTIONS_LEN} characters"
        )
    return cleaned


class ProjectCreateRequest(BaseModel):
    """Request body for creating a new project workspace."""

    model_config = ConfigDict(extra="forbid")

    name: str = Field(
        ...,
        min_length=1,
        max_length=MAX_PROJECT_NAME_LEN,
        description="Project workspace name (unique per user, case-insensitive)",
        json_schema_extra={"example": "VeriFlow Backend"},
    )
    custom_instructions: Optional[str] = Field(
        default=None,
        max_length=MAX_CUSTOM_INSTRUCTIONS_LEN,
        description="Optional user-editable Layer-2 instructions for chats in this project",
        json_schema_extra={"example": "Always answer concisely with FastAPI examples."},
    )
    user_id: Optional[int] = Field(
        default=None,
        gt=0,
        description="Optional owner user ID (Sole Admin only; normal users always create for themselves)",
    )

    @field_validator("name")
    @classmethod
    def validate_name(cls, v: str) -> str:
        return _validate_clean_name(v)

    @field_validator("custom_instructions")
    @classmethod
    def validate_instructions(cls, v: Optional[str]) -> Optional[str]:
        return _validate_custom_instructions(v)


class ProjectUpdateRequest(BaseModel):
    """
    Request body for PUT partial update on a project.
    Only fields included in the JSON body are updated; omitted fields stay unchanged.
    Pass `custom_instructions: null` (or `""`) to explicitly clear custom instructions.
    """

    model_config = ConfigDict(extra="forbid")

    name: Optional[str] = Field(
        default=None,
        max_length=MAX_PROJECT_NAME_LEN,
        description="New project name (omit to keep current name; cannot be null or blank)",
    )
    custom_instructions: Optional[str] = Field(
        default=None,
        max_length=MAX_CUSTOM_INSTRUCTIONS_LEN,
        description="Updated Layer-2 instructions (omit to keep current; pass null or empty string to clear)",
    )

    @field_validator("name")
    @classmethod
    def validate_name(cls, v: Optional[str]) -> Optional[str]:
        if v is None:
            return None
        return _validate_clean_name(v)

    @field_validator("custom_instructions")
    @classmethod
    def validate_instructions(cls, v: Optional[str]) -> Optional[str]:
        return _validate_custom_instructions(v)

    @model_validator(mode="after")
    def validate_partial_update_payload(self) -> "ProjectUpdateRequest":
        if not self.model_fields_set:
            raise ValueError(
                "Provide at least one field to update: 'name' or 'custom_instructions'"
            )
        if "name" in self.model_fields_set and self.name is None:
            raise ValueError("Project 'name' cannot be null")
        return self


class ProjectResponse(BaseModel):
    """Serialized project workspace response."""

    model_config = ConfigDict(from_attributes=True)

    id: str
    user_id: int
    name: str
    custom_instructions: Optional[str] = None
    is_deleted: bool = False
    deleted_at: Optional[datetime] = None
    created_at: datetime
    updated_at: datetime
    conversation_count: int = 0


class ProjectListResponse(BaseModel):
    """Paginated list of projects."""

    projects: List[ProjectResponse]
    total: int
    skip: int
    limit: int


class ProjectDeleteResponse(BaseModel):
    """Idempotent delete response for soft/hard project deletion."""

    status: str
    delete_mode: str
    already_deleted: bool
    project_id: str
    message: str
