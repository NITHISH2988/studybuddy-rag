"""Run a reproducible retrieval comparison on original study notes."""

import argparse
import json
import time
from pathlib import Path

import numpy as np

from .embeddings import SentenceTransformerEmbedder, normalize
from .evaluation import citation_faithfulness, content_words


def run(dataset, embedder=None):
    embedder = embedder or SentenceTransformerEmbedder()
    docs = dataset["documents"]
    queries = dataset["queries"]
    vectors = normalize(embedder.embed([d["title"] + ". " + d["text"] for d in docs]))
    methods = [
        "Dense-Only Retrieval (MiniLM-L6-v2)",
        "Hybrid Retrieval (0.7 Dense + 0.3 Lexical Overlap)",
        "Hybrid + Simulated Feedback Re-ranking",
    ]
    # Fixed, synthetic prior from a separate illustrative feedback history.
    prior = {d["id"]: (i % 3 - 1) / 4 for i, d in enumerate(docs)}
    results = []
    for method_index, method in enumerate(methods):
        recalls, reciprocal, faithful, latency = [], [], [], []
        for q in queries:
            start = time.perf_counter()
            query_vector = normalize(embedder.embed([q["query"]]))[0]
            scores = vectors @ query_vector
            if method_index:
                words = content_words(q["query"])
                overlap = np.asarray(
                    [
                        len(words & content_words(d["title"] + " " + d["text"]))
                        / max(1, len(words))
                        for d in docs
                    ]
                )
                scores = 0.7 * scores + 0.3 * overlap
            if method_index == 2:
                scores = scores + np.asarray([0.2 * prior[d["id"]] for d in docs])
            order = np.argsort(-scores, kind="stable")[:3]
            sources = [{"excerpt": docs[i]["text"]} for i in order]
            # Extractive answer is deterministic and intentionally easy for a lexical proxy.
            answer = " ".join(
                f"{s['excerpt']} [S{i}]" for i, s in enumerate(sources, 1)
            )
            relevant = set(q["relevant_ids"])
            found = [docs[i]["id"] for i in order]
            recalls.append(len(relevant.intersection(found)) / len(relevant))
            reciprocal.append(
                next(
                    (1 / rank for rank, key in enumerate(found, 1) if key in relevant),
                    0,
                )
            )
            faithful.append(citation_faithfulness(answer, sources))
            latency.append((time.perf_counter() - start) * 1000)
        results.append(
            {
                "method": method,
                "recall": float(np.mean(recalls)),
                "mrr": float(np.mean(reciprocal)),
                "faithfulness": float(np.mean(faithful)),
                "p95_ms": float(np.percentile(latency, 95)),
            }
        )
    return results


def markdown(results):
    lines = [
        "| Method | Recall@3 | MRR@3 | Avg Faithfulness | p95 Latency (ms) |",
        "|---|---:|---:|---:|---:|",
    ]
    for r in results:
        lines.append(
            f"| {r['method']} | {r['recall']:.3f} | {r['mrr']:.3f} | {r['faithfulness']:.3f} | {r['p95_ms']:.2f} |"
        )
    return "\n".join(lines)


def main():
    parser = argparse.ArgumentParser()
    parser.add_argument(
        "--dataset", type=Path, default=Path("examples/benchmark_dataset.json")
    )
    args = parser.parse_args()
    print(markdown(run(json.loads(args.dataset.read_text(encoding="utf-8")))))


if __name__ == "__main__":
    main()
