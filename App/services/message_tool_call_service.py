# App/services/message_tool_call_service.py
"""
Service Layer for Message Tool Calls (`message_tool_calls`).
Enforces owner-only access for normal users, full access for Sole Admin,
and `admin.users.promote` + specific `admin.*` permission access for promoted users.
"""

from typing import Any, Dict, Optional
import uuid

from sqlalchemy.ext.asyncio import AsyncSession

from App.api.dependencies.permissions import has_effective_permission, is_real_admin
from App.core.exceptions import (
    ConversationNotFoundError,
    InvalidResourceIdError,
    MessageNotFoundError,
    PermissionDeniedError,
    ToolCallNotFoundError,
)
from App.models.Permissions import Permission
from App.models.chatCrudModels import (
    MessageToolCallCreateRequest,
    MessageToolCallListResponse,
    MessageToolCallResponse,
    MessageToolCallUpdateRequest,
    ResourceDeleteResponse,
)
from App.repository.conversationRepository import ConversationRepository
from App.repository.messageRepository import MessageRepository
from App.repository.messageToolCallRepository import MessageToolCallRepository, _UNSET
from App.repository.userRepository import UserRepository


def _validate_uuid(raw_id: str, label: str) -> str:
    try:
        return str(uuid.UUID((raw_id or "").strip()))
    except (ValueError, TypeError, AttributeError):
        raise InvalidResourceIdError(f"Invalid {label} '{raw_id}': must be a valid UUID")


