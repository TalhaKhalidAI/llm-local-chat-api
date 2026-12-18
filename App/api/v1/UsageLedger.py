# App/api/v1/UsageLedger.py
"""
Usage Ledger Endpoints (`/app/v1/usage`).
- Login required (`401` if unauthenticated).
- Normal users access only their own usage ledger & summaries.
- Sole Admin OR promoted user (`admin.users.promote` + `admin.users.view/update/delete`)
  can view/record/delete other users' usage or view global platform summaries.
"""

from datetime import datetime
from typing import Optional
from fastapi import APIRouter, Depends, Path, Query, status
from sqlalchemy.ext.asyncio import AsyncSession

from App.api.dependencies.auth import get_current_active_user
from App.api.dependencies.sqlite_connector import get_db
from App.models.chatCrudModels import (
    ConversationUsageSummaryResponse,
    ResourceDeleteResponse,
    UsageLedgerCreateRequest,
    UsageLedgerListResponse,
    UsageLedgerResponse,
    UsageSummaryResponse,
)
from App.services.usage_ledger_service import UsageLedgerService

usage_router = APIRouter(prefix="/usage", tags=["Usage Ledger"])


@usage_router.post(
    "/",
    response_model=UsageLedgerResponse,
    status_code=status.HTTP_201_CREATED,
    summary="Record a token usage ledger entry",
)
async def record_usage(
    payload: UsageLedgerCreateRequest,
    current_user: dict = Depends(get_current_active_user),
    db: AsyncSession = Depends(get_db),
):
    return await UsageLedgerService(db).record_usage(payload, acting_user=current_user)


@usage_router.get(
    "/",
    response_model=UsageLedgerListResponse,
    status_code=status.HTTP_200_OK,
    summary="List usage ledger entries",
)
async def list_usage(
    user_id: Optional[int] = Query(default=None, gt=0),
    all_users: bool = Query(default=False),
    model: Optional[str] = Query(default=None, max_length=255),
    conversation_id: Optional[str] = Query(default=None),
    start_at: Optional[datetime] = Query(default=None),
    end_at: Optional[datetime] = Query(default=None),
    skip: int = Query(default=0, ge=0),
    limit: int = Query(default=100, ge=1, le=500),
    current_user: dict = Depends(get_current_active_user),
    db: AsyncSession = Depends(get_db),
):
    return await UsageLedgerService(db).list_usage(
        acting_user=current_user,
        user_id=user_id,
        all_users=all_users,
        model=model,
        conversation_id=conversation_id,
        start_at=start_at,
        end_at=end_at,
        skip=skip,
        limit=limit,
    )


@usage_router.get(
    "/summary",
    response_model=UsageSummaryResponse,
    status_code=status.HTTP_200_OK,
    summary="Get aggregated token usage summary (with per-model breakdown)",
)
async def get_usage_summary(
    user_id: Optional[int] = Query(default=None, gt=0),
    all_users: bool = Query(default=False),
    start_at: Optional[datetime] = Query(default=None),
    end_at: Optional[datetime] = Query(default=None),
    current_user: dict = Depends(get_current_active_user),
    db: AsyncSession = Depends(get_db),
):
    return await UsageLedgerService(db).get_usage_summary(
        acting_user=current_user,
        user_id=user_id,
        all_users=all_users,
        start_at=start_at,
        end_at=end_at,
    )


@usage_router.get(
    "/conversation/{conversation_id}/summary",
    response_model=ConversationUsageSummaryResponse,
    status_code=status.HTTP_200_OK,
    summary="Get aggregated token usage for one conversation",
)
async def get_conversation_usage_summary(
    conversation_id: str = Path(..., description="Conversation UUID"),
    current_user: dict = Depends(get_current_active_user),
    db: AsyncSession = Depends(get_db),
):
    return await UsageLedgerService(db).get_conversation_usage_summary(
        conversation_id, acting_user=current_user
    )


@usage_router.get(
    "/{entry_id}",
    response_model=UsageLedgerResponse,
    status_code=status.HTTP_200_OK,
    summary="Get usage ledger entry by ID",
)
async def get_usage_entry(
    entry_id: int = Path(..., gt=0),
    current_user: dict = Depends(get_current_active_user),
    db: AsyncSession = Depends(get_db),
):
    return await UsageLedgerService(db).get_entry(entry_id, acting_user=current_user)


@usage_router.delete(
    "/{entry_id}",
    response_model=ResourceDeleteResponse,
    status_code=status.HTTP_200_OK,
    summary="Delete a usage ledger entry",
)
async def delete_usage_entry(
    entry_id: int = Path(..., gt=0),
    current_user: dict = Depends(get_current_active_user),
    db: AsyncSession = Depends(get_db),
):
    return await UsageLedgerService(db).delete_entry(entry_id, acting_user=current_user)
