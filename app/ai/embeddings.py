from collections import Counter
import logging
import re
import zlib

from app.ai.openai_client import get_openai_client
from app.core.config import settings

logger = logging.getLogger(__name__)

_SPARSE_TOKEN_RE = re.compile(r"[a-z0-9]+")
_STOPWORDS = frozenset({
    "a", "an", "and", "are", "as", "at", "be", "been", "being", "but", "by",
    "can", "could", "did", "do", "does", "for", "from", "had", "has", "have",
    "he", "her", "here", "him", "his", "how", "if", "in", "into", "is", "it",
    "its", "me", "my", "no", "not", "of", "on", "or", "our", "out", "she",
    "should", "so", "some", "such", "than", "that", "the", "their", "them",
    "then", "there", "these", "they", "this", "those", "to", "too", "us",
    "was", "we", "were", "what", "when", "where", "which", "who", "why",
    "will", "with", "would", "you", "your",
})


def _compute_sparse(text: str) -> dict:
    tokens = [
        t for t in _SPARSE_TOKEN_RE.findall(text.lower())
        if (len(t) >= 2 or t.isdigit()) and t not in _STOPWORDS
    ]
    counts = Counter(tokens)
    if not counts:
        return {"indices": [], "values": []}

    # Merge hash collisions so every sparse index in Qdrant remains unique.
    bucketed: dict[int, float] = {}
    for token, count in counts.items():
        idx = zlib.crc32(token.encode("utf-8"))
        bucketed[idx] = bucketed.get(idx, 0.0) + float(count)

    indices = sorted(bucketed.keys())
    return {"indices": indices, "values": [bucketed[idx] for idx in indices]}


def _request_dense_batch(texts: list[str]) -> list[list[float]]:
    client = get_openai_client()
    payload: dict = {
        "model": settings.EMBEDDING_MODEL,
        "input": texts,
    }
    if "text-embedding-3" in settings.EMBEDDING_MODEL:
        payload["dimensions"] = settings.EMBEDDING_DIM

    res = client.post("/embeddings", json=payload)
    res.raise_for_status()

    items = sorted(res.json().get("data", []), key=lambda item: item["index"])
    if len(items) != len(texts):
        raise RuntimeError(
            f"Embeddings API returned {len(items)} vectors for {len(texts)} inputs."
        )

    vectors = [item["embedding"] for item in items]
    if any(len(vec) != settings.EMBEDDING_DIM for vec in vectors):
        actual_dim = len(vectors[0]) if vectors else 0
        raise RuntimeError(
            f"Embedding dimension mismatch: expected {settings.EMBEDDING_DIM}, got {actual_dim}."
        )
    return vectors


def _encode(texts: list[str], batch_size: int) -> list[dict]:
    if not texts:
        return []
    if any(not t or not t.strip() for t in texts):
        raise ValueError("Cannot embed empty text (check the chunker output).")

    results: list[dict] = []
    total_batches = (len(texts) + batch_size - 1) // batch_size

    for i in range(0, len(texts), batch_size):
        batch_num = (i // batch_size) + 1
        batch = texts[i : i + batch_size]
        logger.info("Embedding batch %d/%d (%d chunks)...", batch_num, total_batches, len(batch))

        dense_vectors = _request_dense_batch(batch)
        for text, dense in zip(batch, dense_vectors):
            results.append({"dense": dense, "sparse": _compute_sparse(text)})

    return results


def embed_chunks(texts: list[str], batch_size: int = 64) -> list[dict]:
    return _encode(texts, batch_size)


def embed_query(query: str) -> dict:
    return _encode([query], 1)[0]
