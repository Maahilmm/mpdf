// Fine calculator page: form, working, saved POs (synced), email text.
import { $, esc } from '../js/shared.js';
import { calc, email, findDuplicate, fmtDate, money, num, periodText, RATE } from './fines-core.js';
import { agrId, agrStatus, searchAgreements } from '../agreements/agreements-core.js';
import { fetchAgreements, periodLabel, statusChip } from '../agreements/agreements-client.js';

const API = '/fines/api/entries';
const store = {
  get(k, d) { try { const v = localStorage.getItem('fines.' + k); return v == null ? d : JSON.parse(v); } catch { return d; } },
  set(k, v) { try { localStorage.setItem('fines.' + k, JSON.stringify(v)); } catch { /* ignore */ } },
};

const state = {
  entries: store.get('entries', []),     // last known list (works offline)
  pending: store.get('pending', []),     // changes not yet on the server
  selected: new Set(store.get('selected', [])),
  editId: null,
  sync: 'syncing',
  query: '',
};

const F = {
  vendor: $('#fn-vendor'), po: $('#fn-po'), agr: $('#fn-agr'), mailed: $('#fn-mailed'), received: $('#fn-received'),
  periodN: $('#fn-period'), periodUnit: $('#fn-unit'), total: $('#fn-total'), currency: $('#fn-cur'),
};

const cur = (e, v) => `${e.currency || 'MVR'} ${money(v)}`;
const days = (n) => `${+(+n).toFixed(2)} ${+n === 1 ? 'day' : 'days'}`;
const saveLocal = () => { store.set('entries', state.entries); store.set('pending', state.pending); store.set('selected', [...state.selected]); };

/* ---------------- Form ---------------- */

function formEntry() {
  return {
    id: state.editId || undefined,
    vendor: F.vendor.value.trim(), po: F.po.value.trim(), agr: F.agr.value.trim(),
    mailed: F.mailed.value, received: F.received.value,
    periodN: num(F.periodN.value), periodUnit: F.periodUnit.value,
    total: num(F.total.value), currency: F.currency.value,
  };
}

function fillForm(e) {
  F.vendor.value = e?.vendor || ''; F.po.value = e?.po || ''; F.agr.value = e?.agr || '';
  F.mailed.value = e?.mailed || ''; F.received.value = e?.received || '';
  F.periodN.value = e?.periodN ?? ''; F.periodUnit.value = e?.periodUnit || store.get('unit', 'days');
  F.total.value = e?.total != null ? money(e.total) : ''; F.currency.value = e?.currency || store.get('currency', 'MVR');
}

function working(e, r) {
  if (!r.ok) {
    if (r.problem) return `<p class="fn-warn">${esc(r.problem)}</p>`;
    return `<p class="hint">Fill in the ${r.errors.join(', ')} to see the fine.</p>`;
  }
  const row = (k, v) => `<div class="fn-row"><span>${k}</span><span>${v}</span></div>`;
  let h = row('Days taken', `${fmtDate(e.mailed)} → ${fmtDate(e.received)} = <b>${days(r.taken)}</b>`);
  h += row('Delivery period', `${periodText(e.periodN, e.periodUnit)}${e.periodUnit === 'days' ? '' : ` = ${days(r.period)}`}`);
  if (!(r.late > 0)) return h + `<div class="fn-result ok">Delivered within the delivery period: no fine.</div>`;
  h += row('Days late', `${days(r.taken)} − ${days(r.period)} = <b>${days(r.late)}</b>`);
  h += `<div class="fn-result${r.capped ? ' capped' : ''}">`;
  h += `<div class="fn-calc${r.capped ? ' before' : ''}">${+r.late.toFixed(2)} × ${RATE} × ${money(r.total)} = <b>${cur(e, r.rawRounded)}</b></div>`;
  if (r.capped) h += `<div class="fn-adj">Adjusted to 15%</div><div class="fn-calc">15% × ${money(r.total)} = <b>${cur(e, r.fine)}</b></div>`;
  return h + '</div>';
}

