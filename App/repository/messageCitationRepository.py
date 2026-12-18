# App/repository/messageCitationRepository.py
"""
Data Access Layer (Repository) for `message_citations` (Verified [1], [2] Sources).

Supports full async CRUD with:
- Partial update via `_UNSET` sentinel
- Bulk insert & atomic replace-for-message
- Strict ownership join (`MessageCitation -> Message -> Conversation.user_id`) for normal users
- Cross-user access (`user_id=None`) for Sole Admin
"""

from typing import Any, Dict, List, Optional, Sequence
import uuid

from sqlalchemy import and_, asc, delete, func, select
from sqlalchemy.ext.asyncio import AsyncSession

from App.api.databases.Chat import Conversation, Message, MessageCitation

_UNSET: Any = object()


class MessageCitationRepository:
    """Full CRUD repository for `message_citations`."""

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

    async def create_citation(
        self,
        message_id: str,
        citation_index: int,
        source_type: str,
        title: str,
        url_or_path: str,
        snippet: Optional[str] = None,
        user_id: Optional[int] = None,
        citation_id: Optional[str] = None,
    ) -> Optional[MessageCitation]:
        if not await self._verify_active_message(message_id, user_id=user_id):
            return None

        cit = MessageCitation(
            id=citation_id or str(uuid.uuid4()),
            message_id=message_id,
            citation_index=int(citation_index),
            source_type=str(source_type).strip()[:32],
            title=str(title).strip()[:512],
            url_or_path=str(url_or_path).strip(),
            snippet=snippet,
        )
        self.db.add(cit)
        await self.db.flush()
        await self.db.refresh(cit)
        return cit

    async def create_citations_bulk(
        self,
        message_id: str,
        citations: Sequence[Dict[str, Any]],
        user_id: Optional[int] = None,
    ) -> List[MessageCitation]:
        if not citations:
            return []
        if not await self._verify_active_message(message_id, user_id=user_id):
            return []

        created: List[MessageCitation] = []
        for idx, item in enumerate(citations, start=1):
            cit = MessageCitation(
                id=item.get("id") or str(uuid.uuid4()),
                message_id=message_id,
                citation_index=int(item.get("citation_index", idx)),
                source_type=str(item.get("source_type") or "web").strip()[:32],
                title=str(item.get("title") or "Source").strip()[:512],
                url_or_path=str(item.get("url_or_path") or item.get("url") or "").strip(),
                snippet=item.get("snippet"),
            )
            self.db.add(cit)
            created.append(cit)
        await self.db.flush()
        return created

    async def get_by_id(
        self,
        citation_id: str,
        user_id: Optional[int] = None,
        include_deleted_parents: bool = False,
    ) -> Optional[MessageCitation]:
        conditions = [MessageCitation.id == citation_id]
        if user_id is not None:
            conditions.append(Conversation.user_id == user_id)
        if not include_deleted_parents:
            conditions.append(Conversation.is_deleted == False)
            conditions.append(Message.is_deleted == False)

        stmt = (
            select(MessageCitation)
            .join(Message, MessageCitation.message_id == Message.id)
            .join(Conversation, Message.conversation_id == Conversation.id)
            .where(and_(*conditions))
        )
        return (await self.db.execute(stmt)).scalars().first()

    async def list_for_message(
        self,
        message_id: str,
        user_id: Optional[int] = None,
        include_deleted_parents: bool = False,
    ) -> List[MessageCitation]:
        conditions = [MessageCitation.message_id == message_id]
        if user_id is not None:
            conditions.append(Conversation.user_id == user_id)
        if not include_deleted_parents:
            conditions.append(Conversation.is_deleted == False)
            conditions.append(Message.is_deleted == False)

        stmt = (
            select(MessageCitation)
            .join(Message, MessageCitation.message_id == Message.id)
            .join(Conversation, Message.conversation_id == Conversation.id)
            .where(and_(*conditions))
            .order_by(asc(MessageCitation.citation_index))
        )
        result = await self.db.execute(stmt)
        return list(result.scalars().all())

    async def list_for_conversation(
        self,
        conversation_id: str,
        user_id: Optional[int] = None,
        source_type: Optional[str] = None,
        skip: int = 0,
        limit: int = 100,
    ) -> List[MessageCitation]:
        conditions = [
            Message.conversation_id == conversation_id,
            Conversation.is_deleted == False,
            Message.is_deleted == False,
        ]
        if user_id is not None:
            conditions.append(Conversation.user_id == user_id)
        if source_type:
            conditions.append(MessageCitation.source_type == source_type)

        stmt = (
            select(MessageCitation)
            .join(Message, MessageCitation.message_id == Message.id)
            .join(Conversation, Message.conversation_id == Conversation.id)
            .where(and_(*conditions))
            .order_by(asc(Message.created_at), asc(MessageCitation.citation_index))
            .offset(skip)
            .limit(limit)
        )
        result = await self.db.execute(stmt)
        return list(result.scalars().all())

    async def count_for_message(
        self, message_id: str, user_id: Optional[int] = None
    ) -> int:
        conditions = [
            MessageCitation.message_id == message_id,
            Conversation.is_deleted == False,
            Message.is_deleted == False,
        ]
        if user_id is not None:
            conditions.append(Conversation.user_id == user_id)

        stmt = (
            select(func.count(MessageCitation.id))
            .join(Message, MessageCitation.message_id == Message.id)
            .join(Conversation, Message.conversation_id == Conversation.id)
            .where(and_(*conditions))
        )
        result = await self.db.execute(stmt)
        return int(result.scalar() or 0)

    async def update_citation(
        self,
        citation_id: str,
        user_id: Optional[int] = None,
        citation_index: Any = _UNSET,
        source_type: Any = _UNSET,
        title: Any = _UNSET,
        url_or_path: Any = _UNSET,
        snippet: Any = _UNSET,
    ) -> Optional[MessageCitation]:
        """Partial update on a citation record."""
        cit = await self.get_by_id(citation_id, user_id=user_id)
        if not cit:
            return None

        if citation_index is not _UNSET and citation_index is not None:
            cit.citation_index = int(citation_index)
        if source_type is not _UNSET and source_type is not None:
            cit.source_type = str(source_type).strip()[:32]
        if title is not _UNSET and title is not None:
            cit.title = str(title).strip()[:512]
        if url_or_path is not _UNSET and url_or_path is not None:
            cit.url_or_path = str(url_or_path).strip()
        if snippet is not _UNSET:
            cit.snippet = snippet

        await self.db.flush()
        await self.db.refresh(cit)
        return cit

    async def delete_by_id(
        self, citation_id: str, user_id: Optional[int] = None
    ) -> bool:
        cit = await self.get_by_id(
            citation_id, user_id=user_id, include_deleted_parents=True
        )
        if not cit:
            return False
        await self.db.delete(cit)
        await self.db.flush()
        return True

    async def delete_for_message(
        self, message_id: str, user_id: Optional[int] = None
    ) -> int:
        if not await self._verify_active_message(message_id, user_id=user_id):
            return 0
        stmt = delete(MessageCitation).where(MessageCitation.message_id == message_id)
        res = await self.db.execute(stmt)
        await self.db.flush()
        return int(res.rowcount or 0)

    async def replace_for_message(
        self,
        message_id: str,
        citations: Sequence[Dict[str, Any]],
        user_id: Optional[int] = None,
    ) -> List[MessageCitation]:
        if not await self._verify_active_message(message_id, user_id=user_id):
            return []
        await self.delete_for_message(message_id, user_id=user_id)
        return await self.create_citations_bulk(message_id, citations, user_id=user_id)
