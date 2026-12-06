-- =====================================================
-- Sorotan K3 untuk Beranda pekerja
-- Pekerja tidak boleh membaca laporan bahaya orang lain (RLS).
-- Fungsi ini hanya mengembalikan ringkasan yang aman dibagikan:
--   - jumlah laporan per bulan (6 bulan, zona Asia/Jakarta)
--   - jumlah laporan anonim bulan ini
--   - satu cerita perbaikan terakhir: judul, tindakan, area, waktu
-- Nama, NIK, cerita asli pelapor, dan foto TIDAK pernah dikembalikan.
-- =====================================================
create or replace function public.k3_highlights()
returns jsonb
language plpgsql
stable
security definer
set search_path to ''
as $$
declare
  v_role text;
  m0 timestamp := date_trunc('month', now() at time zone 'Asia/Jakarta');
  v_story jsonb;
  v_months jsonb;
  v_anon int;
begin
  select role into v_role from public.profiles where id = auth.uid() and is_active;
  if v_role is null then raise exception 'Sesi tidak valid. Silakan login ulang.'; end if;

  select jsonb_agg(jsonb_build_object(
           'month', to_char(g.m, 'YYYY-MM'),
           'n', (select count(*) from public.hazard_reports r
                  where (r.created_at at time zone 'Asia/Jakarta') >= g.m
                    and (r.created_at at time zone 'Asia/Jakarta') < g.m + interval '1 month')) order by g.m)
    into v_months
    from generate_series(m0 - interval '5 months', m0, interval '1 month') as g(m);

  select count(*) into v_anon from public.hazard_reports r
   where (r.created_at at time zone 'Asia/Jakarta') >= m0 and r.is_anonymous;

  select jsonb_build_object('title', r.title, 'action', r.corrective_action, 'area', a.name,
                            'created_at', r.created_at, 'closed_at', r.closed_at)
    into v_story
    from public.hazard_reports r left join public.areas a on a.id = r.area_id
   where r.status = 'selesai' and r.closed_at is not null
   order by r.closed_at desc
   limit 1;

  return jsonb_build_object('months', v_months, 'anon', v_anon, 'story', v_story);
end $$;

revoke all on function public.k3_highlights() from public, anon;
grant execute on function public.k3_highlights() to authenticated;
