import test from 'node:test';
import assert from 'node:assert/strict';
import { readFile } from 'node:fs/promises';
import { runBrowserBenchmark } from './browser-benchmark.mjs';

test('offline browser benchmark exercises the shared retrieval pipeline', async () => {
  const dataset = JSON.parse(await readFile(new URL('../examples/benchmark_dataset.json', import.meta.url)));
  const result = await runBrowserBenchmark(dataset);
  assert.equal(result.queries, 90);
  assert.equal(result.abstention_by_difficulty.easy.queries, 10);
  assert.equal(result.abstention_by_difficulty.hard.queries, 30);
  assert.match(result.measurement_scope.web, /excludes real network/);
  for (const key of ['index_ms', 'local_p50_ms', 'local_p95_ms', 'web_p50_ms', 'web_p95_ms']) {
    assert.ok(Number.isFinite(result[key]) && result[key] >= 0);
  }
  for (const key of ['recall_at_3', 'mrr_at_3', 'abstention_accuracy']) {
    assert.ok(result[key] >= 0 && result[key] <= 1);
  }
});
