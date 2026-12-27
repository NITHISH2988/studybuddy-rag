import test from 'node:test';
import assert from 'node:assert/strict';
import { mkdtemp, readFile, writeFile, rm } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { createHash } from 'node:crypto';
import { assignGroups, reviewerPacket, reconcile, validateReview, prepare, finalize } from './annotation-workflow.mjs';

// Synthetic workflow fixtures only. They are not evaluation data.
const pairs = [
  { id: 'p1', topic_group: 'topic-a', source_id: 'source-a', question: 'What value was recorded?',
    passage: 'The recorded value was 12.', author_id: 'author', provenance: 'synthetic test fixture' },
  { id: 'p2', topic_group: 'topic-b', source_id: 'source-b', question: 'What size was measured?',
    passage: 'The size was not specified.', author_id: 'author', provenance: 'synthetic test fixture' },
];
const reviews = pairs.map((p, i) => ({
  id: p.id, reviewer_id: 'reviewer-a', independent: true, label: i ? 'hard_negative' : 'answerable',
  requested_fact: i ? 'size' : 'recorded value', answer: i ? null : '12',
  quotes: [p.passage], rationale: 'Synthetic test rationale',
}));
const lines = rows => rows.map(x => JSON.stringify(x)).join('\n') + '\n';

test('topic groups stay separate and packets omit labels and split assignments', () => {
  assert.deepEqual(assignGroups(pairs), assignGroups([...pairs].reverse()));
  assert.notEqual(assignGroups(pairs).p1, assignGroups(pairs).p2);
  assert.deepEqual(Object.keys(reviewerPacket(pairs)[0]).sort(), ['id', 'passage', 'question']);
  assert.throws(() => assignGroups([pairs[0], { ...pairs[1], source_id: 'source-a' }]));
});

test('reviews require exact evidence and independent reviewers; disagreements need adjudication', () => {
  assert.throws(() => validateReview(pairs[0], { ...reviews[0], quotes: ['fabricated'] }));
  assert.throws(() => validateReview(pairs[0], { ...reviews[0], reviewer_id: 'author' }));
  assert.throws(() => reconcile(pairs, reviews, reviews));
  const second = reviews.map(r => ({ ...r, reviewer_id: 'reviewer-b' }));
  second[0] = { ...second[0], answer: 'different' };
  assert.throws(() => reconcile(pairs, reviews, second));
  const resolved = reconcile(pairs, reviews, second, [{ ...reviews[0], reviewer_id: 'reviewer-c' }]);
  assert.equal(resolved[0].review_provenance.adjudicator, 'reviewer-c');
});

test('related-number reviews identify the observed quantity and value', () => {
  const review = { ...reviews[0], label: 'related_number', answer: null };
  assert.throws(() => validateReview(pairs[0], review));
  assert.doesNotThrow(() => validateReview(pairs[0], {
    ...review, number_observation: {
      observed_quantity: 'recorded value', observed_value: '12', answers_requested_fact: false,
    },
  }));
  assert.throws(() => validateReview(pairs[0], {
    ...review, number_observation: {
      observed_quantity: 'recorded value', observed_value: '99', answers_requested_fact: false,
    },
  }));
});

test('custodian workflow releases development and a test digest only', async () => {
  const root = await mkdtemp(join(tmpdir(), 'studybuddy-annotation-test-'));
  try {
    const intake = join(root, 'intake.jsonl'), privateDir = join(root, 'private'), publicDir = join(root, 'release');
    await writeFile(intake, lines(pairs));
    await prepare(intake, privateDir);
    const packet = await readFile(join(privateDir, 'review-a.jsonl'), 'utf8');
    assert.ok(!packet.includes('answerable') && !packet.includes('locked_test'));
    await writeFile(join(privateDir, 'completed-a.jsonl'), lines(reviews));
    await writeFile(join(privateDir, 'completed-b.jsonl'), lines(reviews.map(r => ({ ...r, reviewer_id: 'reviewer-b' }))));
    await finalize(privateDir, publicDir);
    const manifest = JSON.parse(await readFile(join(publicDir, 'release-manifest.json'), 'utf8'));
    const locked = await readFile(join(privateDir, 'locked-test.jsonl'), 'utf8');
    assert.equal(manifest.locked_test_sha256, createHash('sha256').update(locked).digest('hex'));
    assert.equal(manifest.development_count, 1);
    assert.equal(manifest.locked_test_count, 1);
    await assert.rejects(readFile(join(publicDir, 'locked-test.jsonl')));
    await assert.rejects(finalize(privateDir, publicDir));
  } finally {
    await rm(root, { recursive: true, force: true });
  }
});
