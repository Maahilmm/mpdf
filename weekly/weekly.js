// Weekly pendings report: four Excel files in → weekly report + worked Pending and Clearing files out.
// The processing lives in weekly-core.js (window.WR); this file is the page.
import { $, $$, esc, fmtSize, saveBlob, wireDropZone, onPageDrop } from '../js/shared.js';

const WR = window.WR, JSZip = window.JSZip;
const store = {
  get(k, d) { try { const v = localStorage.getItem('wr.' + k); return v == null ? d : JSON.parse(v); } catch { return d; } },
  set(k, v) { try { localStorage.setItem('wr.' + k, JSON.stringify(v)); } catch { /* ignore */ } },
};
const MMA = ['AUD', 'CAD', 'DKK', 'EUR', 'HKD', 'JPY', 'NOK', 'SGD', 'SAR', 'GBP', 'CHF', 'SEK', 'LKR', 'INR', 'THB', 'MYR', 'IDR', 'AED', 'CNY'];
const SLOTS = [
  { k: 'open', t: 'Pending items', d: 'SAP open items export' },
  { k: 'cleared', t: 'Cleared items', d: 'SAP clearing export' },
  { k: 'billentry', t: 'Bill Entry', d: 'BILL ENTRY workbook (IGMH + VENDORS)' },
  { k: 'report', t: "Last week's report", d: 'Final Pending as of …' },
];
const XLSX_TYPE = 'application/vnd.openxmlformats-officedocument.spreadsheetml.sheet';
const files = {};
let pickFor = null, an = null, built = null, lastModel = null;
const now = new Date();
const today = WR.utcDay(now.getFullYear(), now.getMonth(), now.getDate());
const fmt2 = (n) => (n ?? 0).toLocaleString('en-US', { minimumFractionDigits: 2, maximumFractionDigits: 2 });
const isoD = (d) => d.toISOString().slice(0, 10);
const dmy = (d) => isoD(d).split('-').reverse().join('/');

function showMsg(id, text, bad) { $(id).innerHTML = text ? `<div class="${bad ? 'warn wk-bad' : 'warn wk-note'}"><p>${esc(text)}</p></div>` : ''; }
function resetLater() { an = null; built = null; $('#wk-s2').hidden = true; $('#wk-s3').hidden = true; }

function renderTray() {
  $('#wk-tray').innerHTML = SLOTS.map((s) => {
    const f = files[s.k];
    const cls = f ? (f.error ? 'wk-slot err' : 'wk-slot done') : 'wk-slot';
    const st = f ? (f.error ? esc(f.error) : 'Ready') : 'Empty';
    return `<button type="button" class="${cls}" data-k="${s.k}"><b>${s.t}</b><span class="f">${esc(f ? f.name : s.d)}</span><span class="st">${st}</span></button>`;
  }).join('');
  $('#wk-check').disabled = !SLOTS.every((s) => files[s.k] && files[s.k].det && !files[s.k].error);
}
async function addFiles(list, forced) {
  for (const file of list) {
    if (!/\.xls[xm]$/i.test(file.name)) { showMsg('#wk-m1', `${file.name}: only Excel .xlsx files can be used here.`, true); continue; }
    try {
      const det = await WR.detect(JSZip, await file.arrayBuffer());
      const k = forced || det.kind;
      if (k === 'unknown') { showMsg('#wk-m1', `${file.name}: this doesn't look like any of the four files.`, true); continue; }
      if (forced && det.kind !== forced && det.kind !== 'unknown') showMsg('#wk-m1', `${file.name} looks like the ${SLOTS.find((s) => s.k === det.kind).t} file. It was put in the slot you chose anyway.`, false);
      files[k] = { name: file.name, det };
      if (k === 'report') { try { files[k].prevEnd = await WR.analysePrevEnd(det.wb); } catch { /* ignore */ } showSpan(); }
    } catch (e) {
      if (forced) files[forced] = { name: file.name, error: 'Could not read this file' };
      showMsg('#wk-m1', `${file.name}: ${e.message}`, true);
    }
  }
  resetLater(); renderTray();
}

