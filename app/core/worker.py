import logging
import uuid
from app.core.celery import celery_app
from app.services.document_service import process_document_pipeline

logger = logging.getLogger(__name__)


@celery_app.task(
    name="process_document_task",
    soft_time_limit=240,
    time_limit=300,
)
def process_document_task(document_id: str):
    logger.info("Received processing task for document_id: %s", document_id)
    process_document_pipeline(uuid.UUID(document_id))
