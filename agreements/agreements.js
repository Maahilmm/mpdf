// Agreements page: search, details with rates, import.
import { $, esc, updateAgrBadge } from '../js/shared.js';
import { agrId, agrStatus, amdNumber, expiring, amendmentsOf, baseNumber, browseSort, cleanImport, parseNumberQuery, searchAgreements } from './agreements-core.js';
import { fetchAgreements, statusChip, periodLabel } from './agreements-client.js';

const API = '/agreements/api/agreements';
const state = { list: [], full: new Map(), sync: 'syncing', openId: null, rateQ: '', filter: 'all', active: 0, shown: 40 };

const fmtDate = (iso) => (/^\d{4}-\d{2}-\d{2}$/.test(iso || '') ? iso.split('-').reverse().join('.') : '—');
const money = (v) => (v == null || !Number.isFinite(+v) ? '—' : (+v).toLocaleString('en-US', { minimumFractionDigits: 2, maximumFractionDigits: 4 }));

const SYNC = {
  ok: ['ok', ''], syncing: ['', 'Loading…'], locked: ['warn', 'Locked'],
  nodb: ['warn', 'Storage is not set up'], down: ['warn', "Can't reach the server: showing the last copy on this device"],
};

function renderSync() {
  const [cls, txt] = SYNC[state.sync] || SYNC.down;
  $('#ag-sync').className = 'fn-sync ' + cls;
  $('#ag-sync').textContent = state.sync === 'ok' ? '' : txt; $('#ag-sync').hidden = state.sync === 'ok';
  $('#ag-unlock').hidden = state.sync !== 'locked';
  if (location.hash === '#wrong-password' && state.sync === 'locked' && !$('#ag-unlock .lock-err')) $('#ag-unlock').insertAdjacentHTML('afterbegin', '<strong class="lock-err">Wrong password.</strong>');
  $('#ag-import-sec').hidden = !(state.sync === 'ok');
  $('#ag-total').textContent = state.list.length ? `· ${state.list.length} here now` : '';
}

const FILTERS = [
  ['all', 'All'], ['active', 'Active'], ['ending', 'Ending soon'], ['ended', 'Ended'], ['rate', 'Rate contracts'], ['amd', 'Amendments'], ['check', 'Has things to check'],
];
const passes = (a, f) => {
  const st = agrStatus(a.end)?.state;
  return f === 'all' || (f === 'rate' ? a.type === 'rate' : f === 'amd' ? !!amdNumber(a.number) : f === 'check' ? a.flagCount > 0 : st === f);
};

// Highlight the words typed, inside already-escaped text.
function mark(text, q) {
  const t = esc(text || '');
  if (parseNumberQuery(q)) return t;
  const words = String(q || '').trim().split(/\s+/).filter((w) => w.length > 1).map((w) => esc(w).replace(/[.*+?^${}()|[\]\\]/g, '\\$&'));
  return words.length ? t.replace(new RegExp('(' + words.join('|') + ')', 'gi'), '<mark>$1</mark>') : t;
}

function itemHtml(a, q, i) {
  const amd = amdNumber(a.number);
  const st = agrStatus(a.end);
  const when = a.end ? `${st && st.days < 0 ? 'ended' : 'ends'} ${fmtDate(a.end)}` : '';
  const meta = [a.type === 'rate' ? `Rate contract${a.rateCount ? ` · ${a.rateCount} rates` : ''}` : amd ? 'Amendment' : '', when, a.period ? `delivery ${periodLabel(a.period)}` : ''].filter(Boolean).join(' · ');
  return `<button type="button" class="ag-item${amd ? ' amd' : ''}${agrId(a.number) === state.openId ? ' on' : ''}${i === state.active ? ' act' : ''}" data-open="${esc(a.number)}" data-i="${i}" role="option" aria-selected="${i === state.active}">
    <span class="ag-i1"><strong>${mark(a.number, q)}</strong>${statusChip(a.end)}${a.flagCount ? `<span class="ag-flagdot" title="${a.flagCount} thing(s) to check">${a.flagCount}</span>` : ''}</span>
    <span class="ag-i2">${mark(a.vendor, q)}${a.title ? ` — ${mark(a.title, q)}` : ''}</span>
    ${meta ? `<span class="ag-i3">${esc(meta)}</span>` : ''}</button>`;
}