/* ---------- step 1 ---------- */
const picker = $('#wk-input');
wireDropZone($('#wk-drop'), picker, (fl) => { const k = pickFor; pickFor = null; picker.multiple = true; addFiles(fl, k); });
onPageDrop('weekly', (fl) => addFiles(fl, null));
$('#wk-tray').addEventListener('click', (e) => { const s = e.target.closest('.wk-slot'); if (!s) return; pickFor = s.dataset.k; picker.multiple = false; picker.click(); });
$('#wk-tray').addEventListener('dragover', (e) => e.preventDefault());
$('#wk-tray').addEventListener('drop', (e) => {
  const s = e.target.closest('.wk-slot'); if (!s || !e.dataTransfer?.files?.length) return;
  e.preventDefault(); e.stopPropagation(); document.body.classList.remove('file-over');
  addFiles([...e.dataTransfer.files], s.dataset.k);
});

try { localStorage.removeItem('wr.rates'); } catch { /* ignore */ }
$('#wk-end').value = isoD(WR.defaultPeriodEnd(today));
$('#wk-arate').value = store.get('ahmedRate', '15.42');
$('#wk-aacct').value = store.get('ahmedAcct', 'A060835');
try { localStorage.removeItem('wr.clearExclude'); } catch { /* ignore */ }
$('#wk-excl').value = store.get('removeText', WR.CLEAR_EXCLUDE.join(', '));
function periodEnd() { const v = $('#wk-end').value; if (!v) return null; const [y, m, d] = v.split('-').map(Number); return WR.utcDay(y, m - 1, d); }
function showSpan() {
  const e = periodEnd(); if (!e) { $('#wk-span').value = ''; return; }
  const pe = files.report && files.report.prevEnd;
  const s = WR.periodStart(pe, e);
  $('#wk-span').value = WR.dotDate(s) + ' to ' + WR.dotDate(e) + ', aged at ' + WR.dotDate(new Date(e.getTime() + WR.DAY)) + (pe ? '' : ' (start comes from last week\'s report)');
  $('#wk-fname').value = WR.fileName(e);
}
$('#wk-end').addEventListener('change', () => { showSpan(); resetLater(); });
showSpan();
function opts() {
  return {
    today, periodEnd: periodEnd(), ahmedRate: parseFloat($('#wk-arate').value) || 15.42,
    ahmedAccounts: $('#wk-aacct').value.split(/[,\s]+/).filter(Boolean),
    removeText: $('#wk-excl').value.split(',').map((x) => x.trim()).filter(Boolean),
  };
}

/* ---------- step 2 ---------- */
$('#wk-check').addEventListener('click', async () => {
  if (!periodEnd()) { showMsg('#wk-m1', 'Pick the report period end date first.', true); return; }
  store.set('ahmedRate', $('#wk-arate').value); store.set('ahmedAcct', $('#wk-aacct').value); store.set('removeText', $('#wk-excl').value);
  const btn = $('#wk-check'); btn.disabled = true; btn.textContent = 'Checking…'; showMsg('#wk-m1', '');
  try {
    const f = {}; for (const s of SLOTS) f[s.k] = files[s.k].det;
    an = await WR.analyse(JSZip, f, opts());
    renderIssues();
  } catch (e) { showMsg('#wk-m1', 'Something went wrong while reading the files: ' + e.message, true); }
  btn.disabled = false; btn.textContent = 'Check files';
});

const cell = (v) => (v instanceof Date ? dmy(v) : typeof v === 'number' ? (Number.isInteger(v) ? String(v) : fmt2(v)) : (v ?? ''));
const table = (head, rows) => `<div class="table-wrap wk-table"><table class="results"><thead><tr>${head.map((h) => `<th>${esc(h)}</th>`).join('')}</tr></thead><tbody>${rows}</tbody></table></div>`;

