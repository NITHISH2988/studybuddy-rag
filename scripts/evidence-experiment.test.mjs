import test from 'node:test';
import assert from 'node:assert/strict';
import { checkEvidence, requestedType } from './evidence-checks.mjs';
import { makeSplits } from './evidence-splits.mjs';
import { evaluatePath, metrics } from './evidence-experiment.mjs';

// Synthetic unit fixtures only. These are not benchmark examples.
test('requested answer types and answer-bearing evidence', () => {
  assert.equal(requestedType('What batch size was used?'), 'number');
  assert.equal(requestedType('When did the event happen?'), 'date');
  assert.equal(requestedType('Who wrote the book?'), 'name');
  assert.equal(checkEvidence('What batch size was used?', ['The batch size is 32.'], 'type').accepted, true);
  assert.equal(checkEvidence('What batch size was used?', ['Batch normalization uses batch statistics.'], 'type').accepted, false);
  assert.equal(checkEvidence('What batch size was used?', ['Batch normalization uses batch statistics.'], 'combined').accepted, false);
  assert.equal(checkEvidence('What batch size was used?', ['The batch size is not specified.'], 'type').accepted, false);
  assert.equal(checkEvidence('How does a primary key work?', ['A primary key is a unique row identifier.'], 'lexical').accepted, true);
});

test('conflicting numerical evidence is marked ambiguous', () => {
  const result = checkEvidence('What batch size was used?', ['Batch size is 32.', 'Batch size is 64.'], 'type');
  assert.equal(result.accepted, false);
  assert.match(result.reason, /Conflicting/);
  assert.equal(result.evidence.length, 2);
});

test('metrics keep false positives and false negatives separate', () => {
  const records = [
    { expected_answerable: true, decisions: { type: { accepted: true } } },
    { expected_answerable: true, decisions: { type: { accepted: false } } },
    { expected_answerable: false, difficulty: 'hard', decisions: { type: { accepted: true } } },
    { expected_answerable: false, difficulty: 'hard', decisions: { type: { accepted: false } } },
  ];
  const result = metrics(records, 'type');
  assert.deepEqual(result.confusion, { true_positive: 1, false_positive: 1, true_negative: 1, false_negative: 1 });
  assert.deepEqual(result.hard_negative_rejection, { count: 1, total: 2, percent: 50 });
  assert.equal(result.overall_accuracy.percent, 50);
});

test('splits and reports are deterministic and reject altered labels', () => {
  const dataset = { queries: [
    { id: 'a', query: 'What batch size?', category: 'negative', difficulty: 'hard', relevant_doc_ids: [] },
    { id: 'b', query: 'What is a key?', category: 'direct', relevant_doc_ids: ['d'] },
  ] };
  const splits = makeSplits(dataset);
  assert.deepEqual(makeSplits(dataset), splits);
  const snapshot = { records: [
    { ...dataset.queries[0], candidates: [{ selected: true, excerpt: 'Batch normalization uses statistics.' }] },
    { ...dataset.queries[1], candidates: [{ selected: true, excerpt: 'A key is a unique identifier.' }] },
  ] };
  const report = evaluatePath(dataset, splits, snapshot, 'python');
  assert.deepEqual(evaluatePath(dataset, splits, snapshot, 'python'), report);
  assert.throws(() => evaluatePath({ ...dataset, queries: [{ ...dataset.queries[0], relevant_doc_ids: ['d'] }, dataset.queries[1]] }, splits, snapshot, 'python'));
  assert.throws(() => evaluatePath(dataset, splits, snapshot, 'browser'));
});
