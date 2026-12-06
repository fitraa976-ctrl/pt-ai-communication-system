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
    kondisi: { label: "Kondisi tidak aman", hint: "Peralatan rusak, lantai licin, kabel terkelupas, APAR terhalang." },
    perilaku: { label: "Tindakan tidak aman", hint: "Tidak memakai APD, melanggar prosedur, bercanda di area mesin." },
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
  let speaking = null;
  function canSpeak() {
    return "speechSynthesis" in window && "SpeechSynthesisUtterance" in window;
  }
  function speak(text, onEnd) {
    if (!canSpeak()) return false;
    window.speechSynthesis.cancel();
    const u = new SpeechSynthesisUtterance(text);
    u.lang = "id-ID";
    u.rate = 0.95;
    const voice = window.speechSynthesis.getVoices().find((v) => v.lang && v.lang.toLowerCase().startsWith("id"));
    if (voice) u.voice = voice;
    u.onend = u.onerror = () => { speaking = null; onEnd && onEnd(); };
    speaking = u;
    window.speechSynthesis.speak(u);
    return true;
  }
  function stopSpeaking() {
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

  window.K3 = {
    LEVEL, HZ_CATEGORY, HZ_SEVERITY, HZ_STATUS, badge,
    safeDays, safetyCard, isAlertActive, alertsFor, alertCard,
    canSpeak, speak, stopSpeaking, telHref, phoneText,
    saveOffline, loadOffline,
  };
})();