function renderIssues() {
  const I = an.issues, st = an.stats, savedV = store.get('vendorNames', {});
  let h = `<div class="wk-stats"><span><b>${st.openItems}</b> pending items (${st.openDropped} subtotal rows dropped, <b>${st.openExcluded}</b> lines removed by the Text rules)</span><span><b>${st.clearedItems}</b> cleared items, <b>${st.clearedExcluded}</b> lines removed by the Text rules</span><span><b>${st.keptBills}</b> Bill Entry pendings kept, <b>${st.excludedBills}</b> received after the period end left out</span></div>`;
  const exo = an.data.open.excluded;
  if (exo.length) {
    h += `<details class="wk-box"><summary>Pending lines left out (${exo.length})</summary>` +
      table(['Account', 'Document', 'Type', 'Amount', 'Currency', 'Text'], exo.map((x) => `<tr><td>${esc(x.acct)}</td><td>${esc(x.docNo)}</td><td>${esc(x.docType)}</td><td class="wk-num">${fmt2(x.amt)}</td><td>${esc(x.cur)}</td><td>${esc(x.text)}</td></tr>`).join('')) + '</details>';
  }
  if (I.late.length) {
    h += `<details class="wk-box"><summary>Bill Entry pendings received after the period end, left out for next week (${I.late.length})</summary>` +
      table(['Row', 'Received', 'Vendor', 'Invoice', 'Amount', 'Bill Sent To'], I.late.map((b) => `<tr><td>${esc(b.excelRow)}</td><td>${esc(cell(b.received))}</td><td>${esc(cell(b.cells[4]))}</td><td>${esc(cell(b.cells[5]))}</td><td class="wk-num">${esc(cell(typeof b.cells[8] === 'number' && b.cells[8] ? b.cells[8] : b.cells[9]))}</td><td>${esc(cell(b.cells[16]))}</td></tr>`).join('')) + '</details>';
  }
  const ex = an.data.cleared.excluded;
  if (ex.length) {
    h += `<details class="wk-box"><summary>Cleared lines left out of Weekly Clear (${ex.length})</summary>` +
      table(['Account', 'Document', 'Type', 'Amount', 'Currency', 'Text'], ex.map((x) => `<tr><td>${esc(x.acct)}</td><td>${esc(x.docNo)}</td><td>${esc(x.docType)}</td><td class="wk-num">${fmt2(x.amt)}</td><td>${esc(x.cur)}</td><td>${esc(x.text)}</td></tr>`).join('')) + '</details>';
  }
  if (I.periodWarning) h += `<div class="warn wk-bad"><p>${esc(I.periodWarning)}</p></div>`;
  const P = an.data.prev;
  if (P && P.mvr && P.usd && P.mvr.rows.grand) {
    const g = (k) => fmt2((P[k].rows.grand || {})['Grand Pending']);
    h += `<div class="warn wk-note"><p>Last week's report (${P.periodEnd ? esc(WR.longDate(P.periodEnd)) : 'date not found'}): Grand Pending MVR <b>${g('mvr')}</b>, USD <b>${g('usd')}</b>.` +
      ['mvr', 'usd'].filter((k) => P[k].fromData).map((k) => ` The ${k.toUpperCase()} pivot in that file was filtered, so its totals were worked out from its Pending Data.`).join('') + '</p></div>';
  }
  if (I.prevWarning) h += `<div class="warn wk-bad"><p>${esc(I.prevWarning)} The Previous Total row will be empty.</p></div>`;
  if (I.vendors.length) {
    h += `<div class="wk-box"><h3>Vendor accounts missing from VENDORS</h3><p class="hint">These accounts are in the Pending or Clearing file but not in Bill Entry → VENDORS. Type the vendor name for each one. Names are remembered for next week; add them to your VENDORS sheet too.</p>` +
      table(['Account', 'Found in', 'Lines', 'Vendor name'], I.vendors.map((v) => `<tr><td>${esc(v.acct)}</td><td>${esc(v.sources.join(', '))}</td><td class="wk-num">${v.count}</td><td><input class="wk-in" data-vend="${esc(v.acct)}" value="${esc(savedV[v.acct] || '')}" placeholder="Vendor name"></td></tr>`).join('')) + '</div>';
  }
  if (I.salary.length) {
    const savedS = store.get('salaryChoice', {});
    h += `<div class="wk-box"><h3>Salary lines: keep or remove?</h3><p class="hint">These lines mention salary but the vendor isn't a bank, so the tool can't tell whether they're payroll. Choose for each one. Your choice is remembered for that vendor next time.</p>` +
      table(['File', 'Vendor', 'Document', 'Text', 'Amount', 'Currency', 'Decision'], I.salary.map((x) => `<tr><td>${esc(x.file)}</td><td>${esc(x.vendor || x.it.acct)}</td><td>${esc(x.it.docNo)}</td><td>${esc(x.it.text)}</td><td class="wk-num">${fmt2(x.it.amt)}</td><td>${esc(x.it.cur)}</td><td><select class="wk-in" data-sal="${esc(x.id)}" data-acct="${esc(x.it.acct)}"><option value="">Choose…</option><option value="keep"${savedS[x.it.acct] === 'keep' ? ' selected' : ''}>Keep in the report</option><option value="remove"${savedS[x.it.acct] === 'remove' ? ' selected' : ''}>Remove</option></select></td></tr>`).join('')) + '</div>';
  }
  if (I.currencies.length) {
    h += `<div class="wk-box"><h3>Exchange rates to USD</h3><p class="hint">These foreign currencies were found in this week's files. For each one, type how much of it equals 1 USD, using today's cross rate from <a href="https://mma.gov.mv/#/statistics/exchangerates" target="_blank" rel="noopener">mma.gov.mv → Exchange Rates → Cross Rates</a>. Rates change daily, so they're never remembered.</p>` +
      table(['Currency', 'Found in', 'Exchange rate', ''], I.currencies.map((c) => {
        return `<tr><td><b>${esc(c.code)}</b></td><td>${esc(c.sources.join(', '))}</td><td><span class="wk-rate">1 USD = <input class="wk-in wk-rin" data-rate="${esc(c.code)}" inputmode="decimal" value="" placeholder="x" autocomplete="off" aria-label="1 USD in ${esc(c.code)}"> ${esc(c.code)}</span></td><td>${MMA.includes(c.code) ? '' : '<span class="wk-pill bad">Not on MMA, enter your own</span>'}</td></tr>`;
      }).join('')) + '</div>';
  }
  if (I.bills.length) {
    h += `<div class="wk-box"><h3>Bill Entry rows missing Vendor or Bill Sent To</h3><p class="hint">Fill in the gaps. When Vendor (F) is empty, the name from Remarks (H) is filled in for you to check. Fix these in your Bill Entry too so they don't come up again.</p>` +
      table(['Row', ...an.data.be.headers], I.bills.map((b) => `<tr><td>${esc(b.bill.excelRow)}</td>` + b.bill.cells.map((v, i) => {
        if (i === 4) return `<td><input class="wk-in${b.needVendor && !b.suggestVendor ? ' need' : ''}" data-bv="${b.bill.excelRow}" value="${esc(b.needVendor ? b.suggestVendor : v)}"></td>`;
        if (i === 16) return `<td><select class="wk-in" data-bs="${b.bill.excelRow}"><option value="">Choose…</option>${WR.STATUSES.map((s) => `<option${WR.matchStatus(v) === s ? ' selected' : ''}>${s}</option>`).join('')}</select>${b.needStatus && v ? `<div class="hint">was "${esc(v)}"</div>` : ''}</td>`;
        return `<td${typeof v === 'number' ? ' class="wk-num"' : ''}>${esc(cell(v))}</td>`;
      }).join('') + '</tr>').join('')) + '</div>';
  }
  if (I.noDate.length) {
    h += `<div class="wk-box"><h3>Pending bills with no Received Date</h3><p class="hint">Enter the received date to include a bill, or leave it blank to leave it out.</p>` +
      table(['Row', 'Vendor', 'Invoice', 'Amount', 'Received date'], I.noDate.map((b) => `<tr><td>${b.excelRow}</td><td>${esc(cell(b.cells[4]))}</td><td>${esc(cell(b.cells[5]))}</td><td class="wk-num">${esc(cell(b.cells[9] ?? b.cells[8]))}</td><td><input class="wk-in" type="date" data-bd="${b.excelRow}"></td></tr>`).join('')) + '</div>';
  }
  const n = I.vendors.length + I.currencies.length + I.bills.length + I.salary.length;
  $('#wk-s2hint').textContent = n ? 'Everything below has to be filled in before the report can be built.' : 'Nothing needs your input this week.';
  const box = $('#wk-issues');
  box.innerHTML = h;
  box.oninput = box.onchange = (e) => { if (e.target.value) e.target.classList.remove('need'); };
  $('#wk-s2').hidden = false; $('#wk-s3').hidden = false; $('#wk-result').hidden = true; showMsg('#wk-m3', '');
  $('#wk-s2').scrollIntoView({ behavior: 'smooth', block: 'start' });
}

