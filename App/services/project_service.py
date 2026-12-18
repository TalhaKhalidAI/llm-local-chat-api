# App/services/project_service.py
"""
Service Layer for Project Workspaces (`projects`).

Authorization & Business Rules:
  1. Unauthenticated callers are rejected at the route layer (`401 Unauthorized`).
  2. Normal users can create, view, partially update (PUT), soft/hard delete, and restore
     ONLY their own projects — zero RBAC permission keys needed.
  3. Sole Admin (`is_real_admin`) can manage ANY user's projects without needing any permissions.
  4. Production validation: valid UUIDs, case-insensitive per-user unique active names,
     partial PUT semantics via `model_fields_set`, and idempotent already-deleted handling.
"""

from typing import Any, Dict, List, Optional
import uuid

from sqlalchemy.ext.asyncio import AsyncSession

from App.api.dependencies.permissions import is_real_admin
from App.core.LoggingInit import get_core_logger
from App.core.exceptions import (
    DuplicateProjectNameError,
    InvalidProjectIdError,
    PermissionDeniedError,
    ProjectNotFoundError,
    UserNotFoundError,
)
from App.models.projectModels import (
    ProjectCreateRequest,
    ProjectDeleteResponse,
    ProjectListResponse,
    ProjectResponse,
    ProjectUpdateRequest,
)
from App.repository.projectRepository import ProjectRepository, _UNSET
from App.repository.userRepository import UserRepository

logger = get_core_logger(__name__)


def _validate_uuid(project_id: str) -> str:
    raw = (project_id or "").strip()
    try:
        parsed = uuid.UUID(raw)
    except (ValueError, AttributeError, TypeError):
        raise InvalidProjectIdError(f"Invalid project_id '{project_id}': must be a valid UUID")
    return str(parsed)


