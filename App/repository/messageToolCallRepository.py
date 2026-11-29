# App/repository/messageToolCallRepository.py
"""
Data Access Layer (Repository) for `message_tool_calls` (Agent ReAct Tool Trace).

Supports full async CRUD with:
- Partial update via `_UNSET` sentinel
- Strict ownership join (`MessageToolCall -> Message -> Conversation.user_id`) for normal users
- Cross-user access (`user_id=None`) for Sole Admin
"""

from typing import Any, Dict, List, Optional, Sequence
import uuid

from sqlalchemy import and_, asc, delete, func, select
from sqlalchemy.ext.asyncio import AsyncSession

from App.api.databases.Chat import Conversation, Message, MessageToolCall

_UNSET: Any = object()


class MessageToolCallRepository:
    """Full CRUD repository for `message_tool_calls`."""

    def __init__(self, db: AsyncSession):
        self.db = db

    async def _verify_active_message(
        self, message_id: str, user_id: Optional[int] = None
    ) -> Optional[Message]:
        conditions = [
            Message.id == message_id,
            Message.is_deleted == False,
            Conversation.is_deleted == False,
        ]
        if user_id is not None:
            conditions.append(Conversation.user_id == user_id)
        stmt = (
            select(Message)
            .join(Conversation, Message.conversation_id == Conversation.id)
            .where(and_(*conditions))
        )
        return (await self.db.execute(stmt)).scalars().first()

    async def create_tool_call(
        self,
        message_id: str,
        step_index: int,
        tool_name: str,
        arguments: Dict[str, Any],
        observation: Optional[str] = None,
        status: str = "success",
        duration_ms: Optional[float] = None,
        user_id: Optional[int] = None,
        tool_call_id: Optional[str] = None,
    ) -> Optional[MessageToolCall]:
        if not await self._verify_active_message(message_id, user_id=user_id):
            return None

        tc = MessageToolCall(
            id=tool_call_id or str(uuid.uuid4()),
            message_id=message_id,
            step_index=int(step_index),
            tool_name=str(tool_name).strip()[:128],
            arguments=dict(arguments or {}),
            observation=observation,
            status=str(status or "success")[:32],
            duration_ms=duration_ms,
        )
        self.db.add(tc)
        await self.db.flush()
        await self.db.refresh(tc)
        return tc

    async def create_tool_calls_bulk(
        self,
        message_id: str,
        tool_calls: Sequence[Dict[str, Any]],
        user_id: Optional[int] = None,
    ) -> List[MessageToolCall]:
        if not tool_calls:
            return []
        if not await self._verify_active_message(message_id, user_id=user_id):
            return []

        created: List[MessageToolCall] = []
        for idx, item in enumerate(tool_calls, start=1):
            tc = MessageToolCall(
                id=item.get("id") or str(uuid.uuid4()),
                message_id=message_id,
                step_index=int(item.get("step_index", idx)),
                tool_name=str(item["tool_name"]).strip()[:128],
                arguments=dict(item.get("arguments") or {}),
                observation=item.get("observation"),
                status=str(item.get("status") or "success")[:32],
                duration_ms=item.get("duration_ms"),
            )
            self.db.add(tc)
            created.append(tc)
        await self.db.flush()
        return created

    async def get_by_id(
        self,
        tool_call_id: str,
        user_id: Optional[int] = None,
        include_deleted_parents: bool = False,
    ) -> Optional[MessageToolCall]:
        conditions = [MessageToolCall.id == tool_call_id]
        if user_id is not None:
            conditions.append(Conversation.user_id == user_id)
        if not include_deleted_parents:
            conditions.append(Conversation.is_deleted == False)
            conditions.append(Message.is_deleted == False)

        stmt = (
            select(MessageToolCall)
            .join(Message, MessageToolCall.message_id == Message.id)
            .join(Conversation, Message.conversation_id == Conversation.id)
            .where(and_(*conditions))
        )
        return (await self.db.execute(stmt)).scalars().first()

    async def list_for_message(
        self,
        message_id: str,
        user_id: Optional[int] = None,
        include_deleted_parents: bool = False,
    ) -> List[MessageToolCall]:
        conditions = [MessageToolCall.message_id == message_id]
        if user_id is not None:
            conditions.append(Conversation.user_id == user_id)
        if not include_deleted_parents:
            conditions.append(Conversation.is_deleted == False)
            conditions.append(Message.is_deleted == False)

        stmt = (
            select(MessageToolCall)
            .join(Message, MessageToolCall.message_id == Message.id)
            .join(Conversation, Message.conversation_id == Conversation.id)
            .where(and_(*conditions))
            .order_by(asc(MessageToolCall.step_index), asc(MessageToolCall.created_at))
        )
        result = await self.db.execute(stmt)
        return list(result.scalars().all())

    async def list_for_conversation(
        self,
        conversation_id: str,
        user_id: Optional[int] = None,
        tool_name: Optional[str] = None,
        status: Optional[str] = None,
        skip: int = 0,
        limit: int = 100,
    ) -> List[MessageToolCall]:
        conditions = [
            Message.conversation_id == conversation_id,
            Conversation.is_deleted == False,
            Message.is_deleted == False,
        ]
        if user_id is not None:
            conditions.append(Conversation.user_id == user_id)
        if tool_name:
            conditions.append(MessageToolCall.tool_name == tool_name)
        if status:
            conditions.append(MessageToolCall.status == status)

        stmt = (
            select(MessageToolCall)
            .join(Message, MessageToolCall.message_id == Message.id)
            .join(Conversation, Message.conversation_id == Conversation.id)
            .where(and_(*conditions))
            .order_by(asc(MessageToolCall.created_at), asc(MessageToolCall.step_index))
            .offset(skip)
            .limit(limit)
        )
        result = await self.db.execute(stmt)
        return list(result.scalars().all())

    async def count_for_message(
        self, message_id: str, user_id: Optional[int] = None
    ) -> int:
        conditions = [
            MessageToolCall.message_id == message_id,
            Conversation.is_deleted == False,
            Message.is_deleted == False,
        ]
        if user_id is not None:
            conditions.append(Conversation.user_id == user_id)

        stmt = (
            select(func.count(MessageToolCall.id))
            .join(Message, MessageToolCall.message_id == Message.id)
            .join(Conversation, Message.conversation_id == Conversation.id)
            .where(and_(*conditions))
        )
        result = await self.db.execute(stmt)
        return int(result.scalar() or 0)

    async def update_tool_call(
        self,
        tool_call_id: str,
        user_id: Optional[int] = None,
        step_index: Any = _UNSET,
        tool_name: Any = _UNSET,
        arguments: Any = _UNSET,
        observation: Any = _UNSET,
        status: Any = _UNSET,
        duration_ms: Any = _UNSET,
    ) -> Optional[MessageToolCall]:
        """Partial update on a tool call record."""
        tc = await self.get_by_id(tool_call_id, user_id=user_id)
        if not tc:
            return None

        if step_index is not _UNSET and step_index is not None:
            tc.step_index = int(step_index)
        if tool_name is not _UNSET and tool_name is not None:
            tc.tool_name = str(tool_name).strip()[:128]
        if arguments is not _UNSET and arguments is not None:
            tc.arguments = dict(arguments)
        if observation is not _UNSET:
            tc.observation = observation
        if status is not _UNSET and status is not None:
            tc.status = str(status)[:32]
        if duration_ms is not _UNSET:
            tc.duration_ms = duration_ms

        await self.db.flush()
        await self.db.refresh(tc)
        return tc

    async def delete_by_id(
        self, tool_call_id: str, user_id: Optional[int] = None
    ) -> bool:
        tc = await self.get_by_id(
            tool_call_id, user_id=user_id, include_deleted_parents=True
        )
        if not tc:
            return False
        await self.db.delete(tc)
        await self.db.flush()
        return True

    async def delete_for_message(
        self, message_id: str, user_id: Optional[int] = None
    ) -> int:
        if not await self._verify_active_message(message_id, user_id=user_id):
            return 0
        stmt = delete(MessageToolCall).where(MessageToolCall.message_id == message_id)
        res = await self.db.execute(stmt)
        await self.db.flush()
        return int(res.rowcount or 0)