function renderForm() {
  const e = formEntry();
  const r = calc(e);
  $('#fn-work').innerHTML = working(e, r);
  const dup = e.po && e.agr && e.mailed && e.received ? findDuplicate(e, state.entries) : null;
  $('#fn-dup').innerHTML = dup
    ? `<div class="fn-dup" role="status"><strong>Already saved.</strong> PO ${esc(dup.po)} · ${esc(dup.agr)} · mailed ${fmtDate(dup.mailed)} · received ${fmtDate(dup.received)}${dup.created ? ` (saved ${fmtDate(new Date(dup.created).toISOString().slice(0, 10))})` : ''}. <button type="button" class="ghost" data-open="${esc(dup.id)}">Open it</button></div>`
    : '';
  const missing = !e.po || !e.agr || !r.ok;
  $('#fn-save').disabled = missing;
  $('#fn-save').textContent = state.editId ? 'Save changes' : dup ? 'Save anyway' : 'Save';
  $('#fn-clear').textContent = state.editId ? 'Cancel' : 'Clear';
  $('#fn-formtitle').textContent = state.editId ? `Editing PO ${e.po || ''}` : 'Delivery details';
  $('#fn-save').title = missing ? 'Fill in the PO number, AGR number, dates, delivery period and invoice total' : '';
}

function save() {
  const e = formEntry();
  if (!e.po || !e.agr || !calc(e).ok) return;
  const now = Date.now();
  const old = state.entries.find((x) => x.id === state.editId);
  const entry = { ...e, id: state.editId || crypto.randomUUID(), created: old?.created || now, updated: now };
  state.entries = [entry, ...state.entries.filter((x) => x.id !== entry.id)];
  state.pending = [...state.pending.filter((p) => p.id !== entry.id), { type: 'put', id: entry.id, entry }];
  if (!state.editId) state.selected.add(entry.id);           // new POs go straight into the email
  store.set('unit', entry.periodUnit); store.set('currency', entry.currency);
  state.editId = null;
  saveLocal(); fillForm(null); renderAll(); sync();
  F.po.focus();
}

function edit(id) {
  const e = state.entries.find((x) => x.id === id); if (!e) return;
  state.editId = id; fillForm(e); renderForm();
  $('#fn-form').scrollIntoView({ behavior: 'smooth', block: 'center' });
}

function remove(id) {
  state.entries = state.entries.filter((x) => x.id !== id);
  state.pending = [...state.pending.filter((p) => p.id !== id), { type: 'del', id }];
  state.selected.delete(id);
  if (state.editId === id) { state.editId = null; fillForm(null); }
  saveLocal(); renderAll(); sync();
}

/* ---------------- Saved list ---------------- */

const SYNC_TEXT = {
  ok: ['ok', 'Synced'],
  syncing: ['', 'Syncing…'],
  down: ['warn', "Can't reach the server: saved on this device, will sync when it's back"],
  nodb: ['warn', 'Sync is not set up yet: saved on this device only'],
  locked: ['warn', 'Saved on this device only'],
};

