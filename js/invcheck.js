// Invoice check: invoice + delivery note + PO (one or more PDFs) against SAP screenshots.
// Text pages are read with pdf.js; scanned pages and screenshots with the bundled text recognition (ocr-worker.js).
import { $, $$, esc, plural, isPdf, isImage, openPdf, closePdf, wireDropZone, onPageDrop, activeTool } from './shared.js';
import * as C from './invcheck-core.js';
import { agrId, agrStatus, searchAgreements } from '../agreements/agreements-core.js';
import { fetchAgreements } from '../agreements/agreements-client.js';
import { matchRates, findAgrNumbers } from '../agreements/rates-match.js';

const state = { pdfs: [], shots: [], data: null, pages: [], shotImgs: [], agr: { list: null, listState: '', full: null, number: '', q: '', loading: false, err: '' } };
if (/icdebug/.test(location.search)) window.__ic = state;
const money = C.money;

/* ---------- text recognition worker ---------- */
let worker = null, seq = 0; const waiting = new Map();
function ocr(png, passes) {
  if (!worker) {
    worker = new Worker(new URL('./ocr-worker.js', import.meta.url));
    worker.onmessage = (e) => { const w = waiting.get(e.data.id); if (!w) return; waiting.delete(e.data.id); e.data.error ? w.reject(new Error(e.data.error)) : w.resolve(e.data.out); };
    worker.onerror = (e) => { for (const w of waiting.values()) w.reject(new Error(e.message || 'Text recognition stopped')); waiting.clear(); worker = null; };
  }
  return new Promise((resolve, reject) => { const id = ++seq; waiting.set(id, { resolve, reject }); worker.postMessage({ id, png, passes }, [png]); });
}
function greyPng(src, scale) {     // enlarge + greyscale, the cleanup that reads best
  const c = document.createElement('canvas');
  c.width = Math.round(src.width * scale); c.height = Math.round(src.height * scale);
  const g = c.getContext('2d', { willReadFrequently: true });
  g.imageSmoothingEnabled = true; g.imageSmoothingQuality = 'high';
  g.drawImage(src, 0, 0, c.width, c.height);
  const im = g.getImageData(0, 0, c.width, c.height), d = im.data;
  for (let i = 0; i < d.length; i += 4) { const y = 0.299 * d[i] + 0.587 * d[i + 1] + 0.114 * d[i + 2]; d[i] = d[i + 1] = d[i + 2] = y; }
  g.putImageData(im, 0, 0);
  return new Promise((r) => c.toBlob((b) => b.arrayBuffer().then(r), 'image/png'));
}
function snippet(src, box, scale, pad = 6) {
  if (!src || !box) return '';
  const x = Math.max(0, box[0] / scale - pad), y = Math.max(0, box[1] / scale - pad);
  const w = Math.min(src.width - x, (box[2] - box[0]) / scale + pad * 2), h = Math.min(src.height - y, (box[3] - box[1]) / scale + pad * 2);
  if (w <= 0 || h <= 0) return '';
  const c = document.createElement('canvas'); c.width = Math.round(w); c.height = Math.round(h);
  c.getContext('2d').drawImage(src, x, y, w, h, 0, 0, c.width, c.height);
  return `<img class="ic-snip" alt="What the screenshot shows" src="${c.toDataURL('image/png')}">`;
}

