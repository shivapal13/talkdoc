import httpx

from app.core.config import settings

_client: httpx.Client | None = None
_client_key: tuple[str, str] | None = None


def get_openai_client() -> httpx.Client:
    global _client, _client_key

    api_key = (settings.OPENAI_API_KEY or "").strip()
    if not api_key:
        raise RuntimeError("OPENAI_API_KEY is not configured.")

    base_url = settings.OPENAI_BASE_URL.rstrip("/")
    key = (base_url, api_key)
    if _client is None or _client_key != key:
        _client = httpx.Client(
            base_url=base_url,
            headers={
                "Authorization": f"Bearer {api_key}",
                "Content-Type": "application/json",
            },
            timeout=httpx.Timeout(60.0, connect=10.0, read=60.0),
            limits=httpx.Limits(max_connections=20, max_keepalive_connections=10),
        )
        _client_key = key

    return _client
