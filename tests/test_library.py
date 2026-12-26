from fastapi.testclient import TestClient

from studybuddy import api
from studybuddy.service import Settings, StudyBuddyService


def test_seed_if_empty_is_idempotent(tmp_path, keyword_embedder):
    service = StudyBuddyService(
        Settings(vector_db_path=str(tmp_path / "seed.sqlite3")),
        embedder=keyword_embedder,
    )
    assert service.seed_if_empty()["documents_added"] == 3
    assert service.seed_if_empty()["documents_added"] == 0
    assert len(service.list_documents()) == 3


def test_demo_library_persists_and_can_remove_documents(tmp_path, keyword_embedder):
    service = StudyBuddyService(
        Settings(vector_db_path=str(tmp_path / "library.sqlite3")),
        embedder=keyword_embedder,
    )
    previous = getattr(api.app.state, "service", None)
    api.app.state.service = service
    try:
        with TestClient(api.app) as client:
            assert client.get("/documents").json() == {"documents": []}
            assert client.post("/demo").json()["documents_added"] == 3
            assert client.post("/demo").json()["documents_added"] == 0
            docs = client.get("/documents").json()["documents"]
            assert len(docs) == 3
            doc_id = docs[0]["document_id"]
            assert client.delete(f"/documents/{doc_id}").json()["deleted"]
            assert client.delete(f"/documents/{doc_id}").status_code == 404
            assert len(client.get("/documents").json()["documents"]) == 2
            assert client.get("/assets/app.css").status_code == 200
            assert client.get("/assets/app.js").status_code == 200
    finally:
        api.app.state.service = previous