class MessageToolCallService:
    """Business logic for agent tool-call trace rows."""

    def __init__(self, db: AsyncSession):
        self.db = db
        self.repo = MessageToolCallRepository(db)
        self.msg_repo = MessageRepository(db)
        self.conv_repo = ConversationRepository(db)
        self.user_repo = UserRepository(db)

    async def _assert_owner_or_perm(
        self,
        owner_user_id: int,
        acting_user: Dict[str, Any],
        required_perm: Permission,
        *,
        protect_sole_admin: bool = True,
    ) -> None:
        if owner_user_id == acting_user["id"] or is_real_admin(acting_user):
            return
        if not has_effective_permission(acting_user, required_perm, bypass_admin=False):
            raise PermissionDeniedError(
                f"Missing required permissions: {Permission.ADMIN_USERS_PROMOTE.value}, {required_perm.value}"
            )
        if protect_sole_admin:
            owner = await self.user_repo.get_by_id_include_deleted(owner_user_id)
            if owner and (owner.is_admin or owner.user_role == "admin"):
                raise PermissionDeniedError(
                    "Only the sole admin can modify or delete the sole admin's tool calls."
                )

    async def _resolve_message_owner(
        self,
        message_id: str,
        acting_user: Dict[str, Any],
        required_perm: Permission,
        *,
        protect_sole_admin: bool = True,
    ) -> tuple[Any, Any]:
        mid = _validate_uuid(message_id, "message_id")
        msg = await self.msg_repo.get_by_id(
            mid, user_id=None, include_relations=False, include_deleted=False
        )
        if not msg:
            raise MessageNotFoundError(f"Message '{mid}' not found")
        conv = await self.conv_repo.get_by_id(
            msg.conversation_id, user_id=None, include_deleted=False
        )
        if not conv:
            raise ConversationNotFoundError(
                f"Conversation '{msg.conversation_id}' not found"
            )
        await self._assert_owner_or_perm(
            conv.user_id,
            acting_user,
            required_perm,
            protect_sole_admin=protect_sole_admin,
        )
        return msg, conv

    async def _resolve_tool_call_owner(
        self,
        tool_call_id: str,
        acting_user: Dict[str, Any],
        required_perm: Permission,
        *,
        protect_sole_admin: bool = True,
    ) -> tuple[Any, Any]:
        tid = _validate_uuid(tool_call_id, "tool_call_id")
        tc = await self.repo.get_by_id(tid, user_id=None)
        if not tc:
            raise ToolCallNotFoundError(f"Tool call '{tid}' not found")
        msg = await self.msg_repo.get_by_id(
            tc.message_id, user_id=None, include_relations=False, include_deleted=False
        )
        if not msg:
            raise MessageNotFoundError(f"Parent message '{tc.message_id}' not found")
        conv = await self.conv_repo.get_by_id(
            msg.conversation_id, user_id=None, include_deleted=False
        )
        if not conv:
            raise ConversationNotFoundError(
                f"Parent conversation '{msg.conversation_id}' not found"
            )
        await self._assert_owner_or_perm(
            conv.user_id,
            acting_user,
            required_perm,
            protect_sole_admin=protect_sole_admin,
        )
        return tc, conv

    async def create_tool_call(
        self, payload: MessageToolCallCreateRequest, acting_user: Dict[str, Any]
    ) -> MessageToolCallResponse:
        msg, conv = await self._resolve_message_owner(
            payload.message_id, acting_user, Permission.ADMIN_USERS_UPDATE
        )
        tc = await self.repo.create_tool_call(
            message_id=msg.id,
            step_index=payload.step_index,
            tool_name=payload.tool_name,
            arguments=payload.arguments,
            observation=payload.observation,
            status=payload.status.value,
            duration_ms=payload.duration_ms,
            user_id=conv.user_id,
        )
        return MessageToolCallResponse.model_validate(tc)

    async def get_tool_call(
        self, tool_call_id: str, acting_user: Dict[str, Any]
    ) -> MessageToolCallResponse:
        tc, _ = await self._resolve_tool_call_owner(
            tool_call_id,
            acting_user,
            Permission.ADMIN_USERS_VIEW,
            protect_sole_admin=False,
        )
        return MessageToolCallResponse.model_validate(tc)

    async def list_for_message(
        self, message_id: str, acting_user: Dict[str, Any]
    ) -> MessageToolCallListResponse:
        msg, conv = await self._resolve_message_owner(
            message_id,
            acting_user,
            Permission.ADMIN_USERS_VIEW,
            protect_sole_admin=False,
        )
        items = await self.repo.list_for_message(msg.id, user_id=conv.user_id)
        return MessageToolCallListResponse(
            tool_calls=[MessageToolCallResponse.model_validate(t) for t in items],
            total=len(items),
        )

    async def list_for_conversation(
        self,
        conversation_id: str,
        acting_user: Dict[str, Any],
        *,
        tool_name: Optional[str] = None,
        status: Optional[str] = None,
        skip: int = 0,
        limit: int = 100,
    ) -> MessageToolCallListResponse:
        cid = _validate_uuid(conversation_id, "conversation_id")
        conv = await self.conv_repo.get_by_id(cid, user_id=None, include_deleted=False)
        if not conv:
            raise ConversationNotFoundError(f"Conversation '{cid}' not found")
        await self._assert_owner_or_perm(
            conv.user_id,
            acting_user,
            Permission.ADMIN_USERS_VIEW,
            protect_sole_admin=False,
        )
        items = await self.repo.list_for_conversation(
            conv.id,
            user_id=conv.user_id,
            tool_name=tool_name,
            status=status,
            skip=skip,
            limit=limit,
        )
        return MessageToolCallListResponse(
            tool_calls=[MessageToolCallResponse.model_validate(t) for t in items],
            total=len(items),
        )

    async def update_tool_call_partial(
        self,
        tool_call_id: str,
        payload: MessageToolCallUpdateRequest,
        acting_user: Dict[str, Any],
    ) -> MessageToolCallResponse:
        """PUT partial update — omitted fields are ignored."""
        tc, conv = await self._resolve_tool_call_owner(
            tool_call_id, acting_user, Permission.ADMIN_USERS_UPDATE
        )
        fields = payload.model_fields_set
        updated = await self.repo.update_tool_call(
            tool_call_id=tc.id,
            user_id=conv.user_id,
            step_index=payload.step_index if "step_index" in fields else _UNSET,
            tool_name=payload.tool_name if "tool_name" in fields else _UNSET,
            arguments=payload.arguments if "arguments" in fields else _UNSET,
            observation=payload.observation if "observation" in fields else _UNSET,
            status=(
                payload.status.value
                if "status" in fields and payload.status is not None
                else _UNSET
            ),
            duration_ms=payload.duration_ms if "duration_ms" in fields else _UNSET,
        )
        if not updated:
            raise ToolCallNotFoundError(f"Tool call '{tc.id}' not found")
        return MessageToolCallResponse.model_validate(updated)

    async def delete_tool_call(
        self, tool_call_id: str, acting_user: Dict[str, Any]
    ) -> ResourceDeleteResponse:
        tc, conv = await self._resolve_tool_call_owner(
            tool_call_id, acting_user, Permission.ADMIN_USERS_DELETE
        )
        deleted = await self.repo.delete_by_id(tc.id, user_id=conv.user_id)
        return ResourceDeleteResponse(
            status="deleted" if deleted else "already_deleted",
            delete_mode="hard",
            already_deleted=not deleted,
            resource_id=tc.id,
            message=f"Tool call '{tc.id}' deleted successfully.",
        )
