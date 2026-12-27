import { readFile } from 'node:fs/promises';
import { pathToFileURL } from 'node:url';
import { performance } from 'node:perf_hooks';
import { makeDocument, rank } from './browser-retrieval.js';
import { searchWebSources } from '../src/studybuddy/static/web-retrieval.js';

// Fixed offline fixtures exercise the real provider adapters without network I/O.
const fixtures = {
  wiki: { query: { pages: [{ pageid: 1, title: 'Scientific method', extract: 'The scientific method uses observations and experiments.' }] } },
  alex: { results: [{ id: 'https://openalex.org/W1', display_name: 'Research methods', abstract_inverted_index: { Research: [0], methods: [1], vary: [2] } }] },
  questions: { items: [{ question_id: 1, accepted_answer_id: 2, title: 'Programming examples', link: 'https://stackoverflow.com/questions/1' }] },
  answers: { items: [{ question_id: 1, answer_id: 2, score: 4, body: '<p>Programming examples illustrate code.</p>' }] },
};

// Node has no DOMParser. This fixture parser handles only the fixed HTML above.
export class FixtureDOMParser {
  parseFromString(html) {
    return { body: { textContent: html.replace(/<[^>]*>/g, ' ') } };
  }
}

export async function mockFetch(url) {
  const parsed = new URL(url);
  const data = parsed.hostname.includes('wikipedia') ? fixtures.wiki
    : parsed.hostname.includes('openalex') ? fixtures.alex
    : parsed.pathname.endsWith('/answers') ? fixtures.answers : fixtures.questions;
  return { ok: true, json: async () => data };
}

function percentile(values, fraction) {
  const sorted = [...values].sort((a, b) => a - b);
  return sorted[Math.max(0, Math.ceil(fraction * sorted.length) - 1)] || 0;
}

export async function runBrowserBenchmark(dataset) {
  if (!dataset.queries.length) throw new Error('Benchmark queries cannot be empty');
  const start = performance.now();
  const candidates = dataset.documents.flatMap(doc =>
    makeDocument(doc.title, doc.text).passages.map((excerpt, i) => ({
      title: doc.title, excerpt, key: `note:${doc.id}:${i}`, document_id: doc.id,
      kind: 'notes', source: 'NOTES',
    })));
  const indexMs = performance.now() - start;
  const local = [], web = [], recalls = [], reciprocal = [];
  let negatives = 0, rejected = 0;
  const negativeGroups = {};
  const previousParser = globalThis.DOMParser;
  if (!previousParser) globalThis.DOMParser = FixtureDOMParser;
  try {
    for (const query of dataset.queries) {
      let before = performance.now();
      const results = rank(query.query, candidates, {});
      local.push(performance.now() - before);
      const relevant = new Set(query.relevant_doc_ids);
      if (relevant.size) {
        const top = results.slice(0, 3).map(item => item.document_id);
        const found = new Set(top.filter(id => relevant.has(id)));
        recalls.push(found.size / relevant.size);
        const first = top.findIndex(id => relevant.has(id));
        reciprocal.push(first < 0 ? 0 : 1 / (first + 1));
      } else {
        negatives++;
        if (!results.length) rejected++;
        const group = negativeGroups[query.difficulty || 'unspecified'] ||= { queries: 0, rejected: 0 };
        group.queries++;
        if (!results.length) group.rejected++;
      }
      before = performance.now();
      const remote = await searchWebSources(query.query, mockFetch);
      rank(query.query, [...candidates, ...remote.candidates], {});
      web.push(performance.now() - before);
    }
  } finally {
    if (!previousParser) delete globalThis.DOMParser;
  }
  const mean = values => values.reduce((a, b) => a + b, 0) / (values.length || 1);
  return {
    queries: dataset.queries.length, index_ms: indexMs,
    local_p50_ms: percentile(local, 0.5), local_p95_ms: percentile(local, 0.95),
    web_p50_ms: percentile(web, 0.5), web_p95_ms: percentile(web, 0.95),
    recall_at_3: mean(recalls), mrr_at_3: mean(reciprocal),
    abstention_accuracy: negatives ? rejected / negatives : null,
    abstention_by_difficulty: Object.fromEntries(Object.entries(negativeGroups).map(([name, group]) =>
      [name, { ...group, accuracy: group.rejected / group.queries }])),
    measurement_scope: {
      local: 'Node in-memory ranking only; excludes indexing, storage, UI and answer generation',
      web: 'Node deterministic mock provider fan-out and ranking; excludes real network and end-to-end response time',
    },
  };
}

if (process.argv[1] && import.meta.url === pathToFileURL(process.argv[1]).href) {
  const dataset = JSON.parse(await readFile(new URL('../examples/benchmark_dataset.json', import.meta.url), 'utf8'));
  console.log(JSON.stringify(await runBrowserBenchmark(dataset), null, 2));
}
