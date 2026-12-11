import uuid
from datetime import datetime
from typing import Any, Dict, Optional
from pydantic import BaseModel, ConfigDict, Field

from app.models.document import DocumentStatus


class UploadUrlRequest(BaseModel):
    filename: str = Field(..., min_length=1, max_length=255)
    file_size: int = Field(..., ge=1)
    content_hash: str = Field(..., pattern=r"^[a-fA-F0-9]{64}$")
    content_type: Optional[str] = Field(None, max_length=128)


class UploadUrlResponse(BaseModel):
    document_id: uuid.UUID
    upload_url: str
    upload_token: str
    content_type: str
    expires_in: int


class ConfirmUploadRequest(BaseModel):
    upload_token: str = Field(..., min_length=10)


class DocumentFileUrlResponse(BaseModel):
    url: str
    filename: str
    media_type: str
    expires_in: int


class DocumentResponse(BaseModel):
    id: uuid.UUID
    filename: str
    file_type: str
    file_size: int
    status: DocumentStatus
    metadata: Dict[str, Any] = Field(default_factory=dict, alias="metadata_")
    created_at: datetime
    updated_at: datetime

    model_config = ConfigDict(from_attributes=True, populate_by_name=True)


class DocumentUploadResponse(BaseModel):
    document_id: uuid.UUID
    filename: str
    file_size: int
    status: DocumentStatus
    message: str


class DocumentDetailResponse(DocumentResponse):
    error_message: Optional[str] = None
