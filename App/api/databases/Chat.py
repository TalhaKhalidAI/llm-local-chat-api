# App/api/databases/Chat.py
"""
SQLAlchemy ORM models for Chat Workspaces, Branching Conversations,
Agent Tool Trace, Citations, and Token Usage Ledger.

Notes:
- Existing `users` table lives in App/api/databases/Users.py (untouched).
- ChromaDB (docs_rag, chat_history, image_memory) links logically via
  (user_id, session_id=conversations.id).
- Core system prompts remain versioned in Python code; `projects.custom_instructions`
  stores optional user-editable Layer-2 instructions only.
"""

from datetime import datetime, timezone
import uuid

from sqlalchemy import (
    BigInteger,
    Boolean,
    Column,
    DateTime,
    Float,
    ForeignKey,
    Index,
    Integer,
    JSON,
    SmallInteger,
    String,
    Text,
    text,
)
from sqlalchemy.orm import relationship

from App.api.dependencies.sqlite_connector import Base, engine


def _utcnow() -> datetime:
    return datetime.now(timezone.utc)


def _uuid_str() -> str:
    return str(uuid.uuid4())


class Project(Base):
    __tablename__ = "projects"

    id = Column(String(36), primary_key=True, default=_uuid_str)
    user_id = Column(
        Integer,
        ForeignKey("users.id", ondelete="CASCADE"),
        nullable=False,
        index=True,
    )
    name = Column(String(255), nullable=False)
    custom_instructions = Column(Text, nullable=True)
    is_deleted = Column(Boolean, nullable=False, default=False)
    deleted_at = Column(DateTime(timezone=True), nullable=True)
    created_at = Column(DateTime(timezone=True), default=_utcnow, nullable=False)
    updated_at = Column(
        DateTime(timezone=True), default=_utcnow, onupdate=_utcnow, nullable=False
    )

    conversations = relationship("Conversation", back_populates="project")


class Conversation(Base):
    __tablename__ = "conversations"

    id = Column(String(36), primary_key=True, default=_uuid_str)
    user_id = Column(
        Integer,
        ForeignKey("users.id", ondelete="CASCADE"),
        nullable=False,
    )
    project_id = Column(
        String(36),
        ForeignKey("projects.id", ondelete="SET NULL"),
        nullable=True,
    )
    title = Column(String(255), nullable=False, default="New Chat")
    default_model = Column(String(255), nullable=False)
    summary = Column(Text, nullable=True)
    is_pinned = Column(Boolean, nullable=False, default=False)
    is_archived = Column(Boolean, nullable=False, default=False)
    is_deleted = Column(Boolean, nullable=False, default=False)
    deleted_at = Column(DateTime(timezone=True), nullable=True)
    created_at = Column(DateTime(timezone=True), default=_utcnow, nullable=False)
    updated_at = Column(
        DateTime(timezone=True), default=_utcnow, onupdate=_utcnow, nullable=False
    )

    __table_args__ = (
        Index("ix_conversations_user_id_id", "user_id", "id"),
        Index("ix_conversations_user_id_is_deleted_updated_at", "user_id", "is_deleted", "updated_at"),
    )

    project = relationship("Project", back_populates="conversations")
    messages = relationship(
        "Message",
        back_populates="conversation",
        cascade="all, delete-orphan",
        passive_deletes=True,
    )
    usage_entries = relationship("UsageLedger", back_populates="conversation")


class Message(Base):
    __tablename__ = "messages"

    id = Column(String(36), primary_key=True, default=_uuid_str)
    conversation_id = Column(
        String(36),
        ForeignKey("conversations.id", ondelete="CASCADE"),
        nullable=False,
    )
    parent_message_id = Column(
        String(36),
        ForeignKey("messages.id", ondelete="SET NULL"),
        nullable=True,
        index=True,
    )
    role = Column(String(32), nullable=False)  # user | assistant | tool
    content = Column(Text, nullable=False)
    model_used = Column(String(255), nullable=True)
    status = Column(
        String(32), nullable=False, default="completed"
    )  # streaming | completed | cancelled | failed
    finish_reason = Column(String(64), nullable=True)  # stop | length | tool_calls
    prompt_tokens = Column(Integer, nullable=False, default=0)
    completion_tokens = Column(Integer, nullable=False, default=0)
    latency_ms = Column(Integer, nullable=True)
    user_feedback = Column(SmallInteger, nullable=True)  # -1 | 1
    is_deleted = Column(Boolean, nullable=False, default=False)
    deleted_at = Column(DateTime(timezone=True), nullable=True)
    created_at = Column(DateTime(timezone=True), default=_utcnow, nullable=False)

    __table_args__ = (
        Index("ix_messages_conversation_id_created_at", "conversation_id", "created_at"),
    )

    conversation = relationship("Conversation", back_populates="messages")
    parent_message = relationship(
        "Message",
        remote_side=[id],
        back_populates="child_messages",
    )
    child_messages = relationship("Message", back_populates="parent_message")
    tool_calls = relationship(
        "MessageToolCall",
        back_populates="message",
        cascade="all, delete-orphan",
        passive_deletes=True,
    )
    citations = relationship(
        "MessageCitation",
        back_populates="message",
        cascade="all, delete-orphan",
        passive_deletes=True,
    )


