const CACHE = 'batch-v24';
// Cached static libraries & shell (excludes res.cloudinary.com so heavy PDFs never bloat phone storage)
const LIBS = [
  'cdn.tailwindcss.com',
  'cdn.jsdelivr.net',
  'cdnjs.cloudflare.com',
  'www.gstatic.com',
  'fonts.googleapis.com',
  'fonts.gstatic.com'
];

self.addEventListener('install', () => self.skipWaiting());

// Clean up outdated caches automatically on update
self.addEventListener('activate', e => {
  e.waitUntil(
    caches.keys()
      .then(keys => Promise.all(keys.filter(k => k !== CACHE).map(k => caches.delete(k))))
      .then(() => self.clients.claim())
  );
});

async function save(request, response) {
  if (response && (response.ok || response.type === 'opaque')) {
    const cache = await caches.open(CACHE);
    await cache.put(request, response.clone());
  }
  return response;
}

self.addEventListener('fetch', e => {
  const { request } = e;
  if (request.method !== 'GET') return;
  const url = new URL(request.url);
  if (url.origin === location.origin) {
    // App shell: network-first so updates arrive immediately, offline fallback from cache
    e.respondWith(
      fetch(request)
        .then(r => save(request, r))
        .catch(() => caches.match(request))
    );
  } else if (LIBS.includes(url.hostname)) {
    // Static CDN libs: cache-first for fast mobile startup
    e.respondWith(
      caches.match(request).then(hit => hit || fetch(request).then(r => save(request, r)))
    );
  }
});
