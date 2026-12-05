// =====================================================
// Fungsi bersama untuk pengumuman (HSE, Admin, Pekerja)
// =====================================================
(function () {
  const { esc, fmtDateTime } = App;

  const PRIORITY = {
    HIGH: { label: "Tinggi", badge: "red", hint: "Kritis atau darurat. Tampil paling atas dan berwarna merah di inbox pekerja." },
    MEDIUM: { label: "Sedang", badge: "yellow", hint: "Penting, perlu dibaca dalam waktu dekat." },
    LOW: { label: "Rendah", badge: "grey", hint: "Informasi rutin." },
  };

  const CONFIRM = {
    phrase: "Wajib ketik frasa",
    open: "Cukup dibuka",
  };

  const FILES_BUCKET = "announcement-files";

  function isExpired(a) {
    return !!a.expires_at && new Date(a.expires_at) <= new Date();
  }

  // Status yang dilihat orang: draft / aktif / kedaluwarsa / arsip
  function displayStatus(a) {
    if (a.status === "draft") return { key: "draft", label: "Draft", badge: "grey" };
    if (a.status === "archived") return { key: "archived", label: "Diarsipkan", badge: "grey" };
    if (isExpired(a)) return { key: "expired", label: "Kedaluwarsa", badge: "yellow" };
    return { key: "active", label: "Aktif", badge: "green" };
  }

  function priorityBadge(p) {
    const x = PRIORITY[p] || PRIORITY.MEDIUM;
    return `<span class="badge ${x.badge}">${x.label}</span>`;
  }

  function statusBadge(a) {
    const s = displayStatus(a);
    return `<span class="badge ${s.badge}">${s.label}</span>`;
  }

  // Isi pengumuman: teks biasa -> paragraf (aman dari HTML)
  function renderBody(text) {
    return String(text || "")
      .trim()
      .split(/\n\s*\n/)
      .map((p) => `<p>${esc(p).replace(/\n/g, "<br>")}</p>`)
      .join("");
  }

  // Ringkasan target penerima dalam kalimat
  function targetSummary(a, targets, master) {
    if (a.target_all) return "Semua karyawan aktif";
    const by = (type) => targets.filter((t) => t.target_type === type).map((t) => t.target_id);
    const names = (list, ids) => ids.map((id) => list.find((x) => x.id === id)?.name || `#${id}`).join(" / ");
    const parts = [];
    const d = by("department"), ar = by("area"), s = by("shift"), e = by("employee");
    if (d.length) parts.push(`Department ${names(master.depts, d)}`);
    if (ar.length) parts.push(`Area ${names(master.areas, ar)}`);
    if (s.length) parts.push(`${names(master.shifts, s)}`);
    let text = parts.join(", ");
    if (e.length) text += (text ? " + " : "") + `${e.length} orang`;
    return text || "Belum ditentukan";
  }

  // Hitung penerima (sama dengan aturan di database: dalam satu jenis ATAU, antar jenis DAN, individu ditambah)
  function resolveRecipients(employees, sel) {
    const active = employees.filter((e) => e.status === "Aktif");
    if (sel.all) return active;
    const hasD = sel.departments.length, hasA = sel.areas.length, hasS = sel.shifts.length;
    const group = hasD || hasA || hasS;
    return active.filter((e) =>
      (group &&
        (!hasD || sel.departments.includes(e.department_id)) &&
        (!hasA || sel.areas.includes(e.area_id)) &&
        (!hasS || sel.shifts.includes(e.shift_id))) ||
      sel.employees.includes(e.id)
    );
  }

  function fileSize(bytes) {
    if (!bytes && bytes !== 0) return "";
    if (bytes < 1024 * 1024) return `${Math.max(1, Math.round(bytes / 1024))} KB`;
    return `${(bytes / 1024 / 1024).toFixed(1)} MB`;
  }

  async function attachmentLinks(list) {
    if (!list.length) return {};
    const { data } = await App.sb.storage.from(FILES_BUCKET).createSignedUrls(list.map((x) => x.path), 3600);
    const map = {};
    (data || []).forEach((d) => { if (d.signedUrl) map[d.path] = d.signedUrl; });
    return map;
  }

  function attachmentsHtml(list, links) {
    if (!list.length) return "";
    return `<ul class="attach-list">${list.map((f) => `
      <li><a href="${esc(links[f.path] || "#")}" target="_blank" rel="noopener">
        <span class="attach-type">${f.mime_type === "application/pdf" ? "PDF" : "Gambar"}</span>
        <span>${esc(f.file_name)}</span>
        <span class="muted small">${fileSize(f.size_bytes)}</span>
      </a></li>`).join("")}</ul>`;
  }

  function expiryText(a) {
    if (!a.expires_at) return "Tanpa batas waktu";
    return (isExpired(a) ? "Berakhir " : "Berlaku sampai ") + fmtDateTime(a.expires_at);
  }

  window.Ann = {
    PRIORITY,
    CONFIRM,
    FILES_BUCKET,
    isExpired,
    displayStatus,
    priorityBadge,
    statusBadge,
    renderBody,
    targetSummary,
    resolveRecipients,
    fileSize,
    attachmentLinks,
    attachmentsHtml,
    expiryText,
  };
})();
