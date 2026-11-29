# App/models/Permissions.py

from enum import Enum
from typing import Any, Dict, List, Optional, Tuple


# Reserved metadata key stored inside the `users.permissions` JSON column
# so referred account IDs persist without breaking existing DB schemas.
REFERRED_ACCOUNTS_KEY = "_referred_account_ids"


class Permission(str, Enum):
    """Clean, non-duplicate granular RBAC permissions."""

    # ===== USER SELF-MANAGEMENT =====
    USER_VIEW_SELF = "user.view.self"
    USER_UPDATE_SELF = "user.update.self"
    USER_UPDATE_EMAIL = "user.update.email"
    USER_UPDATE_PASSWORD = "user.update.password"
    USER_DELETE_SELF = "user.delete.self"
    USER_HISTORY_VIEW = "user.history.view"
    USER_HISTORY_DELETE = "user.history.delete"

    # ===== DELEGATED / REFERRED ACCOUNT MANAGEMENT (Non-Admin Permissions Only) =====
    REFER_OTHER_ACCOUNT_UPDATE = "refer.other_account.update"

    # ===== ADMIN / ELEVATED PERMISSIONS =====
    # Gatekeeper rule for non-admin users:
    #   - User MUST have `admin.users.promote` enabled TOGETHER with the specific
    #     `admin.*` action permission below.
    #   - Having ONLY `admin.users.promote` grants NO admin action by itself.
    #   - The sole real Admin bypasses all permission checks automatically.
    ADMIN_USERS_PROMOTE = "admin.users.promote"
    ADMIN_USERS_VIEW = "admin.users.view"
    ADMIN_USERS_UPDATE = "admin.users.update"
    ADMIN_USERS_ENABLE = "admin.users.enable"
    ADMIN_USERS_DISABLE = "admin.users.disable"
    ADMIN_USERS_DELETE = "admin.users.delete"
    ADMIN_USERS_RESTORE = "admin.users.restore"
    ADMIN_ANY_PASSWORD_UPDATE = "admin.anyuser.password.update"
    ADMIN_PERMISSIONS_VIEW = "admin.permissions.view"
    ADMIN_PERMISSIONS_MANAGE = "admin.permissions.manage"
    ADMIN_SYSTEM_KILL_SWITCH = "admin.system.kill_switch"
    ADMIN_MODELS_VIEW = "admin.models.view"
    ADMIN_MODELS_LOAD = "admin.models.load"
    ADMIN_MODELS_UNLOAD = "admin.models.unload"
    ADMIN_HISTORY_VIEW = "admin.history.view"


ADMIN_PERMISSIONS = frozenset(
    p.value for p in Permission if p.value.startswith("admin.")
)

DELEGABLE_USER_PERMISSIONS = frozenset(
    p.value
    for p in Permission
    if not p.value.startswith("admin.")
    and p != Permission.REFER_OTHER_ACCOUNT_UPDATE
)


def is_admin_permission(perm: str) -> bool:
    """Return True if the permission key is in the elevated `admin.*` namespace."""
    val = perm.value if isinstance(perm, Permission) else str(perm)
    return val in ADMIN_PERMISSIONS or val.startswith("admin.")


def split_permissions_blob(
    raw: Optional[Dict[str, Any]],
) -> Tuple[Dict[str, bool], List[int]]:
    """
    Separate the JSON column `users.permissions` into:
      - `bool_perms`: clean `{permission_key: bool}` dict
      - `referred_ids`: deduplicated sorted list of positive target user IDs
    """
    if not isinstance(raw, dict):
        return {}, []

    bool_perms: Dict[str, bool] = {}
    referred_ids: List[int] = []

    raw_ref = raw.get(REFERRED_ACCOUNTS_KEY)
    if isinstance(raw_ref, list):
        seen = set()
        for item in raw_ref:
            try:
                uid = int(item)
            except (TypeError, ValueError):
                continue
            if uid > 0 and uid not in seen:
                seen.add(uid)
                referred_ids.append(uid)

    valid_keys = {p.value for p in Permission}
    for key, val in raw.items():
        if key == REFERRED_ACCOUNTS_KEY:
            continue
        if key in valid_keys and isinstance(val, bool):
            bool_perms[key] = val

    return bool_perms, referred_ids


def supports_referred_accounts(perms: Dict[str, bool]) -> bool:
    """
    Return True if a user's permission set allows storing assigned `referred_account_ids`:
      - `refer.other_account.update` (delegated non-admin permission management), OR
      - `admin.users.promote` + `admin.history.view` (scoped vector history viewing for assigned users).
    """
    if not isinstance(perms, dict):
        return False
    if perms.get(Permission.REFER_OTHER_ACCOUNT_UPDATE.value, False):
        return True
    if perms.get(Permission.ADMIN_USERS_PROMOTE.value, False) and perms.get(
        Permission.ADMIN_HISTORY_VIEW.value, False
    ):
        return True
    return False


def merge_permissions_blob(
    bool_perms: Dict[str, bool],
    referred_ids: Optional[List[int]] = None,
) -> Dict[str, Any]:
    """Combine clean boolean permissions and optional `_referred_account_ids` for DB storage."""
    blob: Dict[str, Any] = {k: bool(v) for k, v in bool_perms.items() if k != REFERRED_ACCOUNTS_KEY}
    clean_refs = sorted({int(x) for x in (referred_ids or []) if int(x) > 0})
    if clean_refs and supports_referred_accounts(blob):
        blob[REFERRED_ACCOUNTS_KEY] = clean_refs
    return blob