function collect() {
  const a = { vendorNames: {}, rates: {}, bills: {}, salary: {}, salaryAcct: {} }, missing = [];
  $$('[data-vend]').forEach((i) => { const v = i.value.trim(); i.classList.toggle('need', !v); if (v) a.vendorNames[i.dataset.vend] = v; else missing.push('vendor name for account ' + i.dataset.vend); });
  $$('[data-rate]').forEach((i) => { const v = parseFloat(i.value); i.classList.toggle('need', !(v > 0)); if (v > 0) a.rates[i.dataset.rate] = v; else missing.push('rate for ' + i.dataset.rate + ' (1 USD = ? ' + i.dataset.rate + ')'); });
  $$('[data-bv]').forEach((i) => { const v = i.value.trim(); i.classList.toggle('need', !v); (a.bills[i.dataset.bv] ||= {}).vendor = v; if (!v) missing.push('vendor for Bill Entry row ' + i.dataset.bv); });
  $$('[data-sal]').forEach((i) => { const v = i.value; i.classList.toggle('need', !v); if (v) { a.salary[i.dataset.sal] = v; a.salaryAcct[i.dataset.acct] = v; } else missing.push('keep or remove for a salary line'); });
  $$('[data-bs]').forEach((i) => { const v = i.value; i.classList.toggle('need', !v); (a.bills[i.dataset.bs] ||= {}).status = v; if (!v) missing.push('Bill Sent To for row ' + i.dataset.bs); });
  return { a, missing };
}

