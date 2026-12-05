-- =========================================
-- TAHAP 3: PENGUMUMAN
-- =========================================

create table public.categories (
  id bigint generated always as identity primary key,
  name text not null unique,
  description text,
  is_active boolean not null default true,
  created_at timestamptz not null default now()
);

insert into public.categories (name, description) values
  ('Pengumuman Umum', 'Informasi umum perusahaan terkait K3'),
  ('Safety Alert', 'Peringatan bahaya dan kondisi darurat'),
  ('Prosedur K3', 'SOP, JSA, dan instruksi kerja aman'),
  ('Pelatihan K3', 'Jadwal dan informasi pelatihan'),
  ('Kegiatan K3', 'Kampanye, inspeksi, dan kegiatan HSE'),
  ('Pengingat K3', 'Pengingat kewajiban dan tindak lanjut');

create table public.announcements (
  id bigint generated always as identity primary key,
  title text not null check (char_length(title) between 3 and 200),
  body text not null default '',
  category_id bigint references public.categories(id) on delete set null,
  priority text not null default 'MEDIUM' check (priority in ('HIGH','MEDIUM','LOW')),
  confirm_type text not null default 'phrase' check (confirm_type in ('phrase','open')),
  status text not null default 'draft' check (status in ('draft','published','archived')),
  target_all boolean not null default false,
  expires_at timestamptz,
  version int not null default 1,
  created_by uuid default auth.uid() references auth.users(id) on delete set null,
  published_by uuid references auth.users(id) on delete set null,
  published_at timestamptz,
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now()
);
create index on public.announcements (status, published_at desc);
create trigger announcements_touch before update on public.announcements
  for each row execute function public.touch_updated_at();

-- Frasa konfirmasi: tabel terpisah, tidak bisa dibaca pekerja
create table public.announcement_secrets (
  announcement_id bigint primary key references public.announcements(id) on delete cascade,
  phrase text not null check (char_length(trim(phrase)) between 2 and 100)
);

-- Aturan penerima. Dalam satu jenis = ATAU; antar jenis = DAN; individu selalu ditambahkan.
create table public.announcement_targets (
  id bigint generated always as identity primary key,
  announcement_id bigint not null references public.announcements(id) on delete cascade,
  target_type text not null check (target_type in ('department','area','shift','employee')),
  target_id bigint not null,
  unique (announcement_id, target_type, target_id)
);
create index on public.announcement_targets (announcement_id);

-- Penerima dibekukan saat terbit; status dibuka dan konfirmasi dicatat terpisah
create table public.announcement_recipients (
  announcement_id bigint not null references public.announcements(id) on delete cascade,
  employee_id bigint not null references public.employees(id) on delete cascade,
  version int not null default 1,
  delivered_at timestamptz not null default now(),
  opened_at timestamptz,
  confirmed_at timestamptz,
  wrong_attempts int not null default 0,
  primary key (announcement_id, employee_id)
);
create index on public.announcement_recipients (employee_id);

create table public.announcement_attachments (
  id bigint generated always as identity primary key,
  announcement_id bigint not null references public.announcements(id) on delete cascade,
  file_name text not null,
  path text not null unique,
  size_bytes bigint,
  mime_type text,
  created_at timestamptz not null default now()
);
create index on public.announcement_attachments (announcement_id);

-- ---------- Fungsi bantu ----------
-- Apakah pekerja yang login menerima pengumuman ini (dan sudah terbit)?
create or replace function public.is_my_announcement(p_id bigint)
returns boolean language sql stable security definer set search_path = '' as $$
  select exists (
    select 1 from public.announcement_recipients r
    join public.announcements a on a.id = r.announcement_id
    where r.announcement_id = p_id
      and r.employee_id = public.app_employee_id()
      and a.status in ('published','archived')
  )
$$;
revoke all on function public.is_my_announcement(bigint) from public, anon;
grant execute on function public.is_my_announcement(bigint) to authenticated;

