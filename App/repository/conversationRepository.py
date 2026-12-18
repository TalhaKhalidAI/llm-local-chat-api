# App/repository/conversationRepository.py
"""
Data Access Layer (Repository) for `conversations` (Chat Sessions).

Supports:
- Full async CRUD with partial updates (`_UNSET` sentinel)
- Strict `user_id` ownership scoping for normal users + cross-user access (`user_id=None`) for Sole Admin
- Sidebar ordering (pinned first -> newest `updated_at`), search, project & archive filtering
- Soft delete (idempotent already-deleted guard) + Hard delete (cascades messages/tools/citations) + Restore + Trash purge
"""

from datetime import datetime, timezone
from typing import Any, Dict, List, Optional
import uuid

from sqlalchemy import and_, desc, func, select
from sqlalchemy.ext.asyncio import AsyncSession
from sqlalchemy.orm import selectinload

from App.api.databases.Chat import Conversation, Message, Project

_UNSET: Any = object()


def _utcnow() -> datetime:
    return datetime.now(timezone.utc)


class ConversationRepository:
    """Full CRUD, soft/hard delete & sidebar queries for `conversations`."""

    def __init__(self, db: AsyncSession):
        self.db = db

    async def create_conversation(
        self,
        user_id: int,
        default_model: str,
        title: str = "New Chat",
        project_id: Optional[str] = None,
        summary: Optional[str] = None,
        is_pinned: bool = False,
        is_archived: bool = False,
        conversation_id: Optional[str] = None,
    ) -> Optional[Conversation]:
        """Create a new conversation. Returns None if `project_id` is missing/deleted/not owned by `user_id`."""
        if project_id is not None:
            proj_check = await self.db.execute(
                select(Project.id).where(
                    and_(
                        Project.id == project_id,
                        Project.user_id == user_id,
                        Project.is_deleted == False,
                    )
                )
            )
            if proj_check.scalar_one_or_none() is None:
                return None

        conv = Conversation(
            id=conversation_id or str(uuid.uuid4()),
            user_id=user_id,
            project_id=project_id,
            title=(title or "New Chat").strip()[:255] or "New Chat",
            default_model=default_model.strip()[:255],
            summary=summary,
            is_pinned=bool(is_pinned),
            is_archived=bool(is_archived),
        )
        self.db.add(conv)
        await self.db.flush()
        await self.db.refresh(conv)
        return conv

    async def get_by_id(
        self,
        conversation_id: str,
        user_id: Optional[int] = None,
        include_project: bool = False,
        include_deleted: bool = False,
    ) -> Optional[Conversation]:
        """Fetch conversation by UUID (`user_id=None` allowed for Sole Admin cross-user access)."""
        conditions = [Conversation.id == conversation_id]
        if user_id is not None:
            conditions.append(Conversation.user_id == user_id)
        if not include_deleted:
            conditions.append(Conversation.is_deleted == False)

        stmt = select(Conversation).where(and_(*conditions))
        if include_project:
            stmt = stmt.options(selectinload(Conversation.project))
        result = await self.db.execute(stmt)
        return result.scalars().first()

    async def verify_ownership(
        self,
        conversation_id: str,
        user_id: int,
        include_deleted: bool = False,
    ) -> bool:
        """Fast indexed `(user_id, id)` ownership check before querying ChromaDB or messages."""
        conditions = [
            Conversation.id == conversation_id,
            Conversation.user_id == user_id,
        ]
        if not include_deleted:
            conditions.append(Conversation.is_deleted == False)
        stmt = select(Conversation.id).where(and_(*conditions))
        result = await self.db.execute(stmt)
        return result.scalar_one_or_none() is not None

    def _build_list_conditions(
        self,
        user_id: Optional[int] = None,
        project_id: Any = _UNSET,
        include_archived: bool = False,
        archived_only: bool = False,
        include_deleted: bool = False,
        search_query: Optional[str] = None,
    ) -> List[Any]:
        conditions: List[Any] = []
        if user_id is not None:
            conditions.append(Conversation.user_id == user_id)
        if not include_deleted:
            conditions.append(Conversation.is_deleted == False)
        if project_id is not _UNSET:
            if project_id is None:
                conditions.append(Conversation.project_id.is_(None))
            else:
                conditions.append(Conversation.project_id == project_id)
        if archived_only:
            conditions.append(Conversation.is_archived == True)
        elif not include_archived:
            conditions.append(Conversation.is_archived == False)
        if search_query and search_query.strip():
            conditions.append(Conversation.title.ilike(f"%{search_query.strip()}%"))
        return conditions

    async def list_conversations(
        self,
        user_id: Optional[int] = None,
        project_id: Any = _UNSET,
        include_archived: bool = False,
        archived_only: bool = False,
        include_deleted: bool = False,
        search_query: Optional[str] = None,
        skip: int = 0,
        limit: int = 50,
    ) -> List[Conversation]:
        """Sidebar list ordered by pinned first, then most recently updated."""
        conditions = self._build_list_conditions(
            user_id=user_id,
            project_id=project_id,
            include_archived=include_archived,
            archived_only=archived_only,
            include_deleted=include_deleted,
            search_query=search_query,
        )
        stmt = select(Conversation)
        if conditions:
            stmt = stmt.where(and_(*conditions))
        stmt = (
            stmt.order_by(
                desc(Conversation.is_pinned),
                desc(Conversation.updated_at),
                desc(Conversation.created_at),
            )
            .offset(skip)
            .limit(limit)
        )
        result = await self.db.execute(stmt)
        return list(result.scalars().all())

    async def count_conversations(
        self,
        user_id: Optional[int] = None,
        project_id: Any = _UNSET,
        include_archived: bool = False,
        archived_only: bool = False,
        include_deleted: bool = False,
        search_query: Optional[str] = None,
    ) -> int:
        conditions = self._build_list_conditions(
            user_id=user_id,
            project_id=project_id,
            include_archived=include_archived,
            archived_only=archived_only,
            include_deleted=include_deleted,
            search_query=search_query,
        )
        stmt = select(func.count(Conversation.id))
        if conditions:
            stmt = stmt.where(and_(*conditions))
        result = await self.db.execute(stmt)
        return int(result.scalar() or 0)

    async def list_deleted_conversations(
        self,
        user_id: Optional[int] = None,
        skip: int = 0,
        limit: int = 50,
    ) -> List[Conversation]:
        """List soft-deleted conversations in Trash (`user_id=None` for Sole Admin)."""
        conditions = [Conversation.is_deleted == True]
        if user_id is not None:
            conditions.append(Conversation.user_id == user_id)
        stmt = (
            select(Conversation)
            .where(and_(*conditions))
            .order_by(desc(Conversation.deleted_at), desc(Conversation.updated_at))
            .offset(skip)
            .limit(limit)
        )
        result = await self.db.execute(stmt)
        return list(result.scalars().all())

    async def count_deleted_conversations(self, user_id: Optional[int] = None) -> int:
        conditions = [Conversation.is_deleted == True]
        if user_id is not None:
            conditions.append(Conversation.user_id == user_id)
        stmt = select(func.count(Conversation.id)).where(and_(*conditions))
        result = await self.db.execute(stmt)
        return int(result.scalar() or 0)

    async def update_conversation(
        self,
        conversation_id: str,
        user_id: Optional[int] = None,
        title: Any = _UNSET,
        default_model: Any = _UNSET,
        project_id: Any = _UNSET,
        summary: Any = _UNSET,
        is_pinned: Any = _UNSET,
        is_archived: Any = _UNSET,
    ) -> Optional[Conversation]:
        """Partial update on an active conversation (omitted `_UNSET` fields stay unchanged)."""
        conv = await self.get_by_id(
            conversation_id, user_id=user_id, include_deleted=False
        )
        if not conv:
            return None

        changed = False
        if project_id is not _UNSET:
            if project_id is not None:
                proj_check = await self.db.execute(
                    select(Project.id).where(
                        and_(
                            Project.id == project_id,
                            Project.user_id == conv.user_id,
                            Project.is_deleted == False,
                        )
                    )
                )
                if proj_check.scalar_one_or_none() is None:
                    return None
            conv.project_id = project_id
            changed = True

        if title is not _UNSET and title is not None:
            conv.title = str(title).strip()[:255] or "New Chat"
            changed = True
        if default_model is not _UNSET and default_model is not None:
            conv.default_model = str(default_model).strip()[:255]
            changed = True
        if summary is not _UNSET:
            conv.summary = summary
            changed = True
        if is_pinned is not _UNSET and is_pinned is not None:
            conv.is_pinned = bool(is_pinned)
            changed = True
        if is_archived is not _UNSET and is_archived is not None:
            conv.is_archived = bool(is_archived)
            changed = True

        if changed:
            conv.updated_at = _utcnow()
            await self.db.flush()
            await self.db.refresh(conv)
        return conv

    async def rename_conversation(
        self, conversation_id: str, title: str, user_id: Optional[int] = None
    ) -> Optional[Conversation]:
        return await self.update_conversation(
            conversation_id, user_id=user_id, title=title
        )

    async def set_pinned(
        self, conversation_id: str, is_pinned: bool, user_id: Optional[int] = None
    ) -> Optional[Conversation]:
        return await self.update_conversation(
            conversation_id, user_id=user_id, is_pinned=is_pinned
        )

    async def set_archived(
        self, conversation_id: str, is_archived: bool, user_id: Optional[int] = None
    ) -> Optional[Conversation]:
        return await self.update_conversation(
            conversation_id, user_id=user_id, is_archived=is_archived
        )

    async def move_to_project(
        self,
        conversation_id: str,
        project_id: Optional[str],
        user_id: Optional[int] = None,
    ) -> Optional[Conversation]:
        return await self.update_conversation(
            conversation_id, user_id=user_id, project_id=project_id
        )

    async def update_summary(
        self,
        conversation_id: str,
        summary: Optional[str],
        user_id: Optional[int] = None,
    ) -> Optional[Conversation]:
        return await self.update_conversation(
            conversation_id, user_id=user_id, summary=summary
        )

    async def touch_conversation(
        self, conversation_id: str, user_id: Optional[int] = None
    ) -> bool:
        conv = await self.get_by_id(
            conversation_id, user_id=user_id, include_deleted=False
        )
        if not conv:
            return False
        conv.updated_at = _utcnow()
        await self.db.flush()
        return True

    async def delete_conversation(
        self,
        conversation_id: str,
        user_id: Optional[int] = None,
        soft_delete: bool = True,
    ) -> bool:
        """
        Soft or hard delete a conversation:
        - `soft_delete=True`: idempotent (returns False if already soft-deleted).
        - `soft_delete=False`: permanent delete (cascades messages, tool_calls, citations; keeps usage_ledger).
        """
        conv = await self.get_by_id(
            conversation_id, user_id=user_id, include_deleted=True
        )
        if not conv:
            return False

        if soft_delete:
            if conv.is_deleted:
                return False
            conv.is_deleted = True
            conv.deleted_at = _utcnow()
            conv.updated_at = _utcnow()
            await self.db.flush()
        else:
            await self.db.delete(conv)
            await self.db.flush()
        return True

    async def restore_conversation(
        self, conversation_id: str, user_id: Optional[int] = None
    ) -> Optional[Conversation]:
        """Restore a soft-deleted conversation from Trash."""
        conditions = [
            Conversation.id == conversation_id,
            Conversation.is_deleted == True,
        ]
        if user_id is not None:
            conditions.append(Conversation.user_id == user_id)
        stmt = select(Conversation).where(and_(*conditions))
        conv = (await self.db.execute(stmt)).scalars().first()
        if not conv:
            return None
        conv.is_deleted = False
        conv.deleted_at = None
        conv.updated_at = _utcnow()
        await self.db.flush()
        await self.db.refresh(conv)
        return conv

    async def delete_all_conversations(
        self,
        user_id: int,
        archived_only: bool = False,
        soft_delete: bool = True,
    ) -> int:
        """Bulk soft or hard delete conversations for a user."""
        conditions = [Conversation.user_id == user_id]
        if archived_only:
            conditions.append(Conversation.is_archived == True)
        if soft_delete:
            conditions.append(Conversation.is_deleted == False)

        stmt = select(Conversation).where(and_(*conditions))
        convs = list((await self.db.execute(stmt)).scalars().all())
        if not convs:
            return 0

        now = _utcnow()
        for conv in convs:
            if soft_delete:
                conv.is_deleted = True
                conv.deleted_at = now
                conv.updated_at = now
            else:
                await self.db.delete(conv)
        await self.db.flush()
        return len(convs)

    async def purge_deleted_conversations(
        self,
        user_id: Optional[int] = None,
        older_than: Optional[datetime] = None,
    ) -> int:
        """Empty Trash: permanently hard-delete soft-deleted conversations."""
        conditions = [Conversation.is_deleted == True]
        if user_id is not None:
            conditions.append(Conversation.user_id == user_id)
        if older_than is not None:
            conditions.append(Conversation.deleted_at < older_than)
        stmt = select(Conversation).where(and_(*conditions))
        convs = list((await self.db.execute(stmt)).scalars().all())
        for conv in convs:
            await self.db.delete(conv)
        await self.db.flush()
        return len(convs)

    async def count_messages_by_conversation_ids(
        self, conversation_ids: List[str]
    ) -> Dict[str, int]:
        """Return `{conversation_id: active_message_count}` in a single grouped SQL query."""
        if not conversation_ids:
            return {}
        stmt = (
            select(Message.conversation_id, func.count(Message.id))
            .where(
                and_(
                    Message.conversation_id.in_(conversation_ids),
                    Message.is_deleted == False,
                )
            )
            .group_by(Message.conversation_id)
        )
        rows = (await self.db.execute(stmt)).all()
        return {str(cid): int(cnt or 0) for cid, cnt in rows}
