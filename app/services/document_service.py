from datetime import datetime, timezone
import logging
from pathlib import Path
import re
from typing import List, Optional
import uuid

from celery.exceptions import SoftTimeLimitExceeded
from fastapi import HTTPException, status
from sqlalchemy.exc import IntegrityError
from sqlalchemy.orm import Session

from app.ai import vector_store
from app.ai.chunking import chunk_document_hierarchical
from app.ai.embeddings import embed_chunks
from app.ai.parser import DocumentParsingError, parse_document
from app.core import security
from app.core.celery import celery_app
from app.core.config import settings
from app.core.database import SessionLocal
from app.core.storage import (
    HEADER_SIZE,
    FileTooLargeError,
    InvalidFileContentError,
    StorageError,
    UnsupportedFileTypeError,
    build_storage_key,
    compute_file_sha256,
    get_storage,
    resolve_media_type,
    validate_upload,
    validate_upload_metadata,
)
from app.models.document import Document, DocumentStatus, JobStatus, ProcessingJob
from app.models.user import User
from app.schemas.document import (
    ConfirmUploadRequest,
    DocumentDetailResponse,
    DocumentFileUrlResponse,
    DocumentUploadResponse,
    UploadUrlRequest,
    UploadUrlResponse,
)

logger = logging.getLogger(__name__)


def sanitize_filename(filename: Optional[str]) -> str:
    base = (filename or "").replace("\\", "/").split("/")[-1]
    cleaned = re.sub(r'[\x00-\x1f\x7f"]+', "", base).strip()
    return cleaned or "uploaded_document"


def _find_duplicate_document(
    db: Session, user_id: uuid.UUID, content_hash: str
) -> Optional[Document]:
    return (
        db.query(Document)
        .filter(
            Document.user_id == user_id,
            Document.content_hash == content_hash,
            Document.status != DocumentStatus.FAILED,
        )
        .first()
    )


def _raise_duplicate_conflict(existing_doc: Document) -> None:
    raise HTTPException(
        status_code=status.HTTP_409_CONFLICT,
        detail=(
            f"Identical document '{existing_doc.filename}' already exists in your library "
            f"(ID: {existing_doc.id})."
        ),
    )


