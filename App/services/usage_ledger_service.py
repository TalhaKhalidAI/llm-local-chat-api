# App/services/usage_ledger_service.py
"""
Service Layer for Usage Ledger (`usage_ledger` — Token Metering & Analytics).
Enforces owner-only access for normal users, full global access for Sole Admin,
and `admin.users.promote` + `admin.users.view/update/delete` for promoted users.
"""

from datetime import datetime
from typing import Any, Dict, Optional
import uuid

from sqlalchemy.ext.asyncio import AsyncSession

from App.api.dependencies.permissions import has_effective_permission, is_real_admin
from App.core.exceptions import (
    ConversationNotFoundError,
    InvalidResourceIdError,
    MessageNotFoundError,
    PermissionDeniedError,
    UsageLedgerNotFoundError,
    UserNotFoundError,
)
from App.models.Permissions import Permission
from App.models.chatCrudModels import (
    ConversationUsageSummaryResponse,
    ResourceDeleteResponse,
    UsageLedgerCreateRequest,
    UsageLedgerListResponse,
    UsageLedgerResponse,
    UsageSummaryResponse,
)
from App.repository.conversationRepository import ConversationRepository
from App.repository.messageRepository import MessageRepository
from App.repository.usageLedgerRepository import UsageLedgerRepository
from App.repository.userRepository import UserRepository


def _validate_uuid(raw_id: str, label: str) -> str:
    try:
        return str(uuid.UUID((raw_id or "").strip()))
    except (ValueError, TypeError, AttributeError):
        raise InvalidResourceIdError(f"Invalid {label} '{raw_id}': must be a valid UUID")


