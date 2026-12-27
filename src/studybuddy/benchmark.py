"""Evaluate retrieval, abstention and extractive answer quality on curated notes."""

import argparse
import json
import time
from pathlib import Path

import numpy as np

from .embeddings import SentenceTransformerEmbedder, normalize
from .evaluation import answer_relevance, content_words, groundedness

CATEGORIES = ("direct", "paraphrase", "multi", "negative")
METHODS = ("Dense", "Hybrid", "Hybrid + simulated feedback")


def score_documents(
    query, docs, vectors, vector, method_index, prior, *, components=False
):
    """Benchmark scoring shared with the diagnostic report."""
    dense = vectors @ vector
    overlap = None
    if method_index or components:
        words = content_words(query)
        overlap = np.asarray(
            [
                len(words & content_words(d["title"] + " " + d["text"]))
                / max(1, len(words))
                for d in docs
            ]
        )
    scores = dense.copy()
    if method_index:
        scores = 0.7 * dense + 0.3 * overlap
    if method_index == 2:
        scores = scores + 0.2 * prior
    return scores, dense, overlap


def ranked_indices(scores, threshold):
    return [
        int(i) for i in np.argsort(-scores, kind="stable") if scores[i] >= threshold
    ][:3]


def run(dataset, embedder=None, threshold=0.2):
    embedder = embedder or SentenceTransformerEmbedder()
    docs = dataset["documents"]
    queries = dataset["queries"]
    if not docs or not queries:
        raise ValueError("documents and queries cannot be empty")
    vectors = normalize(embedder.embed([d["title"] + ". " + d["text"] for d in docs]))
    prior = np.asarray([(i % 3 - 1) / 4 for i in range(len(docs))])
    results = []
    for method_index, method in enumerate(METHODS):
        rows = []
        for query in queries:
            start = time.perf_counter()
            vector = normalize(embedder.embed([query["query"]]))[0]
            scores, _, _ = score_documents(
                query["query"], docs, vectors, vector, method_index, prior
            )
            order = ranked_indices(scores, threshold)
            elapsed = (time.perf_counter() - start) * 1000
            relevant = set(query["relevant_doc_ids"])
            found = [docs[i]["id"] for i in order]
            row = {
                "category": query["category"],
                "difficulty": query.get("difficulty"),
                "latency": elapsed,
            }
            if relevant:
                row["recall"] = len(relevant.intersection(found)) / len(relevant)
                row["mrr"] = next(
                    (1 / n for n, key in enumerate(found, 1) if key in relevant), 0
                )
                # A deterministic extractive answer from the highest-ranked passage.
                sources = [{"excerpt": docs[order[0]]["text"]}] if order else []
                answer = sources[0]["excerpt"] + " [S1]" if sources else ""
                row["groundedness"] = groundedness(answer, sources, embedder)
                row["relevance"] = answer_relevance(query["query"], answer, embedder)
            else:
                row["abstained"] = float(not order)
            rows.append(row)
        for category in (*CATEGORIES, "negative_easy", "negative_hard", "overall"):
            subset = (
                rows
                if category == "overall"
                else [
                    r
                    for r in rows
                    if r["category"] == category
                    or (
                        r["category"] == "negative"
                        and category == "negative_" + (r["difficulty"] or "")
                    )
                ]
            )
            if not subset:
                continue

            def mean(key, subset=subset):
                values = [r[key] for r in subset if key in r]
                return float(np.mean(values)) if values else None

            results.append(
                {
                    "method": method,
                    "category": category,
                    "queries": len(subset),
                    "recall": mean("recall"),
                    "mrr": mean("mrr"),
                    "abstention": mean("abstained"),
                    "groundedness": mean("groundedness"),
                    "relevance": mean("relevance"),
                    "p95_ms": float(np.percentile([r["latency"] for r in subset], 95)),
                }
            )
    return results


def markdown(results):
    lines = [
        "| Method | Category | n | Recall@3 | MRR@3 | Abstention | Groundedness | Relevance | p95 ms |",
        "|---|---|---:|---:|---:|---:|---:|---:|---:|",
    ]

    def fmt(value):
        return "—" if value is None else f"{value:.3f}"

    for row in results:
        values = [
            fmt(row[key])
            for key in ("recall", "mrr", "abstention", "groundedness", "relevance")
        ]
        lines.append(
            f"| {row['method']} | {row['category']} | {row['queries']} | "
            + " | ".join(values)
            + f" | {row['p95_ms']:.2f} |"
        )
    return "\n".join(lines)


def main():
    parser = argparse.ArgumentParser()
    parser.add_argument(
        "--dataset", type=Path, default=Path("examples/benchmark_dataset.json")
    )
    parser.add_argument("--threshold", type=float, default=0.2)
    args = parser.parse_args()
    print(
        markdown(
            run(
                json.loads(args.dataset.read_text(encoding="utf-8")),
                threshold=args.threshold,
            )
        )
    )


if __name__ == "__main__":
    main()
