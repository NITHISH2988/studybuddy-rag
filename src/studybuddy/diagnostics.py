"""Offline diagnostics for the Python benchmark. Run with python -m studybuddy.diagnostics."""

import argparse
import json
from collections import Counter
from pathlib import Path

import numpy as np

from .benchmark import ranked_indices, score_documents
from .embeddings import SentenceTransformerEmbedder, normalize

PATH = "python benchmark hybrid: full-corpus MiniLM cosine + lexical overlap; no web"


def build_report(dataset, reviews, embedder, threshold=0.2):
    docs = dataset["documents"]
    vectors = normalize(embedder.embed([d["title"] + ". " + d["text"] for d in docs]))
    prior = np.asarray([(i % 3 - 1) / 4 for i in range(len(docs))])
    records = []
    groups = {"false_acceptances": [], "false_rejections": [], "ranking_misses": []}
    causes = Counter()
    for query in dataset["queries"]:
        vector = normalize(embedder.embed([query["query"]]))[0]
        scores, dense, overlap = score_documents(
            query["query"], docs, vectors, vector, 1, prior, components=True
        )
        selected = ranked_indices(scores, threshold)
        relevant = set(query["relevant_doc_ids"])
        accepted = bool(selected)
        false_accept = not relevant and accepted
        false_reject = bool(relevant) and not accepted
        ranking_miss = (
            bool(relevant)
            and accepted
            and not any(docs[i]["id"] in relevant for i in selected)
        )
        causes_for_record = []
        if false_accept:
            causes_for_record = [
                "topical_similarity_without_answer_evidence",
                "insufficient_evidence_checking",
            ]
            causes.update(causes_for_record)
            groups["false_acceptances"].append(query["id"])
        if false_reject:
            causes_for_record = ["retrieval_below_threshold"]
            groups["false_rejections"].append(query["id"])
        if ranking_miss:
            causes_for_record = ["retrieval_ranking_failure"]
            groups["ranking_misses"].append(query["id"])
        order = np.argsort(-scores, kind="stable")[:3]
        candidates = [
            {
                "document_id": docs[i]["id"],
                "title": docs[i]["title"],
                "excerpt": docs[i]["text"],
                "dense_cosine": float(dense[i]),
                "lexical_overlap": float(overlap[i]),
                "score": float(scores[i]),
                "selected": i in selected,
                "label_relevant": docs[i]["id"] in relevant,
            }
            for i in order
        ]
        records.append(
            {
                "id": query["id"],
                "query": query["query"],
                "category": query["category"],
                "difficulty": query.get("difficulty"),
                "expected_answerable": bool(relevant),
                "relevant_doc_ids": query["relevant_doc_ids"],
                "missing_detail_review": reviews.get(query["id"]),
                "accepted": accepted,
                "false_acceptance": false_accept,
                "false_rejection": false_reject,
                "ranking_miss": ranking_miss,
                "likely_failure_categories": causes_for_record,
                "sources_fetched": [],
                "candidates": candidates,
            }
        )
    return {
        "execution_path": PATH,
        "threshold": threshold,
        "selection": "Top 3 scores at or above threshold; no answerability checker",
        "classification_note": "Failure categories are diagnostic hypotheses, not entailment judgments. Missing details are manually reviewed against the corpus.",
        "summary": {
            "queries": len(records),
            **{key: len(value) for key, value in groups.items()},
            "failure_category_counts": dict(causes),
        },
        "groups": groups,
        "records": records,
    }


def main():
    parser = argparse.ArgumentParser()
    parser.add_argument(
        "--dataset", type=Path, default=Path("examples/benchmark_dataset.json")
    )
    parser.add_argument(
        "--reviews", type=Path, default=Path("examples/hard_negative_review.json")
    )
    parser.add_argument(
        "--output", type=Path, default=Path("reports/python-hybrid-diagnostics.json")
    )
    parser.add_argument("--threshold", type=float, default=0.2)
    args = parser.parse_args()
    report = build_report(
        json.loads(args.dataset.read_text(encoding="utf-8")),
        json.loads(args.reviews.read_text(encoding="utf-8")),
        SentenceTransformerEmbedder(),
        args.threshold,
    )
    args.output.parent.mkdir(parents=True, exist_ok=True)
    args.output.write_text(json.dumps(report, indent=2) + "\n", encoding="utf-8")
    print(json.dumps(report["summary"], indent=2))
    print(f"Report: {args.output}")


if __name__ == "__main__":
    main()
