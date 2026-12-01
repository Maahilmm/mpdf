// Saved fines, synced between devices (Cloudflare D1).
// Only reachable after the password gate in functions/_middleware.js.
//
// Needs a D1 database bound to the Pages project as FINES_DB
// (Pages project → Settings → Bindings → D1 database). The table is created
// on first use.
//
//   GET    /fines/api/entries          → { entries: [...] }
//   PUT    /fines/api/entries          body { entry }   → saves (insert or update by id)
//   DELETE /fines/api/entries?id=…     → deletes

const HEAD = { 'Content-Type': 'application/json', 'Cache-Control': 'private, no-store', 'X-Content-Type-Options': 'nosniff' };
const json = (o, status = 200) => new Response(JSON.stringify(o), { status, headers: HEAD });

const FIELDS = ['id', 'vendor', 'po', 'agr', 'mailed', 'received', 'periodN', 'periodUnit', 'total', 'currency', 'created', 'updated'];

function clean(e) {
  if (!e || typeof e !== 'object') return null;
  const out = {};
  for (const k of FIELDS) if (e[k] != null) out[k] = typeof e[k] === 'number' ? e[k] : String(e[k]).slice(0, 200);
  if (!/^[\w-]{6,64}$/.test(out.id || '')) return null;
  return out;
}

let ready = false;
async function table(db) {
  if (ready) return;
  await db.prepare('CREATE TABLE IF NOT EXISTS fine_entries (id TEXT PRIMARY KEY, data TEXT NOT NULL, updated INTEGER NOT NULL)').run();
  ready = true;
}

export async function onRequest({ request, env }) {
  const db = env.FINES_DB;
  if (!db) return json({ error: 'no-db' }, 503);
  await table(db);
  const url = new URL(request.url);

  if (request.method === 'GET') {
    const { results } = await db.prepare('SELECT data FROM fine_entries ORDER BY updated DESC').all();
    return json({ entries: results.map((r) => JSON.parse(r.data)) });
  }

  if (request.method === 'PUT') {
    let body;
    try { body = await request.json(); } catch { return json({ error: 'bad-json' }, 400); }
    const e = clean(body?.entry);
    if (!e) return json({ error: 'bad-entry' }, 400);
    e.updated = Date.now();
    await db.prepare('INSERT INTO fine_entries (id, data, updated) VALUES (?1, ?2, ?3) ON CONFLICT(id) DO UPDATE SET data = ?2, updated = ?3')
      .bind(e.id, JSON.stringify(e), e.updated).run();
    return json({ ok: true, entry: e });
  }

  if (request.method === 'DELETE') {
    const id = url.searchParams.get('id') || '';
    if (!/^[\w-]{6,64}$/.test(id)) return json({ error: 'bad-id' }, 400);
    await db.prepare('DELETE FROM fine_entries WHERE id = ?1').bind(id).run();
    return json({ ok: true });
  }

  return json({ error: 'method' }, 405);
}
