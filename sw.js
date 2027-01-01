const CACHE_NAME = 'phovavi-pwa-v57';

const APP_SHELL = [
  './',
  './index.html',
  './privacy.html',
  './styles.css',
  './app.js',
  './data.js',
  './data-extra.js',
  './i18n.js',
  './supabase-config.js',
  './manifest.json',
  './icons/icon.svg',
  './icons/icon-192.png',
  './icons/icon-512.png',
  './images/hero-hoian.jpg',
  './images/mi-quang.jpg',
  './images/cao-lau.jpg',
  './images/banh-mi-phuong.jpg',
  './images/banh-xeo.jpg',
  './images/hai-san-danang.jpg',
  './images/cafe-faifo.jpg',
  './images/cau-rong.jpg',
  './images/my-khe-beach.jpg',
  './images/ba-na-golden-bridge.jpg',
  './images/dinh-ban-co.jpg',
  './images/dong-huyen-khong.jpg',
  './images/chua-linh-ung.jpg',
  './images/rung-dua-bay-mau.jpg',
  './images/vinwonders-nam-hoian.jpg',
  './images/son-tra-marina.jpg',
  './images/og-cover.jpg',
];

self.addEventListener('install', (event) => {
  event.waitUntil(
    caches
      .open(CACHE_NAME)
      .then((cache) =>
        Promise.all(
          APP_SHELL.map((url) =>
            fetch(new Request(url, { cache: 'reload' })).then((res) => {
              if (res && res.ok) return cache.put(url, res);
            })
          )
        )
      )
      .then(() => self.skipWaiting())
  );
});

self.addEventListener('activate', (event) => {
  event.waitUntil(
    caches
      .keys()
      .then((keys) => Promise.all(keys.filter((k) => k !== CACHE_NAME).map((k) => caches.delete(k))))
      .then(() => self.clients.claim())
  );
});

self.addEventListener('fetch', (event) => {
  const req = event.request;
  if (req.method !== 'GET') return;

  const url = new URL(req.url);

  // Always fetch live API & Supabase data from network first
  if (url.pathname.startsWith('/api/') || url.hostname.includes('supabase.co')) {
    event.respondWith(
      fetch(req).catch(
        () => new Response(JSON.stringify({ offline: true }), { headers: { 'Content-Type': 'application/json' } })
      )
    );
    return;
  }

  if (url.origin === self.location.origin) {
    const isCodeOrDoc =
      req.mode === 'navigate' ||
      url.pathname.endsWith('.html') ||
      url.pathname.endsWith('.js') ||
      url.pathname.endsWith('.css') ||
      url.pathname === '/';

    if (isCodeOrDoc) {
      // Network-first for HTML/JS/CSS so data & code updates appear immediately when online
      event.respondWith(
        fetch(req, { cache: 'no-cache' })
          .then((res) => {
            if (res && res.status === 200) {
              const copy = res.clone();
              caches.open(CACHE_NAME).then((cache) => cache.put(req, copy));
            }
            return res;
          })
          .catch(() => caches.match(req))
      );
      return;
    }

    // Stale-while-revalidate for static images & icons
    event.respondWith(
      caches.match(req).then((cached) => {
        const networkFetch = fetch(req)
          .then((res) => {
            if (res && res.status === 200) {
              const copy = res.clone();
              caches.open(CACHE_NAME).then((cache) => cache.put(req, copy));
            }
            return res;
          })
          .catch(() => cached);
        return cached || networkFetch;
      })
    );
  }
});
