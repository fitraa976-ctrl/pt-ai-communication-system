# PT AI Communication System

Platform komunikasi HSE satu arah: tim HSE menerbitkan informasi K3, pekerja membaca dan mengonfirmasi, HSE memantau hasilnya.

Versi HTML ini menggantikan versi Laravel sebelumnya. Rancangan lengkap ada di dokumen Blueprint v2.0.

## Teknologi

- Tampilan: HTML, CSS, JavaScript biasa (tanpa build), di-hosting di GitHub Pages.
- Server dan database: Supabase (Auth, PostgreSQL dengan Row Level Security, Edge Function).
- Library: `@supabase/supabase-js` v2, disimpan di `assets/js/vendor/`.

## Struktur folder

| Folder / file | Isi |
| --- | --- |
| `index.html` | Halaman login (NIK + password) |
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
- Semua data adalah data contoh, bukan data pekerja asli.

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
- [ ] Tahap 7: PWA (bisa dipasang di HP, mode offline) dan cek akhir rilis
