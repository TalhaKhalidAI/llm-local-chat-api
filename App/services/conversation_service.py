# App/services/conversation_service.py
"""
Service Layer for Conversations (`conversations`).

RBAC & Ownership Rules:
  - Normal user (permissions={}): full CRUD on own conversations only.
  - Sole Admin: full CRUD on ANY user's conversations without needing permissions.
  - Promoted user (`admin.users.promote` + `admin.users.view/update/delete/restore`):
    can manage other non-admin users' conversations for their granted actions.
"""

from typing import Any, Dict, Optional
import uuid

from sqlalchemy.ext.asyncio import AsyncSession

from App.api.dependencies.permissions import has_effective_permission, is_real_admin
from App.core.LoggingInit import get_core_logger
from App.core.exceptions import (
    ConversationNotFoundError,
    InvalidResourceIdError,
    PermissionDeniedError,
    ProjectNotFoundError,
    UserNotFoundError,
)
from App.models.Permissions import Permission
from App.models.chatCrudModels import (
    ConversationCreateRequest,
    ConversationListResponse,
    ConversationResponse,
    ConversationUpdateRequest,
    ResourceDeleteResponse,
)
from App.repository.conversationRepository import ConversationRepository, _UNSET
from App.repository.projectRepository import ProjectRepository
from App.repository.userRepository import UserRepository

logger = get_core_logger(__name__)


def _validate_uuid(raw_id: str, label: str = "conversation_id") -> str:
    try:
        return str(uuid.UUID((raw_id or "").strip()))
    except (ValueError, TypeError, AttributeError):
        raise InvalidResourceIdError(f"Invalid {label} '{raw_id}': must be a valid UUID")


