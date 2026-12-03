// Service worker: offline app shell + receives payslips shared from other apps (Web Share Target).
const VERSION = 'v6';
const SHELL = ['./', 'index.html', 'style.css', 'app.js', 'parser.js', 'analysis.js', 'holidays.js', 'manifest.webmanifest',
  'icons/icon.svg', 'icons/icon-192.png', 'icons/icon-512.png',
  'vendor/pdf.min.mjs', 'vendor/pdf.worker.min.mjs', 'vendor/polyfills.mjs', 'vendor/worker.mjs', 'icons/icon-180.png'];

self.addEventListener('install', (e) => {
  e.waitUntil(caches.open('shell-' + VERSION).then((c) => c.addAll(SHELL)).then(() => self.skipWaiting()));
});
self.addEventListener('activate', (e) => {
  e.waitUntil(caches.keys().then((ks) => Promise.all(ks.filter((k) => k.startsWith('shell-') && k !== 'shell-' + VERSION).map((k) => caches.delete(k)))).then(() => self.clients.claim()));
});
self.addEventListener('fetch', (e) => {
  const url = new URL(e.request.url);
  if (e.request.method === 'POST' && url.pathname.endsWith('/share-target')) {
    e.respondWith((async () => {
      const form = await e.request.formData();
      const cache = await caches.open('shared-inbox');
      let n = 0;
      for (const f of form.getAll('payslip')) {
        if (f && f.size) await cache.put(`shared/${Date.now()}-${n++}.pdf`, new Response(f, { headers: { 'content-type': 'application/pdf' } }));
      }
      return Response.redirect('./?shared=' + n, 303);
    })());
    return;
  }
  if (e.request.method !== 'GET') return;
  e.respondWith(caches.match(e.request, { ignoreSearch: true }).then((hit) => hit || fetch(e.request)));
});
