/**
 * Cloudflare Worker for Pharmacy Batch Platform (R2 Storage Proxy)
 * - Free tier: 10 GB R2 storage + UNLIMITED ($0) downloads/bandwidth!
 * - Setup:
 *   1. Create an R2 Bucket (e.g. "pharmacy-files") in Cloudflare Dashboard -> R2.
 *   2. Create a Worker -> paste this code -> Settings -> Variables & Secrets:
 *      - Bind your R2 bucket under "R2 Bucket Bindings" with variable name: BUCKET
 *      - (Optional) Add a Secret variable named: UPLOAD_TOKEN (for extra upload security)
 *      - (Optional) Add a Text variable named: PUBLIC_BASE_URL (if you attached a custom domain/r2.dev)
 *   3. Deploy and copy your Worker URL (e.g. https://pharmacy-r2.xxxx.workers.dev)
 *      into the site's "إعدادات التخزين" panel!
 */

const CORS_HEADERS = {
  'Access-Control-Allow-Origin': '*',
  'Access-Control-Allow-Methods': 'GET, POST, DELETE, OPTIONS',
  'Access-Control-Allow-Headers': 'Content-Type, X-Upload-Token, Authorization',
};

function json(data, status = 200) {
  return new Response(JSON.stringify(data), {
    status,
    headers: { 'Content-Type': 'application/json; charset=utf-8', ...CORS_HEADERS },
  });
}

function safeFileName(name) {
  return String(name || 'file')
    .replace(/[^a-zA-Z0-9._-]/g, '_')
    .slice(0, 120);
}

export default {
  async fetch(request, env) {
    if (request.method === 'OPTIONS') {
      return new Response(null, { status: 204, headers: CORS_HEADERS });
    }

    const url = new URL(request.url);
    const path = url.pathname;

    // 1. Health check
    if (path === '/' && request.method === 'GET') {
      return json({ ok: true, service: 'pharmacy-r2-worker', hasBucket: !!env.BUCKET });
    }

    if (!env.BUCKET) {
      return json({ error: 'R2 bucket binding "BUCKET" is missing' }, 500);
    }

    // 2. Upload file: POST /upload
    if (path === '/upload' && request.method === 'POST') {
      if (env.UPLOAD_TOKEN) {
        const token = request.headers.get('X-Upload-Token') || '';
        if (token !== env.UPLOAD_TOKEN) {
          return json({ error: 'Unauthorized: invalid upload token' }, 401);
        }
      }

      const contentType = request.headers.get('Content-Type') || '';
      if (!contentType.includes('multipart/form-data')) {
        return json({ error: 'Expected multipart/form-data' }, 400);
      }

      const form = await request.formData();
      const file = form.get('file');
      const folder = safeFileName(form.get('folder') || 'general');
      if (!file || typeof file === 'string') {
        return json({ error: 'Missing file field' }, 400);
      }

      // Max 25 MB safety limit per file (more generous than Cloudinary's 10 MB free tier!)
      if (file.size > 25 * 1024 * 1024) {
        return json({ error: 'File exceeds 25 MB limit' }, 413);
      }

      const extMatch = (file.name || '').match(/\.([a-zA-Z0-9]{1,8})$/);
      const format = extMatch ? extMatch[1].toLowerCase() : '';
      const key = `${folder}/${Date.now()}_${Math.random().toString(36).slice(2, 8)}_${safeFileName(file.name)}`;

      await env.BUCKET.put(key, await file.arrayBuffer(), {
        httpMetadata: {
          contentType: file.type || 'application/octet-stream',
          cacheControl: 'public, max-age=31536000, immutable',
        },
        customMetadata: {
          originalName: file.name || 'file',
          uploadedAt: String(Date.now()),
        },
      });

      const base = (env.PUBLIC_BASE_URL || url.origin).replace(/\/+$/, '');
      const secureUrl = env.PUBLIC_BASE_URL
        ? `${base}/${key}`
        : `${base}/files/${key}`;

      return json({
        ok: true,
        provider: 'r2',
        secure_url: secureUrl,
        public_id: key,
        bytes: file.size,
        format,
        resource_type: (file.type || '').startsWith('image/') ? 'image' : 'raw',
      });
    }

    // 3. Serve file: GET /files/<key>
    if (path.startsWith('/files/') && request.method === 'GET') {
      const key = decodeURIComponent(path.slice('/files/'.length));
      if (!key) return json({ error: 'Missing file key' }, 400);
      const obj = await env.BUCKET.get(key);
      if (!obj) return new Response('Not Found', { status: 404, headers: CORS_HEADERS });

      const headers = new Headers(CORS_HEADERS);
      obj.writeHttpMetadata(headers);
      headers.set('ETag', obj.httpEtag);
      headers.set('Cache-Control', 'public, max-age=31536000, immutable');
      return new Response(obj.body, { headers });
    }

    // 4. Delete file: DELETE /files/<key>
    if (path.startsWith('/files/') && request.method === 'DELETE') {
      if (env.UPLOAD_TOKEN) {
        const token = request.headers.get('X-Upload-Token') || '';
        if (token !== env.UPLOAD_TOKEN) {
          return json({ error: 'Unauthorized' }, 401);
        }
      }
      const key = decodeURIComponent(path.slice('/files/'.length));
      if (!key) return json({ error: 'Missing file key' }, 400);
      await env.BUCKET.delete(key);
      return json({ ok: true, deleted: key });
    }

    return json({ error: 'Route not found' }, 404);
  },
};
