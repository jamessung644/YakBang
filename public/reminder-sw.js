// No fetch handler or health-data cache. This worker only displays notifications
// requested while the app runs; it is not a background scheduling service.
self.addEventListener('notificationclick', event => {
  event.notification.close();
  event.waitUntil((async () => {
    const windows = await self.clients.matchAll({ type: 'window', includeUncontrolled: true });
    const existing = windows.find(client => new URL(client.url).origin === self.location.origin);
    if (existing) { await existing.focus(); await existing.navigate('/#home'); }
    else await self.clients.openWindow('/#home');
  })());
