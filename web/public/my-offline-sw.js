// Only for a member who chose "Keep on this phone" (PORT-177): with no signal, a member website page shows the saved
// safety plan and the two crisis numbers. Nothing else is stored, and every page comes from the server when it can.
self.addEventListener('install', () => self.skipWaiting());
self.addEventListener('activate', (event) => event.waitUntil(self.clients.claim()));
self.addEventListener('fetch', (event) => {
  if (event.request.mode !== 'navigate') return;
  event.respondWith(fetch(event.request).catch(async () => (await (await caches.open('my-safety')).match('/my-safety-card')) ?? Response.error()));
});
