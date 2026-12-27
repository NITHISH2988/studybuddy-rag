import { createHash } from 'node:crypto';
import { mkdir, readFile, writeFile } from 'node:fs/promises';
import { isAbsolute, relative, resolve, sep } from 'node:path';
import { fileURLToPath, pathToFileURL } from 'node:url';

const repo = resolve(fileURLToPath(new URL('..', import.meta.url)));
const labels = new Set(['answerable', 'hard_negative', 'related_number', 'ambiguous', 'easy_negative']);
const hash = value => createHash('sha256').update(value).digest('hex');
const normalize = value => value.trim().toLowerCase().replace(/\s+/g, ' ');
const jsonl = rows => rows.map(row => JSON.stringify(row)).join('\n') + '\n';
const readLines = async file => (await readFile(file, 'utf8')).split(/\r?\n/).filter(line => line.trim()).map(JSON.parse);

function inside(parent, child) {
  const rel = relative(resolve(parent), resolve(child));
  return rel === '' || (!rel.startsWith('..' + sep) && rel !== '..' && !isAbsolute(rel));
}

function requirePrivate(dir) {
  if (inside(repo, dir) || inside(dir, repo)) {
    throw new Error('Private custodian directory must be outside the repository and its ancestors');
  }
}

export function validatePairs(pairs) {
  if (!Array.isArray(pairs) || !pairs.length) throw new Error('Provide human-authored pairs');
  const ids = new Set(), pairsSeen = new Set(), questions = new Map(), sources = new Map(), passages = new Map();
  for (const p of pairs) {
    for (const key of ['id', 'topic_group', 'source_id', 'question', 'passage', 'author_id', 'provenance']) {
      if (typeof p[key] !== 'string' || !p[key].trim()) throw new Error('Missing ' + key);
    }
    const pairKey = JSON.stringify([normalize(p.question), normalize(p.passage)]);
    if (ids.has(p.id) || pairsSeen.has(pairKey)) throw new Error('Duplicate pair: ' + p.id);
    ids.add(p.id); pairsSeen.add(pairKey);
    for (const [map, key] of [[sources, p.source_id], [passages, normalize(p.passage)], [questions, normalize(p.question)]]) {
      if (map.has(key) && map.get(key) !== p.topic_group) throw new Error('Related source spans topic groups: ' + p.id);
      map.set(key, p.topic_group);
    }
    if ('label' in p || 'checker_decision' in p) throw new Error('Intake must be unlabelled: ' + p.id);
  }
}

export function assignGroups(pairs) {
  validatePairs(pairs);
  const groups = [...new Set(pairs.map(p => p.topic_group))];
  if (groups.length < 2) throw new Error('At least two independent topic groups are needed');
  groups.sort((a, b) => hash('studybuddy-annotation-v1:' + a).localeCompare(hash('studybuddy-annotation-v1:' + b)));
  const dev = new Set(groups.slice(0, Math.max(1, Math.min(groups.length - 1, Math.floor(groups.length * 0.6)))));
  return Object.fromEntries(pairs.map(p => [p.id, dev.has(p.topic_group) ? 'development' : 'locked_test']));
}

export function reviewerPacket(pairs) {
  return pairs.map(({ id, question, passage }) => ({ id, question, passage }))
    .sort((a, b) => hash('packet-v1:' + a.id).localeCompare(hash('packet-v1:' + b.id)));
}

export function validateReview(pair, review) {
  if (!review || review.id !== pair.id || !labels.has(review.label) ||
      typeof review.reviewer_id !== 'string' || !review.reviewer_id.trim() ||
      review.reviewer_id === pair.author_id || review.independent !== true ||
      typeof review.requested_fact !== 'string' || !review.requested_fact.trim() ||
      typeof review.rationale !== 'string' || !review.rationale.trim() ||
      !Array.isArray(review.quotes) || review.quotes.some(q => typeof q !== 'string' || !q.trim() || !pair.passage.includes(q))) {
    throw new Error('Invalid independent review for ' + pair.id);
  }
  if (review.label === 'answerable' &&
      (typeof review.answer !== 'string' || !review.answer.trim() || !review.quotes.length)) {
    throw new Error('Answerable review needs an answer and exact evidence quote: ' + pair.id);
  }
  if (['hard_negative', 'related_number', 'ambiguous'].includes(review.label) && !review.quotes.length) {
    throw new Error('Review needs a relevant evidence quote: ' + pair.id);
  }
  if (review.label === 'related_number') {
    const n = review.number_observation;
    if (!n || typeof n.observed_quantity !== 'string' || !n.observed_quantity.trim() ||
        typeof n.observed_value !== 'string' || !n.observed_value.trim() ||
        n.answers_requested_fact !== false || !review.quotes.some(q => q.includes(n.observed_value))) {
      throw new Error('Related-number review must identify the observed quantity and value: ' + pair.id);
    }
  }
  if (review.label !== 'answerable' && review.answer != null) throw new Error('Non-answerable review must use answer: null');
}

