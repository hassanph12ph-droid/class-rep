const CACHE = 'batch-v93';
// Cached static libraries & shell (excludes res.cloudinary.com so heavy PDFs never bloat phone storage)
const LIBS = [
  'cdn.tailwindcss.com',
  'cdn.jsdelivr.net',
  'cdnjs.cloudflare.com',
  'www.gstatic.com',
  'fonts.googleapis.com',
  'fonts.gstatic.com'
];

// إعدادات إشعارات الخلفية (تتحدث تلقائياً من index.html عند تسجيل الدخول)
const PUSH_META_CACHE = 'batch-push-meta-v1';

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
    for (const name of (await caches.keys()).filter(k => k !== CACHE && k !== PUSH_META_CACHE)) {
      const old = await caches.open(name);
      for (const req of await old.keys()) {
        if (new URL(req.url).origin !== location.origin) await fresh.put(req, await old.match(req));
      }
      await caches.delete(name);
    }
    await self.clients.claim();
  })());
});

async function savePushConfig(cfg) {
  const c = await caches.open(PUSH_META_CACHE);
  await c.put(new Request('./__push_cfg__'), new Response(JSON.stringify(cfg), {
    headers: { 'Content-Type': 'application/json' }
  }));
}

async function getPushConfig() {
  try {
    const c = await caches.open(PUSH_META_CACHE);
    const res = await c.match('./__push_cfg__');
    if (res) return await res.json();
  } catch (_) {}
  return { workerUrl: '', uniId: '', collegeId: '', stage: '', section: '' };
}

self.addEventListener('message', e => {
  if (e.data && e.data.type === 'SET_PUSH_CONFIG') {
    e.waitUntil((async () => {
      const prev = await getPushConfig();
      const nextUrl = (e.data.workerUrl || '').replace(/\/+$/, '');
      await savePushConfig({
        workerUrl: nextUrl || prev.workerUrl || '',
        uniId: e.data.uniId || prev.uniId || '',
        collegeId: e.data.collegeId || prev.collegeId || '',
        stage: e.data.stage || prev.stage || '',
        section: e.data.section || prev.section || ''
      });
    })());
  }
});

// استقبال الإشعارات بالخلفية حتى لو الموقع مغلق بالكامل
self.addEventListener('push', e => {
  e.waitUntil((async () => {
    let payload = null;
    if (e.data) {
      try {
        payload = e.data.json();
      } catch (_) {
        const txt = e.data.text();
        if (txt) payload = { title: 'ممثل الدفعة', body: txt };
      }
    }

    if (!payload) {
      try {
        const cfg = await getPushConfig();
        if (cfg.workerUrl) {
          const q = new URLSearchParams({
            uniId: cfg.uniId || '',
            collegeId: cfg.collegeId || '',
            stage: cfg.stage || '',
            t: String(Date.now())
          });
          const reqUrl = `${cfg.workerUrl}/push/latest?${q.toString()}`;
          // مهلة زمنية 3.5 ثانية حتى لا يعلق الإشعار في الخلفية إذا بطأ الواي فاي
          for (let attempt = 0; attempt < 2 && !payload; attempt++) {
            const ac = new AbortController();
            const timer = setTimeout(() => ac.abort(), 3500);
            try {
              const res = await fetch(reqUrl, { cache: 'no-store', signal: ac.signal });
              if (res.ok) payload = await res.json();
            } catch (_) {
              if (attempt === 0) await new Promise(r => setTimeout(r, 400));
            } finally {
              clearTimeout(timer);
            }
          }
        }
      } catch (_) {}
    }

    const title = (payload && payload.title) || 'ممثل الدفعة';
    const body = (payload && payload.body) || 'يوجد إشعار جديد في المنصة — اضغط للعرض.';
    const targetUrl = (payload && payload.url) || './';
    const tag = (payload && payload.tag) || 'batch-notification';

    await self.registration.showNotification(title, {
      body,
      icon: './icon-192.png',
      badge: './badge-96.png',
      dir: 'rtl',
      lang: 'ar',
      tag,
      renotify: true,
      vibrate: [150, 80, 150],
      data: { url: targetUrl }
    });
  })());
});

// فتح الموقع عند الضغط على الإشعار
self.addEventListener('notificationclick', e => {
  e.notification.close();
  const targetUrl = (e.notification.data && e.notification.data.url) || './';
  e.waitUntil((async () => {
    const absTarget = new URL(targetUrl, self.location.href).href;
    const clientList = await clients.matchAll({ type: 'window', includeUncontrolled: true });
    for (const client of clientList) {
      if (client.url.startsWith(self.location.origin) && 'focus' in client) {
        if ('navigate' in client && targetUrl !== './') {
          await client.navigate(absTarget).catch(() => {});
        }
        return client.focus();
      }
    }
    if (clients.openWindow) return clients.openWindow(absTarget);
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