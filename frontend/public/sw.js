/* Capstone Engage service worker.
 * Scope is the folder that serves this file: `/` locally, `/engage/` in production.
 * Caches the static shell and hashed assets only. API, uploads, and signed-in
 * responses always go to the network and are never written to Cache Storage.
 */
const CACHE = 'engage-shell-v2';

function scopeBase() {
  const scope = self.registration.scope;
  return new URL(scope).pathname;
}

function isPrivatePath(pathname) {
  const parts = pathname.split('/').filter(Boolean);
  return (
    parts.includes('api') ||
    parts.includes('uploads') ||
    parts.includes('socket') ||
    parts.includes('mcp')
  );
}

function isHashedAsset(pathname) {
  return pathname.includes('/assets/');
}

function isStaticShellAsset(pathname) {
  return (
    pathname.endsWith('/manifest.webmanifest') ||
    pathname.endsWith('/sw.js') ||
    pathname.includes('/images/') ||
    pathname.endsWith('.png') ||
    pathname.endsWith('.svg') ||
    pathname.endsWith('.jpg') ||
    pathname.endsWith('.ico') ||
    pathname.endsWith('.woff2')
  );
}

self.addEventListener('install', (event) => {
  const base = scopeBase();
  event.waitUntil(
    caches
      .open(CACHE)
      .then((cache) =>
        cache.addAll([
          `${base}index.html`,
          `${base}manifest.webmanifest`,
          `${base}images/engage-icon-192.png`,
        ])
      )
      .then(() => self.skipWaiting())
      .catch(() => self.skipWaiting())
  );
});

self.addEventListener('activate', (event) => {
  event.waitUntil(
    caches
      .keys()
      .then((keys) =>
        Promise.all(
          keys
            .filter((key) => key.startsWith('engage-shell') && key !== CACHE)
            .map((key) => caches.delete(key))
        )
      )
      .then(() => self.clients.claim())
  );
});

self.addEventListener('message', (event) => {
  if (!event.data || event.data.type !== 'CLEAR_ENGAGE_CACHE') return;
  event.waitUntil(
    caches
      .keys()
      .then((keys) =>
        Promise.all(
          keys.filter((key) => key.startsWith('engage-shell')).map((key) => caches.delete(key))
        )
      )
  );
});

self.addEventListener('fetch', (event) => {
  const request = event.request;
  if (request.method !== 'GET' && request.method !== 'HEAD') return;

  const url = new URL(request.url);
  if (url.origin !== self.location.origin) return;
  if (isPrivatePath(url.pathname)) return;
  if (request.headers.get('Authorization')) return;

  if (request.mode === 'navigate') {
    event.respondWith(networkFirstNavigation(request));
    return;
  }

  if (isHashedAsset(url.pathname) || isStaticShellAsset(url.pathname)) {
    event.respondWith(cacheFirstStatic(request));
  }
});

async function networkFirstNavigation(request) {
  try {
    const fresh = await fetch(request);
    return fresh;
  } catch {
    const cache = await caches.open(CACHE);
    const base = scopeBase();
    const cached =
      (await cache.match(`${base}index.html`)) ||
      (await cache.match(`${base}`)) ||
      (await cache.match(request));
    if (cached) return cached;
    return new Response('Engage is offline. Reconnect to continue.', {
      status: 503,
      headers: { 'Content-Type': 'text/plain; charset=utf-8' },
    });
  }
}

async function cacheFirstStatic(request) {
  const cache = await caches.open(CACHE);
  const cached = await cache.match(request);
  if (cached) return cached;
  const fresh = await fetch(request);
  if (fresh.ok && fresh.type === 'basic') {
    const copy = fresh.clone();
    const cacheControl = fresh.headers.get('Cache-Control') || '';
    if (!/no-store|private/i.test(cacheControl)) {
      cache.put(request, copy).catch(() => undefined);
    }
  }
  return fresh;
}
