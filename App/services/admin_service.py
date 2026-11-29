# App/services/admin_service.py
from datetime import timedelta
from typing import Any, Dict, List, Optional
from sqlalchemy.ext.asyncio import AsyncSession

from App.core.LoggingInit import get_core_logger
from App.core.settings import settings
from App.core.exceptions import DomainError, PermissionDeniedError, UserNotFoundError
from App.repository.userRepository import UserRepository
from App.api.dependencies.auth import create_access_token
from App.api.dependencies.permissions import (
    can_manage_referred_account,
    has_effective_permission,
    is_real_admin,
)
from App.models.Permissions import (
    DELEGABLE_USER_PERMISSIONS,
    Permission,
    is_admin_permission,
    merge_permissions_blob,
    split_permissions_blob,
    supports_referred_accounts,
)
from App.models.PermissionModel import (
    PermissionModel,
    BulkPermissionModel,
    RemovePermissionsModel,
)

logger = get_core_logger(__name__)


def _is_user_admin(user: Any) -> bool:
    return bool(getattr(user, "is_admin", False) or getattr(user, "user_role", "") == "admin")


class AdminService:
    """
    Service Layer for Admin & Delegated RBAC operations:
      - Short-lived temporary tokens (SLT)
      - Granular RBAC permission catalog & assignment
      - Referred-account delegated permission management (non-admin permissions only)
    """

    def __init__(self, db: AsyncSession):
        self.db = db
        self.repo = UserRepository(db)

    async def create_temp_token(
        self,
        user_id: int,
        expires_minutes: Optional[int] = None,
        acting_user: Optional[Dict[str, Any]] = None,
    ) -> Dict[str, Any]:
        """Issue a short-lived temporary token (SLT) for password reset or account recovery."""
        if acting_user is not None and not is_real_admin(acting_user):
            raise PermissionDeniedError(
                "Only the sole admin can issue temporary tokens."
            )

        user = await self.repo.get_by_id_include_deleted(user_id)
        if not user:
            raise UserNotFoundError(f"User ID {user_id} not found")

        mins = max(1, min(int(expires_minutes or settings.SLT_TOKEN_EXPIRE_MINUTES), 60))
        token = create_access_token(
            data={
                "sub": user.username,
                "user_id": user.id,
                "email": user.email,
                "role": user.user_role,
            },
            expires_delta=timedelta(minutes=mins),
            is_slt=True,
        )
        logger.info(f"Issued temporary SLT token for user ID {user_id} ({mins} min)")
        return {
            "temp_token": token,
            "token_type": "bearer",
            "expires_in_minutes": mins,
            "user_id": user.id,
            "username": user.username,
        }

    @staticmethod
    def get_all_permissions(acting_user: Optional[Dict[str, Any]] = None) -> Dict[str, Any]:
        """
        Return catalog of available granular RBAC permissions.
        Referred-account managers (without full admin permissions view) see only
        non-admin delegable user permissions.
        """
        full_access = (
            acting_user is None
            or is_real_admin(acting_user)
            or has_effective_permission(
                acting_user, Permission.ADMIN_PERMISSIONS_VIEW, bypass_admin=False
            )
        )

        perms: List[Dict[str, Any]] = []
        for p in Permission:
            if not full_access and p.value not in DELEGABLE_USER_PERMISSIONS:
                continue
            if is_admin_permission(p.value):
                category = "admin"
            elif p == Permission.REFER_OTHER_ACCOUNT_UPDATE:
                category = "delegation"
            else:
                category = "user"
            perms.append({
                "name": p.name,
                "value": p.value,
                "category": category,
                "requires_promote": bool(
                    is_admin_permission(p.value)
                    and p != Permission.ADMIN_USERS_PROMOTE
                ),
            })
        return {"total": len(perms), "permissions": perms}

    async def _validate_referred_account_ids(
        self,
        owner_user_id: int,
        referred_ids: List[int],
    ) -> List[int]:
        """Ensure referred target IDs exist, are not self, and never include the sole admin."""
        if owner_user_id in referred_ids:
            raise DomainError("A user cannot include their own ID in referred_account_ids.")

        targets = await self.repo.get_by_ids(referred_ids)
        found_by_id = {u.id: u for u in targets}
        missing = [uid for uid in referred_ids if uid not in found_by_id]
        if missing:
            raise UserNotFoundError(f"Referred account IDs not found: {missing}")

        for uid, target in found_by_id.items():
            if _is_user_admin(target):
                raise PermissionDeniedError(
                    f"Cannot assign the sole admin account (ID {uid}) as a referred account."
                )
        return sorted(found_by_id.keys())

    async def set_user_permissions(
        self,
        payload: PermissionModel,
        acting_user: Optional[Dict[str, Any]] = None,
    ) -> Dict[str, Any]:
        """
        Merge/set granular permissions (and optional referred_account_ids) for a single user.
        Rules:
          - Sole Admin: can manage any normal user's permissions freely.
          - Promoted Manager (`admin.users.promote` + `admin.permissions.manage`): can manage
            normal users, cannot touch the sole admin.
          - Referred Account Manager (`refer.other_account.update` + target in `referred_account_ids`):
            can ONLY update non-admin user permissions on their assigned referred accounts;
            cannot assign any `admin.*` permission, cannot re-delegate `refer.other_account.update`,
            and cannot promote any user.
        """
        target_user = await self.repo.get_by_id(payload.user_id)
        if not target_user:
            raise UserNotFoundError(f"User ID {payload.user_id} not found")

        caller_is_admin = acting_user is None or is_real_admin(acting_user)
        caller_is_full_mgr = caller_is_admin or has_effective_permission(
            acting_user, Permission.ADMIN_PERMISSIONS_MANAGE, bypass_admin=False
        )

        if _is_user_admin(target_user) and not caller_is_admin:
            raise PermissionDeniedError(
                "Cannot modify permissions of the sole admin account."
            )

        if not caller_is_full_mgr:
            # Must be an authorized referred-account manager for this specific target_user
            if not acting_user or not can_manage_referred_account(acting_user, payload.user_id):
                raise PermissionDeniedError(
                    f"You are not authorized to update permissions for user ID {payload.user_id}."
                )
            if payload.referred_account_ids is not None:
                raise PermissionDeniedError(
                    "Referred account managers cannot assign referred_account_ids to other users."
                )
            for key in payload.permissions.keys():
                if (
                    is_admin_permission(key)
                    or key == Permission.REFER_OTHER_ACCOUNT_UPDATE.value
                ):
                    raise PermissionDeniedError(
                        f"Referred account managers cannot grant or modify '{key}'. "
                        "Only non-admin user permissions are allowed and users cannot be promoted."
                    )

        current_perms, current_refs = split_permissions_blob(target_user.permissions)
        merged_perms = dict(current_perms)
        merged_perms.update(payload.permissions)

        merged_refs = list(current_refs)
        if payload.referred_account_ids is not None:
            merged_refs = await self._validate_referred_account_ids(
                owner_user_id=target_user.id,
                referred_ids=payload.referred_account_ids,
            )

        # Keep referred_account_ids only when a permission that scopes to assigned accounts is enabled
        if not supports_referred_accounts(merged_perms):
            merged_refs = []
        elif payload.referred_account_ids is not None and not merged_refs:
            merged_refs = []

        blob = merge_permissions_blob(merged_perms, merged_refs)
        updated = await self.repo.update_permissions(payload.user_id, blob)
        out_perms, out_refs = split_permissions_blob(updated.permissions)
        return {
            "user_id": updated.id,
            "user_email": updated.email,
            "user_name": updated.username,
            "permissions": out_perms,
            "referred_account_ids": out_refs,
        }

    async def set_bulk_permissions(
        self,
        payload: BulkPermissionModel,
        acting_user: Optional[Dict[str, Any]] = None,
    ) -> Dict[str, Any]:
        """Bulk assign granular permissions for multiple users with full RBAC enforcement."""
        results: List[Dict[str, Any]] = []
        not_found: List[int] = []
        for item in payload.all_user_permissions:
            try:
                res = await self.set_user_permissions(item, acting_user=acting_user)
                results.append(res)
            except UserNotFoundError:
                not_found.append(item.user_id)
        return {"updated": results, "not_found_user_ids": not_found}

    async def get_user_permissions(
        self,
        user_id: int,
        acting_user: Optional[Dict[str, Any]] = None,
    ) -> Dict[str, Any]:
        """Retrieve assigned permissions & referred accounts for a specific user."""
        if acting_user is not None:
            can_view_any = is_real_admin(acting_user) or has_effective_permission(
                acting_user, Permission.ADMIN_PERMISSIONS_VIEW, bypass_admin=False
            )
            if not can_view_any and not can_manage_referred_account(acting_user, user_id):
                raise PermissionDeniedError(
                    f"You are not authorized to view permissions for user ID {user_id}."
                )

        user = await self.repo.get_by_id(user_id)
        if not user:
            raise UserNotFoundError(f"User ID {user_id} not found")
        out_perms, out_refs = split_permissions_blob(user.permissions)
        return {
            "user_id": user.id,
            "user_email": user.email,
            "user_name": user.username,
            "permissions": out_perms,
            "referred_account_ids": out_refs,
            "role": user.user_role,
        }

    async def remove_user_permissions(
        self,
        payload: RemovePermissionsModel,
        acting_user: Optional[Dict[str, Any]] = None,
    ) -> Dict[str, Any]:
        """Remove specific permission keys, referred account IDs, or clear all permissions."""
        user = await self.repo.get_by_id(payload.user_id)
        if not user:
            raise UserNotFoundError(f"User ID {payload.user_id} not found")

        caller_is_admin = acting_user is None or is_real_admin(acting_user)
        caller_is_full_mgr = caller_is_admin or has_effective_permission(
            acting_user, Permission.ADMIN_PERMISSIONS_MANAGE, bypass_admin=False
        )

        if _is_user_admin(user) and not caller_is_admin:
            raise PermissionDeniedError(
                "Cannot modify permissions of the sole admin account."
            )

        current_perms, current_refs = split_permissions_blob(user.permissions)

        if not caller_is_full_mgr:
            if not acting_user or not can_manage_referred_account(acting_user, payload.user_id):
                raise PermissionDeniedError(
                    f"You are not authorized to remove permissions for user ID {payload.user_id}."
                )
            if payload.remove_referred_account_ids or payload.clear_referred_accounts:
                raise PermissionDeniedError(
                    "Referred account managers cannot modify referred_account_ids."
                )
            if payload.remove_all:
                # Only remove non-admin user permissions; never touch admin.* or delegation perms
                new_perms = {
                    k: v
                    for k, v in current_perms.items()
                    if is_admin_permission(k)
                    or k == Permission.REFER_OTHER_ACCOUNT_UPDATE.value
                }
                new_refs = list(current_refs)
            else:
                if not payload.permission_keys:
                    raise DomainError("Provide permission_keys or set remove_all=true")
                for k in payload.permission_keys:
                    if (
                        is_admin_permission(k)
                        or k == Permission.REFER_OTHER_ACCOUNT_UPDATE.value
                    ):
                        raise PermissionDeniedError(
                            f"Referred account managers cannot remove '{k}'."
                        )
                remove_set = set(payload.permission_keys)
                new_perms = {k: v for k, v in current_perms.items() if k not in remove_set}
                new_refs = list(current_refs)
        else:
            if payload.remove_all:
                new_perms = {}
                new_refs = []
            else:
                has_action = bool(
                    payload.permission_keys
                    or payload.remove_referred_account_ids
                    or payload.clear_referred_accounts
                )
                if not has_action:
                    raise DomainError(
                        "Provide permission_keys, remove_referred_account_ids, "
                        "clear_referred_accounts=true, or remove_all=true"
                    )
                remove_set = set(payload.permission_keys or [])
                new_perms = {k: v for k, v in current_perms.items() if k not in remove_set}

                if payload.clear_referred_accounts or not supports_referred_accounts(
                    new_perms
                ):
                    new_refs = []
                elif payload.remove_referred_account_ids:
                    drop_ids = set(payload.remove_referred_account_ids)
                    new_refs = [uid for uid in current_refs if uid not in drop_ids]
                else:
                    new_refs = list(current_refs)

        blob = merge_permissions_blob(new_perms, new_refs)
        updated = await self.repo.update_permissions(payload.user_id, blob)
        out_perms, out_refs = split_permissions_blob(updated.permissions)
        return {
            "user_id": updated.id,
            "user_email": updated.email,
            "user_name": updated.username,
            "permissions": out_perms,
            "referred_account_ids": out_refs,
        }
