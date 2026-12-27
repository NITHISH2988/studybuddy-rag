import json
from pathlib import Path

import numpy as np

from studybuddy.benchmark import run
from studybuddy.evaluation import abstention_accuracy, answer_relevance, groundedness


class SemanticFixture:
    def embed(self, texts):
        return np.asarray(
            [
                [1, 0]
                if any(word in text.lower() for word in ("sun", "solar", "sunlight"))
                else [0, 1]
                for text in texts
            ],
            dtype=np.float32,
        )


def test_semantic_support_and_relevance_with_polarity_guard():
    embedder = SemanticFixture()
    sources = [{"excerpt": "Solar energy powers homes."}]
    assert groundedness("Sunlight powers houses [S1].", sources, embedder) == 1
    assert groundedness("Sunlight does not power houses [S1].", sources, embedder) == 0
    assert groundedness("Sunlight powers houses [S8].", sources, embedder) == 0
    assert (
        answer_relevance("How does solar work?", "Sunlight powers houses.", embedder)
        == 1
    )
    assert answer_relevance("How does solar work?", "Pasta boils.", embedder) == 0


def test_abstention_counts_only_negatives():
    examples = [
        {"query": "solar", "relevant_doc_ids": ["d1"]},
        {"query": "empty", "relevant_doc_ids": []},
        {"query": "false hit", "relevant_doc_ids": []},
    ]
    assert (
        abstention_accuracy(examples, lambda q, k: [1] if q == "false hit" else [])
        == 0.5
    )


def test_benchmark_separates_negatives_from_recall():
    data = {
        "documents": [
            {"id": "d1", "title": "Solar", "text": "Solar energy powers homes."}
        ],
        "queries": [
            {"query": "solar", "category": "direct", "relevant_doc_ids": ["d1"]},
            {"query": "pasta", "category": "negative", "relevant_doc_ids": []},
        ],
    }
    rows = run(data, SemanticFixture())
    overall = next(r for r in rows if r["category"] == "overall")
    assert overall["recall"] == 1
    assert overall["abstention"] == 1


def test_dataset_labels_hard_negatives_and_reports_groups():
    dataset = json.loads(
        (
            Path(__file__).resolve().parents[1] / "examples/benchmark_dataset.json"
        ).read_text(encoding="utf-8")
    )
    negatives = [q for q in dataset["queries"] if q["category"] == "negative"]
    assert len(negatives) == 40
    assert sum(q["difficulty"] == "hard" for q in negatives) == 30
    assert all(not q["relevant_doc_ids"] for q in negatives)
    subset = {
        "documents": dataset["documents"][:1],
        "queries": [
            negatives[0],
            next(q for q in negatives if q["difficulty"] == "hard"),
        ],
    }
    rows = run(subset, SemanticFixture())
    assert {r["category"] for r in rows} == {
        "negative",
        "negative_easy",
        "negative_hard",
        "overall",
    }
