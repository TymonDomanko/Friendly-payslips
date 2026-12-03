// Optional helper for "Sync on open": a tiny Cloudflare Worker that you deploy to YOUR OWN Cloudflare account.
//
// Why it exists: Deputy's calendar link does not send the headers a browser needs to let a web page read it,
// so the app cannot fetch it directly. This worker fetches the link for you and passes it on with those headers.
// Your private Deputy link lives only in the worker's settings, never in the app, the page or this repository.
//
// Settings (Worker > Settings > Variables and Secrets):
//   DEPUTY_URL   (secret)  your full Deputy calendar link
//   SYNC_KEY     (secret)  a long random string; the app sends it as ?key=...
//   ALLOW_ORIGIN (text)    https://tymondomanko.github.io   (the address the app runs from)

export default {
  async fetch(request, env) {
    const origin = env.ALLOW_ORIGIN || '';
    const cors = { 'access-control-allow-origin': origin, 'access-control-allow-methods': 'GET', vary: 'Origin' };
    if (request.method === 'OPTIONS') return new Response(null, { status: 204, headers: cors });
    if (request.method !== 'GET') return new Response('Method not allowed', { status: 405, headers: cors });

    const url = new URL(request.url);
    const key = url.searchParams.get('key') || '';
    if (!env.SYNC_KEY || !safeEqual(key, env.SYNC_KEY)) return new Response('Unauthorised', { status: 401, headers: cors });
    if (request.headers.get('origin') && request.headers.get('origin') !== origin) return new Response('Forbidden', { status: 403, headers: cors });
    if (!env.DEPUTY_URL) return new Response('DEPUTY_URL is not set', { status: 500, headers: cors });

    let upstream;
    try { upstream = await fetch(env.DEPUTY_URL, { headers: { accept: 'text/calendar' } }); } catch { return new Response('Could not reach Deputy', { status: 502, headers: cors }); }
    if (!upstream.ok) return new Response(`Deputy answered ${upstream.status}`, { status: 502, headers: cors });
    const body = await upstream.text();
    if (!body.includes('BEGIN:VCALENDAR')) return new Response('Deputy did not return a calendar', { status: 502, headers: cors });
    return new Response(body, { headers: { ...cors, 'content-type': 'text/calendar; charset=utf-8', 'cache-control': 'no-store' } });
  },
};

function safeEqual(a, b) {
  if (a.length !== b.length) return false;
  let d = 0;
  for (let i = 0; i < a.length; i++) d |= a.charCodeAt(i) ^ b.charCodeAt(i);
  return d === 0;
}