function renderList() {
  const [cls, txt] = SYNC_TEXT[state.sync] || SYNC_TEXT.down;
  const waiting = state.pending.length && state.sync !== 'syncing' && state.sync !== 'ok' ? ` (${state.pending.length} waiting)` : '';
  $('#fn-sync').className = 'fn-sync ' + cls; $('#fn-sync').textContent = txt + waiting;
  $('#fn-unlock').hidden = state.sync !== 'locked';
  if (location.hash === '#wrong-password' && !$('#fn-unlock').hidden && !$('#fn-unlock .lock-err')) $('#fn-unlock').insertAdjacentHTML('afterbegin', '<strong class="lock-err">Wrong password.</strong>');

  const vendors = [...new Set(state.entries.map((e) => e.vendor).filter(Boolean))];
  $('#fn-vendors').innerHTML = vendors.map((v) => `<option value="${esc(v)}">`).join('');

  const q = state.query.trim().toLowerCase();
  const list = state.entries.filter((e) => !q || [e.po, e.agr, e.vendor].some((s) => (s || '').toLowerCase().includes(q)));
  $('#fn-count').textContent = state.entries.length ? `${list.length} of ${state.entries.length}` : '';
  if (!state.entries.length) { $('#fn-list').innerHTML = '<p class="hint">Nothing saved yet. Saved POs appear here and on your other devices.</p>'; return; }
  if (!list.length) { $('#fn-list').innerHTML = '<p class="hint">No saved PO matches that search.</p>'; return; }
  $('#fn-list').innerHTML = `<div class="table-wrap"><table class="results fn-table"><thead><tr><th title="Put in the email">Email</th><th>PO · AGR</th><th>Vendor</th><th>Mailed</th><th>Received</th><th>Period</th><th>Late</th><th class="fn-num">Fine</th><th></th></tr></thead><tbody>` +
    list.map((e) => {
      const r = calc(e);
      const fine = !r.ok ? '—' : r.late > 0 ? `${cur(e, r.fine)}${r.capped ? ' <span class="ic-tag">15%</span>' : ''}` : 'No fine';
      return `<tr class="${state.selected.has(e.id) ? 'sel' : ''}"><td><input type="checkbox" data-pick="${esc(e.id)}" ${state.selected.has(e.id) ? 'checked' : ''} aria-label="Put PO ${esc(e.po)} in the email"></td>` +
        `<td><b>${esc(e.po)}</b><br><span class="hint">${esc(e.agr)}</span></td><td>${esc(e.vendor)}</td><td>${fmtDate(e.mailed)}</td><td>${fmtDate(e.received)}</td>` +
        `<td>${periodText(e.periodN, e.periodUnit)}</td><td>${r.ok ? days(r.late) : '—'}</td><td class="fn-num">${fine}</td>` +
        `<td class="fn-acts"><button type="button" class="ghost" data-edit="${esc(e.id)}">Edit</button><button type="button" class="ghost danger" data-del="${esc(e.id)}">Delete</button></td></tr>`;
    }).join('') + '</tbody></table></div>';
}

/* ---------------- Email ---------------- */

function picked() { return state.entries.filter((e) => state.selected.has(e.id)).sort((a, b) => (a.created || 0) - (b.created || 0)); }   // in the order they were added

function renderEmail() {
  const list = picked();
  if (!list.length) { $('#fn-email').innerHTML = '<p class="hint">Tick POs in the list above to put them in the email. Newly saved POs are ticked for you.</p>'; return; }
  const m = email(list);
  let h = '';
  if (m.vendors.length > 1) h += `<p class="fn-warn">These POs are from different vendors (${m.vendors.map(esc).join(', ')}). Usually each vendor gets its own email.</p>`;
  if (!m.vendors.length) h += '<p class="fn-warn">No vendor entered for these POs. Edit them to add the vendor.</p>';
  h += `<div class="fn-subj"><span class="hint">Subject</span><strong id="fn-subject">${esc(m.subject)}</strong><button type="button" class="ghost" id="fn-copy-subj">Copy subject</button></div>`;
  h += `<div class="fn-mail" id="fn-mail">${m.html}</div>`;
  h += `<div class="ic-actions"><button type="button" class="primary" id="fn-copy">Copy email</button><button type="button" class="ghost" id="fn-unpick">Clear ticks</button><span class="hint">Pastes into Outlook with the bold parts.</span></div>`;
  $('#fn-email').innerHTML = h;
}

async function copyRich(html, text, btn) {
  try {
    await navigator.clipboard.write([new ClipboardItem({ 'text/html': new Blob([html], { type: 'text/html' }), 'text/plain': new Blob([text], { type: 'text/plain' }) })]);
  } catch {
    const sel = getSelection(); const range = document.createRange();
    range.selectNodeContents($('#fn-mail')); sel.removeAllRanges(); sel.addRange(range);
    document.execCommand('copy'); sel.removeAllRanges();
  }
  flash(btn);
}
async function copyText(text, btn) {
  try { await navigator.clipboard.writeText(text); } catch { /* ignore */ }
  flash(btn);
}
function flash(btn) { const t = btn.textContent; btn.textContent = 'Copied'; setTimeout(() => (btn.textContent = t), 1400); }

