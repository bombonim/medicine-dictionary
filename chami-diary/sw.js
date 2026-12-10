// 오프라인에서도 열리도록 앱 파일과 인식 모델을 캐시
// 같은 주소의 /family/(우리가족), /as/(AS 수리내역) 파일과 캐시는 건드리지 않음
const VERSION = 'chami-v18';
const SHELL = ['./', 'index.html', 'styles.css', 'app.js', 'db.js', 'analyze.js', 'health.js', 'notify.js', 'sync.js', 'manifest.webmanifest',
  'icons/icon.svg', 'icons/icon-180.png', 'icons/icon-192.png', 'icons/icon-512.png'];
const RUNTIME = 'chami-runtime';

self.addEventListener('install', e => {
  e.waitUntil(caches.open(VERSION).then(c => c.addAll(SHELL)).then(() => self.skipWaiting()));
});
self.addEventListener('activate', e => {
  e.waitUntil(caches.keys()
    .then(keys => Promise.all(keys.filter(k => k.startsWith('chami-') && k !== VERSION && k !== RUNTIME).map(k => caches.delete(k))))
    .then(() => self.clients.claim()));
});
self.addEventListener('fetch', e => {
  const req = e.request;
  if (req.method !== 'GET') return;
  const url = new URL(req.url);
  if (url.origin === location.origin && !url.pathname.includes('/family/') && !url.pathname.includes('/as/')) {
    // 앱 파일: 네트워크 우선, 실패하면 캐시
    e.respondWith(fetch(new Request(req, { cache: 'no-cache' })).then(res => {
      const copy = res.clone();
      caches.open(VERSION).then(c => c.put(req, copy));
      return res;
    }).catch(() => caches.match(req, { ignoreSearch: true }).then(r => r || caches.match('index.html'))));
  } else if (/cdn\.jsdelivr\.net|storage\.googleapis\.com/.test(url.host)) {
    // 라이브러리·모델·폰트: 캐시 우선 (버전 고정 URL)
    e.respondWith(caches.open(RUNTIME).then(c => c.match(req).then(hit => hit || fetch(req).then(res => {
      if (res.ok || res.type === 'opaque') c.put(req, res.clone());
      return res;
    }))));
  }
});
