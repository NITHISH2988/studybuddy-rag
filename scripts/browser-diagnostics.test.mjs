import test from 'node:test';
import assert from 'node:assert/strict';
import { readFile } from 'node:fs/promises';
import { buildBrowserReport } from './browser-diagnostics.mjs';
import { rank } from './browser-retrieval.js';

test('workspace imports the browser ranker and web adapters directly', async () => {
  const runtime = await readFile(new URL('./browser-runtime.js', import.meta.url), 'utf8');
  const ranker = await readFile(new URL('./browser-retrieval.js', import.meta.url), 'utf8');
  assert.match(runtime, /import .*rank.*from '\.\/browser-retrieval\.js'/);
  assert.match(runtime, /searchWebSources\(body\.question\)/);
  assert.match(runtime, /rank\(body\.question, candidates, state\.feedback\)/);
  assert.doesNotMatch(ranker, /minilm|sentence.transformers|huggingface|python/i);
});

test('browser diagnostics use text ranking and keep mock web unjudged', async () => {
  const dataset = {
    documents: [{ id: 'd1', title: 'Solar', text: 'Solar panels produce electricity.' }],
    queries: [
      { id: 'a', query: 'solar panel size', category: 'negative', difficulty: 'hard', relevant_doc_ids: [] },
      { id: 'b', query: 'solar electricity', category: 'direct', relevant_doc_ids: ['d1'] },
      { id: 'c', query: 'unmatched vocabulary', category: 'direct', relevant_doc_ids: ['d1'] },
    ],
  };
  const report = await buildBrowserReport(dataset, { a: 'Panel size' });
  assert.match(report.execution_path, /no embeddings/);
  assert.deepEqual(report.groups.false_acceptances, ['a']);
  assert.deepEqual(report.groups.false_rejections, ['c']);
  assert.equal(report.records[0].missing_detail_review, 'Panel size');
  assert.equal(report.records[0].local.candidates[0].score,
    rank('solar panel size', [{ title: 'Solar', excerpt: 'Solar panels produce electricity.',
      key: 'note:d1:0' }], {})[0].score);
  assert.ok(report.records[0].mocked_web.fetched_sources.length > 0);
  assert.match(report.records[0].mocked_web.judgment, /Unjudged/);
});
