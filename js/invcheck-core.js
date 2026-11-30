// Invoice check — pure logic (no DOM). Reads invoice / PO text lines, delivery note and SAP text-recognition
// lines, matches everything by product code and reports what doesn't agree.

/* ---------- small helpers ---------- */
export const num = (s) => { const v = parseFloat(String(s).replace(/[^\d.\-]/g, '')); return isFinite(v) ? v : null; };
export const r2 = (x) => Math.round((x + Number.EPSILON) * 100) / 100;
export const normCode = (s) => String(s || '').toUpperCase().replace(/[^A-Z0-9]/g, '');
// letters that text recognition confuses with digits, mapped to one shape so "4T8130" ≈ "418130" ≈ "478130"
const SHAPE = { O: '0', Q: '0', D: '0', U: '0', I: '1', L: '1', T: '1', Z: '2', J: '3', A: '4', S: '5', G: '6', B: '8' };
export const shapeKey = (s) => normCode(s).replace(/[A-Z]/g, (c) => SHAPE[c] || c);
export function lev(a, b) {
  if (a === b) return 0; const m = a.length, n = b.length; if (!m) return n; if (!n) return m;
  let prev = Array.from({ length: n + 1 }, (_, i) => i);
  for (let i = 1; i <= m; i++) {
    const cur = [i];
    for (let j = 1; j <= n; j++) cur[j] = Math.min(prev[j] + 1, cur[j - 1] + 1, prev[j - 1] + (a[i - 1] === b[j - 1] ? 0 : 1));
    prev = cur;
  }
  return prev[n];
}
const words = (s) => new Set(String(s || '').toUpperCase().replace(/[^A-Z0-9 ]/g, ' ').split(/\s+/).filter((w) => w.length > 2 && !/^\d+$/.test(w)));
const overlap = (a, b) => { const A = words(a), B = words(b); if (!A.size || !B.size) return 0; let k = 0; for (const w of A) if (B.has(w)) k++; return k / Math.min(A.size, B.size); };
const MONEY = /^-?[\d,]*\d\.\d{2}$/;

/* ---------- layout lines from PDF text items ---------- */
// items: [{str, x, y, w, h}] in PDF units (y up). Returns lines of text with gaps as runs of spaces.
export function layoutLines(items) {
  const its = items.filter((i) => i.str && i.str.trim()).sort((a, b) => b.y - a.y || a.x - b.x);
  const rows = [];
  for (const it of its) {
    const tol = Math.max(2, (it.h || 8) * 0.45);
    let row = rows.find((r) => Math.abs(r.y - it.y) <= tol);
    if (!row) { row = { y: it.y, items: [] }; rows.push(row); }
    row.items.push(it);
  }
  rows.sort((a, b) => b.y - a.y);
  return rows.map((r) => {
    r.items.sort((a, b) => a.x - b.x);
    let s = '', end = null;
    for (const it of r.items) {
      const cw = it.str.length ? (it.w || it.str.length * 5) / it.str.length : 5;
      if (end !== null) { const gap = it.x - end; s += gap > cw * 1.5 ? '   ' : gap > cw * 0.15 ? ' ' : ''; }
      s += it.str; end = it.x + (it.w || it.str.length * cw);
    }
    return s.replace(/\s+$/, '');
  });
}

/* ---------- page classification ---------- */
export function classifyText(text) {
  const t = text.toUpperCase();
  if (/PURCHASE\s*\/?\s*(SERVICE\s+)?ORDER/.test(t) && /PO\s+NO/.test(t)) return 'po';
  if (/DELIVERY NOTE|DELIVERY ORDER|PACKING LIST/.test(t) && !/TAX INVOICE/.test(t)) return 'dn';
  if (/INVOICE/.test(t)) return 'invoice';
  return 'other';
}

