# App/api/v1/Admin.py
"""
Unique Admin & Granular RBAC Permission endpoints (zero overlap with Users.py).

Authorization rules:
  - Sole Admin bypasses all permission checks automatically.
  - Promoted users must hold `admin.users.promote` + the specific `admin.*` permission.
  - Referred-account managers (`refer.other_account.update` + `referred_account_ids`)
    can view/update/remove ONLY non-admin user permissions on their assigned accounts.

Routes:
    POST   /admin/account/temp_token/{user_id} -- issue short-lived temporary token (SLT)
    GET    /admin/get_all_permissions          -- list granular RBAC permission catalog
    POST   /admin/set_permissions              -- assign permissions (+ referred_account_ids) to a user
    POST   /admin/set_permissions_bulk         -- bulk assign permissions to multiple users
    GET    /admin/users/permissions            -- inspect a user's permissions & referred accounts
    DELETE /admin/remove_permissions           -- revoke specific/all permissions or referred accounts
"""

from typing import Optional
from fastapi import APIRouter, Depends, Query, status
from sqlalchemy.ext.asyncio import AsyncSession

from App.api.dependencies.sqlite_connector import get_db
from App.api.dependencies.auth import get_admin_user
from App.api.dependencies.permissions import require_permission
from App.models.Permissions import Permission
from App.models.PermissionModel import (
    PermissionModel,
    BulkPermissionModel,
    RemovePermissionsModel,
)
from App.services.admin_service import AdminService

admin_router = APIRouter(prefix="/admin", tags=["Admin"])


@admin_router.post(
    "/account/temp_token/{user_id}",
    status_code=status.HTTP_200_OK,
    summary="Issue short-lived temporary token (SLT) — Sole Admin only",
)
async def temp_token_maker(
    user_id: int,
    expires_minutes: Optional[int] = Query(
        default=None, ge=1, le=60, description="Validity in minutes (default 10)"
    ),
    current_admin: dict = Depends(get_admin_user),
    db: AsyncSession = Depends(get_db),
):
    """Generate a short-lived temporary token for account recovery or password updates (sole admin only)."""
    service = AdminService(db)
    return await service.create_temp_token(
        user_id=user_id,
        expires_minutes=expires_minutes,
        acting_user=current_admin,
    )


@admin_router.get(
    "/get_all_permissions",
    status_code=status.HTTP_200_OK,
    summary="List all available RBAC permissions",
)
async def get_all_permissions(
    current_user: dict = Depends(
        require_permission(
            [Permission.ADMIN_PERMISSIONS_VIEW],
            allow_referred_manager=True,
        )
    ),
):
    """List supported granular permissions (referred managers see non-admin permissions only)."""
    return AdminService.get_all_permissions(acting_user=current_user)


@admin_router.post(
    "/set_permissions",
    status_code=status.HTTP_200_OK,
    summary="Set permissions (and optional referred_account_ids) for a user",
)
async def set_permissions(
    payload: PermissionModel,
    current_user: dict = Depends(
        require_permission(
            [Permission.ADMIN_PERMISSIONS_MANAGE],
            allow_referred_manager=True,
        )
    ),
    db: AsyncSession = Depends(get_db),
):
    """Assign or update granular permissions (sole admin, promoted manager, or referred manager)."""
    service = AdminService(db)
    return await service.set_user_permissions(payload, acting_user=current_user)


@admin_router.post(
    "/set_permissions_bulk",
    status_code=status.HTTP_200_OK,
    summary="Bulk set permissions for multiple users",
)
async def set_permissions_bulk(
    payload: BulkPermissionModel,
    current_user: dict = Depends(
        require_permission(
            [Permission.ADMIN_PERMISSIONS_MANAGE],
            allow_referred_manager=True,
        )
    ),
    db: AsyncSession = Depends(get_db),
):
    """Bulk assign granular permissions for multiple users."""
    service = AdminService(db)
    return await service.set_bulk_permissions(payload, acting_user=current_user)


@admin_router.get(
    "/users/permissions",
    status_code=status.HTTP_200_OK,
    summary="Get permissions assigned to a user",
)
async def get_users_permissions(
    user_id: int = Query(..., gt=0, description="Target user ID"),
    current_user: dict = Depends(
        require_permission(
            [Permission.ADMIN_PERMISSIONS_VIEW],
            allow_referred_manager=True,
        )
    ),
    db: AsyncSession = Depends(get_db),
):
    """Inspect granular permissions & referred accounts currently assigned to a user."""
    service = AdminService(db)
    return await service.get_user_permissions(user_id=user_id, acting_user=current_user)


@admin_router.delete(
    "/remove_permissions",
    status_code=status.HTTP_200_OK,
    summary="Remove permissions or referred account IDs from a user",
)
async def remove_permissions(
    payload: RemovePermissionsModel,
    current_user: dict = Depends(
        require_permission(
            [Permission.ADMIN_PERMISSIONS_MANAGE],
            allow_referred_manager=True,
        )
    ),
    db: AsyncSession = Depends(get_db),
):
    """Remove specific permission keys, referred account IDs, or clear all permissions."""
    service = AdminService(db)
    return await service.remove_user_permissions(payload, acting_user=current_user)
