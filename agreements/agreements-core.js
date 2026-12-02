// Agreements: pure helpers (no DOM), shared by the Agreements page and the
// Fine calculator, importable in Node for tests.
//
// An agreement record:
// { number: 'AGR-PR/2026/066', vendor, title, type: 'rate' | 'other',
//   start, end (YYYY-MM-DD), period: { n, unit: 'hrs'|'days'|'weeks'|'months', text },
//   rates: [{ item, code, unit, rate, currency, note }], file, pages: { number, end, period, rates },
//   flags: ['…things to check…'], notes }

/** Stable id from an agreement number: upper case, no spaces. */
export const agrId = (number) => String(number ?? '').toUpperCase().replace(/\s+/g, '');

/** Year and sequence number at the end of an agreement number: 'AGR-PR/2026/066' → { year: 2026, seq: 66 }. */
export function agrParts(number) {
  const m = String(number ?? '').match(/(\d{4})\s*\/\s*0*(\d+)\s*$/);
  return m ? { year: +m[1], seq: +m[2] } : null;
}

const fold = (s) => String(s ?? '').toLowerCase().replace(/\s+/g, ' ').trim();

/**
 * Search agreements. "2026/66" matches AGR-PR/2026/066 (and nothing else with
 * those numbers in it); anything else matches the number, vendor or title.
 * Returns the matches, best first.
 */
export function searchAgreements(list, query, limit = 50) {
  const q = fold(query);
  if (!q) return list.slice(0, limit);
  const qp = q.match(/^(?:[a-z-]*\/)?(\d{4})\s*\/\s*0*(\d+)$/);
  const scored = [];
  for (const a of list) {
    let s = 0;
    const p = agrParts(a.number);
    if (qp && p && p.year === +qp[1] && p.seq === +qp[2]) s = 100;
    else if (qp && p && p.year === +qp[1] && String(p.seq).startsWith(qp[2])) s = 60;
    else if (fold(a.number).includes(q)) s = 50;
    else if (fold(a.vendor).includes(q)) s = 30;
    else if (fold(a.title).includes(q)) s = 20;
    else if (/^\d+$/.test(q) && p && String(p.seq) === q.replace(/^0+/, '')) s = 40;   // just "66"
    if (s) scored.push([s, a]);
  }
  scored.sort((x, y) => y[0] - x[0] || (agrParts(y[1].number)?.year ?? 0) - (agrParts(x[1].number)?.year ?? 0));
  return scored.slice(0, limit).map((x) => x[1]);
}

/** Read a delivery period out of text: "within 12 weeks", "24 hours", "30 (thirty) days". */
export function parsePeriod(text) {
  const t = String(text ?? '').toLowerCase();
  const m = t.match(/(\d+(?:\.\d+)?)\s*(?:\([a-z\s-]+\)\s*)?(hours?|hrs?|days?|weeks?|months?)\b/);
  if (!m) return null;
  const u = m[2];
  const unit = /^h/.test(u) ? 'hrs' : /^w/.test(u) ? 'weeks' : /^m/.test(u) ? 'months' : 'days';
  return { n: +m[1], unit };
}

const DAY = 864e5;
const utc = (iso) => { const [y, m, d] = iso.split('-').map(Number); return Date.UTC(y, m - 1, d); };

/** 'active' | 'ending' (within 60 days) | 'ended' | null, with days left/ago. */
export function agrStatus(end, todayIso = new Date().toISOString().slice(0, 10)) {
  if (!/^\d{4}-\d{2}-\d{2}$/.test(end || '')) return null;
  const days = Math.round((utc(end) - utc(todayIso)) / DAY);
  return { state: days < 0 ? 'ended' : days <= 60 ? 'ending' : 'active', days };
}

/** Summary sent to the Fine calculator dropdown and the search list (no rates). */
export const summary = (a) => ({
  number: a.number, vendor: a.vendor || '', title: a.title || '', type: a.type || 'other',
  start: a.start || '', end: a.end || '', period: a.period || null, rateCount: (a.rates || []).length,
  flagCount: (a.flags || []).length,
});

/** Validate/clean records from an import file. Returns { ok: [...], bad: [{ index, why }] }. */
export function cleanImport(data) {
  const arr = Array.isArray(data) ? data : Array.isArray(data?.agreements) ? data.agreements : null;
  if (!arr) return { ok: [], bad: [{ index: -1, why: 'The file has no list of agreements.' }] };
  const ok = [], bad = [];
  const iso = (s) => (/^\d{4}-\d{2}-\d{2}$/.test(s || '') ? s : '');
  arr.forEach((a, i) => {
    if (!a || !String(a.number || '').trim()) { bad.push({ index: i, why: 'no agreement number' }); return; }
    const period = a.period && typeof a.period === 'object'
      ? { n: +a.period.n || null, unit: ['hrs', 'days', 'weeks', 'months'].includes(a.period.unit) ? a.period.unit : null, text: String(a.period.text || '') }
      : (() => { const p = parsePeriod(a.period); return p ? { ...p, text: String(a.period) } : a.period ? { n: null, unit: null, text: String(a.period) } : null; })();
    ok.push({
      number: String(a.number).trim(), vendor: String(a.vendor || '').trim(), title: String(a.title || '').trim(),
      type: a.type === 'rate' ? 'rate' : 'other', start: iso(a.start), end: iso(a.end), period,
      rates: (Array.isArray(a.rates) ? a.rates : []).map((r) => ({
        item: String(r.item || '').trim(), code: String(r.code || '').trim(), unit: String(r.unit || '').trim(),
        rate: r.rate === '' || r.rate == null ? null : +String(r.rate).replace(/[^\d.\-]/g, ''), currency: String(r.currency || '').trim(), note: String(r.note || '').trim(),
        check: !!r.check,
      })).filter((r) => r.item || r.code),
      file: String(a.file || ''), pages: a.pages && typeof a.pages === 'object' ? a.pages : {},
      flags: (Array.isArray(a.flags) ? a.flags : []).map(String), notes: String(a.notes || ''),
    });
  });
  return { ok, bad };
}
