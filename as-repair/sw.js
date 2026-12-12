// 오프라인(인터넷이 안 될 때)에도 앱이 열리도록 파일을 저장해 둠
const VERSION = 'as-repair-v17';
const SHELL = ['./', 'index.html', 'styles.css', 'app.js', 'db.js', 'cloud.js', 'excel.js', 'manifest.webmanifest',
  'vendor/xlsx.full.min.js', 'vendor/supabase.min.js', 'vendor/html2canvas.min.js', 'icons/icon.svg', 'icons/icon-180.png', 'icons/icon-192.png', 'icons/icon-512.png'];

self.addEventListener('install', e => {
  e.waitUntil(caches.open(VERSION).then(c => c.addAll(SHELL)).then(() => self.skipWaiting()));
});
self.addEventListener('activate', e => {
  e.waitUntil(caches.keys()
    .then(keys => Promise.all(keys.filter(k => k.startsWith('as-repair-') && k !== VERSION).map(k => caches.delete(k))))
    .then(() => self.clients.claim()));
});
self.addEventListener('fetch', e => {
  const req = e.request;
  if (req.method !== 'GET') return;
  const url = new URL(req.url);
  if (url.origin !== location.origin) return;
  if (url.pathname.includes('/vendor/')) {
    // 큰 라이브러리: 캐시 우선
    e.respondWith(caches.match(req, { ignoreSearch: true }).then(hit => hit || fetch(req)));
    return;
  }
  // 앱 파일: 네트워크 우선, 안 되면 저장해 둔 것
  e.respondWith(fetch(new Request(req, { cache: 'no-cache' })).then(res => {
    if (res.ok) { const copy = res.clone(); caches.open(VERSION).then(c => c.put(req, copy)); }
    return res;
  }).catch(() => caches.match(req, { ignoreSearch: true }).then(r => r || caches.match('index.html'))));
});