const store = { get: (k, d) => { try { const v = localStorage.getItem('agr.' + k); return v == null ? d : JSON.parse(v); } catch { return d; } }, set: (k, v) => { try { localStorage.setItem('agr.' + k, JSON.stringify(v)); } catch { /* ignore */ } } };
function renderRenewals() {
  const box = $('#ag-renew'); if (!box) return;
  if (!state.list.length) { box.hidden = true; return; }
  const win = store.get('renewDays', 60);
  const rows = expiring(state.list, win);
  const soon = expiring(state.list, 30).length;
  const open = store.get('renewOpen', true);
  box.hidden = false;
  box.innerHTML = `<details class="ag-renew"${open ? ' open' : ''}><summary><span class="ag-renew-t">Renewals coming up</span>
      <span class="ag-renew-n${soon ? ' hot' : ''}">${rows.length ? `${rows.length} ending in ${win} days${soon ? ` · ${soon} within 30` : ''}` : `Nothing ends in the next ${win} days`}</span>
      <span class="ag-renew-win" role="group" aria-label="Window">${[30, 60, 90].map((d) => `<button type="button" class="ag-fchip${d === win ? ' on' : ''}" data-renew="${d}">${d} days</button>`).join('')}</span></summary>
    ${rows.length ? `<div class="ag-renew-list">${rows.slice(0, state.renewAll ? 999 : 6).map((x) => `<button type="button" class="ag-renew-row" data-open="${esc(x.a.number)}">
        <span class="ag-renew-d${x.days <= 14 ? ' hot' : x.days <= 30 ? ' warm' : ''}"><b>${x.days}</b>${x.days === 1 ? 'day' : 'days'}</span>
        <span class="ag-renew-m"><strong>${esc(x.a.number)}</strong> · ${esc(x.a.vendor)}<em>${esc(x.a.title || '')}</em></span>
        <span class="ag-renew-e">ends ${fmtDate(x.end)}${x.via ? `<em>extended by ${esc(x.via.replace(/^.*-\s*/, ''))}</em>` : ''}</span></button>`).join('')}</div>${rows.length > 6 ? `<button type="button" class="ghost ag-more ag-renew-all" data-renewall>${state.renewAll ? 'Show fewer' : `Show all ${rows.length}`}</button>` : ''}` : ''}</details>`;
}

function currentHits() {
  const q = $('#ag-q').value;
  const pool = state.list.filter((a) => passes(a, state.filter));
  return q.trim() ? searchAgreements(pool, q, 200) : browseSort(pool);
}

function renderResults() {
  renderRenewals();
  const q = $('#ag-q').value;
  const box = $('#ag-results');
  if (state.sync === 'locked' && !state.list.length) { box.innerHTML = ''; return; }
  if (!state.list.length) { box.innerHTML = state.sync === 'ok' ? '<p class="hint">No agreements yet. Import the agreements file below.</p>' : ''; return; }
  const counts = Object.fromEntries(FILTERS.map(([k]) => [k, state.list.filter((a) => passes(a, k)).length]));
  const chips = `<div class="ag-filters" role="group" aria-label="Filter">${FILTERS.filter(([k]) => k === 'all' || counts[k]).map(([k, l]) => `<button type="button" class="ag-fchip${state.filter === k ? ' on' : ''}" data-filter="${k}">${l} <span>${counts[k]}</span></button>`).join('')}</div>`;
  const hits = currentHits();
  if (state.active >= hits.length) state.active = Math.max(0, hits.length - 1);
  const shown = hits.slice(0, state.shown);
  const head = `<p class="hint ag-count">${q.trim() ? `${hits.length} match${hits.length === 1 ? '' : 'es'}` : `${hits.length} agreement${hits.length === 1 ? '' : 's'} · newest first`} </p>`;
  box.innerHTML = chips + (hits.length
    ? head + '<div class="ag-list" role="listbox" id="ag-listbox">' + shown.map((a, i) => itemHtml(a, q, i)).join('') + '</div>' +
      (hits.length > shown.length ? `<button type="button" class="ghost ag-more" id="ag-more">Show ${Math.min(40, hits.length - shown.length)} more</button>` : '')
    : `<p class="hint">No agreement matches${q.trim() ? ` “${esc(q)}”` : ''}${state.filter !== 'all' ? ' with this filter. <button type="button" class="linkish" data-filter="all">Show all</button>' : '.'}</p>`);
}

function moveActive(d) {
  const items = [...document.querySelectorAll('#ag-listbox .ag-item')];
  if (!items.length) return;
  state.active = Math.max(0, Math.min(items.length - 1, state.active + d));
  items.forEach((el, i) => { el.classList.toggle('act', i === state.active); el.setAttribute('aria-selected', i === state.active); });
  items[state.active].scrollIntoView({ block: 'nearest' });
}

