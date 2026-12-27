import numpy as np

from studybuddy.benchmark import ranked_indices, score_documents
from studybuddy.diagnostics import build_report


class FixtureEmbedder:
    def embed(self, texts):
        return np.asarray(
            [[1, 0] if "solar" in text.lower() else [0, 1] for text in texts],
            dtype=np.float32,
        )


def test_hybrid_scores_and_threshold_are_shared_with_benchmark():
    docs = [
        {"id": "d1", "title": "Solar", "text": "Solar power."},
        {"id": "d2", "title": "Cooking", "text": "Boil pasta."},
    ]
    scores, dense, overlap = score_documents(
        "solar", docs, np.eye(2), np.array([1, 0]), 1, np.zeros(2), components=True
    )
    np.testing.assert_allclose(scores, 0.7 * dense + 0.3 * overlap)
    assert ranked_indices(scores, 1.0) == [0]
    assert ranked_indices(scores, 1.01) == []


def test_report_separates_false_accepts_rejections_and_ranking_misses():
    data = {
        "documents": [
            {"id": "d1", "title": "Solar", "text": "Solar power."},
            {"id": "d2", "title": "Cooking", "text": "Boil pasta."},
        ],
        "queries": [
            {
                "id": "a",
                "query": "solar rate",
                "category": "negative",
                "difficulty": "hard",
                "relevant_doc_ids": [],
            },
            {
                "id": "b",
                "query": "pasta",
                "category": "direct",
                "relevant_doc_ids": ["d1"],
            },
            {
                "id": "c",
                "query": "solar",
                "category": "direct",
                "relevant_doc_ids": ["d1"],
            },
        ],
    }
    report = build_report(data, {"a": "Numerical rate"}, FixtureEmbedder())
    assert report["groups"]["false_acceptances"] == ["a"]
    assert report["groups"]["ranking_misses"] == ["b"]
    assert report["records"][0]["missing_detail_review"] == "Numerical rate"
    assert report["records"][0]["sources_fetched"] == []
    assert report["records"][0]["candidates"][0]["selected"]
    rejected = build_report(data, {}, FixtureEmbedder(), threshold=1.1)
    assert rejected["groups"]["false_rejections"] == ["b", "c"]
    assert "no web" in rejected["execution_path"]
