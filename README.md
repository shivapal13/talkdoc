# TalkDoc

[![Python](https://img.shields.io/badge/Python-3776AB?style=for-the-badge&logo=python&logoColor=white)](https://www.python.org/)
[![FastAPI](https://img.shields.io/badge/FastAPI-009688?style=for-the-badge&logo=fastapi&logoColor=white)](https://fastapi.tiangolo.com/)
[![React](https://img.shields.io/badge/React%2019-20232A?style=for-the-badge&logo=react&logoColor=61DAFB)](https://react.dev/)
[![Vite](https://img.shields.io/badge/Vite-646CFF?style=for-the-badge&logo=vite&logoColor=white)](https://vite.dev/)
[![Tailwind CSS](https://img.shields.io/badge/Tailwind%20CSS-06B6D4?style=for-the-badge&logo=tailwindcss&logoColor=white)](https://tailwindcss.com/)
[![OpenAI](https://img.shields.io/badge/OpenAI-412991?style=for-the-badge&logo=openai&logoColor=white)](https://openai.com/)
[![Qdrant](https://img.shields.io/badge/Qdrant-DC244C?style=for-the-badge&logo=qdrant&logoColor=white)](https://qdrant.tech/)
[![PostgreSQL](https://img.shields.io/badge/PostgreSQL-4169E1?style=for-the-badge&logo=postgresql&logoColor=white)](https://www.postgresql.org/)
[![Celery](https://img.shields.io/badge/Celery-37814A?style=for-the-badge&logo=celery&logoColor=white)](https://docs.celeryq.dev/)
[![Redis](https://img.shields.io/badge/Redis-DC382D?style=for-the-badge&logo=redis&logoColor=white)](https://redis.io/)
[![Amazon S3](https://img.shields.io/badge/Amazon%20S3-569A31?style=for-the-badge&logo=amazons3&logoColor=white)](https://aws.amazon.com/s3/)
[![Docker](https://img.shields.io/badge/Docker-2496ED?style=for-the-badge&logo=docker&logoColor=white)](https://www.docker.com/)

TalkDoc is a document Q&A application where you upload **PDF, TXT, or Markdown** files, ask questions in plain language, and verify every answer against clickable source citations (`[1]`, `[2]`) linked directly to the exact page in the built-in viewer.

---

## Key Features

- **Direct-to-S3 Uploads:** Files upload straight from the browser to Amazon S3 using short-lived pre-signed URLs and SHA-256 integrity checks.
- **Background Indexing:** A Celery + Redis worker parses documents with PyMuPDF, builds two-tier parent/child chunks, and indexes vectors asynchronously without blocking the API.
- **Hybrid Search (Qdrant Cloud):** Combines OpenAI dense embeddings (`text-embedding-3-small`) with lightweight deterministic sparse keyword vectors fused via Reciprocal Rank Fusion (RRF).
- **Grounded Streaming Chat:** Streams responses token-by-token over Server-Sent Events (SSE) using OpenAI (`gpt-4.1-mini`), enforces prompt-delimiter safety, and persists conversation turns per document.
- **Side-by-Side Reader & Citations:** React split view lets you click any `[N]` reference badge to jump straight to that source page.

---

## How It Works

```mermaid
flowchart LR
    U["Browser (React + Vite)"] -->|"1. Request upload URL"| API["FastAPI Backend"]
    U -->|"2. Direct PUT file"| S3["Amazon S3"]
    U -->|"3. Confirm + enqueue job"| API
    API -->|"Queue task"| R["Redis + Celery Worker"]
    R -->|"Download + Parse + Chunk"| R
    R -->|"Embed chunks"| OAI["OpenAI API"]
    R -->|"Store dense + sparse vectors"| Q["Qdrant Cloud"]
    U -->|"4. Ask question (SSE stream)"| API
    API -->|"Hybrid search"| Q
    API -->|"Stream cited answer"| OAI
    API <-->|"Users, documents, chat history"| DB["PostgreSQL"]
```

1. **Upload:** The client computes a SHA-256 hash, requests a pre-signed upload URL (`POST /api/v1/documents/upload-url`), uploads directly to S3, and confirms (`POST /api/v1/documents/confirm`).
2. **Ingest:** The Celery worker verifies file headers and hash, extracts page text, creates parent (`1000`-token) and child (`250`-token) chunks, generates OpenAI embeddings + CRC32 sparse vectors, and upserts them into Qdrant Cloud.
3. **Query:** When you ask a question (`POST /api/v1/documents/{id}/query/stream`), TalkDoc contextualizes follow-ups, retrieves matching parent sections via hybrid RRF search, streams the OpenAI answer, and saves verified citations to PostgreSQL.

---

## Tech Stack

| Layer | Technology |
| :--- | :--- |
| **Frontend** | React 19, Vite, Tailwind CSS v4, Lucide Icons, `react-markdown` (`remark-gfm`) |
| **Backend API** | FastAPI, Uvicorn, Pydantic v2, PyJWT, bcrypt |
| **Database** | PostgreSQL, SQLAlchemy 2, Alembic |
| **Queue & Cache** | Celery, Redis |
| **File Storage** | Amazon S3 (`boto3` SigV4 pre-signed URLs) |
| **AI & Vector DB** | OpenAI API (`gpt-4.1-mini`, `text-embedding-3-small`), Qdrant Cloud, PyMuPDF |

---

## Project Structure

```text
talkdoc/
├── alembic/                 # Database migrations
├── app/
│   ├── ai/                  # Parser, hierarchical chunker, OpenAI client, embeddings, Qdrant store, RAG
│   ├── core/                # Config, DB session, JWT/bcrypt security, S3 storage, Celery & worker
│   ├── models/              # SQLAlchemy models (User, RefreshToken, Document, ProcessingJob, ChatSession, ChatMessage)
│   ├── routes/              # Auth & Document FastAPI routers
│   ├── schemas/             # Pydantic request/response schemas
│   ├── services/            # Auth, Document ingestion, and Chat services
│   └── main.py              # FastAPI app, CORS, security headers, and /health probe
├── frontend/
│   ├── src/
│   │   ├── components/      # AuthModal, Sidebar, UploadDropzone, ChatInterface, PdfViewer, BrandMark
│   │   └── services/        # API client (JWT refresh + SSE) and S3 upload/polling workflow
│   ├── package.json
│   └── vite.config.js
├── Dockerfile
├── docker-compose.yml       # Redis + FastAPI API + Celery worker
└── requirements.txt
```

---

## Getting Started

### Prerequisites

- **Python 3.12+** (Docker uses `python:3.14-slim`) and **Node.js 20+** with `pnpm`
- A **PostgreSQL** database (e.g., Neon)
- A **Qdrant Cloud** cluster (or Qdrant 1.10+)
- An **OpenAI API key**
- An **AWS S3** bucket with CORS configured for your frontend origin (`PUT`, `GET`, `HEAD` allowed)

### 1. Configure Environment Variables

Copy the example file and fill in your credentials:

```bash
cp .env.example .env
```

Key variables in `.env`:

- `DATABASE_URL` — PostgreSQL connection string (`postgresql+psycopg2://...`)
- `REDIS_URL` — Redis URL (default `redis://localhost:6379/0`; overridden automatically inside Docker Compose)
- `QDRANT_URL`, `QDRANT_API_KEY`, `QDRANT_COLLECTION` (default `talkdoc_chunks_v3`)
- `JWT_SECRET` — Strong random string (64+ chars recommended)
- `OPENAI_API_KEY`, `LLM_MODEL` (`gpt-4.1-mini`), `EMBEDDING_MODEL` (`text-embedding-3-small`), `EMBEDDING_DIM` (`1536`)
- `S3_BUCKET`, `S3_REGION`, plus `S3_ACCESS_KEY_ID` / `S3_SECRET_ACCESS_KEY` (optional when running with an AWS IAM Role)
- `CORS_ORIGINS` — JSON list of allowed frontend origins (e.g., `["http://localhost:5173"]`)

### 2. Run with Docker Compose (Backend + Worker + Redis)

Apply database migrations and start all backend services:

```bash
python -m alembic upgrade head
docker compose up --build
```

The API will be available at `http://localhost:8000` (Swagger UI at `/docs`, health probe at `/health`).

### 3. Run Locally Without Docker (API + Worker)

Start Redis first:

```bash
docker compose up -d redis
```

Install Python dependencies, run migrations, and start the API and worker in separate terminals:

```bash
python -m venv venv
# Windows PowerShell: .\venv\Scripts\Activate.ps1
# macOS/Linux: source venv/bin/activate

pip install -r requirements.txt
python -m alembic upgrade head

uvicorn app.main:app --reload
celery -A app.core.celery worker --loglevel=info
```

*(On Windows, add `--pool=solo` to the Celery worker command if needed.)*

### 4. Run the Frontend

```bash
cd frontend
cp .env.example .env
pnpm install
pnpm run dev
```

Open `http://localhost:5173`. In local dev, [vite.config.js](frontend/vite.config.js) proxies `/api` requests to `http://localhost:8000`. For production static hosting, build with `pnpm run build` (`frontend/dist`) and set `VITE_API_BASE_URL` to your backend HTTPS URL.

---

## API Overview

| Method & Endpoint | Description |
| :--- | :--- |
| `GET /health` | Checks PostgreSQL, Redis, and Qdrant connectivity |
| `POST /api/v1/auth/signup`, `POST /login`, `POST /refresh`, `POST /logout`, `GET /me` | Account creation, JWT auth, and refresh token rotation |
| `POST /api/v1/documents/upload-url` | Issues a short-lived S3 pre-signed `PUT` URL and signed upload ticket |
| `POST /api/v1/documents/confirm` | Verifies uploaded S3 object via `HEAD` and queues Celery ingestion |
| `GET /api/v1/documents/`, `GET /{id}`, `DELETE /{id}` | Lists documents, polls processing status/errors, or deletes vectors + S3 + DB rows |
| `GET /api/v1/documents/{id}/file-url` | Returns a temporary pre-signed S3 URL for PDF viewing/download |
| `GET /{id}/chat`, `DELETE /{id}/chat` | Fetches or resets document chat session history |
| `POST /api/v1/documents/{id}/query/stream` | Streams grounded RAG answers and `[N]` citations over SSE |
