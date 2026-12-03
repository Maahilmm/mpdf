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

/** Agreement number without an amendment suffix: 'AGR-PR/2025/1 - AMD/01' → 'AGR-PR/2025/1'. */
export const baseNumber = (number) => String(number ?? '').replace(/\s*-\s*AMD\b.*$/i, '').trim();

/** Amendment number at the end, or 0: 'AGR-PR/2025/1 - AMD/01' → 1. */
export const amdNumber = (number) => { const m = String(number ?? '').match(/-\s*AMD\s*\/?\s*0*(\d+)\s*$/i); return m ? +m[1] : 0; };

/** Year, sequence and amendment number: 'AGR-PR/2026/066' → { year: 2026, seq: 66, amd: 0 }. */
export function agrParts(number) {
  const m = baseNumber(number).match(/(\d{4})\s*\/\s*0*(\d+)\s*$/);
  return m ? { year: +m[1], seq: +m[2], amd: amdNumber(number) } : null;
}

const fold = (s) => String(s ?? '').toLowerCase().normalize('NFKD').replace(/[̀-ͯ]/g, '').replace(/[^a-z0-9/.&\s-]+/g, ' ').replace(/\s+/g, ' ').trim();

/** Read a number search: "2026/66", "26/66", "2026-66", "AGR-PR/2026/066", "2025/1 amd 2", "AMD 2". */
export function parseNumberQuery(query) {
  const q = String(query ?? '').toLowerCase().trim();
  let m = q.match(/^(?:agr\s*-?\s*pr\s*\/?\s*)?(\d{2}|\d{4})\s*[/\-]\s*0*(\d{1,4})(?:\s*-?\s*(?:amd|amendment)\s*[/\-]?\s*0*(\d*))?$/);
  if (m) return { year: m[1].length === 2 ? 2000 + +m[1] : +m[1], seq: +m[2], amd: m[3] === undefined ? null : m[3] === '' ? -1 : +m[3] };
  m = q.match(/^(?:amd|amendment)\s*[/\-]?\s*0*(\d+)$/);
  if (m) return { amdOnly: +m[1] };
  m = q.match(/^0*(\d{1,3})$/);
  if (m) return { seqOnly: +m[1] };
  return null;
}

/**
 * Search agreements. "2026/66" finds AGR-PR/2026/066 and its amendments first,
 * then 2026/660-669; "66" finds number 66 in every year; words search the
 * number, vendor and title (every word has to match). Returns the matches, best first.
 */
export function searchAgreements(list, query, limit = 50) {
  const raw = String(query ?? '').trim();
  if (!raw) return list.slice(0, limit);
  const nq = parseNumberQuery(raw);
  const words = fold(raw).split(' ').filter(Boolean);
  const scored = [];
  for (const a of list) {
    const p = agrParts(a.number);
    let s = 0;
    if (nq && p) {
      if (nq.year != null) {
        if (p.year === nq.year && p.seq === nq.seq) {
          if (nq.amd == null || nq.amd === -1) s = p.amd ? (nq.amd === -1 ? 100 : 95) : (nq.amd === -1 ? 0 : 100);
          else s = p.amd === nq.amd ? 100 : 0;
        } else if (nq.amd == null && p.year === nq.year && String(p.seq).startsWith(String(nq.seq))) s = 60;
      } else if (nq.seqOnly != null && p.seq === nq.seqOnly) s = p.amd ? 85 : 90;
      else if (nq.amdOnly != null && p.amd === nq.amdOnly) s = 80;
    }
    if (!s && !(nq && (nq.year != null || nq.amdOnly != null))) {
      const num = fold(a.number), ven = fold(a.vendor), tit = fold(a.title);
      let t = 0;
      for (const w of words) {
        const wp = new RegExp('(^|[\\s/(-])' + w.replace(/[.*+?^${}()|[\]\\]/g, '\\$&'));
        if (num.includes(w)) t += 12;
        else if (wp.test(ven)) t += 10;
        else if (ven.includes(w)) t += 6;
        else if (wp.test(tit)) t += 8;
        else if (tit.includes(w)) t += 4;
        else { t = 0; break; }
      }
      s = t ? Math.min(55, t) : 0;
    }
    if (s) scored.push([s, a, p]);
  }
  scored.sort((x, y) => y[0] - x[0]
    || (y[2]?.year ?? 0) - (x[2]?.year ?? 0)
    || (x[2]?.seq ?? 0) - (y[2]?.seq ?? 0)
    || (x[2]?.amd ?? 0) - (y[2]?.amd ?? 0));
  return scored.slice(0, limit).map((x) => x[1]);
}

