// Matching invoice lines to an agreement's Annex rates (pure, no DOM).
// Used by Invoice check to flag invoice prices above the agreed rate.

const norm = (s) => String(s ?? '').toUpperCase().replace(/[^A-Z0-9]/g, '');
const STOP = new Set(['THE', 'AND', 'FOR', 'WITH', 'PCS', 'BOX', 'PACK', 'EACH', 'SIZE', 'NOS', 'UNIT', 'SET', 'PER']);
// words and sizes: "2.50 x 15" → 2.50, X15 (kept as "2.50X15"), "6F", "SUTURE"
function tokens(s) {
  const t = String(s ?? '').toUpperCase().replace(/(\d)\s*[X×]\s*(\d)/g, '$1X$2').replace(/[^A-Z0-9.]+/g, ' ');
  return new Set(t.split(/\s+/).map((w) => w.replace(/^\.+|\.+$/g, '')).map((w) => (/^[A-Z]{4,}S$/.test(w) ? w.slice(0, -1) : w))
    .filter((w) => (w.length >= 2 || /^\d$/.test(w)) && !STOP.has(w) && !/^0+$/.test(w)));
}
function overlap(a, b) {
  const A = tokens(a), B = tokens(b);
  if (!A.size || !B.size) return 0;
  let k = 0, w = 0;
  for (const x of A) if (B.has(x)) { k++; if (/\d/.test(x)) w++; }
  // share of the shorter description that matches, with sizes/numbers counted a little extra
  return Math.min(1, (k + 0.5 * w) / Math.min(A.size, B.size));
}

/**
 * Find the Annex line for each invoice line.
 * lines: [{ key, itemNo, desc, poDesc, poCode, qty, price }]
 * rates: [{ code, item, unit, rate, currency }]
 * → [{ line, rate|null, how: 'code'|'name'|null, score }]
 */
export function matchRates(lines, rates) {
  const byCode = new Map();
  rates.forEach((r) => { const k = norm(r.code); if (k.length >= 4) byCode.set(k, [...(byCode.get(k) || []), r]); });
  return lines.map((line) => {
    const keys = [line.key, line.itemNo, line.poCode].map(norm).filter((k) => k.length >= 4);
    for (const k of keys) {
      const hit = byCode.get(k) || [...byCode.entries()].find(([c]) => c.length >= 6 && (k.includes(c) || c.includes(k)))?.[1];
      if (hit) return { line, rate: hit.length === 1 ? hit[0] : best(line, hit).rate, how: 'code', score: 1 };
    }
    const b = best(line, rates);
    return b.score >= 0.6 && b.margin >= 0.1 ? { line, rate: b.rate, how: 'name', score: b.score } : { line, rate: null, how: null, score: b.score };
  });
}
function best(line, rates) {
  const text = `${line.desc || ''} ${line.poDesc || ''}`;
  let top = { rate: null, score: 0 }, second = 0;
  for (const r of rates) {
    const s = overlap(text, r.item);
    if (s > top.score) { second = top.score; top = { rate: r, score: s }; } else if (s > second) second = s;
  }
  return { ...top, margin: top.score - second };
}

/** Agreement numbers written in text: "AGR-PR/2025/51", "AGR PR 2025-051" → ['AGR-PR/2025/51']. */
export function findAgrNumbers(text) {
  const out = new Set();
  for (const m of String(text ?? '').matchAll(/AGR\s*[-/ ]?\s*PR\s*[-/ ]\s*(20\d\d)\s*[-/ ]\s*0*(\d{1,4})\b/gi)) out.add(`AGR-PR/${m[1]}/${+m[2]}`);
  return [...out];
}