class MessageToolCall(Base):
    __tablename__ = "message_tool_calls"

    id = Column(String(36), primary_key=True, default=_uuid_str)
    message_id = Column(
        String(36),
        ForeignKey("messages.id", ondelete="CASCADE"),
        nullable=False,
        index=True,
    )
    step_index = Column(Integer, nullable=False)
    tool_name = Column(String(128), nullable=False)
    arguments = Column(JSON, nullable=False, default=dict)
    observation = Column(Text, nullable=True)
    status = Column(String(32), nullable=False, default="success")  # success | error
    duration_ms = Column(Float, nullable=True)
    created_at = Column(DateTime(timezone=True), default=_utcnow, nullable=False)

    message = relationship("Message", back_populates="tool_calls")


class MessageCitation(Base):
    __tablename__ = "message_citations"

    id = Column(String(36), primary_key=True, default=_uuid_str)
    message_id = Column(
        String(36),
        ForeignKey("messages.id", ondelete="CASCADE"),
        nullable=False,
        index=True,
    )
    citation_index = Column(Integer, nullable=False)
    source_type = Column(String(32), nullable=False)  # web | document | image | code
    title = Column(String(512), nullable=False)
    url_or_path = Column(Text, nullable=False)
    snippet = Column(Text, nullable=True)

    message = relationship("Message", back_populates="citations")


class UsageLedger(Base):
    __tablename__ = "usage_ledger"

    id = Column(
        BigInteger().with_variant(Integer, "sqlite"),
        primary_key=True,
        autoincrement=True,
    )
    user_id = Column(
        Integer,
        ForeignKey("users.id", ondelete="CASCADE"),
        nullable=False,
    )
    conversation_id = Column(
        String(36),
        ForeignKey("conversations.id", ondelete="SET NULL"),
        nullable=True,
    )
    message_id = Column(
        String(36),
        ForeignKey("messages.id", ondelete="SET NULL"),
        nullable=True,
    )
    model = Column(String(255), nullable=False)
    prompt_tokens = Column(Integer, nullable=False, default=0)
    completion_tokens = Column(Integer, nullable=False, default=0)
    total_tokens = Column(Integer, nullable=False, default=0)
    request_id = Column(String(128), nullable=False)
    created_at = Column(DateTime(timezone=True), default=_utcnow, nullable=False)

    __table_args__ = (
        Index("ix_usage_ledger_user_id_created_at", "user_id", "created_at"),
    )

    conversation = relationship("Conversation", back_populates="usage_entries")


async def init_chat_db() -> None:
    """Create chat-related tables and safely migrate soft-delete columns on existing SQLite tables."""
    import App.api.databases.Users  # noqa: F401 - ensure `users` table is registered on Base.metadata

    async with engine.begin() as conn:
        await conn.run_sync(Base.metadata.create_all)
        for tbl in ("projects", "conversations", "messages"):
            res = await conn.execute(text(f"PRAGMA table_info({tbl})"))
            existing_cols = {row[1] for row in res.fetchall()}
            migrations = [
                ("is_deleted", f"ALTER TABLE {tbl} ADD COLUMN is_deleted BOOLEAN NOT NULL DEFAULT 0"),
                ("deleted_at", f"ALTER TABLE {tbl} ADD COLUMN deleted_at DATETIME"),
            ]
            for col_name, ddl in migrations:
                if col_name not in existing_cols:
                    await conn.execute(text(ddl))
