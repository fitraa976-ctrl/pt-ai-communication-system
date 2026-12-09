-- Inspeksi peralatan keselamatan lewat QR (APAR, safety shower, eyewash, detektor gas, SCBA, hydrant).
create table if not exists public.equipment (
  id bigint generated always as identity primary key,
  code text not null unique check (code ~ '^[A-Z0-9][A-Z0-9-]{1,29}$'),
  name text not null check (char_length(name) between 3 and 120),
  kind text not null check (kind in ('apar', 'shower', 'eyewash', 'gas', 'scba', 'hydrant', 'lainnya')),
  area_id bigint references public.areas(id),
  location text check (char_length(location) <= 150),
  interval_days int not null default 30 check (interval_days between 1 and 366),
  is_active boolean not null default true,
  last_inspected_at timestamptz,
  last_result text check (last_result in ('baik', 'temuan')),
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now()
);
create table if not exists public.equipment_inspections (
  id bigint generated always as identity primary key,
  equipment_id bigint not null references public.equipment(id) on delete cascade,
  inspected_at timestamptz not null default now(),
  created_at timestamptz not null default now(),
  inspector_id uuid references public.profiles(id) on delete set null,
  inspector_name text,
  result text not null check (result in ('baik', 'temuan')),
  items jsonb not null default '[]'::jsonb,
  notes text check (char_length(notes) <= 500),
  hazard_report_id bigint references public.hazard_reports(id) on delete set null
);
create index if not exists equipment_inspections_eq_idx on public.equipment_inspections (equipment_id, inspected_at desc);

alter table public.equipment enable row level security;
alter table public.equipment_inspections enable row level security;
drop policy if exists equipment_read on public.equipment;
create policy equipment_read on public.equipment for select to authenticated using (public.app_role() is not null);
drop policy if exists equipment_write on public.equipment;
create policy equipment_write on public.equipment for insert to authenticated with check (public.app_role() = 'hse');
drop policy if exists equipment_update on public.equipment;
create policy equipment_update on public.equipment for update to authenticated using (public.app_role() = 'hse') with check (public.app_role() = 'hse');
drop policy if exists inspections_read on public.equipment_inspections;
create policy inspections_read on public.equipment_inspections for select to authenticated using (public.app_role() in ('hse', 'admin'));

drop trigger if exists equipment_touch on public.equipment;
create trigger equipment_touch before update on public.equipment for each row execute function public.touch_updated_at();

-- Audit: peralatan ikut tercatat seperti data master lain
create or replace function public.audit_master()
returns trigger language plpgsql security definer set search_path to '' as $$
declare v_actor_nik text; v_label text;
begin
  if tg_table_name = 'equipment' and tg_op = 'UPDATE' and auth.uid() is null then return null; end if; -- pembaruan dari inspeksi
  select nik into v_actor_nik from public.profiles where id = auth.uid();
  v_label := case tg_table_name when 'departments' then 'department' when 'areas' then 'area'
                                when 'contractors' then 'kontraktor' when 'equipment' then 'peralatan' else 'shift' end;
  insert into public.audit_logs (actor_id, actor_nik, action, entity, entity_id, detail)
  values (auth.uid(), v_actor_nik,
          case tg_op when 'INSERT' then 'tambah_master' else 'ubah_master' end,
          v_label, new.id::text,
          jsonb_build_object('jenis', v_label, 'nama', new.name, 'aktif', new.is_active));
  return null;
end $$;
drop trigger if exists equipment_audit on public.equipment;
create trigger equipment_audit after insert or update of name, kind, area_id, location, interval_days, is_active on public.equipment
  for each row execute function public.audit_master();

-- Catat inspeksi. Temuan otomatis menjadi laporan bahaya untuk ditindaklanjuti HSE.
create or replace function public.submit_inspection(p_code text, p_items jsonb, p_notes text default null, p_at timestamptz default null)
returns jsonb language plpgsql security definer set search_path to '' as $$
declare
  v_prof public.profiles;
  e public.equipment;
  v_at timestamptz := now();
  v_bad text;
  v_result text;
  v_id bigint;
  v_hz bigint; v_hz_code text;
  v_dup public.equipment_inspections;
