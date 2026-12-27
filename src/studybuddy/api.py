"""FastAPI interface and a small local browser UI for StudyBuddy RAG."""

import logging
import os
from contextlib import asynccontextmanager
from pathlib import Path
from threading import Lock
from typing import Annotated
from uuid import UUID

from fastapi import FastAPI, File, HTTPException, UploadFile
from fastapi.responses import FileResponse
from fastapi.staticfiles import StaticFiles
from pydantic import BaseModel, Field, field_validator

from .ingestion import extract_text
from .service import Settings, StudyBuddyService

logger = logging.getLogger(__name__)


@asynccontextmanager
async def lifespan(app: FastAPI):
    # Tests can supply an isolated service before starting the application.
    if getattr(app.state, "service", None) is None:
        service = get_service()
        result = service.seed_if_empty()
        logger.info("Startup sample notes added: %s", result["documents_added"])
    yield


app = FastAPI(title="StudyBuddy RAG", version="0.2.0", lifespan=lifespan)
app.mount(
    "/assets", StaticFiles(directory=Path(__file__).parent / "static"), name="assets"
)
_service_lock = Lock()
MAX_UPLOAD_BYTES = 10 * 1024 * 1024


class DocumentRequest(BaseModel):
    title: str = Field(min_length=1, max_length=160)
    text: str = Field(min_length=20, max_length=500_000)

    @field_validator("title", "text")
    @classmethod
    def reject_whitespace_only(cls, value: str) -> str:
        value = value.strip()
        if not value:
            raise ValueError("value must contain non-whitespace characters")
        return value


class AskRequest(BaseModel):
    question: str = Field(min_length=3, max_length=2_000)
    top_k: int = Field(default=4, ge=1, le=20)

    @field_validator("question")
    @classmethod
    def strip_question(cls, value: str) -> str:
        value = value.strip()
        if not value:
            raise ValueError("question cannot be blank")
        return value


class ResearchRequest(AskRequest):
    workspace: UUID
    include_web: bool = False


class FeedbackRequest(BaseModel):
    workspace: UUID
    answer_id: UUID
    rating: int = Field(ge=1, le=5)


class EvaluationQuery(BaseModel):
    query: str = Field(min_length=3, max_length=2_000)
    relevant_chunk_ids: list[str] = Field(min_length=1)


class EvaluationRequest(BaseModel):
    queries: list[EvaluationQuery] = Field(default_factory=list, max_length=500)
    k: int = Field(default=5, ge=1, le=20)
    answer: str | None = Field(default=None, max_length=20000)
    question: str | None = Field(default=None, max_length=2000)
    sources: list[str] = Field(default_factory=list, max_length=20)


def _settings() -> Settings:
    return Settings(
        embedding_backend=os.getenv(
            "STUDYBUDDY_EMBEDDING_BACKEND", "sentence-transformers"
        ),
        embedding_model=os.getenv(
            "STUDYBUDDY_EMBEDDING_MODEL", "sentence-transformers/all-MiniLM-L6-v2"
        ),
        generator_backend=os.getenv("STUDYBUDDY_GENERATOR", "auto"),
        generator_model=os.getenv("STUDYBUDDY_OLLAMA_CHAT_MODEL", "gemma3"),
        ollama_url=os.getenv("OLLAMA_BASE_URL", "http://localhost:11434"),
        vector_db_path=os.getenv(
            "STUDYBUDDY_VECTOR_DB", "artifacts/studybuddy.sqlite3"
        ),
        minimum_similarity=float(os.getenv("STUDYBUDDY_MIN_SIMILARITY", "0.2")),
    )


def get_service() -> StudyBuddyService:
    with _service_lock:
        if not hasattr(app.state, "service") or app.state.service is None:
            app.state.service = StudyBuddyService(_settings())
    return app.state.service


@app.get("/", include_in_schema=False)
def frontend():
    return FileResponse(Path(__file__).parent / "static" / "index.html")


@app.get("/health")
def health() -> dict:
    service = getattr(app.state, "service", None)
    return {
        "status": "ok",
        "chunks": service.chunk_count if service else None,
        "generation_mode": service.generator.model_id
        if service
        else _settings().generator_backend,
    }


