# App/repository/userRepository.py
from datetime import datetime, timezone
from typing import Optional, List, Dict, Any
from sqlalchemy.ext.asyncio import AsyncSession
from sqlalchemy import select, and_, or_, func, update, delete
from App.api.databases.Users import User
from App.core.exceptions import PermissionDeniedError


class UserRepository:
    """
    Data Access Layer (Repository).
    Pure database queries with no HTTP/FastAPI exceptions or business logic.
    All methods are asynchronous and operate directly on the database session.
    """

    def __init__(self, db: AsyncSession):
        self.db = db

    async def get_by_id(self, user_id: int) -> Optional[User]:
        """Get user by ID"""
        stmt = select(User).where(and_(User.id == user_id, User.is_deleted == False))
        result = await self.db.execute(stmt)
        return result.scalars().first()

    async def get_by_id_include_deleted(self, user_id: int) -> Optional[User]:
        """Get user by ID including deleted"""
        stmt = select(User).where(User.id == user_id)
        result = await self.db.execute(stmt)
        return result.scalars().first()

    async def get_by_username(self, username: str) -> Optional[User]:
        """Get user by username"""
        stmt = select(User).where(and_(User.username == username, User.is_deleted == False))
        result = await self.db.execute(stmt)
        return result.scalars().first()

    async def get_by_email(self, email: str) -> Optional[User]:
        """Get user by email"""
        stmt = select(User).where(and_(User.email == email, User.is_deleted == False))
        result = await self.db.execute(stmt)
        return result.scalars().first()

    async def get_users(self, skip: int = 0, limit: int = 100) -> List[User]:
        """Get active users with pagination"""
        stmt = select(User).where(User.is_deleted == False).offset(skip).limit(limit)
        result = await self.db.execute(stmt)
        return list(result.scalars().all())

    async def count_active_users(self) -> int:
        """Get total count of active users"""
        stmt = select(func.count(User.id)).where(User.is_deleted == False)
        result = await self.db.execute(stmt)
        return result.scalar() or 0

    async def get_any_admin(self, include_deleted: bool = True) -> Optional[User]:
        """Return the sole admin account if one exists (including soft-deleted by default)."""
        admin_cond = or_(User.is_admin == True, User.user_role == "admin")
        if include_deleted:
            stmt = select(User).where(admin_cond).order_by(User.id.asc())
        else:
            stmt = select(User).where(and_(admin_cond, User.is_deleted == False)).order_by(User.id.asc())
        result = await self.db.execute(stmt)
        return result.scalars().first()

    async def create_user(self, user_data: Dict[str, Any]) -> User:
        """Create and persist a new user (enforces single-admin invariant)."""
        wants_admin = bool(user_data.get("is_admin")) or user_data.get("user_role") == "admin"
        if wants_admin:
            existing_admin = await self.get_any_admin(include_deleted=True)
            if existing_admin is not None:
                raise PermissionDeniedError(
                    "Only one admin account is allowed in the system. Creating a second admin is forbidden."
                )
        db_user = User(**user_data)
        self.db.add(db_user)
        await self.db.flush()
        await self.db.refresh(db_user)
        return db_user

    async def update_user(self, user_id: int, update_data: Dict[str, Any]) -> Optional[User]:
        """Update user columns (enforces single-admin invariant)."""
        db_user = await self.get_by_id(user_id)
        if db_user:
            wants_admin = bool(update_data.get("is_admin")) or update_data.get("user_role") == "admin"
            if wants_admin and not (db_user.is_admin or db_user.user_role == "admin"):
                existing_admin = await self.get_any_admin(include_deleted=True)
                if existing_admin is not None and existing_admin.id != db_user.id:
                    raise PermissionDeniedError(
                        "Only one admin account is allowed. Promoting another user to admin is forbidden."
                    )
            for key, value in update_data.items():
                if hasattr(db_user, key) and key not in ['id', 'password_hash']:
                    setattr(db_user, key, value)
            await self.db.flush()
            await self.db.refresh(db_user)
        return db_user

    async def delete_user(self, user_id: int, soft_delete: bool = True) -> bool:
        """Soft or hard delete user"""
        stmt = select(User).where(User.id == user_id)
        result = await self.db.execute(stmt)
        db_user = result.scalars().first()
        if not db_user:
            return False

        if soft_delete:
            db_user.is_deleted = True
            db_user.deleted_at = datetime.now(timezone.utc)
            db_user.is_active = False
            await self.db.flush()
        else:
            await self.db.delete(db_user)
            await self.db.flush()
        return True

    async def restore_user(self, user_id: int) -> Optional[User]:
        """Restore a soft-deleted user"""
        stmt = select(User).where(and_(User.id == user_id, User.is_deleted == True))
        result = await self.db.execute(stmt)
        db_user = result.scalars().first()
        if db_user:
            db_user.is_deleted = False
            db_user.deleted_at = None
            db_user.is_active = True
            await self.db.flush()
            await self.db.refresh(db_user)
        return db_user

    async def change_password(self, user_id: int, new_password_hash: str) -> bool:
        """Update user password hash"""
        db_user = await self.get_by_id(user_id)
        if not db_user:
            return False
        db_user.password_hash = new_password_hash
        await self.db.flush()
        return True

    async def deactivate_user(self, user_id: int) -> bool:
        """Deactivate user"""
        db_user = await self.get_by_id(user_id)
        if not db_user:
            return False
        db_user.disabled = True
        db_user.is_active = False
        await self.db.flush()
        return True

    async def activate_user(self, user_id: int) -> bool:
        """Activate user"""
        db_user = await self.get_by_id(user_id)
        if not db_user:
            return False
        db_user.disabled = False
        db_user.is_active = True
        await self.db.flush()
        return True

    async def get_deleted_users(self) -> List[User]:
        """Get all soft-deleted users"""
        stmt = select(User).where(User.is_deleted == True)
        result = await self.db.execute(stmt)
        return list(result.scalars().all())

    async def reset_password(self, user_id: int, new_password_hash: str) -> bool:
        """Reset password hash"""
        return await self.change_password(user_id, new_password_hash)

    async def get_by_ids(self, user_ids: List[int]) -> List[User]:
        """Get multiple active users by IDs"""
        if not user_ids:
            return []
        stmt = select(User).where(and_(User.id.in_(user_ids), User.is_deleted == False))
        result = await self.db.execute(stmt)
        return list(result.scalars().all())

    async def update_permissions(self, user_id: int, permissions: Dict[str, Any]) -> Optional[User]:
        """Persist updated permissions JSON blob for user."""
        db_user = await self.get_by_id(user_id)
        if not db_user:
            return None
        db_user.permissions = dict(permissions)
        await self.db.flush()
        await self.db.refresh(db_user)
        return db_user

    async def update_mfa(
        self,
        user_id: int,
        mfa_enabled: bool,
        mfa_secret: Optional[str] = None,
        mfa_method: str = "totp",
    ) -> Optional[User]:
        """Persist MFA configuration fields"""
        db_user = await self.get_by_id(user_id)
        if not db_user:
            return None
        db_user.mfa_enabled = mfa_enabled
        db_user.mfa_secret = mfa_secret
        db_user.mfa_method = mfa_method
        await self.db.flush()
        await self.db.refresh(db_user)
        return db_user
