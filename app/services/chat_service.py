from datetime import datetime, timedelta, timezone
import logging
from typing import Any, Dict, List, Optional
import uuid

from fastapi import HTTPException, status
from sqlalchemy.orm import Session

from app.core.database import SessionLocal
from app.models.chat import ChatMessage, ChatRole, ChatSession
from app.models.document import Document
from app.schemas.rag import ChatHistoryResponse, ChatMessageResponse

logger = logging.getLogger(__name__)


def _verify_document_ownership(
    db: Session,
    user_id: uuid.UUID,
    document_id: uuid.UUID,
) -> None:
    exists = (
        db.query(Document.id)
        .filter(Document.id == document_id, Document.user_id == user_id)
        .first()
    )
    if not exists:
        raise HTTPException(
            status_code=status.HTTP_404_NOT_FOUND,
            detail="Document not found.",
        )


def get_latest_session(
    db: Session,
    user_id: uuid.UUID,
    document_id: uuid.UUID,
    session_id: Optional[uuid.UUID] = None,
) -> Optional[ChatSession]:
    if session_id is not None:
        session = (
            db.query(ChatSession)
            .filter(
                ChatSession.id == session_id,
                ChatSession.user_id == user_id,
                ChatSession.document_id == document_id,
            )
            .first()
        )
        if not session:
            raise HTTPException(
                status_code=status.HTTP_404_NOT_FOUND,
                detail="Chat session not found.",
            )
        return session

    return (
        db.query(ChatSession)
        .filter(
            ChatSession.user_id == user_id,
            ChatSession.document_id == document_id,
        )
        .order_by(ChatSession.updated_at.desc(), ChatSession.created_at.desc())
        .first()
    )


def get_or_create_session(
    db: Session,
    user_id: uuid.UUID,
    document_id: uuid.UUID,
    session_id: Optional[uuid.UUID] = None,
) -> ChatSession:
    session = get_latest_session(
        db=db,
        user_id=user_id,
        document_id=document_id,
        session_id=session_id,
    )
    if session is not None:
        return session

    session = ChatSession(user_id=user_id, document_id=document_id)
    db.add(session)
    db.commit()
    return session


def get_recent_turns(
    db: Session,
    session_id: uuid.UUID,
    limit: int = 6,
) -> List[Dict[str, str]]:
    rows = (
        db.query(ChatMessage)
        .filter(ChatMessage.session_id == session_id)
        .order_by(ChatMessage.created_at.desc(), ChatMessage.id.desc())
        .limit(limit)
        .all()
    )
    rows.reverse()
    return [{"role": row.role.value, "content": row.content} for row in rows]


def get_chat_history(
    db: Session,
    user_id: uuid.UUID,
    document_id: uuid.UUID,
    session_id: Optional[uuid.UUID] = None,
) -> ChatHistoryResponse:
    _verify_document_ownership(db, user_id, document_id)
    session = get_latest_session(db, user_id, document_id, session_id=session_id)
    if not session:
        return ChatHistoryResponse(session_id=None, document_id=document_id, messages=[])

    rows = (
        db.query(ChatMessage)
        .filter(ChatMessage.session_id == session.id)
        .order_by(ChatMessage.created_at.asc(), ChatMessage.id.asc())
        .all()
    )
    return ChatHistoryResponse(
        session_id=session.id,
        document_id=document_id,
        messages=[ChatMessageResponse.model_validate(row) for row in rows],
    )


def reset_chat_session(
    db: Session,
    user_id: uuid.UUID,
    document_id: uuid.UUID,
) -> ChatHistoryResponse:
    _verify_document_ownership(db, user_id, document_id)
    current = get_latest_session(db, user_id, document_id)
    if current is not None:
        has_messages = (
            db.query(ChatMessage.id)
            .filter(ChatMessage.session_id == current.id)
            .first()
            is not None
        )
        if not has_messages:
            return ChatHistoryResponse(
                session_id=current.id, document_id=document_id, messages=[]
            )

    fresh = ChatSession(user_id=user_id, document_id=document_id)
    db.add(fresh)
    db.commit()
    return ChatHistoryResponse(session_id=fresh.id, document_id=document_id, messages=[])


def save_conversation_turn(
    session_id: uuid.UUID,
    user_content: str,
    assistant_content: str,
    citations: List[Dict[str, Any]],
    is_grounded: bool = True,
) -> None:
    now = datetime.now(timezone.utc)
    assistant_ts = now + timedelta(milliseconds=1)

    with SessionLocal() as db:
        session = db.query(ChatSession).filter(ChatSession.id == session_id).first()
        if not session:
            logger.warning("Skipped saving turn; chat session %s no longer exists.", session_id)
            return

        if not session.title:
            session.title = user_content.strip()[:80]
        session.updated_at = assistant_ts

        db.add(
            ChatMessage(
                session_id=session_id,
                role=ChatRole.USER,
                content=user_content,
                citations=[],
                is_grounded=True,
                created_at=now,
            )
        )
        db.add(
            ChatMessage(
                session_id=session_id,
                role=ChatRole.ASSISTANT,
                content=assistant_content,
                citations=citations,
                is_grounded=is_grounded,
                created_at=assistant_ts,
            )
        )
        db.commit()
