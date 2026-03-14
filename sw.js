/**
 * sw.js — Service Worker OutdoorGym
 *
 * Stratégies :
 *   - Assets statiques (HTML, JS, CSS, fonts) → Cache-first avec fallback réseau
 *   - API /api/spots (GET)                    → Network-first avec fallback cache
 *   - Toute autre requête                     → Network-first
 */

const CACHE_NAME    = 'outdoorgym-v1';
const CACHE_OFFLINE = 'outdoorgym-offline-v1';

const STATIC_ASSETS = [
  '/',
  '/outdoorgym.html',
  '/manifest.json',
  '/icons/icon-192.svg',
  '/icons/icon-512.svg',
  'https://cdnjs.cloudflare.com/ajax/libs/leaflet/1.9.4/leaflet.min.css',
  'https://cdnjs.cloudflare.com/ajax/libs/leaflet/1.9.4/leaflet.min.js',
  'https://fonts.googleapis.com/css2?family=Bebas+Neue&family=DM+Sans:wght@300;400;500&family=Space+Mono:wght@400;700&display=swap',
];

// ── Installation : mise en cache des assets statiques ────────────────────────

self.addEventListener('install', event => {
  event.waitUntil(
    caches.open(CACHE_NAME)
      .then(cache => cache.addAll(STATIC_ASSETS))
      .then(() => self.skipWaiting())
  );
});

// ── Activation : nettoyage des anciens caches ─────────────────────────────────

self.addEventListener('activate', event => {
  event.waitUntil(
    caches.keys().then(keys =>
      Promise.all(
        keys
          .filter(k => k !== CACHE_NAME && k !== CACHE_OFFLINE)
          .map(k => caches.delete(k))
      )
    ).then(() => self.clients.claim())
  );
});

// ── Fetch : logique de cache selon la requête ─────────────────────────────────

self.addEventListener('fetch', event => {
  const { request } = event;
  const url = new URL(request.url);

  // API GET /api/spots → Network-first, fallback cache
  if (url.pathname.startsWith('/api/spots') && request.method === 'GET') {
    event.respondWith(networkFirstWithCache(request));
    return;
  }

  // Requêtes POST (vote, signalement) → réseau uniquement, pas de cache
  if (request.method !== 'GET') return;

  // Assets statiques → Cache-first
  event.respondWith(cacheFirst(request));
});

// ── Helpers ───────────────────────────────────────────────────────────────────

async function cacheFirst(request) {
  const cached = await caches.match(request);
  if (cached) return cached;
  try {
    const response = await fetch(request);
    if (response.ok) {
      const cache = await caches.open(CACHE_NAME);
      cache.put(request, response.clone());
    }
    return response;
  } catch {
    // Si offline et pas en cache : renvoie la page principale
    return caches.match('/outdoorgym.html');
  }
}

async function networkFirstWithCache(request) {
  try {
    const response = await fetch(request);
    if (response.ok) {
      const cache = await caches.open(CACHE_NAME);
      cache.put(request, response.clone());
    }
    return response;
  } catch {
    const cached = await caches.match(request);
    if (cached) return cached;
    // Réponse de secours : liste vide
    return new Response(
      JSON.stringify({ count: 0, spots: [], offline: true }),
      { headers: { 'Content-Type': 'application/json' } }
    );
  }
}
