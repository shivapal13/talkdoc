from datetime import datetime
import uuid
from typing import List, Literal, Optional
from pydantic import BaseModel, ConfigDict, Field, field_validator


class QueryRequest(BaseModel):
    question: str = Field(
        ...,
        min_length=1,
        max_length=1000,
        description="The question to ask about the document.",
        examples=["What is the standard probation period for new employees?"],
    )
    top_k: int = Field(
        default=5,
        ge=1,
        le=20,
        description="Number of most relevant chunks to retrieve for context.",
    )
    session_id: Optional[uuid.UUID] = Field(
        default=None,
        description="Optional chat session ID to continue; defaults to the document's active session.",
    )

    @field_validator("question")
    @classmethod
    def _strip_and_require_non_empty(cls, value: str) -> str:
        stripped = value.strip()
        if not stripped:
            raise ValueError("Question cannot be blank.")
        return stripped


class CitationItem(BaseModel):
    source_num: int = Field(..., description="Citation index referenced in the answer (e.g. 1 for [1]).")
    page_number: int = Field(..., description="1-based page number where the excerpt originates.")
    chunk_id: uuid.UUID = Field(..., description="UUID of the cited parent chunk from the Qdrant payload.")
    snippet: str = Field(..., description="Exact textual excerpt used to support the answer.")


class QueryResponse(BaseModel):
    question: str
    answer: str
    citations: List[CitationItem] = Field(default_factory=list)
    top_score: Optional[float] = Field(
        None,
        description="Relevance score of the top retrieved chunk.",
    )
    is_grounded: bool = Field(
        default=True,
        description="False if the question was rejected by the relevance guardrail.",
    )
    session_id: Optional[uuid.UUID] = Field(
        default=None,
        description="Active chat session ID where this turn was persisted.",
    )


class ChatMessageResponse(BaseModel):
    id: uuid.UUID
    role: Literal["user", "assistant"]
    content: str
    citations: List[CitationItem] = Field(default_factory=list)
    is_grounded: bool = True
    created_at: datetime

    model_config = ConfigDict(from_attributes=True)

    @field_validator("role", mode="before")
    @classmethod
    def _unwrap_enum_role(cls, value):
        return value.value if hasattr(value, "value") else value


class ChatHistoryResponse(BaseModel):
    session_id: Optional[uuid.UUID] = None
    document_id: uuid.UUID
    messages: List[ChatMessageResponse] = Field(default_factory=list)