/* ---------- step 3 ---------- */
$('#wk-build').addEventListener('click', async () => {
  const { a, missing } = collect();
  if (missing.length) { showMsg('#wk-m3', 'Still missing: ' + missing.slice(0, 6).join('; ') + (missing.length > 6 ? ` and ${missing.length - 6} more` : '') + '.', true); return; }
  const extra = [];
  $$('[data-bd]').forEach((i) => {
    if (!i.value) return;
    const b = an.issues.noDate.find((x) => String(x.excelRow) === i.dataset.bd);
    const [y, m, d] = i.value.split('-').map(Number); b.received = WR.utcDay(y, m - 1, d);
    if (b.received <= periodEnd()) extra.push(b);
  });
  const vSave = store.get('vendorNames', {}); Object.assign(vSave, a.vendorNames); store.set('vendorNames', vSave);
  const sSave = store.get('salaryChoice', {}); Object.assign(sSave, a.salaryAcct); store.set('salaryChoice', sSave);
  const btn = $('#wk-build'); btn.disabled = true; btn.textContent = 'Building…'; showMsg('#wk-m3', '');
  try {
    const kept = an.data.keptBills;
    an.data.keptBills = kept.concat(extra);
    const model = WR.buildModel(an, a, opts());
    lastModel = model;
    an.data.keptBills = kept;
    const rep = await WR.writeXlsx(JSZip, model);
    const wf = await WR.writeWorkingFiles(JSZip, model);
    let name = $('#wk-fname').value.trim() || 'Weekly Pending Report.xlsx'; if (!/\.xlsx$/i.test(name)) name += '.xlsx';
    built = { summary: rep.summary, files: [
      { name, data: rep.data, what: 'Weekly report: USD, MVR, Pending Data, Other Pendings, Working Sheet, Previous' },
      { name: wf.pending.name, data: wf.pending.data, what: 'Pending items: Sheet1, Sheet2, MVR and USD sheets, with pivots' + (model.openExcluded.length ? ', plus the removed lines' : '') },
      { name: wf.cleared.name, data: wf.cleared.data, what: 'Cleared items: Sheet1, MVR and USD sheets, with pivots' + (model.clearExcluded.length ? ', plus the removed lines' : '') },
    ] };
    renderResult(built.summary);
    saveWeek(model, built.summary, name);
  } catch (e) { showMsg('#wk-m3', 'Could not build the report: ' + e.message, true); }
  btn.disabled = false; btn.textContent = 'Build report';
});

