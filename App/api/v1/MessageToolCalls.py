# App/api/v1/MessageToolCalls.py
"""
Message Tool Calls Full CRUD Endpoints (`/app/v1/tool-calls`).
- Login required (`401` if unauthenticated).
- Normal users manage only tool calls belonging to their own messages.
- Sole Admin OR promoted user (`admin.users.promote` + `admin.users.view/update/delete`)
  can manage other users' tool calls.
- `PUT /tool-calls/{tool_call_id}` performs validated partial updates (omitted fields ignored).
"""

from typing import Optional
from fastapi import APIRouter, Depends, Path, Query, status
from sqlalchemy.ext.asyncio import AsyncSession

from App.api.dependencies.auth import get_current_active_user
from App.api.dependencies.sqlite_connector import get_db
from App.models.chatCrudModels import (
    MessageToolCallCreateRequest,
    MessageToolCallListResponse,
    MessageToolCallResponse,
    MessageToolCallUpdateRequest,
    ResourceDeleteResponse,
    ToolCallStatus,
)
from App.services.message_tool_call_service import MessageToolCallService

tool_calls_router = APIRouter(prefix="/tool-calls", tags=["Message Tool Calls"])


@tool_calls_router.post(
    "/",
    response_model=MessageToolCallResponse,
    status_code=status.HTTP_201_CREATED,
    summary="Create a tool call trace record for a message",
)
async def create_tool_call(
    payload: MessageToolCallCreateRequest,
    current_user: dict = Depends(get_current_active_user),
    db: AsyncSession = Depends(get_db),
):
    return await MessageToolCallService(db).create_tool_call(
        payload, acting_user=current_user
    )


@tool_calls_router.get(
    "/message/{message_id}",
    response_model=MessageToolCallListResponse,
    status_code=status.HTTP_200_OK,
    summary="List tool calls for a message",
)
async def list_tool_calls_for_message(
    message_id: str = Path(..., description="Message UUID"),
    current_user: dict = Depends(get_current_active_user),
    db: AsyncSession = Depends(get_db),
):
    return await MessageToolCallService(db).list_for_message(
        message_id, acting_user=current_user
    )


@tool_calls_router.get(
    "/conversation/{conversation_id}",
    response_model=MessageToolCallListResponse,
    status_code=status.HTTP_200_OK,
    summary="List tool calls across a conversation",
)
async def list_tool_calls_for_conversation(
    conversation_id: str = Path(..., description="Conversation UUID"),
    tool_name: Optional[str] = Query(default=None, max_length=128),
    tc_status: Optional[ToolCallStatus] = Query(default=None, alias="status"),
    skip: int = Query(default=0, ge=0),
    limit: int = Query(default=100, ge=1, le=500),
    current_user: dict = Depends(get_current_active_user),
    db: AsyncSession = Depends(get_db),
):
    return await MessageToolCallService(db).list_for_conversation(
        conversation_id,
        acting_user=current_user,
        tool_name=tool_name,
        status=tc_status.value if tc_status else None,
        skip=skip,
        limit=limit,
    )


@tool_calls_router.get(
    "/{tool_call_id}",
    response_model=MessageToolCallResponse,
    status_code=status.HTTP_200_OK,
    summary="Get tool call by ID",
)
async def get_tool_call(
    tool_call_id: str = Path(..., description="Tool Call UUID"),
    current_user: dict = Depends(get_current_active_user),
    db: AsyncSession = Depends(get_db),
):
    return await MessageToolCallService(db).get_tool_call(
        tool_call_id, acting_user=current_user
    )


@tool_calls_router.put(
    "/{tool_call_id}",
    response_model=MessageToolCallResponse,
    status_code=status.HTTP_200_OK,
    summary="Partially update a tool call (PUT)",
)
async def update_tool_call(
    payload: MessageToolCallUpdateRequest,
    tool_call_id: str = Path(..., description="Tool Call UUID"),
    current_user: dict = Depends(get_current_active_user),
    db: AsyncSession = Depends(get_db),
):
    return await MessageToolCallService(db).update_tool_call_partial(
        tool_call_id, payload, acting_user=current_user
    )


@tool_calls_router.delete(
    "/{tool_call_id}",
    response_model=ResourceDeleteResponse,
    status_code=status.HTTP_200_OK,
    summary="Delete a tool call",
)
async def delete_tool_call(
    tool_call_id: str = Path(..., description="Tool Call UUID"),
    current_user: dict = Depends(get_current_active_user),
    db: AsyncSession = Depends(get_db),
):
    return await MessageToolCallService(db).delete_tool_call(
        tool_call_id, acting_user=current_user
    )
