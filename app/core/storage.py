from contextlib import contextmanager
import hashlib
import logging
from pathlib import Path
import tempfile
from typing import Optional
from urllib.parse import quote
import uuid
import boto3
from botocore.config import Config
from botocore.exceptions import BotoCoreError, ClientError

from app.core.config import settings

logger = logging.getLogger(__name__)

EXTENSION_MEDIA_TYPES = {
    ".pdf": "application/pdf",
    ".txt": "text/plain",
    ".md": "text/markdown",
}
ALLOWED_EXTENSIONS = set(EXTENSION_MEDIA_TYPES.keys())
PDF_MAGIC = b"%PDF"
HEADER_SIZE = 8 * 1024
HASH_CHUNK_SIZE = 64 * 1024


class StorageError(Exception):
    pass


class UnsupportedFileTypeError(StorageError):
    pass


class InvalidFileContentError(StorageError):
    pass


class FileTooLargeError(StorageError):
    pass


def resolve_media_type(filename_or_type: str) -> str:
  
    raw = (filename_or_type or "").strip().lower()
    ext = raw if raw.startswith(".") else (Path(raw).suffix or f".{raw}")
    return EXTENSION_MEDIA_TYPES.get(ext, "application/octet-stream")


def validate_upload_metadata(
    filename: str,
    file_size: int,
    content_type: Optional[str] = None,
) -> tuple[str, str]:
   
    extension = Path(filename or "").suffix.lower()
    if extension not in ALLOWED_EXTENSIONS:
        raise UnsupportedFileTypeError(
            f"Unsupported file type '{extension}'. Allowed: {', '.join(sorted(ALLOWED_EXTENSIONS))}"
        )

    max_bytes = settings.MAX_UPLOAD_SIZE_MB * 1024 * 1024
    if file_size <= 0:
        raise InvalidFileContentError("The uploaded file is empty.")
    if file_size > max_bytes:
        raise FileTooLargeError(f"File exceeds the {settings.MAX_UPLOAD_SIZE_MB} MB limit.")

    canonical_type = EXTENSION_MEDIA_TYPES[extension]
    normalized_ct = (content_type or "").split(";")[0].strip().lower()
    if (
        normalized_ct
        and normalized_ct != "application/octet-stream"
        and normalized_ct != canonical_type
    ):
        raise UnsupportedFileTypeError(
            f"Content type '{normalized_ct}' does not match extension '{extension}'."
        )

    return extension, canonical_type


def validate_upload(filename: str, header: bytes) -> str:
   
    extension = Path(filename or "").suffix.lower()
    if extension not in ALLOWED_EXTENSIONS:
        raise UnsupportedFileTypeError(
            f"Unsupported file type '{extension}'. Allowed: {', '.join(sorted(ALLOWED_EXTENSIONS))}"
        )

    if not header:
        raise InvalidFileContentError("The uploaded file is empty.")

    if extension == ".pdf":
        if not header.startswith(PDF_MAGIC):
            raise InvalidFileContentError(
                "Invalid PDF file (corrupt or disguised file)."
            )
    elif b"\x00" in header:
       
        raise InvalidFileContentError("This does not look like a valid text file.")

    return extension


def build_storage_key(user_id: uuid.UUID, doc_id: uuid.UUID, extension: str) -> str:
    return f"{user_id}/{doc_id}{extension}"


def compute_file_sha256(path: Path) -> str:
  
    hasher = hashlib.sha256()
    with open(path, "rb") as handle:
        while chunk := handle.read(HASH_CHUNK_SIZE):
            hasher.update(chunk)
    return hasher.hexdigest()


def _build_inline_content_disposition(filename: str) -> str:
    ascii_fallback = "".join(ch if 32 <= ord(ch) < 127 and ch not in {'"', "\\"} else "_" for ch in filename)
    ascii_fallback = ascii_fallback or "document"
    encoded = quote(filename, safe="")
    return f"inline; filename=\"{ascii_fallback}\"; filename*=UTF-8''{encoded}"


