---
title: StudyBuddy RAG
emoji: 📚
colorFrom: blue
colorTo: indigo
sdk: docker
app_port: 7860
---

# StudyBuddy RAG

## Deployment (Vercel + Hugging Face Spaces)

The frontend can be built as static HTML, CSS and JavaScript on Vercel. The
Docker Space runs the FastAPI backend on port 7860.

1. Create a Docker Space and set `GEMINI_API_KEY` as a Space secret if you
   want Gemini synthesis. Without a key the backend can use its extractive fallback.
2. In the GitHub repository's Actions secrets, set `HF_TOKEN` to a token with
   write access to the Space and `HF_SPACE_REPO` to `owner/space-name`.
   Push to `main` or `release-candidate/initial` to sync the repository.
   The workflow preserves the Space's Git history and pushes normally.
3. Import the repository into Vercel and set `STUDYBUDDY_API_URL` to the
   Space's HTTPS application URL. The build injects it into the static page.
   Leave it empty when serving the frontend directly from FastAPI.

Separate-origin hosting also requires the backend to permit requests from the
frontend origin. Cross-origin access is not configured by this change, so
the split deployment needs that configuration before browser requests will work.
The workflow requires the GitHub secrets to be set before a matching push.

A local study workspace for asking questions across notes and inspecting the passages behind each answer.

![Python](https://img.shields.io/badge/Python-3.10%2B-blue) ![FastAPI](https://img.shields.io/badge/FastAPI-API-009688) ![License](https://img.shields.io/badge/license-MIT-green)

## What I built

I wanted a way to search my study notes using natural questions and see where the answer came from. StudyBuddy indexes documents with embeddings, retrieves similar passages from SQLite, and returns source excerpts alongside the answer.

The default `auto` mode selects Gemini when its key is configured, then Groq, then a reachable Ollama model. Without a configured model it returns retrieved excerpts. The interface shows the generator used for each response. Cloud generation sends the question and retrieved excerpts to the selected provider.

## Features

- Responsive study workspace with a persistent document library
- Paste notes or upload TXT, Markdown, PDF and DOCX files
- Load three original sample notes and try suggested questions
- Dense retrieval with Sentence Transformers or Ollama embeddings
- Inspect ranked source excerpts and similarity scores
- Delete individual documents from the local library
- Optional Ollama chat generation with source labels
- Gemini and Groq REST generation with an extractive fallback on provider errors
- Cited synthesis and a lexical citation support score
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

Open http://127.0.0.1:8000/ and choose a suggested question. On startup, an empty library is seeded with the three sample notes. **Load sample notes** can restore missing samples. Expand a source to inspect its excerpt.

Automatic seeding does not make the library read-only. The `STUDYBUDDY_READONLY_DEMO` flag is not implemented in this version. Keep the app local until the requested write restrictions are implemented and verified.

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
  W[Optional Wikipedia fetch] --> F
  F --> I[Hybrid scoring and feedback shrinkage]
  I --> G[Gemini, Groq, Ollama or extractive answer]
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

Run the curated 25-query benchmark from the repository root with `python -m studybuddy.benchmark`. The following results came from a local run with the cached MiniLM encoder.

| Method | Recall@3 | MRR@3 | Avg Faithfulness | p95 Latency (ms) |
|---|---:|---:|---:|---:|
| Dense-Only Retrieval (MiniLM-L6-v2) | 0.960 | 0.727 | 1.000 | 18.87 |
| Hybrid Retrieval (0.7 Dense + 0.3 Lexical Overlap) | 1.000 | 0.800 | 1.000 | 17.45 |
| Hybrid + Simulated Feedback Re-ranking | 1.000 | 0.773 | 1.000 | 19.10 |

The dataset contains five original notes, twelve related distractor passages and 25 hand-written queries. Labels identify relevant documents. Feedback priors are synthetic and fixed. Latency includes query encoding and ranking on the local machine and will vary. Prefix citations now apply to their full passage, correcting the previous score of 0.238. The faithfulness score measures lexical overlap in cited sentences. It can miss paraphrases, contradictions and unsupported claims. The benchmark uses extractive output and does not measure cloud model quality. The simulated feedback method did not improve MRR over hybrid retrieval in this run.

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
docker run --rm -p 127.0.0.1:7860:7860 -v "${PWD}/artifacts:/app/artifacts" studybuddy-rag
```

The Docker build downloads MiniLM into the image. Container builds and live cloud generation have not been verified in this update.

## Hugging Face Spaces

Use the [Docker Space setup guide](https://huggingface.co/docs/hub/spaces-sdks-docker) to create a Docker Space with the free CPU hardware option. The README metadata selects the Docker SDK and port 7860. Add the repository files to the Space, then set `GEMINI_API_KEY` or `GROQ_API_KEY` in Space secrets if you want cloud synthesis. Free provider quotas and availability vary.

The current document store is shared. Workspace IDs currently scope feedback only. Public multi-tenant document isolation and authenticated access remain unfinished. Keep this version local until those requirements are implemented and reviewed. Space disk storage can be ephemeral.

## Further reading

See [DEVELOPER_GUIDE.md](DEVELOPER_GUIDE.md) for the module walkthrough, retrieval trade-offs and troubleshooting.

## License

MIT for the code. Only index documents you have permission to use.
