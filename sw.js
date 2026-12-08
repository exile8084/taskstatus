// taskstatus Service Worker (빌드 도구를 거치지 않는 수기 파일)
// - API 응답은 캐시하지 않는다.
// - 배포 시 정적 자산 구조가 바뀌면 `CACHE_NAME` 버전을 올린다.
const CACHE_NAME = 'taskstatus-static-v1';

const PRECACHE_URLS = [
  './',
  './index.html',
  './manifest.webmanifest',
  './icons/icon.svg',
  './icons/icon-192.png',
  './icons/icon-512.png',
  './icons/apple-touch-icon-180.png',
];

self.addEventListener('install', (event) => {
  event.waitUntil(
    caches
      .open(CACHE_NAME)
      // 브라우저 HTTP 캐시에 남은 이전 배포본이 precache 되지 않도록 reload 로 받는다.
      .then((cache) => cache.addAll(PRECACHE_URLS.map((url) => new Request(url, { cache: 'reload' }))))
      .then(() => self.skipWaiting()),
  );
});

self.addEventListener('activate', (event) => {
  event.waitUntil(
    caches
      .keys()
      .then((keys) =>
        Promise.all(
          keys
            .filter((key) => key.startsWith('taskstatus-') && key !== CACHE_NAME)
            .map((key) => caches.delete(key)),
        ),
      )
      .then(() => self.clients.claim()),
  );
});

self.addEventListener('fetch', (event) => {
  const { request } = event;
  if (request.method !== 'GET') return;

  const url = new URL(request.url);
  if (url.origin !== self.location.origin) return;

  // API 요청은 개입하지 않는다(항상 네트워크 직접 호출).
  if (url.pathname.includes('/api/') || url.search.includes('action=')) return;

  if (request.mode === 'navigate') {
    event.respondWith(handleNavigate(event));
  } else if (url.pathname.includes('/assets/')) {
    event.respondWith(cacheFirst(event));
  } else {
    event.respondWith(networkFirst(event));
  }
});

/** 정상 응답만 저장한다. 저장 실패(용량 초과 등)는 응답에 영향을 주지 않는다. */
function store(event, key, response) {
  if (response.status !== 200) return;
  const copy = response.clone();
  event.waitUntil(
    caches
      .open(CACHE_NAME)
      .then((cache) => cache.put(key, copy))
      .catch(() => undefined),
  );
}

async function fromCache(key) {
  const cache = await caches.open(CACHE_NAME);
  return cache.match(key);
}

// 페이지 이동: 네트워크 우선, 실패 시 캐시된 index.html
async function handleNavigate(event) {
  try {
    const response = await fetch(event.request);
    // 앱 진입 문서만 갱신해 오프라인 index.html 이 최신 자산 이름을 가리키게 한다.
    const path = new URL(event.request.url).pathname;
    const scopePath = new URL(self.registration.scope).pathname;
    if (path === scopePath || path === `${scopePath}index.html`) {
      store(event, './index.html', response);
    }
    return response;
  } catch {
    return (await fromCache('./index.html')) || Response.error();
  }
}

// Vite 해시 파일: 캐시 우선, 없으면 네트워크 후 저장
async function cacheFirst(event) {
  const cached = await fromCache(event.request);
  if (cached) return cached;
  const response = await fetch(event.request);
  store(event, event.request, response);
  return response;
}

// 그 밖의 정적 파일: 네트워크 우선, 실패 시 캐시
async function networkFirst(event) {
  try {
    const response = await fetch(event.request);
    store(event, event.request, response);
    return response;
  } catch {
    return (await fromCache(event.request)) || Response.error();
  }
}