def process_document_pipeline(document_id: uuid.UUID) -> None:
    storage = get_storage()

    with SessionLocal() as db:
        doc = db.query(Document).filter(Document.id == document_id).first()
        job = (
            db.query(ProcessingJob)
            .filter(ProcessingJob.document_id == document_id)
            .order_by(ProcessingJob.created_at.desc())
            .first()
        )
        if not doc or not job:
            logger.warning("Document or ProcessingJob not found for ID: %s", document_id)
            return

        doc_file_path = doc.file_path
        doc_filename = doc.filename
        doc_file_size = doc.file_size
        doc_expected_hash = doc.content_hash
        doc.status = DocumentStatus.PROCESSING
        job.status = JobStatus.RUNNING
        job.started_at = datetime.now(timezone.utc)
        db.commit()

    logger.info(
        "[1/5] Ingestion started for '%s' (ID: %s, Size: %d bytes)",
        doc_filename,
        document_id,
        doc_file_size,
    )

    try:
        logger.info("[2/5] Downloading file from S3 and parsing via PyMuPDF...")
        with storage.open_local(doc_file_path) as local_path:
            with open(local_path, "rb") as handle:
                validate_upload(doc_filename, handle.read(HEADER_SIZE))

            actual_hash = compute_file_sha256(local_path)
            if doc_expected_hash and actual_hash != doc_expected_hash:
                storage.delete(doc_file_path)
                record_job_failure(
                    document_id, "Uploaded file integrity verification failed."
                )
                return

            extracted_doc = parse_document(local_path)
            logger.info(
                "Extracted %d pages (%d words). Running Two-Tier Hierarchical Chunking...",
                extracted_doc["total_pages"],
                extracted_doc["total_words"],
            )
            h_chunks = chunk_document_hierarchical(extracted_doc)

        parents = h_chunks["parents"]
        children = h_chunks["children"]
        if not parents or not children:
            raise DocumentParsingError("No extractable text chunks found in document.")

        logger.info(
            "Hierarchical Chunking generated %d Parent context chunks and %d Child search chunks.",
            len(parents),
            len(children),
        )

        logger.info(
            "[3/5] Generating %s embeddings for %d Child chunks...",
            settings.EMBEDDING_MODEL,
            len(children),
        )
        child_texts = [c["content"] for c in children]
        embeddings = embed_chunks(child_texts)
        logger.info("Embedding generation complete for all %d child chunks.", len(children))

    except (UnsupportedFileTypeError, InvalidFileContentError) as e:
        logger.warning("Uploaded S3 content rejected for %s: %s", document_id, e)
        storage.delete(doc_file_path)
        record_job_failure(document_id, str(e))
        return
    except DocumentParsingError as e:
        logger.warning("Parsing validation failed for %s: %s", document_id, e)
        record_job_failure(document_id, str(e))
        return
    except StorageError as e:
        logger.warning("S3 download failed for %s: %s", document_id, e)
        record_job_failure(document_id, str(e))
        return
    except SoftTimeLimitExceeded:
        logger.error("Document processing timed out for %s", document_id)
        record_job_failure(document_id, "Document processing timed out. Please try again.")
        return
    except Exception as e:
        logger.exception("Processing failure during AI extraction for %s: %s", document_id, e)
        record_job_failure(
            document_id, "Document processing failed. Please try re-uploading the file."
        )
        return

    try:
        with SessionLocal() as db:
            doc = db.query(Document).filter(Document.id == document_id).first()
            job = (
                db.query(ProcessingJob)
                .filter(ProcessingJob.document_id == document_id)
                .order_by(ProcessingJob.created_at.desc())
                .first()
            )
            if not doc or not job:
                return

            vector_store.delete_by_document(document_id=doc.id, user_id=doc.user_id)

            logger.info(
                "[4/4] Upserting %d child vectors with full parent context into Qdrant collection '%s'...",
                len(children),
                settings.QDRANT_COLLECTION,
            )
            parent_map = {p["id"]: p for p in parents}
            child_ids = [c["id"] for c in children]
            vector_store.upsert_chunks(
                chunks=children,
                embeddings=embeddings,
                chunk_ids=child_ids,
                user_id=doc.user_id,
                document_id=doc.id,
                parent_map=parent_map,
            )
            logger.info("Qdrant indexing complete; vectors and parent payloads ready.")

            doc.metadata_ = {
                "title": extracted_doc["metadata"].get("title") or doc_filename,
                "page_count": extracted_doc["total_pages"],
                "word_count": extracted_doc["total_words"],
                "parent_chunks_count": len(parents),
                "child_chunks_count": len(children),
                "chunk_count": len(children),
                **extracted_doc["metadata"],
            }
            doc.embedding_model = settings.EMBEDDING_MODEL
            doc.status = DocumentStatus.COMPLETED
            job.status = JobStatus.SUCCEEDED
            job.completed_at = datetime.now(timezone.utc)
            db.commit()
            logger.info(
                "Document '%s' (ID: %s) fully processed and COMPLETED!",
                doc_filename,
                document_id,
            )

    except SoftTimeLimitExceeded:
        logger.error("Document persistence timed out for %s", document_id)
        record_job_failure(document_id, "Document processing timed out. Please try again.")
    except Exception as e:
        logger.exception("Storage failure during DB/Qdrant persistence for %s: %s", document_id, e)
        record_job_failure(
            document_id, "Document indexing failed due to an internal error. Please try again."
        )


def record_job_failure(document_id: uuid.UUID, error_msg: str) -> None:
    try:
        with SessionLocal() as db:
            doc = db.query(Document).filter(Document.id == document_id).first()
            job = (
                db.query(ProcessingJob)
                .filter(ProcessingJob.document_id == document_id)
                .order_by(ProcessingJob.created_at.desc())
                .first()
            )
            if doc:
                doc.status = DocumentStatus.FAILED
            if job:
                job.status = JobStatus.FAILED
                job.error_message = error_msg
                job.completed_at = datetime.now(timezone.utc)
            db.commit()
    except Exception as ex:
        logger.error("Failed to persist error state for document %s: %s", document_id, ex)


