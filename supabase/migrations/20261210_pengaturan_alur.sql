-- =====================================================
-- Pengaturan alur per perusahaan (diubah HSE di Konten K3 > Pengaturan)
--  - checkin_enabled: kartu Mulai shift memakai check-in Siap kerja / Perlu evaluasi
--  - phrase_high_only: frasa konfirmasi hanya boleh untuk pengumuman prioritas Tinggi
-- Hanya menambah kolom; nilai awal sama dengan perilaku sekarang.
-- =====================================================
alter table public.safety_settings add column if not exists checkin_enabled boolean not null default true;
alter table public.safety_settings add column if not exists phrase_high_only boolean not null default true;
