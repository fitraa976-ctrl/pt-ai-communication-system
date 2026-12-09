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

  // Menerima tanggal saja (2026-12-10), waktu lengkap (ISO), atau objek Date
  function fmtDate(value) {
    if (!value) return "–";
    const dateOnly = typeof value === "string" && /^\d{4}-\d{2}-\d{2}$/.test(value);
    const d = value instanceof Date ? value : new Date(dateOnly ? value + "T00:00:00" : value);
    if (isNaN(d)) return "–";
    return d.toLocaleDateString("id-ID", {
      day: "numeric",
      month: "long",
      year: "numeric",
      ...(dateOnly ? {} : { timeZone: "Asia/Jakarta" }),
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
    try { if (navigator.onLine) await withTimeout(disablePush(), 6000); } catch (_) {}
    try { localStorage.removeItem("ptai-push-owner"); } catch (_) {}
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
      { href: "admin/index.html", label: "Kelola Akun", icon: "key" },
      { href: "hse/pengumuman.html", label: "Pengumuman", icon: "megaphone" },
      { href: "hse/bahaya.html", label: "Laporan Bahaya", icon: "alert" },
      { href: "hse/laporan.html", label: "Laporan", icon: "chart" },
      { href: "hse/karyawan.html", label: "Data Karyawan", icon: "users" },
      { href: "admin/audit.html", label: "Audit Log", icon: "list" },
    ],
    hse: [
      { href: "hse/index.html", label: "Dashboard", icon: "grid" },
      { href: "hse/pengumuman.html", label: "Pengumuman", icon: "megaphone" },
      { href: "hse/bahaya.html", label: "Laporan Bahaya", hazardBadge: true, icon: "alert" },
      { href: "hse/p5m.html", label: "P5M", icon: "book" },
      { href: "hse/konten.html", label: "Konten K3", icon: "layers" },
      { href: "hse/peralatan.html", label: "Peralatan", icon: "extinguisher" },
      { href: "hse/laporan.html", label: "Laporan", icon: "chart" },
      { href: "hse/karyawan.html", label: "Data Karyawan", icon: "users" },
      { href: "hse/master.html", label: "Master Data", icon: "database" },
    ],
    employee: [
      { href: "pekerja/beranda.html", label: "Beranda", icon: "home", bottom: true },
      { href: "pekerja/index.html", label: "Inbox", badge: true, icon: "inbox", bottom: true },
      { href: "pekerja/lapor.html", label: "Lapor Bahaya", short: "Lapor", icon: "alert", bottom: true },
      { href: "pekerja/p5m.html", label: "P5M", icon: "book", bottom: true },
      { href: "pekerja/darurat.html", label: "Darurat", icon: "sos", bottom: true },
      { href: "pekerja/riwayat.html", label: "Riwayat", icon: "clock" },
      { href: "pekerja/profil.html", label: "Profil", icon: "user" },
    ],
  };

  const ICONS = {
    home: '<path d="M3 11.5 12 4l9 7.5V20a1 1 0 0 1-1 1h-5v-6H9v6H4a1 1 0 0 1-1-1v-8.5Z"/>',
    inbox: '<path d="M4 5h16v14H4z"/><path d="M4 13h4l2 3h4l2-3h4"/>',
    alert: '<path d="M12 3 2 20h20L12 3Z"/><path d="M12 10v4"/><circle cx="12" cy="17" r=".6"/>',
    book: '<path d="M4 5a2 2 0 0 1 2-2h13v16H6a2 2 0 0 0-2 2V5Z"/><path d="M8 7h7M8 11h7"/>',
    sos: '<circle cx="12" cy="12" r="9"/><path d="M12 7v6"/><circle cx="12" cy="16.5" r=".6"/>',
    grid: '<rect x="3.5" y="3.5" width="7" height="7" rx="1.5"/><rect x="13.5" y="3.5" width="7" height="7" rx="1.5"/><rect x="3.5" y="13.5" width="7" height="7" rx="1.5"/><rect x="13.5" y="13.5" width="7" height="7" rx="1.5"/>',
    megaphone: '<path d="M4 10v4a1 1 0 0 0 1 1h2l5 4V5L7 9H5a1 1 0 0 0-1 1Z"/><path d="M16 9a4 4 0 0 1 0 6M18.5 6.5a7.5 7.5 0 0 1 0 11"/>',
    layers: '<path d="m12 3 9 5-9 5-9-5 9-5Z"/><path d="m3 13 9 5 9-5"/>',
    chart: '<path d="M4 20V10M10 20V4M16 20v-7M22 20H2"/>',
    users: '<circle cx="9" cy="8" r="3.5"/><path d="M2.5 20a6.5 6.5 0 0 1 13 0"/><path d="M16 4.6a3.5 3.5 0 0 1 0 6.8M18 14a6.5 6.5 0 0 1 3.5 6"/>',
    database: '<ellipse cx="12" cy="5.5" rx="8" ry="2.5"/><path d="M4 5.5v13c0 1.4 3.6 2.5 8 2.5s8-1.1 8-2.5v-13M4 12c0 1.4 3.6 2.5 8 2.5s8-1.1 8-2.5"/>',
    key: '<circle cx="8" cy="15" r="4"/><path d="m11 12 9-9M17 6l3 3M14.5 8.5l2 2"/>',
    list: '<path d="M9 6h11M9 12h11M9 18h11"/><circle cx="4.5" cy="6" r=".8"/><circle cx="4.5" cy="12" r=".8"/><circle cx="4.5" cy="18" r=".8"/>',
    clock: '<circle cx="12" cy="12" r="9"/><path d="M12 7v5l3 2"/>',
    user: '<circle cx="12" cy="8" r="4"/><path d="M4 21a8 8 0 0 1 16 0"/>',
    lock: '<rect x="4.5" y="10.5" width="15" height="10" rx="2"/><path d="M8 10.5V7a4 4 0 0 1 8 0v3.5"/>',
    logout: '<path d="M15 4h3a2 2 0 0 1 2 2v12a2 2 0 0 1-2 2h-3"/><path d="M10 17l-5-5 5-5M5 12h11"/>',
    download: '<path d="M12 4v11M7 10l5 5 5-5M5 20h14"/>',
    menu: '<path d="M4 7h16M4 12h16M4 17h16"/>',
    collapse: '<rect x="3.5" y="4" width="17" height="16" rx="2.5"/><path d="M9.5 4v16"/>',
    close: '<path d="M6 6l12 12M18 6 6 18"/>',
    extinguisher: '<path d="M9 8h6v12a1 1 0 0 1-1 1h-4a1 1 0 0 1-1-1V8Z"/><path d="M10.5 8V5.5h3V8M13.5 5.5 17 4M15 5h3.5"/><path d="M9 13h6"/>',
    bell: '<path d="M6 16V11a6 6 0 0 1 12 0v5l1.5 2h-15L6 16Z"/><path d="M10 20.5a2 2 0 0 0 4 0"/>',
    bellOn: '<path d="M6 16V11a6 6 0 0 1 12 0v5l1.5 2h-15L6 16Z"/><path d="M10 20.5a2 2 0 0 0 4 0"/><path d="M3 7.5a9 9 0 0 1 2.5-4M21 7.5a9 9 0 0 0-2.5-4"/>',
  };
  const icon = (k) => `<svg viewBox="0 0 24 24" width="22" height="22" fill="none" stroke="currentColor" stroke-width="1.9" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true">${ICONS[k] || ""}</svg>`;

  const LOGO = `<svg width="22" height="22" viewBox="0 0 24 24" aria-hidden="true"><path d="M12 2 3 6v6c0 5 3.8 9.3 9 10 5.2-.7 9-5 9-10V6l-9-4Z" fill="#059669"/><path d="M10.6 7h2.8v3.6H17v2.8h-3.6V17h-2.8v-3.6H7v-2.8h3.6V7Z" fill="#fff"/></svg>`;

  // Bangun kepala halaman (logo, menu, akun)
  function renderShell(profile, current) {
    const items = NAV[profile.role] || [];
    const firstName = profile.full_name.split(" ")[0];
    const roleLabel = ROLE_LABEL[profile.role];

    // ---------- Bar atas (HP dan tablet): tombol menu, logo, menu akun ----------
    const header = document.createElement("header");
    header.innerHTML = `
      <div class="hazard"></div>
      <div class="topbar">
        <div class="topbar-inner">
          <button class="menu-btn" type="button" aria-label="Buka menu" aria-controls="side-nav" aria-expanded="false">${icon("menu")}</button>
          <a class="brand" href="${root()}${HOME[profile.role]}">
            <span class="brand-mark">${LOGO}</span>
            <span class="brand-name">PT AI Energi Nusantara<span>Portal K3</span></span>
          </a>
          <div class="user-menu">
            <button class="user-btn" type="button" aria-haspopup="true" aria-expanded="false">
              <span>${esc(firstName)}</span>
              ${firstName === roleLabel ? "" : `<span class="role">${esc(roleLabel)}</span>`}
            </button>
            <div class="user-drop hidden" role="menu">
              <div class="who">
                <strong>${esc(profile.full_name)}</strong><br>
                <span class="muted small">NIK ${esc(profile.nik)}, ${esc(roleLabel)}</span>
              </div>
              <button role="menuitem" type="button" class="hidden" data-push-toggle>Aktifkan notifikasi</button>
              <button role="menuitem" type="button" class="hidden" data-install>Pasang aplikasi di HP</button>
              <a role="menuitem" href="${root()}ganti-password.html">Ganti password</a>
              <button role="menuitem" type="button" data-logout>Keluar</button>
            </div>
          </div>
        </div>
      </div>`;
    document.body.prepend(header);

    // ---------- Sidebar: tetap di kiri pada layar lebar, laci geser di HP ----------
    const side = document.createElement("aside");
    side.className = "side";
    side.id = "side-nav";
    side.setAttribute("aria-label", "Menu");
    side.innerHTML = `
      <div class="side-top">
        <a class="brand side-brand" href="${root()}${HOME[profile.role]}">
          <span class="brand-mark">${LOGO}</span>
          <span class="brand-name">PT AI Energi Nusantara<span>Portal K3</span></span>
        </a>
        <button class="side-icon-btn side-collapse" type="button" aria-label="Ciutkan menu" title="Ciutkan menu">${icon("collapse")}</button>
        <button class="side-icon-btn side-close" type="button" aria-label="Tutup menu">${icon("close")}</button>
      </div>
      <nav class="side-nav" aria-label="Menu utama">
        ${items.map((n) => `<a href="${root()}${n.href}"${n.href === current ? ' aria-current="page"' : ""} class="${n.icon === "sos" ? "is-sos" : ""}" title="${esc(n.label)}">
          <span class="side-ic">${icon(n.icon)}</span><span class="lbl">${esc(n.label)}</span>${n.badge ? '<span class="nav-badge hidden" data-inbox-badge></span>' : ""}${n.hazardBadge ? '<span class="nav-badge urgent hidden" data-hazard-badge></span>' : ""}</a>`).join("")}
      </nav>
      <div class="side-foot">
        <div class="side-user" title="${esc(profile.full_name)}">
          <span class="avatar" aria-hidden="true">${esc(firstName.charAt(0).toUpperCase())}</span>
          <span class="who"><b>${esc(profile.full_name)}</b><small>${esc(roleLabel)}, NIK ${esc(profile.nik)}</small></span>
        </div>
        <button class="side-act hidden" type="button" data-push-toggle title="Notifikasi"><span class="side-ic">${icon("bell")}</span><span class="lbl">Aktifkan notifikasi</span></button>
        <button class="side-act hidden" type="button" data-install title="Pasang aplikasi di HP"><span class="side-ic">${icon("download")}</span><span class="lbl">Pasang aplikasi di HP</span></button>
        <a class="side-act" href="${root()}ganti-password.html" title="Ganti password"><span class="side-ic">${icon("lock")}</span><span class="lbl">Ganti password</span></a>
        <button class="side-act" type="button" data-logout title="Keluar"><span class="side-ic">${icon("logout")}</span><span class="lbl">Keluar</span></button>
      </div>`;
    const scrim = document.createElement("div");
    scrim.className = "side-scrim";
    document.body.prepend(scrim);
    document.body.prepend(side);
    document.body.classList.add("has-side");

    // Layar lebar: sidebar bisa diciutkan jadi ikon saja (diingat di perangkat ini)
    const MINI_KEY = "ptai-side-mini";
    const setMini = (on) => {
      document.body.classList.toggle("side-mini", on);
      const b = side.querySelector(".side-collapse");
      b.setAttribute("aria-label", on ? "Lebarkan menu" : "Ciutkan menu");
      b.title = on ? "Lebarkan menu" : "Ciutkan menu";
      try { on ? localStorage.setItem(MINI_KEY, "1") : localStorage.removeItem(MINI_KEY); } catch (_) {}
    };
    try { if (localStorage.getItem(MINI_KEY)) setMini(true); } catch (_) {}
    side.querySelector(".side-collapse").addEventListener("click", () => setMini(!document.body.classList.contains("side-mini")));

    // HP: laci dibuka dari tombol menu, ditutup dengan ketuk di luar, tombol X, Esc, atau geser ke kiri
    const menuBtn = header.querySelector(".menu-btn");
    const wide = window.matchMedia("(min-width: 1024px)");
    const syncInert = () => { side.inert = !wide.matches && !document.body.classList.contains("side-open"); };
    wide.addEventListener?.("change", () => { if (wide.matches) document.body.classList.remove("side-open"); syncInert(); });
    syncInert();
    const openSide = () => {
      document.body.classList.add("side-open");
      syncInert();
      menuBtn.setAttribute("aria-expanded", "true");
      (side.querySelector('[aria-current="page"]') || side.querySelector(".side-nav a"))?.focus({ preventScroll: true });
    };
    const closeSide = () => {
      if (!document.body.classList.contains("side-open")) return;
      document.body.classList.remove("side-open");
      syncInert();
      side.style.transform = "";
      menuBtn.setAttribute("aria-expanded", "false");
      menuBtn.focus({ preventScroll: true });
    };
    menuBtn.addEventListener("click", openSide);
    scrim.addEventListener("click", closeSide);
    side.querySelector(".side-close").addEventListener("click", closeSide);
    document.addEventListener("keydown", (e) => { if (e.key === "Escape") closeSide(); });
    let sx = null, sy = null, dx = 0;
    side.addEventListener("touchstart", (e) => { if (!document.body.classList.contains("side-open")) return; sx = e.touches[0].clientX; sy = e.touches[0].clientY; dx = 0; side.style.transition = "none"; }, { passive: true });
    side.addEventListener("touchmove", (e) => {
      if (sx === null) return;
      dx = e.touches[0].clientX - sx;
      if (Math.abs(e.touches[0].clientY - sy) > Math.abs(dx)) return;
      if (dx < 0) side.style.transform = `translateX(${dx}px)`;
    }, { passive: true });
    side.addEventListener("touchend", () => {
      if (sx === null) return;
      side.style.transition = "";
      sx = null;
      if (dx < -70) closeSide(); else side.style.transform = "";
    });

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
    document.querySelectorAll("[data-logout]").forEach((b) => b.addEventListener("click", () => signOut("keluar")));
    // Menu bawah di HP (portal pekerja)
    const bottom = items.filter((n) => n.bottom);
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
    document.querySelectorAll("[data-install]").forEach((b) => b.addEventListener("click", promptInstall));
    document.querySelectorAll("[data-push-toggle]").forEach((b) => b.addEventListener("click", togglePush));
    updateInstallUI();
    updatePushUI();
    if (!profile.offline) syncPush(profile.id);
    outboxUser = profile.id;
    if (profile.offline) return; // badge butuh internet; halaman menampilkan pesan offline sendiri
    flushOutbox();
    if (profile.role === "employee") refreshInboxBadge();
    if (profile.role === "hse") refreshHazardBadge();
  }

  // ---------- Notifikasi ke HP (Web Push) ----------
  const PUSH_DENIED_HELP = "Notifikasi diblokir untuk web ini. Buka pengaturan situs di browser (ikon gembok di samping alamat) atau Info aplikasi Portal K3 di pengaturan HP, lalu izinkan Notifikasi.";
  const pushSupported = () => "serviceWorker" in navigator && "PushManager" in window && "Notification" in window;
  const pushNeedsInstall = () => isIOS() && !isStandalone(); // iPhone: notifikasi hanya untuk aplikasi di Layar Utama
  const withTimeout = (p, ms) => Promise.race([p, new Promise((r) => setTimeout(() => r(null), ms))]);
  function b64uToBytes(s) {
    const b = atob(s.replace(/-/g, "+").replace(/_/g, "/") + "===".slice((s.length + 3) % 4));
    return Uint8Array.from(b, (c) => c.charCodeAt(0));
  }
  async function pushRegistration() {
    if (!pushSupported()) return null;
    return withTimeout(navigator.serviceWorker.ready, 4000);
  }
  async function currentPushSub() {
    const reg = await pushRegistration();
    return reg ? reg.pushManager.getSubscription().catch(() => null) : null;
  }
  let pushOn = false;
  // "on" | "off" | "denied" | "install" (iPhone, belum dipasang) | "unsupported"
  async function pushState() {
    if (pushNeedsInstall()) return "install";
    if (!pushSupported()) return "unsupported";
    if (Notification.permission === "denied") return "denied";
    return Notification.permission === "granted" && (await currentPushSub()) ? "on" : "off";
  }
  async function saveSub(sub) {
    const j = sub.toJSON();
    const { error } = await sb.rpc("save_push_subscription", { p_endpoint: j.endpoint, p_p256dh: j.keys.p256dh, p_auth: j.keys.auth, p_ua: navigator.userAgent.slice(0, 300) });
    if (error) throw new Error(error.message);
  }
  async function enablePush() {
    if (pushNeedsInstall()) throw new Error("Di iPhone, notifikasi hanya bisa untuk aplikasi yang sudah dipasang: buka di Safari, ketuk Bagikan, lalu Tambah ke Layar Utama. Buka dari ikon itu, lalu aktifkan notifikasi.");
    if (!pushSupported()) throw new Error("Browser ini belum mendukung notifikasi. Gunakan Google Chrome terbaru.");
    const perm = await Notification.requestPermission();
    if (perm === "denied") throw new Error(PUSH_DENIED_HELP);
    if (perm !== "granted") throw new Error("Izin notifikasi belum diberikan.");
    const reg = await pushRegistration();
    if (!reg) throw new Error("Aplikasi belum siap. Muat ulang halaman, lalu coba lagi.");
    const key = b64uToBytes(cfg.pushPublicKey);
    let sub = await reg.pushManager.getSubscription();
    if (sub && sub.options?.applicationServerKey) {
      const old = new Uint8Array(sub.options.applicationServerKey);
      if (old.length !== key.length || old.some((v, i) => v !== key[i])) { await sub.unsubscribe(); sub = null; }
    }
    if (!sub) sub = await reg.pushManager.subscribe({ userVisibleOnly: true, applicationServerKey: key });
    await saveSub(sub);
    try { localStorage.setItem("ptai-push-sync", String(Date.now())); } catch (_) {}
    sb.functions.invoke("push", { body: { type: "test" } }).catch(() => {}); // notifikasi uji
    return true;
  }
  async function disablePush() {
    const sub = await currentPushSub();
    if (sub) {
      await withTimeout(sb.rpc("remove_push_subscription", { p_endpoint: sub.endpoint }), 5000);
      await sub.unsubscribe().catch(() => {});
    }
  }
  // Setiap membuka aplikasi: pastikan langganan HP ini tercatat untuk akun yang sedang login (sekali sehari)
  async function syncPush(uid) {
    try {
      if (!pushSupported() || Notification.permission !== "granted") return;
      const sub = await currentPushSub();
      if (!sub) return;
      const last = Number(localStorage.getItem("ptai-push-sync") || 0);
      const owner = localStorage.getItem("ptai-push-owner");
      if (owner === uid && Date.now() - last < 86400000) return;
      await saveSub(sub);
      localStorage.setItem("ptai-push-sync", String(Date.now()));
      localStorage.setItem("ptai-push-owner", uid || "");
    } catch (_) {}
  }
  async function updatePushUI() {
    const st = await pushState();
    pushOn = st === "on";
    document.querySelectorAll("[data-push-toggle]").forEach((b) => {
      b.classList.toggle("hidden", st === "unsupported");
      const lbl = b.querySelector(".lbl") || b;
      lbl.textContent = st === "on" ? "Notifikasi aktif" : "Aktifkan notifikasi";
      const ic = b.querySelector(".side-ic");
      if (ic) ic.innerHTML = icon(st === "on" ? "bellOn" : "bell");
      b.classList.toggle("is-on", st === "on");
    });
    document.querySelectorAll("[data-push-card]").forEach((el) => renderPushCard(el, st));
    return st;
  }
  async function togglePush(e) {
    const btn = e?.currentTarget;
    if (btn) btn.disabled = true;
    try {
      if (pushOn) {
        if (!window.confirm("Matikan notifikasi di HP ini? Pengumuman penting dan apel darurat tidak akan muncul di layar HP.")) return;
        await disablePush();
        toast("Notifikasi dimatikan di HP ini.");
      } else {
        await enablePush();
        toast("Notifikasi aktif. Sebentar lagi muncul notifikasi uji di HP ini.");
      }
    } catch (err) {
      toast(err.message, "error", 12000);
    } finally {
      if (btn) btn.disabled = false;
      updatePushUI();
    }
  }
  // Kartu ajakan di Beranda pekerja dan Dashboard HSE
  function renderPushCard(el, st) {
    let snooze = 0;
    try { snooze = Number(localStorage.getItem("ptai-push-snooze") || 0); } catch (_) {}
    if (st === "on" || st === "unsupported" || Date.now() < snooze) { el.innerHTML = ""; el.classList.add("hidden"); return; }
    const forHse = el.dataset.pushCard === "hse";
    const why = forHse
      ? "Laporan bahaya risiko tinggi dan ringkasan pagi langsung muncul di HP Anda."
      : "Pengumuman penting dan apel darurat langsung muncul di layar HP, walau aplikasi sedang tertutup.";
    const body = st === "denied"
      ? `<p>${esc(PUSH_DENIED_HELP)}</p>`
      : st === "install"
        ? `<p>${why} Di iPhone, pasang dulu aplikasinya: buka di Safari, ketuk Bagikan, lalu <b>Tambah ke Layar Utama</b>. Buka dari ikon itu, lalu aktifkan notifikasi.</p>`
        : `<p>${why}</p><div class="push-actions"><button class="btn" type="button" data-push-on>Aktifkan notifikasi</button><button class="btn secondary" type="button" data-push-later>Nanti saja</button></div>`;
    el.classList.remove("hidden");
    el.innerHTML = `<section class="push-card" aria-labelledby="push-card-title">
      <span class="push-ic" aria-hidden="true">${icon("bellOn")}</span>
      <div class="push-txt"><h2 id="push-card-title">Nyalakan notifikasi di HP ini</h2>${body}</div>
      ${st === "off" ? "" : `<button class="push-x" type="button" data-push-later aria-label="Tutup">${icon("close")}</button>`}
    </section>`;
    el.querySelector("[data-push-on]")?.addEventListener("click", togglePush);
    el.querySelectorAll("[data-push-later]").forEach((b) => b.addEventListener("click", () => {
      try { localStorage.setItem("ptai-push-snooze", String(Date.now() + 7 * 86400000)); } catch (_) {}
      el.innerHTML = ""; el.classList.add("hidden");
    }));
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
    if (item.kind === "inspection") {
      const { data, error } = await sb.rpc("submit_inspection", { p_code: item.payload.code, p_items: item.payload.items, p_notes: item.payload.notes || null, p_at: item.created_at });
      return { data, error };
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
    pushState,
    updatePushUI,
    enablePush,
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