@app.get("/documents")
def list_documents() -> dict:
    try:
        return {"documents": get_service().list_documents()}
    except Exception as error:
        logger.exception("Document listing failed")
        raise HTTPException(503, "Document library is unavailable") from error


@app.delete("/documents/{document_id}")
def delete_document(document_id: str) -> dict:
    try:
        deleted = get_service().delete_document(document_id)
    except Exception as error:
        logger.exception("Document deletion failed")
        raise HTTPException(503, "Document library is unavailable") from error
    if not deleted:
        raise HTTPException(404, "Document not found")
    return {"deleted": True, "document_id": document_id}


@app.post("/demo")
def load_demo() -> dict:
    from .demo import DEMO_DOCUMENTS

    try:
        service = get_service()
        existing = {doc["title"] for doc in service.list_documents()}
        added = []
        for title, text in DEMO_DOCUMENTS:
            if title not in existing:
                added.append(service.add_document(title, text))
        return {
            "documents_added": len(added),
            "chunks_added": sum(d["chunks_added"] for d in added),
        }
    except Exception as error:
        logger.exception("Demo indexing failed")
        raise HTTPException(503, "Demo notes could not be indexed") from error


@app.post("/documents")
def add_document(document: DocumentRequest) -> dict:
    try:
        return get_service().add_document(document.title, document.text)
    except Exception as error:
        logger.exception("Document indexing failed")
        raise HTTPException(
            status_code=503, detail="Document could not be indexed"
        ) from error


@app.post("/upload")
async def upload_document(file: Annotated[UploadFile, File()]) -> dict:
    content = await file.read(MAX_UPLOAD_BYTES + 1)
    if len(content) > MAX_UPLOAD_BYTES:
        raise HTTPException(status_code=413, detail="Upload exceeds the 10 MiB limit")
    try:
        text = extract_text(file.filename or "", content)
        return get_service().add_document(file.filename or "Untitled", text)
    except ValueError as error:
        raise HTTPException(status_code=415, detail=str(error)) from error
    except Exception as error:
        logger.exception("Document upload indexing failed")
        raise HTTPException(
            status_code=503, detail="Document could not be indexed"
        ) from error


@app.post("/ask")
def ask(request: AskRequest) -> dict:
    try:
        return get_service().answer(request.question, request.top_k)
    except Exception as error:
        logger.exception("Question answering failed")
        raise HTTPException(
            status_code=503, detail="Retrieval or generation is unavailable"
        ) from error


@app.post("/research")
def research(request: ResearchRequest) -> dict:
    try:
        return get_service().research(
            request.question, str(request.workspace), request.include_web
        )
    except Exception as error:
        logger.exception("Research failed")
        raise HTTPException(503, "Research is temporarily unavailable") from error


@app.post("/feedback")
def feedback(request: FeedbackRequest) -> dict:
    try:
        saved = get_service().feedback.rate(
            str(request.workspace), str(request.answer_id), request.rating
        )
    except Exception as error:
        logger.exception("Feedback could not be saved")
        raise HTTPException(503, "Feedback could not be saved") from error
    if not saved:
        raise HTTPException(404, "Answer not found in this workspace")
    return {"saved": True}


@app.post("/evaluate")
def evaluate(request: EvaluationRequest) -> dict:
    from .evaluation import answer_relevance, groundedness

    examples = [query.model_dump() for query in request.queries]
    try:
        result = get_service().evaluate(examples, request.k) if examples else {}
        if request.answer is not None:
            embedder = get_service().embedder
            result["groundedness"] = groundedness(
                request.answer,
                [{"excerpt": source} for source in request.sources],
                embedder,
            )
            result["citation_faithfulness"] = result["groundedness"]
            if request.question is not None:
                result["answer_relevance"] = answer_relevance(
                    request.question, request.answer, embedder
                )
        return result
    except Exception as error:
        logger.exception("Retrieval evaluation failed")
        raise HTTPException(
            status_code=503, detail="Retrieval evaluation failed"
        ) from error
