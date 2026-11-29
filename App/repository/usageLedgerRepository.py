# App/repository/usageLedgerRepository.py
"""
Data Access Layer (Repository) for `usage_ledger` (Append-Only Token Metering & Analytics).

Supports:
- Append new usage records (`record_usage`)
- Scoped reads (`user_id`) and Sole Admin global reads (`user_id=None`)
- Per-user, per-conversation, and platform-wide grouped model summaries
- Hard delete by ID or retention cutoff (`delete_usage_before`)
"""

from datetime import datetime
from typing import Any, Dict, List, Optional

from sqlalchemy import and_, delete, desc, func, select
from sqlalchemy.ext.asyncio import AsyncSession

from App.api.databases.Chat import UsageLedger


class UsageLedgerRepository:
    """Full CRUD & analytics queries for `usage_ledger`."""

    def __init__(self, db: AsyncSession):
        self.db = db

    async def record_usage(
        self,
        user_id: int,
        model: str,
        prompt_tokens: int,
        completion_tokens: int,
        request_id: str,
        conversation_id: Optional[str] = None,
        message_id: Optional[str] = None,
        total_tokens: Optional[int] = None,
    ) -> UsageLedger:
        p_tok = max(0, int(prompt_tokens or 0))
        c_tok = max(0, int(completion_tokens or 0))
        t_tok = max(0, int(total_tokens)) if total_tokens is not None else (p_tok + c_tok)

        entry = UsageLedger(
            user_id=user_id,
            conversation_id=conversation_id,
            message_id=message_id,
            model=str(model).strip()[:255],
            prompt_tokens=p_tok,
            completion_tokens=c_tok,
            total_tokens=t_tok,
            request_id=str(request_id).strip()[:128],
        )
        self.db.add(entry)
        await self.db.flush()
        await self.db.refresh(entry)
        return entry

    async def get_by_id(
        self, entry_id: int, user_id: Optional[int] = None
    ) -> Optional[UsageLedger]:
        conditions = [UsageLedger.id == entry_id]
        if user_id is not None:
            conditions.append(UsageLedger.user_id == user_id)
        stmt = select(UsageLedger).where(and_(*conditions))
        return (await self.db.execute(stmt)).scalars().first()

    async def get_by_request_id(
        self, request_id: str, user_id: Optional[int] = None
    ) -> Optional[UsageLedger]:
        conditions = [UsageLedger.request_id == request_id]
        if user_id is not None:
            conditions.append(UsageLedger.user_id == user_id)
        stmt = select(UsageLedger).where(and_(*conditions))
        return (await self.db.execute(stmt)).scalars().first()

    def _build_filter_conditions(
        self,
        user_id: Optional[int] = None,
        start_at: Optional[datetime] = None,
        end_at: Optional[datetime] = None,
        model: Optional[str] = None,
        conversation_id: Optional[str] = None,
        message_id: Optional[str] = None,
    ) -> List[Any]:
        conditions: List[Any] = []
        if user_id is not None:
            conditions.append(UsageLedger.user_id == user_id)
        if start_at is not None:
            conditions.append(UsageLedger.created_at >= start_at)
        if end_at is not None:
            conditions.append(UsageLedger.created_at <= end_at)
        if model:
            conditions.append(UsageLedger.model == model)
        if conversation_id:
            conditions.append(UsageLedger.conversation_id == conversation_id)
        if message_id:
            conditions.append(UsageLedger.message_id == message_id)
        return conditions

    async def list_usage(
        self,
        user_id: Optional[int] = None,
        start_at: Optional[datetime] = None,
        end_at: Optional[datetime] = None,
        model: Optional[str] = None,
        conversation_id: Optional[str] = None,
        message_id: Optional[str] = None,
        skip: int = 0,
        limit: int = 100,
    ) -> List[UsageLedger]:
        conditions = self._build_filter_conditions(
            user_id=user_id,
            start_at=start_at,
            end_at=end_at,
            model=model,
            conversation_id=conversation_id,
            message_id=message_id,
        )
        stmt = select(UsageLedger)
        if conditions:
            stmt = stmt.where(and_(*conditions))
        stmt = (
            stmt.order_by(desc(UsageLedger.created_at), desc(UsageLedger.id))
            .offset(skip)
            .limit(limit)
        )
        result = await self.db.execute(stmt)
        return list(result.scalars().all())

    async def list_user_usage(
        self,
        user_id: int,
        start_at: Optional[datetime] = None,
        end_at: Optional[datetime] = None,
        model: Optional[str] = None,
        conversation_id: Optional[str] = None,
        skip: int = 0,
        limit: int = 100,
    ) -> List[UsageLedger]:
        return await self.list_usage(
            user_id=user_id,
            start_at=start_at,
            end_at=end_at,
            model=model,
            conversation_id=conversation_id,
            skip=skip,
            limit=limit,
        )

    async def count_usage(
        self,
        user_id: Optional[int] = None,
        start_at: Optional[datetime] = None,
        end_at: Optional[datetime] = None,
        model: Optional[str] = None,
        conversation_id: Optional[str] = None,
    ) -> int:
        conditions = self._build_filter_conditions(
            user_id=user_id,
            start_at=start_at,
            end_at=end_at,
            model=model,
            conversation_id=conversation_id,
        )
        stmt = select(func.count(UsageLedger.id))
        if conditions:
            stmt = stmt.where(and_(*conditions))
        result = await self.db.execute(stmt)
        return int(result.scalar() or 0)

    async def _build_summary(
        self,
        user_id: Optional[int] = None,
        start_at: Optional[datetime] = None,
        end_at: Optional[datetime] = None,
    ) -> Dict[str, Any]:
        conditions = self._build_filter_conditions(
            user_id=user_id, start_at=start_at, end_at=end_at
        )

        totals_stmt = select(
            func.count(UsageLedger.id),
            func.coalesce(func.sum(UsageLedger.prompt_tokens), 0),
            func.coalesce(func.sum(UsageLedger.completion_tokens), 0),
            func.coalesce(func.sum(UsageLedger.total_tokens), 0),
        )
        if conditions:
            totals_stmt = totals_stmt.where(and_(*conditions))
        req_count, p_sum, c_sum, t_sum = (await self.db.execute(totals_stmt)).one()

        by_model_stmt = select(
            UsageLedger.model,
            func.count(UsageLedger.id),
            func.coalesce(func.sum(UsageLedger.prompt_tokens), 0),
            func.coalesce(func.sum(UsageLedger.completion_tokens), 0),
            func.coalesce(func.sum(UsageLedger.total_tokens), 0),
        )
        if conditions:
            by_model_stmt = by_model_stmt.where(and_(*conditions))
        by_model_stmt = by_model_stmt.group_by(UsageLedger.model).order_by(
            desc(func.sum(UsageLedger.total_tokens))
        )
        model_rows = (await self.db.execute(by_model_stmt)).all()

        return {
            "user_id": user_id,
            "total_requests": int(req_count or 0),
            "prompt_tokens": int(p_sum or 0),
            "completion_tokens": int(c_sum or 0),
            "total_tokens": int(t_sum or 0),
            "by_model": [
                {
                    "model": row[0],
                    "requests": int(row[1] or 0),
                    "prompt_tokens": int(row[2] or 0),
                    "completion_tokens": int(row[3] or 0),
                    "total_tokens": int(row[4] or 0),
                }
                for row in model_rows
            ],
        }

    async def get_user_usage_summary(
        self,
        user_id: int,
        start_at: Optional[datetime] = None,
        end_at: Optional[datetime] = None,
    ) -> Dict[str, Any]:
        return await self._build_summary(
            user_id=user_id, start_at=start_at, end_at=end_at
        )

    async def get_global_usage_summary(
        self,
        start_at: Optional[datetime] = None,
        end_at: Optional[datetime] = None,
    ) -> Dict[str, Any]:
        """Platform-wide aggregated token usage (Sole Admin analytics)."""
        return await self._build_summary(
            user_id=None, start_at=start_at, end_at=end_at
        )

    async def get_conversation_usage_summary(
        self, conversation_id: str, user_id: Optional[int] = None
    ) -> Dict[str, Any]:
        conditions = [UsageLedger.conversation_id == conversation_id]
        if user_id is not None:
            conditions.append(UsageLedger.user_id == user_id)

        stmt = select(
            func.count(UsageLedger.id),
            func.coalesce(func.sum(UsageLedger.prompt_tokens), 0),
            func.coalesce(func.sum(UsageLedger.completion_tokens), 0),
            func.coalesce(func.sum(UsageLedger.total_tokens), 0),
        ).where(and_(*conditions))
        req_count, p_sum, c_sum, t_sum = (await self.db.execute(stmt)).one()
        return {
            "conversation_id": conversation_id,
            "total_requests": int(req_count or 0),
            "prompt_tokens": int(p_sum or 0),
            "completion_tokens": int(c_sum or 0),
            "total_tokens": int(t_sum or 0),
        }

    async def delete_by_id(
        self, entry_id: int, user_id: Optional[int] = None
    ) -> bool:
        entry = await self.get_by_id(entry_id, user_id=user_id)
        if not entry:
            return False
        await self.db.delete(entry)
        await self.db.flush()
        return True

    async def delete_usage_before(
        self, before_dt: datetime, user_id: Optional[int] = None
    ) -> int:
        """Hard-purge old ledger rows (retention cleanup)."""
        conditions = [UsageLedger.created_at < before_dt]
        if user_id is not None:
            conditions.append(UsageLedger.user_id == user_id)
        stmt = delete(UsageLedger).where(and_(*conditions))
        res = await self.db.execute(stmt)
        await self.db.flush()
        return int(res.rowcount or 0)
