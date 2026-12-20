// Service worker: deixa o app funcionando offline e recebe PDFs pelo "Compartilhar" do Android.
const CACHE = 'leitor-__VERSION__';
const PRECACHE = __PRECACHE__;

self.addEventListener('install', (e) => {
  e.waitUntil(caches.open(CACHE).then((c) => c.addAll(PRECACHE)).then(() => self.skipWaiting()));
});

self.addEventListener('activate', (e) => {
  e.waitUntil(
    caches.keys()
      .then((keys) => Promise.all(keys.filter((k) => k.startsWith('leitor-') && k !== CACHE).map((k) => caches.delete(k))))
      .then(() => self.clients.claim()),
  );
});

// Isolamento entre origens (COOP/COEP): libera várias threads para a voz natural.
// O GitHub Pages não permite configurar cabeçalhos, então o service worker os acrescenta.
function isolate(res) {
  if (!res || res.status === 0 || (res.status >= 300 && res.status < 400) || res.type === 'opaque' || res.type === 'opaqueredirect') return res;
  const headers = new Headers(res.headers);
  headers.set('Cross-Origin-Opener-Policy', 'same-origin');
  headers.set('Cross-Origin-Embedder-Policy', 'credentialless');
  return new Response(res.body, { status: res.status, statusText: res.statusText, headers });
}

self.addEventListener('fetch', (e) => {
  const url = new URL(e.request.url);
  if (url.origin !== location.origin) return;
  const respondWith = e.respondWith.bind(e);
  e.respondWith = (p) => respondWith(Promise.resolve(p).then(isolate));

  if (e.request.method === 'POST' && url.pathname.endsWith('/share')) {
    e.respondWith((async () => {
      const form = await e.request.formData();
      const cache = await caches.open('shared-files');
      let i = 0;
      for (const f of form.getAll('pdf')) {
        if (!(f instanceof File)) continue;
        await cache.put(
          new Request(`./shared/${Date.now()}-${i++}`),
          new Response(f, { headers: { 'Content-Type': f.type || 'application/octet-stream', 'X-Filename': encodeURIComponent(f.name || 'documento.pdf') } }),
        );
      }
      return Response.redirect(new URL('./?shared=1', self.registration.scope).href, 303);
    })());
    return;
  }

  if (e.request.method !== 'GET') return;
  if (e.request.mode === 'navigate') {
    e.respondWith(fetch(e.request).catch(() => caches.match(new URL('./', self.registration.scope).href, { ignoreVary: true })));
    return;
  }
  // Motores do tradutor e do OCR: guardados no primeiro uso, para funcionarem sem internet.
  // (Os modelos de tradução já são guardados pelo próprio app, então ficam de fora daqui.)
  // (As vozes, grandes, também ficam a cargo do app, num cache próprio.)
  const engine = /\/(mt|ocr|tts)\//.test(url.pathname) && !/\/mt\/[a-z]{4}\//.test(url.pathname) && !/\/tts\/voices\//.test(url.pathname);
  if (engine) {
    e.respondWith(caches.open('engines-v1').then(async (c) => {
      const hit = await c.match(e.request, { ignoreVary: true, ignoreSearch: true });
      if (hit) return hit;
      const res = await fetch(e.request);
      if (res.ok) c.put(e.request, res.clone());
      return res;
    }));
    return;
  }
  e.respondWith(caches.match(e.request, { ignoreVary: true }).then((hit) => hit || fetch(e.request)));
});
