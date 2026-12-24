// Shows a browser notification when SupportSync wakes this browser. The push carries no content,
// so the text is always neutral; details are read after opening SupportSync.
self.addEventListener('push', (event) => {
  const quiet = self.caches.open('supportsync-notices').then((c) => c.match('/sound')).then((r) => (r ? r.text() : 'on')).then((t) => t === 'off').catch(() => false);
  event.waitUntil(quiet.then((silent) => self.registration.showNotification('SupportSync', { body: 'You have a new notification.', tag: 'supportsync', ...(silent ? { silent } : { renotify: true }) })));
});
// Opens the app at the newest unread notification's page; the app itself finds it, signed in.
self.addEventListener('notificationclick', (event) => {
  event.notification.close();
  event.waitUntil(self.clients.matchAll({ type: 'window' }).then((list) => {
    for (const client of list) if ('focus' in client) { client.navigate('/notifications?open=latest'); return client.focus(); }
    return self.clients.openWindow('/notifications?open=latest');
  }));
});