function chg(nowV, prev) {
  if (prev == null) return '';
  const d = nowV - prev, p = prev ? (d / prev) * 100 : 0;
  return `${d >= 0 ? '▲' : '▼'} ${fmt2(Math.abs(d))} (${d >= 0 ? '+' : '−'}${Math.abs(p).toFixed(2)}%) vs last week`;
}
function renderResult(s) {
  $('#wk-figs').innerHTML =
    `<div class="wk-fig key"><div class="lab">MVR Grand Pending</div><div class="big">MVR ${fmt2(s.mvr.grandTotal)}</div><div class="chg">${chg(s.mvr.grandTotal, s.mvr.prevGrand)}</div></div>` +
    `<div class="wk-fig"><div class="lab">USD Grand Pending</div><div class="big">USD ${fmt2(s.usd.grandTotal)}</div><div class="chg">${chg(s.usd.grandTotal, s.usd.prevGrand)}</div></div>`;
  $('#wk-stats').innerHTML = ['mvr', 'usd'].map((k) => `<span>${k.toUpperCase()}: pending at MoF <b>${fmt2(s[k].mof)}</b> · at IGMH <b>${fmt2(s[k].igmh)}</b> · weekly clear <b>${fmt2(s[k].clear)}</b></span>`).join('');
  $('#wk-dls').innerHTML = built.files.map((f, i) => `<div class="wk-dl"><div><b>${esc(f.name)}</b><span>${esc(f.what)} · ${fmtSize(f.data.length)}</span></div><button type="button" class="ghost" data-dl="${i}">Download</button></div>`).join('');
  $('#wk-result').hidden = false;
  $('#wk-result').scrollIntoView({ behavior: 'smooth', block: 'center' });
}
$('#wk-dls').addEventListener('click', (e) => {
  const b = e.target.closest('[data-dl]'); if (!b || !built) return;
  const f = built.files[+b.dataset.dl];
  saveBlob(new Blob([f.data], { type: XLSX_TYPE }), f.name);
});
$('#wk-zip').addEventListener('click', async () => {
  if (!built) return;
  const zip = new JSZip();
  for (const f of built.files) zip.file(f.name, f.data);
  const end = periodEnd();
  saveBlob(await zip.generateAsync({ type: 'blob' }), 'Weekly report ' + (end ? WR.dotDate(end) : '') + '.zip');
});

