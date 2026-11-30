/* Text recognition worker (Tesseract, bundled with the site — nothing leaves the browser).
   Message in:  { id, png: ArrayBuffer, passes: [{ name, psm, whitelist }] }
   Message out: { id, out: { [name]: [{ text, box: [x0, y0, x1, y1], conf }] } }  or  { id, error } */
let core = null, api = null, ready = null;

function simdSupported() {
  try { return WebAssembly.validate(new Uint8Array([0, 97, 115, 109, 1, 0, 0, 0, 1, 5, 1, 96, 0, 1, 123, 3, 2, 1, 0, 10, 10, 1, 8, 0, 65, 0, 253, 15, 253, 98, 11])); } catch { return false; }
}
async function init() {
  importScripts(simdSupported() ? '../vendor/tesseract/tesseract-core-simd-lstm.wasm.js' : '../vendor/tesseract/tesseract-core-lstm.wasm.js');
  core = await self.TesseractCore();
  const res = await fetch('../vendor/tesseract/eng.traineddata');
  if (!res.ok) throw new Error('Could not load the text recognition data');
  core.FS.writeFile('eng.traineddata', new Uint8Array(await res.arrayBuffer()));
  api = new core.TessBaseAPI();
  if (api.Init(null, 'eng') !== 0) throw new Error('Text recognition failed to start');
}
function tsvLines(tsv) {
  const lines = new Map();
  for (const row of tsv.split('\n')) {
    const c = row.split('\t');
    if (c.length < 12 || c[0] !== '5') continue;
    const txt = c.slice(11).join('\t').trim(); if (!txt) continue;
    const key = c[2] + '.' + c[3] + '.' + c[4];
    const x = +c[6], y = +c[7], w = +c[8], h = +c[9], conf = +c[10];
    let l = lines.get(key);
    if (!l) { l = { words: [], box: [x, y, x + w, y + h], conf: [] }; lines.set(key, l); }
    l.words.push({ x, t: txt }); l.conf.push(conf);
    l.box = [Math.min(l.box[0], x), Math.min(l.box[1], y), Math.max(l.box[2], x + w), Math.max(l.box[3], y + h)];
  }
  return [...lines.values()].sort((a, b) => a.box[1] - b.box[1]).map((l) => ({
    text: l.words.sort((a, b) => a.x - b.x).map((w) => w.t).join(' '), box: l.box,
    conf: l.conf.reduce((s, v) => s + v, 0) / l.conf.length,
  }));
}
self.onmessage = async (e) => {
  const { id, png, passes } = e.data;
  try {
    if (!ready) ready = init();
    await ready;
    core.FS.writeFile('/input', new Uint8Array(png));
    const out = {};
    for (const p of passes) {
      api.SetVariable('tessedit_pageseg_mode', String(p.psm || 6));
      api.SetVariable('preserve_interword_spaces', '1');
      api.SetVariable('tessedit_char_whitelist', p.whitelist || '');
      if (api.SetImageFile(1, 0) === 1) throw new Error('Could not read the image');
      api.Recognize(null);
      out[p.name] = tsvLines(api.GetTSVText(0));
    }
    self.postMessage({ id, out });
  } catch (err) {
    ready = ready && api ? ready : null;
    self.postMessage({ id, error: String((err && err.message) || err) });
  }
};
