/**
 * Rural Vitals Service Worker
 * Caches static assets, JWKS, and formulary for offline clinic resilience
 */

const CACHE_NAME = 'rural-vitals-v1';

const CACHE_STRATEGIES = {
  static: 'cache-first',
  critical: 'stale-while-revalidate',
  api: 'network-only',
};

const STATIC_PATHS = [
  '/',
  '/manifest.json',
  '/icons/logo.svg',
];

const CRITICAL_PATHS = [
  '/.well-known/jwks.json',
  '/api/v1/formulary',
];

self.addEventListener('install', (event) => {
  event.waitUntil(
    caches.open(CACHE_NAME).then((cache) => {
      return cache.addAll(STATIC_PATHS);
    })
  );
  self.skipWaiting();
});

self.addEventListener('activate', (event) => {
  event.waitUntil(
    caches.keys().then((cacheNames) => {
      return Promise.all(
        cacheNames
          .filter((name) => name !== CACHE_NAME)
          .map((name) => caches.delete(name))
      );
    })
  );
  self.clients.claim();
});

self.addEventListener('fetch', (event) => {
  const { request } = event;
  const url = new URL(request.url);

  // Skip non-GET requests
  if (request.method !== 'GET') return;

  // Skip chrome-extension, blob, data URLs
  if (!url.protocol.startsWith('http')) return;

  // Determine strategy
  let strategy = CACHE_STRATEGIES.api;
  if (STATIC_PATHS.includes(url.pathname)) {
    strategy = CACHE_STRATEGIES.static;
  } else if (CRITICAL_PATHS.includes(url.pathname)) {
    strategy = CACHE_STRATEGIES.critical;
  }

  switch (strategy) {
    case 'cache-first':
      event.respondWith(cacheFirst(request));
      break;
    case 'stale-while-revalidate':
      event.respondWith(staleWhileRevalidate(request));
      break;
    case 'network-only':
    default:
      // Let browser handle normally (with cache fallback via HTTP headers)
      break;
  }
});

async function cacheFirst(request) {
  const cached = await caches.match(request);
  if (cached) return cached;

  try {
    const response = await fetch(request);
    if (response.ok) {
      const cache = await caches.open(CACHE_NAME);
      cache.put(request, response.clone());
    }
    return response;
  } catch {
    return new Response('Offline', { status: 503 });
  }
}

async function staleWhileRevalidate(request) {
  const cached = await caches.match(request);

  const fetchPromise = fetch(request).then(async (response) => {
    if (response.ok) {
      const cache = await caches.open(CACHE_NAME);
      cache.put(request, response.clone());
    }
    return response;
  }).catch(() => cached);

  return cached || fetchPromise;
}

// Background sync for offline mutations
self.addEventListener('sync', (event) => {
  if (event.tag === 'sync-mutations') {
    event.waitUntil(syncMutations());
  }
});

async function syncMutations() {
  // Implementation would read from IndexedDB and replay failed requests
  // This is a placeholder for the background sync logic
  console.log('[SW] Background sync triggered');
}

// Push notifications (future)
self.addEventListener('push', (event) => {
  if (!event.data) return;

  const data = event.data.json();
  const options = {
    body: data.body,
    icon: '/icons/logo.svg',
    badge: '/icons/logo.svg',
    vibrate: [200, 100, 200],
    data: { url: data.url || '/' },
    actions: [
      { action: 'open', title: 'Open' },
      { action: 'dismiss', title: 'Dismiss' },
    ],
  };

  event.waitUntil(self.registration.showNotification(data.title, options));
});

self.addEventListener('notificationclick', (event) => {
  event.notification.close();
  if (event.action === 'open') {
    event.waitUntil(clients.openWindow(event.notification.data.url));
  }
});