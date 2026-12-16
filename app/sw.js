// Service worker (v1.0.2) : l'interface fonctionne hors connexion et se met à jour toute seule.
// Stratégie « réseau d'abord » pour les fichiers de l'application : dès qu'une nouvelle
// version est publiée, elle est utilisée ; sans réseau, la dernière version connue s'affiche.
// Les données (Supabase) ne sont jamais mises en cache ici.
const VERSION = 'v1.11.0';
const CACHE = 'mon-chauffeur-' + VERSION;
const SHELL = [
  './', 'index.html', 'manifest.webmanifest', 'css/app.css',
  'js/app.js', 'js/backend.js', 'js/config.js', 'js/ui.js',
  'js/lib/format.js', 'js/lib/finance.js', 'js/lib/invoice.js', 'js/lib/qr.js', 'js/lib/pdf.js', 'js/lib/xlsx.js',
  'js/views/auth.js', 'js/views/client.js', 'js/views/driver.js', 'js/views/shared.js',
  'js/views/billing.js', 'js/views/finance.js', 'js/views/planning.js',
  'js/views/admin.js', 'js/views/documents.js', 'js/views/slip.js', 'js/lib/slip.js', 'js/lib/push.js', 'js/lib/install.js', 'js/views/safety.js', 'js/views/pro.js', 'js/views/legal.js', 'js/views/subscription.js', 'js/lib/native.js', 'js/lib/pricing.js', 'js/lib/facturx.js', 'js/lib/erreurs.js', 'vendor/supabase.js',
  'icons/icon-192.png', 'icons/icon-512.png',
];

self.addEventListener('install', (e) => {
  e.waitUntil(caches.open(CACHE).then((c) => c.addAll(SHELL)).then(() => self.skipWaiting()));
});

self.addEventListener('activate', (e) => {
  e.waitUntil(caches.keys()
    .then((keys) => Promise.all(keys.filter((k) => k.startsWith('mon-chauffeur-') && k !== CACHE).map((k) => caches.delete(k))))
    .then(() => self.clients.claim()));
});

self.addEventListener('fetch', (e) => {
  const req = e.request;
  if (req.method !== 'GET') return;
  const url = new URL(req.url);
  if (url.origin !== location.origin) return; // API Supabase : toujours en direct
  e.respondWith(fetch(req).then((res) => {
    if (res.ok) { const copy = res.clone(); caches.open(CACHE).then((c) => c.put(req, copy)); }
    return res;
  }).catch(() => caches.match(req, { ignoreSearch: true }).then((hit) => hit || caches.match('index.html'))));
});

// Notification reçue alors que l'application est fermée ou en arrière-plan
self.addEventListener('push', (e) => {
  let d = {};
  try { d = e.data ? e.data.json() : {}; } catch { d = { title: 'Mon Chauffeur', body: e.data?.text() || '' }; }
  const hash = typeof d.hash === 'string' && d.hash.startsWith('/') ? d.hash : '/';
  e.waitUntil(self.clients.matchAll({ type: 'window', includeUncontrolled: true }).then((list) => {
    // application ouverte et visible : elle affiche déjà l'information elle-même
    if (list.some((c) => c.visibilityState === 'visible' && c.focused)) return;
    return self.registration.showNotification(d.title || 'Mon Chauffeur', {
      body: d.body || '', tag: hash, renotify: true, data: { hash },
      icon: 'icons/icon-192.png', badge: 'icons/icon-192.png', vibrate: [120, 60, 120] });
  }));
});

// Clic sur une notification : ouvre l'application au bon écran
self.addEventListener('notificationclick', (e) => {
  e.notification.close();
  const hash = e.notification.data?.hash || '/';
  e.waitUntil(self.clients.matchAll({ type: 'window', includeUncontrolled: true }).then((list) => {
    for (const c of list) { c.postMessage({ hash }); return c.focus(); }
    return self.clients.openWindow('./#' + hash);
  }));
});
