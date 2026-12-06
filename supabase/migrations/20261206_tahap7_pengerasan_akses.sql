-- =====================================================
-- Tahap 7: pengerasan akses (lapisan pengaman tambahan)
-- Semua tabel sudah dijaga RLS. Di sini izin dasar untuk
-- pengunjung yang belum login (anon) dicabut, supaya data
-- tetap tertutup walau suatu saat RLS tidak sengaja dimatikan.
-- Tidak ada data yang diubah atau dihapus.
-- =====================================================

revoke all on all tables in schema public from anon;
revoke all on all sequences in schema public from anon;
revoke execute on function public.touch_updated_at() from anon, public;

-- Tabel/fungsi baru di masa depan juga tidak otomatis terbuka untuk anon
alter default privileges in schema public revoke all on tables from anon;
alter default privileges in schema public revoke all on sequences from anon;
alter default privileges in schema public revoke execute on functions from anon;
