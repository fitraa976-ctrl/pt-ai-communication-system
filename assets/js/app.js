// =====================================================
// Fungsi bersama semua halaman
// =====================================================
(function () {
  const cfg = window.APP_CONFIG;

  // "Ingat saya" tidak dicentang: sesi hanya berlaku selama tab browser terbuka.
  // Tab atau browser baru akan diminta login lagi (cocok untuk HP/komputer bersama).
  try {
    if (localStorage.getItem("ptai-remember") === "0" && !sessionStorage.getItem("ptai-tab")) {
      Object.keys(localStorage).filter((k) => k.startsWith("ptai-auth") || k === "ptai-profile").forEach((k) => localStorage.removeItem(k));
    }
    sessionStorage.setItem("ptai-tab", "1");
  } catch (_) {}

  const sb =window.supabase.createClient(cfg.supabaseUrl, cfg.supabaseKey, {
    auth: { persistSession: true, autoRefreshToken: true, storageKey: "ptai-auth" },
  });

  const ROLE_LABEL = { admin: "Administrator", hse: "HSE Team", employee: "Pekerja" };
  const HOME = { admin: "admin/index.html", hse: "hse/index.html", employee: "pekerja/beranda.html" };

  // Jalur ke folder utama situs (diisi tiap halaman lewat <body data-root="../">)
  const root = () => document.body.dataset.root || "";

  function go(path) {
    window.location.href = root() + path;
  }

  function nikToEmail(nik) {
    return `${String(nik).trim().toLowerCase()}@${cfg.emailDomain}`;
  }

  function esc(value) {
    return String(value ?? "")
      .replace(/&/g, "&amp;")
      .replace(/</g, "&lt;")
      .replace(/>/g, "&gt;")
      .replace(/"/g, "&quot;")
      .replace(/'/g, "&#39;");
  }

  function fmtDateTime(value) {
    if (!value) return "–";
    return new Date(value).toLocaleString("id-ID", {
      timeZone: "Asia/Jakarta",
      day: "numeric",
      month: "short",
      year: "numeric",
      hour: "2-digit",
      minute: "2-digit",
    });
  }

  function fmtDate(value) {
    if (!value) return "–";
    return new Date(value + "T00:00:00").toLocaleDateString("id-ID", {
      day: "numeric",
      month: "long",
      year: "numeric",
    });
  }

  function toast(message, type = "ok", ms = 0) {
    let area = document.getElementById("toast-area");
    if (!area) {
      area = document.createElement("div");
      area.id = "toast-area";
      area.setAttribute("role", "status");
      area.setAttribute("aria-live", "polite");
      document.body.appendChild(area);
    }
    const el = document.createElement("div");
    el.className = "toast" + (type === "error" ? " error" : "");
    el.textContent = message;
    area.appendChild(el);
    setTimeout(() => el.remove(), ms || (type === "error" ? 6000 : 3500));
  }

  // Password sementara yang mudah dibacakan (tanpa huruf/angka yang mirip: 0/O, 1/l/I)
  function tempPassword() {
    const words = ["Aman", "Helm", "Rompi", "Sarung", "Sepatu", "Kacamata", "Masker", "Tangga", "Pagar", "Rambu"];
    const arr = new Uint32Array(2);
    crypto.getRandomValues(arr);
    const word = words[arr[0] % words.length];
    const num = String(arr[1] % 9000 + 1000);
    return `${word}${num}!`;
  }

  // Gagal karena tidak ada internet (bukan karena akun/izin)?
  function isNetworkError(err) {
    if (!err) return false;
    if (err.name === "AuthRetryableFetchError") return true;
    return /failed to fetch|networkerror|load failed|network request failed|fetch/i.test(String(err.message || err));
  }

  async function currentProfile() {
    const { data: sessionData, error: sessionError } = await sb.auth.getSession();
    const session = sessionData?.session;
    if (!session) return { session: null, profile: null, error: sessionError || null };
    const { data: profile, error } = await sb
      .from("profiles")
      .select("id, nik, full_name, role, employee_id, is_active, must_change_password, last_login_at")
      .eq("id", session.user.id)
      .maybeSingle();
    // Simpan ringkasan profil untuk mode offline (halaman Darurat & B3)
    try {
      if (profile) localStorage.setItem("ptai-profile", JSON.stringify(profile));
    } catch (_) {}
    return { session, profile, error: error || null };
  }

  // Profil tersimpan, hanya dipakai saat offline dan hanya bila
  // sesi login di perangkat ini masih milik orang yang sama.
  function cachedProfile() {
    try {
      const p = JSON.parse(localStorage.getItem("ptai-profile") || "null");
      const auth = JSON.parse(localStorage.getItem("ptai-auth") || "null");
      const uid = auth?.user?.id;
      return p && uid && p.id === uid && p.is_active ? p : null;
    } catch (_) { return null; }
  }

  async function signOut(reason) {
    const uid = (await sb.auth.getSession()).data?.session?.user?.id;
    const pending = uid ? await outbox.count(uid) : 0;
    if (pending && !window.confirm(`Masih ada ${pending} kiriman yang menunggu sinyal (laporan bahaya atau check-in). Jika keluar sekarang, kiriman itu dihapus dari HP ini. Tetap keluar?`)) return;
    if (uid) await outbox.clear(uid);
    const { error } = await sb.auth.signOut();
    if (error) await sb.auth.signOut({ scope: "local" }); // tetap keluar walau offline
    try {
      Object.keys(localStorage)
        .filter((k) => k === "ptai-profile" || k.startsWith("ptai-offline-"))
        .forEach((k) => localStorage.removeItem(k));
    } catch (_) {}
    go("index.html" + (reason ? `?pesan=${reason}` : ""));
  }

  // Penjaga halaman: cek login, status akun, wajib ganti password, dan peran.
  // offline: true → halaman boleh dibuka tanpa internet (Darurat, B3).
  async function guard({ roles = null, allowMustChange = false, offline = false } = {}) {
    // Perangkat jelas sedang offline: jangan tunggu koneksi yang pasti gagal
    if (!navigator.onLine) {
      const cached = offline ? cachedProfile() : null;
      if (cached && (!roles || roles.includes(cached.role))) return { ...cached, offline: true };
      go("offline.html?from=" + encodeURIComponent(location.pathname + location.search));
      return null;
    }
    const { session, profile, error } = await currentProfile();
    if (!profile && (isNetworkError(error) || !navigator.onLine)) {
      const cached = offline ? cachedProfile() : null;
      if (cached && (!roles || roles.includes(cached.role))) return { ...cached, offline: true };
      go("offline.html?from=" + encodeURIComponent(location.pathname + location.search));
      return null;
    }
    if (!session) {
      // Simpan halaman tujuan (mis. link pengumuman dari WhatsApp) agar dibuka setelah login
      try { sessionStorage.setItem("ptai-next", location.href); } catch (_) { /* abaikan */ }
      go("index.html");
      return null;
    }
    if (!profile) {
      await signOut("tanpa-profil");
      return null;
    }
    if (!profile.is_active) {
      await signOut("nonaktif");
      return null;
    }
    if (profile.must_change_password && !allowMustChange) {
      go("ganti-password.html");
      return null;
    }
    if (roles && !roles.includes(profile.role)) {
      go(HOME[profile.role]);
      return null;
    }
    return profile;
  }

  const NAV = {
    admin: [
      { href: "admin/index.html", label: "Kelola Akun" },
      { href: "hse/pengumuman.html", label: "Pengumuman" },
      { href: "hse/bahaya.html", label: "Laporan Bahaya" },
      { href: "hse/laporan.html", label: "Laporan" },
      { href: "hse/karyawan.html", label: "Data Karyawan" },
      { href: "admin/audit.html", label: "Audit Log" },
    ],
    hse: [
      { href: "hse/index.html", label: "Dashboard" },
      { href: "hse/pengumuman.html", label: "Pengumuman" },
      { href: "hse/bahaya.html", label: "Laporan Bahaya", hazardBadge: true },
      { href: "hse/p5m.html", label: "P5M" },
      { href: "hse/konten.html", label: "Konten K3" },
      { href: "hse/laporan.html", label: "Laporan" },
      { href: "hse/karyawan.html", label: "Data Karyawan" },
      { href: "hse/master.html", label: "Master Data" },
    ],
    employee: [
      { href: "pekerja/beranda.html", label: "Beranda", icon: "home", bottom: true },
      { href: "pekerja/index.html", label: "Inbox", badge: true, icon: "inbox", bottom: true },
      { href: "pekerja/lapor.html", label: "Lapor Bahaya", short: "Lapor", icon: "alert", bottom: true },
      { href: "pekerja/p5m.html", label: "P5M", icon: "book", bottom: true },
      { href: "pekerja/darurat.html", label: "Darurat", icon: "sos", bottom: true },
      { href: "pekerja/riwayat.html", label: "Riwayat" },
      { href: "pekerja/profil.html", label: "Profil" },
    ],
  };

  const ICONS = {
    home: '<path d="M3 11.5 12 4l9 7.5V20a1 1 0 0 1-1 1h-5v-6H9v6H4a1 1 0 0 1-1-1v-8.5Z"/>',
    inbox: '<path d="M4 5h16v14H4z"/><path d="M4 13h4l2 3h4l2-3h4"/>',
    alert: '<path d="M12 3 2 20h20L12 3Z"/><path d="M12 10v4"/><circle cx="12" cy="17" r=".6"/>',
    book: '<path d="M4 5a2 2 0 0 1 2-2h13v16H6a2 2 0 0 0-2 2V5Z"/><path d="M8 7h7M8 11h7"/>',
    sos: '<circle cx="12" cy="12" r="9"/><path d="M12 7v6"/><circle cx="12" cy="16.5" r=".6"/>',
  };
  const icon = (k) => `<svg viewBox="0 0 24 24" width="22" height="22" fill="none" stroke="currentColor" stroke-width="1.9" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true">${ICONS[k] || ""}</svg>`;

  const LOGO = `<svg width="22" height="22" viewBox="0 0 24 24" aria-hidden="true"><path d="M12 2 3 6v6c0 5 3.8 9.3 9 10 5.2-.7 9-5 9-10V6l-9-4Z" fill="#059669"/><path d="M10.6 7h2.8v3.6H17v2.8h-3.6V17h-2.8v-3.6H7v-2.8h3.6V7Z" fill="#fff"/></svg>`;

  // Bangun kepala halaman (logo, menu, akun)
  function renderShell(profile, current) {
    const links = (NAV[profile.role] || [])
      .map(
        (n) =>
          `<a href="${root()}${n.href}"${n.href === current ? ' aria-current="page"' : ""}>${esc(n.label)}${n.badge ? ' <span class="nav-badge hidden" data-inbox-badge></span>' : ""}${n.hazardBadge ? ' <span class="nav-badge urgent hidden" data-hazard-badge></span>' : ""}</a>`
      )
      .join("");

    const header = document.createElement("header");
    header.innerHTML = `
      <div class="hazard"></div>
      <div class="topbar">
        <div class="topbar-inner">
          <a class="brand" href="${root()}${HOME[profile.role]}">
            <span class="brand-mark">${LOGO}</span>
            <span class="brand-name">PT AI Energi Nusantara<span>Portal K3</span></span>
          </a>
          <div class="user-menu">
            <button class="user-btn" type="button" aria-haspopup="true" aria-expanded="false">
              <span>${esc(profile.full_name.split(" ")[0])}</span>
              ${profile.full_name.split(" ")[0] === ROLE_LABEL[profile.role] ? "" : `<span class="role">${esc(ROLE_LABEL[profile.role])}</span>`}
            </button>
            <div class="user-drop hidden" role="menu">
              <div class="who">
                <strong>${esc(profile.full_name)}</strong><br>
                <span class="muted small">NIK ${esc(profile.nik)}, ${esc(ROLE_LABEL[profile.role])}</span>
              </div>
              <button role="menuitem" type="button" class="hidden" data-install>Pasang aplikasi di HP</button>
              <a role="menuitem" href="${root()}ganti-password.html">Ganti password</a>
              <button role="menuitem" type="button" data-logout>Keluar</button>
            </div>
          </div>
        </div>
      </div>
      <nav class="nav" aria-label="Menu utama"><div class="nav-inner">${links}</div></nav>`;
    document.body.prepend(header);

    const btn = header.querySelector(".user-btn");
    const drop = header.querySelector(".user-drop");
    btn.addEventListener("click", (e) => {
      e.stopPropagation();
      const open = drop.classList.toggle("hidden") === false;
      btn.setAttribute("aria-expanded", String(open));
    });
    document.addEventListener("click", () => {
      drop.classList.add("hidden");
      btn.setAttribute("aria-expanded", "false");
    });
    header.querySelector("[data-logout]").addEventListener("click", () => signOut("keluar"));
    // Menu bawah di HP (portal pekerja)
    const bottom = (NAV[profile.role] || []).filter((n) => n.bottom);
    if (bottom.length) {
      const bar = document.createElement("nav");
      bar.className = "bottom-nav";
      bar.setAttribute("aria-label", "Menu cepat");
      bar.innerHTML = bottom.map((n) => `<a href="${root()}${n.href}"${n.href === current ? ' aria-current="page"' : ""} class="${n.icon === "sos" ? "is-sos" : ""}">
        <span class="bn-icon">${icon(n.icon)}${n.badge ? '<span class="nav-badge hidden" data-inbox-badge></span>' : ""}</span>
        <span>${esc(n.short || n.label)}</span></a>`).join("");
      document.body.appendChild(bar);
      document.body.classList.add("has-bottom-nav");
    }
    header.querySelectorAll("[data-install]").forEach((b) => b.addEventListener("click", promptInstall));
    updateInstallUI();
    outboxUser = profile.id;
    if (profile.offline) return; // badge butuh internet; halaman menampilkan pesan offline sendiri
    flushOutbox();
    if (profile.role === "employee") refreshInboxBadge();
    if (profile.role === "hse") refreshHazardBadge();
  }

  // ---------- Pasang sebagai aplikasi (PWA) ----------
  let installEvent = null;
  const isStandalone = () => window.matchMedia("(display-mode: standalone)").matches || navigator.standalone === true;
  const isIOS = () => /iphone|ipad|ipod/i.test(navigator.userAgent) || (navigator.platform === "MacIntel" && navigator.maxTouchPoints > 1);
  function canInstall() {
    return !isStandalone() && (!!installEvent || isIOS());
  }
  function updateInstallUI() {
    const show = canInstall();
    document.querySelectorAll("[data-install]").forEach((el) => el.classList.toggle("hidden", !show));
  }
  async function promptInstall() {
    if (installEvent) {
      installEvent.prompt();
      const { outcome } = await installEvent.userChoice;
      installEvent = null;
      updateInstallUI();
      if (outcome === "accepted") toast("Aplikasi sedang dipasang di HP Anda.");
      return;
    }
    if (isIOS()) {
      toast("Di iPhone: buka di Safari, ketuk tombol Bagikan (kotak dengan panah ke atas), lalu pilih \"Tambah ke Layar Utama\".", "ok", 9000);
      return;
    }
    toast("Buka menu browser (titik tiga), lalu pilih \"Instal aplikasi\" atau \"Tambahkan ke layar utama\".", "ok", 9000);
  }
  window.addEventListener("beforeinstallprompt", (e) => {
    e.preventDefault();
    installEvent = e;
    updateInstallUI();
  });
  window.addEventListener("appinstalled", () => {
    installEvent = null;
    updateInstallUI();
  });

  // Daftarkan service worker (hanya di https atau localhost)
  if ("serviceWorker" in navigator && (location.protocol === "https:" || location.hostname === "localhost" || location.hostname === "127.0.0.1")) {
    window.addEventListener("load", () => {
      navigator.serviceWorker.register(root() + "sw.js").catch(() => { /* web tetap jalan tanpa offline */ });
    });
  }

  async function refreshHazardBadge() {
    const els = document.querySelectorAll("[data-hazard-badge]");
    if (!els.length) return;
    const { count } = await sb.from("hazard_reports").select("id", { count: "exact", head: true }).eq("status", "baru");
    els.forEach((el) => { el.textContent = count || 0; el.classList.toggle("hidden", !count); });
  }

  // Jumlah pengumuman yang masih perlu ditindaklanjuti pekerja
  async function pendingAnnouncements() {
    const { data } = await sb
      .from("announcement_recipients")
      .select("announcement_id, opened_at, confirmed_at, announcements(status, expires_at, confirm_type, priority)");
    return (data || []).filter((r) => {
      const a = r.announcements;
      if (!a || a.status !== "published") return false;
      if (a.expires_at && new Date(a.expires_at) <= new Date()) return false;
      return a.confirm_type === "open" ? !r.opened_at : !r.confirmed_at;
    });
  }

  async function refreshInboxBadge() {
    const els = document.querySelectorAll("[data-inbox-badge]");
    if (!els.length) return;
    const list = await pendingAnnouncements();
    els.forEach((el) => {
      el.textContent = list.length;
      el.classList.toggle("hidden", list.length === 0);
      el.classList.toggle("urgent", list.some((r) => r.announcements.priority === "HIGH"));
    });
  }

  // Panggil Edge Function kelola akun; kembalikan pesan error yang jelas
  async function callAdmin(action, payload = {}) {
    const { data, error } = await sb.functions.invoke("admin-users", {
      body: { action, ...payload },
    });
    if (error) {
      let message = "Permintaan gagal. Periksa koneksi lalu coba lagi.";
      try {
        const body = await error.context.json();
        if (body?.error) message = body.error;
      } catch (_) { /* biarkan pesan umum */ }
      throw new Error(message);
    }
    if (!data?.ok) throw new Error(data?.error || "Permintaan gagal.");
    return data;
  }

  // ---------- Foto karyawan (penyimpanan privat) ----------
  const PHOTO_BUCKET = "employee-photos";

  // Ubah gambar apa pun jadi JPEG maks. 600 px agar ringan dan seragam
  function compressImage(file, maxSize = 600, quality = 0.85) {
    return new Promise((resolve, reject) => {
      const url = URL.createObjectURL(file);
      const img = new Image();
      img.onload = () => {
        const scale = Math.min(1, maxSize / Math.max(img.width, img.height));
        const canvas = document.createElement("canvas");
        canvas.width = Math.round(img.width * scale);
        canvas.height = Math.round(img.height * scale);
        canvas.getContext("2d").drawImage(img, 0, 0, canvas.width, canvas.height);
        URL.revokeObjectURL(url);
        canvas.toBlob((blob) => (blob ? resolve(blob) : reject(new Error("Foto gagal diproses."))), "image/jpeg", quality);
      };
      img.onerror = () => {
        URL.revokeObjectURL(url);
        reject(new Error("File bukan gambar yang valid."));
      };
      img.src = url;
    });
  }

  async function uploadEmployeePhoto(employeeId, file) {
    const blob = await compressImage(file);
    const path = `${employeeId}/foto.jpg`;
    const { error } = await sb.storage.from(PHOTO_BUCKET).upload(path, blob, {
      upsert: true,
      contentType: "image/jpeg",
      cacheControl: "60",
    });
    if (error) throw new Error("Foto gagal diunggah: " + error.message);
    const { error: upErr } = await sb.from("employees").update({ photo_path: path }).eq("id", employeeId);
    if (upErr) throw new Error("Foto terunggah tetapi gagal ditautkan: " + upErr.message);
    return path;
  }

  // Link sementara (1 jam) untuk menampilkan foto privat
  async function photoUrls(paths) {
    const list = [...new Set(paths.filter(Boolean))];
    if (!list.length) return {};
    const { data } = await sb.storage.from(PHOTO_BUCKET).createSignedUrls(list, 3600);
    const map = {};
    (data || []).forEach((d) => { if (d.signedUrl) map[d.path] = d.signedUrl; });
    return map;
  }

  function initials(name) {
    return String(name || "?").split(/\s+/).filter(Boolean).slice(0, 2).map((w) => w[0].toUpperCase()).join("");
  }

  // Halaman tujuan setelah login: link yang tadi dibuka, bila masih di situs ini dan sesuai peran
  function takeNext(role) {
    let next = null;
    try {
      next = sessionStorage.getItem("ptai-next");
      sessionStorage.removeItem("ptai-next");
    } catch (_) { return null; }
    if (!next) return null;
    const base = new URL(root() || "./", location.href).href;
    if (!next.startsWith(base)) return null;
    const rel = next.slice(base.length);
    const area = { admin: ["admin/", "hse/pengumuman", "hse/karyawan", "hse/laporan", "hse/bahaya"], hse: ["hse/"], employee: ["pekerja/"] }[role] || [];
    return area.some((p) => rel.startsWith(p)) ? rel : null;
  }

  // ---------- Kotak keluar: kiriman yang menunggu sinyal (lokasi terpencil) ----------
  // Disimpan di IndexedDB perangkat ini, per pengguna. Isi: laporan bahaya (+ foto) dan check-in shift.
  const outbox = (() => {
    let dbp = null;
    const open = () => dbp || (dbp = new Promise((res, rej) => {
      const r = indexedDB.open("ptai-outbox", 1);
      r.onupgradeneeded = () => r.result.createObjectStore("items", { keyPath: "id", autoIncrement: true });
      r.onsuccess = () => res(r.result);
      r.onerror = () => rej(r.error);
    }));
    const tx = async (mode, fn) => {
      const db = await open();
      return new Promise((res, rej) => {
        const t = db.transaction("items", mode);
        const out = fn(t.objectStore("items"));
        t.oncomplete = () => res(out && "result" in out ? out.result : undefined);
        t.onerror = () => rej(t.error);
      });
    };
    return {
      async add(item) { return tx("readwrite", (st) => st.add({ ...item, created_at: item.created_at || new Date().toISOString() })); },
      async list(owner) {
        try { return ((await tx("readonly", (st) => st.getAll())) || []).filter((x) => x.owner === owner); } catch (_) { return []; }
      },
      async remove(id) { return tx("readwrite", (st) => st.delete(id)); },
      async count(owner) { return (await this.list(owner)).length; },
      async clear(owner) { for (const x of await this.list(owner)) await this.remove(x.id); },
    };
  })();

  let outboxUser = null;
  let flushing = false;
  async function sendItem(item) {
    if (item.kind === "checkin") {
      const { error } = await sb.rpc("shift_checkin", { p_status: item.payload.status, p_at: item.created_at });
      return { error };
    }
    if (item.kind === "ann-open") {
      const { error } = await sb.rpc("open_announcement", { p_id: item.payload.id });
      return { error };
    }
    if (item.kind === "ann-confirm") {
      const { data, error } = await sb.rpc("confirm_announcement", { p_id: item.payload.id, p_phrase: item.payload.phrase ?? null });
      if (!error && data && data.ok === false) {
        return { error: { message: "frasa konfirmasi untuk satu pengumuman belum sesuai. Buka pengumuman itu dan ketik ulang frasanya." } };
      }
      return { error };
    }
    if (item.kind === "p5m") {
      const { error } = await sb.rpc("attend_p5m", { p_module: item.payload.module_id });
      return { error };
    }
    if (item.kind === "hazard") {
      const { data, error } = await sb.rpc("submit_hazard_report", { p: { ...item.payload, reported_at: item.created_at } });
      if (error) return { error };
      for (let i = 0; i < (item.photos || []).length; i++) {
        const path = `${data.id}/foto-${i + 1}.jpg`;
        const up = await sb.storage.from("hazard-photos").upload(path, item.photos[i], { contentType: "image/jpeg" });
        if (!up.error) await sb.from("hazard_report_photos").insert({ report_id: data.id, path });
      }
      return { data };
    }
    return {};
  }
  // Kirim semua kiriman tertunda milik pengguna yang sedang login
  async function flushOutbox() {
    if (!outboxUser || flushing || !navigator.onLine) return;
    flushing = true;
    let sent = 0;
    try {
      for (const item of await outbox.list(outboxUser)) {
        const { error } = await sendItem(item);
        if (error && isNetworkError(error)) break; // sinyal masih lemah: coba lagi nanti
        await outbox.remove(item.id);
        if (error) toast(`Kiriman tertunda gagal: ${error.message}`, "error");
        else sent++;
      }
    } catch (_) { /* coba lagi nanti */ }
    flushing = false;
    if (sent) {
      toast(sent === 1 ? "1 kiriman tertunda berhasil terkirim." : `${sent} kiriman tertunda berhasil terkirim.`);
      window.dispatchEvent(new CustomEvent("ptai-outbox-sent", { detail: { sent } }));
    }
  }
  window.addEventListener("online", () => setTimeout(flushOutbox, 1500));
  setInterval(flushOutbox, 60000); // sinyal lemah: coba lagi tiap menit

  window.App = {
    outbox,
    flushOutbox,
    canInstall,
    promptInstall,
    cachedProfile,
    isNetworkError,
    refreshHazardBadge,
    takeNext,
    refreshInboxBadge,
    pendingAnnouncements,
    compressImage,
    uploadEmployeePhoto,
    photoUrls,
    initials,
    sb,
    cfg,
    ROLE_LABEL,
    HOME,
    go,
    nikToEmail,
    esc,
    fmtDate,
    fmtDateTime,
    toast,
    tempPassword,
    currentProfile,
    guard,
    renderShell,
    signOut,
    callAdmin,
  };
})();
