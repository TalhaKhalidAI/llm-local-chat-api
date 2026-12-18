# App/api/v1/Conversations.py
"""
Conversations Full CRUD Endpoints (`/app/v1/conversations`).
- Login required on every endpoint (`401` if unauthenticated).
- Normal users manage only their own conversations (zero permissions needed).
- Sole Admin OR promoted user (`admin.users.promote` + `admin.users.view/update/delete/restore`)
  can manage other users' conversations.
- `PUT /conversations/{conversation_id}` performs validated partial updates (omitted fields ignored).
"""

from typing import Optional
from fastapi import APIRouter, Depends, Path, Query, status
from sqlalchemy.ext.asyncio import AsyncSession

from App.api.dependencies.auth import get_current_active_user
from App.api.dependencies.sqlite_connector import get_db
from App.models.chatCrudModels import (
    ConversationCreateRequest,
    ConversationListResponse,
    ConversationResponse,
    ConversationUpdateRequest,
    ResourceDeleteResponse,
)
from App.services.conversation_service import ConversationService

conversations_router = APIRouter(prefix="/conversations", tags=["Conversations"])


@conversations_router.post(
    "/",
    response_model=ConversationResponse,
    status_code=status.HTTP_201_CREATED,
    summary="Create a conversation",
)
async def create_conversation(
    payload: ConversationCreateRequest,
    current_user: dict = Depends(get_current_active_user),
    db: AsyncSession = Depends(get_db),
):
    return await ConversationService(db).create_conversation(
        payload, acting_user=current_user
    )


@conversations_router.get(
    "/",
    response_model=ConversationListResponse,
    status_code=status.HTTP_200_OK,
    summary="List conversations (sidebar order: pinned first, newest updated)",
)
async def list_conversations(
    user_id: Optional[int] = Query(default=None, gt=0),
    all_users: bool = Query(default=False),
    project_id: Optional[str] = Query(default=None),
    standalone_only: bool = Query(
        default=False, description="Only chats not inside any project"
    ),
    include_archived: bool = Query(default=False),
    archived_only: bool = Query(default=False),
    search: Optional[str] = Query(default=None, max_length=255),
    skip: int = Query(default=0, ge=0),
    limit: int = Query(default=50, ge=1, le=100),
    current_user: dict = Depends(get_current_active_user),
    db: AsyncSession = Depends(get_db),
):
    return await ConversationService(db).list_conversations(
        acting_user=current_user,
        user_id=user_id,
        all_users=all_users,
        project_id=project_id,
        standalone_only=standalone_only,
        include_archived=include_archived,
        archived_only=archived_only,
        search=search,
        skip=skip,
        limit=limit,
    )


@conversations_router.get(
    "/deleted/list",
    response_model=ConversationListResponse,
    status_code=status.HTTP_200_OK,
    summary="List soft-deleted conversations (Trash)",
)
async def list_deleted_conversations(
    user_id: Optional[int] = Query(default=None, gt=0),
    all_users: bool = Query(default=False),
    skip: int = Query(default=0, ge=0),
    limit: int = Query(default=50, ge=1, le=100),
    current_user: dict = Depends(get_current_active_user),
    db: AsyncSession = Depends(get_db),
):
    return await ConversationService(db).list_deleted_conversations(
        acting_user=current_user,
        user_id=user_id,
        all_users=all_users,
        skip=skip,
        limit=limit,
    )


@conversations_router.get(
    "/{conversation_id}",
    response_model=ConversationResponse,
    status_code=status.HTTP_200_OK,
    summary="Get conversation by ID",
)
async def get_conversation(
    conversation_id: str = Path(..., description="Conversation UUID"),
    current_user: dict = Depends(get_current_active_user),
    db: AsyncSession = Depends(get_db),
):
    return await ConversationService(db).get_conversation(
        conversation_id, acting_user=current_user
    )


@conversations_router.put(
    "/{conversation_id}",
    response_model=ConversationResponse,
    status_code=status.HTTP_200_OK,
    summary="Partially update a conversation (PUT)",
)
async def update_conversation(
    payload: ConversationUpdateRequest,
    conversation_id: str = Path(..., description="Conversation UUID"),
    current_user: dict = Depends(get_current_active_user),
    db: AsyncSession = Depends(get_db),
):
    return await ConversationService(db).update_conversation_partial(
        conversation_id, payload, acting_user=current_user
    )


@conversations_router.delete(
    "/{conversation_id}",
    response_model=ResourceDeleteResponse,
    status_code=status.HTTP_200_OK,
    summary="Soft or hard delete a conversation",
)
async def delete_conversation(
    conversation_id: str = Path(..., description="Conversation UUID"),
    hard_delete: bool = Query(default=False),
    current_user: dict = Depends(get_current_active_user),
    db: AsyncSession = Depends(get_db),
):
    return await ConversationService(db).delete_conversation(
        conversation_id, acting_user=current_user, hard_delete=hard_delete
    )


@conversations_router.post(
    "/{conversation_id}/restore",
    response_model=ConversationResponse,
    status_code=status.HTTP_200_OK,
    summary="Restore a soft-deleted conversation",
)
async def restore_conversation(
    conversation_id: str = Path(..., description="Conversation UUID"),
    current_user: dict = Depends(get_current_active_user),
    db: AsyncSession = Depends(get_db),
):
    return await ConversationService(db).restore_conversation(
        conversation_id, acting_user=current_user
    )
