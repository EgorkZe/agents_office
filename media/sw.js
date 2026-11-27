// Service worker офиса: показывает пуш-уведомления и по нажатию открывает нужный чат.
// Ничего не кэширует — офис живой, ему нужен свежий сервер.
self.addEventListener('install', () => self.skipWaiting());
self.addEventListener('activate', (e) => e.waitUntil(self.clients.claim()));

self.addEventListener('push', (e) => {
  let m = {};
  try {
    m = e.data ? e.data.json() : {};
  } catch {
    m = { title: 'Офис', body: e.data ? e.data.text() : '' };
  }
  if (typeof m.badge === 'number' && self.navigator && 'setAppBadge' in self.navigator) {
    try {
      m.badge > 0 ? self.navigator.setAppBadge(m.badge) : self.navigator.clearAppBadge();
    } catch {}
  }
  e.waitUntil(
    self.registration.showNotification(m.title || 'Офис агентов', {
      body: m.body || '',
      tag: m.tag || undefined,
      renotify: !!m.tag,
      icon: '/icons/icon-192.png',
      badge: '/icons/icon-192.png',
      data: { url: m.url || '/' },
    })
  );
});

// нажали на уведомление: открытое окно офиса — туда (и открыть чат), иначе — новое окно сразу на нужном чате
self.addEventListener('notificationclick', (e) => {
  e.notification.close();
  const url = new URL((e.notification.data && e.notification.data.url) || '/', self.location.origin).href;
  e.waitUntil(
    self.clients.matchAll({ type: 'window', includeUncontrolled: true }).then((list) => {
      for (const c of list) {
        if (new URL(c.url).origin !== self.location.origin) continue;
        c.postMessage({ type: 'pushOpen', url });
        return c.focus();
      }
      return self.clients.openWindow(url);
    })
  );
});
