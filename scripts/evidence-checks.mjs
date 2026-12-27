// Shadow-only rules. These heuristics do not establish entailment.
const stop = new Set(('a an the is are was were be been being do does did how what which who when why where ' +
  'of to in on at by for from with and or that this these those it its as can may will not ' +
  'used use using described example examples notes here actually numerical number many much ' +
  'value values measured measurement specific exact called name names size rate coefficient ' +
  'count counts threshold type kind').split(' '));

function tokens(text) {
  return (text.toLowerCase().match(/[\p{L}\p{N}]+/gu) || [])
    .filter(t => t.length > 2 && !stop.has(t) && !/^\d+$/.test(t))
    .map(t => t.length > 4 && t.endsWith('s') ? t.slice(0, -1) : t);
}

export function requestedType(question) {
  const q = question.toLowerCase();
  if (/\b(when|what date|which date|what year|which year)\b/.test(q)) return 'date';
  if (/\b(how many|how much|how long|how often|numerical|number of|size|rate|coefficient|threshold|value|percentage|percent|confidence interval)\b/.test(q)) return 'number';
  if (/\b(who|whose|name|named|which (?:optimizer|engine|version|function|basis|model|algorithm|language|database|sql))\b/.test(q)) return 'name';
  if (/\b(what is|what are|define|definition|meaning of)\b/.test(q)) return 'definition';
  return 'relationship';
}

const patterns = {
  number: /\b\d+(?:[.,]\d+)?(?:\s*%|\b)|\b(?:zero|one|two|three|four|five|six|seven|eight|nine|ten|hundred|thousand)\b/i,
  date: /\b(?:\d{4}[-/]\d{1,2}[-/]\d{1,2}|\d{4}|(?:January|February|March|April|May|June|July|August|September|October|November|December)\s+\d{1,2})\b/i,
  name: /\b[A-Z][a-z]+(?:\s+[A-Z][a-z]+)*\b/,
  definition: /\b(is|are|means|defines|measures|refers to|consists of|uses|contains|describes)\b/i,
  relationship: /\b(is|are|uses|using|updates?|computes?|references?|supports?|combines?|depends?|because|can|helps?|divided|equal|relates?|prevents?|adds?|retains?|produces?|affect|calculates?|rather|than)\b/i,
};
const uncertain = /\b(?:unknown|unspecified|not (?:specified|provided|given|reported|available)|unclear|either|possibly|perhaps)\b/i;

function sentenceEvidence(question, passage) {
  const anchors = [...new Set(tokens(question))];
  const type = requestedType(question);
  const sentences = passage.split(/(?<=[.!?])\s+|\n+/).filter(Boolean);
  const items = sentences.map(sentence => {
    const words = new Set(tokens(sentence));
    const matched = anchors.filter(t => words.has(t));
    const lexical = matched.length >= Math.min(2, anchors.length) && anchors.length > 0;
    // Sentence-initial capitalization alone is weak evidence of a name.
    const typed = type === 'name'
      ? /\b(?:named|called|uses?|using|is|was|were|are)\s+[A-Z][a-z]+(?:\s+[A-Z][a-z]+)*/.test(sentence)
      : patterns[type].test(sentence);
    return { sentence, matched, lexical, typed, uncertain: uncertain.test(sentence) };
  });
  return { type, anchors, items };
}

export function checkEvidence(question, passages, approach) {
  if (!['baseline', 'lexical', 'type', 'combined'].includes(approach)) throw new Error('Unknown approach');
  if (!passages.length) return { accepted: false, reason: 'No retrieved passages', evidence: [] };
  if (approach === 'baseline') return { accepted: true, reason: 'Existing retrieval returned evidence', evidence: [] };
  const evidence = [];
  for (const [index, passage] of passages.entries()) {
    const { type, anchors, items } = sentenceEvidence(question, passage);
    for (const item of items) {
      const anchored = item.matched.length > 0;
      const passes = !item.uncertain && (
        approach === 'lexical' ? item.lexical && patterns.relationship.test(item.sentence)
          : approach === 'type' ? anchored && item.typed
          : item.lexical && item.typed
      );
      if (passes) evidence.push({ passage: index, type, sentence: item.sentence, matched: item.matched });
    }
  }
  // Conflicting numeric statements sharing the requested anchors are ambiguous.
  if (approach !== 'lexical' && evidence.length && evidence[0].type === 'number') {
    const numbers = evidence.map(e => [...e.sentence.matchAll(/\b\d+(?:[.,]\d+)?\b/g)].map(m => m[0]).join(',')).filter(Boolean);
    if (new Set(numbers).size > 1) return { accepted: false, reason: 'Conflicting numeric evidence', evidence };
  }
  return {
    accepted: evidence.length > 0,
    reason: evidence.length ? 'Found a matching evidence sentence' : 'No sentence met the evidence rule',
    evidence,
  };
}
