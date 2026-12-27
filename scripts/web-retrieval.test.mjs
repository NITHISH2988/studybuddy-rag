import test from 'node:test';
import assert from 'node:assert/strict';
import { reconstructAbstract, searchStackOverflow, searchWebSources } from '../src/studybuddy/static/web-retrieval.js';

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
  assert.equal(calls.length, 4);
  assert.equal(new URL(calls[3]).searchParams.get('answers'), '1');
  assert.equal(result.candidates[0].source, 'OPENALEX');
  assert.equal(result.candidates[0].excerpt, 'example abstract');
  assert.match(result.warning, /Wikipedia unavailable/);
});

const textFromFixture = html => (html || '').replace(/<[^>]+>/g, ' ').replace(/\s+/g, ' ').trim();
const response = data => ({ ok: true, json: async () => data });

test('batches answers by question and prefers accepted answers over higher scores', async () => {
  const calls = [];
  const fetchMock = async url => {
    const parsed = new URL(url);
    calls.push(parsed);
    if (parsed.pathname.endsWith('/search/advanced')) {
      assert.equal(parsed.searchParams.get('accepted'), 'true');
      return response({ items: [
        { question_id: 1, title: 'First', link: 'https://stackoverflow.com/questions/1', accepted_answer_id: 11, body: 'Question text' },
        { question_id: 2, title: 'Second', link: 'https://stackoverflow.com/questions/2' },
      ] });
    }
    assert.equal(parsed.pathname, '/2.3/questions/1;2/answers');
    assert.equal(parsed.searchParams.get('sort'), 'votes');
    assert.equal(parsed.searchParams.get('filter'), 'withbody');
    return response({ items: [
      { question_id: 1, answer_id: 12, score: 50, body: '<p>Popular alternative</p>' },
      { question_id: 2, answer_id: 21, score: 2, body: '<p>Lower score</p>' },
      { question_id: 1, answer_id: 11, score: 1, body: '<p>Accepted explanation</p>' },
      { question_id: 2, answer_id: 22, score: 20, body: '<pre><code>print()</code></pre><p>Top answer</p>' },
    ] });
  };
  const results = await searchStackOverflow('example', fetchMock, textFromFixture);
  assert.equal(calls.length, 2);
  assert.equal(results[0].excerpt, 'Accepted explanation');
  assert.equal(results[1].excerpt, 'print() Top answer');
  assert.equal(results[0].url, 'https://stackoverflow.com/questions/1');
  assert.equal(results[1].source, 'STACKOVERFLOW');
});

test('falls back to answered questions and never uses question bodies', async () => {
  const calls = [];
  const fetchMock = async url => {
    const parsed = new URL(url);
    calls.push(parsed);
    if (calls.length === 1) return response({ items: [] });
    if (calls.length === 2) {
      assert.equal(parsed.searchParams.get('accepted'), null);
      assert.equal(parsed.searchParams.get('answers'), '1');
      return response({ items: [{ question_id: 3, title: 'Third', body: 'Question body' }] });
    }
    return response({ items: [{ question_id: 3, answer_id: 31, score: 5, body: '<p>Actual answer</p>' }] });
  };
  const results = await searchStackOverflow('example', fetchMock, textFromFixture);
  assert.equal(calls.length, 3);
  assert.equal(results[0].excerpt, 'Actual answer');
});
