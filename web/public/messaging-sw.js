// Shows a browser notification when SupportSync wakes this browser. The push carries no content,
// so the text is always neutral; details are read after opening SupportSync.
self.addEventListener('push', (event) => {
  event.waitUntil(self.registration.showNotification('SupportSync', { body: 'You have a new notification.', tag: 'supportsync', renotify: true }));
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
const kept = async (key) => ((await caches.has(BOX)) ? (await caches.open(BOX)).match(key) : undefined);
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
