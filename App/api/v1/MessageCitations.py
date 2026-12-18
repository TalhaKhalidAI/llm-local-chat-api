# App/api/v1/MessageCitations.py
"""
Message Citations Full CRUD Endpoints (`/app/v1/citations`).
- Login required (`401` if unauthenticated).
- Normal users manage only citations belonging to their own messages.
- Sole Admin OR promoted user (`admin.users.promote` + `admin.users.view/update/delete`)
  can manage other users' citations.
- `PUT /citations/{citation_id}` performs validated partial updates (omitted fields ignored).
"""

from typing import Optional
from fastapi import APIRouter, Depends, Path, Query, status
from sqlalchemy.ext.asyncio import AsyncSession

from App.api.dependencies.auth import get_current_active_user
from App.api.dependencies.sqlite_connector import get_db
from App.models.chatCrudModels import (
    CitationSourceType,
    MessageCitationCreateRequest,
    MessageCitationListResponse,
    MessageCitationResponse,
    MessageCitationUpdateRequest,
    ResourceDeleteResponse,
)
from App.services.message_citation_service import MessageCitationService

citations_router = APIRouter(prefix="/citations", tags=["Message Citations"])


@citations_router.post(
    "/",
    response_model=MessageCitationResponse,
    status_code=status.HTTP_201_CREATED,
    summary="Create a citation for a message",
)
async def create_citation(
    payload: MessageCitationCreateRequest,
    current_user: dict = Depends(get_current_active_user),
    db: AsyncSession = Depends(get_db),
):
    return await MessageCitationService(db).create_citation(
        payload, acting_user=current_user
    )


@citations_router.get(
    "/message/{message_id}",
    response_model=MessageCitationListResponse,
    status_code=status.HTTP_200_OK,
    summary="List citations for a message",
)
async def list_citations_for_message(
    message_id: str = Path(..., description="Message UUID"),
    current_user: dict = Depends(get_current_active_user),
    db: AsyncSession = Depends(get_db),
):
    return await MessageCitationService(db).list_for_message(
        message_id, acting_user=current_user
    )


@citations_router.get(
    "/conversation/{conversation_id}",
    response_model=MessageCitationListResponse,
    status_code=status.HTTP_200_OK,
    summary="List citations across a conversation",
)
async def list_citations_for_conversation(
    conversation_id: str = Path(..., description="Conversation UUID"),
    source_type: Optional[CitationSourceType] = Query(default=None),
    skip: int = Query(default=0, ge=0),
    limit: int = Query(default=100, ge=1, le=500),
    current_user: dict = Depends(get_current_active_user),
    db: AsyncSession = Depends(get_db),
):
    return await MessageCitationService(db).list_for_conversation(
        conversation_id,
        acting_user=current_user,
        source_type=source_type.value if source_type else None,
        skip=skip,
        limit=limit,
    )


@citations_router.get(
    "/{citation_id}",
    response_model=MessageCitationResponse,
    status_code=status.HTTP_200_OK,
    summary="Get citation by ID",
)
async def get_citation(
    citation_id: str = Path(..., description="Citation UUID"),
    current_user: dict = Depends(get_current_active_user),
    db: AsyncSession = Depends(get_db),
):
    return await MessageCitationService(db).get_citation(
        citation_id, acting_user=current_user
    )


@citations_router.put(
    "/{citation_id}",
    response_model=MessageCitationResponse,
    status_code=status.HTTP_200_OK,
    summary="Partially update a citation (PUT)",
)
async def update_citation(
    payload: MessageCitationUpdateRequest,
    citation_id: str = Path(..., description="Citation UUID"),
    current_user: dict = Depends(get_current_active_user),
    db: AsyncSession = Depends(get_db),
):
    return await MessageCitationService(db).update_citation_partial(
        citation_id, payload, acting_user=current_user
    )


@citations_router.delete(
    "/{citation_id}",
    response_model=ResourceDeleteResponse,
    status_code=status.HTTP_200_OK,
    summary="Delete a citation",
)
async def delete_citation(
    citation_id: str = Path(..., description="Citation UUID"),
    current_user: dict = Depends(get_current_active_user),
    db: AsyncSession = Depends(get_db),
):
    return await MessageCitationService(db).delete_citation(
        citation_id, acting_user=current_user
    )
