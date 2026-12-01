// Agreements data (Cloudflare D1, same FINES_DB database as the saved fines).
// Only reachable after the password gate in functions/_middleware.js.
//
//   GET    /agreements/api/agreements          → { agreements: [summary…] }   (no rates)
//   GET    /agreements/api/agreements?id=…     → { agreement }                (full, with rates)
//   PUT    /agreements/api/agreements          body { agreements: [...] } → insert or update by number
//   DELETE /agreements/api/agreements?id=…     → deletes one
//   DELETE /agreements/api/agreements?all=1    → deletes all (used by "replace all" imports)

import { agrId, cleanImport, summary } from '../../../agreements/agreements-core.js';

const HEAD = { 'Content-Type': 'application/json', 'Cache-Control': 'private, no-store', 'X-Content-Type-Options': 'nosniff' };
const json = (o, status = 200) => new Response(JSON.stringify(o), { status, headers: HEAD });

let ready = false;
async function table(db) {
  if (ready) return;
  await db.prepare('CREATE TABLE IF NOT EXISTS agreements (id TEXT PRIMARY KEY, summary TEXT NOT NULL, data TEXT NOT NULL, updated INTEGER NOT NULL)').run();
  ready = true;
}

export async function onRequest({ request, env }) {
  const db = env.FINES_DB;
  if (!db) return json({ error: 'no-db' }, 503);
  await table(db);
  const url = new URL(request.url);
  const id = url.searchParams.get('id');

  if (request.method === 'GET') {
    if (id) {
      const row = await db.prepare('SELECT data FROM agreements WHERE id = ?1').bind(agrId(id)).first();
      return row ? json({ agreement: JSON.parse(row.data) }) : json({ error: 'not-found' }, 404);
    }
    const { results } = await db.prepare('SELECT summary FROM agreements').all();
    return json({ agreements: results.map((r) => JSON.parse(r.summary)) });
  }

  if (request.method === 'PUT') {
    let body;
    try { body = await request.json(); } catch { return json({ error: 'bad-json' }, 400); }
    const { ok, bad } = cleanImport(body);
    if (ok.length > 200) return json({ error: 'too-many', max: 200 }, 413);
    const now = Date.now();
    const stmt = db.prepare('INSERT INTO agreements (id, summary, data, updated) VALUES (?1, ?2, ?3, ?4) ON CONFLICT(id) DO UPDATE SET summary = ?2, data = ?3, updated = ?4');
    if (ok.length) await db.batch(ok.map((a) => stmt.bind(agrId(a.number), JSON.stringify(summary(a)), JSON.stringify({ ...a, updated: now }), now)));
    return json({ saved: ok.length, bad });
  }

  if (request.method === 'DELETE') {
    if (url.searchParams.get('all') === '1') { await db.prepare('DELETE FROM agreements').run(); return json({ ok: true }); }
    if (!id) return json({ error: 'bad-id' }, 400);
    await db.prepare('DELETE FROM agreements WHERE id = ?1').bind(agrId(id)).run();
    return json({ ok: true });
  }

  return json({ error: 'method' }, 405);
}
