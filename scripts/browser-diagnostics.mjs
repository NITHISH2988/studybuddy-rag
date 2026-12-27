import { readFile, mkdir, writeFile } from 'node:fs/promises';
import { pathToFileURL } from 'node:url';
import { makeDocument, rank } from './browser-retrieval.js';
import { FixtureDOMParser, mockFetch } from './browser-benchmark.mjs';
import { searchWebSources } from '../src/studybuddy/static/web-retrieval.js';

export async function buildBrowserReport(dataset, reviews) {
  const notes = dataset.documents.flatMap(doc => makeDocument(doc.title, doc.text).passages.map((excerpt, i) => ({
    title: doc.title, excerpt, document_id: doc.id, kind: 'notes', source: 'NOTES',
    key: 'note:' + doc.id + ':' + i,
  })));
  const groups = { false_acceptances: [], false_rejections: [], ranking_misses: [] };
  const records = [];
  const previousParser = globalThis.DOMParser;
  if (!previousParser) globalThis.DOMParser = FixtureDOMParser;
  try {
    for (const query of dataset.queries) {
      // The workspace filters score > 0 and returns at most two distinct keys.
      const local = rank(query.query, notes, {});
      const selected = local.slice(0, 2);
      const relevant = new Set(query.relevant_doc_ids);
      const accepted = selected.length > 0;
      const falseAcceptance = !relevant.size && accepted;
      const falseRejection = !!relevant.size && !accepted;
      const rankingMiss = !!relevant.size && accepted && !selected.some(x => relevant.has(x.document_id));
      if (falseAcceptance) groups.false_acceptances.push(query.id);
      if (falseRejection) groups.false_rejections.push(query.id);
      if (rankingMiss) groups.ranking_misses.push(query.id);
      const web = await searchWebSources(query.query, mockFetch);
      const combined = rank(query.query, [...notes, ...web.candidates], {});
      records.push({
        id: query.id, query: query.query, category: query.category, difficulty: query.difficulty || null,
        expected_answerable_from_notes: !!relevant.size, relevant_doc_ids: query.relevant_doc_ids,
        missing_detail_review: reviews[query.id] || null,
        local: {
          accepted, false_acceptance: falseAcceptance, false_rejection: falseRejection, ranking_miss: rankingMiss,
          likely_failure_categories: falseAcceptance ? [
            query.difficulty === 'hard' ? 'topical_similarity_without_answer_evidence' : 'incidental_lexical_overlap',
            'insufficient_evidence_checking',
          ]
            : falseRejection ? ['retrieval_below_threshold'] : rankingMiss ? ['retrieval_ranking_failure'] : [],
          candidates: local.slice(0, 3).map(item => ({ ...item, selected: selected.includes(item) })),
          note: 'Only positive lexical scores are returned by rank; zero-score notes are omitted.',
        },
        mocked_web: {
          fetched_sources: web.candidates, warning: web.warning || null,
          candidates: combined.slice(0, 3), selected_keys: combined.slice(0, 2).map(x => x.key),
          judgment: 'Unjudged fixtures. Local labels do not establish web answerability.',
        },
      });
    }
  } finally {
    if (!previousParser) delete globalThis.DOMParser;
  }
  return {
    execution_path: 'Browser text ranking in Node, no embeddings or Python pipeline',
    selection: 'Positive lexical score, top two distinct keys, no feedback',
    scope: 'Local decisions use corpus labels. Web sources are deterministic mock fixtures, not live results; web answerability is unjudged.',
    summary: { queries: records.length, ...Object.fromEntries(Object.entries(groups).map(([k, v]) => [k, v.length])) },
    groups, records,
  };
}

if (process.argv[1] && import.meta.url === pathToFileURL(process.argv[1]).href) {
  const dataset = JSON.parse(await readFile(new URL('../examples/benchmark_dataset.json', import.meta.url), 'utf8'));
  const reviews = JSON.parse(await readFile(new URL('../examples/hard_negative_review.json', import.meta.url), 'utf8'));
  const report = await buildBrowserReport(dataset, reviews);
  await mkdir('reports', { recursive: true });
  await writeFile('reports/browser-diagnostics.json', JSON.stringify(report, null, 2) + '\n');
  console.log(JSON.stringify(report.summary, null, 2));
}
