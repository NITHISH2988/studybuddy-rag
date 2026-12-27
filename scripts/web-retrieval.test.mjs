import test from 'node:test';
import assert from 'node:assert/strict';
import { reconstructAbstract, searchWebSources } from '../src/studybuddy/static/web-retrieval.js';

test('reconstructs OpenAlex words in position order', () => {
  assert.equal(reconstructAbstract({ world: [1, 3], hello: [0], and: [2] }), 'hello world and world');
  assert.equal(reconstructAbstract(null), '');
});

test('starts providers together and retains results when one fails', async () => {
  const calls = [];
  let release;
  const gate = new Promise(resolve => { release = resolve; });
  const fetchMock = async url => {
    calls.push(url);
    if (calls.length === 3) release();
    await gate;
    if (url.includes('wikipedia.org')) throw new Error('Unavailable');
    const data = url.includes('openalex.org')
      ? { results: [{ id: 'https://openalex.org/W1', display_name: 'Example',
          abstract_inverted_index: { example: [0], abstract: [1] } }] }
      : { items: [] };
    return { ok: true, json: async () => data };
  };
  const result = await searchWebSources('example', fetchMock);
  assert.equal(calls.length, 3);
  assert.equal(result.candidates[0].source, 'OPENALEX');
  assert.equal(result.candidates[0].excerpt, 'example abstract');
  assert.match(result.warning, /Wikipedia unavailable/);
});