async function open(number, push = true) {
  const id = agrId(number);
  state.openId = id; state.rateQ = ''; state.onlyCheck = false;
  if (push) history.replaceState(null, '', '#' + encodeURIComponent(number));
  renderResults();
  const sec = $('#ag-detail'); sec.hidden = false;
  let a = state.full.get(id);
  if (!a) {
    sec.innerHTML = '<p class="hint">Loading…</p>';
    try {
      const r = await fetch(API + '?id=' + encodeURIComponent(number), { credentials: 'same-origin' });
      if (!r.ok) throw new Error(r.status);
      a = (await r.json()).agreement; state.full.set(id, a);
    } catch { sec.innerHTML = '<p class="fn-warn">Could not load this agreement.</p>'; return; }
  }
  if (state.openId !== id) return;
  renderDetail(a);
  if (push && !window.matchMedia('(min-width: 1100px)').matches) sec.scrollIntoView({ behavior: 'smooth', block: 'start' });
}

function renderDetail(a) {
  const st = agrStatus(a.end);
  const amd = amdNumber(a.number);
  const type = amd ? 'Amendment' : a.type === 'rate' ? 'Rate contract' : 'Agreement';
  const fact = (k, v, sub = '') => `<div class="ag-fact"><span>${k}</span><strong>${v}</strong>${sub ? `<em>${sub}</em>` : ''}</div>`;
  const left = st ? (st.days < 0 ? `ended ${-st.days} days ago` : st.days === 0 ? 'ends today' : `${st.days} days left`) : '';
  let h = `<div class="ag-head"><div class="ag-title"><span class="ag-type">${type}</span><h2>${esc(a.number)}</h2>
      <p><strong>${esc(a.vendor)}</strong>${a.title ? `<br>${esc(a.title)}` : ''}</p></div>
    <a class="ghost ag-use" href="/fines/?agr=${encodeURIComponent(a.number)}">Use in Fine calculator</a></div>`;
  h += '<div class="ag-facts">';
  h += fact('Ends', `${fmtDate(a.end)} ${statusChip(a.end)}`, left);
  h += fact('Started', fmtDate(a.start));
  const others = (a.periods || []).filter((p) => !(p.n === a.period?.n && p.unit === a.period?.unit && p.text === a.period?.text));
  const psub = [a.period?.text && a.period.n && a.period.text !== 'delivery period' ? a.period.text : '', ...others.map((p) => `${p.text || 'other'}: ${periodLabel(p)}`)].filter(Boolean).join(' · ');
  h += fact('Delivery', esc(periodLabel(a.period)), esc(psub));
  h += '</div>';
  if (amd) h += `<div class="ag-amdbox">Amendment ${amd} to <button type="button" class="linkish" data-open="${esc(baseNumber(a.number))}">${esc(baseNumber(a.number))}</button>${a.changes ? `<div>${esc(a.changes)}</div>` : ''}</div>`;
  const amds = amendmentsOf(state.list, a.number).filter((x) => agrId(x.number) !== agrId(a.number));
  if (amds.length) {
    h += `<div class="ag-amdbox"><strong>${amd ? 'Other amendments' : 'Amendments'}</strong><ul>${amds.map((x) => `<li><button type="button" class="linkish" data-open="${esc(x.number)}">${esc(x.number)}</button>${x.title ? ` — ${esc(x.title)}` : ''}</li>`).join('')}</ul></div>`;
  }
  const more = [];
  if (a.flags?.length) more.push(`<details class="ag-more-d ag-flags"><summary><span class="ag-flagdot">${a.flags.length}</span> ${a.flags.length === 1 ? 'Thing' : 'Things'} to check</summary><ul>${a.flags.map((f) => `<li>${esc(f)}</li>`).join('')}</ul></details>`);
  if (a.notes || a.file) more.push(`<details class="ag-more-d"><summary>Notes${a.file ? ' and file' : ''}</summary>${a.notes ? `<p>${esc(a.notes)}</p>` : ''}${a.file ? `<p class="hint">File: ${esc(a.file)}</p>` : ''}</details>`);
  if (more.length) h += `<div class="ag-mores">${more.join('')}</div>`;
  if (a.rates?.length) {
    h += `<div class="ag-rhead"><h3>Rates <span class="hint">${a.rates.length} items from the Annex</span></h3><div class="ag-rtools"><input type="search" id="ag-rq" placeholder="Filter items" aria-label="Filter rates">${nCheck(a) ? `<label class="ag-check"><input type="checkbox" id="ag-onlycheck"> Only highlighted (${nCheck(a)})</label>` : ''}<button type="button" class="ghost" id="ag-copy">Copy table</button></div></div><div id="ag-rates"></div>`;
  } else if (a.type === 'rate') h += '<p class="hint">No rates recorded for this rate contract.</p>';
  $('#ag-detail').innerHTML = h;
  renderRates(a);
}

