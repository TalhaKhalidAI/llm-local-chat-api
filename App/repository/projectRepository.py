# App/repository/projectRepository.py
"""
Data Access Layer (Repository) for `projects` (Chat Workspaces).

Supports:
- Full async CRUD with partial updates (`_UNSET` sentinel)
- Strict `user_id` scoping for normal users, plus cross-user access (`user_id=None`) for Sole Admin
- Case-insensitive per-user duplicate name lookup
- Soft delete (restorable, with idempotent already-deleted guard) + Hard delete + Trash listing
- Uses `flush()` / `refresh()` only; transactions are committed/rolled back by `get_db()`.
"""

from datetime import datetime, timezone
from typing import Any, Dict, List, Optional
import uuid

from sqlalchemy import and_, desc, func, select
from sqlalchemy.ext.asyncio import AsyncSession

from App.api.databases.Chat import Conversation, Project

_UNSET: Any = object()


def _utcnow() -> datetime:
    return datetime.now(timezone.utc)


class ProjectRepository:
    """Full CRUD + soft/hard delete & restore repository for `projects`."""

    def __init__(self, db: AsyncSession):
        self.db = db

    async def create_project(
        self,
        user_id: int,
        name: str,
        custom_instructions: Optional[str] = None,
        project_id: Optional[str] = None,
    ) -> Project:
        project = Project(
            id=project_id or str(uuid.uuid4()),
            user_id=user_id,
            name=name.strip(),
            custom_instructions=custom_instructions,
        )
        self.db.add(project)
        await self.db.flush()
        await self.db.refresh(project)
        return project

    async def get_by_id(
        self,
        project_id: str,
        user_id: Optional[int] = None,
        include_deleted: bool = False,
    ) -> Optional[Project]:
        """
        Fetch a project by UUID.
        Pass `user_id=None` only for Sole Admin cross-user lookup; pass `user_id` to enforce ownership.
        """
        conditions = [Project.id == project_id]
        if user_id is not None:
            conditions.append(Project.user_id == user_id)
        if not include_deleted:
            conditions.append(Project.is_deleted == False)
        stmt = select(Project).where(and_(*conditions))
        result = await self.db.execute(stmt)
        return result.scalars().first()

    async def get_by_name_ci(
        self,
        user_id: int,
        name: str,
        exclude_project_id: Optional[str] = None,
        include_deleted: bool = False,
    ) -> Optional[Project]:
        """Case-insensitive duplicate project name check within a single user's workspace."""
        conditions = [
            Project.user_id == user_id,
            func.lower(Project.name) == name.strip().lower(),
        ]
        if not include_deleted:
            conditions.append(Project.is_deleted == False)
        if exclude_project_id is not None:
            conditions.append(Project.id != exclude_project_id)
        stmt = select(Project).where(and_(*conditions))
        result = await self.db.execute(stmt)
        return result.scalars().first()

    async def list_projects(
        self,
        user_id: Optional[int] = None,
        search_query: Optional[str] = None,
        include_deleted: bool = False,
        skip: int = 0,
        limit: int = 50,
    ) -> List[Project]:
        """List projects ordered by most recently updated (supports optional search & admin all-users)."""
        conditions = []
        if user_id is not None:
            conditions.append(Project.user_id == user_id)
        if not include_deleted:
            conditions.append(Project.is_deleted == False)
        if search_query and search_query.strip():
            conditions.append(Project.name.ilike(f"%{search_query.strip()}%"))

        stmt = select(Project)
        if conditions:
            stmt = stmt.where(and_(*conditions))
        stmt = (
            stmt.order_by(desc(Project.updated_at), desc(Project.created_at))
            .offset(skip)
            .limit(limit)
        )
        result = await self.db.execute(stmt)
        return list(result.scalars().all())

    async def count_projects(
        self,
        user_id: Optional[int] = None,
        search_query: Optional[str] = None,
        include_deleted: bool = False,
    ) -> int:
        conditions = []
        if user_id is not None:
            conditions.append(Project.user_id == user_id)
        if not include_deleted:
            conditions.append(Project.is_deleted == False)
        if search_query and search_query.strip():
            conditions.append(Project.name.ilike(f"%{search_query.strip()}%"))

        stmt = select(func.count(Project.id))
        if conditions:
            stmt = stmt.where(and_(*conditions))
        result = await self.db.execute(stmt)
        return int(result.scalar() or 0)

    async def list_deleted_projects(
        self,
        user_id: Optional[int] = None,
        skip: int = 0,
        limit: int = 50,
    ) -> List[Project]:
        conditions = [Project.is_deleted == True]
        if user_id is not None:
            conditions.append(Project.user_id == user_id)
        stmt = (
            select(Project)
            .where(and_(*conditions))
            .order_by(desc(Project.deleted_at), desc(Project.updated_at))
            .offset(skip)
            .limit(limit)
        )
        result = await self.db.execute(stmt)
        return list(result.scalars().all())

    async def count_deleted_projects(self, user_id: Optional[int] = None) -> int:
        conditions = [Project.is_deleted == True]
        if user_id is not None:
            conditions.append(Project.user_id == user_id)
        stmt = select(func.count(Project.id)).where(and_(*conditions))
        result = await self.db.execute(stmt)
        return int(result.scalar() or 0)

    async def update_project(
        self,
        project_id: str,
        user_id: Optional[int] = None,
        name: Any = _UNSET,
        custom_instructions: Any = _UNSET,
    ) -> Optional[Project]:
        """
        Partial update on an active project.
        Only fields explicitly provided (not `_UNSET`) are modified.
        Passing `custom_instructions=None` explicitly clears custom instructions.
        """
        project = await self.get_by_id(
            project_id, user_id=user_id, include_deleted=False
        )
        if not project:
            return None

        changed = False
        if name is not _UNSET and name is not None:
            project.name = str(name).strip()
            changed = True
        if custom_instructions is not _UNSET:
            project.custom_instructions = custom_instructions
            changed = True

        if changed:
            project.updated_at = _utcnow()
            await self.db.flush()
            await self.db.refresh(project)
        return project

    async def delete_project(
        self,
        project_id: str,
        user_id: Optional[int] = None,
        soft_delete: bool = True,
    ) -> bool:
        """
        Soft or hard delete a project (linked conversations stay intact with `project_id = NULL` on hard delete).
        If `soft_delete=True` and already deleted, returns False without overwriting `deleted_at`.
        """
        project = await self.get_by_id(
            project_id, user_id=user_id, include_deleted=True
        )
        if not project:
            return False

        if soft_delete:
            if project.is_deleted:
                return False
            project.is_deleted = True
            project.deleted_at = _utcnow()
            project.updated_at = _utcnow()
            await self.db.flush()
        else:
            await self.db.delete(project)
            await self.db.flush()
        return True

    async def restore_project(
        self,
        project_id: str,
        user_id: Optional[int] = None,
    ) -> Optional[Project]:
        """Restore a soft-deleted project from Trash."""
        conditions = [Project.id == project_id, Project.is_deleted == True]
        if user_id is not None:
            conditions.append(Project.user_id == user_id)
        stmt = select(Project).where(and_(*conditions))
        project = (await self.db.execute(stmt)).scalars().first()
        if not project:
            return None
        project.is_deleted = False
        project.deleted_at = None
        project.updated_at = _utcnow()
        await self.db.flush()
        await self.db.refresh(project)
        return project

    async def purge_deleted_projects(
        self,
        user_id: Optional[int] = None,
        older_than: Optional[datetime] = None,
    ) -> int:
        """Empty Trash: permanently hard-delete soft-deleted projects."""
        conditions = [Project.is_deleted == True]
        if user_id is not None:
            conditions.append(Project.user_id == user_id)
        if older_than is not None:
            conditions.append(Project.deleted_at < older_than)
        stmt = select(Project).where(and_(*conditions))
        projects = list((await self.db.execute(stmt)).scalars().all())
        for proj in projects:
            await self.db.delete(proj)
        await self.db.flush()
        return len(projects)

    async def count_conversations_by_project_ids(
        self, project_ids: List[str]
    ) -> Dict[str, int]:
        """Return `{project_id: active_conversation_count}` in a single grouped SQL query."""
        if not project_ids:
            return {}
        stmt = (
            select(Conversation.project_id, func.count(Conversation.id))
            .where(
                and_(
                    Conversation.project_id.in_(project_ids),
                    Conversation.is_deleted == False,
                )
            )
            .group_by(Conversation.project_id)
        )
        rows = (await self.db.execute(stmt)).all()
        return {str(pid): int(cnt or 0) for pid, cnt in rows if pid is not None}