class ProjectService:
    """Business logic for project workspaces."""

    def __init__(self, db: AsyncSession):
        self.db = db
        self.repo = ProjectRepository(db)
        self.user_repo = UserRepository(db)

    def _to_response(self, project: Any, conv_count: int = 0) -> ProjectResponse:
        return ProjectResponse(
            id=project.id,
            user_id=project.user_id,
            name=project.name,
            custom_instructions=project.custom_instructions,
            is_deleted=bool(project.is_deleted),
            deleted_at=project.deleted_at,
            created_at=project.created_at,
            updated_at=project.updated_at,
            conversation_count=conv_count,
        )

    async def _resolve_project_with_access(
        self,
        project_id: str,
        acting_user: Dict[str, Any],
        *,
        include_deleted: bool = False,
    ) -> Any:
        pid = _validate_uuid(project_id)
        project = await self.repo.get_by_id(pid, user_id=None, include_deleted=include_deleted)
        if not project:
            raise ProjectNotFoundError(f"Project '{pid}' not found")
        if not is_real_admin(acting_user) and project.user_id != acting_user["id"]:
            raise PermissionDeniedError("You can only access or manage your own projects")
        return project

    async def create_project(
        self,
        payload: ProjectCreateRequest,
        acting_user: Dict[str, Any],
    ) -> ProjectResponse:
        caller_is_admin = is_real_admin(acting_user)
        if payload.user_id is not None and payload.user_id != acting_user["id"]:
            if not caller_is_admin:
                raise PermissionDeniedError(
                    "Normal users can only create projects for their own account"
                )
            target_owner = await self.user_repo.get_by_id(payload.user_id)
            if not target_owner:
                raise UserNotFoundError(f"Target user ID {payload.user_id} not found")
            owner_id = target_owner.id
        else:
            owner_id = acting_user["id"]

        existing = await self.repo.get_by_name_ci(owner_id, payload.name)
        if existing:
            raise DuplicateProjectNameError(
                f"Project named '{payload.name}' already exists for user ID {owner_id}"
            )

        project = await self.repo.create_project(
            user_id=owner_id,
            name=payload.name,
            custom_instructions=payload.custom_instructions,
        )
        logger.info(
            f"Project created: id={project.id} owner={owner_id} by={acting_user['id']}"
        )
        return self._to_response(project, conv_count=0)

    async def get_project(
        self,
        project_id: str,
        acting_user: Dict[str, Any],
    ) -> ProjectResponse:
        project = await self._resolve_project_with_access(
            project_id, acting_user, include_deleted=False
        )
        counts = await self.repo.count_conversations_by_project_ids([project.id])
        return self._to_response(project, conv_count=counts.get(project.id, 0))

    async def list_projects(
        self,
        acting_user: Dict[str, Any],
        *,
        user_id: Optional[int] = None,
        all_users: bool = False,
        search: Optional[str] = None,
        skip: int = 0,
        limit: int = 50,
    ) -> ProjectListResponse:
        caller_is_admin = is_real_admin(acting_user)

        if all_users:
            if not caller_is_admin:
                raise PermissionDeniedError("Only the sole admin can list all users' projects")
            effective_user_id: Optional[int] = None
        elif user_id is not None and user_id != acting_user["id"]:
            if not caller_is_admin:
                raise PermissionDeniedError("Normal users can only list their own projects")
            effective_user_id = user_id
        else:
            effective_user_id = acting_user["id"]

        projects = await self.repo.list_projects(
            user_id=effective_user_id,
            search_query=search,
            include_deleted=False,
            skip=skip,
            limit=limit,
        )
        total = await self.repo.count_projects(
            user_id=effective_user_id,
            search_query=search,
            include_deleted=False,
        )
        counts = await self.repo.count_conversations_by_project_ids(
            [p.id for p in projects]
        )
        items = [self._to_response(p, conv_count=counts.get(p.id, 0)) for p in projects]
        return ProjectListResponse(projects=items, total=total, skip=skip, limit=limit)

    async def list_deleted_projects(
        self,
        acting_user: Dict[str, Any],
        *,
        user_id: Optional[int] = None,
        all_users: bool = False,
        skip: int = 0,
        limit: int = 50,
    ) -> ProjectListResponse:
        caller_is_admin = is_real_admin(acting_user)

        if all_users:
            if not caller_is_admin:
                raise PermissionDeniedError("Only the sole admin can view all users' deleted projects")
            effective_user_id: Optional[int] = None
        elif user_id is not None and user_id != acting_user["id"]:
            if not caller_is_admin:
                raise PermissionDeniedError("Normal users can only view their own deleted projects")
            effective_user_id = user_id
        else:
            effective_user_id = acting_user["id"]

        projects = await self.repo.list_deleted_projects(
            user_id=effective_user_id, skip=skip, limit=limit
        )
        total = await self.repo.count_deleted_projects(user_id=effective_user_id)
        counts = await self.repo.count_conversations_by_project_ids(
            [p.id for p in projects]
        )
        items = [self._to_response(p, conv_count=counts.get(p.id, 0)) for p in projects]
        return ProjectListResponse(projects=items, total=total, skip=skip, limit=limit)

    async def update_project_partial(
        self,
        project_id: str,
        payload: ProjectUpdateRequest,
        acting_user: Dict[str, Any],
    ) -> ProjectResponse:
        """PUT partial update — only fields explicitly sent in request JSON are modified."""
        project = await self._resolve_project_with_access(
            project_id, acting_user, include_deleted=False
        )

        new_name: Any = _UNSET
        new_instructions: Any = _UNSET

        if "name" in payload.model_fields_set and payload.name is not None:
            dup = await self.repo.get_by_name_ci(
                user_id=project.user_id,
                name=payload.name,
                exclude_project_id=project.id,
            )
            if dup:
                raise DuplicateProjectNameError(
                    f"Project named '{payload.name}' already exists for user ID {project.user_id}"
                )
            new_name = payload.name

        if "custom_instructions" in payload.model_fields_set:
            new_instructions = payload.custom_instructions

        updated = await self.repo.update_project(
            project_id=project.id,
            user_id=project.user_id,
            name=new_name,
            custom_instructions=new_instructions,
        )
        if not updated:
            raise ProjectNotFoundError(f"Project '{project.id}' not found")

        counts = await self.repo.count_conversations_by_project_ids([updated.id])
        logger.info(
            f"Project updated (PUT partial): id={updated.id} fields={sorted(payload.model_fields_set)} by={acting_user['id']}"
        )
        return self._to_response(updated, conv_count=counts.get(updated.id, 0))

    async def delete_project(
        self,
        project_id: str,
        acting_user: Dict[str, Any],
        *,
        hard_delete: bool = False,
    ) -> ProjectDeleteResponse:
        project = await self._resolve_project_with_access(
            project_id, acting_user, include_deleted=True
        )
        pid = project.id

        if not hard_delete and project.is_deleted:
            return ProjectDeleteResponse(
                status="already_deleted",
                delete_mode="soft",
                already_deleted=True,
                project_id=pid,
                message=f"Project '{pid}' is already soft-deleted.",
            )

        deleted = await self.repo.delete_project(
            project_id=pid,
            user_id=project.user_id,
            soft_delete=not hard_delete,
        )
        if not deleted:
            return ProjectDeleteResponse(
                status="already_deleted",
                delete_mode="hard" if hard_delete else "soft",
                already_deleted=True,
                project_id=pid,
                message=f"Project '{pid}' is already deleted.",
            )

        mode = "hard" if hard_delete else "soft"
        logger.info(f"Project {mode}-deleted: id={pid} by={acting_user['id']}")
        return ProjectDeleteResponse(
            status="deleted",
            delete_mode=mode,
            already_deleted=False,
            project_id=pid,
            message=(
                f"Project '{pid}' permanently deleted."
                if hard_delete
                else f"Project '{pid}' soft-deleted successfully."
            ),
        )

    async def restore_project(
        self,
        project_id: str,
        acting_user: Dict[str, Any],
    ) -> ProjectResponse:
        project = await self._resolve_project_with_access(
            project_id, acting_user, include_deleted=True
        )
        if not project.is_deleted:
            raise ProjectNotFoundError(
                f"Project '{project.id}' is not deleted and does not need restoration"
            )

        dup = await self.repo.get_by_name_ci(
            user_id=project.user_id,
            name=project.name,
            exclude_project_id=project.id,
        )
        if dup:
            raise DuplicateProjectNameError(
                f"Cannot restore project: an active project named '{project.name}' already exists"
            )

        restored = await self.repo.restore_project(
            project_id=project.id, user_id=project.user_id
        )
        if not restored:
            raise ProjectNotFoundError(f"Deleted project '{project.id}' not found")

        counts = await self.repo.count_conversations_by_project_ids([restored.id])
        logger.info(f"Project restored: id={restored.id} by={acting_user['id']}")
        return self._to_response(restored, conv_count=counts.get(restored.id, 0))
