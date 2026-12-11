import json
import logging
from typing import List, Optional
import uuid
from fastapi import (
    APIRouter,
    Depends,
    HTTPException,
    Query,
    status,
)
from fastapi.responses import StreamingResponse
from sqlalchemy.orm import Session

from app.core.deps import get_current_user
from app.core.database import get_db
from app.models.document import DocumentStatus
from app.models.user import User
from app.schemas.document import (
    ConfirmUploadRequest,
    DocumentDetailResponse,
    DocumentFileUrlResponse,
    DocumentResponse,
    DocumentUploadResponse,
    UploadUrlRequest,
    UploadUrlResponse,
)
from app.schemas.rag import ChatHistoryResponse, QueryRequest, QueryResponse
from app.services import chat_service, document_service
from app.ai import rag


logger = logging.getLogger(__name__)
router = APIRouter()


@router.post(
    "/upload-url",
    response_model=UploadUrlResponse,
    status_code=status.HTTP_200_OK,
    summary="Issue a short-lived S3 pre-signed PUT URL for direct upload",
)
def create_upload_url(
    payload: UploadUrlRequest,
    current_user: User = Depends(get_current_user),
    db: Session = Depends(get_db),
):
    return document_service.create_upload_url(
        db=db,
        user=current_user,
        payload=payload,
    )


@router.post(
    "/confirm",
    response_model=DocumentUploadResponse,
    status_code=status.HTTP_202_ACCEPTED,
    summary="Verify S3 upload and start background document ingestion",
)
def confirm_upload(
    payload: ConfirmUploadRequest,
    current_user: User = Depends(get_current_user),
    db: Session = Depends(get_db),
):
    return document_service.confirm_upload(
        db=db,
        user=current_user,
        payload=payload,
    )


@router.get(
    "/",
    response_model=List[DocumentResponse],
    summary="List all documents for the current user",
)
def list_documents(
    current_user: User = Depends(get_current_user),
    db: Session = Depends(get_db),
):
    return document_service.get_user_documents(
        db=db, user_id=current_user.id
    )


@router.get(
    "/{document_id}",
    response_model=DocumentDetailResponse,
    summary="Get document details & processing status",
)
def get_document(
    document_id: uuid.UUID,
    current_user: User = Depends(get_current_user),
    db: Session = Depends(get_db),
):
    return document_service.get_document_by_id(
        db=db, doc_id=document_id, user_id=current_user.id
    )


@router.delete(
    "/{document_id}",
    status_code=status.HTTP_200_OK,
    summary="Delete a document from S3, Qdrant, and PostgreSQL",
)
def delete_document(
    document_id: uuid.UUID,
    current_user: User = Depends(get_current_user),
    db: Session = Depends(get_db),
):
    document_service.delete_document(
        db=db, doc_id=document_id, user_id=current_user.id
    )
    return {"message": "Document deleted successfully."}


@router.get(
    "/{document_id}/chat",
    response_model=ChatHistoryResponse,
    summary="Get saved chat history for a document",
)
def get_document_chat_history(
    document_id: uuid.UUID,
    session_id: Optional[uuid.UUID] = Query(None),
    current_user: User = Depends(get_current_user),
    db: Session = Depends(get_db),
):
    return chat_service.get_chat_history(
        db=db, user_id=current_user.id, document_id=document_id, session_id=session_id
    )


@router.delete(
    "/{document_id}/chat",
    response_model=ChatHistoryResponse,
    summary="Clear conversation history by starting a fresh chat session",
)
def reset_document_chat(
    document_id: uuid.UUID,
    current_user: User = Depends(get_current_user),
    db: Session = Depends(get_db),
):
    return chat_service.reset_chat_session(
        db=db, user_id=current_user.id, document_id=document_id
    )


@router.post(
    "/{document_id}/query",
    response_model=QueryResponse,
    status_code=status.HTTP_200_OK,
    summary="Ask a grounded question against a processed document",
)
def query_document(
    document_id: uuid.UUID,
    payload: QueryRequest,
    current_user: User = Depends(get_current_user),
    db: Session = Depends(get_db),
):
    doc = document_service.get_document_by_id(
        db=db, doc_id=document_id, user_id=current_user.id
    )

    if doc.status != DocumentStatus.COMPLETED:
        raise HTTPException(
            status_code=status.HTTP_400_BAD_REQUEST,
            detail=f"Document is not ready for querying yet. Current status: '{doc.status.value}'.",
        )

    session = chat_service.get_or_create_session(
        db=db,
        user_id=current_user.id,
        document_id=document_id,
        session_id=payload.session_id,
    )
    history = chat_service.get_recent_turns(db=db, session_id=session.id)

    response = rag.answer_document_query(
        query=payload.question,
        user_id=current_user.id,
        document_id=document_id,
        top_k=payload.top_k,
        doc_title=doc.filename,
        history=history,
        session_id=session.id,
    )
    chat_service.save_conversation_turn(
        session_id=session.id,
        user_content=payload.question,
        assistant_content=response.answer,
        citations=[c.model_dump(mode="json") for c in response.citations],
        is_grounded=response.is_grounded,
    )
    return response


@router.post(
    "/{document_id}/query/stream",
    summary="Ask a grounded question with real-time SSE token streaming",
)
def query_document_stream(
    document_id: uuid.UUID,
    payload: QueryRequest,
    current_user: User = Depends(get_current_user),
    db: Session = Depends(get_db),
):
    doc = document_service.get_document_by_id(
        db=db, doc_id=document_id, user_id=current_user.id
    )

    if doc.status != DocumentStatus.COMPLETED:
        raise HTTPException(
            status_code=status.HTTP_400_BAD_REQUEST,
            detail=f"Document is not ready for querying yet. Current status: '{doc.status.value}'.",
        )

    active_user_id = current_user.id
    doc_title = doc.filename
    session = chat_service.get_or_create_session(
        db=db,
        user_id=active_user_id,
        document_id=document_id,
        session_id=payload.session_id,
    )
    active_session_id = session.id
    history = chat_service.get_recent_turns(db=db, session_id=active_session_id)
    db.close()

    def stream_with_persistence():
        for frame in rag.stream_document_query(
            query=payload.question,
            user_id=active_user_id,
            document_id=document_id,
            top_k=payload.top_k,
            doc_title=doc_title,
            history=history,
            session_id=active_session_id,
        ):
            if frame.startswith("data: "):
                try:
                    event = json.loads(frame[6:].strip())
                    if event.get("type") == "done":
                        chat_service.save_conversation_turn(
                            session_id=active_session_id,
                            user_content=payload.question,
                            assistant_content=event.get("answer", ""),
                            citations=event.get("citations", []),
                            is_grounded=event.get("is_grounded", True),
                        )
                except Exception:
                    logger.exception("Failed to persist completed chat turn for session %s", active_session_id)
            yield frame

    return StreamingResponse(
        stream_with_persistence(),
        media_type="text/event-stream",
        headers={
            "Cache-Control": "no-cache",
            "Connection": "keep-alive",
            "X-Accel-Buffering": "no",
        },
    )


@router.get(
    "/{document_id}/file-url",
    response_model=DocumentFileUrlResponse,
    summary="Issue a short-lived S3 pre-signed GET URL for document preview and download",
)
def get_document_file_url(
    document_id: uuid.UUID,
    current_user: User = Depends(get_current_user),
    db: Session = Depends(get_db),
):
    return document_service.get_document_file_url(
        db=db, doc_id=document_id, user_id=current_user.id
    )
