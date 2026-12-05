// Service worker: shows incoming-call / SMS alerts even when the home-screen app is closed.

self.addEventListener('install', () => self.skipWaiting());
self.addEventListener('activate', (e) => e.waitUntil(self.clients.claim()));

self.addEventListener('push', (event) => {
  let d = {};
  try { d = event.data ? event.data.json() : {}; } catch (_) { d = { title: 'پل تلفن', body: event.data && event.data.text() }; }
  const title = d.title || 'پل تلفن';
  event.waitUntil(self.registration.showNotification(title, {
    body: d.body || '',
    tag: d.tag || undefined,
    renotify: true,
    requireInteraction: d.type === 'call',
    icon: '/icon-192.png',
    badge: '/icon-192.png',
    data: { type: d.type },
  }));
});

self.addEventListener('notificationclick', (event) => {
  event.notification.close();
  const target = event.notification.data && event.notification.data.type === 'sms' ? '/#sms' : '/#call';
  event.waitUntil((async () => {
    const all = await self.clients.matchAll({ type: 'window', includeUncontrolled: true });
    for (const c of all) {
      c.postMessage({ open: target });
      return c.focus();
    }
    return self.clients.openWindow(target);
  })());
});
