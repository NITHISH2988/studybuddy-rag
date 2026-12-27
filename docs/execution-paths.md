# Execution paths and diagnostic scope

## Browser workspace

`src/studybuddy/static/app.js` dispatches `/research` to `window.StudyBuddyLocal` when the static build loads `scripts/browser-runtime.js`. Notes are chunked in memory and stored in IndexedDB. Optional web search calls `searchWebSources` in `src/studybuddy/static/web-retrieval.js` for Wikipedia, OpenAlex and Stack Overflow. Provider failures are handled independently.

`scripts/browser-retrieval.js:rank` computes weighted term overlap using corpus frequencies and cosine normalization. It drops zero-score candidates and sorts by score plus optional feedback adjustment. The runtime selects up to two distinct source keys and extracts up to three sentences from each. There is no semantic answerability check, embedding model or LLM in this path. An overlapping term can be enough to return an option.

The browser benchmark runs the shared ranker in Node. Local p50/p95 measure in-memory ranking only. Index build measures chunk materialization. The separate mock-web timing includes adapter fan-out and ranking with fixed responses. Neither measures live network latency or end-to-end response time. IndexedDB, uploads, UI, and answer construction are excluded.

## Python API

`src/studybuddy/api.py` routes `/ask` and `/research` to `StudyBuddyService` in `service.py`. `/ask` uses `SQLiteVectorStore.search` for normalized embedding cosine search with a minimum score, then synthesizes an answer. `/research` first retrieves up to six notes using that dense threshold. Optional web search in this runtime uses Wikipedia, embeds its excerpts, then reranks with 0.7 dense similarity, 0.3 lexical overlap and bounded feedback. It selects up to two options. The configured generator may use Gemini, Groq, Ollama or an extractive fallback. No separate claim-answerability gate runs before selection.

The Python benchmark is a separate offline simulation. It scores all 17 labeled document passages with MiniLM and optionally lexical overlap or synthetic feedback. It applies the 0.2 threshold to the final score and takes up to three results. It does not reproduce the API's dense prefilter, web search, live feedback or generation. Its latency covers query encoding and ranking, excluding ingestion and answer scoring. Benchmark numbers cannot be assigned to the browser or treated as exact API latency.

## Inspect the diagnostics

From the repository root, with Python dependencies and the MiniLM model available:

```powershell
python -m studybuddy.diagnostics
node scripts/browser-diagnostics.mjs
```

The commands write separate JSON files under `reports/`. Each contains all query labels, selected candidates, evidence excerpts, scores and separate lists of false acceptances, false rejections and ranking misses. Python scores include dense and lexical components. The browser report includes local decisions and a separate unjudged mock-web trace. No live sources are fetched by these commands. The manually reviewed missing details are in `examples/hard_negative_review.json`.

A false acceptance means a negative query returned at least one candidate. A false rejection means a positive query returned none. A ranking miss means candidates were returned for a positive query but none of the selected documents matched its labels. Labels judge the local corpus only, so mock web results cannot be scored for answerability. The failure categories are hypotheses. Related definitions can be correct while failing to provide the requested experiment details. There is no evidence here of factually misleading sources or missing live web results.

## Findings from the 90-query run

The Python hybrid benchmark accepted all 30 hard negatives and rejected all 10 easy negatives. Its two positive false rejections were q26 and q31. The browser local ranker accepted all 30 hard negatives and two easy negatives. Its diagnostic uses the workspace's top-two selection, while the browser benchmark reports retrieval metrics at three.

For example, q65 asks for the batch size. The top Python passage, *Batch normalization*, describes batch statistics but supplies no size. Its hybrid score was approximately 0.563, above the 0.2 threshold. The score reflects related terminology and semantic similarity. The source contains no answer to the requested value.

A small next experiment is to label whether the top passage contains the requested detail and evaluate a separate evidence-sufficiency check on held-out positives and hard negatives. Measure false rejections alongside false acceptances before changing the production gate. Live-web answerability requires separate source judgments.