function rateRows(a) {
  const q = state.rateQ.trim().toLowerCase();
  return (a.rates || []).filter((r) => (!state.onlyCheck || r.check) && (!q || [r.item, r.code, r.note].some((s) => (s || '').toLowerCase().includes(q))));
}

const nCheck = (a) => (a.rates || []).filter((r) => r.check).length;

// "Section: item" → group rows; "quoted qty N" → its own column.
const splitItem = (r) => { const m = String(r.item || '').match(/^([A-Za-z/ ]{3,30}):\s+(.*)$/); return m ? [m[1], m[2]] : ['', r.item || '']; };
const splitNote = (r) => { const m = String(r.note || '').match(/quoted qty ([\d,]+)/i); return [m ? m[1] : '', String(r.note || '').replace(/(^|;\s*)(quoted qty [\d,]+|no quantity quoted)/i, '').replace(/^;\s*/, '').trim()]; };

function renderRates(a) {
  const box = $('#ag-rates'); if (!box) return;
  const rows = rateRows(a);
  const all = a.rates;
  const hasCode = all.some((r) => r.code);
  const units = new Set(all.map((r) => r.unit || ''));
  const hasUnit = units.size > 1;
  const hasQty = all.some((r) => splitNote(r)[0]);
  const cols = 3 + hasCode + hasUnit + hasQty;
  let last = null, body = '';
  for (const r of rows) {
    const [sec, item] = splitItem(r); const [qty, note] = splitNote(r);
    if (sec && sec !== last) { body += `<tr class="ag-sec"><td colspan="${cols}">${esc(sec)}</td></tr>`; last = sec; }
    body += `<tr${r.check ? ' class="ag-check-row" title="Hard to read on the scan: check against the paper copy"' : ''}><td class="ag-n">${all.indexOf(r) + 1}</td>${hasCode ? `<td class="ag-code">${esc(r.code)}</td>` : ''}<td>${mark(item, state.rateQ)}${note ? `<div class="ag-note">${esc(note)}</div>` : ''}</td>${hasUnit ? `<td>${esc(r.unit)}</td>` : ''}${hasQty ? `<td class="fn-num ag-qty">${esc(qty)}</td>` : ''}<td class="fn-num ag-rate">${money(r.rate)}${r.currency ? `<span>${esc(r.currency)}</span>` : ''}</td></tr>`;
  }
  box.innerHTML = `<div class="table-wrap ag-twrap"><table class="results ag-rtable"><thead><tr><th class="ag-n">#</th>${hasCode ? '<th>Code</th>' : ''}<th>Item</th>${hasUnit ? '<th>Unit</th>' : ''}${hasQty ? '<th class="fn-num">Qty quoted</th>' : ''}<th class="fn-num">Rate</th></tr></thead><tbody>${body}</tbody></table></div><p class="hint">${rows.length === all.length ? `${all.length} items` : `${rows.length} of ${all.length} items`}${!hasUnit && [...units][0] ? ` · unit: ${esc([...units][0])}` : ''}${nCheck(a) ? ` · <span class="ag-check-key"></span> ${nCheck(a)} highlighted to check` : ''}</p>`;
}

/* ---------------- Import ---------------- */

let fileData = null;
$('#ag-file').addEventListener('change', async () => {
  const f = $('#ag-file').files[0]; fileData = null; $('#ag-import').disabled = true;
  if (!f) return;
  try {
    const { ok, bad } = cleanImport(JSON.parse(await f.text()));
    fileData = ok;
    $('#ag-imsg').innerHTML = `<p class="hint">${ok.length} agreements in the file${bad.length ? `; ${bad.length} skipped (${esc(bad.slice(0, 3).map((b) => b.why).join(', '))})` : ''}.</p>`;
    $('#ag-import').disabled = !ok.length;
  } catch { $('#ag-imsg').innerHTML = '<p class="fn-warn">That file could not be read. Choose the .json agreements file.</p>'; }
});