begin
  select * into v_prof from public.profiles where id = auth.uid() and is_active;
  if v_prof.id is null then raise exception 'Sesi tidak valid. Silakan login ulang.'; end if;
  if v_prof.role not in ('employee', 'hse') then raise exception 'Inspeksi dicatat dari akun pekerja atau HSE.'; end if;
  select * into e from public.equipment where code = upper(trim(p_code)) and is_active;
  if e.id is null then raise exception 'Kode peralatan tidak dikenal atau sudah nonaktif.'; end if;
  if jsonb_typeof(p_items) <> 'array' or jsonb_array_length(p_items) = 0 or jsonb_array_length(p_items) > 20 then
    raise exception 'Daftar periksa tidak valid.';
  end if;
  if p_at is not null then v_at := least(now(), greatest(p_at, now() - interval '72 hours')); end if;

  -- Kiriman ulang dari HP (sinyal putus-sambung): jangan dicatat dua kali
  select * into v_dup from public.equipment_inspections
   where equipment_id = e.id and inspector_id = auth.uid() and abs(extract(epoch from inspected_at - v_at)) < 600
   order by id desc limit 1;
  if v_dup.id is not null then
    return jsonb_build_object('id', v_dup.id, 'result', v_dup.result,
      'hazard_code', (select code from public.hazard_reports where id = v_dup.hazard_report_id), 'duplicate', true);
  end if;

  select string_agg('- ' || left(x->>'label', 120), E'\n') into v_bad
    from jsonb_array_elements(p_items) x where coalesce((x->>'ok')::boolean, true) = false;
  v_result := case when v_bad is null then 'baik' else 'temuan' end;
  if v_result = 'temuan' and char_length(trim(coalesce(p_notes, ''))) < 3 then
    raise exception 'Tulis catatan singkat untuk temuan, misalnya kondisi yang terlihat.';
  end if;

  if v_result = 'temuan' then
    insert into public.hazard_reports (category, severity, area_id, location_detail, title, description,
                                       is_anonymous, reporter_name, reporter_nik, created_at, updated_at)
    values ('kondisi', case when e.kind in ('scba', 'gas', 'shower', 'eyewash') then 'HIGH' else 'MEDIUM' end,
            e.area_id, left(concat_ws(', ', e.location, e.code), 150),
            left('Temuan inspeksi ' || e.code || ': ' || e.name, 150),
            'Temuan dari inspeksi peralatan:' || E'\n' || v_bad || E'\n\nCatatan petugas: ' || trim(p_notes),
            false, v_prof.full_name, v_prof.nik, v_at, now())
    returning id, code into v_hz, v_hz_code;
    if v_prof.role = 'employee' then
      insert into public.hazard_report_owners (report_id, profile_id) values (v_hz, auth.uid());
    end if;
    insert into public.hazard_report_updates (report_id, status, note, by_name, created_at)
    values (v_hz, 'baru', 'Dibuat otomatis dari inspeksi peralatan ' || e.code || '.', 'Sistem', now());
  end if;

  insert into public.equipment_inspections (equipment_id, inspected_at, inspector_id, inspector_name, result, items, notes, hazard_report_id)
  values (e.id, v_at, auth.uid(), v_prof.full_name, v_result, p_items, nullif(trim(p_notes), ''), v_hz)
  returning id into v_id;
  update public.equipment set last_inspected_at = greatest(coalesce(last_inspected_at, v_at), v_at), last_result = v_result
   where id = e.id and (last_inspected_at is null or last_inspected_at <= v_at);

  return jsonb_build_object('id', v_id, 'result', v_result, 'hazard_code', v_hz_code);
end $$;
revoke all on function public.submit_inspection(text, jsonb, text, timestamptz) from public, anon;
grant execute on function public.submit_inspection(text, jsonb, text, timestamptz) to authenticated;

-- Data contoh (fiktif)
insert into public.equipment (code, name, kind, area_id, location, interval_days) values
  ('APAR-BNS-01', 'APAR CO2 6 kg', 'apar', 1, 'Wellpad BNS-07, dekat panel kontrol', 30),
  ('APAR-BNS-02', 'APAR dry chemical 9 kg', 'apar', 1, 'Wellpad BNS-03, sisi manifold', 30),
  ('GAS-BNS-01', 'Detektor H2S tetap', 'gas', 1, 'Wellhead BNS-07', 30),
  ('SCBA-BNS-01', 'SCBA 30 menit', 'scba', 1, 'Kotak SCBA gerbang wellpad BNS', 30),
  ('APAR-SP2-01', 'APAR dry chemical 9 kg', 'apar', 2, 'Pompa transfer P-301', 30),
  ('SHOWER-SP2-01', 'Safety shower dan eyewash', 'shower', 2, 'Area injeksi bahan kimia', 7),
  ('HYD-SP2-01', 'Hydrant pillar', 'hydrant', 2, 'Sisi utara separator', 90),
  ('APAR-TK-01', 'APAR foam 9 liter', 'apar', 3, 'Tangga tangki T-101', 30),
  ('EYE-TK-01', 'Eyewash portabel', 'eyewash', 3, 'Dermaga muat, pos loading arm', 7),
  ('APAR-WS-01', 'APAR CO2 5 kg', 'apar', 4, 'Workshop las', 30)
on conflict (code) do nothing;

-- Riwayat contoh: sebagian baik, satu lewat jadwal, satu belum pernah diperiksa
insert into public.equipment_inspections (equipment_id, inspected_at, inspector_name, result, items)
select e.id, now() - (d || ' days')::interval, 'Agus Prasetyo', 'baik',
       '[{"label":"Kondisi fisik baik","ok":true}]'::jsonb
  from public.equipment e join (values ('APAR-BNS-01', 12), ('APAR-BNS-02', 41), ('GAS-BNS-01', 5), ('SCBA-BNS-01', 26),
                                       ('APAR-SP2-01', 8), ('SHOWER-SP2-01', 3), ('HYD-SP2-01', 30), ('APAR-TK-01', 15),
                                       ('EYE-TK-01', 9)) v(code, d) on v.code = e.code
 where not exists (select 1 from public.equipment_inspections i where i.equipment_id = e.id);
update public.equipment e set last_inspected_at = i.at, last_result = 'baik'
  from (select equipment_id, max(inspected_at) at from public.equipment_inspections group by equipment_id) i
 where i.equipment_id = e.id and e.last_inspected_at is null;
