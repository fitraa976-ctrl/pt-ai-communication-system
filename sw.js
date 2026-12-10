// =====================================================
// Service worker: membuat web bisa dipasang seperti aplikasi
// dan halaman Darurat, Pustaka B3, Beranda (check-in), Lapor Bahaya, Inbox, baca pengumuman, serta P5M tetap terbuka tanpa internet.
//
// Aturan keamanan:
// - Hanya file milik situs ini yang disimpan (HTML, CSS, JS, font, gambar).
// - Permintaan ke Supabase (login, data, foto) TIDAK pernah disentuh
//   atau disimpan di sini. Data darurat offline disimpan oleh halamannya
//   sendiri, hanya untuk pengguna yang sudah login di perangkat itu.
//
// Setiap rilis: naikkan VERSION supaya semua HP mengambil file terbaru.
// =====================================================
const VERSION = "ptai-v8.5.0";

const PRECACHE = [
  "./",
  "index.html",
  "offline.html",
  "manifest.webmanifest",
  "assets/css/app.css",
  "assets/js/config.js",
  "assets/js/app.js",
  "assets/js/k3.js",
  "assets/js/pengumuman.js",
  "assets/js/vendor/supabase.js",
  "assets/fonts/plus-jakarta-sans-latin-400-normal.woff2",
  "assets/fonts/plus-jakarta-sans-latin-500-normal.woff2",
  "assets/fonts/plus-jakarta-sans-latin-600-normal.woff2",
  "assets/fonts/plus-jakarta-sans-latin-700-normal.woff2",
  "assets/fonts/plus-jakarta-sans-latin-800-normal.woff2",
  "assets/img/icon.svg",
  "assets/img/icon-192.png",
  "assets/img/badge-96.png",
  "assets/img/logo-mark.png",
  "assets/img/kantor-sm.jpg",
  "pekerja/darurat.html",
  "pekerja/b3.html",
  "pekerja/beranda.html",
  "pekerja/lapor.html",
  "pekerja/index.html",
  "pekerja/baca.html",
  "pekerja/p5m.html",
  "pekerja/hadir.html",
  "pekerja/inspeksi.html",
];

const SCOPE = new URL("./", self.location).pathname;

self.addEventListener("install", (event) => {
  event.waitUntil(
    caches.open(VERSION)
      .then((cache) => cache.addAll(PRECACHE.map((u) => new Request(u, { cache: "reload" }))))
      .then(() => self.skipWaiting())
  );
});

self.addEventListener("activate", (event) => {
  event.waitUntil(
    caches.keys()
      .then((keys) => Promise.all(keys.filter((k) => k.startsWith("ptai-") && k !== VERSION).map((k) => caches.delete(k))))
      .then(() => self.clients.claim())
  );
});

// File yang jarang berubah: ambil dari simpanan dulu
const isStatic = (path) => /\/assets\/(fonts|img)\//.test(path) || /\/assets\/js\/vendor\//.test(path);

self.addEventListener("fetch", (event) => {
  const req = event.request;
  if (req.method !== "GET") return;
  const url = new URL(req.url);
  // Supabase dan situs lain: biarkan lewat apa adanya
  if (url.origin !== self.location.origin || !url.pathname.startsWith(SCOPE)) return;

  const key = url.origin + url.pathname; // tanpa ?query

  if (req.mode === "navigate") {
    // Halaman: ambil versi terbaru dari internet; kalau offline pakai simpanan
    event.respondWith(
      fetch(req)
        .then((res) => {
          if (res.ok) caches.open(VERSION).then((c) => c.put(key, res.clone()));
          return res;
        })
        .catch(async () => {
          const hit = await caches.match(key);
          if (hit) return hit;
          // Alihkan ke halaman offline (bawa alamat asal supaya bisa "Coba lagi")
          const off = new URL("offline.html", self.location);
          off.searchParams.set("from", url.pathname + url.search);
          return Response.redirect(off.href, 302);
        })
    );
    return;
  }

  if (isStatic(url.pathname)) {
    event.respondWith(
      caches.match(key).then((hit) => hit || fetch(req).then((res) => {
        if (res.ok) caches.open(VERSION).then((c) => c.put(key, res.clone()));
        return res;
      }))
    );
    return;
  }

  // CSS/JS/manifest: utamakan internet supaya selalu versi terbaru
  event.respondWith(
    fetch(req)
      .then((res) => {
        if (res.ok) caches.open(VERSION).then((c) => c.put(key, res.clone()));
        return res;
      })
      .catch(() => caches.match(key).then((hit) => hit || Response.error()))
  );
});

// ---------- Notifikasi ke HP ----------
// Isi pesan dienkripsi oleh server dan hanya bisa dibuka oleh HP ini.
self.addEventListener("push", (event) => {
  let d = {};
  try { d = event.data ? event.data.json() : {}; } catch (_) { d = { body: event.data ? event.data.text() : "" }; }
  const opts = {
    body: d.body || "",
    icon: new URL("assets/img/icon-192.png", self.registration.scope).href,
    badge: new URL("assets/img/badge-96.png", self.registration.scope).href,
    data: { url: d.url || "" },
    lang: "id",
    timestamp: Date.now(),
    requireInteraction: !!d.sticky, // pengumuman Tinggi dan apel darurat tetap tampil sampai disentuh
    vibrate: d.sticky ? [300, 120, 300, 120, 300] : [200],
  };
  if (d.tag) { opts.tag = d.tag; opts.renotify = true; }
  event.waitUntil(self.registration.showNotification(d.title || "PT AI Energi Nusantara", opts));
});

self.addEventListener("notificationclick", (event) => {
  event.notification.close();
  const target = new URL(event.notification.data?.url || "", self.registration.scope).href;
  event.waitUntil((async () => {
    const wins = await self.clients.matchAll({ type: "window", includeUncontrolled: true });
    const open = wins.find((w) => w.url.startsWith(self.registration.scope));
    if (open) {
      await open.focus();
      if (open.navigate) return open.navigate(target).catch(() => self.clients.openWindow(target));
      return;
    }
    return self.clients.openWindow(target);
  })());
});
