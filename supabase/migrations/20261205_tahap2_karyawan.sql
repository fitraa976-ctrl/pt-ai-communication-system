-- =========================================
-- TAHAP 2: DATA KARYAWAN, FOTO, IMPORT MASSAL
-- =========================================

-- ---------- Audit otomatis perubahan karyawan ----------
-- Tidak mencatat perubahan yang hanya foto/updated_at,
-- dan dilewati saat import massal (dicatat sekali oleh fungsi import).
create or replace function public.audit_employees()
returns trigger language plpgsql security definer set search_path = '' as $$
declare
  v_actor_nik text;
  v_changes text[] := '{}';
  v_col text;
begin
  if coalesce(current_setting('app.bulk', true), '') = 'on' then
    return null;
  end if;

  select nik into v_actor_nik from public.profiles where id = auth.uid();

  if tg_op = 'INSERT' then
    insert into public.audit_logs (actor_id, actor_nik, action, entity, entity_id, detail)
    values (auth.uid(), v_actor_nik, 'tambah_karyawan', 'karyawan', new.id::text,
            jsonb_build_object('nik', new.nik, 'nama', new.full_name));
  elsif tg_op = 'UPDATE' then
    foreach v_col in array array['nik','full_name','email','phone','position','department_id','area_id','shift_id','join_date','status','certificate','notes'] loop
      if (to_jsonb(new) -> v_col) is distinct from (to_jsonb(old) -> v_col) then
        v_changes := v_changes || v_col;
      end if;
    end loop;
    if array_length(v_changes, 1) is null then
      return null;
    end if;
    insert into public.audit_logs (actor_id, actor_nik, action, entity, entity_id, detail)
    values (auth.uid(), v_actor_nik,
            case when 'status' = any(v_changes) and new.status = 'Nonaktif' then 'nonaktifkan_karyawan'
                 when 'status' = any(v_changes) and new.status = 'Aktif' then 'aktifkan_karyawan'
                 else 'ubah_karyawan' end,
            'karyawan', new.id::text,
            jsonb_build_object('nik', new.nik, 'nama', new.full_name, 'kolom', to_jsonb(v_changes)));
  end if;
  return null;
end $$;
revoke all on function public.audit_employees() from public, anon, authenticated;

create trigger employees_audit after insert or update on public.employees
  for each row execute function public.audit_employees();

-- Data karyawan tidak dihapus dari web (riwayat konfirmasi harus utuh).
-- Dijalankan pemilik proyek lewat SQL Editor pada 5 Des 2026:
drop policy if exists "karyawan dihapus hse" on public.employees;

-- ---------- Import massal (satu transaksi: semua masuk atau tidak sama sekali) ----------
create or replace function public.import_employees(p_rows jsonb)
returns setof public.employees
language plpgsql security definer set search_path = '' as $$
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
    (nik, full_name, position, department_id, area_id, shift_id, join_date, phone, email, certificate, notes, status)
  select trim(r.nik), trim(r.full_name), nullif(trim(r.position), ''), r.department_id, r.area_id, r.shift_id,
         r.join_date, nullif(trim(r.phone), ''), nullif(trim(r.email), ''), nullif(trim(r.certificate), ''),
         nullif(trim(r.notes), ''), 'Aktif'
  from jsonb_to_recordset(p_rows) as r(
    nik text, full_name text, position text, department_id bigint, area_id bigint, shift_id bigint,
    join_date date, phone text, email text, certificate text, notes text)
  returning *)
  select * from ins;

  perform set_config('app.bulk', 'off', true);

  select nik into v_actor_nik from public.profiles where id = auth.uid();
  insert into public.audit_logs (actor_id, actor_nik, action, entity, detail)
  values (auth.uid(), v_actor_nik, 'import_karyawan', 'karyawan',
          jsonb_build_object('jumlah', jsonb_array_length(p_rows)));
end $$;
revoke all on function public.import_employees(jsonb) from public, anon;
grant execute on function public.import_employees(jsonb) to authenticated;

-- ---------- Penyimpanan foto karyawan (privat) ----------
insert into storage.buckets (id, name, public, file_size_limit, allowed_mime_types)
values ('employee-photos', 'employee-photos', false, 2097152, array['image/jpeg','image/png','image/webp'])
on conflict (id) do nothing;

-- Lokasi file: <employee_id>/<nama-file>
create policy "foto karyawan dibaca" on storage.objects for select to authenticated
  using (bucket_id = 'employee-photos'
         and (public.app_role() in ('hse','admin')
              or (storage.foldername(name))[1] = public.app_employee_id()::text));
create policy "foto karyawan diunggah hse" on storage.objects for insert to authenticated
  with check (bucket_id = 'employee-photos' and public.app_role() = 'hse');
create policy "foto karyawan diubah hse" on storage.objects for update to authenticated
  using (bucket_id = 'employee-photos' and public.app_role() = 'hse')
  with check (bucket_id = 'employee-photos' and public.app_role() = 'hse');

-- ---------- Audit master data ----------
create or replace function public.audit_master()
returns trigger language plpgsql security definer set search_path = '' as $$
declare v_actor_nik text; v_label text;
begin
  select nik into v_actor_nik from public.profiles where id = auth.uid();
  v_label := case tg_table_name when 'departments' then 'department' when 'areas' then 'area' else 'shift' end;
  insert into public.audit_logs (actor_id, actor_nik, action, entity, entity_id, detail)
  values (auth.uid(), v_actor_nik,
          case tg_op when 'INSERT' then 'tambah_master' else 'ubah_master' end,
          v_label, new.id::text,
          jsonb_build_object('jenis', v_label, 'nama', new.name, 'aktif', new.is_active));
  return null;
end $$;
revoke all on function public.audit_master() from public, anon, authenticated;

create trigger departments_audit after insert or update on public.departments
  for each row execute function public.audit_master();
create trigger areas_audit after insert or update on public.areas
  for each row execute function public.audit_master();
create trigger shifts_audit after insert or update on public.shifts
  for each row execute function public.audit_master();
