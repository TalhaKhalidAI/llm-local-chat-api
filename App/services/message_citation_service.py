# App/services/message_citation_service.py
"""
Service Layer for Message Citations (`message_citations`).
Enforces owner-only access for normal users, full access for Sole Admin,
and `admin.users.promote` + specific `admin.*` permission access for promoted users.
"""

from typing import Any, Dict, Optional
import uuid

from sqlalchemy.ext.asyncio import AsyncSession

from App.api.dependencies.permissions import has_effective_permission, is_real_admin
from App.core.exceptions import (
    CitationNotFoundError,
    ConversationNotFoundError,
    InvalidResourceIdError,
    MessageNotFoundError,
    PermissionDeniedError,
)
from App.models.Permissions import Permission
from App.models.chatCrudModels import (
    CitationSourceType,
    MessageCitationCreateRequest,
    MessageCitationListResponse,
    MessageCitationResponse,
    MessageCitationUpdateRequest,
    ResourceDeleteResponse,
)
from App.repository.conversationRepository import ConversationRepository
from App.repository.messageCitationRepository import MessageCitationRepository, _UNSET
from App.repository.messageRepository import MessageRepository
from App.repository.userRepository import UserRepository


def _validate_uuid(raw_id: str, label: str) -> str:
    try:
        return str(uuid.UUID((raw_id or "").strip()))
    except (ValueError, TypeError, AttributeError):
        raise InvalidResourceIdError(f"Invalid {label} '{raw_id}': must be a valid UUID")


class MessageCitationService:
    """Business logic for message citations."""

    def __init__(self, db: AsyncSession):
        self.db = db
        self.repo = MessageCitationRepository(db)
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
                    "Only the sole admin can modify or delete the sole admin's citations."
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

    async def _resolve_citation_owner(
        self,
        citation_id: str,
        acting_user: Dict[str, Any],
        required_perm: Permission,
        *,
        protect_sole_admin: bool = True,
    ) -> tuple[Any, Any]:
        cid = _validate_uuid(citation_id, "citation_id")
        cit = await self.repo.get_by_id(cid, user_id=None)
        if not cit:
            raise CitationNotFoundError(f"Citation '{cid}' not found")
        msg = await self.msg_repo.get_by_id(
            cit.message_id, user_id=None, include_relations=False, include_deleted=False
        )
        if not msg:
            raise MessageNotFoundError(f"Parent message '{cit.message_id}' not found")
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
        return cit, conv

    async def create_citation(
        self, payload: MessageCitationCreateRequest, acting_user: Dict[str, Any]
    ) -> MessageCitationResponse:
        msg, conv = await self._resolve_message_owner(
            payload.message_id, acting_user, Permission.ADMIN_USERS_UPDATE
        )
        cit = await self.repo.create_citation(
            message_id=msg.id,
            citation_index=payload.citation_index,
            source_type=payload.source_type.value,
            title=payload.title,
            url_or_path=payload.url_or_path,
            snippet=payload.snippet,
            user_id=conv.user_id,
        )
        return MessageCitationResponse.model_validate(cit)

    async def get_citation(
        self, citation_id: str, acting_user: Dict[str, Any]
    ) -> MessageCitationResponse:
        cit, _ = await self._resolve_citation_owner(
            citation_id,
            acting_user,
            Permission.ADMIN_USERS_VIEW,
            protect_sole_admin=False,
        )
        return MessageCitationResponse.model_validate(cit)

    async def list_for_message(
        self, message_id: str, acting_user: Dict[str, Any]
    ) -> MessageCitationListResponse:
        msg, conv = await self._resolve_message_owner(
            message_id,
            acting_user,
            Permission.ADMIN_USERS_VIEW,
            protect_sole_admin=False,
        )
        items = await self.repo.list_for_message(msg.id, user_id=conv.user_id)
        return MessageCitationListResponse(
            citations=[MessageCitationResponse.model_validate(c) for c in items],
            total=len(items),
        )

    async def list_for_conversation(
        self,
        conversation_id: str,
        acting_user: Dict[str, Any],
        *,
        source_type: Optional[str] = None,
        skip: int = 0,
        limit: int = 100,
    ) -> MessageCitationListResponse:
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
            source_type=source_type,
            skip=skip,
            limit=limit,
        )
        return MessageCitationListResponse(
            citations=[MessageCitationResponse.model_validate(c) for c in items],
            total=len(items),
        )

    async def update_citation_partial(
        self,
        citation_id: str,
        payload: MessageCitationUpdateRequest,
        acting_user: Dict[str, Any],
    ) -> MessageCitationResponse:
        """PUT partial update — omitted fields are ignored."""
        cit, conv = await self._resolve_citation_owner(
            citation_id, acting_user, Permission.ADMIN_USERS_UPDATE
        )
        fields = payload.model_fields_set

        effective_source = (
            payload.source_type.value
            if "source_type" in fields and payload.source_type is not None
            else cit.source_type
        )
        effective_url = (
            payload.url_or_path if "url_or_path" in fields and payload.url_or_path is not None else cit.url_or_path
        )
        if (
            effective_source == CitationSourceType.WEB.value
            and not effective_url.lower().startswith(("http://", "https://"))
        ):
            raise ValueError(
                "url_or_path must start with http:// or https:// when source_type is 'web'"
            )

        updated = await self.repo.update_citation(
            citation_id=cit.id,
            user_id=conv.user_id,
            citation_index=(
                payload.citation_index if "citation_index" in fields else _UNSET
            ),
            source_type=(
                payload.source_type.value
                if "source_type" in fields and payload.source_type is not None
                else _UNSET
            ),
            title=payload.title if "title" in fields else _UNSET,
            url_or_path=payload.url_or_path if "url_or_path" in fields else _UNSET,
            snippet=payload.snippet if "snippet" in fields else _UNSET,
        )
        if not updated:
            raise CitationNotFoundError(f"Citation '{cit.id}' not found")
        return MessageCitationResponse.model_validate(updated)

    async def delete_citation(
        self, citation_id: str, acting_user: Dict[str, Any]
    ) -> ResourceDeleteResponse:
        cit, conv = await self._resolve_citation_owner(
            citation_id, acting_user, Permission.ADMIN_USERS_DELETE
        )
        deleted = await self.repo.delete_by_id(cit.id, user_id=conv.user_id)
        return ResourceDeleteResponse(
            status="deleted" if deleted else "already_deleted",
            delete_mode="hard",
            already_deleted=not deleted,
            resource_id=cit.id,
            message=f"Citation '{cit.id}' deleted successfully.",
        )
