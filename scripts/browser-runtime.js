import * as pdfjs from 'pdfjs-dist/build/pdf.mjs';
import mammoth from 'mammoth/mammoth.browser.js';

pdfjs.GlobalWorkerOptions.workerSrc = '/assets/pdf.worker.min.mjs';

const samples = [
  ['Demo · Solar energy', 'Photovoltaic cells convert sunlight into direct current electricity. An inverter converts direct current into alternating current for household appliances. Solar panels produce less electricity when shaded. Batteries can store surplus energy for later use.'],
  ['Demo · Neural networks', 'A neural network contains layers of connected units. During training, backpropagation computes gradients of the loss with respect to model parameters. An optimizer uses these gradients to update the weights. Validation data helps detect overfitting.'],
  ['Demo · Database basics', 'A relational database stores data in tables. A primary key uniquely identifies a row. A foreign key references a key in another table and helps maintain referential integrity. An index can speed up reads while adding storage and write overhead.'],
];

const stop = new Set('the what how why are does and for with from this that into'.split(' '));
const terms = text => (text.toLowerCase().match(/[\p{L}\p{N}]{3,}/gu) || []).filter(t => !stop.has(t));
const id = () => crypto.randomUUID();

function makeDocument(title, text) {
  const words = text.trim().split(/\s+/);
  const chunks = [];
  for (let start = 0; start < words.length; start += 145) {
    chunks.push(words.slice(start, start + 180).join(' '));
    if (start + 180 >= words.length) break;
  }
  return { document_id: id(), title: title.trim(), passages: chunks };
}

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

async function wikipedia(question) {
  const params = new URLSearchParams({
    action: 'query', format: 'json', formatversion: '2', origin: '*',
    generator: 'search', gsrsearch: question, gsrnamespace: '0', gsrlimit: '5',
    prop: 'extracts', exintro: '1', explaintext: '1', exchars: '1200',
  });
  const response = await fetch('https://en.wikipedia.org/w/api.php?' + params, {
    signal: AbortSignal.timeout(12000),
  });
  if (!response.ok) throw new Error('Wikipedia is unavailable.');
  const data = await response.json();
  return (data.query?.pages || []).filter(page => page.extract).map(page => ({
    title: page.title, excerpt: page.extract.slice(0, 1200), kind: 'web',
    key: 'wiki:' + page.pageid,
    url: 'https://en.wikipedia.org/wiki/' + encodeURIComponent(page.title.replaceAll(' ', '_')),
  }));
}

function rank(question, candidates, feedback) {
  const query = new Set(terms(question));
  if (!query.size || !candidates.length) return [];
  const counts = candidates.map(item => {
    const map = new Map();
    for (const term of terms(item.title + ' ' + item.excerpt)) map.set(term, (map.get(term) || 0) + 1);
    return map;
  });
  const frequency = new Map();
  for (const map of counts) for (const term of map.keys()) frequency.set(term, (frequency.get(term) || 0) + 1);
  const weight = term => Math.log(1 + (candidates.length + 1) / (1 + (frequency.get(term) || 0)));
  const queryNorm = Math.sqrt([...query].reduce((sum, term) => sum + weight(term) ** 2, 0));
  return candidates.map((item, index) => {
    const map = counts[index];
    let dot = 0, norm = 0;
    for (const [term, count] of map) {
      const value = (1 + Math.log(count)) * weight(term);
      norm += value * value;
      if (query.has(term)) dot += value * weight(term);
    }
    const preference = feedback[item.key];
    const adjustment = preference ? 0.08 * (preference.sum / preference.count - 3) / 2 : 0;
    return { ...item, score: dot / (Math.sqrt(norm) * queryNorm || 1), adjustment };
  }).filter(item => item.score > 0)
    .sort((a, b) => (b.score + b.adjustment) - (a.score + a.adjustment));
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
      title: doc.title, excerpt, kind: 'notes', key: 'note:' + doc.document_id + ':' + index,
    })));
    let warning;
    if (body.include_web) {
      try { candidates.push(...await wikipedia(body.question)); }
      catch { warning = 'Wikipedia search is unavailable. Showing local results.'; }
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
