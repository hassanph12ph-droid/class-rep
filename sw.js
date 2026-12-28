const CACHE = 'batch-v51';
// Cached static libraries & shell (excludes res.cloudinary.com so heavy PDFs never bloat phone storage)
const LIBS = [
  'cdn.tailwindcss.com',
  'cdn.jsdelivr.net',
  'cdnjs.cloudflare.com',
  'www.gstatic.com',
  'fonts.googleapis.com',
  'fonts.gstatic.com'
];

// التحديث: ينزل الصفحة الجديدة أولاً، وإذا فشل تبقى النسخة القديمة تشتغل
self.addEventListener('install', e => {
  e.waitUntil(
    caches.open(CACHE)
      .then(c => c.add(new Request('./', { cache: 'reload' })))
      .then(() => self.skipWaiting())
  );
});

// ينقل المكتبات المخزونة للكاش الجديد (حتى يبقى يشتغل بدون نت) ويمسح القديم
self.addEventListener('activate', e => {
  e.waitUntil((async () => {
    const fresh = await caches.open(CACHE);
    for (const name of (await caches.keys()).filter(k => k !== CACHE)) {
      const old = await caches.open(name);
      for (const req of await old.keys()) {
        if (new URL(req.url).origin !== location.origin) await fresh.put(req, await old.match(req));
      }
      await caches.delete(name);
    }
    await self.clients.claim();
  })());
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
  if (request.mode === 'navigate' && url.origin === location.origin) {
    // الصفحة نفسها: تنتظر النت 3 ثواني، وبعدها تفتح من الكاش حتى لو تغير الرابط (?ou=...)
    // "/" و "/index.html" نسخة وحدة، حتى ما تبقى نسخة قديمة
    const key = url.origin + url.pathname.replace(/index\.html$/, '');
    const network = fetch(request.url, { cache: 'no-cache', credentials: 'same-origin' }).then(async r => {
      await save(key, r).catch(() => {});
      return r;
    });
    e.waitUntil(network.catch(() => {}));
    e.respondWith((async () => {
      const cached = await caches.match(key, { ignoreSearch: true });
      if (!cached) return network;
      const timeout = new Promise(res => setTimeout(() => res(cached), 3000));
      return Promise.race([network.then(r => r.ok ? r : cached, () => cached), timeout]);
    })());
  } else if (url.origin === location.origin) {
    // باقي ملفات التطبيق: النت أولاً ثم الكاش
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
