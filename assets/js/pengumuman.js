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
    muster: "Apel darurat (lapor hadir di titik kumpul)",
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
    const d = by("department"), ar = by("area"), s = by("shift"), e = by("employee"), c = by("contractor");
    if (d.length) parts.push(`Department ${names(master.depts, d)}`);
    if (ar.length) parts.push(`Area ${names(master.areas, ar)}`);
    if (s.length) parts.push(`${names(master.shifts, s)}`);
    if (c.length) parts.push(`Kontraktor ${names(master.contractors || [], c)}`);
    let text = parts.join(", ");
    if (e.length) text += (text ? " + " : "") + `${e.length} orang`;
    return text || "Belum ditentukan";
  }

  // Hitung penerima (sama dengan aturan di database: dalam satu jenis ATAU, antar jenis DAN, individu ditambah)
  function resolveRecipients(employees, sel) {
    const active = employees.filter((e) => e.status === "Aktif");
    if (sel.all) return active;
    const cons = sel.contractors || [];
    const hasD = sel.departments.length, hasA = sel.areas.length, hasS = sel.shifts.length, hasC = cons.length;
    const group = hasD || hasA || hasS || hasC;
    return active.filter((e) =>
      (group &&
        (!hasD || sel.departments.includes(e.department_id)) &&
        (!hasA || sel.areas.includes(e.area_id)) &&
        (!hasS || sel.shifts.includes(e.shift_id)) &&
        (!hasC || cons.includes(e.contractor_id))) ||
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

  // ---------- Monitoring ----------
  function isDone(r, a) {
    return a.confirm_type === "open" ? !!r.opened_at : !!r.confirmed_at;
  }

  // Kelompokkan penerima: [{ name, total, done, pct, pending: [...] }]
  function groupStats(rows, keyFn) {
    const m = new Map();
    for (const row of rows) {
      const k = keyFn(row) || "Belum ditentukan";
      if (!m.has(k)) m.set(k, { name: k, total: 0, done: 0, pending: [] });
      const g = m.get(k);
      g.total++;
      if (row._done) g.done++; else g.pending.push(row);
    }
    return [...m.values()]
      .map((g) => ({ ...g, pct: g.total ? Math.round((g.done / g.total) * 100) : 0 }))
      .sort((a, b) => a.pct - b.pct || b.total - a.total);
  }

  function pctBar(done, total) {
    const pct = total ? Math.round((done / total) * 100) : 0;
    return `<div class="progress" aria-hidden="true"><span style="width:${pct}%"></span></div>
      <div class="progress-text">${done} dari ${total} (${pct}%)</div>`;
  }

  function siteRoot() {
    return new URL(document.body.dataset.root || "", location.href).href;
  }

  function readLink(id) {
    return `${siteRoot()}pekerja/baca.html?id=${id}`;
  }

  // Nomor HP Indonesia -> format wa.me (62...)
  function waNumber(phone) {
    let d = String(phone || "").replace(/\D/g, "");
    if (!d) return null;
    if (d.startsWith("0")) d = "62" + d.slice(1);
    else if (d.startsWith("8")) d = "62" + d;
    return d.length >= 10 ? d : null;
  }

  function openWhatsApp(text, number) {
    const url = `https://wa.me/${number || ""}?text=${encodeURIComponent(text)}`;
    window.open(url, "_blank", "noopener");
  }

  function loadScript(src) {
    return new Promise((resolve, reject) => {
      if ([...document.scripts].some((s) => s.src.endsWith(src.replace(/^(\.\.\/)+/, "")))) return resolve();
      const el = document.createElement("script");
      el.src = src;
      el.onload = resolve;
      el.onerror = () => reject(new Error("Gagal memuat " + src));
      document.head.appendChild(el);
    });
  }

  // Buat file Excel dari beberapa sheet: [{ name, columns:[{header,key,width}], rows:[{...}] }]
  async function downloadXlsx(filename, sheets) {
    await loadScript(`${document.body.dataset.root || ""}assets/js/vendor/exceljs.min.js`);
    const wb = new ExcelJS.Workbook();
    wb.creator = "PT AI Energi Nusantara";
    for (const sh of sheets) {
      const ws = wb.addWorksheet(sh.name.slice(0, 31), { views: [{ state: "frozen", ySplit: sh.title ? 3 : 1 }] });
      let start = 1;
      if (sh.title) {
        ws.getCell(1, 1).value = sh.title;
        ws.getCell(1, 1).font = { bold: true, size: 13 };
        ws.getCell(2, 1).value = sh.subtitle || "";
        ws.getCell(2, 1).font = { color: { argb: "FF5B6670" } };
        start = 3;
      }
      const head = ws.getRow(start);
      sh.columns.forEach((c, i) => {
        head.getCell(i + 1).value = c.header;
        ws.getColumn(i + 1).width = c.width || 16;
        if (c.numFmt) ws.getColumn(i + 1).numFmt = c.numFmt;
      });
      head.font = { bold: true, color: { argb: "FFFFFFFF" } };
      head.fill = { type: "pattern", pattern: "solid", fgColor: { argb: "FF0B6E4F" } };
      sh.rows.forEach((r, i) => {
        const row = ws.getRow(start + 1 + i);
        sh.columns.forEach((c, j) => { row.getCell(j + 1).value = r[c.key] ?? ""; });
      });
      if (sh.rows.length) ws.autoFilter = { from: { row: start, column: 1 }, to: { row: start, column: sh.columns.length } };
    }
    const buf = await wb.xlsx.writeBuffer();
    const blob = new Blob([buf], { type: "application/vnd.openxmlformats-officedocument.spreadsheetml.sheet" });
    const a = document.createElement("a");
    a.href = URL.createObjectURL(blob);
    a.download = filename;
    document.body.appendChild(a);
    a.click();
    a.remove();
    setTimeout(() => URL.revokeObjectURL(a.href), 2000);
  }

  function safeFileName(text) {
    return String(text).replace(/[^A-Za-z0-9 _-]+/g, "").trim().replace(/\s+/g, "-").slice(0, 60) || "laporan";
  }

  // Tanggal lokal (WIB) untuk sel Excel, sebagai teks yang mudah dibaca
  function xlDate(v) {
    return v ? fmtDateTime(v) : "";
  }

  window.Ann = {
    isDone,
    groupStats,
    pctBar,
    siteRoot,
    readLink,
    waNumber,
    openWhatsApp,
    loadScript,
    downloadXlsx,
    safeFileName,
    xlDate,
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
