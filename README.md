# StudyBuddy RAG

A local study workspace for asking questions across notes and inspecting the passages behind each answer.

![Python](https://img.shields.io/badge/Python-3.10%2B-blue) ![FastAPI](https://img.shields.io/badge/FastAPI-API-009688) ![License](https://img.shields.io/badge/license-MIT-green)

## What I built

I wanted a way to search my study notes using natural questions and see where the answer came from. StudyBuddy indexes documents with embeddings, retrieves similar passages from SQLite, and returns source excerpts alongside the answer.

The default mode returns retrieved passages directly. For generated answers, I can connect a local Ollama chat model. The interface shows the generator used for each response.

## Features

- Responsive study workspace with a persistent document library
- Paste notes or upload TXT, Markdown, PDF and DOCX files
- Load three original sample notes and try suggested questions
- Dense retrieval with Sentence Transformers or Ollama embeddings
- Inspect ranked source excerpts and similarity scores
- Delete individual documents from the local library
- Optional Ollama chat generation with source labels
- Retrieval evaluation using Recall@k and MRR@k
- FastAPI documentation, Docker configuration and GitHub Actions

## Research options and feedback

The workspace can search English Wikipedia alongside local notes. Enable **Search Wikipedia too** to send the question to Wikipedia's public API. Uploaded notes are not sent to Wikipedia. Disable the option for local-only retrieval.

StudyBuddy fetches up to five article introductions, embeds them alongside the question, and ranks candidates using semantic similarity and keyword overlap. It displays up to two distinct source options with extractive answers and links to the articles. The ranking score is a heuristic, not a probability or a guarantee of correctness. If Wikipedia is unavailable, local results remain available.

Rate each option from 1 to 5. Ratings are saved in a separate SQLite database and associated with a random identifier stored in browser local storage. Future rankings use a bounded preference adjustment for the source and source type. This is a simple ranking adjustment, not model fine-tuning. Clearing browser storage creates a new workspace identifier. The document library is shared by the running server, so this remains a trusted local application.

The new routes are `POST /research` with `question`, `workspace` (UUID), and `include_web`, and `POST /feedback` with `workspace`, `answer_id`, and `rating`. The existing `/ask` route remains available for the original RAG workflow.

## Run locally

Python 3.10 or newer is required.

```powershell
python -m venv .venv
.venv\Scripts\Activate.ps1
python -m pip install -e ".[dev]"
python -m uvicorn studybuddy.api:app --reload
```

Open http://127.0.0.1:8000/ and select **Load sample notes**. Choose a suggested question and select **Ask question**. Expand a source to inspect its excerpt.

The first indexing operation loads `sentence-transformers/all-MiniLM-L6-v2`. It downloads model weights if they are not cached, so the first request can take longer and requires internet access. The default answer mode does not require an API key.

## Architecture

```mermaid
flowchart LR
  A[Notes or file] --> B[Extract and chunk]
  B --> C[Embed chunks]
  C --> D[SQLite vector store]
  Q[Question] --> E[Embed query]
  E --> F[Cosine ranking]
  D --> F
  F --> G[Extractive or Ollama answer]
  G --> H[Answer and source excerpts]
```

The store normalizes vectors and computes cosine similarity using a dot product. It records the embedding model name and rejects a different name for the same database. Exact search scans stored vectors, which keeps the implementation easy to inspect for a personal library.

## Use the API

Open http://127.0.0.1:8000/docs for the interactive API.

| Route | Purpose |
|---|---|
| GET /health | Process status and initialized chunk count |
| GET /documents | List indexed documents |
| POST /documents | Index JSON with `title` and `text` |
| POST /upload | Index a multipart file up to 10 MiB |
| POST /demo | Add missing sample notes |
| POST /ask | Ask with `question` and optional `top_k` |
| DELETE /documents/{document_id} | Remove a document and its chunks |
| POST /evaluate | Evaluate labeled retrieval queries |

For example, after loading the sample notes, send `{"question":"How do solar panels produce usable electricity?","top_k":4}` to `/ask`.

## Optional local generation

Install and start Ollama, then pull the models you intend to use. To keep the default Sentence Transformers embeddings and use Ollama for answers, set:

```powershell
$env:STUDYBUDDY_GENERATOR = "ollama"
$env:STUDYBUDDY_OLLAMA_CHAT_MODEL = "gemma3"
$env:OLLAMA_BASE_URL = "http://localhost:11434"
```

Restart the API after changing settings. To use Ollama embeddings as well, set `STUDYBUDDY_EMBEDDING_BACKEND=ollama` and `STUDYBUDDY_EMBEDDING_MODEL` to your embedding model name. Set `STUDYBUDDY_VECTOR_DB` to a new database path when changing embedding models.

## Evaluate retrieval

Save the chunk IDs returned by ingestion and submit labeled queries to `/evaluate`. Recall@k measures the fraction of labeled relevant chunks retrieved. MRR@k measures the reciprocal rank of the first relevant result, averaged across queries. These metrics do not measure answer faithfulness.

## Verification and limits

```powershell
python -m pytest -q
python -m ruff check .
python -m ruff format --check .
```

Tests use deterministic embedding fixtures and mocked Ollama calls. A local browser smoke check indexed the three sample notes with the cached MiniLM encoder and returned a solar answer with its source. This check establishes that the workflow connected end to end. It does not establish retrieval quality across a representative dataset.

PDF extraction requires embedded text. Scanned pages need OCR. Similarity scores are not calibrated confidence values. Generated answers can contain unsupported claims even when they cite a retrieved passage. The similarity threshold is configurable through `STUDYBUDDY_MIN_SIMILARITY`.

The app has no authentication or separate user accounts. Run it on a trusted local machine. A public deployment needs authentication, access controls, request limits, persistent storage, and review of document handling. Avoid uploading confidential documents to remote model services.

## Docker

```powershell
docker build -t studybuddy-rag .
docker run --rm -p 127.0.0.1:8000:8000 -v "${PWD}/artifacts:/app/artifacts" studybuddy-rag
```

The container needs network access for the first model download unless the model cache is mounted. Container builds and live Ollama generation have not been verified in this update.

## Further reading

See [DEVELOPER_GUIDE.md](DEVELOPER_GUIDE.md) for the module walkthrough, retrieval trade-offs and troubleshooting.

## License

MIT for the code. Only index documents you have permission to use.
