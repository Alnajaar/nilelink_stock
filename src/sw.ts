import i18next from "i18next";
/**
 * NileLink Stock service worker.
 *
 * The worker is built with the `injectManifest` strategy so the precache list
 * is generated from the real build output while the custom push, background
 * sync and offline fallback behaviour is preserved.
 */

interface PrecacheEntry {
  url: string;
  revision: string | null;
}

interface PushPayload {
  title?: string;
  body?: string;
  icon?: string;
  badge?: string;
  tag?: string;
  data?: { url?: string };
}

interface WorkerScope extends EventTarget {
  __WB_MANIFEST: PrecacheEntry[];
  registration: {
    showNotification: (title: string, options?: unknown) => Promise<void>;
  };
  clients: {
    matchAll: (options?: { type?: string; includeUncontrolled?: boolean }) => Promise<Array<{ url: string; postMessage: (message: unknown) => void; focus: () => Promise<void> }>>;
    claim: () => Promise<void>;
    openWindow: (url: string) => Promise<unknown>;
  };
  skipWaiting: () => Promise<void>;
  caches: CacheStorage;
  addEventListener: (type: string, listener: (event: any) => void) => void;
}

declare const self: WorkerScope;

export {};

const CACHE_VERSION = 'nilelink-pwa-v4.1.0';
const STATIC_CACHE = `static-${CACHE_VERSION}`;
const RUNTIME_CACHE = `runtime-${CACHE_VERSION}`;
const IMAGE_CACHE = `images-${CACHE_VERSION}`;

/** Assets that must be present for a 100% offline start. */
const CORE_ASSETS = ['/', '/manifest.json', '/icon.svg'];

// --- INSTALL: precache the app shell and the generated build manifest ---
self.addEventListener('install', (event: any) => {
  event.waitUntil(
    caches.open(STATIC_CACHE).then(async (cache) => {
      const manifest = self.__WB_MANIFEST ?? [];
      const entries = [
        ...manifest.map(entry => (entry.revision ? `${entry.url}?__WB_REVISION__=${entry.revision}` : entry.url)),
        ...CORE_ASSETS
      ];
      // A missing optional asset must never block the installation.
      await Promise.allSettled(entries.map(url => cache.add(url)));
      await self.skipWaiting();
    })
  );
});

// --- ACTIVATE: drop outdated caches and take over open clients ---
self.addEventListener('activate', (event: any) => {
  const currentCaches = [STATIC_CACHE, RUNTIME_CACHE, IMAGE_CACHE];
  event.waitUntil(
    caches.keys().then(cacheNames =>
      Promise.all(
        cacheNames
          .filter(cacheName => !currentCaches.includes(cacheName))
          .map(cacheName => caches.delete(cacheName))
      )
    ).then(() => self.clients.claim())
  );
});

// --- FETCH: caching strategy per request type ---
self.addEventListener('fetch', (event: any) => {
  const { request } = event;
  const url = new URL(request.url);

  if (request.method !== 'GET' || !url.protocol.startsWith('http')) {
    return;
  }

  // 1. Navigation requests: network first with an offline shell fallback.
  if (request.mode === 'navigate') {
    event.respondWith(
      fetch(request)
        .then((response: Response) => {
          if (response && response.status === 200) {
            const clone = response.clone();
            caches.open(STATIC_CACHE).then(cache => cache.put(request, clone));
          }
          return response;
        })
        .catch(async () => {
          const cached = await caches.match(request);
          if (cached) return cached;
          const fallback = await caches.match('/index.html');
          if (fallback) return fallback;
          return caches.match('/');
        })
    );
    return;
  }

  // 2. Web fonts: cache first.
  if (url.hostname.includes('fonts.googleapis.com') || url.hostname.includes('fonts.gstatic.com')) {
    event.respondWith(
      caches.match(request).then(cachedResponse => {
        if (cachedResponse) return cachedResponse;
        return fetch(request).then((networkResponse: Response) => {
          if (networkResponse && networkResponse.status === 200) {
            const clone = networkResponse.clone();
            caches.open(RUNTIME_CACHE).then(cache => cache.put(request, clone));
          }
          return networkResponse;
        });
      })
    );
    return;
  }

  // 3. Images and icons: stale while revalidate.
  if (request.destination === 'image' || url.pathname.match(/\.(png|jpg|jpeg|svg|webp|ico)$/i)) {
    event.respondWith(
      caches.open(IMAGE_CACHE).then(async cache => {
        const cached = await cache.match(request);
        const fetchPromise = fetch(request)
          .then((networkResponse: Response) => {
            if (networkResponse && networkResponse.status === 200) {
              cache.put(request, networkResponse.clone());
            }
            return networkResponse;
          })
          .catch(() => cached);
        return cached || fetchPromise;
      })
    );
    return;
  }

  // 4. Bundled scripts and styles: stale while revalidate.
  if (request.destination === 'script' || request.destination === 'style' || url.pathname.includes('/assets/')) {
    event.respondWith(
      caches.match(request).then(cachedResponse => {
        const networkFetch = fetch(request)
          .then((networkResponse: Response) => {
            if (networkResponse && networkResponse.status === 200) {
              const clone = networkResponse.clone();
              caches.open(RUNTIME_CACHE).then(cache => cache.put(request, clone));
            }
            return networkResponse;
          })
          .catch(() => cachedResponse);
        return cachedResponse || networkFetch;
      })
    );
    return;
  }

  // Default: network with a cache fallback.
  event.respondWith(
    fetch(request)
      .then((response: Response) => response)
      .catch(() => caches.match(request))
  );
});