def create_upload_url(
    db: Session,
    user: User,
    payload: UploadUrlRequest,
) -> UploadUrlResponse:
    safe_filename = sanitize_filename(payload.filename)
    content_hash = payload.content_hash.lower()

    try:
        extension, canonical_type = validate_upload_metadata(
            filename=safe_filename,
            file_size=payload.file_size,
            content_type=payload.content_type,
        )
    except (UnsupportedFileTypeError, InvalidFileContentError) as e:
        raise HTTPException(status_code=status.HTTP_400_BAD_REQUEST, detail=str(e))
    except FileTooLargeError as e:
        raise HTTPException(
            status_code=status.HTTP_413_CONTENT_TOO_LARGE, detail=str(e)
        )

    existing_doc = _find_duplicate_document(db, user.id, content_hash)
    if existing_doc:
        _raise_duplicate_conflict(existing_doc)

    doc_id = uuid.uuid4()
    key = build_storage_key(user.id, doc_id, extension)

    try:
        storage = get_storage()
        upload_url = storage.create_presigned_upload_url(
            key=key, content_type=canonical_type
        )
    except StorageError as e:
        raise HTTPException(status_code=status.HTTP_503_SERVICE_UNAVAILABLE, detail=str(e))

    upload_token = security.create_upload_ticket(
        user_id=user.id,
        doc_id=doc_id,
        key=key,
        filename=safe_filename,
        content_hash=content_hash,
        expires_seconds=settings.S3_PRESIGN_EXPIRE_SECONDS + 300,
    )

    return UploadUrlResponse(
        document_id=doc_id,
        upload_url=upload_url,
        upload_token=upload_token,
        content_type=canonical_type,
        expires_in=settings.S3_PRESIGN_EXPIRE_SECONDS,
    )


def confirm_upload(
    db: Session,
    user: User,
    payload: ConfirmUploadRequest,
) -> DocumentUploadResponse:
    ticket = security.decode_upload_ticket(payload.upload_token)
    if not ticket or ticket.get("sub") != str(user.id):
        raise HTTPException(
            status_code=status.HTTP_400_BAD_REQUEST,
            detail="Invalid or expired upload session. Please try uploading again.",
        )

    try:
        doc_id = uuid.UUID(ticket["doc_id"])
    except (KeyError, ValueError):
        raise HTTPException(
            status_code=status.HTTP_400_BAD_REQUEST,
            detail="Invalid upload session.",
        )

    key = ticket["key"]
    safe_filename = ticket["filename"]
    content_hash = ticket["content_hash"]
    file_type = Path(safe_filename).suffix.lstrip(".").lower()

    already_created = (
        db.query(Document)
        .filter(Document.id == doc_id, Document.user_id == user.id)
        .first()
    )
    if already_created:
        return DocumentUploadResponse(
            document_id=already_created.id,
            filename=already_created.filename,
            file_size=already_created.file_size,
            status=already_created.status,
            message="Document uploaded successfully. Processing started.",
        )

    storage = get_storage()
    try:
        actual_size = storage.head_object(key)
    except StorageError as e:
        raise HTTPException(status_code=status.HTTP_400_BAD_REQUEST, detail=str(e))

    max_bytes = settings.MAX_UPLOAD_SIZE_MB * 1024 * 1024
    if actual_size <= 0:
        storage.delete(key)
        raise HTTPException(
            status_code=status.HTTP_400_BAD_REQUEST,
            detail="The uploaded file is empty.",
        )
    if actual_size > max_bytes:
        storage.delete(key)
        raise HTTPException(
            status_code=status.HTTP_413_CONTENT_TOO_LARGE,
            detail=f"File exceeds the {settings.MAX_UPLOAD_SIZE_MB} MB limit.",
        )

    existing_doc = _find_duplicate_document(db, user.id, content_hash)
    if existing_doc:
        storage.delete(key)
        _raise_duplicate_conflict(existing_doc)

    doc = Document(
        id=doc_id,
        user_id=user.id,
        filename=safe_filename,
        file_path=key,
        file_type=file_type,
        file_size=actual_size,
        content_hash=content_hash,
        status=DocumentStatus.PENDING,
        metadata_={},
    )
    job = ProcessingJob(
        document_id=doc_id,
        status=JobStatus.PENDING,
        attempt=1,
    )
    db.add(doc)
    db.add(job)
    try:
        db.commit()
    except IntegrityError:
        db.rollback()
        storage.delete(key)
        raise HTTPException(
            status_code=status.HTTP_400_BAD_REQUEST,
            detail="Could not register uploaded document.",
        )
    db.refresh(doc)

    try:
        task = celery_app.send_task("process_document_task", args=[str(doc_id)])
        job.celery_task_id = task.id
        db.commit()
    except Exception:
        logger.exception("Failed to queue processing task for document %s; rolling back", doc_id)
        db.delete(doc)
        db.commit()
        storage.delete(key)
        raise HTTPException(
            status_code=status.HTTP_503_SERVICE_UNAVAILABLE,
            detail="Document processing queue is temporarily unavailable. Please try again.",
        )

    return DocumentUploadResponse(
        document_id=doc.id,
        filename=doc.filename,
        file_size=doc.file_size,
        status=doc.status,
        message="Document uploaded successfully. Processing started.",
    )