/** Amendments of an agreement, in order. */
export const amendmentsOf = (list, number) => {
  const b = agrId(baseNumber(number));
  return list.filter((a) => amdNumber(a.number) && agrId(baseNumber(a.number)) === b).sort((x, y) => amdNumber(x.number) - amdNumber(y.number));
};

/** Sort for browsing: newest year first, then number, base before its amendments. */
export function browseSort(list) {
  return [...list].sort((x, y) => {
    const a = agrParts(x.number), b = agrParts(y.number);
    if (!a || !b) return (a ? -1 : 0) - (b ? -1 : 0) || String(x.number).localeCompare(String(y.number));
    return b.year - a.year || b.seq - a.seq || a.amd - b.amd;
  });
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
  flagCount: (a.flags || []).length, amends: a.amends || '',
});

/** Validate/clean records from an import file. Returns { ok: [...], bad: [{ index, why }] }. */
const RESTOCK = /re-?\s*stock|later|replenish|subsequent|other orders|thereafter/i;

export function cleanImport(data) {
  const arr = Array.isArray(data) ? data : Array.isArray(data?.agreements) ? data.agreements : null;
  if (!arr) return { ok: [], bad: [{ index: -1, why: 'The file has no list of agreements.' }] };
  const ok = [], bad = [];
  const iso = (s) => (/^\d{4}-\d{2}-\d{2}$/.test(s || '') ? s : '');
  arr.forEach((a, i) => {
    if (!a || !String(a.number || '').trim()) { bad.push({ index: i, why: 'no agreement number' }); return; }
    const cleanP = (x) => (x && typeof x === 'object'
      ? { n: +x.n || null, unit: ['hrs', 'days', 'working days', 'weeks', 'months'].includes(x.unit) ? x.unit : null, text: String(x.text || '') }
      : (() => { const p = parsePeriod(x); return p ? { ...p, text: String(x) } : x ? { n: null, unit: null, text: String(x) } : null; })());
    const periods = (Array.isArray(a.periods) ? a.periods : []).map(cleanP).filter((p) => p && (p.n || p.text));
    // Several periods: the restock / later-orders one is the one fines are worked out on.
    const restock = periods.find((p) => p.n && RESTOCK.test(p.text));
    const period = restock || cleanP(a.period) || periods.find((p) => p.n) || periods[0] || null;
    ok.push({
      number: String(a.number).trim(), vendor: String(a.vendor || '').trim(), title: String(a.title || '').trim(),
      type: a.type === 'rate' ? 'rate' : 'other', start: iso(a.start), end: iso(a.end), period, periods,
      rates: (Array.isArray(a.rates) ? a.rates : []).map((r) => ({
        item: String(r.item || '').trim(), code: String(r.code || '').trim(), unit: String(r.unit || '').trim(),
        rate: r.rate === '' || r.rate == null ? null : +String(r.rate).replace(/[^\d.\-]/g, ''), currency: String(r.currency || '').trim(), note: String(r.note || '').trim(),
        check: !!r.check,
      })).filter((r) => r.item || r.code),
      file: String(a.file || ''), pages: a.pages && typeof a.pages === 'object' ? a.pages : {},
      flags: (Array.isArray(a.flags) ? a.flags : []).map(String), notes: String(a.notes || ''),
      amends: amdNumber(a.number) ? baseNumber(a.number) : '', changes: String(a.changes || ''),
    });
  });
  return { ok, bad };
}

/**
 * Agreements ending within `days` (amendment extensions counted), soonest first.
 * → [{ a, end, days, via }]  (via = the amendment number that set the later end, if any)
 */
export function expiring(list, days = 60, todayIso = new Date().toISOString().slice(0, 10)) {
  const latest = new Map();
  for (const x of list) {
    if (!amdNumber(x.number) || !/^\d{4}-\d{2}-\d{2}$/.test(x.end || '')) continue;
    const b = agrId(baseNumber(x.number)), cur = latest.get(b);
    if (!cur || x.end > cur.end) latest.set(b, x);
  }
  const out = [];
  for (const a of list) {
    if (amdNumber(a.number)) continue;
    let end = a.end, via = '';
    const ext = latest.get(agrId(a.number));
    if (ext && (!end || ext.end > end)) { end = ext.end; via = ext.number; }
    const st = agrStatus(end, todayIso);
    if (st && st.days >= 0 && st.days <= days) out.push({ a, end, days: st.days, via });
  }
  return out.sort((x, y) => x.days - y.days || String(x.a.number).localeCompare(String(y.a.number)));
}
