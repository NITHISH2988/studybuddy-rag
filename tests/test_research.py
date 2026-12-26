import httpx
from fastapi.testclient import TestClient

from studybuddy import api
from studybuddy.service import Settings, StudyBuddyService
from studybuddy.web_research import WikipediaSearch


def test_wikipedia_search_maps_results():
    def respond(request):
        assert request.url.params["gsrsearch"] == "solar energy"
        return httpx.Response(
            200,
            json={
                "query": {
                    "pages": [
                        {
                            "pageid": 12,
                            "index": 1,
                            "title": "Solar energy",
                            "extract": "Energy from sunlight.",
                        }
                    ]
                }
            },
        )

    results = WikipediaSearch(httpx.MockTransport(respond)).search("solar energy")
    assert results[0]["source_key"] == "wiki:12"
    assert results[0]["url"].startswith("https://en.wikipedia.org/wiki/")


def test_feedback_persists_and_changes_ranking(tmp_path, keyword_embedder):
    service = StudyBuddyService(
        Settings(vector_db_path=str(tmp_path / "test.sqlite3")),
        embedder=keyword_embedder,
    )
    service.add_document("Solar A", "Solar panels convert sunlight into electricity.")
    service.add_document(
        "Solar B", "Solar panels use sunlight to generate electricity."
    )
    workspace = "workspace-a"
    first = service.research("How do solar panels work?", workspace)
    assert len(first["options"]) == 2
    a, b = first["options"]
    assert service.feedback.rate(workspace, a["answer_id"], 1)
    assert service.feedback.rate(workspace, b["answer_id"], 5)
    assert not service.feedback.rate("other", a["answer_id"], 5)
    second = service.research("How do solar panels work?", workspace)
    scores = {o["source_key"]: o["ranking_score"] for o in second["options"]}
    assert scores[b["source_key"]] > b["ranking_score"]
    assert scores[a["source_key"]] < a["ranking_score"]
    assert service.feedback.preferences("other") == {}


def test_research_and_feedback_api(tmp_path, keyword_embedder):
    service = StudyBuddyService(
        Settings(vector_db_path=str(tmp_path / "test.sqlite3")),
        embedder=keyword_embedder,
    )
    previous = getattr(api.app.state, "service", None)
    api.app.state.service = service
    workspace = "12345678-1234-1234-1234-123456789012"
    try:
        with TestClient(api.app) as client:
            client.post(
                "/documents",
                json={
                    "title": "Solar",
                    "text": "Solar panels convert sunlight into electricity.",
                },
            )
            response = client.post(
                "/research",
                json={"question": "How do solar panels work?", "workspace": workspace},
            )
            assert response.status_code == 200
            option = response.json()["options"][0]
            assert client.post(
                "/feedback",
                json={
                    "workspace": workspace,
                    "answer_id": option["answer_id"],
                    "rating": 5,
                },
            ).json()["saved"]
            assert (
                client.post(
                    "/feedback",
                    json={
                        "workspace": workspace,
                        "answer_id": option["answer_id"],
                        "rating": 6,
                    },
                ).status_code
                == 422
            )
    finally:
        api.app.state.service = previous