def get_user_documents(
    db: Session,
    user_id: uuid.UUID,
    limit: int = 100,
) -> List[Document]:
    return (
        db.query(Document)
        .filter(Document.user_id == user_id)
        .order_by(Document.created_at.desc())
        .limit(limit)
        .all()
    )


def get_document_by_id(
    db: Session, doc_id: uuid.UUID, user_id: uuid.UUID
) -> DocumentDetailResponse:
    doc = (
        db.query(Document)
        .filter(Document.id == doc_id, Document.user_id == user_id)
        .first()
    )
    if not doc:
        raise HTTPException(
            status_code=status.HTTP_404_NOT_FOUND,
            detail="Document not found.",
        )

    latest_job = (
        db.query(ProcessingJob)
        .filter(ProcessingJob.document_id == doc_id)
        .order_by(ProcessingJob.created_at.desc())
        .first()
    )

    return DocumentDetailResponse(
        id=doc.id,
        filename=doc.filename,
        file_type=doc.file_type,
        file_size=doc.file_size,
        status=doc.status,
        metadata_=doc.metadata_,
        created_at=doc.created_at,
        updated_at=doc.updated_at,
        error_message=latest_job.error_message if latest_job else None,
    )


def delete_document(
    db: Session, doc_id: uuid.UUID, user_id: uuid.UUID
) -> None:
    doc = (
        db.query(Document)
        .filter(Document.id == doc_id, Document.user_id == user_id)
        .first()
    )
    if not doc:
        raise HTTPException(
            status_code=status.HTTP_404_NOT_FOUND,
            detail="Document not found.",
        )

    vector_store.delete_by_document(document_id=doc.id, user_id=user_id)

    storage = get_storage()
    if not storage.delete(doc.file_path):
        raise HTTPException(
            status_code=status.HTTP_502_BAD_GATEWAY,
            detail="Failed to remove file from storage. Please try again.",
        )

    db.delete(doc)
    db.commit()


def get_document_file_url(
    db: Session, doc_id: uuid.UUID, user_id: uuid.UUID
) -> DocumentFileUrlResponse:
    doc = (
        db.query(Document)
        .filter(Document.id == doc_id, Document.user_id == user_id)
        .first()
    )
    if not doc:
        raise HTTPException(
            status_code=status.HTTP_404_NOT_FOUND,
            detail="Document not found.",
        )

    media_type = resolve_media_type(doc.file_type)
    try:
        storage = get_storage()
        url = storage.create_presigned_download_url(
            key=doc.file_path,
            filename=doc.filename,
            media_type=media_type,
        )
    except StorageError as e:
        raise HTTPException(status_code=status.HTTP_503_SERVICE_UNAVAILABLE, detail=str(e))

    return DocumentFileUrlResponse(
        url=url,
        filename=doc.filename,
        media_type=media_type,
        expires_in=settings.S3_PRESIGN_EXPIRE_SECONDS,
    )
