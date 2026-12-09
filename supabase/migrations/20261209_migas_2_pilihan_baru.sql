-- =====================================================
-- Tema migas (bagian 2): pilihan baru
--  - kategori laporan bahaya: kebocoran/tumpahan, api/gas berbahaya
--  - jenis konfirmasi pengumuman: apel darurat (muster)
--  - target pengumuman: per kontraktor
-- Aturan lama hanya diperlebar (semua data lama tetap sah).
-- =====================================================
alter table public.hazard_reports drop constraint hazard_reports_category_check;
alter table public.hazard_reports add constraint hazard_reports_category_check
  check (category in ('kondisi', 'perilaku', 'nearmiss', 'kecelakaan', 'kebocoran', 'gas'));

alter table public.announcements drop constraint announcements_confirm_type_check;
alter table public.announcements add constraint announcements_confirm_type_check
  check (confirm_type in ('phrase', 'open', 'muster'));

alter table public.announcement_targets drop constraint announcement_targets_target_type_check;
alter table public.announcement_targets add constraint announcement_targets_target_type_check
  check (target_type in ('department', 'area', 'shift', 'employee', 'contractor'));

-- Penerima pengumuman: kelompok kontraktor ikut dihitung seperti department/area/shift
create or replace function public.resolve_recipients(p_id bigint)
returns table(employee_id bigint)
language sql stable security definer set search_path to '' as $$
  with a as (select target_all from public.announcements where id = p_id),
  t as (select target_type, target_id from public.announcement_targets where announcement_id = p_id),
  has as (
    select
      exists(select 1 from t where target_type = 'department') as f_dept,
      exists(select 1 from t where target_type = 'area') as f_area,
      exists(select 1 from t where target_type = 'shift') as f_shift,
      exists(select 1 from t where target_type = 'contractor') as f_con
  )
  select e.id from public.employees e, a, has
  where e.status = 'Aktif'
    and not exists (select 1 from public.profiles p where p.employee_id = e.id and p.role in ('hse','admin'))
    and (
      a.target_all
      or (
        (has.f_dept or has.f_area or has.f_shift or has.f_con)
        and (not has.f_dept or e.department_id in (select target_id from t where target_type = 'department'))
        and (not has.f_area or e.area_id in (select target_id from t where target_type = 'area'))
        and (not has.f_shift or e.shift_id in (select target_id from t where target_type = 'shift'))
        and (not has.f_con or e.contractor_id in (select target_id from t where target_type = 'contractor'))
      )
      or e.id in (select target_id from t where target_type = 'employee')
    )
$$;

-- Kirim laporan bahaya: kategori baru + waktu asli untuk laporan yang tertunda karena offline
-- (p->>'reported_at', dibatasi maksimal 72 jam ke belakang)
create or replace function public.submit_hazard_report(p jsonb)
returns jsonb
language plpgsql security definer set search_path to '' as $$
declare
  v_prof public.profiles;
  v_id bigint;
  v_code text;
  v_today int;
  v_at timestamptz := now();
begin
  select * into v_prof from public.profiles where id = auth.uid() and is_active;
  if v_prof.id is null then raise exception 'Sesi tidak valid. Silakan login ulang.'; end if;
  if v_prof.role <> 'employee' then raise exception 'Laporan bahaya dikirim dari akun pekerja.'; end if;

  if nullif(p->>'reported_at', '') is not null then
    v_at := least(now(), greatest((p->>'reported_at')::timestamptz, now() - interval '72 hours'));
  end if;

  select count(*) into v_today from public.hazard_report_owners o
    join public.hazard_reports r on r.id = o.report_id
   where o.profile_id = auth.uid() and r.created_at > now() - interval '1 day';
  if v_today >= 10 then raise exception 'Batas 10 laporan per hari tercapai. Untuk keadaan darurat, gunakan nomor darurat.'; end if;

  if coalesce(p->>'category','') not in ('kondisi','perilaku','nearmiss','kecelakaan','kebocoran','gas') then raise exception 'Pilih jenis laporan.'; end if;
  if coalesce(p->>'severity','') not in ('HIGH','MEDIUM','LOW') then raise exception 'Pilih tingkat risiko.'; end if;
  if char_length(trim(coalesce(p->>'title',''))) < 5 then raise exception 'Judul minimal 5 karakter.'; end if;
  if char_length(trim(coalesce(p->>'description',''))) < 10 then raise exception 'Ceritakan kejadiannya minimal 10 karakter.'; end if;

  insert into public.hazard_reports (category, severity, area_id, location_detail, title, description, immediate_action,
                                     is_anonymous, reporter_name, reporter_nik, created_at, updated_at)
  values (p->>'category', p->>'severity', nullif(p->>'area_id','')::bigint, nullif(trim(p->>'location_detail'),''),
          trim(p->>'title'), trim(p->>'description'), nullif(trim(p->>'immediate_action'),''),
          coalesce((p->>'is_anonymous')::boolean, false),
          case when coalesce((p->>'is_anonymous')::boolean, false) then null else v_prof.full_name end,
          case when coalesce((p->>'is_anonymous')::boolean, false) then null else v_prof.nik end,
          v_at, now())
  returning id, code into v_id, v_code;

  insert into public.hazard_report_owners (report_id, profile_id) values (v_id, auth.uid());
  insert into public.hazard_report_updates (report_id, status, note, by_name, created_at)
  values (v_id, 'baru',
          case when v_at < now() - interval '5 minutes'
               then 'Laporan dibuat saat tidak ada sinyal, terkirim otomatis begitu HP kembali online.'
               else 'Laporan diterima sistem.' end,
          'Sistem', now());

  return jsonb_build_object('id', v_id, 'code', v_code);
end $$;
