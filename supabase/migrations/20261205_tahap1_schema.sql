-- =========================================
-- TAHAP 1: MASTER, KARYAWAN, PROFIL AKUN, AUDIT LOG
-- Sudah diterapkan ke project Supabase pada 5 Des 2026.
-- File ini catatan; jangan dijalankan ulang di database yang sama.
-- =========================================

create table public.departments (
  id bigint generated always as identity primary key,
  name text not null unique,
  description text,
  is_active boolean not null default true,
  created_at timestamptz not null default now()
);

create table public.areas (
  id bigint generated always as identity primary key,
  name text not null unique,
  description text,
  is_active boolean not null default true,
  created_at timestamptz not null default now()
);

create table public.shifts (
  id bigint generated always as identity primary key,
  name text not null unique,
  start_time time,
  end_time time,
  description text,
  is_active boolean not null default true,
  created_at timestamptz not null default now()
);

create table public.employees (
  id bigint generated always as identity primary key,
  nik text not null unique,
  full_name text not null,
  email text,
  phone text,
  position text,
  department_id bigint references public.departments(id) on delete set null,
  area_id bigint references public.areas(id) on delete set null,
  shift_id bigint references public.shifts(id) on delete set null,
  join_date date,
  status text not null default 'Aktif' check (status in ('Aktif','Nonaktif')),
  certificate text,
  notes text,
  photo_path text,
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now()
);
create index on public.employees (department_id);
create index on public.employees (area_id);
create index on public.employees (shift_id);

create table public.profiles (
  id uuid primary key references auth.users(id) on delete cascade,
  nik text not null unique,
  full_name text not null,
  role text not null check (role in ('admin','hse','employee')),
  employee_id bigint unique references public.employees(id) on delete set null,
  is_active boolean not null default true,
  must_change_password boolean not null default true,
  last_login_at timestamptz,
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now(),
  constraint employee_role_needs_employee check (role <> 'employee' or employee_id is not null)
);

create table public.audit_logs (
  id bigint generated always as identity primary key,
  actor_id uuid references auth.users(id) on delete set null,
  actor_nik text,
  action text not null,
  entity text,
  entity_id text,
  detail jsonb not null default '{}'::jsonb,
  created_at timestamptz not null default now()
);
create index on public.audit_logs (created_at desc);
create index on public.audit_logs (actor_id);

create or replace function public.touch_updated_at()
returns trigger language plpgsql set search_path = '' as $$
begin
  new.updated_at := now();
  return new;
end $$;

create trigger employees_touch before update on public.employees
  for each row execute function public.touch_updated_at();
create trigger profiles_touch before update on public.profiles
  for each row execute function public.touch_updated_at();

-- Peran pengguna yang sedang login; NULL bila akun nonaktif / tanpa profil
create or replace function public.app_role()
returns text language sql stable security definer set search_path = '' as $$
  select p.role from public.profiles p
  where p.id = auth.uid() and p.is_active
$$;

create or replace function public.app_employee_id()
returns bigint language sql stable security definer set search_path = '' as $$
  select p.employee_id from public.profiles p
  where p.id = auth.uid() and p.is_active
$$;

revoke all on function public.app_role() from public, anon;
revoke all on function public.app_employee_id() from public, anon;
grant execute on function public.app_role() to authenticated;
grant execute on function public.app_employee_id() to authenticated;

alter table public.departments enable row level security;
alter table public.areas enable row level security;
alter table public.shifts enable row level security;
alter table public.employees enable row level security;
alter table public.profiles enable row level security;
alter table public.audit_logs enable row level security;

create policy "master dibaca akun aktif" on public.departments for select to authenticated using (public.app_role() is not null);
create policy "master diubah hse" on public.departments for all to authenticated using (public.app_role() = 'hse') with check (public.app_role() = 'hse');
create policy "master dibaca akun aktif" on public.areas for select to authenticated using (public.app_role() is not null);
create policy "master diubah hse" on public.areas for all to authenticated using (public.app_role() = 'hse') with check (public.app_role() = 'hse');
create policy "master dibaca akun aktif" on public.shifts for select to authenticated using (public.app_role() is not null);
create policy "master diubah hse" on public.shifts for all to authenticated using (public.app_role() = 'hse') with check (public.app_role() = 'hse');

create policy "karyawan dibaca hse admin" on public.employees for select to authenticated
  using (public.app_role() in ('hse','admin') or id = public.app_employee_id());
create policy "karyawan ditambah hse" on public.employees for insert to authenticated with check (public.app_role() = 'hse');
create policy "karyawan diubah hse" on public.employees for update to authenticated using (public.app_role() = 'hse') with check (public.app_role() = 'hse');
create policy "karyawan dihapus hse" on public.employees for delete to authenticated using (public.app_role() = 'hse');

-- Perubahan akun hanya lewat Edge Function admin-users
create policy "profil dibaca" on public.profiles for select to authenticated
  using (id = auth.uid() or public.app_role() in ('admin','hse'));

create policy "audit dibaca admin" on public.audit_logs for select to authenticated using (public.app_role() = 'admin');

create or replace function public.record_login()
returns void language plpgsql security definer set search_path = '' as $$
declare v_nik text;
begin
  update public.profiles set last_login_at = now()
   where id = auth.uid() and is_active
   returning nik into v_nik;
  if v_nik is not null then
    insert into public.audit_logs (actor_id, actor_nik, action, entity, entity_id)
    values (auth.uid(), v_nik, 'login', 'akun', auth.uid()::text);
  end if;
end $$;
revoke all on function public.record_login() from public, anon;
grant execute on function public.record_login() to authenticated;

-- Password diganti pengguna -> tidak wajib ganti lagi
create or replace function public.on_password_changed()
returns trigger language plpgsql security definer set search_path = '' as $$
begin
  if new.encrypted_password is distinct from old.encrypted_password then
    update public.profiles set must_change_password = false where id = new.id;
    insert into public.audit_logs (actor_id, actor_nik, action, entity, entity_id)
    select new.id, p.nik, 'ganti_password', 'akun', new.id::text from public.profiles p where p.id = new.id;
  end if;
  return new;
end $$;
create trigger on_auth_password_changed after update of encrypted_password on auth.users
  for each row execute function public.on_password_changed();
revoke all on function public.on_password_changed() from public, anon, authenticated;