/* ---------- PO (IGMH purchase / service order) ---------- */
export function parsePO(lines) {
  const out = { items: [], poNumber: null, total: null };
  for (const ln of lines) {
    const mNo = ln.match(/PO\s*No\s*[:.]?\s*(\d{6,})/i); if (mNo && !out.poNumber) out.poNumber = mNo[1];
    const m = ln.trim().match(/^(\d{1,4})\s+(\S+)\s+(.*?)\s+([\d,]+\.\d{2})\s*([A-Za-z]{1,5})\s+([\d,]+\.\d{2})\s+([\d,]+\.\d{2})$/);
    if (m) out.items.push({ no: +m[1], code: m[2], key: normCode(m[2]), desc: m[3].trim(), qty: num(m[4]), uom: m[5], price: num(m[6]), amount: num(m[7]) });
    else if (/^\s*[\d,]+\.\d{2}\s*$/.test(ln) && out.items.length) out.total = num(ln);
  }
  return out;
}

/* ---------- invoice ---------- */
const CODE_RE = /\b(\d[A-Z]\d{2}-?\d{2}|\d{10})\b/;
export function parseInvoice(lines, poKeys) {
  const items = []; let cur = null, total = null, invNo = null, dnNo = null;
  const close = () => { if (!cur) return; findCode(cur, poKeys); items.push(cur); cur = null; };
  for (const raw of lines) {
    const ln = raw.replace(/\s+$/, '');
    const mi = ln.match(/INV(?:OICE)?\s*(?:NUMBER|NO)\.?\s*[:.]?\s*(\S+)/i); if (mi && !invNo) invNo = mi[1];
    const mp = ln.match(/PACKING\s*SLIP\s*[:.]?\s*(\S+)/i); if (mp && !dnNo) dnNo = mp[1];
    // Medtech layout: ITEM NO  DESCRIPTION  QTY UOM  UNIT PRICE  DISCOUNT  SALES TAX  EXT. PRICE
    const m = ln.match(/^\s*(\d{6,10})\s+(.*?)\s{2,}(\d+(?:\.\d+)?)\s+([A-Za-z]+)\s+([\d,]+\.\d{2})\s+([\d,]+\.\d{2})\s+([\d,]+\.\d{2})\s+([\d,]+\.\d{2})\s*$/);
    if (m) {
      close();
      cur = { itemNo: m[1], desc: m[2].trim(), qty: num(m[3]), uom: m[4], price: num(m[5]), amount: num(m[8]), block: ln, batches: [] };
      continue;
    }
    // generic layout: a line holding qty, unit price and amount with qty × price = amount
    const g = !m && genericItem(ln);
    if (g) { close(); cur = { ...g, block: ln, batches: [] }; continue; }
    if (/SUB\s*TOTAL|TOTAL\s+(DUE|AMOUNT)|^\s*MVR\s+[\d,]+\.\d{2}/i.test(ln)) {
      const ms = ln.match(/[\d,]+\.\d{2}/g); if (ms) total = num(ms[ms.length - 1]);
      close(); continue;
    }
    if (cur) {
      if (/^\s*(ITEM NO|TAX INVOICE|BILLING ADDRESS)/i.test(ln)) { close(); continue; }
      cur.block += '\n' + ln;
      const b = ln.match(/Quantity:\s*([\d.]+)\s*BATCH:\s*(\S+)/i); if (b) cur.batches.push({ qty: num(b[1]), batch: b[2] });
    }
  }
  close();
  return { items, total, invNo, dnNo };
}
function genericItem(ln) {
  const toks = ln.trim().split(/\s+/);
  const nums = toks.map((t, i) => ({ i, v: /^-?[\d,]+(\.\d+)?$/.test(t) ? num(t) : null })).filter((x) => x.v !== null);
  if (nums.length < 3) return null;
  for (let a = nums.length - 1; a >= 2; a--) for (let p = a - 1; p >= 1; p--) for (let q = p - 1; q >= 0; q--) {
    const Q = nums[q].v, P = nums[p].v, A = nums[a].v;
    if (Q > 0 && Q < 100000 && P > 0 && A > 0 && Math.abs(Q * P - A) < 0.02 && /\./.test(toks[nums[a].i])) {
      return { itemNo: null, desc: toks.slice(0, nums[q].i).join(' '), qty: Q, uom: '', price: P, amount: A };
    }
  }
  return null;
}
function findCode(it, poKeys) {
  const blockKey = normCode(it.block);
  if (poKeys && poKeys.length) {
    let best = null;
    for (const k of poKeys) if (k.length >= 5 && blockKey.includes(k) && (!best || k.length > best.length)) best = k;
    if (best) { it.key = best; return; }
  }
  const m = it.block.match(CODE_RE) || it.block.replace(/\n/g, ' ').match(/\b(\d[A-Z]\d{2}-\d{2})\b/);
  it.key = m ? normCode(m[1]) : null;
}

