// Agreements page: search, details with rates, import.
import { $, esc } from '../js/shared.js';
import { agrId, agrStatus, cleanImport, searchAgreements } from './agreements-core.js';
import { fetchAgreements, statusChip, periodLabel } from './agreements-client.js';

const API = '/agreements/api/agreements';
const state = { list: [], full: new Map(), sync: 'syncing', openId: null, rateQ: '' };

const fmtDate = (iso) => (/^\d{4}-\d{2}-\d{2}$/.test(iso || '') ? iso.split('-').reverse().join('.') : '—');
const money = (v) => (v == null || !Number.isFinite(+v) ? '—' : (+v).toLocaleString('en-US', { minimumFractionDigits: 2, maximumFractionDigits: 4 }));

const SYNC = {
  ok: ['ok', ''], syncing: ['', 'Loading…'], locked: ['warn', 'Locked'],
  nodb: ['warn', 'Storage is not set up'], down: ['warn', "Can't reach the server: showing the last copy on this device"],
};

function renderSync() {
  const [cls, txt] = SYNC[state.sync] || SYNC.down;
  $('#ag-sync').className = 'fn-sync ' + cls;
  $('#ag-sync').textContent = state.sync === 'ok' ? `${state.list.length} agreements` : txt;
  $('#ag-unlock').hidden = state.sync !== 'locked';
  if (location.hash === '#wrong-password' && state.sync === 'locked' && !$('#ag-unlock .lock-err')) $('#ag-unlock').insertAdjacentHTML('afterbegin', '<strong class="lock-err">Wrong password.</strong>');
  $('#ag-import-sec').hidden = !(state.sync === 'ok');
  $('#ag-total').textContent = state.list.length ? `· ${state.list.length} here now` : '';
}

function renderResults() {
  const q = $('#ag-q').value;
  const box = $('#ag-results');
  if (state.sync === 'locked' && !state.list.length) { box.innerHTML = ''; return; }
  if (!state.list.length) { box.innerHTML = state.sync === 'ok' ? '<p class="hint">No agreements yet. Import the agreements file below.</p>' : ''; return; }
  if (!q.trim()) { box.innerHTML = `<p class="hint">Start typing to search ${state.list.length} agreements.</p>`; return; }
  const hits = searchAgreements(state.list, q, 30);
  if (!hits.length) { box.innerHTML = '<p class="hint">No agreement matches that.</p>'; return; }
  box.innerHTML = '<div class="ag-list" role="listbox">' + hits.map((a) => `<button type="button" class="ag-item${agrId(a.number) === state.openId ? ' on' : ''}" data-open="${esc(a.number)}" role="option">
      <strong>${esc(a.number)}</strong><span>${esc(a.vendor)}</span>${a.type === 'rate' ? '<span class="ic-tag">Rate contract</span>' : ''}${statusChip(a.end)}</button>`).join('') + '</div>';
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
}

function renderDetail(a) {
  const st = agrStatus(a.end);
  const kv = (k, v) => `<div class="ag-kv"><span>${k}</span><div>${v}</div></div>`;
  const pg = (k) => (a.pages?.[k] ? ` <span class="hint">p.${esc(a.pages[k])}</span>` : '');
  let h = `<div class="ag-head"><div><h2>${esc(a.number)}</h2><p>${esc(a.vendor)}${a.title ? ` · ${esc(a.title)}` : ''}</p></div>
    <a class="ghost ag-use" href="/fines/?agr=${encodeURIComponent(a.number)}">Use in Fine calculator</a></div>`;
  h += '<div class="ag-grid">';
  h += kv('Type', a.type === 'rate' ? 'Rate contract' : 'Agreement');
  h += kv('Start date', fmtDate(a.start));
  h += kv('End date', `${fmtDate(a.end)}${pg('end')} ${statusChip(a.end)}${st ? `<div class="hint">${st.days < 0 ? `Ended ${-st.days} days ago` : st.days === 0 ? 'Ends today' : `${st.days} days left`}</div>` : ''}`);
  h += kv('Delivery period', `${esc(periodLabel(a.period))}${pg('period')}${a.period?.text && a.period.n ? `<div class="hint">“${esc(a.period.text)}”</div>` : ''}`);
  if (a.file) h += kv('File', esc(a.file));
  h += '</div>';
  if (a.flags?.length) h += `<div class="fn-warn ag-flags"><strong>Check these</strong><ul>${a.flags.map((f) => `<li>${esc(f)}</li>`).join('')}</ul></div>`;
  if (a.notes) h += `<p class="hint">${esc(a.notes)}</p>`;
  if (a.rates?.length) {
    h += `<div class="results-head ag-rhead"><h3>Rates (Annex)${pg('rates')}</h3><div><input type="search" id="ag-rq" placeholder="Filter items" aria-label="Filter rates">${nCheck(a) ? ` <label class="ag-check"><input type="checkbox" id="ag-onlycheck"> Only highlighted (${nCheck(a)})</label>` : ''} <button type="button" class="ghost" id="ag-copy">Copy table</button></div></div><div id="ag-rates"></div>`;
  } else if (a.type === 'rate') h += '<p class="hint">No rates recorded for this rate contract.</p>';
  $('#ag-detail').innerHTML = h;
  renderRates(a);
}

function rateRows(a) {
  const q = state.rateQ.trim().toLowerCase();
  return (a.rates || []).filter((r) => (!state.onlyCheck || r.check) && (!q || [r.item, r.code, r.note].some((s) => (s || '').toLowerCase().includes(q))));
}

const nCheck = (a) => (a.rates || []).filter((r) => r.check).length;

function renderRates(a) {
  const box = $('#ag-rates'); if (!box) return;
  const rows = rateRows(a);
  const hasCode = a.rates.some((r) => r.code), hasNote = a.rates.some((r) => r.note);
  box.innerHTML = `<div class="table-wrap"><table class="results ag-rtable"><thead><tr><th>#</th>${hasCode ? '<th>Code</th>' : ''}<th>Item</th><th>Unit</th><th class="fn-num">Rate</th>${hasNote ? '<th>Note</th>' : ''}</tr></thead><tbody>` +
    rows.map((r) => `<tr${r.check ? ' class="ag-check-row" title="Hard to read on the scan: check against the paper copy"' : ''}><td>${a.rates.indexOf(r) + 1}</td>${hasCode ? `<td>${esc(r.code)}</td>` : ''}<td>${esc(r.item)}</td><td>${esc(r.unit)}</td><td class="fn-num">${r.currency ? esc(r.currency) + ' ' : ''}${money(r.rate)}</td>${hasNote ? `<td>${esc(r.note)}</td>` : ''}</tr>`).join('') +
    `</tbody></table></div><p class="hint">${rows.length} of ${a.rates.length} items${nCheck(a) ? ` · <span class="ag-check-key"></span> ${nCheck(a)} highlighted to check` : ''}</p>`;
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
  renderSync(); renderResults();
}

$('#ag-q').addEventListener('input', renderResults);
$('#ag-q').addEventListener('keydown', (e) => {
  if (e.key !== 'Enter') return;
  const first = $('#ag-results [data-open]'); if (first) open(first.dataset.open);
});
document.addEventListener('click', (e) => {
  const b = e.target.closest('[data-open]'); if (b) open(b.dataset.open);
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
if (start && start !== 'wrong-password') { $('#ag-q').value = start; renderResults(); if (state.list.length) { const hit = searchAgreements(state.list, start, 1)[0]; if (hit) open(hit.number, false); } }