/* ---------------- Sync ---------------- */

async function api(method, body, query = '') {
  let r;
  try {
    r = await fetch(API + query, { method, credentials: 'same-origin', headers: body ? { 'Content-Type': 'application/json' } : {}, body: body ? JSON.stringify(body) : undefined });
  } catch { throw new Error('down'); }
  if (r.status === 401) throw new Error('locked');
  if (r.status === 503) { const j = await r.json().catch(() => ({})); throw new Error(j.error === 'no-db' ? 'nodb' : 'down'); }
  if (!r.ok) throw new Error('down');
  return r.json();
}

let syncing = false, again = false;
async function sync() {
  if (syncing) { again = true; return; }
  syncing = true; state.sync = 'syncing'; renderList();
  try {
    while (state.pending.length) {
      const op = state.pending[0];
      if (op.type === 'put') await api('PUT', { entry: op.entry });
      else await api('DELETE', null, '?id=' + encodeURIComponent(op.id));
      state.pending.shift(); saveLocal();
    }
    const { entries } = await api('GET');
    state.entries = entries;
    for (const id of [...state.selected]) if (!entries.some((e) => e.id === id)) state.selected.delete(id);
    state.sync = 'ok';
  } catch (err) {
    state.sync = SYNC_TEXT[err.message] ? err.message : 'down';
  }
  saveLocal(); syncing = false; renderAll();
  if (again) { again = false; sync(); }
}

/* ---------------- AGR dropdown (agreements, or AGRs used before) ---------------- */

const agr = { list: [], hits: [], at: -1 };
const dd = $('#fn-agr-dd');

function agrSource() {
  if (agr.list.length) return agr.list;
  // Not unlocked or no agreements imported yet: offer the AGR numbers used in saved POs.
  const seen = new Map();
  for (const e of state.entries) if (e.agr && !seen.has(agrId(e.agr))) seen.set(agrId(e.agr), { number: e.agr, vendor: e.vendor, period: e.periodN ? { n: e.periodN, unit: e.periodUnit } : null, saved: true });
  return [...seen.values()];
}

function showDD() {
  agr.hits = searchAgreements(agrSource(), F.agr.value, 8);
  agr.at = agr.hits.length ? 0 : -1;
  if (!agr.hits.length) { hideDD(); return; }
  dd.innerHTML = agr.hits.map((a, i) => `<div class="fn-ddi${i === agr.at ? ' on' : ''}" role="option" data-i="${i}"><strong>${esc(a.number)}</strong><span>${esc(a.vendor || '')}</span><span class="hint">${a.period ? esc(periodLabel(a.period)) : ''}</span>${a.saved ? '' : statusChip(a.end)}</div>`).join('');
  dd.hidden = false; F.agr.setAttribute('aria-expanded', 'true');
}
function hideDD() { dd.hidden = true; F.agr.setAttribute('aria-expanded', 'false'); }
function moveDD(d) {
  if (dd.hidden) return showDD();
  agr.at = (agr.at + d + agr.hits.length) % agr.hits.length;
  [...dd.children].forEach((el, i) => el.classList.toggle('on', i === agr.at));
  dd.children[agr.at]?.scrollIntoView({ block: 'nearest' });
}

function pickAgr(a) {
  F.agr.value = a.number;
  if (a.vendor && !F.vendor.value.trim()) F.vendor.value = a.vendor;
  if (a.period?.n && a.period?.unit) { F.periodN.value = a.period.n; F.periodUnit.value = a.period.unit; }
  hideDD(); renderForm(); agrHint();
}

