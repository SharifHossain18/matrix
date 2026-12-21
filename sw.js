const CACHE_NAME = 'dpdc-static-v3';
const API_CACHE = 'dpdc-api-v3';
const urlsToCache = [
    './',
    './index.html',
    './css/style.css',
    './js/app.js',
    './manifest.json',
    'https://fonts.googleapis.com/css2?family=Inter:wght@300;400;600;700&display=swap'
];

self.addEventListener('install', event => {
    self.skipWaiting();
    event.waitUntil(
        caches.open(CACHE_NAME)
            .then(cache => {
                return cache.addAll(urlsToCache);
            })
    );
});

async function handleApiRequest(request, url) {
    const cache = await caches.open(API_CACHE);
    const cacheKey = url.pathname;

    // Network-first so fresh DPDC balances & history appear immediately when online
    try {
        const response = await fetch(request);
        if (response.ok) {
            cache.put(cacheKey, response.clone());
            return response;
        }
    } catch (_) {}

    const cached = await cache.match(cacheKey);
    if (cached) return cached;

    return new Response(JSON.stringify([]), {
        headers: { 'Content-Type': 'application/json' }
    });
}

self.addEventListener('fetch', event => {
    if (event.request.method !== 'GET') return;
    const url = new URL(event.request.url);

    if (url.pathname.includes('balance.json') || url.pathname.includes('history.json')) {
        event.respondWith(handleApiRequest(event.request, url));
        return;
    }

    // Network-first for HTML/CSS/JS so dashboard fixes reach installed PWAs cleanly
    if (url.origin === self.location.origin && (event.request.mode === 'navigate' || /\.(html|css|js|json)$/i.test(url.pathname))) {
        event.respondWith(
            caches.open(CACHE_NAME).then(cache =>
                fetch(event.request).then(resp => {
                    if (resp && resp.ok) cache.put(event.request, resp.clone());
                    return resp;
                }).catch(() => cache.match(event.request))
            )
        );
        return;
    }

    event.respondWith(
        caches.match(event.request)
            .then(response => {
                if (response) {
                    return response;
                }
                return fetch(event.request).then(networkResponse => {
                    const clone = networkResponse.clone();
                    caches.open(CACHE_NAME).then(cache => {
                        cache.put(event.request, clone);
                    });
                    return networkResponse;
                });
            })
    );
});

self.addEventListener('activate', event => {
    event.waitUntil(self.clients.claim());
    const cacheWhitelist = [CACHE_NAME, API_CACHE];
    event.waitUntil(
        caches.keys().then(cacheNames => {
            return Promise.all(
                cacheNames.map(cacheName => {
                    if (cacheWhitelist.indexOf(cacheName) === -1) {
                        return caches.delete(cacheName);
                    }
                })
            );
        })
    );
});