/* ---------- inputs ---------- */
function showMsg(text, bad) { $('#ic-msg').innerHTML = text ? `<div class="warn ${bad ? 'wk-bad' : 'wk-note'}"><p>${esc(text)}</p></div>` : ''; }
function refresh() {
  $('#ic-pdf-list').innerHTML = state.pdfs.map((f, i) => `<div class="ic-file"><b>${esc(f.name)}</b><button type="button" data-rm-pdf="${i}" aria-label="Remove ${esc(f.name)}">×</button></div>`).join('');
  $('#ic-shots').innerHTML = state.shots.map((s, i) => `<div class="ic-shot"><img src="${s.url}" alt=""><span>${esc(s.name)}</span><button type="button" data-rm-shot="${i}" aria-label="Remove screenshot">×</button></div>`).join('');
  $('#ic-run').disabled = !state.pdfs.length;
}
async function addFiles(files) {
  for (const f of files) {
    if (isPdf(f)) state.pdfs.push({ name: f.name, buf: await f.arrayBuffer() });
    else if (isImage(f)) state.shots.push({ name: f.name || 'Pasted screenshot ' + (state.shots.length + 1), blob: f, url: URL.createObjectURL(f) });
  }
  $('#ic-results').hidden = true; showMsg(''); refresh();
}
wireDropZone($('#ic-pdf-drop'), $('#ic-pdf'), addFiles);
wireDropZone($('#ic-img-drop'), $('#ic-img'), addFiles);
onPageDrop('check', addFiles);
document.addEventListener('paste', (e) => {
  if (activeTool() !== 'check') return;
  const imgs = [...(e.clipboardData?.items || [])].filter((i) => i.type.startsWith('image/')).map((i, k) => {
    const f = i.getAsFile(); return new File([f], 'Pasted screenshot ' + (state.shots.length + k + 1) + '.png', { type: f.type });
  });
  if (imgs.length) { e.preventDefault(); addFiles(imgs); }
});
$('#ic-pdf-list').addEventListener('click', (e) => { const b = e.target.closest('[data-rm-pdf]'); if (b) { state.pdfs.splice(+b.dataset.rmPdf, 1); refresh(); } });
$('#ic-shots').addEventListener('click', (e) => { const b = e.target.closest('[data-rm-shot]'); if (b) { URL.revokeObjectURL(state.shots[+b.dataset.rmShot].url); state.shots.splice(+b.dataset.rmShot, 1); refresh(); } });

/* ---------- run ---------- */
const DN_SCALE = 200 / 72, SAP_SCALE = 3;
$('#ic-run').addEventListener('click', run);
async function run() {
  const btn = $('#ic-run'), prog = (t) => { $('#ic-progress').textContent = t; };
  btn.disabled = true; showMsg(''); $('#ic-results').hidden = true;
  try {
    // 1. PDF pages: text where there is text, otherwise text recognition
    const textPages = [], scans = [];
    for (const f of state.pdfs) {
      const js = await openPdf(f.buf);
      try {
        for (let p = 1; p <= js.numPages; p++) {
          prog(`Reading ${f.name}, page ${p} of ${js.numPages}…`);
          const page = await js.getPage(p);
          const tc = await page.getTextContent();
          const items = tc.items.map((i) => ({ str: i.str, x: i.transform[4], y: i.transform[5], w: i.width, h: i.height || Math.abs(i.transform[3]) }));
          const chars = items.reduce((s, i) => s + i.str.trim().length, 0);
          if (chars >= 40) { const lines = C.layoutLines(items); textPages.push({ lines, kind: C.classifyText(lines.join('\n')) }); continue; }
          const vp = page.getViewport({ scale: DN_SCALE });
          const cv = document.createElement('canvas'); cv.width = Math.round(vp.width); cv.height = Math.round(vp.height);
          const ctx = cv.getContext('2d'); ctx.fillStyle = '#fff'; ctx.fillRect(0, 0, cv.width, cv.height);
          await page.render({ canvasContext: ctx, viewport: vp }).promise;
          scans.push({ canvas: cv, name: f.name, page: p });
        }
      } finally { closePdf(js); }
    }
    for (let i = 0; i < scans.length; i++) {
      prog(`Reading scanned page ${i + 1} of ${scans.length}… (the first one takes a little longer)`);
      const out = await ocr(await greyPng(scans[i].canvas, 1), [{ name: 'txt', psm: 6 }]);
      scans[i].lines = out.txt; scans[i].kind = C.classifyText(out.txt.map((l) => l.text).join('\n'));
    }
    const poLines = textPages.filter((p) => p.kind === 'po').flatMap((p) => p.lines);
    const invLines = textPages.filter((p) => p.kind === 'invoice').flatMap((p) => p.lines);
    const po = C.parsePO(poLines);
    const inv = C.parseInvoice(invLines, po.items.map((p) => p.key));
    if (!inv.items.length) throw new Error('No invoice lines were found. The invoice pages need to be a text PDF (not a scan).');
    if (!po.items.length) showMsg('No PO was found in the PDF, so prices can\'t be checked against it.', true);
    // delivery note: scanned pages (or text pages titled delivery note)
    const dnPages = scans.filter((s) => s.kind !== 'invoice' && s.kind !== 'po').map((s) => ({ lines: s.lines, canvas: s.canvas, scale: 1 }));
    textPages.filter((p) => p.kind === 'dn').forEach((p) => dnPages.push({ lines: p.lines.map((t) => ({ text: t, box: null })), canvas: null, scale: 1 }));
    const dn = C.parseDN(dnPages, inv.items, po.items.map((p) => p.key));
    // 2. SAP screenshots
    const shots = [], imgs = [];
    for (let i = 0; i < state.shots.length; i++) {
      prog(`Reading SAP screenshot ${i + 1} of ${state.shots.length}…`);
      const img = await createImageBitmap(state.shots[i].blob);
      imgs.push(img);
      shots.push(await ocr(await greyPng(img, SAP_SCALE), [{ name: 'txt', psm: 6 }, { name: 'dig', psm: 6, whitelist: '0123456789.,' }]));
    }
    const poNo = po.poNumber || (invLines.join(' ').match(/\b(11\d{8})\b/) || [])[1] || null;
    const sap = C.parseSAP(shots, poNo);
    state.agr.full = null; state.agr.number = ''; state.agr.err = '';
    state.data = { inv, po, dn, sap, dnPages, imgs, dnScanned: scans.length > 0, poNo, text: textPages.flatMap((p) => p.lines).join('\n'), raw: { shots, dn: dnPages.map((d) => ({ lines: d.lines })) } };
    prog('');
    render();
  } catch (err) {
    prog(''); showMsg('Could not check the invoice: ' + err.message, true);
  }
  btn.disabled = !state.pdfs.length;
}

