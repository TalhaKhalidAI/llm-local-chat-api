# App/api/dependencies/permissions.py

from typing import Any, Callable, Dict, List, Union
from fastapi import Depends, HTTPException, status

from App.api.dependencies.auth import get_current_active_user
from App.core.LoggingInit import get_core_logger
from App.models.Permissions import Permission, is_admin_permission

logger = get_core_logger(__name__)


def is_real_admin(user: Dict[str, Any]) -> bool:
    """Return True if the caller is the sole super-admin account."""
    return bool(user.get("role") == "admin" or user.get("is_admin", False))


def has_effective_permission(
    user: Dict[str, Any],
    perm: Union[str, Permission],
    *,
    bypass_admin: bool = True,
) -> bool:
    """
    Evaluate whether `user` effectively holds `perm`:
      1. Sole real Admin bypasses ALL permissions automatically (needs zero permission keys).
      2. For any `admin.*` action permission, a normal user MUST hold BOTH:
           - `admin.users.promote == True` (gatekeeper)
           - AND the specific `admin.*` permission == True.
         Having ONLY `admin.users.promote` grants NO action by itself.
      3. For non-admin permissions, checks `permissions[perm] == True`.
    """
    if bypass_admin and is_real_admin(user):
        return True

    perm_val = perm.value if isinstance(perm, Permission) else str(perm)
    user_perms: Dict[str, bool] = user.get("permissions") or {}

    if perm_val == Permission.ADMIN_USERS_PROMOTE.value:
        return bool(user_perms.get(perm_val, False))

    if is_admin_permission(perm_val):
        return bool(
            user_perms.get(Permission.ADMIN_USERS_PROMOTE.value, False)
            and user_perms.get(perm_val, False)
        )

    return bool(user_perms.get(perm_val, False))


def is_referred_account_manager(user: Dict[str, Any]) -> bool:
    """Return True if `user` has `refer.other_account.update` with at least one referred account."""
    user_perms: Dict[str, bool] = user.get("permissions") or {}
    referred_ids: List[int] = user.get("referred_account_ids") or []
    return bool(
        user_perms.get(Permission.REFER_OTHER_ACCOUNT_UPDATE.value, False)
        and len(referred_ids) > 0
    )


def can_manage_referred_account(user: Dict[str, Any], target_user_id: int) -> bool:
    """Return True if `user` is delegated to manage `target_user_id`'s non-admin permissions."""
    if not is_referred_account_manager(user):
        return False
    referred_ids = {int(x) for x in (user.get("referred_account_ids") or [])}
    return int(target_user_id) in referred_ids and int(target_user_id) != int(
        user.get("id", -1)
    )


def require_permission(
    required_permissions: List[Union[str, Permission]],
    mode: str = "all",
    bypass_admin: bool = True,
    allow_referred_manager: bool = False,
    additional_dependency: Callable = get_current_active_user,
):
    """
    FastAPI dependency enforcing granular RBAC:
      - Sole Admin bypasses without needing any permission keys (`bypass_admin=True`).
      - Any `admin.*` permission requires BOTH `admin.users.promote` AND the specific action permission.
      - If `allow_referred_manager=True`, a user with `refer.other_account.update` + referred IDs
        is allowed into the route (and the service enforces target-ID & non-admin-only checks).
    """

    def normalize(p: Union[str, Permission]) -> str:
        return p.value if isinstance(p, Permission) else str(p)

    required = [normalize(p) for p in required_permissions]

    async def _check(
        current_user: Dict[str, Any] = Depends(additional_dependency),
    ) -> Dict[str, Any]:
        # 1. Sole Admin bypasses all permissions automatically
        if bypass_admin and is_real_admin(current_user):
            return current_user

        # 2. Optional delegated referred-account manager access (service enforces scope)
        if allow_referred_manager and is_referred_account_manager(current_user):
            return current_user

        user_perms: Dict[str, bool] = current_user.get("permissions") or {}
        needs_promote_gate = any(
            is_admin_permission(p) and p != Permission.ADMIN_USERS_PROMOTE.value
            for p in required
        )

        # 3. MODE: "all" -- User must effectively hold ALL required permissions
        if mode == "all":
            missing: List[str] = []
            if needs_promote_gate and not user_perms.get(
                Permission.ADMIN_USERS_PROMOTE.value, False
            ):
                missing.append(Permission.ADMIN_USERS_PROMOTE.value)
            for p in required:
                if not user_perms.get(p, False) and p not in missing:
                    missing.append(p)

            if missing:
                logger.warning(
                    f"RBAC denied for {current_user.get('email')}: missing {missing}"
                )
                raise HTTPException(
                    status_code=status.HTTP_403_FORBIDDEN,
                    detail=f"Missing required permissions: {', '.join(missing)}",
                )

        # 4. MODE: "any" -- User must effectively hold AT LEAST ONE required permission
        elif mode == "any":
            has_any = any(
                has_effective_permission(current_user, p, bypass_admin=False)
                for p in required
            )
            if not has_any:
                detail = f"Need at least one of: {', '.join(required)}"
                if needs_promote_gate and not user_perms.get(
                    Permission.ADMIN_USERS_PROMOTE.value, False
                ):
                    detail += f" (with '{Permission.ADMIN_USERS_PROMOTE.value}' enabled)"
                raise HTTPException(
                    status_code=status.HTTP_403_FORBIDDEN,
                    detail=detail,
                )

        else:
            raise HTTPException(
                status_code=status.HTTP_500_INTERNAL_SERVER_ERROR,
                detail=f"Invalid permission mode: {mode}",
            )

        return current_user

    return _check
