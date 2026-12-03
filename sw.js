// Caches the app shell so it opens offline. Task data comes from GitHub
// (never cached here); the app keeps its own last-synced copy.
const VERSION = 'tasks-v41';
const SHELL = ['./', 'index.html', 'styles.css', 'app.js', 'manifest.webmanifest',
  'core/format.js', 'core/quickadd.js', 'core/workspace.js', 'core/github.js', 'core/local.js', 'core/undo.js', 'core/order.js', 'core/briefs.js', 'core/staleness.js',
  'icons/icon.svg', 'icons/apple-touch-icon.png', 'icons/icon-192.png', 'icons/icon-512.png'];

self.addEventListener('install', (e) => {
  e.waitUntil(caches.open(VERSION).then((c) => c.addAll(SHELL.map((u) => new Request(u, { cache: 'reload' })))).then(() => self.skipWaiting()));
});
self.addEventListener('activate', (e) => {
  e.waitUntil(caches.keys().then((keys) => Promise.all(keys.filter((k) => k !== VERSION).map((k) => caches.delete(k)))).then(() => self.clients.claim()));
});
// Cache first: the app opens instantly, without waiting on the network.
// Each release changes VERSION, so the browser sees a new sw.js, installs
// fresh files in the background and the page reloads once onto them
// (see the controllerchange handler in app.js).
self.addEventListener('fetch', (e) => {
  const url = new URL(e.request.url);
  if (e.request.method !== 'GET' || url.origin !== location.origin) return;
  const key = e.request.mode === 'navigate' ? 'index.html' : e.request;
  e.respondWith(
    caches.open(VERSION).then((c) => c.match(key, { ignoreSearch: true }).then((hit) => hit || fetch(e.request).then((res) => {
      if (res.ok) c.put(e.request, res.clone());
      return res;
    })))
  );
});
