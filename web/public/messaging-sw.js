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