// --- BACKGROUND SYNC: drain the offline queue when connectivity returns ---
self.addEventListener('sync', (event: any) => {
  const isStockSync = event.tag === 'sync-stock-queue' || event.tag === 'nilelink-sync';
  const isPosSync = event.tag === 'sync-pos-queue';
  if (!isStockSync && !isPosSync) return;
  event.waitUntil(
    self.clients.matchAll({ includeUncontrolled: true, type: 'window' }).then(clients => {
      clients.forEach(client => {
        client.postMessage({
          type: isPosSync ? 'TRIGGER_POS_SYNC' : 'TRIGGER_BACKGROUND_SYNC',
          timestamp: Date.now()
        });
      });
    })
  );
});

// --- WEB PUSH NOTIFICATIONS ---
// The payload carries the already-rendered title and body, so the alert is
// shown in the recipient's language. The fallbacks below are only used when
// the payload is missing.
self.addEventListener('push', (event: any) => {
  const data: PushPayload = {
    title: 'Stock Alert',
    body: 'Stock level is critically low.',
    icon: '/pwa-192x192.png',
    badge: '/pwa-192x192.png',
    tag: 'critical-stock-alert',
    data: { url: '/' }
  };

  if (event.data) {
    try {
      Object.assign(data, event.data.json());
    } catch {
      data.body = event.data.text();
    }
  }

  const title = data.title || 'Stock Alert';
  const body = data.body || '';

  event.waitUntil(
    self.registration.showNotification(title, {
      body,
      icon: data.icon || '/pwa-192x192.png',
      badge: data.badge || '/pwa-192x192.png',
      vibrate: [200, 100, 200, 100, 200],
      tag: data.tag || 'critical-stock-alert',
      renotify: true,
      requireInteraction: true,
      data: data.data || { url: '/' },
      actions: [
        { action: 'open_stock', title: '📦 Review Stock Now' },
        { action: 'order', title: '🛒 Auto-Order Restock' }
      ]
    })
  );
});

// --- NOTIFICATION CLICK: focus an open tab or open a window ---
self.addEventListener('notificationclick', (event: any) => {
  event.notification.close();
  const targetUrl = (event.notification.data && event.notification.data.url) || '/';

  event.waitUntil(
    self.clients.matchAll({ type: 'window', includeUncontrolled: true }).then(clientList => {
      for (const client of clientList) {
        if (client.url && 'focus' in client) {
          client.postMessage({
            type: 'NOTIFICATION_CLICKED',
            action: event.action,
            data: event.notification.data
          });
          return client.focus();
        }
      }
      return self.clients.openWindow(targetUrl);
    })
  );
});

// --- CLIENT MESSAGES ---
self.addEventListener('message', (event: any) => {
  if (!event.data) return;

  if (event.data.type === 'SKIP_WAITING') {
    self.skipWaiting();
  }

  if (event.data.type === 'SHOW_CRITICAL_ALERT') {
    const { title, body, tag, data } = event.data;
    self.registration.showNotification(title || '⚠️ Stock Alert', {
      body: body || 'Stock level is critically low.',
      icon: '/pwa-192x192.png',
      badge: '/pwa-192x192.png',
      vibrate: [300, 100, 300],
      tag: tag || 'stock-alert',
      requireInteraction: true,
      data: data || {}
    });
  }
});
