# App/api/v1/Messages.py
"""
Messages Full CRUD & Branching Endpoints (`/app/v1/messages`).
- Login required on every endpoint (`401` if unauthenticated).
- Normal users manage only messages in their own conversations (zero permissions needed).
- Sole Admin OR promoted user (`admin.users.promote` + `admin.users.view/update/delete/restore`)
  can manage other users' messages.
- `PUT /messages/{message_id}` performs validated partial updates (omitted fields ignored).
"""

from typing import Optional
from fastapi import APIRouter, Depends, Path, Query, status
from sqlalchemy.ext.asyncio import AsyncSession

from App.api.dependencies.auth import get_current_active_user
from App.api.dependencies.sqlite_connector import get_db
from App.models.chatCrudModels import (
    MessageBranchEditRequest,
    MessageCreateRequest,
    MessageFeedbackRequest,
    MessageListResponse,
    MessageResponse,
    MessageRole,
    MessageStatus,
    MessageUpdateRequest,
    MessagesHierarchyResponse,
    ResourceDeleteResponse,
)
from App.services.message_service import MessageService

messages_router = APIRouter(prefix="/messages", tags=["Messages"])


@messages_router.post(
    "/",
    response_model=MessageResponse,
    status_code=status.HTTP_201_CREATED,
    summary="Create a message in a conversation",
)
async def create_message(
    payload: MessageCreateRequest,
    current_user: dict = Depends(get_current_active_user),
    db: AsyncSession = Depends(get_db),
):
    return await MessageService(db).create_message(payload, acting_user=current_user)


@messages_router.get(
    "/",
    response_model=MessagesHierarchyResponse,
    status_code=status.HTTP_200_OK,
    summary="List all messages grouped by user_id -> project_id -> conversation_id -> message_id",
)
async def list_all_messages_hierarchy(
    user_id: Optional[int] = Query(
        default=None,
        gt=0,
        description="Optional user ID filter (Admin/promoted viewers can omit to see ALL users; normal users only see their own)",
    ),
    project_id: Optional[str] = Query(
        default=None, description="Optional Project UUID filter"
    ),
    conversation_id: Optional[str] = Query(
        default=None, description="Optional Conversation UUID filter"
    ),
    role: Optional[MessageRole] = Query(default=None),
    msg_status: Optional[MessageStatus] = Query(default=None, alias="status"),
    include_deleted: bool = Query(
        default=False, description="Include soft-deleted projects/conversations/messages"
    ),
    current_user: dict = Depends(get_current_active_user),
    db: AsyncSession = Depends(get_db),
):
    return await MessageService(db).get_messages_hierarchy(
        acting_user=current_user,
        user_id=user_id,
        project_id=project_id,
        conversation_id=conversation_id,
        role=role.value if role else None,
        status=msg_status.value if msg_status else None,
        include_deleted=include_deleted,
    )


@messages_router.get(
    "/conversation/{conversation_id}",
    response_model=MessageListResponse,
    status_code=status.HTTP_200_OK,
    summary="List active messages in a conversation",
)
async def list_conversation_messages(
    conversation_id: str = Path(..., description="Conversation UUID"),
    role: Optional[MessageRole] = Query(default=None),
    msg_status: Optional[MessageStatus] = Query(default=None, alias="status"),
    skip: int = Query(default=0, ge=0),
    limit: int = Query(default=100, ge=1, le=500),
    current_user: dict = Depends(get_current_active_user),
    db: AsyncSession = Depends(get_db),
):
    return await MessageService(db).list_messages(
        conversation_id=conversation_id,
        acting_user=current_user,
        role=role.value if role else None,
        status=msg_status.value if msg_status else None,
        skip=skip,
        limit=limit,
    )


