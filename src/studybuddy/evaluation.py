"""Recall@k and reciprocal-rank evaluation for labeled retrieval queries."""

import re
from collections.abc import Callable

import httpx

STOP_WORDS = frozenset(
    [
        "a",
        "an",
        "the",
        "is",
        "are",
        "was",
        "were",
        "be",
        "been",
        "being",
        "of",
        "to",
        "in",
        "on",
        "at",
        "by",
        "for",
        "from",
        "with",
        "and",
        "or",
        "that",
        "this",
        "these",
        "those",
        "it",
        "its",
        "as",
        "can",
        "may",
        "will",
        "does",
        "do",
        "not",
        "what",
        "how",
        "why",
        "which",
    ]
)


def content_words(text: str) -> set[str]:
    return set(re.findall(r"[a-z0-9]+", text.casefold())) - STOP_WORDS


def _cosine_pairs(pairs: list[tuple[str, str]], embedder) -> list[float]:
    """Embed in one batch. A failed optional semantic check falls back to lexical scoring."""
    if not pairs:
        return []
    import numpy as np

    from .embeddings import normalize

    vectors = normalize(embedder.embed([text for pair in pairs for text in pair]))
    return [
        float(np.clip(vectors[i] @ vectors[i + 1], 0, 1))
        for i in range(0, len(vectors), 2)
    ]


def answer_relevance(question: str, answer: str, embedder=None) -> float:
    """Semantic similarity proxy for relevance, with a lexical fallback."""
    if not question.strip() or not answer.strip():
        return 0.0
    if embedder is not None:
        try:
            return _cosine_pairs([(question, answer)], embedder)[0]
        except (ValueError, RuntimeError, OSError, httpx.HTTPError):
            pass
    q, a = content_words(question), content_words(answer)
    return len(q & a) / max(1, len(q | a))


def _claims(answer: str) -> list[tuple[int, str]]:
    marker = re.compile(r"\[S(\d+)\]")
    matches = list(marker.finditer(answer))
    if not matches:
        return [(0, answer)]
    segments = []
    if not answer[: matches[0].start()].strip():
        for i, match in enumerate(matches):
            end = matches[i + 1].start() if i + 1 < len(matches) else len(answer)
            segments.append((int(match.group(1)), answer[match.end() : end]))
    else:
        start = 0
        for match in matches:
            segments.append((int(match.group(1)), answer[start : match.start()]))
            start = match.end()
        if answer[start:].strip(" .\n"):
            segments.append((0, answer[start:]))
    return [
        (ref, sentence.strip(" .\n"))
        for ref, segment in segments
        for sentence in re.split(r"(?<=[.!?])\s+|\n+", segment)
        if content_words(sentence)
    ]


def groundedness(answer: str, sources: list[dict], embedder=None) -> float:
    """Mean cited-claim support proxy. Cosine similarity is not an NLI entailment model."""
    claims = _claims(answer)
    if not claims:
        return 0.0
    valid = [
        (i, claim, sentence)
        for i, (ref, claim) in enumerate(claims)
        if 1 <= ref <= len(sources)
        for sentence in re.split(r"(?<=[.!?])\s+|\n+", sources[ref - 1]["excerpt"])
        if content_words(sentence)
    ]
    dense = []
    if embedder is not None and valid:
        try:
            dense = _cosine_pairs(
                [(claim, evidence) for _, claim, evidence in valid], embedder
            )
        except (ValueError, RuntimeError, OSError, httpx.HTTPError):
            pass
    scores = [0.0] * len(claims)
    for j, (i, claim, evidence) in enumerate(valid):
        words = content_words(claim)
        lexical = len(words & content_words(evidence)) / max(1, len(words))
        # Flag simple polarity mismatches; this cannot detect all contradictions.
        negation = r"\b(?:not|never|no|cannot|without)\b"
        if bool(re.search(negation, claim, re.IGNORECASE)) != bool(
            re.search(negation, evidence, re.IGNORECASE)
        ):
            continue
        else:
            scores[i] = max(scores[i], lexical, dense[j] if dense else 0.0)
    return sum(scores) / len(scores)


def citation_faithfulness(answer: str, sources: list[dict], embedder=None) -> float:
    """Backward-compatible name for citation groundedness."""
    return groundedness(answer, sources, embedder)


score_faithfulness = citation_faithfulness


def abstention_accuracy(
    examples: list[dict], search: Callable[[str, int], list[dict]], k: int = 3
) -> float | None:
    """Fraction of labeled negatives for which the thresholded search returns no results."""
    negatives = [e for e in examples if not e["relevant_doc_ids"]]
    if not negatives:
        return None
    return sum(not search(e["query"], k) for e in negatives) / len(negatives)


def evaluate_retrieval(
    examples: list[dict],
    search: Callable[[str, int], list[dict]],
    *,
    k: int = 5,
) -> dict[str, float | int]:
    if not examples:
        raise ValueError("evaluation set cannot be empty")
    if k < 1:
        raise ValueError("k must be positive")
    recalls = []
    reciprocal_ranks = 0.0
    for example in examples:
        relevant = set(example["relevant_chunk_ids"])
        if not relevant:
            raise ValueError("each query must have at least one relevant chunk id")
        results = search(example["query"], k)
        result_ids = [item["chunk_id"] for item in results]
        matches = relevant.intersection(result_ids)
        recalls.append(len(matches) / len(relevant))
        reciprocal_ranks += next(
            (
                1.0 / rank
                for rank, chunk_id in enumerate(result_ids, start=1)
                if chunk_id in relevant
            ),
            0.0,
        )
    return {
        "queries": len(examples),
        f"recall@{k}": sum(recalls) / len(recalls),
        f"mrr@{k}": reciprocal_ranks / len(examples),
    }
