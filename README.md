# PT AI Energi Nusantara — Portal K3

Portal komunikasi K3 untuk perusahaan migas (simulasi, data fiktif): tim HSE menerbitkan informasi K3, pekerja membaca dan mengonfirmasi, check-in sebelum shift, dan melaporkan bahaya; HSE memantau hasilnya.

Nama repo tetap `pt-ai-communication-system`. PT AI Energi Nusantara adalah perusahaan simulasi; semua data adalah data contoh.

Versi HTML ini menggantikan versi Laravel sebelumnya. Rancangan lengkap ada di dokumen Blueprint v2.0.

## Teknologi

- Tampilan: HTML, CSS, JavaScript biasa (tanpa build), di-hosting di GitHub Pages.
- Server dan database: Supabase (Auth, PostgreSQL dengan Row Level Security, Edge Function).
- Library: `@supabase/supabase-js` v2, disimpan di `assets/js/vendor/`.

## Struktur folder

| Folder / file | Isi |
| --- | --- |
| `index.html` | Halaman login (NIK + password) |
| `offline.html` | Halaman saat tidak ada internet (tombol ke Darurat dan B3) |
| `manifest.webmanifest`, `sw.js` | Supaya web bisa dipasang di HP seperti aplikasi dan Darurat/B3 bisa dibuka offline |
| `ganti-password.html` | Ganti password; wajib saat login pertama |
| `admin/` | Portal Administrator: kelola akun, audit log |
| `hse/` | Portal HSE |
| `pekerja/` | Portal pekerja: inbox dan data diri |
| `assets/` | Gaya tampilan, skrip bersama, konfigurasi Supabase |
| `supabase/migrations/` | Catatan perubahan database |
| `supabase/functions/admin-users/` | Edge Function pembuatan dan pengelolaan akun |

## Keamanan

- Kunci di `assets/js/config.js` adalah kunci publik (publishable). Aturan akses dijalankan di database.
- Kunci rahasia (service role) hanya ada di Edge Function di server Supabase, tidak pernah di repo ini.
- Semua tabel memakai Row Level Security; pengunjung yang belum login tidak punya izin ke tabel mana pun.
- Semua file (foto karyawan, lampiran, foto bahaya) disimpan di bucket privat dan dibuka lewat link sementara.
- Setiap halaman memasang Content Security Policy: halaman hanya boleh menghubungi situs ini dan project Supabase-nya.
- Service worker hanya menyimpan file tampilan. Data dari Supabase tidak pernah disimpan olehnya.
  Data darurat untuk mode offline disimpan halaman di perangkat pengguna yang sudah login, dan dihapus saat keluar.
- Semua data adalah data contoh, bukan data pekerja asli.

### Saat merilis versi baru

Naikkan `VERSION` di `sw.js` (misalnya `ptai-v7.0.1`) supaya HP yang sudah memasang aplikasi mengambil file terbaru.

### Pengaturan yang dilakukan di dashboard Supabase (sekali saja)

- Authentication → Providers → Email: panjang password minimal 8 karakter (sama dengan aturan di web).
- Leaked password protection (cek password bocor) tersedia di paket Supabase berbayar; aktifkan saat sudah pakai paket Pro.

## Status

- [x] Tahap 1: Fondasi (login NIK, tiga peran, kelola akun, wajib ganti password, audit log)
- [x] Tahap 2: Data master (karyawan, department, area, shift, import Excel + ZIP foto)
- [x] Tahap 3: Pengumuman (draft, target penerima, frasa, lampiran, terbit, terbit ulang, arsip)
- [x] Tahap 4: Portal pekerja (inbox, baca & konfirmasi frasa, riwayat, profil)
- [x] Tahap 5: Monitoring dan laporan (rekap per kelompok, WhatsApp, ekspor Excel, laporan kepatuhan)
- [x] Tahap 6: Konten K3 dan lapor bahaya
  - Beranda pekerja: rekor hari tanpa kecelakaan, peringatan aktif per area/shift, P5M terbaru
  - Lapor bahaya dua arah: pekerja kirim (boleh anonim, maks. 3 foto), HSE tindak lanjut (status, PIC, target, catatan), pelapor memantau riwayatnya
  - P5M / toolbox talk: materi bisa didengarkan (suara bahasa Indonesia), absen mandiri atau dicatat HSE
  - Darurat: telepon satu sentuh, titik kumpul sesuai area, prosedur, tetap tampil saat sinyal hilang (data terakhir)
  - Pustaka B3 ringkas (bukan pengganti SDS resmi)
  - HSE: halaman Laporan Bahaya, P5M, dan Konten K3; semua perubahan konten tercatat di audit log