@messages_router.get(
    "/conversation/{conversation_id}/branch",
    response_model=MessageListResponse,
    status_code=status.HTTP_200_OK,
    summary="Get linear active root -> leaf branch for a conversation",
)
async def get_active_branch(
    conversation_id: str = Path(..., description="Conversation UUID"),
    leaf_message_id: Optional[str] = Query(default=None),
    current_user: dict = Depends(get_current_active_user),
    db: AsyncSession = Depends(get_db),
):
    return await MessageService(db).get_active_branch(
        conversation_id=conversation_id,
        acting_user=current_user,
        leaf_message_id=leaf_message_id,
    )


@messages_router.get(
    "/{message_id}",
    response_model=MessageResponse,
    status_code=status.HTTP_200_OK,
    summary="Get message by ID (includes tool calls & citations)",
)
async def get_message(
    message_id: str = Path(..., description="Message UUID"),
    current_user: dict = Depends(get_current_active_user),
    db: AsyncSession = Depends(get_db),
):
    return await MessageService(db).get_message(message_id, acting_user=current_user)


@messages_router.get(
    "/{message_id}/siblings",
    response_model=MessageListResponse,
    status_code=status.HTTP_200_OK,
    summary="Get sibling branch versions (`< 1 / 3 >`)",
)
async def get_message_siblings(
    message_id: str = Path(..., description="Message UUID"),
    current_user: dict = Depends(get_current_active_user),
    db: AsyncSession = Depends(get_db),
):
    return await MessageService(db).get_siblings(message_id, acting_user=current_user)


@messages_router.put(
    "/{message_id}",
    response_model=MessageResponse,
    status_code=status.HTTP_200_OK,
    summary="Partially update a message (PUT)",
)
async def update_message(
    payload: MessageUpdateRequest,
    message_id: str = Path(..., description="Message UUID"),
    current_user: dict = Depends(get_current_active_user),
    db: AsyncSession = Depends(get_db),
):
    return await MessageService(db).update_message_partial(
        message_id, payload, acting_user=current_user
    )


@messages_router.put(
    "/{message_id}/feedback",
    response_model=MessageResponse,
    status_code=status.HTTP_200_OK,
    summary="Set thumbs up (1), thumbs down (-1), or clear (null) feedback",
)
async def set_message_feedback(
    payload: MessageFeedbackRequest,
    message_id: str = Path(..., description="Message UUID"),
    current_user: dict = Depends(get_current_active_user),
    db: AsyncSession = Depends(get_db),
):
    return await MessageService(db).set_feedback(
        message_id, payload, acting_user=current_user
    )


@messages_router.post(
    "/{message_id}/edit-branch",
    response_model=MessageResponse,
    status_code=status.HTTP_201_CREATED,
    summary="Create non-destructive sibling edit branch",
)
async def create_edited_branch(
    payload: MessageBranchEditRequest,
    message_id: str = Path(..., description="Original Message UUID"),
    current_user: dict = Depends(get_current_active_user),
    db: AsyncSession = Depends(get_db),
):
    return await MessageService(db).create_edited_branch(
        message_id, payload, acting_user=current_user
    )


@messages_router.delete(
    "/{message_id}",
    response_model=ResourceDeleteResponse,
    status_code=status.HTTP_200_OK,
    summary="Soft or hard delete a message",
)
async def delete_message(
    message_id: str = Path(..., description="Message UUID"),
    hard_delete: bool = Query(default=False),
    current_user: dict = Depends(get_current_active_user),
    db: AsyncSession = Depends(get_db),
):
    return await MessageService(db).delete_message(
        message_id, acting_user=current_user, hard_delete=hard_delete
    )


@messages_router.post(
    "/{message_id}/restore",
    response_model=MessageResponse,
    status_code=status.HTTP_200_OK,
    summary="Restore a soft-deleted message",
)
async def restore_message(
    message_id: str = Path(..., description="Message UUID"),
    current_user: dict = Depends(get_current_active_user),
    db: AsyncSession = Depends(get_db),
):
    return await MessageService(db).restore_message(
        message_id, acting_user=current_user
    )