/* ---------- results ---------- */
function render() {
  const D = state.data, { inv, po, dn, sap } = D;
  const res = C.check({ inv, po, dn, sap, dnScanned: D.dnScanned });
  D.res = res;
  const sapSnip = (s) => s ? snippet(D.imgs[s.shot], s.box, SAP_SCALE) : '';
  const dnSnip = (b) => b && b.box && D.dnPages[b.page] && D.dnPages[b.page].canvas ? snippet(D.dnPages[b.page].canvas, b.box, 1, 8) : '';
  const n = res.issues.length + res.dnIssues.length + res.priceIssues.length;
  const totalOk = inv.total == null || Math.abs(inv.total - res.invSum) < 0.01;
  let h = `<div class="ic-sum">
    <span>Invoice <b>${esc(inv.invNo || '—')}</b>: ${plural(inv.items.length, 'line')}, <b>${money(res.invSum)}</b>${inv.total != null ? (totalOk ? ' (matches the invoice total)' : ` <span class="ic-tag warn">invoice total says ${money(inv.total)}</span>`) : ''}</span>
    <span>PO <b>${esc(po.poNumber || D.poNo || '—')}</b>: ${plural(po.items.length, 'line')}</span>
    <span>Delivery note: ${dn.length ? plural(dn.length, 'line') + ' read' : 'not found'}</span>
    <span>SAP: ${sap.length ? plural(sap.length, 'line') + ', <b>' + money(res.sapTotal) + '</b>' + (Math.abs(res.sapTotal - res.invSum) < 0.01 ? ' (matches the invoice)' : ` (difference ${money(C.r2(res.invSum - res.sapTotal))})`) : 'no screenshots'}</span>
  </div>`;
  h += n ? `<div class="ic-head bad">${plural(n, 'thing')} to fix</div>` : `<div class="ic-head ok">Everything matches</div>`;

  // SAP
  h += '<div class="ic-sec"><h3>SAP against the invoice' + (res.issues.length ? `<button type="button" class="ghost ic-copy" id="ic-copy">Copy table</button>` : '') + '</h3>';
  if (!sap.length) h += '<p class="hint">No SAP screenshots added.</p>';
  else if (!res.issues.length) h += `<p class="okline">All ${sap.length} SAP lines match the invoice, and every invoice line is in SAP.</p>`;
  else h += `<div class="table-wrap"><table class="results ic-table"><thead><tr><th>SAP item</th><th>Item</th><th>Invoice</th><th>SAP</th><th>What to do</th></tr></thead><tbody>` +
    res.issues.map((x) => `<tr><td>${x.sapItem ?? '—'}</td><td>${esc(itemName(x))}${x.s ? sapSnip(x.s) : ''}</td><td class="n">${esc(x.inv)}</td><td class="n">${esc(x.sap)}</td><td class="todo">${esc(x.todo)}</td></tr>`).join('') + '</tbody></table></div>';
  h += '</div>';

  // delivery note
  h += '<div class="ic-sec"><h3>Invoice against the delivery note</h3>';
  if (!dn.length) h += '<p class="hint">No delivery note was found in the PDF.</p>';
  else if (!res.dnIssues.length) h += `<p class="okline">All ${inv.items.length - res.unsureDN.length} invoice lines${res.unsureDN.length ? ' that could be read' : ''} match the delivery note quantities.</p>`;
  else h += `<div class="table-wrap"><table class="results ic-table"><thead><tr><th>Item</th><th>Invoiced</th><th>Delivered</th><th>What it means</th></tr></thead><tbody>` +
    res.dnIssues.map((x) => `<tr><td>${esc(name(x.it))}${dnSnip(x.it.dn)}</td><td class="n">${x.it.qty}</td><td class="n">${x.it.dnQty ?? '—'}</td><td class="todo">${esc(x.text)}</td></tr>`).join('') + '</tbody></table></div>';
  h += '</div>';

  // prices
  h += '<div class="ic-sec"><h3>Invoice prices against the PO</h3>';
  if (!po.items.length) h += '<p class="hint">No PO found.</p>';
  else if (!res.priceIssues.length) h += `<p class="okline">All ${inv.items.length} invoice unit prices match the PO.</p>`;
  else h += `<div class="table-wrap"><table class="results ic-table"><thead><tr><th>Item</th><th>Qty</th><th>Invoice price</th><th>PO price</th><th>Difference</th></tr></thead><tbody>` +
    res.priceIssues.map(({ it }) => `<tr><td>${esc(name(it))}</td><td class="n">${it.qty}</td><td class="n">${money(it.price)}</td><td class="n">${it.po ? money(it.po.price) : 'Not on the PO'}</td><td class="n">${it.po ? money(C.r2((it.price - it.po.price) * it.qty)) : '—'}</td></tr>`).join('') + '</tbody></table></div>';
  h += '</div>';

  // agreement rates (filled in by renderAgr)
  h += '<div class="ic-sec" id="ic-agr"></div>';

  // readings to confirm
  const confDN = res.unsureDN.map((i) => inv.items[i]);
  const confSAP = sap.filter((s) => s.unsure.length && !s.manual && !s.resolved);
  const autoSAP = sap.filter((s) => s.resolved && !s.manual);
  const sapRow = (s) => `<tr><td>SAP item ${s.sapItem ?? '?'} · ${esc(s.code)} ${esc(s.desc)} ${s.resolved ? '<span class="ic-tag">auto-corrected</span>' : '<span class="ic-tag warn">unsure</span>'}${sapSnip(s)}</td><td><input inputmode="decimal" data-sapq="${sap.indexOf(s)}" value="${s.qty ?? ''}" aria-label="Quantity"></td><td><input inputmode="decimal" data-sapa="${sap.indexOf(s)}" value="${s.amount ?? ''}" aria-label="Amount"></td></tr>`;
  if (confDN.length || confSAP.length || autoSAP.length) {
    h += `<div class="ic-sec ic-conf"><h3>Readings to confirm</h3>`;
    if (confDN.length || confSAP.length) h += `<p class="hint">These were hard to read on the scan or screenshot. Check each against the picture, correct it if needed, then re-check.</p>`;
    if (confDN.length) h += `<div class="table-wrap"><table class="results ic-table"><thead><tr><th>Delivery note line</th><th>Invoiced</th><th>Delivered</th></tr></thead><tbody>` +
      confDN.map((it) => `<tr><td>${esc(name(it))}${dnSnip(it.dn) || '<div class="hint">Not found on the delivery note scan</div>'}</td><td class="n">${it.qty}</td><td><input inputmode="decimal" data-dnfix="${inv.items.indexOf(it)}" value="${it.dnQty ?? ''}" aria-label="Delivered quantity"></td></tr>`).join('') + '</tbody></table></div>';
    if (confSAP.length) h += `<div class="table-wrap" style="margin-top:12px"><table class="results ic-table"><thead><tr><th>SAP line</th><th>Quantity</th><th>Amount</th></tr></thead><tbody>` + confSAP.map(sapRow).join('') + '</tbody></table></div>';
    if (autoSAP.length) h += `<details class="wk-box"><summary>${plural(autoSAP.length, 'SAP reading')} auto-corrected using the invoice (open to check)</summary><p class="hint">The two readings of these lines disagreed; the one that matches the invoice amount was used. Look at the picture if you want to be sure.</p><div class="table-wrap"><table class="results ic-table"><thead><tr><th>SAP line</th><th>Quantity</th><th>Amount</th></tr></thead><tbody>` + autoSAP.map(sapRow).join('') + '</tbody></table></div></details>';
    h += `<div class="ic-actions"><button type="button" class="primary" id="ic-recheck">Re-check with these values</button></div></div>`;
  }
  $('#ic-out').innerHTML = h;
  renderAgr(); initAgr();
  $('#ic-summary').innerHTML = '';
  $('#ic-results').hidden = false;
  $('#ic-results').scrollIntoView({ behavior: 'smooth', block: 'start' });
}
const name = (it) => (it.key ? it.key + ' ' : '') + it.desc;
const itemName = (x) => x.it ? name(x.it) : (x.s ? x.s.code + ' ' + x.s.desc : '');

