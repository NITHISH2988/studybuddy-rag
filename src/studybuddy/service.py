"""Application wiring and source-checked question answering."""

import re
from dataclasses import dataclass
from pathlib import Path

import httpx

from .embeddings import create_embedder, normalize
from .evaluation import citation_faithfulness, evaluate_retrieval
from .feedback import FeedbackStore
from .generation import create_generator
from .store import SQLiteVectorStore
from .web_research import WikipediaSearch

ABSTENTION = (
    "I could not find evidence in the indexed documents to answer that question."
)


@dataclass
class Settings:
    embedding_backend: str = "sentence-transformers"
    embedding_model: str = "sentence-transformers/all-MiniLM-L6-v2"
    generator_backend: str = "auto"
    generator_model: str = "gemma3"
    ollama_url: str = "http://localhost:11434"
    vector_db_path: str = "artifacts/studybuddy.sqlite3"
    minimum_similarity: float = 0.2


class StudyBuddyService:
    def __init__(self, settings: Settings, embedder=None, generator=None):
        self.settings = settings
        self.embedder = embedder or create_embedder(
            settings.embedding_backend, settings.embedding_model, settings.ollama_url
        )
        self.generator = generator or create_generator(
            settings.generator_backend, settings.generator_model, settings.ollama_url
        )
        self.store = SQLiteVectorStore(settings.vector_db_path, self.embedder)
        self.feedback = FeedbackStore(
            str(Path(settings.vector_db_path).with_suffix(".feedback.sqlite3"))
        )
        self.web = WikipediaSearch()

    @property
    def chunk_count(self) -> int:
        return self.store.count

    def add_document(self, title: str, text: str) -> dict:
        return self.store.add_document(title, text)

    def list_documents(self) -> list[dict]:
        return self.store.list_documents()

    def delete_document(self, document_id: str) -> bool:
        return self.store.delete_document(document_id)

    def seed_demo(self) -> dict:
        """Add missing sample notes to the current local library."""
        from .demo import DEMO_DOCUMENTS

        existing = {doc["title"] for doc in self.list_documents()}
        added = [
            self.add_document(title, text)
            for title, text in DEMO_DOCUMENTS
            if title not in existing
        ]
        return {
            "documents_added": len(added),
            "chunks_added": sum(doc["chunks_added"] for doc in added),
        }

    def seed_if_empty(self) -> dict:
        if self.chunk_count:
            return {"documents_added": 0, "chunks_added": 0}
        return self.seed_demo()

    def research(
        self, question: str, workspace: str, include_web: bool = False
    ) -> dict:
        """Rank evidence based options with bounded, workspace-specific feedback."""
        candidates = []
        for source in self.store.search(
            question, top_k=6, min_score=self.settings.minimum_similarity
        ):
            candidates.append(
                {**source, "kind": "notes", "source_key": "note:" + source["chunk_id"]}
            )
        warning = None
        if include_web:
            try:
                web_sources = self.web.search(question)
                if web_sources:
                    vectors = normalize(
                        self.embedder.embed(
                            [question]
                            + [
                                source["title"] + ". " + source["excerpt"]
                                for source in web_sources
                            ]
                        )
                    )
                    similarities = vectors[1:] @ vectors[0]
                    candidates.extend(
                        {**source, "score": float(score)}
                        for source, score in zip(web_sources, similarities, strict=True)
                    )
            except (httpx.HTTPError, ValueError, KeyError, TypeError):
                warning = (
                    "Wikipedia search is unavailable. Showing available local results."
                )
        preferences = self.feedback.preferences(workspace)
        terms = set(re.findall(r"\w{3,}", question.casefold()))
        stop = {
            "the",
            "what",
            "how",
            "why",
            "are",
            "does",
            "and",
            "for",
            "with",
            "from",
        }
        terms -= stop
        ranked = []
        for candidate in candidates:
            words = set(
                re.findall(
                    r"\w{3,}",
                    (candidate["title"] + " " + candidate["excerpt"]).casefold(),
                )
            )
            overlap = len(terms & words) / max(1, len(terms))
            if (
                not overlap
                and candidate.get("score", 0) < self.settings.minimum_similarity
            ):
                continue
            relevance = 0.7 * max(0, candidate["score"]) + 0.3 * overlap
            preference = 0.12 * preferences.get(
                "source:" + candidate["source_key"], 0
            ) + 0.08 * preferences.get("kind:" + candidate["kind"], 0)
            ranked.append((relevance + preference, candidate))
        ranked.sort(key=lambda item: item[0], reverse=True)
        options = []
        seen = set()
        for score, candidate in ranked:
            key = candidate["source_key"]
            if key in seen:
                continue
            seen.add(key)
            sentences = re.split(r"(?<=[.!?])\s+", candidate["excerpt"])
            best = sorted(
                enumerate(sentences),
                key=lambda item: len(
                    terms & set(re.findall(r"\w{3,}", item[1].casefold()))
                ),
                reverse=True,
            )[:3]
            answer = " ".join(sentence for _, sentence in sorted(best))
            options.append(
                {
                    "source_key": key,
                    "kind": candidate["kind"],
                    "title": candidate["title"],
                    "answer": answer,
                    "excerpt": candidate["excerpt"],
                    "url": candidate.get("url"),
                    "ranking_score": round(score, 4),
                }
            )
            if len(options) == 2:
                break
        synthesis = None
        generator = "extractive"
        generation_warning = None
        faithfulness = None
        if options:
            synthesis, generator, generation_warning = self.synthesize(
                question, [{"excerpt": option["excerpt"]} for option in options]
            )
            faithfulness = citation_faithfulness(synthesis, options)
        return {
            "options": self.feedback.record(workspace, options),
            "warning": " ".join(w for w in (warning, generation_warning) if w) or None,
            "synthesis": synthesis,
            "generator": generator,
            "faithfulness": faithfulness,
            "web_provider": "Wikipedia" if include_web else None,
        }

    def answer(self, question: str, top_k: int = 4) -> dict:
        sources = self.store.search(
            question,
            top_k=top_k,
            min_score=self.settings.minimum_similarity,
        )
        if not sources:
            return {
                "answer": ABSTENTION,
                "citations": [],
                "generator": self.generator.model_id,
            }
        answer, generator, warning = self.synthesize(question, sources)
        return {
            "answer": answer,
            "citations": sources,
            "generator": generator,
            "warning": warning,
        }

    def synthesize(
        self, question: str, sources: list[dict]
    ) -> tuple[str, str, str | None]:
        if hasattr(self.generator, "generate"):
            answer, generator, warning = self.generator.generate(question, sources)
        else:
            answer = self.generator.answer(question, sources)
            generator, warning = self.generator.model_id, None
        valid_labels = {f"S{index}" for index in range(1, len(sources) + 1)}
        labels = re.findall(r"\[(S\d+)\]", answer)
        answer = re.sub(
            r"\[(S\d+)\]",
            lambda match: match.group(0) if match.group(1) in valid_labels else "",
            answer,
        ).strip()
        if not any(label in valid_labels for label in labels):
            answer = f"{answer}\n\nSources: " + ", ".join(
                f"[{label}]" for label in sorted(valid_labels, key=lambda x: int(x[1:]))
            )
        return answer, generator, warning

    def evaluate(self, examples: list[dict], k: int) -> dict:
        return evaluate_retrieval(
            examples,
            lambda query, limit: self.store.search(
                query,
                top_k=limit,
                min_score=self.settings.minimum_similarity,
            ),
            k=k,
        )
