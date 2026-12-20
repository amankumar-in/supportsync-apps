// Shows a browser notification when SupportSync wakes this browser. The push carries no content,
// so the text is always neutral; details are read after opening SupportSync.
self.addEventListener('push', (event) => {
  event.waitUntil(self.registration.showNotification('SupportSync', { body: 'You have a new notification.', tag: 'supportsync', renotify: true }));
});
self.addEventListener('notificationclick', (event) => {
  event.notification.close();
  event.waitUntil(self.clients.matchAll({ type: 'window' }).then((list) => {
    for (const client of list) if ('focus' in client) { client.navigate('/notifications'); return client.focus(); }
    return self.clients.openWindow('/notifications');
  }));
});