/* ---------- history ---------- */
const HAPI = '/weekly/api/history';
const H = { weeks: [], open: null, cur: 'mvr', cache: {} };
function snapshot(model, sum, fileName) {
  const vendors = {};
  for (const k of ['mvr', 'usd']) {
    const B = model.blocks[k], m = new Map();
    const get = (v) => { if (!m.has(v)) m.set(v, { v, mof: 0, igmh: 0, clear: 0 }); return m.get(v); };
    B.mof.forEach((x) => { get(x.vendor).mof += x.amount; });
    B.igmhSum.forEach((x) => { get(x.vendor).igmh += x.amount; });
    B.clearList.forEach((x) => { get(x.vendor).clear += x.amount; });
    vendors[k] = [...m.values()];
  }
  const t = (k) => ({ grand: sum[k].grand, mof: sum[k].mof, igmh: sum[k].igmh, clear: sum[k].clear, vendors: sum[k].vendors });
  return { periodEnd: isoD(periodEnd()), fileName, totals: { mvr: t('mvr'), usd: t('usd') }, vendors };
}
async function saveWeek(model, sum, name) {
  const el = $('#wk-saved');
  try {
    const week = snapshot(model, sum, name);
    const r = await fetch(HAPI, { method: 'PUT', credentials: 'same-origin', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify({ week }) });
    if (!r.ok) throw new Error(r.status === 503 ? 'database not connected' : 'HTTP ' + r.status);
    el.textContent = `Saved to History (week ending ${WR.dotDate(periodEnd())}).`;
    delete H.cache[week.periodEnd]; await loadHistory(week.periodEnd);
  } catch (e) { el.textContent = 'Could not save this week to History: ' + e.message + '.'; }
}
async function loadHistory(openId) {
  try {
    const r = await fetch(HAPI, { credentials: 'same-origin' });
    if (!r.ok) throw new Error(r.status === 503 ? 'The database is not connected.' : 'Could not load History.');
    H.weeks = (await r.json()).weeks || []; $('#wk-hsync').textContent = '';
  } catch (e) { $('#wk-hsync').textContent = e.message; }
  renderHistory();
  if (openId || (!H.open && H.weeks[0])) openWeek(openId || H.weeks[0].id);
}
const pct = (d, p) => (p ? ` (${d >= 0 ? '+' : '−'}${Math.abs((d / p) * 100).toFixed(1)}%)` : '');
const delta = (now, prev, cls = true) => {
  if (prev == null) return '<span class="hint">—</span>';
  const d = now - prev; if (Math.abs(d) < 0.005) return '<span class="hint">no change</span>';
  return `<span class="${cls ? (d > 0 ? 'wk-up' : 'wk-down') : ''}">${d > 0 ? '▲' : '▼'} ${fmt2(Math.abs(d))}${pct(d, prev)}</span>`;
};
function chart() {
  const w = [...H.weeks].reverse().slice(-26);
  if (w.length < 2) return '';
  const W = 640, Hh = 120, pad = 6;
  const line = (k, color) => {
    const vals = w.map((x) => x.totals[k].grand), lo = Math.min(...vals), hi = Math.max(...vals), sp = hi - lo || 1;
    const pts = vals.map((v, i) => `${(pad + (i * (W - 2 * pad)) / (w.length - 1)).toFixed(1)},${(pad + (Hh - 2 * pad) * (1 - (v - lo) / sp)).toFixed(1)}`).join(' ');
    return `<polyline fill="none" stroke="${color}" stroke-width="2.2" stroke-linejoin="round" points="${pts}"/>`;
  };
  return `<div class="wk-chart"><svg viewBox="0 0 ${W} ${Hh}" preserveAspectRatio="none" role="img" aria-label="Grand pending over the last ${w.length} weeks">${line('mvr', '#e8492d')}${line('usd', '#2f6fb3')}</svg>
    <div class="wk-chart-k"><span><i style="background:#e8492d"></i>MVR grand pending</span><span><i style="background:#2f6fb3"></i>USD grand pending</span><span class="hint">${WR.dotDate(new Date(w[0].periodEnd))} to ${WR.dotDate(new Date(w[w.length - 1].periodEnd))}, each line on its own scale</span></div></div>`;
}
function renderHistory() {
  $('#wk-hchart').innerHTML = chart();
  if (!H.weeks.length) { $('#wk-hlist').innerHTML = '<p class="hint">Nothing saved yet. Build this week\'s report and it appears here.</p>'; $('#wk-hdetail').innerHTML = ''; return; }
  $('#wk-hlist').innerHTML = `<div class="table-wrap"><table class="results wk-htable"><thead><tr><th>Week ending</th><th class="wk-num">MVR grand pending</th><th class="wk-num">vs week before</th><th class="wk-num">USD grand pending</th><th class="wk-num">vs week before</th><th></th></tr></thead><tbody>` +
    H.weeks.map((w, i) => { const p = H.weeks[i + 1];
      return `<tr class="${w.id === H.open ? 'on' : ''}" data-week="${esc(w.id)}"><td><b>${WR.dotDate(new Date(w.periodEnd))}</b></td><td class="wk-num">${fmt2(w.totals.mvr.grand)}</td><td class="wk-num">${delta(w.totals.mvr.grand, p?.totals.mvr.grand)}</td><td class="wk-num">${fmt2(w.totals.usd.grand)}</td><td class="wk-num">${delta(w.totals.usd.grand, p?.totals.usd.grand)}</td><td><button type="button" class="linkish" data-wdel="${esc(w.id)}" aria-label="Delete week ${esc(w.id)}">Delete</button></td></tr>`; }).join('') + '</tbody></table></div>';
}
async function getWeek(id) {
  if (H.cache[id]) return H.cache[id];
  const r = await fetch(HAPI + '?id=' + encodeURIComponent(id), { credentials: 'same-origin' });
  if (!r.ok) throw new Error('Could not load that week.');
  return (H.cache[id] = (await r.json()).week);
}
async function openWeek(id) {
  H.open = id; renderHistory();
  const i = H.weeks.findIndex((w) => w.id === id);
  const box = $('#wk-hdetail'); box.innerHTML = '<p class="hint">Loading…</p>';
  try {
    const cur = await getWeek(id), prev = H.weeks[i + 1] ? await getWeek(H.weeks[i + 1].id) : null;
    renderWeek(cur, prev);
  } catch (e) { box.innerHTML = `<p class="hint">${esc(e.message)}</p>`; }
}
function renderWeek(cur, prev) {
  const k = H.cur, T = cur.totals[k], P = prev?.totals[k];
  const grand = (x) => x.mof + x.igmh;
  const pm = new Map((prev?.vendors[k] || []).map((x) => [x.v, x]));
  const rows = cur.vendors[k].map((x) => ({ v: x.v, now: grand(x), clear: x.clear, was: pm.has(x.v) ? grand(pm.get(x.v)) : null, isNew: prev && !pm.has(x.v) }));
  const seen = new Set(rows.map((x) => x.v));
  for (const x of prev?.vendors[k] || []) if (!seen.has(x.v) && grand(x) > 0.004) rows.push({ v: x.v, now: 0, clear: 0, was: grand(x), gone: true });
  rows.forEach((x) => { x.d = x.was == null ? x.now : x.now - x.was; });
  rows.sort((a, b) => Math.abs(b.d) - Math.abs(a.d) || b.now - a.now);
  const card = (lab, now, was) => `<div class="wk-fig"><div class="lab">${lab}</div><div class="big">${fmt2(now)}</div><div class="chg">${prev ? delta(now, was) + ' vs ' + WR.dotDate(new Date(prev.periodEnd)) : 'first saved week'}</div></div>`;
  $('#wk-hdetail').innerHTML = `<div class="wk-hhead"><h3>Week ending ${WR.dotDate(new Date(cur.periodEnd))}${prev ? ` <span class="hint">compared with ${WR.dotDate(new Date(prev.periodEnd))}</span>` : ''}</h3>
      <div class="ag-filters">${['mvr', 'usd'].map((c) => `<button type="button" class="ag-fchip${c === k ? ' on' : ''}" data-wcur="${c}">${c.toUpperCase()}</button>`).join('')}</div></div>
    <div class="wk-figs wk-figs4">${card('Grand pending', T.grand, P?.grand)}${card('Pending at MoF', T.mof, P?.mof)}${card('Pending at IGMH', T.igmh, P?.igmh)}${card('Weekly clear', T.clear, P?.clear)}</div>
    <div class="results-head"><h3>By vendor <span class="hint">biggest changes first</span></h3><input type="search" id="wk-hq" class="wk-hq" placeholder="Filter vendors" value="${esc(H.q || '')}"></div>
    <div class="table-wrap wk-hvend"><table class="results"><thead><tr><th>Vendor</th><th class="wk-num">${prev ? 'Week before' : ''}</th><th class="wk-num">This week</th><th class="wk-num">Change</th><th class="wk-num">Cleared this week</th></tr></thead><tbody>` +
    rows.filter((x) => !H.q || x.v.toLowerCase().includes(H.q.toLowerCase())).map((x) => `<tr><td>${esc(x.v)}${x.isNew ? ' <span class="wk-pill">new</span>' : ''}${x.gone ? ' <span class="wk-pill ok">fully cleared</span>' : ''}</td><td class="wk-num">${x.was == null ? '' : fmt2(x.was)}</td><td class="wk-num">${fmt2(x.now)}</td><td class="wk-num">${prev ? delta(x.now, x.was ?? 0) : ''}</td><td class="wk-num">${x.clear ? fmt2(x.clear) : ''}</td></tr>`).join('') + '</tbody></table></div>';
  H.last = [cur, prev];
}
$('#wk-hist').addEventListener('click', async (e) => {
  const del = e.target.closest('[data-wdel]');
  if (del) {
    e.stopPropagation();
    if (!confirm('Delete the saved week ending ' + WR.dotDate(new Date(del.dataset.wdel)) + ' from History?')) return;
    await fetch(HAPI + '?id=' + encodeURIComponent(del.dataset.wdel), { method: 'DELETE', credentials: 'same-origin' });
    if (H.open === del.dataset.wdel) H.open = null;
    delete H.cache[del.dataset.wdel]; loadHistory(); return;
  }
  const c = e.target.closest('[data-wcur]'); if (c) { H.cur = c.dataset.wcur; renderWeek(...H.last); return; }
  const tr = e.target.closest('[data-week]'); if (tr) openWeek(tr.dataset.week);
});
$('#wk-hist').addEventListener('input', (e) => { if (e.target.id === 'wk-hq') { H.q = e.target.value; const pos = e.target.selectionStart; renderWeek(...H.last); const i = $('#wk-hq'); i.focus(); i.setSelectionRange(pos, pos); } });
loadHistory();

renderTray();
