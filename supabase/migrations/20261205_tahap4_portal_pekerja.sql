-- =========================================
-- TAHAP 4: PORTAL PEKERJA (BUKA & KONFIRMASI)
-- =========================================

-- Karyawan yang akunnya berperan HSE/Admin adalah pengirim, bukan penerima
create or replace function public.resolve_recipients(p_id bigint)
returns table (employee_id bigint) language sql stable security definer set search_path = '' as $$
  with a as (select target_all from public.announcements where id = p_id),
  t as (select target_type, target_id from public.announcement_targets where announcement_id = p_id),
  has as (
    select
      exists(select 1 from t where target_type = 'department') as f_dept,
      exists(select 1 from t where target_type = 'area') as f_area,
      exists(select 1 from t where target_type = 'shift') as f_shift
  )
  select e.id from public.employees e, a, has
  where e.status = 'Aktif'
    and not exists (select 1 from public.profiles p where p.employee_id = e.id and p.role in ('hse','admin'))
    and (
      a.target_all
      or (
        (has.f_dept or has.f_area or has.f_shift)
        and (not has.f_dept or e.department_id in (select target_id from t where target_type = 'department'))
        and (not has.f_area or e.area_id in (select target_id from t where target_type = 'area'))
        and (not has.f_shift or e.shift_id in (select target_id from t where target_type = 'shift'))
      )
      or e.id in (select target_id from t where target_type = 'employee')
    )
$$;
revoke all on function public.resolve_recipients(bigint) from public, anon, authenticated;

-- Catat bahwa pekerja membuka pengumuman (sekali; waktu pertama dibuka yang disimpan)
create or replace function public.open_announcement(p_id bigint)
returns jsonb language plpgsql security definer set search_path = '' as $$
declare
  v_emp bigint := public.app_employee_id();
  v_r public.announcement_recipients;
begin
  if v_emp is null then
    raise exception 'Akun Anda belum terhubung dengan data karyawan. Hubungi Administrator.';
  end if;
  if not public.is_my_announcement(p_id) then
    raise exception 'Pengumuman tidak ditemukan.';
  end if;
  update public.announcement_recipients
     set opened_at = coalesce(opened_at, now())
   where announcement_id = p_id and employee_id = v_emp
  returning * into v_r;
  return jsonb_build_object('opened_at', v_r.opened_at, 'confirmed_at', v_r.confirmed_at, 'wrong_attempts', v_r.wrong_attempts);
end $$;
revoke all on function public.open_announcement(bigint) from public, anon;
grant execute on function public.open_announcement(bigint) to authenticated;

-- Konfirmasi: frasa diperiksa di server (huruf besar/kecil dan spasi berlebih diabaikan)
create or replace function public.confirm_announcement(p_id bigint, p_phrase text)
returns jsonb language plpgsql security definer set search_path = '' as $$
declare
  v_emp bigint := public.app_employee_id();
  v_a public.announcements;
  v_r public.announcement_recipients;
  v_expected text;
  norm text;
begin
  if v_emp is null then
    raise exception 'Akun Anda belum terhubung dengan data karyawan. Hubungi Administrator.';
  end if;
  select * into v_a from public.announcements where id = p_id;
  select * into v_r from public.announcement_recipients where announcement_id = p_id and employee_id = v_emp for update;
  if v_a.id is null or v_r.announcement_id is null or v_a.status not in ('published','archived') then
    raise exception 'Pengumuman tidak ditemukan.';
  end if;
  if v_r.confirmed_at is not null then
    return jsonb_build_object('ok', true, 'already', true, 'confirmed_at', v_r.confirmed_at);
  end if;
  if v_a.status = 'archived' then
    raise exception 'Pengumuman ini sudah ditarik oleh HSE dan tidak perlu dikonfirmasi lagi.';
  end if;
  if v_a.expires_at is not null and v_a.expires_at <= now() then
    raise exception 'Masa berlaku pengumuman sudah habis. Konfirmasi tidak bisa dilakukan lagi.';
  end if;

  if v_a.confirm_type = 'phrase' then
    select phrase into v_expected from public.announcement_secrets where announcement_id = p_id;
    norm := lower(regexp_replace(trim(coalesce(p_phrase, '')), '\s+', ' ', 'g'));
    if v_expected is null or norm <> lower(regexp_replace(trim(v_expected), '\s+', ' ', 'g')) then
      update public.announcement_recipients
         set wrong_attempts = wrong_attempts + 1, opened_at = coalesce(opened_at, now())
       where announcement_id = p_id and employee_id = v_emp
      returning * into v_r;
      return jsonb_build_object('ok', false, 'wrong_attempts', v_r.wrong_attempts);
    end if;
  end if;

  update public.announcement_recipients
     set confirmed_at = now(), opened_at = coalesce(opened_at, now())
   where announcement_id = p_id and employee_id = v_emp
  returning * into v_r;
  return jsonb_build_object('ok', true, 'confirmed_at', v_r.confirmed_at);
end $$;
revoke all on function public.confirm_announcement(bigint, text) from public, anon;
grant execute on function public.confirm_announcement(bigint, text) to authenticated;
