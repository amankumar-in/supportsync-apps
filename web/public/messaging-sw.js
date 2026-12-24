// Shows a browser notification when SupportSync wakes this browser. The push carries no content, so nothing about anybody passes through
// a browser vendor's servers. The agency's own neutral words are asked for here, and the last ones are kept for a locked or signed-out browser.
const USUAL = { title: 'SupportSync', body: 'You have a new notification.' }; const KEPT = '/push-words-kept';
async function words() {
  const store = await caches.open('push-words');
  try {
    const answer = await fetch('/api/messaging/push-words', { credentials: 'include', signal: AbortSignal.timeout(4000) });
    if (answer.ok) { const own = await answer.json(); if (own && own.title && own.body) { await store.put(KEPT, new Response(JSON.stringify(own))); return own; } }
  } catch { /* no connection: the kept words */ }
  const kept = await store.match(KEPT); return kept ? kept.json() : USUAL;
}
self.addEventListener('push', (event) => {
  const quiet = self.caches.open('supportsync-notices').then((c) => c.match('/sound')).then((r) => (r ? r.text() : 'on')).then((t) => t === 'off').catch(() => false);
  event.waitUntil(Promise.all([quiet, words().catch(() => USUAL)]).then(([silent, w]) => self.registration.showNotification(w.title, { body: w.body, tag: 'supportsync', ...(silent ? { silent } : { renotify: true }) })));
});
// Opens the app at the newest unread notification's page; the app itself finds it, signed in.
self.addEventListener('notificationclick', (event) => {
  event.notification.close();
  event.waitUntil(self.clients.matchAll({ type: 'window' }).then((list) => {
    for (const client of list) if ('focus' in client) { client.navigate('/notifications?open=latest'); return client.focus(); }
    return self.clients.openWindow('/notifications?open=latest');
  }));
});
// Work without a connection (src/lib/offline): the app itself opens from this browser when the server cannot be reached. Only for a person who chose to work offline here, which made the box below; only the app's
// own files are in it, never an answer of the server and nothing about a person. The member website has a store of its own (/my).
const BOX = 'supportsync-app';
// A file is the same file however it was asked for: a page's own script is asked with an Origin, which a server may name in Vary, and would not be found otherwise.
const kept = async (key) => ((await caches.has(BOX)) ? (await caches.open(BOX)).match(key, { ignoreVary: true }) : undefined);
self.addEventListener('fetch', (event) => {
  const { request } = event; const url = new URL(request.url);
  if (request.method !== 'GET' || url.origin !== self.location.origin || url.pathname.startsWith('/api') || /^\/my(\/|-|$)/.test(url.pathname)) return;
  if (request.mode === 'navigate') { event.respondWith(fetch(request).catch(async (error) => { const page = await kept('/index.html'); if (page) return page; throw error; })); return; }
  if (url.pathname.startsWith('/assets/') || url.pathname.startsWith('/brand/')) event.respondWith((async () => {
    const had = url.pathname.startsWith('/assets/') ? await kept(request) : undefined; if (had) return had;
    try { const fresh = await fetch(request); if (fresh.ok && (await caches.has(BOX))) await (await caches.open(BOX)).put(request, fresh.clone()); return fresh; } catch (error) { const old = await kept(request); if (old) return old; throw error; }
  })());
});
self.addEventListener('install', () => self.skipWaiting());
self.addEventListener('activate', (event) => event.waitUntil(self.clients.claim()));