-- Hitung penerima dari aturan target (dipakai saat terbit)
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
  where e.status = 'Aktif' and (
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

create or replace function public.log_event(p_action text, p_entity text, p_entity_id text, p_detail jsonb)
returns void language sql security definer set search_path = '' as $$
  insert into public.audit_logs (actor_id, actor_nik, action, entity, entity_id, detail)
  values (auth.uid(), (select nik from public.profiles where id = auth.uid()), p_action, p_entity, p_entity_id, coalesce(p_detail, '{}'::jsonb));
$$;
revoke all on function public.log_event(text, text, text, jsonb) from public, anon, authenticated;

-- ---------- Terbitkan ----------
create or replace function public.publish_announcement(p_id bigint)
returns int language plpgsql security definer set search_path = '' as $$
declare
  v_a public.announcements;
  v_count int;
begin
  if public.app_role() is distinct from 'hse' then
    raise exception 'Hanya tim HSE yang boleh menerbitkan pengumuman.';
  end if;
  select * into v_a from public.announcements where id = p_id for update;
  if not found then raise exception 'Pengumuman tidak ditemukan.'; end if;
  if v_a.status <> 'draft' then raise exception 'Pengumuman ini sudah pernah diterbitkan.'; end if;
  if char_length(trim(v_a.body)) < 10 then raise exception 'Isi pengumuman terlalu pendek.'; end if;
  if v_a.expires_at is not null and v_a.expires_at <= now() then
    raise exception 'Masa berlaku sudah lewat. Ubah tanggal masa berlaku.';
  end if;
  if v_a.confirm_type = 'phrase' and not exists (select 1 from public.announcement_secrets where announcement_id = p_id) then
    raise exception 'Frasa konfirmasi belum diisi.';
  end if;

  insert into public.announcement_recipients (announcement_id, employee_id, version)
  select p_id, r.employee_id, v_a.version from public.resolve_recipients(p_id) r;
  get diagnostics v_count = row_count;

  if v_count = 0 then
    raise exception 'Tidak ada karyawan aktif yang cocok dengan target penerima.';
  end if;

  update public.announcements
     set status = 'published', published_at = now(), published_by = auth.uid()
   where id = p_id;

  perform public.log_event('terbitkan_pengumuman', 'pengumuman', p_id::text,
    jsonb_build_object('judul', v_a.title, 'penerima', v_count, 'prioritas', v_a.priority));
  return v_count;
end $$;
revoke all on function public.publish_announcement(bigint) from public, anon;
grant execute on function public.publish_announcement(bigint) to authenticated;

-- ---------- Terbitkan ulang: semua penerima wajib baca & konfirmasi lagi ----------
create or replace function public.republish_announcement(p_id bigint)
returns int language plpgsql security definer set search_path = '' as $$
declare
  v_a public.announcements;
  v_added int;
  v_total int;
begin
  if public.app_role() is distinct from 'hse' then
    raise exception 'Hanya tim HSE yang boleh menerbitkan ulang pengumuman.';
  end if;
  select * into v_a from public.announcements where id = p_id for update;
  if not found then raise exception 'Pengumuman tidak ditemukan.'; end if;
  if v_a.status <> 'published' then raise exception 'Hanya pengumuman yang sedang terbit yang bisa diterbitkan ulang.'; end if;
  if v_a.confirm_type = 'phrase' and not exists (select 1 from public.announcement_secrets where announcement_id = p_id) then
    raise exception 'Frasa konfirmasi belum diisi.';
  end if;

  update public.announcements set version = version + 1, published_at = now(), published_by = auth.uid()
   where id = p_id returning * into v_a;

  update public.announcement_recipients
     set version = v_a.version, delivered_at = now(), opened_at = null, confirmed_at = null, wrong_attempts = 0
   where announcement_id = p_id;

  -- Karyawan aktif baru yang cocok dengan target ikut menerima
  insert into public.announcement_recipients (announcement_id, employee_id, version)
  select p_id, r.employee_id, v_a.version from public.resolve_recipients(p_id) r
  on conflict (announcement_id, employee_id) do nothing;
  get diagnostics v_added = row_count;

  select count(*) into v_total from public.announcement_recipients where announcement_id = p_id;

  perform public.log_event('terbitkan_ulang_pengumuman', 'pengumuman', p_id::text,
    jsonb_build_object('judul', v_a.title, 'versi', v_a.version, 'penerima', v_total, 'penerima_baru', v_added));
  return v_total;
end $$;
revoke all on function public.republish_announcement(bigint) from public, anon;
grant execute on function public.republish_announcement(bigint) to authenticated;

-- ---------- Arsipkan / tampilkan lagi ----------
create or replace function public.set_announcement_archived(p_id bigint, p_archived boolean)
returns void language plpgsql security definer set search_path = '' as $$
declare v_a public.announcements;
begin
  if public.app_role() is distinct from 'hse' then
    raise exception 'Hanya tim HSE yang boleh mengarsipkan pengumuman.';
  end if;
  select * into v_a from public.announcements where id = p_id for update;
  if not found then raise exception 'Pengumuman tidak ditemukan.'; end if;
  if p_archived and v_a.status <> 'published' then raise exception 'Hanya pengumuman terbit yang bisa diarsipkan.'; end if;
  if not p_archived and v_a.status <> 'archived' then raise exception 'Pengumuman ini tidak sedang diarsipkan.'; end if;
  update public.announcements set status = case when p_archived then 'archived' else 'published' end where id = p_id;
  perform public.log_event(case when p_archived then 'arsipkan_pengumuman' else 'buka_arsip_pengumuman' end,
    'pengumuman', p_id::text, jsonb_build_object('judul', v_a.title));
end $$;
revoke all on function public.set_announcement_archived(bigint, boolean) from public, anon;
grant execute on function public.set_announcement_archived(bigint, boolean) to authenticated;

-- ---------- Audit: draft dibuat, isi diubah, draft dihapus ----------
create or replace function public.audit_announcements()
returns trigger language plpgsql security definer set search_path = '' as $$
begin
  if tg_op = 'INSERT' then
    perform public.log_event('buat_pengumuman', 'pengumuman', new.id::text, jsonb_build_object('judul', new.title));
  elsif tg_op = 'UPDATE' then
    if (new.title, new.body, new.category_id, new.priority, new.confirm_type, new.expires_at, new.target_all)
       is distinct from (old.title, old.body, old.category_id, old.priority, old.confirm_type, old.expires_at, old.target_all) then
      perform public.log_event('ubah_pengumuman', 'pengumuman', new.id::text,
        jsonb_build_object('judul', new.title, 'status', new.status));
    end if;
  elsif tg_op = 'DELETE' then
    perform public.log_event('hapus_draft_pengumuman', 'pengumuman', old.id::text, jsonb_build_object('judul', old.title));
  end if;
  return null;
end $$;
revoke all on function public.audit_announcements() from public, anon, authenticated;
create trigger announcements_audit after insert or update or delete on public.announcements
  for each row execute function public.audit_announcements();

-- Pengumuman yang sudah terbit tidak boleh diubah target/jenis konfirmasinya
create or replace function public.guard_published_announcement()
returns trigger language plpgsql set search_path = '' as $$
begin
  if old.status <> 'draft' and (new.confirm_type is distinct from old.confirm_type or new.target_all is distinct from old.target_all) then
    raise exception 'Jenis konfirmasi dan target tidak bisa diubah setelah pengumuman terbit.';
  end if;
  if new.status is distinct from old.status and current_user = 'authenticated' then
    raise exception 'Status pengumuman hanya bisa diubah lewat tombol Terbitkan atau Arsipkan.';
  end if;
  return new;
end $$;
create trigger announcements_guard before update on public.announcements
  for each row execute function public.guard_published_announcement();

create or replace function public.guard_targets()
returns trigger language plpgsql security definer set search_path = '' as $$
declare v_status text;
begin
  select status into v_status from public.announcements where id = coalesce(new.announcement_id, old.announcement_id);
  -- v_status NULL = pengumuman induk sedang dihapus (draft), boleh
  if v_status is not null and v_status <> 'draft' then
    raise exception 'Target penerima tidak bisa diubah setelah pengumuman terbit.';
  end if;
  return coalesce(new, old);
end $$;
create trigger announcement_targets_guard before insert or update or delete on public.announcement_targets
  for each row execute function public.guard_targets();

-- ---------- Aturan akses (RLS) ----------
alter table public.categories enable row level security;
alter table public.announcements enable row level security;
alter table public.announcement_secrets enable row level security;
alter table public.announcement_targets enable row level security;
alter table public.announcement_recipients enable row level security;
alter table public.announcement_attachments enable row level security;

create policy "kategori dibaca akun aktif" on public.categories for select to authenticated using (public.app_role() is not null);
create policy "kategori diubah hse" on public.categories for all to authenticated using (public.app_role() = 'hse') with check (public.app_role() = 'hse');

create policy "pengumuman dibaca" on public.announcements for select to authenticated
  using (public.app_role() in ('hse','admin') or public.is_my_announcement(id));
create policy "pengumuman dibuat hse" on public.announcements for insert to authenticated
  with check (public.app_role() = 'hse' and status = 'draft');
create policy "pengumuman diubah hse" on public.announcements for update to authenticated
  using (public.app_role() = 'hse') with check (public.app_role() = 'hse');
create policy "draft dihapus hse" on public.announcements for delete to authenticated
  using (public.app_role() = 'hse' and status = 'draft');

create policy "frasa dibaca hse admin" on public.announcement_secrets for select to authenticated using (public.app_role() in ('hse','admin'));
create policy "frasa diatur hse" on public.announcement_secrets for all to authenticated using (public.app_role() = 'hse') with check (public.app_role() = 'hse');

create policy "target dibaca hse admin" on public.announcement_targets for select to authenticated using (public.app_role() in ('hse','admin'));
create policy "target diatur hse" on public.announcement_targets for all to authenticated using (public.app_role() = 'hse') with check (public.app_role() = 'hse');

-- Penerima: HSE & Admin baca semua; pekerja hanya barisnya sendiri. Perubahan hanya lewat fungsi.
create policy "penerima dibaca" on public.announcement_recipients for select to authenticated
  using (public.app_role() in ('hse','admin') or (employee_id = public.app_employee_id() and public.is_my_announcement(announcement_id)));

create policy "lampiran dibaca" on public.announcement_attachments for select to authenticated
  using (public.app_role() in ('hse','admin') or public.is_my_announcement(announcement_id));
create policy "lampiran diatur hse" on public.announcement_attachments for all to authenticated
  using (public.app_role() = 'hse') with check (public.app_role() = 'hse');

-- ---------- Penyimpanan lampiran (privat). Lokasi: <announcement_id>/<nama-file> ----------
insert into storage.buckets (id, name, public, file_size_limit, allowed_mime_types)
values ('announcement-files', 'announcement-files', false, 10485760,
        array['application/pdf','image/jpeg','image/png','image/webp'])
on conflict (id) do nothing;

create policy "lampiran pengumuman dibaca" on storage.objects for select to authenticated
  using (bucket_id = 'announcement-files'
         and (public.app_role() in ('hse','admin')
              or public.is_my_announcement(nullif(regexp_replace((storage.foldername(name))[1], '\D', '', 'g'), '')::bigint)));
create policy "lampiran pengumuman diunggah hse" on storage.objects for insert to authenticated
  with check (bucket_id = 'announcement-files' and public.app_role() = 'hse');
create policy "lampiran pengumuman dihapus hse" on storage.objects for delete to authenticated
  using (bucket_id = 'announcement-files' and public.app_role() = 'hse');

-- Fungsi trigger tidak boleh dipanggil langsung lewat API
revoke all on function public.guard_targets() from public, anon, authenticated;
revoke all on function public.guard_published_announcement() from public, anon, authenticated;
