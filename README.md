---
title: StudyBuddy RAG
emoji: 📚
colorFrom: blue
colorTo: indigo
sdk: gradio
app_file: app.py
---

# StudyBuddy RAG

[**Live Demo: https://studybuddy.esper.in**](https://studybuddy.esper.in)

![Python](https://img.shields.io/badge/Python-3.10%2B-blue) ![FastAPI](https://img.shields.io/badge/FastAPI-API-009688) ![License](https://img.shields.io/badge/license-MIT-green)

StudyBuddy is a study workspace for asking questions across notes and inspecting the passages behind each answer. It offers a browser-based workspace on Vercel and an optional Python engine for local retrieval experiments and model-backed answers.

## Two runtimes

| | Browser workspace | Local Python engine |
|---|---|---|
| Storage | IndexedDB in the current browser and origin | SQLite on the machine running FastAPI |
| Retrieval | Text similarity and feedback-based ranking | Sentence Transformers or Ollama embeddings, cosine similarity and lexical scoring |
| Answers | Extractive passages with source links | Extractive answers or optional Gemini, Groq or Ollama generation |
| Web research | Parallel Wikipedia, OpenAlex and Stack Overflow searches | Optional Wikipedia retrieval |
| Run it | Vercel or a static build | FastAPI or Docker |

The hosted workspace keeps documents and ratings in browser storage. Clearing that storage removes the saved library. Web research is opt-in and sends the question to the selected public search sources. The local API stores its library on the server running it.

## Research options and feedback

Upload TXT, Markdown, PDF or DOCX files, or paste notes into the workspace. Sample notes are available to try the workflow. Enable **Search web sources (Wikipedia, OpenAlex, StackOverflow)** to search public sources alongside your notes.

The browser queries Wikipedia, OpenAlex Works and Stack Overflow in parallel. OpenAlex abstracts are reconstructed from their inverted index. Stack Overflow results use accepted answers where available, then the highest-scoring returned answer. If one provider fails, the other results can still be ranked.

Results are ranked together regardless of source. Each source card includes a badge and a link when a public URL is available. Rate an answer to influence future rankings through a bounded feedback adjustment. Scores are ranking signals and do not guarantee an answer is correct.

## Architecture

```mermaid
flowchart TD
  A[Notes and uploaded files] --> B[Browser extraction and chunking]
  B --> C[IndexedDB]
  Q[Question] --> W[Optional parallel web search]
  W --> W1[Wikipedia]
  W --> W2[OpenAlex]
  W --> W3[Stack Overflow]
  C --> R[Browser similarity and feedback ranking]
  Q --> R
  W1 --> R
  W2 --> R
  W3 --> R
  R --> S[Extractive answer and source cards]

  P[Local files and API] --> E[Chunk and embed]
  E --> D[SQLite vector store]
  T[Local API question] --> V[Query embedding and ranking]
  D --> V
  V --> G[Extractive or model-generated answer]
```

The Python vector store normalizes embeddings and uses a dot product for cosine similarity. It records the embedding model name to prevent mixing incompatible vectors in one database. Exact search scans stored vectors, keeping the implementation straightforward for a personal library.

## Run the browser workspace

Install Node.js and run these commands from the repository root.

```powershell
npm ci
npm run build
```

The build writes the static workspace to `dist/`. Vercel uses the included `vercel.json` configuration with `npm run build` and `dist` as the output directory.

## Run the local API

Python 3.10 or newer is required.

```powershell
python -m venv .venv
.\.venv\Scripts\Activate.ps1
python -m pip install -e ".[dev]"
python -m uvicorn studybuddy.api:app --reload
```

Open [the local workspace](http://127.0.0.1:8000/) or [the interactive API docs](http://127.0.0.1:8000/docs). The first indexing operation may download the default MiniLM embedding model. The default extractive workflow requires no generation API key.

| Route | Purpose |
|---|---|
| `GET /health` | Process status and initialized chunk count |
| `GET /documents` | List indexed documents |
| `POST /documents` | Index JSON with `title` and `text` |
| `POST /upload` | Index a multipart file up to 10 MiB |
| `POST /demo` | Add missing sample notes |
| `DELETE /documents/{document_id}` | Remove a document and its chunks |
| `POST /ask` | Ask with `question` and optional `top_k` |
| `POST /research` | Retrieve research options with optional Wikipedia search |
| `POST /feedback` | Record a rating for an answer |
| `POST /evaluate` | Evaluate labeled retrieval queries |

For example, send `{"question":"How do solar panels produce usable electricity?","top_k":4}` to `/ask` after loading the sample notes.

### Optional generation

The local engine can use Gemini, Groq or Ollama. In `auto` mode it checks configured cloud providers and then Ollama, falling back to retrieved excerpts when generation is unavailable. Cloud generation sends the question and retrieved excerpts to the selected provider.

For Ollama, start the service and pull the model you intend to use. For example, configure PowerShell with

```powershell
$env:STUDYBUDDY_GENERATOR = "ollama"
$env:STUDYBUDDY_OLLAMA_CHAT_MODEL = "gemma3"
$env:OLLAMA_BASE_URL = "http://localhost:11434"
```

Restart the API after changing settings. To use Ollama embeddings, set `STUDYBUDDY_EMBEDDING_BACKEND` to `ollama` and `STUDYBUDDY_EMBEDDING_MODEL` to the model name. Use a new `STUDYBUDDY_VECTOR_DB` path when changing embedding models.

## Evaluation

The curated dataset contains 90 queries across 17 passages. It includes 20 direct factoids, 15 paraphrases, 15 cross-passage questions, 10 unrelated negatives and 30 hard in-domain negatives. Hard negatives use familiar terminology while asking for details absent from the notes, such as measured loss values or specific database settings.

### Local Python MiniLM Benchmark (90 Queries)

| Method | Query type | n | Recall@3 | MRR@3 | Abstention accuracy | Groundedness | Answer relevance | p95 ms |
|---|---|---:|---:|---:|---:|---:|---:|---:|
| Dense | Direct | 20 | 0.950 | 0.733 | — | 1.000 | 0.582 | 22.09 |
| Dense | Paraphrase | 15 | 0.800 | 0.578 | — | 1.000 | 0.380 | 26.17 |
| Dense | Multi-hop | 15 | 0.900 | 0.933 | — | 1.000 | 0.665 | 22.33 |
| Dense | Negative | 40 | — | — | 0.275 | — | — | 23.03 |
| Dense | Negative · easy | 10 | — | — | 0.900 | — | — | 21.92 |
| Dense | Negative · hard | 30 | — | — | 0.067 | — | — | 23.05 |
| Dense | Overall | 90 | 0.890 | 0.747 | 0.275 | 1.000 | 0.546 | 24.21 |
| Hybrid | Direct | 20 | 1.000 | 0.750 | — | 1.000 | 0.574 | 21.42 |
| Hybrid | Paraphrase | 15 | 0.733 | 0.544 | — | 0.867 | 0.343 | 23.92 |
| Hybrid | Multi-hop | 15 | 1.000 | 0.967 | — | 1.000 | 0.662 | 23.75 |
| Hybrid | Negative | 40 | — | — | 0.250 | — | — | 23.39 |
| Hybrid | Negative · easy | 10 | — | — | 1.000 | — | — | 21.66 |
| Hybrid | Negative · hard | 30 | — | — | 0.000 | — | — | 23.59 |
| Hybrid | Overall | 90 | 0.920 | 0.753 | 0.250 | 0.960 | 0.531 | 23.34 |
| Hybrid + simulated feedback | Direct | 20 | 1.000 | 0.750 | — | 1.000 | 0.574 | 26.18 |
| Hybrid + simulated feedback | Paraphrase | 15 | 0.533 | 0.500 | — | 0.867 | 0.334 | 24.81 |
| Hybrid + simulated feedback | Multi-hop | 15 | 0.933 | 0.967 | — | 1.000 | 0.662 | 23.06 |
| Hybrid + simulated feedback | Negative | 40 | — | — | 0.225 | — | — | 25.15 |
| Hybrid + simulated feedback | Negative · easy | 10 | — | — | 0.900 | — | — | 22.83 |
| Hybrid + simulated feedback | Negative · hard | 30 | — | — | 0.000 | — | — | 25.84 |
| Hybrid + simulated feedback | Overall | 90 | 0.840 | 0.740 | 0.225 | 0.960 | 0.528 | 25.72 |

Run with `python -m studybuddy.benchmark`. The local run used cached MiniLM embeddings, one CPU thread per numerical runtime and a 0.2 score threshold. Hybrid scoring combines 0.7 dense similarity and 0.3 lexical overlap. Feedback priors are fixed and synthetic. Change the threshold with `--threshold`.

Recall and MRR average over the 50 positive queries. Abstention accuracy is the fraction of the 40 negatives with no result at or above threshold. Hybrid rejected 10/10 easy negatives and 0/30 hard negatives. Similarity alone frequently retrieves related text that lacks the requested answer. The threshold has not been tuned on a held-out set.

Groundedness and relevance average over positives using a deterministic extract from the top passage. Groundedness compares cited claims with evidence sentences using cosine similarity and lexical overlap, with a simple polarity check. Relevance uses question–answer cosine similarity. These are proxies and cannot establish logical entailment or factual correctness. Extractive answers can score highly on groundedness by construction. Python p95 covers query encoding and ranking, excluding answer scoring and ingestion. Results vary by machine.

### Browser Workspace Latency & Retrieval Benchmark

| Queries | Index build ms | Local p50 / p95 ms | Mock web fan-out + ranking p50 / p95 ms | Recall@3 | MRR@3 | Abstention accuracy |
|---:|---:|---:|---:|---:|---:|---:|
| 90 | 9.49 | 0.26 / 0.70 | 0.56 / 1.04 | 0.880 | 0.760 | 0.200 |

**In this recorded benchmark run, the browser local p95 was 0.70 ms for Node in-memory ranking only. This is not end-to-end response latency.** It excludes indexing, browser storage, file parsing, UI rendering, answer construction and network requests. The mock web measurement includes provider adapter fan-out and ranking with fixed responses, excluding live network and provider latency.

Run with `npm run benchmark:browser`. The benchmark shares the workspace's chunking and ranking functions. Index build measures in-memory chunk materialization. Ranking builds term statistics per query. Browser retrieval metrics use local notes only. The browser rejected 8/10 easy negatives and 0/30 hard negatives.

For API evaluation, submit `question`, `answer` and an ordered `sources` list to `/evaluate` for `answer_relevance` and `groundedness`. Optional labeled chunk queries also return Recall@k and MRR@k.

### Hard-negative diagnostics

The Python hybrid benchmark accepted 30/30 hard negatives despite rejecting 10/10 easy negatives. The browser's separate local ranker also accepted all 30 hard negatives. These are corpus-label judgments. Mock web results are unjudged.

```powershell
python -m studybuddy.diagnostics
node scripts/browser-diagnostics.mjs
```

Inspect the separate reports in `reports/` for candidates, evidence, scores and false decisions. See [execution paths and measurement scope](docs/execution-paths.md) for the differences between the benchmarks and production routes. Browser p95 measures Node in-memory ranking only, excluding end-to-end response time.

## Roadmap / What I'd improve next

- Evaluate claim support with a dedicated entailment model and human-reviewed contradictions.
- Expand the corpus and tune abstention thresholds on held-out queries.
- Measure real browser and live-provider latency, and evaluate a reusable browser index.

## Verification

```powershell
node --test scripts/web-retrieval.test.mjs
npm run build
python -m pytest -q
python -m ruff check .
python -m ruff format --check .
```

PDF extraction requires embedded text. Scanned pages need OCR. Generated answers can contain unsupported claims even when they cite a passage. The local API is intended for a trusted local environment.

## Docker

```powershell
docker build -t studybuddy-rag .
docker run --rm -p 127.0.0.1:7860:7860 -v "${PWD}/artifacts:/app/artifacts" studybuddy-rag
```

Open [http://127.0.0.1:7860](http://127.0.0.1:7860). The image downloads MiniLM during the build.

## Hugging Face Spaces

The README metadata configures the Gradio SDK with `app.py` as the entry point. The entry point starts the FastAPI application on port 7860 by default. Create a Space with the Gradio SDK and add the repository files, including `requirements.txt` and `app.py`. Set `GEMINI_API_KEY` or `GROQ_API_KEY` in Space secrets if you want cloud generation. Provider quotas vary, and Space disk storage can be ephemeral.

## Further reading

See [DEVELOPER_GUIDE.md](DEVELOPER_GUIDE.md) for the module walkthrough, retrieval trade-offs and troubleshooting.

## License

MIT for the code. Only index documents you have permission to use.
