# App/models/PermissionModel.py

from typing import Dict, List, Optional
from pydantic import BaseModel, ConfigDict, Field, field_validator

from App.models.Permissions import Permission


class PermissionModel(BaseModel):
    """Model for updating a user's granular RBAC permissions (and optional referred accounts)."""

    user_id: int = Field(
        ...,
        description="Target user ID to assign permissions to",
        gt=0,
        json_schema_extra={"example": 2},
    )
    permissions: Dict[str, bool] = Field(
        ...,
        description="User permissions dict (`permission_key: true/false`)",
        json_schema_extra={
            "example": {
                "user.view.self": True,
                "user.update.self": True,
                "refer.other_account.update": True,
            }
        },
    )
    referred_account_ids: Optional[List[int]] = Field(
        default=None,
        description=(
            "Optional list of target user IDs this user can manage when "
            "`refer.other_account.update` is granted (non-admin permissions only)."
        ),
        json_schema_extra={"example": [3, 4]},
    )

    @field_validator("permissions")
    @classmethod
    def validate_permissions(cls, v: Dict[str, bool]) -> Dict[str, bool]:
        valid_permissions = {p.value for p in Permission}
        for key, value in v.items():
            if key not in valid_permissions:
                raise ValueError(
                    f"Invalid permission: '{key}'. "
                    f"Valid permissions: {', '.join(sorted(valid_permissions))}"
                )
            if not isinstance(value, bool):
                raise ValueError(
                    f"Permission '{key}' must be boolean, got {type(value).__name__}"
                )
        return v

    @field_validator("user_id")
    @classmethod
    def validate_user_id(cls, v: int) -> int:
        if v <= 0:
            raise ValueError(f"user_id must be positive, got {v}")
        return v

    @field_validator("referred_account_ids")
    @classmethod
    def validate_referred_account_ids(
        cls, v: Optional[List[int]]
    ) -> Optional[List[int]]:
        if v is None:
            return None
        cleaned: List[int] = []
        seen = set()
        for uid in v:
            if uid <= 0:
                raise ValueError(f"Each referred account ID must be positive, got {uid}")
            if uid not in seen:
                seen.add(uid)
                cleaned.append(uid)
        return cleaned


class BulkPermissionModel(BaseModel):
    """Model for setting multiple users' permissions in one request."""

    all_user_permissions: List[PermissionModel] = Field(
        ...,
        description="List of user permission updates",
        json_schema_extra={
            "example": [
                {
                    "user_id": 2,
                    "permissions": {
                        "admin.users.promote": True,
                        "admin.users.view": True,
                    },
                },
                {
                    "user_id": 3,
                    "permissions": {"refer.other_account.update": True},
                    "referred_account_ids": [4, 5],
                },
            ]
        },
    )

    @field_validator("all_user_permissions")
    @classmethod
    def validate_unique_users(cls, v: List[PermissionModel]) -> List[PermissionModel]:
        user_ids = [item.user_id for item in v]
        if len(user_ids) != len(set(user_ids)):
            raise ValueError("Duplicate user IDs found in the list")
        return v


class UserPermissionsResponse(BaseModel):
    """Response model for a user's permissions and referred accounts."""

    model_config = ConfigDict(from_attributes=True)

    user_id: int
    user_email: str
    user_name: str
    permissions: Dict[str, bool]
    referred_account_ids: List[int] = Field(default_factory=list)
    tier: Optional[str] = None


class RemovePermissionsModel(BaseModel):
    """Model for removing specific permissions, referred accounts, or all permissions."""

    user_id: int = Field(..., gt=0, description="Target User ID")
    permission_keys: Optional[List[str]] = Field(
        default=None,
        description="List of permission keys to remove",
    )
    remove_referred_account_ids: Optional[List[int]] = Field(
        default=None,
        description="Optional list of referred account IDs to revoke from this user",
    )
    clear_referred_accounts: bool = Field(
        default=False,
        description="If True, removes all referred account IDs from this user",
    )
    remove_all: bool = Field(
        default=False,
        description="If True, removes ALL permissions (and referred accounts)",
    )
