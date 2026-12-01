// Fine calculator: pure logic (no DOM), importable in Node for tests.

export const RATE = 0.005;      // per day late, as a fraction of the invoice total
export const CAP = 0.15;        // fines are adjusted to 15% of the invoice total…
export const CAP_DAYS = 31;     // …when delivery is this many days late or more

export const UNITS = { hrs: 'hrs', days: 'days', weeks: 'weeks', months: 'months' };

const DAY = 864e5;
const isoOk = (s) => /^\d{4}-\d{2}-\d{2}$/.test(s || '');
const utc = (iso) => { const [y, m, d] = iso.split('-').map(Number); return Date.UTC(y, m - 1, d); };

export const daysBetween = (a, b) => Math.round((utc(b) - utc(a)) / DAY);

export function addMonths(iso, n) {
  const [y, m, d] = iso.split('-').map(Number);
  const last = new Date(Date.UTC(y, m - 1 + n + 1, 0)).getUTCDate();          // clamp 31 Jan + 1 month → 28/29 Feb
  const t = new Date(Date.UTC(y, m - 1 + n, Math.min(d, last)));
  return t.toISOString().slice(0, 10);
}

/** Delivery period in days. Hours count as fractions of a day; months are calendar months from the mailing date. */
export function periodDays(n, unit, mailed) {
  n = +n;
  if (!(n > 0)) return null;
  if (unit === 'hrs') return n / 24;
  if (unit === 'weeks') return n * 7;
  if (unit === 'months') return isoOk(mailed) ? daysBetween(mailed, addMonths(mailed, n)) : null;
  return n;
}

export function periodText(n, unit) {
  const one = +n === 1;
  const word = unit === 'hrs' ? (one ? 'hr' : 'hrs') : unit === 'weeks' ? (one ? 'week' : 'weeks') : unit === 'months' ? (one ? 'month' : 'months') : (one ? 'day' : 'days');
  return `${trimNum(n)} ${word}`;
}

const trimNum = (n) => String(+(+n).toFixed(4));
export const money = (v) => (Math.round((+v + Number.EPSILON) * 100) / 100).toLocaleString('en-US', { minimumFractionDigits: 2, maximumFractionDigits: 2 });
export const num = (s) => { const v = parseFloat(String(s ?? '').replace(/[^\d.\-]/g, '')); return Number.isFinite(v) ? v : null; };
export const fmtDate = (iso) => (isoOk(iso) ? iso.split('-').reverse().join('.') : '');

/**
 * e: { mailed, received (YYYY-MM-DD), periodN, periodUnit, total }
 * Returns what's needed to show the working, or { errors } when something is missing.
 */
export function calc(e) {
  const errors = [];
  if (!isoOk(e.mailed)) errors.push('mailing date');
  if (!isoOk(e.received)) errors.push('received date');
  const total = num(e.total);
  if (total == null || total < 0) errors.push('invoice total');
  const period = periodDays(e.periodN, e.periodUnit, e.mailed);
  if (period == null) errors.push('delivery period');
  if (errors.length) return { ok: false, errors };

  const taken = daysBetween(e.mailed, e.received);
  if (taken < 0) return { ok: false, errors: [], problem: 'The received date is before the mailing date.' };
  const late = Math.max(0, +(taken - period).toFixed(4));
  const raw = late * RATE * total;
  const capped = late >= CAP_DAYS;
  const fine = capped ? CAP * total : raw;
  return { ok: true, taken, period, late, total, raw, capped, fine: Math.round(fine * 100) / 100, rawRounded: Math.round(raw * 100) / 100 };
}

const norm = (s) => String(s ?? '').trim().toUpperCase().replace(/\s+/g, '');
/** Two entries are the same when PO, AGR, mailing date and received date all match. */
export const dupKey = (e) => [norm(e.po), norm(e.agr), e.mailed || '', e.received || ''].join('|');

export function findDuplicate(e, entries) {
  const k = dupKey(e);
  return entries.find((x) => x.id !== e.id && dupKey(x) === k) || null;
}

const escHtml = (s) => String(s ?? '').replace(/[&<>"']/g, (c) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[c]));

/** Email subject + body (HTML with bold parts, and plain text) for one or more entries. */
export function email(entries) {
  const vendors = [...new Set(entries.map((e) => (e.vendor || '').trim()).filter(Boolean))];
  const vendor = vendors.join(' / ');
  const subject = `Confirmation of Delivery Extension - PO ${entries.map((e) => e.po.trim()).join(', ')}`;
  const line = (e, b) => `PO ${b(`${e.po.trim()} - ${e.agr.trim()}`)} - Delivery within ${periodText(e.periodN, e.periodUnit)} ( Mailed on: ${b(fmtDate(e.mailed))}, Received on: ${b(fmtDate(e.received))} )`;
  const intro = (b) => `Kindly confirm if any delivery extensions were given for the following PO of ${b(vendor)} , As per the agreement, delivery timelines have passed:`;

  const B = (s) => `<b>${escHtml(s)}</b>`;
  const font = 'font-family:Aptos,Calibri,Arial,sans-serif;font-size:11pt;';
  const html = `<div style="${font}"><p style="margin:0 0 12pt">Dear Team,</p>` +
    `<p style="margin:0 0 12pt">${intro(B)}</p>` +
    `<ul style="margin:0 0 12pt">${entries.map((e) => `<li>${line(e, B)}</li>`).join('')}</ul></div>`;
  const P = (s) => s;
  const text = `Dear Team,\n\n${intro(P)}\n\n${entries.map((e) => '• ' + line(e, P)).join('\n')}\n`;
  return { subject, html, text, vendors };
}
