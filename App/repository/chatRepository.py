# App/repository/chatRepository.py
"""
Unified Chat Repository Facade composing all dedicated table repositories on one AsyncSession:
  - `repo.projects`       -> ProjectRepository (`projects`)
  - `repo.conversations`  -> ConversationRepository (`conversations`)
  - `repo.messages`       -> MessageRepository (`messages`)
  - `repo.tool_calls`     -> MessageToolCallRepository (`message_tool_calls`)
  - `repo.citations`      -> MessageCitationRepository (`message_citations`)
  - `repo.usage`          -> UsageLedgerRepository (`usage_ledger`)
"""

from typing import Any, Dict, Optional, Sequence
from sqlalchemy.ext.asyncio import AsyncSession

from App.api.databases.Chat import Message
from App.repository.projectRepository import ProjectRepository
from App.repository.conversationRepository import ConversationRepository
from App.repository.messageRepository import MessageRepository
from App.repository.messageToolCallRepository import MessageToolCallRepository
from App.repository.messageCitationRepository import MessageCitationRepository
from App.repository.usageLedgerRepository import UsageLedgerRepository


class ChatRepository:
    """Unified entry point over all chat persistence repositories sharing one AsyncSession."""

    def __init__(self, db: AsyncSession):
        self.db = db
        self.projects = ProjectRepository(db)
        self.conversations = ConversationRepository(db)
        self.messages = MessageRepository(db)
        self.tool_calls = MessageToolCallRepository(db)
        self.citations = MessageCitationRepository(db)
        self.usage = UsageLedgerRepository(db)

    async def save_assistant_turn(
        self,
        conversation_id: str,
        user_id: int,
        content: str,
        model_used: str,
        request_id: str,
        parent_message_id: Optional[str] = None,
        status: str = "completed",
        finish_reason: Optional[str] = "stop",
        prompt_tokens: int = 0,
        completion_tokens: int = 0,
        latency_ms: Optional[int] = None,
        tool_calls: Optional[Sequence[Dict[str, Any]]] = None,
        citations: Optional[Sequence[Dict[str, Any]]] = None,
    ) -> Optional[Message]:
        """
        Atomically persist a completed assistant turn (Message + Tool Calls +
        Citations + Usage Ledger entry) in the current DB transaction.
        """
        msg = await self.messages.create_message(
            conversation_id=conversation_id,
            user_id=user_id,
            role="assistant",
            content=content,
            parent_message_id=parent_message_id,
            model_used=model_used,
            status=status,
            finish_reason=finish_reason,
            prompt_tokens=prompt_tokens,
            completion_tokens=completion_tokens,
            latency_ms=latency_ms,
        )
        if not msg:
            return None

        if tool_calls:
            await self.tool_calls.create_tool_calls_bulk(
                msg.id, tool_calls, user_id=user_id
            )
        if citations:
            await self.citations.create_citations_bulk(
                msg.id, citations, user_id=user_id
            )

        await self.usage.record_usage(
            user_id=user_id,
            model=model_used,
            prompt_tokens=prompt_tokens,
            completion_tokens=completion_tokens,
            request_id=request_id,
            conversation_id=conversation_id,
            message_id=msg.id,
        )
        return await self.messages.get_by_id(
            msg.id, user_id=user_id, include_relations=True
        )
