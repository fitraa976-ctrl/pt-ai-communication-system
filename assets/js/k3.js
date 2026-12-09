// =====================================================
// Fungsi bersama konten K3: rekor keselamatan, peringatan,
// laporan bahaya, P5M (suara), darurat
// =====================================================
(function () {
  const { esc, fmtDateTime } = App;

  const LEVEL = {
    HIGH: { label: "Bahaya tinggi", badge: "red" },
    MEDIUM: { label: "Waspada", badge: "yellow" },
    LOW: { label: "Info", badge: "blue" },
  };

  const HZ_CATEGORY = {
    kondisi: { label: "Kondisi tidak aman", hint: "Peralatan rusak, jalur evakuasi terhalang, kabel terkelupas, APAR terhalang." },
    perilaku: { label: "Tindakan tidak aman", hint: "Tidak memakai APD, bekerja tanpa izin kerja, melanggar prosedur." },
    kebocoran: { label: "Kebocoran / tumpahan", hint: "Minyak, kondensat, bahan kimia, atau fluida menetes dan tumpah." },
    gas: { label: "Api / gas berbahaya", hint: "Bau gas, detektor H2S atau LEL berbunyi, percikan api, asap." },
    nearmiss: { label: "Hampir celaka", hint: "Kejadian yang hampir menimbulkan cedera atau kerusakan." },
    kecelakaan: { label: "Kecelakaan / cedera", hint: "Sudah terjadi cedera, sakit, atau kerusakan aset." },
  };

  const HZ_SEVERITY = {
    HIGH: { label: "Tinggi", badge: "red", hint: "Bisa menyebabkan cedera serius. Perlu tindakan hari ini." },
    MEDIUM: { label: "Sedang", badge: "yellow", hint: "Perlu diperbaiki dalam beberapa hari." },
    LOW: { label: "Rendah", badge: "grey", hint: "Perbaikan ringan atau saran." },
  };

  const HZ_STATUS = {
    baru: { label: "Baru masuk", badge: "blue" },
    ditinjau: { label: "Ditinjau HSE", badge: "yellow" },
    tindakan: { label: "Sedang diperbaiki", badge: "yellow" },
    selesai: { label: "Selesai", badge: "green" },
    ditolak: { label: "Tidak ditindaklanjuti", badge: "grey" },
  };

  const badge = (map, key) => {
    const x = map[key] || { label: key, badge: "grey" };
    return `<span class="badge ${x.badge}">${esc(x.label)}</span>`;
  };

  // Hari tanpa kecelakaan kerja (dihitung dari tanggal LTI terakhir, zona WIB)
  function safeDays(settings) {
    if (!settings?.last_incident_date) return null;
    const today = new Date(new Date().toLocaleString("en-US", { timeZone: "Asia/Jakarta" }));
    const t = Date.UTC(today.getFullYear(), today.getMonth(), today.getDate());
    const [y, m, d] = settings.last_incident_date.split("-").map(Number);
    return Math.max(0, Math.floor((t - Date.UTC(y, m - 1, d)) / 864e5));
  }

  function safetyCard(settings) {
    const days = safeDays(settings);
    if (days === null) return "";
    const target = settings.target_days || 500;
    const pct = Math.min(100, Math.round((days / target) * 100));
    return `<section class="safety-card">
      <div class="safety-days"><b>${days.toLocaleString("id-ID")}</b><span>hari kerja tanpa kecelakaan<br>yang menghilangkan hari kerja</span></div>
      <div class="safety-progress">
        <div class="progress" aria-hidden="true"><span style="width:${pct}%"></span></div>
        <div class="safety-target">Target ${target.toLocaleString("id-ID")} hari, tercapai ${pct}%</div>
      </div>
    </section>`;
  }

  // ---------- Sorotan K3: slide penyemangat di dashboard HSE ----------
  const HL_ICON = {
    heart: '<svg viewBox="0 0 24 24" aria-hidden="true"><path d="M12 20.5s-7.5-4.6-7.5-10.2A4.3 4.3 0 0 1 12 7.6a4.3 4.3 0 0 1 7.5 2.7c0 5.6-7.5 10.2-7.5 10.2Z"/></svg>',
    tool: '<svg viewBox="0 0 24 24" aria-hidden="true"><path d="M14.7 6.3a4 4 0 0 0-5.4 5.2L3.5 17.3a1.4 1.4 0 0 0 2 2l5.8-5.8a4 4 0 0 0 5.2-5.4l-2.4 2.4-2.2-.6-.6-2.2 2.4-2.4Z"/></svg>',
    book: '<svg viewBox="0 0 24 24" aria-hidden="true"><path d="m2.5 12.5 4 4 8.5-9M11.5 15.5l1 1 8.5-9"/></svg>',
    check: '<svg viewBox="0 0 24 24" aria-hidden="true"><path d="m5 12.5 4.5 4.5L19 7.5"/></svg>',
    shield: '<svg viewBox="0 0 24 24" aria-hidden="true"><path d="M12 2.5 4 6v6c0 4.6 3.4 8.6 8 9.5 4.6-.9 8-4.9 8-9.5V6l-8-3.5Z"/></svg>',
    prev: '<svg viewBox="0 0 24 24" aria-hidden="true"><path d="m14.5 6-6 6 6 6"/></svg>',
    next: '<svg viewBox="0 0 24 24" aria-hidden="true"><path d="m9.5 6 6 6-6 6"/></svg>',
  };
  const MONTHS = ["Januari", "Februari", "Maret", "April", "Mei", "Juni", "Juli", "Agustus", "September", "Oktober", "November", "Desember"];

  function fixDuration(from, to) {
    const h = (new Date(to) - new Date(from)) / 3600000;
    if (h < 24) return "Selesai kurang dari 24 jam";
    return `Selesai dalam ${Math.round(h / 24)} hari`;
  }
  const shortDate = (v) => new Date(v).toLocaleDateString("id-ID", { day: "numeric", month: "short" });
  const shortTime = (v) => new Date(v).toLocaleTimeString("id-ID", { hour: "2-digit", minute: "2-digit" });

  // ----- Ringkasan jumlah laporan untuk slide "Terima kasih untuk pelapor" -----
  // Dari daftar laporan (HSE boleh membaca semua laporan)
  function thanksFromReports(reports, now = new Date()) {
    const y = now.getFullYear(), m = now.getMonth();
    const inMonth = (r, yy, mm) => { const t = new Date(r.created_at); return t.getFullYear() === yy && t.getMonth() === mm; };
    const bars = [];
    for (let k = 5; k >= 0; k--) {
      const t = new Date(y, m - k, 1);
      bars.push({ label: MONTHS[t.getMonth()].slice(0, 3), n: reports.filter((r) => inMonth(r, t.getFullYear(), t.getMonth())).length, now: k === 0 });
    }
    return {
      monthName: MONTHS[m], month: bars[5].n, prev: bars[4].n, bars,
      anon: reports.filter((r) => inMonth(r, y, m) && r.is_anonymous).length,
    };
  }
  // Dari fungsi server k3_highlights (dipakai pekerja: hanya angka, tanpa identitas)
  function thanksFromSummary(sum) {
    const months = sum?.months || [];
    const bars = months.map((x, k) => ({ label: MONTHS[Number(x.month.slice(5, 7)) - 1].slice(0, 3), n: x.n, now: k === months.length - 1 }));
    const cur = months[months.length - 1];
    return {
      monthName: cur ? MONTHS[Number(cur.month.slice(5, 7)) - 1] : MONTHS[new Date().getMonth()],
      month: bars.length ? bars[bars.length - 1].n : 0,
      prev: bars.length > 1 ? bars[bars.length - 2].n : 0,
      anon: sum?.anon || 0, bars,
    };
  }

  function ringHTML(pct, center) {
    const R = 52, C = 2 * Math.PI * R;
    return `<div class="hl-ring">
      <svg viewBox="0 0 120 120"><circle class="track" cx="60" cy="60" r="${R}"/><circle class="val" cx="60" cy="60" r="${R}"
        stroke-dasharray="${C.toFixed(1)}" style="--off:${(C * (1 - Math.min(100, pct) / 100)).toFixed(1)};--full:${C.toFixed(1)}"/></svg>
      <div class="hl-ring-c">${center}</div>
    </div>`;
  }

  // ----- Potongan slide (masing-masing mengembalikan {cls, name, html}, atau null bila dilewati) -----
  const HL = {
    // Rekor hari tanpa kecelakaan (pengaturan dari Konten K3)
    days(settings) {
      const days = safeDays(settings);
      if (days === null) return null;
      const target = settings.target_days || 500;
      const pct = Math.min(100, Math.round((days / target) * 100));
      const done = days >= target;
      return { cls: "hl-days", name: "Rekor keselamatan", html: `<div class="hl-body">
          <p class="hl-kicker">${HL_ICON.shield}Rekor keselamatan</p>
          <div class="hl-big"><b data-count="${days}">${days.toLocaleString("id-ID")}</b><span>hari kerja tanpa kecelakaan<br>yang menghilangkan hari kerja</span></div>
          <p class="hl-msg">${done ? `Target ${target.toLocaleString("id-ID")} hari tercapai. Terima kasih sudah bekerja aman!` : `Target ${target.toLocaleString("id-ID")} hari. Ayo jaga bersama dengan bekerja aman hari ini.`}</p>
          ${done ? `<div class="hl-chips"><span class="hl-chip up">Target tercapai</span></div>` : ""}
        </div>
        <div class="hl-side" aria-hidden="true">${ringHTML(pct, done ? HL_ICON.check : `<b>${pct}%</b><small>dari target</small>`)}</div>` };
    },

    // Terima kasih untuk pelapor. t = hasil thanksFromReports / thanksFromSummary
    thanks(t, { worker = false } = {}) {
      const maxBar = Math.max(1, ...t.bars.map((b) => b.n));
      const html = t.month
        ? `<div class="hl-body">
            <p class="hl-kicker">${HL_ICON.heart}Terima kasih untuk pelapor</p>
            <div class="hl-big"><b data-count="${t.month}">${t.month}</b><span>laporan bahaya dari pekerja<br>bulan ${t.monthName}</span></div>
            <p class="hl-msg">${worker ? "Terima kasih sudah peduli. Lihat kondisi tidak aman? Laporkan juga, boleh tanpa nama." : "Terima kasih sudah peduli. Setiap laporan membuat tempat kerja kita lebih aman."}</p>
            <div class="hl-chips">
              ${t.month > t.prev ? `<span class="hl-chip up">Naik dari ${t.prev} laporan bulan lalu</span>` : ""}
              ${t.anon ? `<span class="hl-chip">${t.anon} dikirim anonim</span>` : ""}
            </div>
          </div>
          <div class="hl-side" aria-hidden="true">
            <div class="hl-bars">${t.bars.map((b) => `<div class="hl-bar${b.now ? " now" : ""}"><em>${b.n || ""}</em><span style="--h:${Math.max(6, Math.round((b.n / maxBar) * 100))}%"></span><small>${b.label}</small></div>`).join("")}</div>
          </div>`
        : `<div class="hl-body">
            <p class="hl-kicker">${HL_ICON.heart}Terima kasih untuk pelapor</p>
            <h3 class="hl-title">Belum ada laporan bahaya bulan ${t.monthName}.</h3>
            <p class="hl-msg">${worker ? "Lihat kondisi tidak aman? Laporkan lewat tombol Lapor bahaya, sekecil apa pun bahayanya. Boleh tanpa nama." : "Ajak pekerja melapor lewat menu Lapor Bahaya, sekecil apa pun bahayanya. Laporan boleh tanpa nama."}</p>
          </div>`;
      return { cls: "hl-thanks", name: "Terima kasih untuk pelapor", html };
    },

    // Cerita perbaikan. st = {title, action, area, created_at, closed_at} | null
    story(st, { worker = false } = {}) {
      const html = st
        ? `<div class="hl-body">
            <p class="hl-kicker">${HL_ICON.tool}Cerita perbaikan</p>
            <h3 class="hl-title">${esc(st.title)}</h3>
            ${st.action ? `<p class="hl-msg">${esc(st.action)}</p>` : ""}
            <div class="hl-chips">${st.area ? `<span class="hl-chip">${esc(st.area)}</span>` : ""}<span class="hl-chip up">${fixDuration(st.created_at, st.closed_at)}</span></div>
          </div>
          <div class="hl-side">
            <ol class="hl-timeline">
              <li><b>Dilaporkan pekerja</b><span>${shortDate(st.created_at)}, ${shortTime(st.created_at)}</span></li>
              <li class="done"><b>Sudah diperbaiki</b><span>${shortDate(st.closed_at)}, ${shortTime(st.closed_at)}</span></li>
            </ol>
          </div>`
        : `<div class="hl-body">
            <p class="hl-kicker">${HL_ICON.tool}Cerita perbaikan</p>
            <h3 class="hl-title">Cerita perbaikan pertama akan tampil di sini.</h3>
            <p class="hl-msg">${worker ? "Setiap laporan bahaya yang selesai diperbaiki akan ditampilkan di sini, tanpa nama pelapor." : "Begitu HSE menutup laporan bahaya sebagai selesai, hasil perbaikannya ditampilkan di slide ini."}</p>
          </div>`;
      return { cls: "hl-story", name: "Cerita perbaikan", html };
    },

    // Kepatuhan baca. rd = {done, total, count}
    read(rd) {
      const pct = rd.total ? Math.round((rd.done / rd.total) * 100) : 0;
      const html = rd.total
        ? `<div class="hl-body">
            <p class="hl-kicker">${HL_ICON.book}Kepatuhan baca</p>
            <div class="hl-big"><b data-count="${pct}" data-suffix="%">${pct}%</b><span>pekerja sudah membaca<br>pengumuman penting</span></div>
            <p class="hl-msg">${rd.done} dari ${rd.total} penerima, dari ${rd.count} pengumuman yang sedang berlaku.
              ${pct >= 100 ? "Semua sudah membaca. Kerja bagus!" : "Yuk lengkapi sampai 100%."}</p>
          </div>
          <div class="hl-side" aria-hidden="true">${ringHTML(pct, pct >= 100 ? HL_ICON.check : `<b>${rd.done}</b><small>dari ${rd.total}</small>`)}</div>`
        : `<div class="hl-body">
            <p class="hl-kicker">${HL_ICON.book}Kepatuhan baca</p>
            <h3 class="hl-title">Belum ada pengumuman yang sedang berlaku.</h3>
            <p class="hl-msg">Persentase pekerja yang sudah membaca akan tampil di sini setelah HSE menerbitkan pengumuman.</p>
          </div>`;
      return { cls: "hl-read", name: "Kepatuhan baca", html };
    },
  };

  // Rangkai slide menjadi satu slider
  function carouselHTML(list) {
    const slides = list.filter(Boolean);
    if (!slides.length) return "";
    return `<section class="hl${slides.length === 1 ? " single" : ""}" aria-roledescription="carousel" aria-label="Sorotan K3">
      <div class="hl-track" tabindex="0" aria-live="off">
        ${slides.map((x, i) => `<article class="hl-slide ${x.cls}" role="group" aria-roledescription="slide" aria-label="${i + 1} dari ${slides.length}: ${x.name}">${x.html}</article>`).join("")}
      </div>
      <div class="hl-nav">
        <div class="hl-dots">${slides.map((x) => `<button type="button" class="hl-dot" aria-label="Tampilkan ${x.name}"><i></i></button>`).join("")}</div>
        <div class="hl-arrows">
          <button type="button" class="hl-arrow" data-dir="-1" aria-label="Slide sebelumnya">${HL_ICON.prev}</button>
          <button type="button" class="hl-arrow" data-dir="1" aria-label="Slide berikutnya">${HL_ICON.next}</button>
        </div>
      </div>
    </section>`;
  }

  // Slider: geser di HP, pindah otomatis tiap 7 detik, berhenti saat disentuh/disorot,
  // tidak bergerak sendiri bila pengguna mematikan animasi.
  function initCarousel(root) {
    if (!root) return;
    const track = root.querySelector(".hl-track");
    const slides = [...track.children];
    const dots = [...root.querySelectorAll(".hl-dot")];
    const reduce = window.matchMedia("(prefers-reduced-motion: reduce)").matches;
    let cur = -1;
    const seen = new Set();

    function countUp(slide) {
      if (reduce || seen.has(slide)) return;
      seen.add(slide);
      slide.querySelectorAll("[data-count]").forEach((el) => {
        const end = Number(el.dataset.count), suf = el.dataset.suffix || "", t0 = performance.now();
        const step = (t) => {
          const k = Math.min(1, (t - t0) / 700);
          el.textContent = Math.round(end * (1 - Math.pow(1 - k, 3))).toLocaleString("id-ID") + suf;
          if (k < 1) requestAnimationFrame(step);
        };
        requestAnimationFrame(step);
      });
    }
    function setActive(n) {
      if (n === cur) return;
      cur = n;
      slides.forEach((s, k) => {
        s.classList.toggle("is-active", k === n);
        s.inert = k !== n;
      });
      dots.forEach((d, k) => {
        d.classList.remove("is-active");
        d.setAttribute("aria-current", k === n ? "true" : "false");
      });
      void dots[n].offsetWidth; // mulai ulang animasi pengisi titik
      dots[n].classList.add("is-active");
      countUp(slides[n]);
    }
    function go(n) {
      n = (n + slides.length) % slides.length;
      track.scrollTo({ left: n * track.clientWidth, behavior: reduce ? "auto" : "smooth" });
      setActive(n);
    }
    let raf = 0;
    track.addEventListener("scroll", () => {
      cancelAnimationFrame(raf);
      raf = requestAnimationFrame(() => setActive(Math.round(track.scrollLeft / Math.max(1, track.clientWidth))));
    }, { passive: true });
    dots.forEach((d, k) => d.addEventListener("click", () => go(k)));
    root.querySelectorAll(".hl-arrow").forEach((b) => b.addEventListener("click", () => go(cur + Number(b.dataset.dir))));
    track.addEventListener("keydown", (e) => {
      if (e.key === "ArrowRight") { e.preventDefault(); go(cur + 1); }
      if (e.key === "ArrowLeft") { e.preventDefault(); go(cur - 1); }
    });
    // Pindah otomatis = saat animasi pengisi titik selesai (jeda ikut berhenti otomatis)
    dots.forEach((d) => d.querySelector("i").addEventListener("animationend", () => go(cur + 1)));
    const pause = (on) => root.classList.toggle("is-paused", on);
    root.addEventListener("mouseenter", () => pause(true));
    root.addEventListener("mouseleave", () => pause(root.contains(document.activeElement)));
    root.addEventListener("focusin", () => pause(true));
    root.addEventListener("focusout", (e) => { if (!root.contains(e.relatedTarget)) pause(false); });
    root.addEventListener("touchstart", () => pause(true), { passive: true });
    root.addEventListener("touchend", () => setTimeout(() => pause(false), 1500), { passive: true });
    document.addEventListener("visibilitychange", () => pause(document.hidden));
    window.addEventListener("resize", () => track.scrollTo({ left: cur * track.clientWidth }));
    if (reduce || slides.length < 2) root.classList.add("no-auto");
    setActive(0);
  }

  function isAlertActive(a) {
    const now = new Date();
    return new Date(a.starts_at) <= now && new Date(a.ends_at) > now;
  }

  // Peringatan yang relevan untuk pekerja (area & shift cocok, atau berlaku umum)
  function alertsFor(alerts, emp) {
    const order = { HIGH: 0, MEDIUM: 1, LOW: 2 };
    return alerts
      .filter(isAlertActive)
      .filter((a) => (!a.area_id || a.area_id === emp?.area_id) && (!a.shift_id || a.shift_id === emp?.shift_id))
      .sort((a, b) => order[a.level] - order[b.level]);
  }

  function alertCard(a, names = {}) {
    const where = [names.area || (a.area_id ? "" : "Semua area"), names.shift].filter(Boolean).join(", ");
    return `<article class="alert-card lvl-${a.level}">
      <div class="row">${badge(LEVEL, a.level)}${where ? `<span class="muted small">${esc(where)}</span>` : ""}</div>
      <h3>${esc(a.title)}</h3>
      ${a.description ? `<p>${esc(a.description)}</p>` : ""}
      <div class="muted small">Berlaku sampai ${fmtDateTime(a.ends_at)}</div>
    </article>`;
  }

  // ---------- Suara (membacakan materi) ----------
  // Dibuat tahan banting untuk HP: Chrome Android mengabaikan speak() tepat setelah cancel(),
  // teks panjang sering gagal bila dikirim sekaligus, dan Android lama menamai suara Indonesia "in_ID".
  let speaking = null;
  let session = 0;
  const SPEAK_HELP = "Suara tidak keluar di HP ini. Cek volume media (bukan volume dering), lalu pastikan suara Bahasa Indonesia terpasang: Pengaturan → Bahasa → Output teks ke ucapan → Mesin Google → unduh Bahasa Indonesia.";
  function canSpeak() {
    return "speechSynthesis" in window && "SpeechSynthesisUtterance" in window;
  }
  function pickVoice() {
    const voices = canSpeak() ? window.speechSynthesis.getVoices() : [];
    const id = voices.filter((v) => /^(id|in)([-_]|$)/i.test(v.lang || ""));
    return id.find((v) => v.localService) || id[0] || null;
  }
  if (canSpeak()) {
    // Daftar suara dimuat bertahap di HP; panggil sekali supaya siap saat tombol ditekan.
    try { window.speechSynthesis.getVoices(); window.speechSynthesis.addEventListener?.("voiceschanged", () => window.speechSynthesis.getVoices()); } catch (e) {}
  }
  // Pecah per kalimat, maksimal sekitar 200 karakter per bagian.
  function speechChunks(text) {
    const clean = String(text || "").replace(/\s+/g, " ").trim();
    const parts = clean.match(/[^.!?;:]+[.!?;:]*/g) || [clean];
    const out = [];
    let cur = "";
    for (const p of parts) {
      if (cur && (cur + p).length > 200) { out.push(cur.trim()); cur = p; } else cur += p;
    }
    if (cur.trim()) out.push(cur.trim());
    return out.flatMap((c) => (c.length <= 220 ? [c] : c.match(/.{1,200}(\s|$)/g).map((x) => x.trim()))).filter(Boolean);
  }
  const ID_MISSING = "Suara Bahasa Indonesia belum ada di HP ini, jadi dibacakan dengan suara bawaan HP. Supaya lafalnya Indonesia: pasang \"Layanan Ucapan oleh Google\" dari Play Store, jadikan mesin utama di Pengaturan → Output teks ke ucapan, lalu unduh Bahasa Indonesia.";
  let warnedNoId = false;
  function speak(text, onEnd, fallback = false) {
    if (!canSpeak()) return false;
    const synth = window.speechSynthesis;
    const my = ++session;
    const list = speechChunks(text);
    if (!list.length) return false;
    let started = false, finished = false, guard = null;
    const done = (fail) => {
      if (finished || my !== session) return;
      // Mesin menolak bahasa Indonesia (tidak ada suaranya): ulangi sekali dengan suara bawaan HP.
      if (fail && !fallback && /synthesis-failed|language-unavailable|voice-unavailable/.test(fail) && !pickVoice()) {
        finished = true; speaking = null; clearTimeout(guard);
        try { synth.cancel(); } catch (e) {}
        if (!warnedNoId) { warnedNoId = true; window.App?.toast && App.toast(ID_MISSING, "ok", 12000); }
        setTimeout(() => { if (my === session) speak(text, onEnd, true); }, 300);
        return;
      }
      finished = true; speaking = null; clearTimeout(guard);
      if (fail) {
        try { synth.cancel(); } catch (e) {}
        // Kode singkat untuk mencari penyebab: browser, jumlah suara (semua/Indonesia), jenis kegagalan.
        const all = synth.getVoices();
        const br = navigator.brave ? "Brave" : /SamsungBrowser/.test(navigator.userAgent) ? "Samsung" : /EdgA?\//.test(navigator.userAgent) ? "Edge" : /Chrome\//.test(navigator.userAgent) ? "Chrome" : /Safari\//.test(navigator.userAgent) ? "Safari" : "lain";
        const mode = matchMedia("(display-mode: standalone)").matches ? "app" : "web";
        const msg = `${SPEAK_HELP} (Kode: ${br}-${mode}, suara ${all.length}/${all.filter((v) => /^(id|in)([-_]|$)/i.test(v.lang || "")).length}, ${fail})`;
        window.App?.toast ? App.toast(msg, "error", 15000) : alert(msg);
      }
      onEnd && onEnd();
    };
    const all = synth.getVoices();
    const voice = fallback ? (all.find((v) => v.default) || all[0] || null) : pickVoice();
    // Sudah jelas tidak ada suara Indonesia: langsung pakai suara bawaan, tanpa menunggu gagal.
    if (!fallback && !voice && all.length) {
      if (!warnedNoId) { warnedNoId = true; window.App?.toast && App.toast(ID_MISSING, "ok", 12000); }
      return speak(text, onEnd, true);
    }
    const go = () => {
      if (my !== session) return;
      list.forEach((t, i) => {
        const u = new SpeechSynthesisUtterance(t);
        if (fallback) { if (voice?.lang) u.lang = voice.lang.replace("_", "-"); } else u.lang = "id-ID";
        u.rate = 0.95;
        if (voice) u.voice = voice;
        u.onstart = () => { started = true; };
        if (i === list.length - 1) u.onend = () => done();
        u.onerror = (e) => { if (e.error === "interrupted" || e.error === "canceled") return; done(e.error || "error"); };
        synth.speak(u);
      });
      try { synth.resume(); } catch (e) {} // sebagian HP memulai dalam keadaan jeda
      guard = setTimeout(() => { if (!started && !synth.speaking) done("no-start"); }, 6000);
    };
    speaking = my;
    if (synth.speaking || synth.pending) { synth.cancel(); setTimeout(go, 250); } else go();
    return true;
  }
  function stopSpeaking() {
    session++;
    if (canSpeak()) window.speechSynthesis.cancel();
    speaking = null;
  }

  function telHref(phone) {
    return "tel:" + String(phone || "").replace(/[^0-9+]/g, "");
  }

  function phoneText(phone) {
    const d = String(phone || "").replace(/\D/g, "");
    if (d.length <= 4) return d;
    return d.replace(/(\d{4})(?=\d)/g, "$1-");
  }

  // ---------- Cadangan offline (data darurat tetap tampil tanpa sinyal) ----------
  function saveOffline(key, data) {
    try { localStorage.setItem("ptai-offline-" + key, JSON.stringify({ at: Date.now(), data })); } catch (_) { /* abaikan */ }
  }
  function loadOffline(key) {
    try {
      const raw = localStorage.getItem("ptai-offline-" + key);
      return raw ? JSON.parse(raw) : null;
    } catch (_) { return null; }
  }

  // ---------- Inspeksi peralatan ----------
  const EQUIP_KIND = {
    apar: { label: "APAR" },
    shower: { label: "Safety shower" },
    eyewash: { label: "Eyewash" },
    gas: { label: "Detektor gas" },
    scba: { label: "SCBA" },
    hydrant: { label: "Hydrant" },
    lainnya: { label: "Lainnya" },
  };
  // Daftar periksa singkat per jenis; cukup untuk inspeksi rutin, bukan pengganti uji berkala oleh pihak berwenang
  const INSPECT_ITEMS = {
    apar: ["Jarum tekanan di area hijau", "Segel dan pin pengaman utuh", "Selang dan nozzle tidak retak atau tersumbat", "Tabung tidak berkarat, penyok, atau bocor", "Label dan tanggal isi ulang masih berlaku", "Mudah dijangkau, tidak terhalang"],
    shower: ["Air mengalir lancar saat tuas ditarik", "Air jernih, tidak berkarat", "Eyewash mengalir ke kedua mata", "Area sekitar bebas halangan", "Tanda petunjuk terlihat jelas"],
    eyewash: ["Air mengalir ke kedua mata dengan tekanan cukup", "Penutup nozzle terpasang dan bersih", "Air jernih, tidak berbau", "Mudah dijangkau dan tanda terlihat"],
    gas: ["Alarm suara dan lampu menyala saat diuji (bump test)", "Kalibrasi masih berlaku", "Daya atau baterai cukup", "Sensor dan casing bersih, tidak rusak"],
    scba: ["Tekanan tabung penuh (cek manometer)", "Masker utuh, kaca tidak retak", "Harness dan katup berfungsi", "Alarm tekanan rendah berbunyi saat diuji", "Tersimpan di kotak dan mudah dijangkau"],
    hydrant: ["Box hydrant tidak terkunci dan tidak terhalang", "Selang dan nozzle lengkap, tidak rusak", "Katup tidak bocor", "Tekanan air tersedia (cek gauge)"],
    lainnya: ["Kondisi fisik baik", "Berfungsi saat diuji", "Mudah dijangkau, tidak terhalang", "Label dan tanda terlihat jelas"],
  };
  // Status peralatan: temuan | lewat | segera | baik
  function equipStatus(e, now = Date.now()) {
    if (e.last_result === "temuan") return "temuan";
    if (!e.last_inspected_at) return "lewat";
    const due = new Date(e.last_inspected_at).getTime() + e.interval_days * 86400000;
    if (due < now) return "lewat";
    if (due - now < Math.min(7, Math.ceil(e.interval_days / 4)) * 86400000) return "segera";
    return "baik";
  }
  const EQUIP_STATUS = {
    temuan: { label: "Perlu perbaikan", badge: "red" },
    lewat: { label: "Lewat jadwal", badge: "yellow" },
    segera: { label: "Segera diperiksa", badge: "blue" },
    baik: { label: "Baik", badge: "green" },
  };
  const equipDue = (e) => (e.last_inspected_at ? new Date(new Date(e.last_inspected_at).getTime() + e.interval_days * 86400000) : null);

  window.K3 = {
    EQUIP_KIND, INSPECT_ITEMS, EQUIP_STATUS, equipStatus, equipDue,
    LEVEL, HZ_CATEGORY, HZ_SEVERITY, HZ_STATUS, badge,
    safeDays, safetyCard, HL, carouselHTML, thanksFromReports, thanksFromSummary, initCarousel, isAlertActive, alertsFor, alertCard,
    canSpeak, speak, stopSpeaking, telHref, phoneText,
    saveOffline, loadOffline,
  };
})();