class ConversationService:
    """Business logic for chat conversations."""

    def __init__(self, db: AsyncSession):
        self.db = db
        self.repo = ConversationRepository(db)
        self.project_repo = ProjectRepository(db)
        self.user_repo = UserRepository(db)

    def _to_response(self, conv: Any, msg_count: int = 0) -> ConversationResponse:
        return ConversationResponse(
            id=conv.id,
            user_id=conv.user_id,
            project_id=conv.project_id,
            title=conv.title,
            default_model=conv.default_model,
            summary=conv.summary,
            is_pinned=bool(conv.is_pinned),
            is_archived=bool(conv.is_archived),
            is_deleted=bool(conv.is_deleted),
            deleted_at=conv.deleted_at,
            created_at=conv.created_at,
            updated_at=conv.updated_at,
            message_count=msg_count,
        )

    async def _assert_can_act_on_owner(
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
                    "Only the sole admin can modify or delete the sole admin's conversations."
                )

    async def _resolve_conversation(
        self,
        conversation_id: str,
        acting_user: Dict[str, Any],
        required_perm: Permission,
        *,
        include_deleted: bool = False,
        protect_sole_admin: bool = True,
    ) -> Any:
        cid = _validate_uuid(conversation_id, "conversation_id")
        conv = await self.repo.get_by_id(cid, user_id=None, include_deleted=include_deleted)
        if not conv:
            raise ConversationNotFoundError(f"Conversation '{cid}' not found")
        await self._assert_can_act_on_owner(
            conv.user_id,
            acting_user,
            required_perm,
            protect_sole_admin=protect_sole_admin,
        )
        return conv

    async def create_conversation(
        self,
        payload: ConversationCreateRequest,
        acting_user: Dict[str, Any],
    ) -> ConversationResponse:
        if payload.user_id is not None and payload.user_id != acting_user["id"]:
            await self._assert_can_act_on_owner(
                payload.user_id, acting_user, Permission.ADMIN_USERS_UPDATE
            )
            target_owner = await self.user_repo.get_by_id(payload.user_id)
            if not target_owner:
                raise UserNotFoundError(f"Target user ID {payload.user_id} not found")
            owner_id = target_owner.id
        else:
            owner_id = acting_user["id"]

        if payload.project_id is not None:
            proj = await self.project_repo.get_by_id(
                payload.project_id, user_id=owner_id, include_deleted=False
            )
            if not proj:
                raise ProjectNotFoundError(
                    f"Active project '{payload.project_id}' not found for user ID {owner_id}"
                )

        conv = await self.repo.create_conversation(
            user_id=owner_id,
            default_model=payload.default_model,
            title=payload.title,
            project_id=payload.project_id,
            summary=payload.summary,
            is_pinned=payload.is_pinned,
            is_archived=payload.is_archived,
        )
        logger.info(
            f"Conversation created: id={conv.id} owner={owner_id} by={acting_user['id']}"
        )
        return self._to_response(conv, msg_count=0)

    async def get_conversation(
        self, conversation_id: str, acting_user: Dict[str, Any]
    ) -> ConversationResponse:
        conv = await self._resolve_conversation(
            conversation_id,
            acting_user,
            Permission.ADMIN_USERS_VIEW,
            include_deleted=False,
            protect_sole_admin=False,
        )
        counts = await self.repo.count_messages_by_conversation_ids([conv.id])
        return self._to_response(conv, msg_count=counts.get(conv.id, 0))

    async def list_conversations(
        self,
        acting_user: Dict[str, Any],
        *,
        user_id: Optional[int] = None,
        all_users: bool = False,
        project_id: Optional[str] = None,
        standalone_only: bool = False,
        include_archived: bool = False,
        archived_only: bool = False,
        search: Optional[str] = None,
        skip: int = 0,
        limit: int = 50,
    ) -> ConversationListResponse:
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

        proj_filter: Any = _UNSET
        if standalone_only:
            proj_filter = None
        elif project_id is not None:
            proj_filter = _validate_uuid(project_id, "project_id")

        convs = await self.repo.list_conversations(
            user_id=effective_uid,
            project_id=proj_filter,
            include_archived=include_archived,
            archived_only=archived_only,
            include_deleted=False,
            search_query=search,
            skip=skip,
            limit=limit,
        )
        total = await self.repo.count_conversations(
            user_id=effective_uid,
            project_id=proj_filter,
            include_archived=include_archived,
            archived_only=archived_only,
            include_deleted=False,
            search_query=search,
        )
        counts = await self.repo.count_messages_by_conversation_ids(
            [c.id for c in convs]
        )
        items = [self._to_response(c, msg_count=counts.get(c.id, 0)) for c in convs]
        return ConversationListResponse(
            conversations=items, total=total, skip=skip, limit=limit
        )

    async def list_deleted_conversations(
        self,
        acting_user: Dict[str, Any],
        *,
        user_id: Optional[int] = None,
        all_users: bool = False,
        skip: int = 0,
        limit: int = 50,
    ) -> ConversationListResponse:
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

        convs = await self.repo.list_deleted_conversations(
            user_id=effective_uid, skip=skip, limit=limit
        )
        total = await self.repo.count_deleted_conversations(user_id=effective_uid)
        counts = await self.repo.count_messages_by_conversation_ids(
            [c.id for c in convs]
        )
        items = [self._to_response(c, msg_count=counts.get(c.id, 0)) for c in convs]
        return ConversationListResponse(
            conversations=items, total=total, skip=skip, limit=limit
        )

    async def update_conversation_partial(
        self,
        conversation_id: str,
        payload: ConversationUpdateRequest,
        acting_user: Dict[str, Any],
    ) -> ConversationResponse:
        """PUT partial update — omitted fields are ignored."""
        conv = await self._resolve_conversation(
            conversation_id,
            acting_user,
            Permission.ADMIN_USERS_UPDATE,
            include_deleted=False,
        )

        fields = payload.model_fields_set
        new_project_id: Any = _UNSET
        if "project_id" in fields:
            if payload.project_id is not None:
                proj = await self.project_repo.get_by_id(
                    payload.project_id, user_id=conv.user_id, include_deleted=False
                )
                if not proj:
                    raise ProjectNotFoundError(
                        f"Active project '{payload.project_id}' not found for user ID {conv.user_id}"
                    )
            new_project_id = payload.project_id

        updated = await self.repo.update_conversation(
            conversation_id=conv.id,
            user_id=conv.user_id,
            title=payload.title if "title" in fields else _UNSET,
            default_model=payload.default_model if "default_model" in fields else _UNSET,
            project_id=new_project_id,
            summary=payload.summary if "summary" in fields else _UNSET,
            is_pinned=payload.is_pinned if "is_pinned" in fields else _UNSET,
            is_archived=payload.is_archived if "is_archived" in fields else _UNSET,
        )
        if not updated:
            raise ConversationNotFoundError(f"Conversation '{conv.id}' not found")

        counts = await self.repo.count_messages_by_conversation_ids([updated.id])
        return self._to_response(updated, msg_count=counts.get(updated.id, 0))

    async def delete_conversation(
        self,
        conversation_id: str,
        acting_user: Dict[str, Any],
        *,
        hard_delete: bool = False,
    ) -> ResourceDeleteResponse:
        conv = await self._resolve_conversation(
            conversation_id,
            acting_user,
            Permission.ADMIN_USERS_DELETE,
            include_deleted=True,
        )
        cid = conv.id

        if not hard_delete and conv.is_deleted:
            return ResourceDeleteResponse(
                status="already_deleted",
                delete_mode="soft",
                already_deleted=True,
                resource_id=cid,
                message=f"Conversation '{cid}' is already soft-deleted.",
            )

        deleted = await self.repo.delete_conversation(
            conversation_id=cid,
            user_id=conv.user_id,
            soft_delete=not hard_delete,
        )
        mode = "hard" if hard_delete else "soft"
        if not deleted:
            return ResourceDeleteResponse(
                status="already_deleted",
                delete_mode=mode,
                already_deleted=True,
                resource_id=cid,
                message=f"Conversation '{cid}' is already deleted.",
            )
        return ResourceDeleteResponse(
            status="deleted",
            delete_mode=mode,
            already_deleted=False,
            resource_id=cid,
            message=(
                f"Conversation '{cid}' permanently deleted."
                if hard_delete
                else f"Conversation '{cid}' soft-deleted successfully."
            ),
        )

    async def restore_conversation(
        self, conversation_id: str, acting_user: Dict[str, Any]
    ) -> ConversationResponse:
        conv = await self._resolve_conversation(
            conversation_id,
            acting_user,
            Permission.ADMIN_USERS_RESTORE,
            include_deleted=True,
        )
        if not conv.is_deleted:
            raise ConversationNotFoundError(
                f"Conversation '{conv.id}' is not deleted and does not need restoration"
            )
        restored = await self.repo.restore_conversation(
            conversation_id=conv.id, user_id=conv.user_id
        )
        if not restored:
            raise ConversationNotFoundError(f"Deleted conversation '{conv.id}' not found")
        counts = await self.repo.count_messages_by_conversation_ids([restored.id])
        return self._to_response(restored, msg_count=counts.get(restored.id, 0))
