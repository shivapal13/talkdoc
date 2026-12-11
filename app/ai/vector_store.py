import logging
import uuid
import httpx

from app.core.config import settings

logger = logging.getLogger(__name__)

UPSERT_BATCH_SIZE = 64
PAYLOAD_INDEX_FIELDS = ("user_id", "document_id", "parent_chunk_id")

_http_client: httpx.Client | None = None
_http_client_key: tuple[str, str] | None = None
_initialized_collections: set[tuple[str, str]] = set()


def _get_http_client() -> httpx.Client:
    global _http_client, _http_client_key

    base_url = settings.QDRANT_URL.rstrip("/")
    api_key = (settings.QDRANT_API_KEY or "").strip()
    key = (base_url, api_key)

    if _http_client is None or _http_client_key != key:
        headers = {"api-key": api_key} if api_key else {}
        _http_client = httpx.Client(
            base_url=base_url,
            headers=headers,
            timeout=httpx.Timeout(120.0, connect=10.0),
            limits=httpx.Limits(max_connections=20, max_keepalive_connections=10),
        )
        _http_client_key = key

    return _http_client


def _extract_points(res_json: dict) -> list[dict]:
    data = res_json.get("result", {})
    raw_points = data.get("points") if isinstance(data, dict) and "points" in data else data
    if not isinstance(raw_points, list):
        return []
    return [
        {
            "id": str(p.get("id")),
            "score": float(p.get("score", 0.0)),
            "payload": p.get("payload") or {},
        }
        for p in raw_points
    ]


def ensure_collection_exists() -> None:
    base_url = settings.QDRANT_URL.rstrip("/")
    collection_name = settings.QDRANT_COLLECTION
    cache_key = (base_url, collection_name)

    client = _get_http_client()
    res = client.get(f"/collections/{collection_name}")
    if res.status_code == 404:
        logger.info("Creating Qdrant collection '%s' via REST API...", collection_name)
        create_payload = {
            "vectors": {
                "dense": {
                    "size": settings.EMBEDDING_DIM,
                    "distance": "Cosine",
                }
            },
            "sparse_vectors": {
                "sparse": {
                    "modifier": "idf",
                    "index": {"on_disk": False},
                }
            },
        }
        create_res = client.put(f"/collections/{collection_name}", json=create_payload)
        create_res.raise_for_status()
        _initialized_collections.discard(cache_key)
    else:
        res.raise_for_status()
        dense_cfg = (
            res.json()
            .get("result", {})
            .get("config", {})
            .get("params", {})
            .get("vectors", {})
            .get("dense", {})
        )
        existing_size = dense_cfg.get("size")
        if existing_size is not None and int(existing_size) != settings.EMBEDDING_DIM:
            raise RuntimeError(
                f"Qdrant collection '{collection_name}' has {existing_size}-dim vectors, "
                f"but EMBEDDING_DIM is {settings.EMBEDDING_DIM}. "
                "Update QDRANT_COLLECTION or recreate the collection."
            )

    if cache_key in _initialized_collections:
        return

    for field in PAYLOAD_INDEX_FIELDS:
        idx_res = client.put(
            f"/collections/{collection_name}/index",
            json={"field_name": field, "field_schema": "keyword"},
        )
        idx_res.raise_for_status()
    _initialized_collections.add(cache_key)


