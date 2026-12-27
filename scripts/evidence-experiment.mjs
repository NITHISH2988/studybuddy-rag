import { readFile, writeFile, mkdir } from 'node:fs/promises';
import { pathToFileURL } from 'node:url';
import { checkEvidence } from './evidence-checks.mjs';
import { datasetHash, makeSplits } from './evidence-splits.mjs';

export const approaches = ['baseline', 'lexical', 'type', 'combined'];

function passagesFor(record, path) {
  const candidates = path === 'python' ? record.candidates : record.local.candidates;
  return candidates.filter(c => c.selected).map(c => c.excerpt);
}

function ratio(n, d) {
  return { count: n, total: d, percent: d ? 100 * n / d : null };
}

export function metrics(records, approach) {
  const positives = records.filter(r => r.expected_answerable);
  const negatives = records.filter(r => !r.expected_answerable);
  const hard = negatives.filter(r => r.difficulty === 'hard');
  const accepted = rows => rows.filter(r => r.decisions[approach].accepted).length;
  const tp = accepted(positives), fp = accepted(negatives);
  const fn = positives.length - tp, tn = negatives.length - fp;
  return {
    hard_negative_rejection: ratio(hard.length - accepted(hard), hard.length),
    positive_retention: ratio(tp, positives.length),
    false_acceptance: ratio(fp, negatives.length),
    false_rejection: ratio(fn, positives.length),
    overall_accuracy: ratio(tp + tn, records.length),
    confusion: { true_positive: tp, false_positive: fp, true_negative: tn, false_negative: fn },
  };
}

export function evaluatePath(dataset, splits, snapshot, path) {
  if (!['python', 'browser'].includes(path)) throw new Error('Unknown execution path');
  if (splits.dataset_sha256 !== datasetHash(dataset) ||
      JSON.stringify(splits) !== JSON.stringify(makeSplits(dataset))) {
    throw new Error('Dataset or split manifest changed; review the experiment before evaluating');
  }
  const byId = new Map(snapshot.records.map(r => [r.id, r]));
  if (byId.size !== dataset.queries.length) throw new Error('Snapshot query count mismatch');
  const records = dataset.queries.map(q => {
    const source = byId.get(q.id);
    if (!source || source.query !== q.query ||
        JSON.stringify(source.relevant_doc_ids) !== JSON.stringify(q.relevant_doc_ids)) {
      throw new Error('Snapshot label mismatch: ' + q.id);
    }
    const passages = passagesFor(source, path);
    const decisions = Object.fromEntries(approaches.map(a => [a, checkEvidence(q.query, passages, a)]));
    return {
      id: q.id, query: q.query, split: splits.assignments[q.id],
      category: q.category, difficulty: q.difficulty || null,
      expected_answerable: q.relevant_doc_ids.length > 0, relevant_doc_ids: q.relevant_doc_ids,
      retrieved_evidence: passages, decisions,
    };
  });
  const results = {};
  for (const split of ['development', 'held_out']) {
    const subset = records.filter(r => r.split === split);
    results[split] = Object.fromEntries(approaches.map(a => [a, metrics(subset, a)]));
  }
  const unresolved = Object.fromEntries(['development', 'held_out'].map(split => [split,
    Object.fromEntries(approaches.map(a => [a, {
      false_acceptances: records.filter(r => r.split === split && !r.expected_answerable && r.decisions[a].accepted).map(r => r.id),
      false_rejections: records.filter(r => r.split === split && r.expected_answerable && !r.decisions[a].accepted).map(r => r.id),
    }]))]));
  return {
    path, retrieval_scope: path === 'python'
      ? 'Frozen Python hybrid benchmark snapshot, top 3 above existing threshold; no web'
      : 'Frozen browser local rank snapshot, top 2 positive-score candidates; no web',
    dataset_sha256: splits.dataset_sha256, snapshot_sha256: datasetHash(snapshot), split_seed: splits.seed,
    note: 'Shadow decisions only. Each check is applied to the same selected passages. Local corpus labels do not judge web sources.',
    results, unresolved, records,
  };
}

async function main() {
  const read = async path => JSON.parse(await readFile(path, 'utf8'));
  const dataset = await read('examples/benchmark_dataset.json');
  const splits = await read('examples/evidence-splits.json');
  await mkdir('reports', { recursive: true });
  for (const [path, file] of [['python', 'reports/python-hybrid-diagnostics.json'], ['browser', 'reports/browser-diagnostics.json']]) {
    const report = evaluatePath(dataset, splits, await read(file), path);
    await writeFile('reports/evidence-' + path + '.json', JSON.stringify(report, null, 2) + '\n');
    console.log(path, JSON.stringify(report.results, null, 2));
  }
}

if (process.argv[1] && import.meta.url === pathToFileURL(process.argv[1]).href) await main();
