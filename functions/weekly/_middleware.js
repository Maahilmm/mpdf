// Password gate for /weekly/* (Cloudflare Pages Function).
//
// The password is the WEEKLY_PASSWORD environment variable, set as an
// encrypted secret in Cloudflare (Pages project → Settings → Variables and
// Secrets). It is never in this repository. If it is not set, the page stays
// locked. Changing the password signs out every browser.

const COOKIE = 'wr_session';
const DAYS = 30;
const enc = new TextEncoder();

const SECURITY = {
  'X-Content-Type-Options': 'nosniff',
  'Referrer-Policy': 'no-referrer',
  'X-Frame-Options': 'DENY',
  'Content-Security-Policy': "default-src 'self'; script-src 'self' 'wasm-unsafe-eval'; worker-src 'self' blob:; img-src 'self' data: blob:; style-src 'self' 'unsafe-inline'; connect-src 'self' blob: data:; font-src 'self' data: blob:; object-src 'none'; base-uri 'none'; form-action 'self'",
  'Cache-Control': 'private, no-store',
  'X-Robots-Tag': 'noindex',
};

const b64url = (buf) => btoa(String.fromCharCode(...new Uint8Array(buf))).replace(/\+/g, '-').replace(/\//g, '_').replace(/=+$/, '');

async function hmac(secret, msg) {
  const key = await crypto.subtle.importKey('raw', enc.encode(secret), { name: 'HMAC', hash: 'SHA-256' }, false, ['sign']);
  return b64url(await crypto.subtle.sign('HMAC', key, enc.encode(msg)));
}

/** Constant-time string comparison (compares HMACs so lengths never leak). */
async function same(a, b, salt) {
  const [x, y] = await Promise.all([hmac(salt, 'cmp:' + a), hmac(salt, 'cmp:' + b)]);
  let d = x.length ^ y.length;
  for (let i = 0; i < x.length; i++) d |= x.charCodeAt(i) ^ y.charCodeAt(i);
  return d === 0;
}

const makeToken = async (pw, exp) => `${exp}.${await hmac(pw, 'weekly-session:' + exp)}`;

async function validSession(request, pw) {
  const m = (request.headers.get('Cookie') || '').match(new RegExp(`(?:^|;\\s*)${COOKIE}=([^;]+)`));
  if (!m) return false;
  const [exp, sig] = m[1].split('.');
  if (!exp || !sig || !(+exp > Date.now())) return false;
  return same(m[1], await makeToken(pw, exp), pw);
}

const cookie = (value, maxAge) => `${COOKIE}=${value}; Path=/weekly; Max-Age=${maxAge}; HttpOnly; Secure; SameSite=Lax`;

function page(body, status, extra = {}) {
  const html = `<!DOCTYPE html>
<html lang="en">
<head>
  <meta charset="utf-8">
  <meta name="viewport" content="width=device-width, initial-scale=1">
  <meta name="robots" content="noindex">
  <title>mpdf — weekly report (locked)</title>
  <link rel="icon" href="/favicon.svg" type="image/svg+xml">
  <link rel="stylesheet" href="/css/style.css">
</head>
<body>
  <header class="top">
    <a class="brand" href="/#invoices"><span class="mark">m</span>pdf</a>
    <nav class="tabs" aria-label="Tools">
      <a href="/#invoices">Invoice sets</a>
      <a href="/#split">Split PDF</a>
      <a href="/#images">JPG to PDF</a>
      <a href="/weekly/" class="on">Weekly report</a>
      <a href="/#check">Invoice check</a>
    </nav>
  </header>
  <main>
    <section class="hero"><h1>Weekly report.<br><em>Locked.</em></h1></section>
    <section class="step lock-card">${body}</section>
  </main>
</body>
</html>`;
  return new Response(html, { status, headers: { 'Content-Type': 'text/html; charset=utf-8', ...SECURITY, ...extra } });
}

const loginForm = (error) => `
      <form method="post" action="/weekly/login" class="lock-form">
        <label for="pw"><strong>Password</strong></label>
        ${error ? `<p class="lock-err" role="alert">${error}</p>` : ''}
        <input type="password" id="pw" name="password" autocomplete="current-password" required autofocus>
        <button type="submit" class="primary">Unlock</button>
        <p class="hint">This browser stays unlocked for ${DAYS} days, or until you press Lock at the bottom of the page.</p>
      </form>`;

export async function onRequest({ request, env, next }) {
  const url = new URL(request.url);
  const pw = env.WEEKLY_PASSWORD;

  if (!pw) return page('<p>The password has not been set up yet. Add a <code>WEEKLY_PASSWORD</code> secret to the Cloudflare Pages project, then redeploy.</p>', 503);

  if (url.pathname === '/weekly/logout') {
    return new Response(null, { status: 303, headers: { Location: '/weekly/', 'Set-Cookie': cookie('', 0), ...SECURITY } });
  }

  if (url.pathname === '/weekly/login') {
    if (request.method !== 'POST') return Response.redirect(new URL('/weekly/', url), 303);
    let given = '';
    try { given = String((await request.formData()).get('password') || ''); } catch { /* bad form */ }
    if (given && await same(given, pw, pw)) {
      const exp = Date.now() + DAYS * 864e5;
      return new Response(null, { status: 303, headers: { Location: '/weekly/', 'Set-Cookie': cookie(await makeToken(pw, exp), DAYS * 86400), ...SECURITY } });
    }
    await new Promise((r) => setTimeout(r, 1000));               // slow down guessing
    return page(loginForm('Wrong password.'), 401);
  }

  if (await validSession(request, pw)) {
    const res = await next();
    const out = new Response(res.body, res);
    for (const [k, v] of Object.entries(SECURITY)) out.headers.set(k, v);
    return out;
  }

  const wantsPage = (request.headers.get('Accept') || '').includes('text/html');
  if (wantsPage) return page(loginForm(''), 401);
  return new Response('Locked', { status: 401, headers: { 'Content-Type': 'text/plain', ...SECURITY } });
}
