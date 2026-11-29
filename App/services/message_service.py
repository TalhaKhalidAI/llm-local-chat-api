# App/services/message_service.py
"""
Service Layer for Messages (`messages`) including branching tree navigation,
feedback, PUT partial update, soft/hard delete, and restore.
"""

from typing import Any, Dict, List, Optional
import uuid

from sqlalchemy.ext.asyncio import AsyncSession

from App.api.dependencies.permissions import has_effective_permission, is_real_admin
from App.core.LoggingInit import get_core_logger
from App.core.exceptions import (
    ConversationNotFoundError,
    InvalidResourceIdError,
    MessageNotFoundError,
    PermissionDeniedError,
    ProjectNotFoundError,
    UserNotFoundError,
)
from App.models.Permissions import Permission
from App.models.chatCrudModels import (
    MessageBranchEditRequest,
    MessageCreateRequest,
    MessageFeedbackRequest,
    MessageHierarchyItem,
    MessageListResponse,
    MessageResponse,
    MessageUpdateRequest,
    MessagesHierarchyResponse,
    ResourceDeleteResponse,
    UsageLedgerResponse,
)
from App.repository.conversationRepository import ConversationRepository
from App.repository.messageRepository import MessageRepository, _UNSET
from App.repository.projectRepository import ProjectRepository
from App.repository.userRepository import UserRepository

logger = get_core_logger(__name__)


def _validate_uuid(raw_id: str, label: str) -> str:
    try:
        return str(uuid.UUID((raw_id or "").strip()))
    except (ValueError, TypeError, AttributeError):
        raise InvalidResourceIdError(f"Invalid {label} '{raw_id}': must be a valid UUID")