class UsageLedgerService:
    """Business logic for token usage ledger & analytics."""

    def __init__(self, db: AsyncSession):
        self.db = db
        self.repo = UsageLedgerRepository(db)
        self.conv_repo = ConversationRepository(db)
        self.msg_repo = MessageRepository(db)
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
                    "Only the sole admin can modify or delete the sole admin's usage records."
                )

    async def record_usage(
        self, payload: UsageLedgerCreateRequest, acting_user: Dict[str, Any]
    ) -> UsageLedgerResponse:
        if payload.user_id is not None and payload.user_id != acting_user["id"]:
            await self._assert_owner_or_perm(
                payload.user_id, acting_user, Permission.ADMIN_USERS_UPDATE
            )
            target = await self.user_repo.get_by_id(payload.user_id)
            if not target:
                raise UserNotFoundError(f"Target user ID {payload.user_id} not found")
            owner_id = target.id
        else:
            owner_id = acting_user["id"]

        if payload.conversation_id is not None:
            conv = await self.conv_repo.get_by_id(
                payload.conversation_id, user_id=owner_id, include_deleted=False
            )
            if not conv:
                raise ConversationNotFoundError(
                    f"Active conversation '{payload.conversation_id}' not found for user ID {owner_id}"
                )

        if payload.message_id is not None:
            msg = await self.msg_repo.get_by_id(
                payload.message_id,
                user_id=owner_id,
                include_relations=False,
                include_deleted=False,
            )
            if not msg:
                raise MessageNotFoundError(
                    f"Active message '{payload.message_id}' not found for user ID {owner_id}"
                )
            if (
                payload.conversation_id is not None
                and msg.conversation_id != payload.conversation_id
            ):
                raise MessageNotFoundError(
                    f"Message '{payload.message_id}' does not belong to conversation '{payload.conversation_id}'"
                )

        entry = await self.repo.record_usage(
            user_id=owner_id,
            model=payload.model,
            prompt_tokens=payload.prompt_tokens,
            completion_tokens=payload.completion_tokens,
            total_tokens=payload.total_tokens,
            request_id=payload.request_id,
            conversation_id=payload.conversation_id,
            message_id=payload.message_id,
        )
        return UsageLedgerResponse.model_validate(entry)

    async def get_entry(
        self, entry_id: int, acting_user: Dict[str, Any]
    ) -> UsageLedgerResponse:
        entry = await self.repo.get_by_id(entry_id, user_id=None)
        if not entry:
            raise UsageLedgerNotFoundError(f"Usage ledger entry {entry_id} not found")
        await self._assert_owner_or_perm(
            entry.user_id,
            acting_user,
            Permission.ADMIN_USERS_VIEW,
            protect_sole_admin=False,
        )
        return UsageLedgerResponse.model_validate(entry)

    async def list_usage(
        self,
        acting_user: Dict[str, Any],
        *,
        user_id: Optional[int] = None,
        all_users: bool = False,
        model: Optional[str] = None,
        conversation_id: Optional[str] = None,
        start_at: Optional[datetime] = None,
        end_at: Optional[datetime] = None,
        skip: int = 0,
        limit: int = 100,
    ) -> UsageLedgerListResponse:
        can_view_any = has_effective_permission(acting_user, Permission.ADMIN_USERS_VIEW)
        if all_users:
            if not can_view_any:
                raise PermissionDeniedError(
                    "Missing required permissions: admin.users.promote, admin.users.view"
                )
            effective_uid: Optional[int] = None
        elif user_id is not None and user_id != acting_user["id"]:
            if not can_view_any:
                raise PermissionDeniedError(
                    "Missing required permissions: admin.users.promote, admin.users.view"
                )
            effective_uid = user_id
        else:
            effective_uid = acting_user["id"]

        cid = (
            _validate_uuid(conversation_id, "conversation_id")
            if conversation_id is not None
            else None
        )
        rows = await self.repo.list_usage(
            user_id=effective_uid,
            start_at=start_at,
            end_at=end_at,
            model=model,
            conversation_id=cid,
            skip=skip,
            limit=limit,
        )
        total = await self.repo.count_usage(
            user_id=effective_uid,
            start_at=start_at,
            end_at=end_at,
            model=model,
            conversation_id=cid,
        )
        return UsageLedgerListResponse(
            entries=[UsageLedgerResponse.model_validate(r) for r in rows],
            total=total,
            skip=skip,
            limit=limit,
        )

    async def get_usage_summary(
        self,
        acting_user: Dict[str, Any],
        *,
        user_id: Optional[int] = None,
        all_users: bool = False,
        start_at: Optional[datetime] = None,
        end_at: Optional[datetime] = None,
    ) -> UsageSummaryResponse:
        can_view_any = has_effective_permission(acting_user, Permission.ADMIN_USERS_VIEW)
        if all_users:
            if not can_view_any:
                raise PermissionDeniedError(
                    "Missing required permissions: admin.users.promote, admin.users.view"
                )
            data = await self.repo.get_global_usage_summary(
                start_at=start_at, end_at=end_at
            )
            return UsageSummaryResponse(**data)

        if user_id is not None and user_id != acting_user["id"]:
            if not can_view_any:
                raise PermissionDeniedError(
                    "Missing required permissions: admin.users.promote, admin.users.view"
                )
            effective_uid = user_id
        else:
            effective_uid = acting_user["id"]

        data = await self.repo.get_user_usage_summary(
            user_id=effective_uid, start_at=start_at, end_at=end_at
        )
        return UsageSummaryResponse(**data)

    async def get_conversation_usage_summary(
        self, conversation_id: str, acting_user: Dict[str, Any]
    ) -> ConversationUsageSummaryResponse:
        cid = _validate_uuid(conversation_id, "conversation_id")
        conv = await self.conv_repo.get_by_id(cid, user_id=None, include_deleted=True)
        if not conv:
            raise ConversationNotFoundError(f"Conversation '{cid}' not found")
        await self._assert_owner_or_perm(
            conv.user_id,
            acting_user,
            Permission.ADMIN_USERS_VIEW,
            protect_sole_admin=False,
        )
        data = await self.repo.get_conversation_usage_summary(
            cid, user_id=conv.user_id
        )
        return ConversationUsageSummaryResponse(**data)

    async def delete_entry(
        self, entry_id: int, acting_user: Dict[str, Any]
    ) -> ResourceDeleteResponse:
        entry = await self.repo.get_by_id(entry_id, user_id=None)
        if not entry:
            raise UsageLedgerNotFoundError(f"Usage ledger entry {entry_id} not found")
        await self._assert_owner_or_perm(
            entry.user_id, acting_user, Permission.ADMIN_USERS_DELETE
        )
        deleted = await self.repo.delete_by_id(entry.id, user_id=entry.user_id)
        return ResourceDeleteResponse(
            status="deleted" if deleted else "already_deleted",
            delete_mode="hard",
            already_deleted=not deleted,
            resource_id=str(entry.id),
            message=f"Usage ledger entry {entry.id} deleted successfully.",
        )
