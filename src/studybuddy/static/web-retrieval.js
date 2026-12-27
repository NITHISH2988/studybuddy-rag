const TIMEOUT_MS = 12000;
let stackBackoffUntil = 0;

export function reconstructAbstract(index) {
  if (!index || typeof index !== 'object') return '';
  const words = [];
  for (const [word, positions] of Object.entries(index)) {
    if (!Array.isArray(positions)) continue;
    for (const position of positions) {
      if (Number.isInteger(position) && position >= 0) words.push([position, word]);
    }
  }
  return words.sort((a, b) => a[0] - b[0]).map(([, word]) => word).join(' ');
}

export function htmlToText(html) {
  // Separate block elements before extracting text, including code blocks.
  const separated = (html || '').replace(/<\/(?:p|div|pre|li|blockquote|h[1-6])\s*>|<br\s*\/?\s*>/gi, '$& ');
  const doc = new DOMParser().parseFromString(separated, 'text/html');
  return (doc.body.textContent || '').replace(/\s+/g, ' ').trim();
}

async function getJson(url, fetchImpl) {
  const controller = new AbortController();
  const timer = setTimeout(() => controller.abort(), TIMEOUT_MS);
  try {
    const response = await fetchImpl(url, { signal: controller.signal });
    if (!response.ok) throw new Error('HTTP ' + response.status);
    return await response.json();
  } finally {
    clearTimeout(timer);
  }
}

async function wikipedia(question, fetchImpl) {
  const params = new URLSearchParams({
    action: 'query', format: 'json', formatversion: '2', origin: '*',
    generator: 'search', gsrsearch: question, gsrnamespace: '0', gsrlimit: '5',
    prop: 'extracts', exintro: '1', explaintext: '1', exchars: '1200',
  });
  const data = await getJson('https://en.wikipedia.org/w/api.php?' + params, fetchImpl);
  if (data.error) throw new Error('Wikipedia search failed');
  return (data.query?.pages || []).filter(page => page.extract && page.pageid).map(page => ({
    title: page.title, excerpt: page.extract.slice(0, 1200), kind: 'web',
    source: 'WIKIPEDIA', key: 'wiki:' + page.pageid,
    url: 'https://en.wikipedia.org/wiki/' + encodeURIComponent(page.title.replaceAll(' ', '_')),
  }));
}

async function openAlex(question, fetchImpl) {
  const params = new URLSearchParams({
    search: question, 'per-page': '3',
    select: 'id,display_name,doi,abstract_inverted_index',
  });
  const data = await getJson('https://api.openalex.org/works?' + params, fetchImpl);
  return (data.results || []).flatMap(work => {
    const excerpt = reconstructAbstract(work.abstract_inverted_index).slice(0, 1800);
    if (!work.id || !work.display_name || !excerpt) return [];
    return [{
      title: work.display_name, excerpt, kind: 'web', source: 'OPENALEX',
      key: 'openalex:' + work.id, url: work.doi || work.id,
    }];
  });
}

function checkStackBackoff(data) {
  if (Number.isFinite(data.backoff) && data.backoff > 0) {
    stackBackoffUntil = Date.now() + data.backoff * 1000;
  }
}

export async function searchStackOverflow(question, fetchImpl, toText = htmlToText) {
  if (Date.now() < stackBackoffUntil) throw new Error('Stack Overflow requested a pause');
  const params = new URLSearchParams({
    site: 'stackoverflow', q: question, sort: 'relevance', pagesize: '3', accepted: 'true',
  });
  let data = await getJson('https://api.stackexchange.com/2.3/search/advanced?' + params, fetchImpl);
  checkStackBackoff(data);
  if (data.error_id) throw new Error('Stack Overflow search failed');
  let questions = data.items || [];
  if (!questions.length && !data.backoff) {
    params.delete('accepted');
    params.set('answers', '1');
    data = await getJson('https://api.stackexchange.com/2.3/search/advanced?' + params, fetchImpl);
    checkStackBackoff(data);
    if (data.error_id) throw new Error('Stack Overflow search failed');
    questions = data.items || [];
  }
  const ids = questions.map(item => item.question_id).filter(Boolean);
  if (!ids.length) return [];
  const answerParams = new URLSearchParams({
    order: 'desc', sort: 'votes', site: 'stackoverflow', filter: 'withbody', pagesize: '100',
  });
  const result = await getJson(
    'https://api.stackexchange.com/2.3/questions/' + ids.join(';') + '/answers?' + answerParams,
    fetchImpl,
  );
  checkStackBackoff(result);
  if (result.error_id) throw new Error('Stack Overflow answer lookup failed');
  const answers = result.items || [];
  return questions.flatMap(item => {
    const matches = answers.filter(answer => answer.question_id === item.question_id && answer.body);
    const accepted = matches.find(answer => answer.answer_id === item.accepted_answer_id);
    const answer = accepted || matches.reduce((best, current) =>
      !best || current.score > best.score ? current : best, null);
    const excerpt = toText(answer?.body).slice(0, 1200);
    if (!item.question_id || !item.title || !excerpt) return [];
    return [{
      title: toText(item.title), excerpt, kind: 'web', source: 'STACKOVERFLOW',
      key: 'stackoverflow:' + item.question_id,
      url: item.link || 'https://stackoverflow.com/questions/' + item.question_id,
    }];
  });
}

export async function searchWebSources(question, fetchImpl = fetch) {
  const providers = [
    ['Wikipedia', wikipedia], ['OpenAlex', openAlex], ['Stack Overflow', searchStackOverflow],
  ];
  const settled = await Promise.allSettled(
    providers.map(([, search]) => search(question, fetchImpl)),
  );
  const candidates = [];
  const unavailable = [];
  settled.forEach((result, index) => {
    if (result.status === 'fulfilled') candidates.push(...result.value);
    else unavailable.push(providers[index][0]);
  });
  return {
    candidates,
    warning: unavailable.length ? unavailable.join(', ') + ' unavailable. Showing available sources.' : undefined,
  };
}
