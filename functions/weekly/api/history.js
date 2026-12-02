// Weekly report history (Cloudflare D1, same FINES_DB database). Behind the weekly password gate.
//
//   GET    /weekly/api/history          → { weeks: [{ id, periodEnd, savedAt, totals }] }  newest first
//   GET    /weekly/api/history?id=…     → { week }  (with per-vendor figures)
//   PUT    /weekly/api/history          body { week } → saves (replaces the same period end)
//   DELETE /weekly/api/history?id=…

const HEAD = { 'Content-Type': 'application/json', 'Cache-Control': 'private, no-store', 'X-Content-Type-Options': 'nosniff' };
const json = (o, status = 200) => new Response(JSON.stringify(o), { status, headers: HEAD });
const ISO = /^\d{4}-\d{2}-\d{2}$/;
const n2 = (v) => (Number.isFinite(+v) ? Math.round(+v * 100) / 100 : 0);

let ready = false;
async function table(db) {
  if (ready) return;
  await db.prepare('CREATE TABLE IF NOT EXISTS weekly_history (id TEXT PRIMARY KEY, summary TEXT NOT NULL, data TEXT NOT NULL, updated INTEGER NOT NULL)').run();
  ready = true;
}

// Keep only the expected shape, so the stored rows stay small and predictable.
export function cleanWeek(w) {
  if (!w || !ISO.test(w.periodEnd || '')) return null;
  const tot = (t = {}) => ({ grand: n2(t.grand), mof: n2(t.mof), igmh: n2(t.igmh), clear: n2(t.clear), vendors: Math.max(0, Math.round(+t.vendors || 0)) });
  const vend = (list) => (Array.isArray(list) ? list : []).slice(0, 2000)
    .map((x) => ({ v: String(x.v ?? '').slice(0, 120), mof: n2(x.mof), igmh: n2(x.igmh), clear: n2(x.clear) }))
    .filter((x) => x.v);
  return {
    id: w.periodEnd, periodEnd: w.periodEnd, savedAt: Date.now(), fileName: String(w.fileName || '').slice(0, 200),
    totals: { mvr: tot(w.totals?.mvr), usd: tot(w.totals?.usd) },
    vendors: { mvr: vend(w.vendors?.mvr), usd: vend(w.vendors?.usd) },
  };
}

export async function onRequest({ request, env }) {
  const db = env.FINES_DB;
  if (!db) return json({ error: 'no-db' }, 503);
  await table(db);
  const url = new URL(request.url);
  const id = url.searchParams.get('id');

  if (request.method === 'GET') {
    if (id) {
      const row = await db.prepare('SELECT data FROM weekly_history WHERE id = ?1').bind(id).first();
      return row ? json({ week: JSON.parse(row.data) }) : json({ error: 'not-found' }, 404);
    }
    const { results } = await db.prepare('SELECT summary FROM weekly_history ORDER BY id DESC').all();
    return json({ weeks: results.map((r) => JSON.parse(r.summary)) });
  }
  if (request.method === 'PUT') {
    let body; try { body = await request.json(); } catch { return json({ error: 'bad-json' }, 400); }
    const w = cleanWeek(body.week);
    if (!w) return json({ error: 'bad-week' }, 400);
    const data = JSON.stringify(w);
    if (data.length > 900000) return json({ error: 'too-big' }, 413);
    const summary = JSON.stringify({ id: w.id, periodEnd: w.periodEnd, savedAt: w.savedAt, fileName: w.fileName, totals: w.totals });
    await db.prepare('INSERT INTO weekly_history (id, summary, data, updated) VALUES (?1, ?2, ?3, ?4) ON CONFLICT(id) DO UPDATE SET summary = ?2, data = ?3, updated = ?4').bind(w.id, summary, data, w.savedAt).run();
    return json({ saved: w.id });
  }
  if (request.method === 'DELETE') {
    if (!id) return json({ error: 'bad-id' }, 400);
    await db.prepare('DELETE FROM weekly_history WHERE id = ?1').bind(id).run();
    return json({ ok: true });
  }
  return json({ error: 'method' }, 405);
}
