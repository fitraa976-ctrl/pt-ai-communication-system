-- Impor karyawan dari Excel: kolom Perusahaan (kontraktor) ikut tersimpan.
-- Sama dengan versi sebelumnya, ditambah contractor_id.
create or replace function public.import_employees(p_rows jsonb)
returns setof public.employees
language plpgsql security definer set search_path to '' as $$
declare
  v_actor_nik text;
begin
  if public.app_role() is distinct from 'hse' then
    raise exception 'Hanya tim HSE yang boleh mengimpor data karyawan.';
  end if;
  if jsonb_typeof(p_rows) <> 'array' or jsonb_array_length(p_rows) = 0 then
    raise exception 'Tidak ada data untuk diimpor.';
  end if;
  if jsonb_array_length(p_rows) > 2000 then
    raise exception 'Maksimal 2000 baris sekali impor.';
  end if;

  perform set_config('app.bulk', 'on', true);

  return query
  with ins as (
  insert into public.employees
    (nik, full_name, position, department_id, area_id, shift_id, contractor_id, join_date, phone, email, certificate, notes, status)
  select trim(r.nik), trim(r.full_name), nullif(trim(r.position), ''), r.department_id, r.area_id, r.shift_id,
         (select c.id from public.contractors c where c.id = r.contractor_id),
         r.join_date, nullif(trim(r.phone), ''), nullif(trim(r.email), ''), nullif(trim(r.certificate), ''),
         nullif(trim(r.notes), ''), 'Aktif'
  from jsonb_to_recordset(p_rows) as r(
    nik text, full_name text, position text, department_id bigint, area_id bigint, shift_id bigint, contractor_id bigint,
    join_date date, phone text, email text, certificate text, notes text)
  returning *)
  select * from ins;

  perform set_config('app.bulk', 'off', true);

  select nik into v_actor_nik from public.profiles where id = auth.uid();
  insert into public.audit_logs (actor_id, actor_nik, action, entity, detail)
  values (auth.uid(), v_actor_nik, 'import_karyawan', 'karyawan',
          jsonb_build_object('jumlah', jsonb_array_length(p_rows)));
end $$;
