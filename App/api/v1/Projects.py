# App/api/v1/Projects.py
"""
Project Workspaces Full CRUD Endpoints (`/app/v1/projects`).

Rules:
  1. Login required on every endpoint (`401` if unauthenticated).
  2. Normal users can create & manage ONLY their own projects (no RBAC permissions required).
  3. Sole Admin can create & manage ANY user's projects without any permissions.
  4. `PUT /projects/{project_id}` performs validated partial updates.
"""

from typing import Optional
from fastapi import APIRouter, Depends, Path, Query, status
from sqlalchemy.ext.asyncio import AsyncSession

from App.api.dependencies.auth import get_current_active_user
from App.api.dependencies.sqlite_connector import get_db
from App.models.projectModels import (
    ProjectCreateRequest,
    ProjectDeleteResponse,
    ProjectListResponse,
    ProjectResponse,
    ProjectUpdateRequest,
)
from App.services.project_service import ProjectService

projects_router = APIRouter(prefix="/projects", tags=["Projects"])


@projects_router.post(
    "/",
    response_model=ProjectResponse,
    status_code=status.HTTP_201_CREATED,
    summary="Create a project workspace",
)
async def create_project(
    payload: ProjectCreateRequest,
    current_user: dict = Depends(get_current_active_user),
    db: AsyncSession = Depends(get_db),
):
    """Create a project for the logged-in user (or for any `user_id` if caller is Sole Admin)."""
    service = ProjectService(db)
    return await service.create_project(payload, acting_user=current_user)


@projects_router.get(
    "/",
    response_model=ProjectListResponse,
    status_code=status.HTTP_200_OK,
    summary="List active projects",
)
async def list_projects(
    user_id: Optional[int] = Query(
        default=None,
        gt=0,
        description="Filter by user ID (Sole Admin can query any user; normal users only own ID)",
    ),
    all_users: bool = Query(
        default=False,
        description="List projects across all users (Sole Admin only)",
    ),
    search: Optional[str] = Query(
        default=None,
        max_length=120,
        description="Case-insensitive substring search by project name",
    ),
    skip: int = Query(default=0, ge=0),
    limit: int = Query(default=50, ge=1, le=100),
    current_user: dict = Depends(get_current_active_user),
    db: AsyncSession = Depends(get_db),
):
    """List active projects with optional search & pagination."""
    service = ProjectService(db)
    return await service.list_projects(
        acting_user=current_user,
        user_id=user_id,
        all_users=all_users,
        search=search,
        skip=skip,
        limit=limit,
    )


@projects_router.get(
    "/deleted/list",
    response_model=ProjectListResponse,
    status_code=status.HTTP_200_OK,
    summary="List soft-deleted projects (Trash)",
)
async def list_deleted_projects(
    user_id: Optional[int] = Query(
        default=None,
        gt=0,
        description="Filter by user ID (Sole Admin can query any user; normal users only own ID)",
    ),
    all_users: bool = Query(
        default=False,
        description="List soft-deleted projects across all users (Sole Admin only)",
    ),
    skip: int = Query(default=0, ge=0),
    limit: int = Query(default=50, ge=1, le=100),
    current_user: dict = Depends(get_current_active_user),
    db: AsyncSession = Depends(get_db),
):
    """List soft-deleted projects available for restoration or permanent hard delete."""
    service = ProjectService(db)
    return await service.list_deleted_projects(
        acting_user=current_user,
        user_id=user_id,
        all_users=all_users,
        skip=skip,
        limit=limit,
    )


@projects_router.get(
    "/{project_id}",
    response_model=ProjectResponse,
    status_code=status.HTTP_200_OK,
    summary="Get project by ID",
)
async def get_project(
    project_id: str = Path(..., description="Project UUID"),
    current_user: dict = Depends(get_current_active_user),
    db: AsyncSession = Depends(get_db),
):
    """Retrieve a single active project (owner or Sole Admin)."""
    service = ProjectService(db)
    return await service.get_project(project_id, acting_user=current_user)


@projects_router.put(
    "/{project_id}",
    response_model=ProjectResponse,
    status_code=status.HTTP_200_OK,
    summary="Partially update a project (PUT)",
)
async def update_project(
    payload: ProjectUpdateRequest,
    project_id: str = Path(..., description="Project UUID"),
    current_user: dict = Depends(get_current_active_user),
    db: AsyncSession = Depends(get_db),
):
    """
    Partially update a project via PUT:
    - Send only `{"name": "..."}` to rename without touching `custom_instructions`.
    - Send only `{"custom_instructions": "..."}` (or `null` to clear) without touching `name`.
    """
    service = ProjectService(db)
    return await service.update_project_partial(
        project_id, payload, acting_user=current_user
    )


@projects_router.delete(
    "/{project_id}",
    response_model=ProjectDeleteResponse,
    status_code=status.HTTP_200_OK,
    summary="Soft or hard delete a project",
)
async def delete_project(
    project_id: str = Path(..., description="Project UUID"),
    hard_delete: bool = Query(
        default=False,
        description="Soft-delete by default (restorable); set true to permanently hard-delete",
    ),
    current_user: dict = Depends(get_current_active_user),
    db: AsyncSession = Depends(get_db),
):
    """Delete a project (owner or Sole Admin; idempotent if already soft-deleted)."""
    service = ProjectService(db)
    return await service.delete_project(
        project_id, acting_user=current_user, hard_delete=hard_delete
    )


@projects_router.post(
    "/{project_id}/restore",
    response_model=ProjectResponse,
    status_code=status.HTTP_200_OK,
    summary="Restore a soft-deleted project",
)
async def restore_project(
    project_id: str = Path(..., description="Soft-deleted Project UUID"),
    current_user: dict = Depends(get_current_active_user),
    db: AsyncSession = Depends(get_db),
):
    """Restore a soft-deleted project from Trash (owner or Sole Admin)."""
    service = ProjectService(db)
    return await service.restore_project(project_id, acting_user=current_user)