/* ---------- text-recognition lines (from the OCR worker: [{text, box:[x0,y0,x1,y1]}]) ---------- */
const fixDigits = (s) => s.replace(/[lLI|i!\]\[]/g, '1').replace(/[Oo]/g, '0').replace(/[S$§]/g, '5').replace(/[B]/g, '8').replace(/[Zz]/g, '2').replace(/[€éèêb]/g, '6');
const toAmount = (s) => { const t = fixDigits(s).replace(/[^\d.,]/g, ''); return MONEY.test(t) ? num(t) : null; };

/* SAP screenshot rows: Item | Amount | Quantity | OUn | ... | Purchase order | Item | PO Text */
export function parseSAP(shots, poNumber) {
  const rows = [];
  shots.forEach((shot, si) => {
    const dig = shot.dig || [];
    for (const ln of shot.txt) {
      const t = ln.text;
      let pm = poNumber ? t.indexOf(poNumber) : -1, pl = poNumber ? poNumber.length : 0;
      if (pm < 0 && poNumber) {     // PO number misread on this row ("116€269631"): find the closest 10-character token
        const tk = t.split(' '); let pos = 0;
        for (const w of tk) { if (w.length >= 9 && w.length <= 11 && lev(fixDigits(w), poNumber) <= 2) { pm = t.indexOf(w, pos); pl = w.length; break; } pos += w.length + 1; }
      }
      const m = pm >= 0 ? [null, t.slice(0, pm), t.slice(pm + pl)] : t.match(/^(.*?)\b\d{10}\b(.*)$/);
      if (!m) continue;
      const pre = m[1], post = m[2].trim();
      const pt = post.match(/^(\S+)\s+(\S+)\s*(.*)$/);
      if (!pt) continue;
      const poItem = num(fixDigits(pt[1])); const code = pt[2]; const desc = pt[3].replace(/[|\]\[;:,.\s]+$/, '');
      // prefix: item, amount, qty + unit
      const preTok = pre.replace(/[|'"‘’°`]/g, ' ').trim().split(/\s+/).filter(Boolean);
      const amtIdx = preTok.findIndex((x) => /\d\.\d{2}$/.test(x));
      if (amtIdx < 0) continue;
      let amtStr = preTok[amtIdx];
      if (amtIdx > 0 && /,$/.test(preTok[amtIdx - 1])) amtStr = preTok[amtIdx - 1] + amtStr;          // "33, 900.00"
      const amount = toAmount(amtStr);
      const itemTok = preTok.slice(0, amtIdx).filter((x) => !/,$/.test(x)).map((x) => fixDigits(x).replace(/\D/g, '')).filter(Boolean);
      const sapItem = itemTok.length ? +itemTok[itemTok.length - 1] : null;
      const after = preTok.slice(amtIdx + 1).join(' ');
      const qm = after.match(/([^\s]{0,4}?)\s*E\s?A\b/i) || after.match(/^(\S+)/);
      let qty = qm ? num(fixDigits(qm[1]).replace(/C/g, '0').replace(/\D/g, '')) : null;
      const qtyNoisy = !!qm && /[^\d]/.test(qm[1]);
      // the digits-only pass for the same row (same height on the screenshot)
      const d = dig.find((x) => overlapY(x.box, ln.box) > 0.5);
      let dAmount = null, dQty = null, dItem = null;
      if (d) {
        const dt = d.text.replace(/\s+/g, ' ').trim();
        const dm = poNumber ? dt.match(new RegExp('^(?:(\\d{1,4})\\s+)?(\\d{1,3}(?:,\\d{3})*\\.\\d{2})\\s*(\\d*)\\s*' + poNumber)) : null;
        if (dm) { dItem = dm[1] ? +dm[1] : null; dAmount = num(dm[2]); dQty = dm[3] ? +dm[3] : null; }
      }
      const unsure = [];
      let finalAmount = dAmount ?? amount;
      if (dAmount != null && amount != null && Math.abs(dAmount - amount) > 0.005) unsure.push('amount');
      if (finalAmount == null) unsure.push('amount');
      let finalQty = qty;
      if (dQty != null && qty != null && dQty !== qty) { unsure.push('qty'); }
      if (finalQty == null) { finalQty = dQty; if (finalQty == null) unsure.push('qty'); }
      else if (qtyNoisy && dQty == null && !unsure.includes('qty')) unsure.push('qty');
      rows.push({ shot: si, box: ln.box, sapItem: dItem ?? sapItem, readItem: [sapItem, dItem], amount: finalAmount, qty: finalQty, poItem, code, desc, unsure, alt: { amount, dAmount, qty, dQty } });
    }
  });
  // SAP item numbers run consecutively on a screenshot: use the run to correct a misread row number
  for (let si = 0; si < shots.length; si++) {
    const rs = rows.filter((r) => r.shot === si).sort((a, b) => a.box[1] - b.box[1]);
    if (rs.length < 2) continue;
    // row position from its height on the screenshot (so a row that couldn't be read doesn't shift the rest)
    const mid = (r) => (r.box[1] + r.box[3]) / 2;
    const gaps = rs.slice(1).map((r, i) => mid(r) - mid(rs[i])).filter((g) => g > 0).sort((a, b) => a - b);
    const med = gaps[Math.floor(gaps.length / 2)];
    const steps = gaps.filter((g) => g < med * 1.5); const pitch = steps.reduce((a, b) => a + b, 0) / steps.length;
    const k = rs.map((r) => Math.round((mid(r) - mid(rs[0])) / pitch));
    const votes = new Map();
    rs.forEach((r, i) => r.readItem.forEach((n) => { if (n != null) { const st = n - k[i]; votes.set(st, (votes.get(st) || 0) + 1); } }));
    let best = null, bv = 0; for (const [st, v] of votes) if (v > bv) { bv = v; best = st; }
    if (best != null && bv >= Math.max(2, rs.length * 0.5)) rs.forEach((r, i) => { r.sapItem = best + k[i]; });
  }
  // one row per SAP item number (screenshots may overlap)
  const by = new Map();
  for (const r of rows) { const k = r.sapItem ?? ('?' + by.size); if (!by.has(k) || by.get(k).unsure.length > r.unsure.length) by.set(k, r); }
  return [...by.values()].sort((a, b) => (a.sapItem ?? 1e9) - (b.sapItem ?? 1e9));
}
function overlapY(a, b) { const top = Math.max(a[1], b[1]), bot = Math.min(a[3], b[3]); return bot <= top ? 0 : (bot - top) / Math.min(a[3] - a[1], b[3] - b[1]); }

/* Delivery note: one block per item, starting with the supplier item number or a known product code */
export function parseDN(pages, invItems, poKeys) {
  const itemNos = new Map(); invItems.forEach((it, i) => { if (it.itemNo) itemNos.set(it.itemNo.slice(-7), i); });
  const keys = [...new Set(invItems.map((x) => x.key).filter(Boolean).concat(poKeys || []))];
  const blocks = [];
  pages.forEach((pg, pi) => {
    for (const ln of pg.lines) {
      const t = ln.text.trim();
      const first = t.split(/\s+/)[0] || '';
      const digits = fixDigits(first.replace(/^[({\[]/, '1')).replace(/\D/g, '');
      let start = null;
      if (digits.length >= 7 && digits.length <= 9 && itemNos.size) {
        const k = digits.slice(-7);
        if (itemNos.has(k)) start = { inv: itemNos.get(k), itemNo: digits };
        else {   // one digit misread: accept the single closest item number
          let best = null, tie = false;
          for (const [n, i] of itemNos) if (lev(n, k) === 1) { if (best) tie = true; best = i; }
          if (best != null && !tie) start = { inv: best, itemNo: digits, fuzzy: true };
        }
      }
      if (start) { blocks.push({ ...start, page: pi, lines: [ln], box: ln.box.slice() }); continue; }
      const b = blocks[blocks.length - 1];
      if (b && b.page === pi && b.lines.length < 8) { b.lines.push(ln); b.box[3] = Math.max(b.box[3], ln.box[3]); }
    }
  });
  // invoice lines whose item number couldn't be read: find their product code (printed under the description)
  if (blocks.length) {
    const have = new Set(blocks.map((b) => b.inv));
    invItems.forEach((it, i) => {
      if (have.has(i) || !it.key || it.key.length < 5) return;
      pages.forEach((pg, pi) => pg.lines.forEach((ln, li) => {
        if (have.has(i) || !normCode(ln.text).includes(it.key)) return;
        let si = li; for (let k = li - 1; k >= Math.max(0, li - 3); k--) if (/[QG]\s?[TtIi1l][YyVv]/.test(pg.lines[k].text)) { si = k; break; }
        const start = pg.lines[si];
        blocks.push({ inv: i, page: pi, lines: pg.lines.slice(si, li + 1), box: [Math.min(start.box[0], ln.box[0]), start.box[1], Math.max(start.box[2], ln.box[2]), ln.box[3]], byCode: true });
        have.add(i);
      }));
    });
  }
  // without supplier item numbers: start a block on every line that holds a known product code
  if (!blocks.length) pages.forEach((pg, pi) => pg.lines.forEach((ln) => {
    const k = keys.find((c) => c.length >= 5 && normCode(ln.text).includes(c));
    if (k) blocks.push({ inv: invItems.findIndex((x) => x.key === k), page: pi, lines: [ln], box: ln.box.slice() });
  }));
  return blocks.map((b) => {
    const text = b.lines.map((l) => l.text).join('\n');
    const per = [...text.matchAll(/\b[QG]\s?[TtIi1l][YyVv]\s*[:;.,-]*\s*([\dOo]+[.,]?\d*)/g)].map((m) => qtyNum(m[1])).filter((v) => v != null);
    const sum = per.length ? r2(per.reduce((s, v) => s + v, 0)) : null;
    const rc = b.lines[0].text.match(/([\dOo]+[.,]\d{2})\s*\W{0,3}\s*(KIT|PACK|EA|PCS|BOX|BTL|UNIT|SET|VIAL|ROLL|CTN)\b/i);
    const right = rc ? qtyNum(rc[1]) : null;
    if (b.inv == null || b.inv < 0) {
      const k = keys.find((c) => c.length >= 5 && normCode(text).includes(c));
      if (k) b.inv = invItems.findIndex((x) => x.key === k);
    }
    return { inv: b.inv, page: b.page, box: b.box, readings: [sum, right].filter((v) => v != null), sum, right, text, byCode: !!b.byCode };
  });
}
function qtyNum(s) {
  const t = fixDigits(s).replace(/,/g, '.');
  let v = num(t);
  if (v == null) return null;
  if (!/\./.test(t) && v >= 100 && /00$/.test(t)) v = v / 100;      // "500" read for "5.00"
  return v;
}

/* ---------- matching & checks ---------- */
export function bestCode(code, keys, maxDist = 1) {
  const k = normCode(code); if (!k) return null;
  if (keys.includes(k)) return k;
  const s = shapeKey(k); let best = null, bd = 99, tie = false;
  for (const c of keys) {
    const d = lev(s, shapeKey(c));
    if (d < bd) { bd = d; best = c; tie = false; } else if (d === bd) tie = true;
  }
  return bd <= maxDist && !tie ? best : null;
}

export function check({ inv, po, dn, sap, dnScanned = true }) {
  const poBy = new Map(po.items.map((p) => [p.key, p]));
  const poKeys = [...poBy.keys()];
  const invKeys = inv.items.map((x) => x.key).filter(Boolean);
  inv.items.forEach((it) => { it.po = it.key ? (poBy.get(it.key) || poBy.get(bestCode(it.key, poKeys))) : null; });

  // delivery note quantity per invoice line
  const dnFor = new Map();
  for (const b of dn) if (b.inv != null && b.inv >= 0) {
    const prev = dnFor.get(b.inv);
    if (!prev) dnFor.set(b.inv, b);
  }
  const issues = [], dnIssues = [], unsureDN = [];
  inv.items.forEach((it, i) => {
    const b = dnFor.get(i);
    it.dn = b || null;
    if (!b) { it.dnQty = null; return; }
    let q = null, sure = false;
    if (b.manual != null) { q = b.manual; sure = true; }
    else if (b.readings.length === 2 && b.readings[0] === b.readings[1]) { q = b.readings[0]; sure = true; }
    else if (b.sum != null && b.sum === it.qty) { q = b.sum; sure = true; }       // per-batch "QTY:" values read reliably
    else if (b.readings.includes(it.qty)) { q = it.qty; sure = b.readings.length === 1 ? true : 'likely'; }
    else if (b.readings.length) { q = b.readings[b.readings.length - 1]; sure = false; }
    it.dnQty = q; it.dnSure = sure;
    if (sure !== true) unsureDN.push(i);
  });

  // 1. invoice against delivery note
  inv.items.forEach((it, i) => {
    const po1 = it.po;
    const priceOk = po1 ? Math.abs(it.price - po1.price) < 0.005 : null;
    const priceNote = po1 ? (priceOk ? 'Unit price ' + money(it.price) + ' matches the PO.' : 'Unit price ' + money(it.price) + ' does NOT match the PO (' + money(po1.price) + ').') : 'Not on the PO.';
    if (dn.length && it.dn == null) { if (dnScanned) unsureDN.includes(i) || unsureDN.push(i); else dnIssues.push({ i, kind: 'notOnDN', it, text: 'On the invoice but not found on the delivery note. ' + priceNote }); }
    else if (it.dnQty != null && it.dnQty !== it.qty && it.dnSure === true) {
      if (it.qty > it.dnQty) dnIssues.push({ i, kind: 'moreInvoiced', it, text: 'Invoiced ' + it.qty + ', delivered ' + it.dnQty + ': reduce by ' + r2(it.qty - it.dnQty) + ' (' + money(r2((it.qty - it.dnQty) * it.price)) + '). ' + priceNote });
      else dnIssues.push({ i, kind: 'lessInvoiced', it, text: 'Invoiced ' + it.qty + ', delivered ' + it.dnQty + '. ' + priceNote });
    }
  });
  // 2. invoice unit price against PO
  const priceIssues = inv.items.map((it, i) => ({ i, it })).filter(({ it }) => !it.po || Math.abs(it.price - it.po.price) >= 0.005);

  // 3. SAP against invoice
  const used = new Set();
  const cand = [];
  sap.forEach((s, si) => inv.items.forEach((it, ii) => {
    if (!it.key) return;
    const sk = normCode(s.manualCode || s.code), d = lev(shapeKey(sk), shapeKey(it.key));
    let score = 0;
    if (sk === it.key) score += 10; else if (d <= 1) score += 7; else if (d <= 2) score += 3;
    if (s.amount != null && Math.abs(s.amount - it.amount) < 0.005) score += 4;
    if (s.qty === it.qty) score += 1;
    score += 3 * overlap(s.desc, it.desc + ' ' + (it.po ? it.po.desc : ''));
    if (score >= 6) cand.push({ si, ii, score });
  }));
  cand.sort((a, b) => b.score - a.score);
  const sapTo = new Map(), invTo = new Map();
  for (const c of cand) if (!sapTo.has(c.si) && !invTo.has(c.ii)) { sapTo.set(c.si, c.ii); invTo.set(c.ii, c.si); }

  sap.forEach((s, si) => {      // two readings disagree: take the one that agrees with the invoice, keep it marked
    const ii = sapTo.get(si); if (ii == null || !s.unsure.length || s.manual) return;
    const it = inv.items[ii];
    const qs = [s.qty, s.alt.qty, s.alt.dQty].filter((v) => v != null), as = [s.amount, s.alt.amount, s.alt.dAmount].filter((v) => v != null);
    const amtOk = as.some((a) => Math.abs(a - it.amount) < 0.005);
    if (amtOk && (qs.includes(it.qty) || (s.unsure.includes('qty') && !s.unsure.includes('amount')))) { s.qty = it.qty; s.amount = it.amount; s.resolved = true; }
  });
  inv.items.forEach((it, ii) => {
    if (!invTo.has(ii)) issues.push({ kind: 'missing', sapItem: null, it, inv: it.qty + ' × ' + money(it.price), sap: 'Missing', todo: 'Add it: ' + it.qty + ' × ' + money(it.po ? it.po.price : it.price) + (it.po ? '' : ' (not on the PO)') });
  });
  sap.forEach((s, si) => {
    const ii = sapTo.get(si);
    if (ii == null) { issues.push({ kind: 'extra', sapItem: s.sapItem, s, it: null, inv: 'Not on invoice', sap: (s.qty ?? '?') + ' × ' + money(s.amount != null && s.qty ? s.amount / s.qty : null), todo: 'Not on the invoice: check or remove' }); return; }
    const it = inv.items[ii]; s.inv = ii;
    const pp = it.po ? it.po.price : it.price;
    const unit = s.amount != null && s.qty ? s.amount / s.qty : null;
    const shouldQty = it.dnQty != null && it.dnQty < it.qty ? it.dnQty : it.qty;
    if (s.qty !== shouldQty) issues.push({ kind: 'qty', sapItem: s.sapItem, s, it, inv: it.qty + ' × ' + money(it.price) + (shouldQty !== it.qty ? ' (delivered ' + shouldQty + ')' : ''), sap: (s.qty ?? '?') + ' unit' + (s.qty === 1 ? '' : 's') + ', ' + money(s.amount), todo: 'Change the quantity to ' + shouldQty + (unit != null && Math.abs(s.amount - shouldQty * pp) < 0.01 ? '' : ' and the amount to ' + money(r2(shouldQty * pp))) });
    else if (unit != null && Math.abs(unit - pp) >= 0.005) issues.push({ kind: 'price', sapItem: s.sapItem, s, it, inv: it.qty + ' × ' + money(it.price), sap: s.qty + ' × ' + money(r2(unit)) + ' = ' + money(s.amount), todo: 'Unit price should be ' + money(pp) + ' (PO): amount ' + money(r2(s.qty * pp)) });
  });
  issues.sort((a, b) => (a.sapItem ?? -1) - (b.sapItem ?? -1));

  const sapTotal = r2(sap.reduce((t, s) => t + (s.amount || 0), 0));
  const invSum = r2(inv.items.reduce((t, x) => t + x.amount, 0));
  return { issues, dnIssues, priceIssues, unsureDN, unsureSAP: sap.map((s, i) => i).filter((i) => sap[i].unsure.length), sapTo, invTo, sapTotal, invSum };
}
export const money = (v) => v == null || !isFinite(v) ? '?' : v.toLocaleString('en-US', { minimumFractionDigits: 2, maximumFractionDigits: 2 });