$('#ag-import').addEventListener('click', async () => {
  if (!fileData?.length) return;
  const btn = $('#ag-import'); btn.disabled = true;
  const msg = (h) => ($('#ag-imsg').innerHTML = h);
  try {
    if ($('#ag-replace').checked) {
      const r = await fetch(API + '?all=1', { method: 'DELETE', credentials: 'same-origin' });
      if (!r.ok) throw new Error();
    }
    for (let i = 0; i < fileData.length; i += 50) {
      msg(`<p class="hint">Importing ${Math.min(i + 50, fileData.length)} of ${fileData.length}…</p>`);
      const r = await fetch(API, { method: 'PUT', credentials: 'same-origin', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify({ agreements: fileData.slice(i, i + 50) }) });
      if (!r.ok) throw new Error();
    }
    msg(`<p class="fn-ok">Imported ${fileData.length} agreements.</p>`);
    state.full.clear(); $('#ag-file').value = ''; fileData = null;
    await load();
  } catch { msg('<p class="fn-warn">The import stopped part way. Try again; agreements already imported are kept.</p>'); btn.disabled = false; }
});

/* ---------------- Wiring ---------------- */

async function load() {
  state.sync = 'syncing'; renderSync();
  const r = await fetchAgreements();
  state.list = r.list; state.sync = r.state;
  renderSync(); renderResults(); updateAgrBadge();
}

$('#ag-q').addEventListener('input', () => { state.active = 0; state.shown = 40; renderResults(); });
$('#ag-q').addEventListener('keydown', (e) => {
  if (e.key === 'ArrowDown' || e.key === 'ArrowUp') { e.preventDefault(); moveActive(e.key === 'ArrowDown' ? 1 : -1); return; }
  if (e.key === 'Escape') { $('#ag-q').value = ''; state.active = 0; renderResults(); return; }
  if (e.key !== 'Enter') return;
  const el = document.querySelector('#ag-listbox .ag-item.act') || $('#ag-results [data-open]'); if (el) open(el.dataset.open);
});
document.addEventListener('keydown', (e) => {
  if (e.key === '/' && !/INPUT|TEXTAREA|SELECT/.test(document.activeElement?.tagName || '')) { e.preventDefault(); $('#ag-q').focus(); $('#ag-q').select(); }
});
document.addEventListener('toggle', (e) => { if (e.target.classList?.contains('ag-renew')) store.set('renewOpen', e.target.open); }, true);
document.addEventListener('click', (e) => {
  if (e.target.closest('[data-renewall]')) { state.renewAll = !state.renewAll; renderRenewals(); return; }
  const rw = e.target.closest('[data-renew]'); if (rw) { e.preventDefault(); store.set('renewDays', +rw.dataset.renew); renderRenewals(); return; }
  const f = e.target.closest('[data-filter]'); if (f) { state.filter = f.dataset.filter; state.active = 0; state.shown = 40; renderResults(); return; }
  if (e.target.id === 'ag-more') { state.shown += 40; renderResults(); return; }
  const b = e.target.closest('[data-open]'); if (b) { const i = +b.dataset.i; if (Number.isFinite(i)) state.active = i; open(b.dataset.open); }
  if (e.target.id === 'ag-copy') {
    const a = state.full.get(state.openId); if (!a) return;
    const rows = rateRows(a);
    const text = ['Code\tItem\tUnit\tCurrency\tRate', ...rows.map((r) => [r.code, r.item, r.unit, r.currency, r.rate ?? ''].join('\t'))].join('\n');
    navigator.clipboard?.writeText(text).then(() => { e.target.textContent = 'Copied'; setTimeout(() => (e.target.textContent = 'Copy table'), 1400); });
  }
});
document.addEventListener('change', (e) => {
  if (e.target.id !== 'ag-onlycheck') return;
  state.onlyCheck = e.target.checked; const a = state.full.get(state.openId); if (a) renderRates(a);
});
document.addEventListener('input', (e) => {
  if (e.target.id !== 'ag-rq') return;
  state.rateQ = e.target.value; const a = state.full.get(state.openId); if (a) renderRates(a);
});
document.addEventListener('visibilitychange', () => { if (!document.hidden && state.sync !== 'ok') load(); });

await load();
const start = decodeURIComponent(location.hash.slice(1));
if (start && start !== 'wrong-password') { $('#ag-q').value = start; renderResults(); if (state.list.length) { const hit = state.list.find((a) => agrId(a.number) === agrId(start)) || searchAgreements(state.list, start, 1)[0]; if (hit) open(hit.number, false); } }
