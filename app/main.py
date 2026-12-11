from fastapi import Depends, FastAPI, Request, status
from fastapi.middleware.cors import CORSMiddleware
from fastapi.responses import JSONResponse
import redis
from sqlalchemy import text
from sqlalchemy.orm import Session
from app.ai import vector_store
from app.routes.auth import router as auth_router
from app.routes.documents import router as document_router
from app.core.config import settings
from app.core.database import get_db

app = FastAPI()

app.add_middleware(
    CORSMiddleware,
    allow_origins=settings.CORS_ORIGINS,
    allow_credentials=True,
    allow_methods=["GET", "POST", "DELETE", "OPTIONS"],
    allow_headers=["Authorization", "Content-Type"],
)

@app.middleware("http")
async def add_security_headers(request: Request, call_next):
    response = await call_next(request)
    response.headers["X-Content-Type-Options"] = "nosniff"
    response.headers["X-Frame-Options"] = "DENY"
    response.headers["Referrer-Policy"] = "strict-origin-when-cross-origin"
    response.headers["Permissions-Policy"] = "camera=(), microphone=(), geolocation=()"
    return response

app.include_router(
    auth_router,
    prefix=f"{settings.API_V1_STR}/auth",
    tags=["Authentication"],
)

app.include_router(
    document_router,
    prefix=f"{settings.API_V1_STR}/documents",
    tags=["Documents"],
)


@app.get("/")
def root():
    return {
        "project": settings.PROJECT_NAME,
        "status": "online",
        "docs": "/docs",
    }


@app.get("/health")
def health(db: Session = Depends(get_db)):
    checks = {"database": "error", "redis": "error", "qdrant": "error"}

    try:
        db.execute(text("SELECT 1"))
        checks["database"] = "ok"
    except Exception:
        pass

    try:
        with redis.Redis.from_url(settings.REDIS_URL, socket_connect_timeout=2, socket_timeout=2) as client:
            client.ping()
        checks["redis"] = "ok"
    except Exception:
        pass

    try:
        vector_store._get_http_client().get("/collections", timeout=3.0).raise_for_status()
        checks["qdrant"] = "ok"
    except Exception:
        pass

    if all(state == "ok" for state in checks.values()):
        return {"status": "ok", "checks": checks}

    return JSONResponse(
        status_code=status.HTTP_503_SERVICE_UNAVAILABLE,
        content={"status": "degraded", "checks": checks},
    )
