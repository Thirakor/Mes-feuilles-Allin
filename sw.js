/* Service worker : l'appli s'ouvre même sans réseau, et prend la nouvelle version dès qu'il y en a une.
   Réseau faible (une barre dans la cour d'une ferme) : on n'attend pas le réseau plus de 3 secondes, la copie gardée s'ouvre.
   Supabase (compte, synchro, IA) n'est jamais mis en cache : toujours en direct. */
const CACHE = "feuilles-v28";
const SHELL = ["./", "index.html", "fonts/barlow-condensed-latin-600-normal.woff2", "fonts/barlow-condensed-latin-700-normal.woff2", "fonts/barlow-condensed-latin-800-normal.woff2", "fonts/barlow-latin-400-normal.woff2", "fonts/barlow-latin-500-normal.woff2", "fonts/barlow-latin-600-normal.woff2", "supabase-shim.js", "lib/supabase-2.119.0.js", "lib/jspdf-2.5.1.umd.min.js", "manifest.json", "icons/icon-192.png", "icons/icon-512.png", "icons/apple-touch-icon.png"];
const ATTENTE = 3000; // ms

self.addEventListener("install", e => {
  e.waitUntil(caches.open(CACHE).then(c => c.addAll(SHELL)).then(() => self.skipWaiting()));
});
self.addEventListener("activate", e => {
  e.waitUntil(caches.keys().then(ks => Promise.all(ks.filter(k => k !== CACHE).map(k => caches.delete(k)))).then(() => self.clients.claim()));
});
self.addEventListener("fetch", e => {
  const req = e.request;
  if (req.method !== "GET") return;
  const url = new URL(req.url);
  if (url.origin !== self.location.origin) return; // Supabase et le reste : toujours en direct
  // bibliothèques en version fixe (le nom change à chaque version) : la copie gardée d'abord
  if (url.pathname.includes("/lib/")) {
    e.respondWith(caches.match(req).then(hit => hit || fetch(req).then(r => { if (r.ok) { const c = r.clone(); caches.open(CACHE).then(ca => ca.put(req, c)); } return r; })));
    return;
  }
  // fichiers de l'appli : d'abord le réseau (pour avoir les mises à jour), sinon la copie gardée au bout de 3 s
  const net = fetch(req).then(r => {
    if (r.ok) { const c = r.clone(); caches.open(CACHE).then(ca => ca.put(req, c)); }
    return r;
  });
  const copie = () => caches.match(req, { ignoreSearch: true }).then(r => r || (req.mode === "navigate" ? caches.match("index.html") : undefined));
  e.respondWith(new Promise(ok => {
    let fini = false;
    const t = setTimeout(() => copie().then(r => { if (r && !fini) { fini = true; ok(r); } }), ATTENTE);
    net.then(r => { if (!fini) { fini = true; clearTimeout(t); ok(r); } })
      .catch(() => copie().then(r => { if (!fini) { fini = true; clearTimeout(t); ok(r || Response.error()); } }));
  }));
});