- [x] Tahap 7: Aplikasi HP (PWA) dan cek akhir rilis
  - Bisa dipasang di layar utama HP (Android: menu akun → "Pasang aplikasi di HP"; iPhone: Safari → Bagikan → Tambah ke Layar Utama)
  - Darurat dan Pustaka B3 tetap terbuka tanpa internet (Tahap 8: juga Beranda/check-in dan Lapor Bahaya); halaman lain menampilkan halaman offline dan kembali otomatis saat online
  - Pengerasan akses database untuk pengunjung tanpa login, Content Security Policy di semua halaman
  - Cek akhir: semua link dan file halaman diperiksa, tes otomatis tampilan dan mode offline lulus
- [x] Tahap 8: Tema migas PT AI Energi Nusantara
  - Data area, shift 12 jam, P5M, Pustaka B3, prosedur darurat, dan kontak bertema migas hulu sampai hilir
  - Kontraktor: master data, perusahaan di data karyawan, target pengumuman dan rekap kepatuhan per perusahaan
  - Kategori laporan bahaya baru: kebocoran/tumpahan, api/gas berbahaya
  - Kartu "Mulai shift" di Beranda: peringatan hari ini, titik kumpul, check-in Siap kerja / Perlu evaluasi; rekap dan tindak lanjut di Dashboard HSE
  - Apel darurat: tombol "Saya sudah di titik kumpul" dan jumlah hadir langsung di halaman detail pengumuman
  - Offline lapangan: laporan bahaya dan check-in tersimpan di HP saat tanpa sinyal, terkirim otomatis dengan waktu aslinya
- [x] Tahap 9: Penyederhanaan alur untuk lokasi sinyal lemah
  - Inbox, baca pengumuman, dan P5M bisa dipakai tanpa sinyal; konfirmasi dan tanda hadir terkirim otomatis
  - Materi P5M masuk kartu Mulai shift: satu tombol mencatat check-in dan hadir P5M
  - Pengaturan perusahaan: check-in bisa dimatikan; frasa konfirmasi hanya untuk prioritas Tinggi
  - Template pengumuman dan peringatan bertema migas
  - Laporan bulanan K3 satu klik (cetak/PDF dan Excel)
- [x] Tahap 10: QR lokasi, suara pengumuman, impor kontraktor
  - Cetak QR per area (Konten K3 → Titik kumpul → Cetak QR lokasi): QR Lapor Bahaya mengisi area dan titik lokasi otomatis; QR titik kumpul mencatat hadir apel darurat sekali pindai (juga tanpa sinyal)
  - Tombol "Dengarkan pengumuman" di halaman baca pengumuman
  - Impor Excel karyawan: kolom Perusahaan untuk pekerja kontraktor
- [x] Tahap 11: Sidebar dan Beranda dua kolom
  - Menu pindah ke sidebar kiri di semua halaman; di laptop bisa diciutkan jadi ikon, di HP dan tablet jadi laci geser (tombol ☰)
  - Beranda pekerja di layar lebar: kolom kanan berisi Sorotan K3, Lapor bahaya, Telepon darurat, dan laporan bahaya Anda
- [x] Tahap 12: Notifikasi ke HP dan inspeksi peralatan
  - Notifikasi (Web Push): pengumuman Tinggi/Sedang dan apel darurat ke pekerja, laporan risiko tinggi ke HSE, kabar status laporan ke pelapor
  - Pengingat otomatis tiap jam: pengumuman Tinggi belum dikonfirmasi setelah 2 jam; ringkasan pagi 07.00 WIB untuk HSE
  - Kunci VAPID rahasia hanya di Supabase Vault; pengiriman lewat Edge Function `push` (supabase/functions/push)
  - Peralatan keselamatan (APAR, safety shower, eyewash, detektor gas, SCBA, hydrant): jadwal, status, QR per peralatan, riwayat, ekspor Excel
  - Inspeksi lewat QR dengan daftar periksa per jenis, bisa tanpa sinyal; temuan otomatis menjadi laporan bahaya
- [ ] Berikutnya: multi-perusahaan dan modul berlangganan
