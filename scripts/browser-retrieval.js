const stop = new Set('the what how why are does and for with from this that into'.split(' '));
export const terms = text => (text.toLowerCase().match(/[\p{L}\p{N}]{3,}/gu) || []).filter(t => !stop.has(t));
export const id = () => crypto.randomUUID();

export function makeDocument(title, text) {
  const words = text.trim().split(/\s+/);
  const chunks = [];
  for (let start = 0; start < words.length; start += 145) {
    chunks.push(words.slice(start, start + 180).join(' '));
    if (start + 180 >= words.length) break;
  }
  return { document_id: id(), title: title.trim(), passages: chunks };
}

export function rank(question, candidates, feedback) {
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