class MessageService:
    """Business logic for chat messages & branching tree operations."""

    def __init__(self, db: AsyncSession):
        self.db = db
        self.repo = MessageRepository(db)
        self.conv_repo = ConversationRepository(db)
        self.proj_repo = ProjectRepository(db)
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
                    "Only the sole admin can modify or delete the sole admin's messages."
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
        conv = await self.conv_repo.get_by_id(
            cid, user_id=None, include_deleted=include_deleted
        )
        if not conv:
            raise ConversationNotFoundError(f"Conversation '{cid}' not found")
        await self._assert_owner_or_perm(
            conv.user_id,
            acting_user,
            required_perm,
            protect_sole_admin=protect_sole_admin,
        )
        return conv

    async def _resolve_message_with_owner(
        self,
        message_id: str,
        acting_user: Dict[str, Any],
        required_perm: Permission,
        *,
        include_relations: bool = True,
        include_deleted: bool = False,
        protect_sole_admin: bool = True,
    ) -> tuple[Any, Any]:
        mid = _validate_uuid(message_id, "message_id")
        msg = await self.repo.get_by_id(
            mid,
            user_id=None,
            include_relations=include_relations,
            include_deleted=include_deleted,
        )
        if not msg:
            raise MessageNotFoundError(f"Message '{mid}' not found")
        conv = await self.conv_repo.get_by_id(
            msg.conversation_id, user_id=None, include_deleted=True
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
        return msg, conv

    async def create_message(
        self, payload: MessageCreateRequest, acting_user: Dict[str, Any]
    ) -> MessageResponse:
        conv = await self._resolve_conversation(
            payload.conversation_id,
            acting_user,
            Permission.ADMIN_USERS_UPDATE,
            include_deleted=False,
        )

        if payload.parent_message_id is not None:
            parent = await self.repo.get_by_id(
                payload.parent_message_id,
                user_id=conv.user_id,
                include_relations=False,
                include_deleted=False,
            )
            if not parent or parent.conversation_id != conv.id:
                raise MessageNotFoundError(
                    f"Parent message '{payload.parent_message_id}' not found in conversation '{conv.id}'"
                )

        msg = await self.repo.create_message(
            conversation_id=conv.id,
            role=payload.role.value,
            content=payload.content,
            user_id=conv.user_id,
            parent_message_id=payload.parent_message_id,
            model_used=payload.model_used,
            status=payload.status.value,
            finish_reason=payload.finish_reason.value if payload.finish_reason else None,
            prompt_tokens=payload.prompt_tokens,
            completion_tokens=payload.completion_tokens,
            latency_ms=payload.latency_ms,
            user_feedback=payload.user_feedback,
        )
        full_msg = await self.repo.get_by_id(
            msg.id, user_id=conv.user_id, include_relations=True
        )
        return MessageResponse.model_validate(full_msg)

    async def get_message(
        self, message_id: str, acting_user: Dict[str, Any]
    ) -> MessageResponse:
        msg, _ = await self._resolve_message_with_owner(
            message_id,
            acting_user,
            Permission.ADMIN_USERS_VIEW,
            include_relations=True,
            include_deleted=False,
            protect_sole_admin=False,
        )
        return MessageResponse.model_validate(msg)

    async def list_messages(
        self,
        conversation_id: str,
        acting_user: Dict[str, Any],
        *,
        role: Optional[str] = None,
        status: Optional[str] = None,
        skip: int = 0,
        limit: int = 100,
    ) -> MessageListResponse:
        conv = await self._resolve_conversation(
            conversation_id,
            acting_user,
            Permission.ADMIN_USERS_VIEW,
            include_deleted=False,
            protect_sole_admin=False,
        )
        msgs = await self.repo.list_messages(
            conversation_id=conv.id,
            user_id=conv.user_id,
            role=role,
            status=status,
            include_relations=True,
            include_deleted=False,
            skip=skip,
            limit=limit,
        )
        total = await self.repo.count_messages(
            conversation_id=conv.id, user_id=conv.user_id, include_deleted=False
        )
        return MessageListResponse(
            messages=[MessageResponse.model_validate(m) for m in msgs],
            total=total,
            skip=skip,
            limit=limit,
        )

    async def get_messages_hierarchy(
        self,
        acting_user: Dict[str, Any],
        *,
        user_id: Optional[int] = None,
        project_id: Optional[str] = None,
        conversation_id: Optional[str] = None,
        role: Optional[str] = None,
        status: Optional[str] = None,
        include_deleted: bool = False,
    ) -> MessagesHierarchyResponse:
        """
        Return all messages grouped hierarchically as:
            {user_id: {project_id: {conversation_id: {message_id: {...full message + tool_calls + citations + usage_ledger...}}}}}
        - Normal user: sees ONLY their own data (`acting_user["id"]`); requesting another user_id -> 403.
        - Sole Admin or promoted user with `admin.users.promote` + `admin.users.view`:
          sees ALL users when `user_id` is omitted, or any specific `user_id`.
        """
        can_view_others = is_real_admin(acting_user) or has_effective_permission(
            acting_user, Permission.ADMIN_USERS_VIEW, bypass_admin=False
        )

        target_user_id: Optional[int]
        if user_id is not None:
            if user_id != acting_user["id"] and not can_view_others:
                raise PermissionDeniedError(
                    "Normal users can only view their own messages hierarchy"
                )
            if user_id != acting_user["id"]:
                target_user = await self.user_repo.get_by_id_include_deleted(user_id)
                if not target_user:
                    raise UserNotFoundError(f"User ID {user_id} not found")
            target_user_id = user_id
        else:
            target_user_id = None if can_view_others else acting_user["id"]

        valid_project_id: Optional[str] = None
        if project_id is not None:
            valid_project_id = _validate_uuid(project_id, "project_id")
            proj = await self.proj_repo.get_by_id(
                valid_project_id, user_id=None, include_deleted=include_deleted
            )
            if not proj:
                raise ProjectNotFoundError(f"Project '{valid_project_id}' not found")
            if proj.user_id != acting_user["id"] and not can_view_others:
                raise PermissionDeniedError(
                    "You can only view your own project's messages"
                )
            if target_user_id is not None and proj.user_id != target_user_id:
                raise ProjectNotFoundError(
                    f"Project '{valid_project_id}' not found for user ID {target_user_id}"
                )

        valid_conv_id: Optional[str] = None
        if conversation_id is not None:
            valid_conv_id = _validate_uuid(conversation_id, "conversation_id")
            conv = await self.conv_repo.get_by_id(
                valid_conv_id, user_id=None, include_deleted=include_deleted
            )
            if not conv:
                raise ConversationNotFoundError(
                    f"Conversation '{valid_conv_id}' not found"
                )
            if conv.user_id != acting_user["id"] and not can_view_others:
                raise PermissionDeniedError(
                    "You can only view your own conversation's messages"
                )
            if target_user_id is not None and conv.user_id != target_user_id:
                raise ConversationNotFoundError(
                    f"Conversation '{valid_conv_id}' not found for user ID {target_user_id}"
                )
            if valid_project_id is not None and conv.project_id != valid_project_id:
                raise ConversationNotFoundError(
                    f"Conversation '{valid_conv_id}' does not belong to project '{valid_project_id}'"
                )

        projects, conversations, messages, usage_by_msg = (
            await self.repo.get_hierarchy_data(
                user_id=target_user_id,
                project_id=valid_project_id,
                conversation_id=valid_conv_id,
                role=role,
                status=status,
                include_deleted=include_deleted,
            )
        )

        hierarchy: MessagesHierarchyResponse = {}
        has_msg_filter = role is not None or status is not None

        if not has_msg_filter:
            for proj in projects:
                uid_key = str(proj.user_id)
                hierarchy.setdefault(uid_key, {}).setdefault(proj.id, {})

        conv_meta: Dict[str, tuple[str, str]] = {}
        for conv in conversations:
            uid_key = str(conv.user_id)
            proj_key = conv.project_id if conv.project_id else "unassigned"
            conv_meta[conv.id] = (uid_key, proj_key)
            if not has_msg_filter:
                hierarchy.setdefault(uid_key, {}).setdefault(proj_key, {}).setdefault(
                    conv.id, {}
                )

        for msg in messages:
            meta = conv_meta.get(msg.conversation_id)
            if not meta:
                continue
            uid_key, proj_key = meta
            base_resp = MessageResponse.model_validate(msg)
            usage_items = [
                UsageLedgerResponse.model_validate(u)
                for u in usage_by_msg.get(msg.id, [])
            ]
            item = MessageHierarchyItem(
                **base_resp.model_dump(),
                usage_ledger=usage_items,
            )
            (
                hierarchy.setdefault(uid_key, {})
                .setdefault(proj_key, {})
                .setdefault(msg.conversation_id, {})[msg.id]
            ) = item

        return hierarchy

    async def get_active_branch(
        self,
        conversation_id: str,
        acting_user: Dict[str, Any],
        *,
        leaf_message_id: Optional[str] = None,
    ) -> MessageListResponse:
        conv = await self._resolve_conversation(
            conversation_id,
            acting_user,
            Permission.ADMIN_USERS_VIEW,
            include_deleted=False,
            protect_sole_admin=False,
        )
        leaf_id = (
            _validate_uuid(leaf_message_id, "leaf_message_id")
            if leaf_message_id is not None
            else None
        )
        branch = await self.repo.get_active_branch(
            conversation_id=conv.id,
            user_id=conv.user_id,
            leaf_message_id=leaf_id,
            include_relations=True,
        )
        return MessageListResponse(
            messages=[MessageResponse.model_validate(m) for m in branch],
            total=len(branch),
            skip=0,
            limit=len(branch),
        )

    async def get_siblings(
        self, message_id: str, acting_user: Dict[str, Any]
    ) -> MessageListResponse:
        msg, conv = await self._resolve_message_with_owner(
            message_id,
            acting_user,
            Permission.ADMIN_USERS_VIEW,
            include_relations=False,
            include_deleted=False,
            protect_sole_admin=False,
        )
        siblings = await self.repo.get_siblings(msg.id, user_id=conv.user_id)
        hydrated: List[MessageResponse] = []
        for s_msg in siblings:
            full = await self.repo.get_by_id(
                s_msg.id, user_id=conv.user_id, include_relations=True
            )
            if full:
                hydrated.append(MessageResponse.model_validate(full))
        return MessageListResponse(
            messages=hydrated, total=len(hydrated), skip=0, limit=len(hydrated)
        )

    async def update_message_partial(
        self,
        message_id: str,
        payload: MessageUpdateRequest,
        acting_user: Dict[str, Any],
    ) -> MessageResponse:
        """PUT partial update — omitted fields are ignored."""
        msg, conv = await self._resolve_message_with_owner(
            message_id,
            acting_user,
            Permission.ADMIN_USERS_UPDATE,
            include_relations=False,
            include_deleted=False,
        )
        fields = payload.model_fields_set
        updated = await self.repo.update_message(
            message_id=msg.id,
            user_id=conv.user_id,
            content=payload.content if "content" in fields else _UNSET,
            model_used=payload.model_used if "model_used" in fields else _UNSET,
            status=payload.status.value if "status" in fields and payload.status else _UNSET,
            finish_reason=(
                (payload.finish_reason.value if payload.finish_reason else None)
                if "finish_reason" in fields
                else _UNSET
            ),
            prompt_tokens=payload.prompt_tokens if "prompt_tokens" in fields else _UNSET,
            completion_tokens=(
                payload.completion_tokens if "completion_tokens" in fields else _UNSET
            ),
            latency_ms=payload.latency_ms if "latency_ms" in fields else _UNSET,
            user_feedback=payload.user_feedback if "user_feedback" in fields else _UNSET,
        )
        if not updated:
            raise MessageNotFoundError(f"Message '{msg.id}' not found")
        full = await self.repo.get_by_id(
            updated.id, user_id=conv.user_id, include_relations=True
        )
        return MessageResponse.model_validate(full)

    async def set_feedback(
        self,
        message_id: str,
        payload: MessageFeedbackRequest,
        acting_user: Dict[str, Any],
    ) -> MessageResponse:
        msg, conv = await self._resolve_message_with_owner(
            message_id,
            acting_user,
            Permission.ADMIN_USERS_UPDATE,
            include_relations=False,
            include_deleted=False,
        )
        await self.repo.set_feedback(
            msg.id, payload.user_feedback, user_id=conv.user_id
        )
        full = await self.repo.get_by_id(
            msg.id, user_id=conv.user_id, include_relations=True
        )
        return MessageResponse.model_validate(full)

    async def create_edited_branch(
        self,
        message_id: str,
        payload: MessageBranchEditRequest,
        acting_user: Dict[str, Any],
    ) -> MessageResponse:
        msg, conv = await self._resolve_message_with_owner(
            message_id,
            acting_user,
            Permission.ADMIN_USERS_UPDATE,
            include_relations=False,
            include_deleted=False,
        )
        branch_msg = await self.repo.create_edited_branch(
            msg.id, payload.content, user_id=conv.user_id
        )
        if not branch_msg:
            raise MessageNotFoundError(f"Message '{msg.id}' not found")
        full = await self.repo.get_by_id(
            branch_msg.id, user_id=conv.user_id, include_relations=True
        )
        return MessageResponse.model_validate(full)

    async def delete_message(
        self,
        message_id: str,
        acting_user: Dict[str, Any],
        *,
        hard_delete: bool = False,
    ) -> ResourceDeleteResponse:
        msg, conv = await self._resolve_message_with_owner(
            message_id,
            acting_user,
            Permission.ADMIN_USERS_DELETE,
            include_relations=False,
            include_deleted=True,
        )
        mid = msg.id
        if not hard_delete and msg.is_deleted:
            return ResourceDeleteResponse(
                status="already_deleted",
                delete_mode="soft",
                already_deleted=True,
                resource_id=mid,
                message=f"Message '{mid}' is already soft-deleted.",
            )
        deleted = await self.repo.delete_message(
            mid, user_id=conv.user_id, soft_delete=not hard_delete
        )
        mode = "hard" if hard_delete else "soft"
        if not deleted:
            return ResourceDeleteResponse(
                status="already_deleted",
                delete_mode=mode,
                already_deleted=True,
                resource_id=mid,
                message=f"Message '{mid}' is already deleted.",
            )
        return ResourceDeleteResponse(
            status="deleted",
            delete_mode=mode,
            already_deleted=False,
            resource_id=mid,
            message=(
                f"Message '{mid}' permanently deleted."
                if hard_delete
                else f"Message '{mid}' soft-deleted successfully."
            ),
        )

    async def restore_message(
        self, message_id: str, acting_user: Dict[str, Any]
    ) -> MessageResponse:
        msg, conv = await self._resolve_message_with_owner(
            message_id,
            acting_user,
            Permission.ADMIN_USERS_RESTORE,
            include_relations=False,
            include_deleted=True,
        )
        if not msg.is_deleted:
            raise MessageNotFoundError(
                f"Message '{msg.id}' is not deleted and does not need restoration"
            )
        restored = await self.repo.restore_message(msg.id, user_id=conv.user_id)
        if not restored:
            raise MessageNotFoundError(
                f"Cannot restore message '{msg.id}' (ensure parent conversation is active)"
            )
        full = await self.repo.get_by_id(
            restored.id, user_id=conv.user_id, include_relations=True
        )
        return MessageResponse.model_validate(full)
