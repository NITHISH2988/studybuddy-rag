import { terms, id, makeDocument, rank } from './browser-retrieval.js';
import * as pdfjs from 'pdfjs-dist/build/pdf.mjs';
import mammoth from 'mammoth/mammoth.browser.js';
import { searchWebSources } from '../src/studybuddy/static/web-retrieval.js';

pdfjs.GlobalWorkerOptions.workerSrc = '/assets/pdf.worker.min.mjs';

const samples = [
  ['Demo · Solar energy', 'Photovoltaic cells convert sunlight into direct current electricity. An inverter converts direct current into alternating current for household appliances. Solar panels produce less electricity when shaded. Batteries can store surplus energy for later use.'],
  ['Demo · Neural networks', 'A neural network contains layers of connected units. During training, backpropagation computes gradients of the loss with respect to model parameters. An optimizer uses these gradients to update the weights. Validation data helps detect overfitting.'],
  ['Demo · Database basics', 'A relational database stores data in tables. A primary key uniquely identifies a row. A foreign key references a key in another table and helps maintain referential integrity. An index can speed up reads while adding storage and write overhead.'],
];

const database = new Promise((resolve, reject) => {
  const open = indexedDB.open('studybuddy-workspace', 1);
  open.onupgradeneeded = () => open.result.createObjectStore('workspace');
  open.onsuccess = () => resolve(open.result);
  open.onerror = () => reject(new Error('Browser storage could not be opened.'));
});

async function readState() {
  const db = await database;
  return new Promise((resolve, reject) => {
    const request = db.transaction('workspace').objectStore('workspace').get('library');
    request.onsuccess = () => resolve(request.result || {
      documents: samples.map(([title, text]) => makeDocument(title, text)),
      feedback: {},
      answers: {},
    });
    request.onerror = () => reject(request.error);
  });
}

async function saveState(state) {
  const db = await database;
  return new Promise((resolve, reject) => {
    const transaction = db.transaction('workspace', 'readwrite');
    transaction.objectStore('workspace').put(state, 'library');
    transaction.oncomplete = () => resolve();
    transaction.onerror = () => reject(new Error('Could not save the library. Check browser storage space.'));
  });
}

async function extract(file) {
  const extension = file.name.split('.').pop().toLowerCase();
  if (extension === 'txt' || extension === 'md') return file.text();
  if (extension === 'docx') {
    return (await mammoth.extractRawText({ arrayBuffer: await file.arrayBuffer() })).value;
  }
  if (extension === 'pdf') {
    const pdf = await pdfjs.getDocument({ data: await file.arrayBuffer() }).promise;
    try {
      const pages = [];
      for (let page = 1; page <= pdf.numPages; page++) {
        const content = await (await pdf.getPage(page)).getTextContent();
        pages.push(content.items.map(item => item.str || '').join(' '));
      }
      return pages.join('\n');
    } finally {
      await pdf.destroy();
    }
  }
  throw new Error('Choose a TXT, MD, PDF, or DOCX file.');
}

window.StudyBuddyLocal = async (url, options = {}) => {
  const state = await readState();
  const method = options.method || 'GET';
  const body = typeof options.body === 'string' ? JSON.parse(options.body) : {};
  if (url === '/documents' && method === 'GET') {
    await saveState(state);
    return { documents: state.documents.map(doc => ({
      document_id: doc.document_id, title: doc.title, chunks: doc.passages.length,
    })) };
  }
  if ((url === '/documents' || url === '/upload') && method === 'POST') {
    const file = url === '/upload' ? options.body.get('file') : null;
    const title = file ? file.name : body.title;
    const text = file ? await extract(file) : body.text;
    if (!title?.trim() || !text || text.trim().length < 20) throw new Error('Add a title and at least 20 characters of readable text.');
    const doc = makeDocument(title, text);
    state.documents.unshift(doc);
    await saveState(state);
    return { chunks_added: doc.passages.length };
  }
  if (url.startsWith('/documents/') && method === 'DELETE') {
    const documentId = decodeURIComponent(url.slice('/documents/'.length));
    state.documents = state.documents.filter(doc => doc.document_id !== documentId);
    await saveState(state);
    return { deleted: true };
  }
  if (url === '/demo' && method === 'POST') {
    const missing = samples.filter(([title]) => !state.documents.some(doc => doc.title === title));
    state.documents.push(...missing.map(([title, text]) => makeDocument(title, text)));
    await saveState(state);
    return { documents_added: missing.length };
  }
  if (url === '/feedback' && method === 'POST') {
    const key = state.answers[body.answer_id];
    if (!key) throw new Error('This answer is no longer available. Ask the question again.');
    const previous = state.feedback[key] || { sum: 0, count: 0 };
    state.feedback[key] = { sum: previous.sum + body.rating, count: previous.count + 1 };
    await saveState(state);
    return { saved: true };
  }
  if (url === '/research' && method === 'POST') {
    const candidates = state.documents.flatMap(doc => doc.passages.map((excerpt, index) => ({
      title: doc.title, excerpt, kind: 'notes', source: 'NOTES', document_id: doc.document_id,
      key: 'note:' + doc.document_id + ':' + index,
    })));
    let warning;
    if (body.include_web) {
      const web = await searchWebSources(body.question);
      candidates.push(...web.candidates);
      warning = web.warning;
    }
    const ranked = rank(body.question, candidates, state.feedback);
    const seen = new Set();
    const results = [];
    for (const item of ranked) {
      if (seen.has(item.key)) continue;
      seen.add(item.key);
      const answerId = id();
      state.answers[answerId] = item.key;
      const query = new Set(terms(body.question));
      const sentences = item.excerpt.split(/(?<=[.!?])\s+/);
      const best = sentences.map((sentence, index) => ({
        sentence, index, score: terms(sentence).filter(term => query.has(term)).length,
      })).sort((a, b) => b.score - a.score).slice(0, 3).sort((a, b) => a.index - b.index);
      results.push({
        answer_id: answerId, title: item.title, kind: item.kind, url: item.url,
        source: item.source, document_id: item.document_id,
        excerpt: item.excerpt, answer: best.map(s => s.sentence).join(' '),
      });
      if (results.length === 2) break;
    }
    await saveState(state);
    return {
      options: results, warning, generator: 'extractive',
      synthesis: results.map((item, index) => item.answer + ' [S' + (index + 1) + ']').join('\n\n'),
    };
  }
  throw new Error('This operation is unavailable in the browser workspace.');
};
