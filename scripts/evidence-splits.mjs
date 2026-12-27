import { createHash } from 'node:crypto';
import { readFile, writeFile } from 'node:fs/promises';
import { pathToFileURL } from 'node:url';

export function datasetHash(dataset) {
  return createHash('sha256').update(JSON.stringify(dataset)).digest('hex');
}

export function makeSplits(dataset) {
  const groups = new Map();
  for (const query of dataset.queries) {
    const stratum = query.category + ':' + (query.difficulty || 'standard');
    if (!groups.has(stratum)) groups.set(stratum, []);
    groups.get(stratum).push(query.id);
  }
  const assignments = {};
  const hash = id => createHash('sha256').update('studybuddy-evidence-v1:' + id).digest('hex');
  for (const ids of groups.values()) {
    ids.sort((a, b) => hash(a).localeCompare(hash(b)) || a.localeCompare(b));
    const development = Math.floor(ids.length * 0.6);
    ids.forEach((id, index) => { assignments[id] = index < development ? 'development' : 'held_out'; });
  }
  return { version: 1, seed: 'studybuddy-evidence-v1', dataset_sha256: datasetHash(dataset),
    method: 'Stratified by category and negative difficulty; SHA-256 order, 60% development',
    assignments: Object.fromEntries(Object.entries(assignments).sort(([a], [b]) => a.localeCompare(b, 'en', { numeric: true }))) };
}

if (process.argv[1] && import.meta.url === pathToFileURL(process.argv[1]).href) {
  const dataset = JSON.parse(await readFile('examples/benchmark_dataset.json', 'utf8'));
  await writeFile('examples/evidence-splits.json', JSON.stringify(makeSplits(dataset), null, 2) + '\n', { flag: 'wx' });
}