$('#ic-out').addEventListener('click', async (e) => {
  if (e.target.id === 'ic-recheck') {
    const D = state.data;
    $$('[data-dnfix]').forEach((i) => {
      const v = C.num(i.value); const idx = +i.dataset.dnfix; if (v == null) return;
      let b = D.dn.find((x) => x.inv === idx);
      if (!b) { b = { inv: idx, readings: [], page: null, box: null }; D.dn.push(b); }
      b.manual = v;
    });
    $$('[data-sapq]').forEach((i) => { const s = D.sap[+i.dataset.sapq]; const q = C.num(i.value); if (q != null) { s.qty = q; s.manual = true; s.unsure = []; } });
    $$('[data-sapa]').forEach((i) => { const s = D.sap[+i.dataset.sapa]; const a = C.num(i.value); if (a != null) { s.amount = a; s.manual = true; s.unsure = []; } });
    render();
  }
  if (e.target.id === 'ic-copy') {
    const rows = [['SAP item', 'Item', 'Invoice', 'SAP', 'What to do']].concat(state.data.res.issues.map((x) => [x.sapItem ?? '—', itemName(x), x.inv, x.sap, x.todo]));
    try { await navigator.clipboard.writeText(rows.map((r) => r.join('\t')).join('\n')); e.target.textContent = 'Copied'; setTimeout(() => (e.target.textContent = 'Copy table'), 1500); }
    catch { e.target.textContent = 'Copy failed'; }
  }
});
/* ---------- invoice prices against the agreement's Annex rates ---------- */
const A = state.agr;
async function initAgr() {
  if (!A.list) {
    const { list, state: st } = await fetchAgreements();
    A.list = list; A.listState = st;
  }
  if (!A.number && !A.full && state.data) {
    const found = findAgrNumbers(state.data.text).map((n) => A.list.find((a) => agrId(a.number) === agrId(n))).filter(Boolean);
    if (found.length) return loadAgr(found[0].number, 'found on the invoice or PO');
    // otherwise try this vendor's rate contracts and take the one whose Annex matches the most invoice lines
    const g = vendorGuesses();
    if (g.length) {
      A.loading = true; A.number = ''; renderAgr();
      let best = null;
      for (const a of g.slice(0, 12)) {
        try {
          const r = await fetch('/agreements/api/agreements?id=' + encodeURIComponent(a.number), { credentials: 'same-origin' });
          if (!r.ok) continue;
          const full = (await r.json()).agreement;
          const n = matchRates(invLines(), full.rates || []).filter((x) => x.rate).length;
          if (!best || n > best.n) best = { full, n };
        } catch { /* ignore */ }
      }
      A.loading = false;
      const total = state.data.inv.items.length;
      if (best && best.n >= Math.max(2, total * 0.3)) { A.full = best.full; A.number = best.full.number; A.why = `picked because ${best.n} of ${total} invoice lines match its Annex`; }
    }
  }
  renderAgr();
}
async function loadAgr(number, why = '') {
  A.number = number; A.loading = true; A.err = ''; A.why = why; renderAgr();
  try {
    const r = await fetch('/agreements/api/agreements?id=' + encodeURIComponent(number), { credentials: 'same-origin' });
    if (r.status === 401) { A.listState = 'locked'; throw new Error('locked'); }
    if (!r.ok) throw new Error('Could not load ' + number);
    A.full = (await r.json()).agreement;
  } catch (e) { A.full = null; A.err = e.message === 'locked' ? '' : e.message; }
  A.loading = false; renderAgr();
}
const invLines = () => state.data.inv.items.map((it) => ({ key: it.key, itemNo: it.itemNo, desc: it.desc, poDesc: it.po?.desc, poCode: it.po?.code, qty: it.qty, price: it.price, it }));
// Rate contracts whose vendor's name appears in the invoice text (most rates first).
function vendorGuesses() {
  if (!state.data || !A.list) return [];
  const t = state.data.text.toUpperCase();
  return A.list.filter((a) => a.type === 'rate' && a.rateCount && agrStatus(a.end)?.state !== 'ended' && !/AMD/i.test(a.number))
    .filter((a) => { const w = String(a.vendor).toUpperCase().replace(/[^A-Z0-9 &]/g, ' ').split(/\s+/).filter((x) => x.length >= 4 && !/^(PRIVATE|LIMITED|MALDIVES|COMPANY|TRADING|PVT|LTD)$/.test(x))[0]; return w && t.includes(w); })
    .sort((x, y) => (y.rateCount || 0) - (x.rateCount || 0));
}
function renderAgr() {
  const box = document.getElementById('ic-agr'); if (!box) return;
  let h = '<h3>Invoice prices against the agreement rates</h3>';
  if (A.listState === 'locked' && !A.full) {
    box.innerHTML = h + '<p class="hint">Agreement rates are private. <a href="/agreements/">Unlock the Agreements tab</a> once on this device, then check the invoice again.</p>'; return;
  }
  const picker = `<div class="ic-agrpick"><input type="search" id="ic-agrq" placeholder="Agreement number or vendor, e.g. 2025/51" value="${esc(A.q)}" autocomplete="off" aria-label="Agreement"><div class="ic-agrhits" id="ic-agrhits"></div></div>`;
  if (!A.full) {
    const g = vendorGuesses();
    h += A.loading ? `<p class="hint">${A.number ? 'Loading ' + esc(A.number) : 'Looking for the matching rate contract'}…</p>` : `<p class="hint">${A.err ? esc(A.err) + '. ' : ''}Pick the agreement this invoice is under to compare each price with the agreed Annex rate.</p>`;
    if (g.length) h += `<div class="ic-agrsug"><span class="hint">Rate contracts for this vendor:</span> ${g.slice(0, 8).map((a) => `<button type="button" class="ag-fchip" data-agr="${esc(a.number)}">${esc(a.number)}${a.title ? ` <span>${esc(a.title.slice(0, 40))}</span>` : ''}</button>`).join('')}</div>`;
    box.innerHTML = h + picker; return;
  }
  const a = A.full, D = state.data;
  h += `<p class="ic-agrhead"><b>${esc(a.number)}</b> · ${esc(a.vendor)}${a.title ? ' — ' + esc(a.title) : ''}${A.why ? ` <span class="hint">(${esc(A.why)})</span>` : ''} <button type="button" class="linkish" id="ic-agrchange">Change</button> <a class="linkish" href="/agreements/#${encodeURIComponent(a.number)}" target="_blank" rel="noopener">Open</a></p>`;
  const st = agrStatus(a.end);
  if (st?.state === 'ended') h += `<p class="ic-tag warn">This agreement ended on ${esc(a.end.split('-').reverse().join('.'))}.</p>`;
  if (!a.rates?.length) { box.innerHTML = h + '<p class="hint">This agreement has no Annex rates recorded.</p>'; return; }
  const res = matchRates(invLines(), a.rates);
  const above = res.filter((x) => x.rate && x.line.price - x.rate.rate >= 0.005);
  const none = res.filter((x) => !x.rate);
  const over = C.r2(above.reduce((t, x) => t + (x.line.price - x.rate.rate) * x.line.qty, 0));
  const matched = res.length - none.length;
  h += !matched ? `<p class="ic-tag warn">None of the invoice lines match this agreement's Annex. Is it the right agreement?</p>`
    : above.length ? `<div class="ic-head bad">${plural(above.length, 'line')} priced above the agreed rate · ${money(over)} over in total</div>`
    : `<p class="okline">No invoice price is above the agreed rate (${matched} of ${res.length} lines matched${none.length ? '; the rest are listed below' : ''}).</p>`;
  const row = (x) => {
    const d = x.rate ? C.r2(x.line.price - x.rate.rate) : null;
    const cls = d == null ? '' : d >= 0.005 ? ' class="ic-over"' : '';
    return `<tr${cls}><td>${esc(name(x.line.it))}</td><td class="n">${x.line.qty}</td><td class="n">${money(x.line.price)}</td><td class="n">${x.rate ? money(x.rate.rate) + (x.rate.currency && x.rate.currency !== 'MVR' ? ' ' + esc(x.rate.currency) : '') : '—'}</td><td>${x.rate ? esc(x.rate.item) + ` <span class="ic-tag${x.how === 'name' ? ' warn' : ''}">${x.how === 'code' ? 'matched by code' : 'matched by name: check'}</span>${x.rate.check ? ' <span class="ic-tag warn">Annex rate hard to read: check the paper copy</span>' : ''}` : '<span class="hint">No matching Annex line</span>'}</td><td class="n">${d == null ? '—' : d >= 0.005 ? '+' + money(d) + ' × ' + x.line.qty + ' = ' + money(C.r2(d * x.line.qty)) : d <= -0.005 ? money(d) : 'same'}</td></tr>`;
  };
  const head = '<thead><tr><th>Invoice line</th><th>Qty</th><th>Invoice price</th><th>Agreed rate</th><th>Annex line</th><th>Difference</th></tr></thead>';
  const order = [...above, ...res.filter((x) => x.rate && !above.includes(x))];
  if (order.length) h += `<div class="table-wrap"><table class="results ic-table">${head}<tbody>${order.map(row).join('')}</tbody></table></div>`;
  if (none.length) h += `<details class="wk-box"${order.length ? '' : ' open'}><summary>${plural(none.length, 'line')} not found in the Annex (look these up on the agreement)</summary><div class="table-wrap"><table class="results ic-table">${head}<tbody>${none.map(row).join('')}</tbody></table></div></details>`;
  box.innerHTML = h;
}
$('#ic-out').addEventListener('input', (e) => {
  if (e.target.id !== 'ic-agrq') return;
  A.q = e.target.value;
  const hits = A.q.trim() ? searchAgreements(A.list || [], A.q, 8) : [];
  $('#ic-agrhits').innerHTML = hits.map((a) => `<button type="button" data-agr="${esc(a.number)}"><b>${esc(a.number)}</b> ${esc(a.vendor)}${a.title ? ' — ' + esc(a.title) : ''}${a.rateCount ? ` <span class="hint">${a.rateCount} rates</span>` : ''}</button>`).join('');
});
$('#ic-out').addEventListener('click', (e) => {
  const b = e.target.closest('[data-agr]'); if (b) { A.q = ''; loadAgr(b.dataset.agr); return; }
  if (e.target.id === 'ic-agrchange') { A.full = null; A.number = ''; A.why = ''; renderAgr(); document.getElementById('ic-agrq')?.focus(); }
});
refresh();