function agrHint() {
  const a = agr.list.find((x) => agrId(x.number) === agrId(F.agr.value));
  const el = $('#fn-agr-hint');
  if (!a) { el.innerHTML = ''; return; }
  const st = agrStatus(a.end);
  el.innerHTML = `${a.vendor ? esc(a.vendor) + ' · ' : ''}delivery ${esc(periodLabel(a.period))}${a.end ? ` · ends ${fmtDate(a.end)}` : ''} ${st ? statusChip(a.end) : ''} · <a href="/agreements/#${encodeURIComponent(a.number)}">details</a>`;
}

F.agr.addEventListener('focus', showDD);
F.agr.addEventListener('input', () => { showDD(); agrHint(); });
F.agr.addEventListener('blur', () => setTimeout(hideDD, 150));
F.agr.addEventListener('keydown', (e) => {
  if (e.key === 'ArrowDown') { e.preventDefault(); moveDD(1); }
  else if (e.key === 'ArrowUp') { e.preventDefault(); moveDD(-1); }
  else if (e.key === 'Enter' && !dd.hidden && agr.hits[agr.at]) { e.preventDefault(); e.stopPropagation(); pickAgr(agr.hits[agr.at]); }
  else if (e.key === 'Escape') hideDD();
});
dd.addEventListener('mousedown', (e) => { const el = e.target.closest('[data-i]'); if (el) { e.preventDefault(); pickAgr(agr.hits[+el.dataset.i]); } });

async function loadAgreements() {
  const r = await fetchAgreements();
  agr.list = r.list;
  const want = new URLSearchParams(location.search).get('agr');            // from "Use in Fine calculator"
  if (want) {
    const a = agr.list.find((x) => agrId(x.number) === agrId(want)) || { number: want };
    if (!F.agr.value) pickAgr(a);
    history.replaceState(null, '', location.pathname + location.hash);
  }
  agrHint();
}

/* ---------------- Wiring ---------------- */

function renderAll() { renderForm(); renderList(); renderEmail(); }

Object.values(F).forEach((el) => el.addEventListener('input', renderForm));
F.total.addEventListener('blur', () => { const v = num(F.total.value); if (v != null) F.total.value = money(v); });
$('#fn-form').addEventListener('submit', (ev) => { ev.preventDefault(); save(); });
$('#fn-form').addEventListener('keydown', (ev) => { if (ev.key === 'Enter' && ev.target.tagName === 'INPUT' && !$('#fn-save').disabled) { ev.preventDefault(); save(); } });
$('#fn-save').addEventListener('click', save);
$('#fn-clear').addEventListener('click', () => { state.editId = null; fillForm(null); renderForm(); });
$('#fn-search').addEventListener('input', (ev) => { state.query = ev.target.value; renderList(); });

document.addEventListener('click', (ev) => {
  const t = ev.target.closest('button, input[type=checkbox]'); if (!t) return;
  if (t.dataset.open) edit(t.dataset.open);
  else if (t.dataset.edit) edit(t.dataset.edit);
  else if (t.dataset.del) {
    if (t.dataset.armed) { remove(t.dataset.del); return; }
    t.dataset.armed = '1'; t.textContent = 'Sure?';
    setTimeout(() => { if (t.isConnected) { delete t.dataset.armed; t.textContent = 'Delete'; } }, 3000);
  } else if (t.dataset.pick) {
    t.checked ? state.selected.add(t.dataset.pick) : state.selected.delete(t.dataset.pick);
    saveLocal(); renderList(); renderEmail();
  } else if (t.id === 'fn-copy') { const m = email(picked()); copyRich(m.html, m.text, t); }
  else if (t.id === 'fn-copy-subj') copyText(email(picked()).subject, t);
  else if (t.id === 'fn-unpick') { state.selected.clear(); saveLocal(); renderList(); renderEmail(); }
});

// Pick up changes made on other devices when coming back to the page.
document.addEventListener('visibilitychange', () => { if (!document.hidden) { sync(); if (!agr.list.length) loadAgreements(); } });
window.addEventListener('online', sync);

fillForm(null);
renderAll();
sync();
loadAgreements();