class S3Storage:
    

    def __init__(
        self,
        *,
        bucket: str,
        region: str,
        access_key_id: Optional[str] = None,
        secret_access_key: Optional[str] = None,
    ):
        self.bucket = bucket
        client_kwargs: dict = {
            "region_name": region,
            "config": Config(signature_version="s3v4"),
        }
        if access_key_id and secret_access_key:
            client_kwargs["aws_access_key_id"] = access_key_id
            client_kwargs["aws_secret_access_key"] = secret_access_key
        self.client = boto3.client("s3", **client_kwargs)

    def create_presigned_upload_url(
        self,
        key: str,
        content_type: str,
        expires_in: Optional[int] = None,
    ) -> str:
        ttl = expires_in or settings.S3_PRESIGN_EXPIRE_SECONDS
        try:
            return self.client.generate_presigned_url(
                "put_object",
                Params={
                    "Bucket": self.bucket,
                    "Key": key,
                    "ContentType": content_type,
                },
                ExpiresIn=ttl,
            )
        except (ClientError, BotoCoreError) as exc:
            logger.exception("Failed to generate S3 pre-signed upload URL for key %s", key)
            raise StorageError("Could not prepare document upload.") from exc

    def create_presigned_download_url(
        self,
        key: str,
        filename: str,
        media_type: str,
        expires_in: Optional[int] = None,
    ) -> str:
        ttl = expires_in or settings.S3_PRESIGN_EXPIRE_SECONDS
        try:
            return self.client.generate_presigned_url(
                "get_object",
                Params={
                    "Bucket": self.bucket,
                    "Key": key,
                    "ResponseContentType": media_type,
                    "ResponseContentDisposition": _build_inline_content_disposition(filename),
                },
                ExpiresIn=ttl,
            )
        except (ClientError, BotoCoreError) as exc:
            logger.exception("Failed to generate S3 pre-signed download URL for key %s", key)
            raise StorageError("Could not prepare document download.") from exc

    def head_object(self, key: str) -> int:
      
        try:
            response = self.client.head_object(Bucket=self.bucket, Key=key)
            return int(response["ContentLength"])
        except ClientError as exc:
            code = str(exc.response.get("Error", {}).get("Code", ""))
            if code in {"404", "NoSuchKey", "NotFound"}:
                raise StorageError("Uploaded file was not found in storage.") from exc
            logger.exception("S3 head_object failed for key %s", key)
            raise StorageError("Could not verify uploaded file in storage.") from exc
        except BotoCoreError as exc:
            logger.exception("S3 head_object failed for key %s", key)
            raise StorageError("Could not verify uploaded file in storage.") from exc

    @contextmanager
    def open_local(self, key: str):
        suffix = Path(key).suffix

        with tempfile.NamedTemporaryFile(suffix=suffix, delete=False) as tmp:
            tmp_path = Path(tmp.name)

        try:
            self.client.download_file(self.bucket, key, str(tmp_path))
            yield tmp_path
        except ClientError as exc:
            code = str(exc.response.get("Error", {}).get("Code", ""))
            if code in {"404", "NoSuchKey", "NotFound"}:
                raise StorageError("Stored file not found in S3.") from exc
            logger.exception("S3 download failed for key %s", key)
            raise StorageError("Could not retrieve stored file.") from exc
        except BotoCoreError as exc:
            logger.exception("S3 download failed for key %s", key)
            raise StorageError("Could not retrieve stored file.") from exc
        finally:
            tmp_path.unlink(missing_ok=True)

    def delete(self, key: str) -> bool:
        try:
            self.client.delete_object(Bucket=self.bucket, Key=key)
            return True
        except (ClientError, BotoCoreError):
            logger.exception("Failed to delete S3 object: %s", key)
            return False


_storage: Optional[S3Storage] = None
_storage_key: Optional[tuple[str, str, Optional[str], Optional[str]]] = None


def get_storage() -> S3Storage:
    global _storage, _storage_key

    if not settings.S3_BUCKET:
        raise StorageError("S3_BUCKET is not configured.")

    access_key = (settings.S3_ACCESS_KEY_ID or "").strip() or None
    secret_key = (settings.S3_SECRET_ACCESS_KEY or "").strip() or None
    if bool(access_key) != bool(secret_key):
        raise StorageError("Both S3_ACCESS_KEY_ID and S3_SECRET_ACCESS_KEY must be set together.")

    key = (settings.S3_BUCKET, settings.S3_REGION, access_key, secret_key)
    if _storage is None or _storage_key != key:
        _storage = S3Storage(
            bucket=settings.S3_BUCKET,
            region=settings.S3_REGION,
            access_key_id=access_key,
            secret_access_key=secret_key,
        )
        _storage_key = key

    return _storage
