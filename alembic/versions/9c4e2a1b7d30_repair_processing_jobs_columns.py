"""repair processing_jobs missing id and document_id columns

Revision ID: 9c4e2a1b7d30
Revises: f5e3ab206f18
Create Date: 2026-12-06 22:32:00.000000

"""
from typing import Sequence, Union

from alembic import op
import sqlalchemy as sa


# revision identifiers, used by Alembic.
revision: str = "9c4e2a1b7d30"
down_revision: Union[str, Sequence[str], None] = "f5e3ab206f18"
branch_labels: Union[str, Sequence[str], None] = None
depends_on: Union[str, Sequence[str], None] = None


def upgrade() -> None:
    """Idempotently repairs processing_jobs if schema drifted from initial migration."""
    bind = op.get_bind()
    insp = sa.inspect(bind)
    cols = {col["name"] for col in insp.get_columns("processing_jobs")}
    pk_cols = insp.get_pk_constraint("processing_jobs").get("constrained_columns") or []
    fks = {
        tuple(fk.get("constrained_columns") or [])
        for fk in insp.get_foreign_keys("processing_jobs")
    }
    indexes = {idx["name"] for idx in insp.get_indexes("processing_jobs")}

    if "id" not in cols:
        op.add_column(
            "processing_jobs",
            sa.Column(
                "id",
                sa.UUID(),
                server_default=sa.text("gen_random_uuid()"),
                nullable=False,
            ),
        )
    if not pk_cols:
        op.create_primary_key("pk_processing_jobs", "processing_jobs", ["id"])

    if "document_id" not in cols:
        op.add_column(
            "processing_jobs",
            sa.Column("document_id", sa.UUID(), nullable=False),
        )
    if ("document_id",) not in fks:
        op.create_foreign_key(
            "processing_jobs_document_id_fkey",
            "processing_jobs",
            "documents",
            ["document_id"],
            ["id"],
            ondelete="CASCADE",
        )
    if "ix_processing_jobs_document_id" not in indexes:
        op.create_index(
            "ix_processing_jobs_document_id",
            "processing_jobs",
            ["document_id"],
            unique=False,
        )


def downgrade() -> None:
    """Repair migration is intentionally non-destructive on downgrade."""
    pass
