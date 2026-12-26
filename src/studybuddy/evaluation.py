"""Recall@k and reciprocal-rank evaluation for labeled retrieval queries."""

import re
from collections.abc import Callable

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


def citation_faithfulness(answer: str, sources: list[dict]) -> float:
    """Estimate lexical support per cited sentence, including prefix citations.

    This measures word overlap, not logical entailment or factual correctness.
    """
    marker = re.compile(r"\[S(\d+)\]")
    matches = list(marker.finditer(answer))
    if not matches:
        return 0.0
    # Prefix citations label a passage until the next marker. Suffix citations
    # label the text since the previous marker.
    prefix = not answer[: matches[0].start()].strip()
    segments = []
    if prefix:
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
    scores = []
    for ref, segment in segments:
        evidence = (
            content_words(sources[ref - 1]["excerpt"])
            if 1 <= ref <= len(sources)
            else set()
        )
        for sentence in re.split(r"(?<=[.!?])\s+|\n+", segment):
            claim = content_words(sentence)
            if claim:
                scores.append(len(claim & evidence) / len(claim))
    return sum(scores) / len(scores) if scores else 0.0


score_faithfulness = citation_faithfulness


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