def upsert_chunks(
    chunks: list[dict],
    embeddings: list[dict],
    chunk_ids: list[uuid.UUID],
    user_id: uuid.UUID,
    document_id: uuid.UUID,
    parent_map: dict[uuid.UUID, dict] | None = None,
) -> None:
    if not (len(chunks) == len(embeddings) == len(chunk_ids)):
        raise ValueError("chunks, embeddings and chunk_ids must have the same length.")
    if not chunks:
        return

    ensure_collection_exists()
    collection_name = settings.QDRANT_COLLECTION

    points = []
    for chunk, emb, cid in zip(chunks, embeddings, chunk_ids):
        parent_id = chunk.get("parent_id")
        parent_chunk = parent_map.get(parent_id) if (parent_map and parent_id) else None

        points.append(
            {
                "id": str(cid),
                "vector": {
                    "dense": emb["dense"],
                    "sparse": emb["sparse"],
                },
                "payload": {
                    "user_id": str(user_id),
                    "document_id": str(document_id),
                    "parent_chunk_id": str(parent_id) if parent_id else None,
                    "parent_text": parent_chunk["content"] if parent_chunk else chunk["content"],
                    "parent_page_start": parent_chunk["page_number"] if parent_chunk else chunk["page_number"],
                    "parent_page_end": parent_chunk["page_end"] if parent_chunk else chunk.get("page_end", chunk["page_number"]),
                    "chunk_id": str(cid),
                    "chunk_index": chunk["chunk_index"],
                    "page_number": chunk["page_number"],
                    "page_end": chunk.get("page_end", chunk["page_number"]),
                    "chunk_text": chunk["content"],
                    "metadata": chunk["metadata"],
                },
            }
        )

    client = _get_http_client()
    for start in range(0, len(points), UPSERT_BATCH_SIZE):
        batch = points[start : start + UPSERT_BATCH_SIZE]
        res = client.put(
            f"/collections/{collection_name}/points?wait=true",
            json={"points": batch},
        )
        res.raise_for_status()


def search_hybrid(
    query_dense: list[float],
    query_sparse: dict,
    user_id: uuid.UUID,
    document_id: uuid.UUID,
    limit: int = 5,
    score_threshold: float | None = None,
) -> list[dict]:
    collection_name = settings.QDRANT_COLLECTION
    filter_clause = {
        "must": [
            {"key": "user_id", "match": {"value": str(user_id)}},
            {"key": "document_id", "match": {"value": str(document_id)}},
        ]
    }
    dense_prefetch: dict = {
        "query": query_dense,
        "using": "dense",
        "filter": filter_clause,
        "limit": limit * 2,
    }
    if score_threshold is not None:
        dense_prefetch["score_threshold"] = score_threshold

    query_body = {
        "prefetch": [
            dense_prefetch,
            {
                "query": query_sparse,
                "using": "sparse",
                "filter": filter_clause,
                "limit": limit * 2,
            },
        ],
        "query": {"fusion": "rrf"},
        "limit": limit,
        "with_payload": True,
        "with_vector": False,
    }

    try:
        res = _get_http_client().post(
            f"/collections/{collection_name}/points/query",
            json=query_body,
        )
        res.raise_for_status()
        return _extract_points(res.json())
    except Exception as e:
        logger.error("Hybrid search query failed, falling back to dense search: %s", e, exc_info=True)

    return search_dense(
        query_dense=query_dense,
        user_id=user_id,
        document_ids=[document_id],
        limit=limit,
        score_threshold=score_threshold,
    )


def search_dense(
    query_dense: list[float],
    user_id: uuid.UUID,
    document_ids: list[uuid.UUID] | None = None,
    limit: int = 5,
    score_threshold: float | None = None,
) -> list[dict]:
    if document_ids is not None and not document_ids:
        return []

    must = [{"key": "user_id", "match": {"value": str(user_id)}}]
    if document_ids is not None:
        must.append({"key": "document_id", "match": {"any": [str(d) for d in document_ids]}})

    query_body: dict = {
        "query": query_dense,
        "using": "dense",
        "filter": {"must": must},
        "limit": limit,
        "with_payload": True,
        "with_vector": False,
    }
    if score_threshold is not None:
        query_body["score_threshold"] = score_threshold

    res = _get_http_client().post(
        f"/collections/{settings.QDRANT_COLLECTION}/points/query",
        json=query_body,
    )
    res.raise_for_status()
    return _extract_points(res.json())


def delete_by_document(document_id: uuid.UUID, user_id: uuid.UUID) -> None:
    collection_name = settings.QDRANT_COLLECTION
    client = _get_http_client()
    res = client.get(f"/collections/{collection_name}")
    if res.status_code == 404:
        return
    res.raise_for_status()

    delete_payload = {
        "filter": {
            "must": [
                {"key": "user_id", "match": {"value": str(user_id)}},
                {"key": "document_id", "match": {"value": str(document_id)}},
            ]
        }
    }
    res = client.post(
        f"/collections/{collection_name}/points/delete?wait=true",
        json=delete_payload,
    )
    res.raise_for_status()