export function reconcile(pairs, first, second, adjudications = []) {
  validatePairs(pairs);
  function index(rows) {
    const result = new Map(rows.map(r => [r.id, r]));
    if (result.size !== rows.length || rows.some(r => !pairs.some(p => p.id === r.id))) throw new Error('Duplicate or unknown review ID');
    return result;
  }
  const a = index(first), b = index(second), decisions = index(adjudications);
  return pairs.map(pair => {
    const one = a.get(pair.id), two = b.get(pair.id);
    validateReview(pair, one); validateReview(pair, two);
    if (one.reviewer_id === two.reviewer_id) throw new Error('Reviewers must differ: ' + pair.id);
    const agree = one.label === two.label &&
      normalize(one.answer || '') === normalize(two.answer || '') &&
      normalize(one.requested_fact) === normalize(two.requested_fact) &&
      (one.label !== 'related_number' ||
        (normalize(one.number_observation.observed_quantity) === normalize(two.number_observation.observed_quantity) &&
          normalize(one.number_observation.observed_value) === normalize(two.number_observation.observed_value)));
    let final = one;
    if (!agree) {
      final = decisions.get(pair.id);
      validateReview(pair, final);
      if ([one.reviewer_id, two.reviewer_id].includes(final.reviewer_id)) throw new Error('Adjudicator must be distinct: ' + pair.id);
    }
    return { ...pair, label: final.label, requested_fact: final.requested_fact, answer: final.answer ?? null,
      number_observation: final.number_observation ?? null,
      quotes: final.quotes, rationale: final.rationale,
      review_provenance: { reviewers: [one.reviewer_id, two.reviewer_id], adjudicator: agree ? null : final.reviewer_id } };
  });
}

export async function prepare(input, privateDir) {
  requirePrivate(input);
  requirePrivate(privateDir);
  const pairs = await readLines(input);
  const assignments = assignGroups(pairs);
  const legacy = JSON.parse(await readFile(resolve(repo, 'examples/benchmark_dataset.json'), 'utf8'));
  const oldQuestions = new Set(legacy.queries.map(q => normalize(q.query)));
  const oldPassages = new Set(legacy.documents.map(d => normalize(d.text)));
  if (pairs.some(p => oldQuestions.has(normalize(p.question)) || oldPassages.has(normalize(p.passage)))) {
    throw new Error('Previously inspected benchmark material cannot enter the independent dataset');
  }
  await mkdir(privateDir); // Refuse to overwrite an existing custodian workspace.
  const write = (name, value) => writeFile(resolve(privateDir, name), value, { flag: 'wx' });
  await write('intake.jsonl', jsonl(pairs));
  await write('manifest.json', JSON.stringify({ version: 1, intake_sha256: hash(jsonl(pairs)), assignments }, null, 2));
  const packet = jsonl(reviewerPacket(pairs));
  await write('review-a.jsonl', packet);
  await write('review-b.jsonl', packet);
}

export async function finalize(privateDir, publicDir) {
  requirePrivate(privateDir);
  if (inside(privateDir, publicDir) || inside(publicDir, privateDir)) throw new Error('Public and private directories must be separate');
  const manifest = JSON.parse(await readFile(resolve(privateDir, 'manifest.json'), 'utf8'));
  const pairs = await readLines(resolve(privateDir, 'intake.jsonl'));
  if (hash(jsonl(pairs)) !== manifest.intake_sha256 ||
      JSON.stringify(assignGroups(pairs)) !== JSON.stringify(manifest.assignments)) throw new Error('Intake or split changed');
  const first = await readLines(resolve(privateDir, 'completed-a.jsonl'));
  const second = await readLines(resolve(privateDir, 'completed-b.jsonl'));
  let adjudications = [];
  try { adjudications = await readLines(resolve(privateDir, 'adjudicated.jsonl')); }
  catch (error) { if (error.code !== 'ENOENT') throw error; }
  const labelled = reconcile(pairs, first, second, adjudications);
  const dev = labelled.filter(p => manifest.assignments[p.id] === 'development');
  const test = labelled.filter(p => manifest.assignments[p.id] === 'locked_test');
  const testText = jsonl(test), devText = jsonl(dev);
  await mkdir(publicDir);
  await writeFile(resolve(privateDir, 'locked-test.jsonl'), testText, { flag: 'wx' });
  const coverage = rows => Object.fromEntries([...labels].map(label => [label, rows.filter(r => r.label === label).length]));
  await writeFile(resolve(privateDir, 'coverage.json'), JSON.stringify({
    development: coverage(dev), locked_test: coverage(test),
  }, null, 2), { flag: 'wx' });
  await writeFile(resolve(publicDir, 'development.jsonl'), devText, { flag: 'wx' });
  await writeFile(resolve(publicDir, 'release-manifest.json'), JSON.stringify({
    version: 1, development_sha256: hash(devText), locked_test_sha256: hash(testText),
    development_count: dev.length, locked_test_count: test.length,
    note: 'Test content retained by the independent custodian.'
  }, null, 2) + '\n', { flag: 'wx' });
}

if (process.argv[1] && import.meta.url === pathToFileURL(process.argv[1]).href) {
  const [command, first, second] = process.argv.slice(2);
  if (!first || !second || !['prepare', 'finalize'].includes(command)) {
    throw new Error('Usage: annotation-workflow.mjs prepare <intake.jsonl> <private-dir> | finalize <private-dir> <public-dir>');
  }
  if (command === 'prepare') await prepare(resolve(first), resolve(second));
  else await finalize(resolve(first), resolve(second));
}
