-- =========================================
-- TAHAP 6: KONTEN K3 + LAPOR BAHAYA
-- =========================================

-- ---------- Pengaturan keselamatan (satu baris) ----------
create table public.safety_settings (
  id int primary key default 1 check (id = 1),
  last_incident_date date,            -- tanggal kecelakaan kerja hilang hari kerja (LTI) terakhir
  target_days int not null default 500 check (target_days > 0),
  note text,
  updated_at timestamptz not null default now(),
  updated_by uuid references auth.users(id) on delete set null
);
insert into public.safety_settings (id, last_incident_date, target_days, note)
values (1, date '2025-10-14', 500, 'Data contoh');

-- Titik kumpul per area
alter table public.areas add column if not exists assembly_point text;

-- ---------- Peringatan aktif (radar bahaya) ----------
create table public.safety_alerts (
  id bigint generated always as identity primary key,
  title text not null check (char_length(title) between 3 and 150),
  description text,
  level text not null default 'MEDIUM' check (level in ('HIGH','MEDIUM','LOW')),
  area_id bigint references public.areas(id) on delete set null,     -- null = semua area
  shift_id bigint references public.shifts(id) on delete set null,   -- null = semua shift
  starts_at timestamptz not null default now(),
  ends_at timestamptz not null,
  created_by uuid default auth.uid() references auth.users(id) on delete set null,
  created_at timestamptz not null default now(),
  check (ends_at > starts_at)
);
create index on public.safety_alerts (ends_at);

-- ---------- P5M / Toolbox Talk ----------
create table public.p5m_modules (
  id bigint generated always as identity primary key,
  title text not null check (char_length(title) between 3 and 150),
  tag text,
  duration_min int not null default 5 check (duration_min between 1 and 60),
  summary text not null,
  key_points jsonb not null default '[]'::jsonb,
  is_active boolean not null default true,
  created_by uuid default auth.uid() references auth.users(id) on delete set null,
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now()
);
create trigger p5m_touch before update on public.p5m_modules for each row execute function public.touch_updated_at();

create table public.p5m_attendance (
  module_id bigint not null references public.p5m_modules(id) on delete cascade,
  employee_id bigint not null references public.employees(id) on delete cascade,
  attended_at timestamptz not null default now(),
  method text not null default 'mandiri' check (method in ('mandiri','dicatat_hse')),
  recorded_by uuid default auth.uid() references auth.users(id) on delete set null,
  primary key (module_id, employee_id)
);
create index on public.p5m_attendance (employee_id);

-- ---------- Darurat ----------
create table public.emergency_contacts (
  id bigint generated always as identity primary key,
  name text not null,
  phone text not null,
  description text,
  sort int not null default 0,
  is_active boolean not null default true
);
create table public.emergency_procedures (
  id bigint generated always as identity primary key,
  title text not null,
  kind text not null default 'umum' check (kind in ('kebakaran','medis','b3','gempa','umum')),
  steps jsonb not null default '[]'::jsonb,
  sort int not null default 0,
  is_active boolean not null default true
);

-- ---------- Pustaka B3 ----------
create table public.hazmat (
  id bigint generated always as identity primary key,
  name text not null,
  hazard_class text not null,
  location text,
  ppe text,
  first_aid text,
  storage text,
  is_active boolean not null default true,
  updated_at timestamptz not null default now()
);
create trigger hazmat_touch before update on public.hazmat for each row execute function public.touch_updated_at();

-- ---------- Lapor bahaya ----------
create table public.hazard_reports (
  id bigint generated always as identity primary key,
  code text generated always as ('LB-' || lpad(id::text, 4, '0')) stored,
  category text not null check (category in ('kondisi','perilaku','nearmiss','kecelakaan')),
  severity text not null check (severity in ('HIGH','MEDIUM','LOW')),
  area_id bigint references public.areas(id) on delete set null,
  location_detail text,
  title text not null check (char_length(title) between 5 and 150),
  description text not null,
  immediate_action text,
  is_anonymous boolean not null default false,
  reporter_name text,     -- kosong bila anonim
  reporter_nik text,      -- kosong bila anonim
  status text not null default 'baru' check (status in ('baru','ditinjau','tindakan','selesai','ditolak')),
  pic text,               -- penanggung jawab perbaikan
  corrective_action text,
  due_date date,
  closed_at timestamptz,
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now()
);
create index on public.hazard_reports (status, created_at desc);
create trigger hazard_touch before update on public.hazard_reports for each row execute function public.touch_updated_at();

-- Pemilik laporan disimpan terpisah: hanya pelapor sendiri yang bisa membacanya (anonim tetap anonim bagi HSE)
create table public.hazard_report_owners (
  report_id bigint primary key references public.hazard_reports(id) on delete cascade,
  profile_id uuid not null references auth.users(id) on delete cascade
);
create index on public.hazard_report_owners (profile_id);

create table public.hazard_report_photos (
  id bigint generated always as identity primary key,
  report_id bigint not null references public.hazard_reports(id) on delete cascade,
  path text not null unique,
  created_at timestamptz not null default now()
);

create table public.hazard_report_updates (
  id bigint generated always as identity primary key,
  report_id bigint not null references public.hazard_reports(id) on delete cascade,
  status text not null,
  note text,
  by_name text,
  created_at timestamptz not null default now()
);
create index on public.hazard_report_updates (report_id);

create or replace function public.is_my_report(p_id bigint)
returns boolean language sql stable security definer set search_path = '' as $$
  select exists (select 1 from public.hazard_report_owners where report_id = p_id and profile_id = auth.uid())
$$;
revoke all on function public.is_my_report(bigint) from public, anon;
grant execute on function public.is_my_report(bigint) to authenticated;

-- Kirim laporan (pekerja). Mengembalikan id dan kode laporan.
create or replace function public.submit_hazard_report(p jsonb)
returns jsonb language plpgsql security definer set search_path = '' as $$
declare
  v_prof public.profiles;
  v_id bigint;
  v_code text;
  v_today int;
begin
  select * into v_prof from public.profiles where id = auth.uid() and is_active;
  if v_prof.id is null then raise exception 'Sesi tidak valid. Silakan login ulang.'; end if;
  if v_prof.role <> 'employee' then raise exception 'Laporan bahaya dikirim dari akun pekerja.'; end if;

  select count(*) into v_today from public.hazard_report_owners o
    join public.hazard_reports r on r.id = o.report_id
   where o.profile_id = auth.uid() and r.created_at > now() - interval '1 day';
  if v_today >= 10 then raise exception 'Batas 10 laporan per hari tercapai. Untuk keadaan darurat, gunakan nomor darurat.'; end if;

  if coalesce(p->>'category','') not in ('kondisi','perilaku','nearmiss','kecelakaan') then raise exception 'Pilih jenis laporan.'; end if;
  if coalesce(p->>'severity','') not in ('HIGH','MEDIUM','LOW') then raise exception 'Pilih tingkat risiko.'; end if;
  if char_length(trim(coalesce(p->>'title',''))) < 5 then raise exception 'Judul minimal 5 karakter.'; end if;
  if char_length(trim(coalesce(p->>'description',''))) < 10 then raise exception 'Ceritakan kejadiannya minimal 10 karakter.'; end if;

  insert into public.hazard_reports (category, severity, area_id, location_detail, title, description, immediate_action,
                                     is_anonymous, reporter_name, reporter_nik)
  values (p->>'category', p->>'severity', nullif(p->>'area_id','')::bigint, nullif(trim(p->>'location_detail'),''),
          trim(p->>'title'), trim(p->>'description'), nullif(trim(p->>'immediate_action'),''),
          coalesce((p->>'is_anonymous')::boolean, false),
          case when coalesce((p->>'is_anonymous')::boolean, false) then null else v_prof.full_name end,
          case when coalesce((p->>'is_anonymous')::boolean, false) then null else v_prof.nik end)
  returning id, code into v_id, v_code;

  insert into public.hazard_report_owners (report_id, profile_id) values (v_id, auth.uid());
  insert into public.hazard_report_updates (report_id, status, note, by_name)
  values (v_id, 'baru', 'Laporan diterima sistem.', 'Sistem');

  return jsonb_build_object('id', v_id, 'code', v_code);
end $$;
revoke all on function public.submit_hazard_report(jsonb) from public, anon;
grant execute on function public.submit_hazard_report(jsonb) to authenticated;

-- Tindak lanjut (HSE)
create or replace function public.update_hazard_report(p_id bigint, p_status text, p_note text, p_pic text, p_action text, p_due date)
returns void language plpgsql security definer set search_path = '' as $$
declare v_old public.hazard_reports; v_name text;
begin
  if public.app_role() is distinct from 'hse' then raise exception 'Hanya tim HSE yang boleh menindaklanjuti laporan.'; end if;
  select * into v_old from public.hazard_reports where id = p_id for update;
  if v_old.id is null then raise exception 'Laporan tidak ditemukan.'; end if;
  if p_status not in ('baru','ditinjau','tindakan','selesai','ditolak') then raise exception 'Status tidak dikenal.'; end if;
  if p_status in ('selesai','ditolak') and char_length(trim(coalesce(p_note,''))) < 5 then
    raise exception 'Tulis catatan penutupan (minimal 5 karakter) agar pelapor tahu hasilnya.';
  end if;
  select full_name into v_name from public.profiles where id = auth.uid();

  update public.hazard_reports set
    status = p_status,
    pic = nullif(trim(coalesce(p_pic,'')),''),
    corrective_action = nullif(trim(coalesce(p_action,'')),''),
    due_date = p_due,
    closed_at = case when p_status in ('selesai','ditolak') then coalesce(v_old.closed_at, now()) else null end
  where id = p_id;

  if p_status <> v_old.status or char_length(trim(coalesce(p_note,''))) > 0 then
    insert into public.hazard_report_updates (report_id, status, note, by_name)
    values (p_id, p_status, nullif(trim(coalesce(p_note,'')),''), coalesce(v_name, 'Tim HSE'));
  end if;
  perform public.log_event('tindak_lanjut_bahaya', 'laporan_bahaya', p_id::text,
    jsonb_build_object('kode', v_old.code, 'dari', v_old.status, 'ke', p_status));
end $$;
revoke all on function public.update_hazard_report(bigint, text, text, text, text, date) from public, anon;
grant execute on function public.update_hazard_report(bigint, text, text, text, text, date) to authenticated;

-- Absensi P5M mandiri (pekerja)
create or replace function public.attend_p5m(p_module bigint)
returns timestamptz language plpgsql security definer set search_path = '' as $$
declare v_emp bigint := public.app_employee_id(); v_at timestamptz;
begin
  if v_emp is null then raise exception 'Akun Anda belum terhubung dengan data karyawan.'; end if;
  if not exists (select 1 from public.p5m_modules where id = p_module and is_active) then raise exception 'Materi tidak ditemukan.'; end if;
  insert into public.p5m_attendance (module_id, employee_id, method, recorded_by)
  values (p_module, v_emp, 'mandiri', auth.uid())
  on conflict (module_id, employee_id) do nothing;
  select attended_at into v_at from public.p5m_attendance where module_id = p_module and employee_id = v_emp;
  return v_at;
end $$;
revoke all on function public.attend_p5m(bigint) from public, anon;
grant execute on function public.attend_p5m(bigint) to authenticated;

-- ---------- Aturan akses ----------
alter table public.safety_settings enable row level security;
alter table public.safety_alerts enable row level security;
alter table public.p5m_modules enable row level security;
alter table public.p5m_attendance enable row level security;
alter table public.emergency_contacts enable row level security;
alter table public.emergency_procedures enable row level security;
alter table public.hazmat enable row level security;
alter table public.hazard_reports enable row level security;
alter table public.hazard_report_owners enable row level security;
alter table public.hazard_report_photos enable row level security;
alter table public.hazard_report_updates enable row level security;

-- Konten K3: dibaca semua akun aktif, dikelola HSE
create policy "konten dibaca" on public.safety_settings for select to authenticated using (public.app_role() is not null);
create policy "konten diubah hse" on public.safety_settings for update to authenticated using (public.app_role() = 'hse') with check (public.app_role() = 'hse');
create policy "konten dibaca" on public.safety_alerts for select to authenticated using (public.app_role() is not null);
create policy "konten dikelola hse" on public.safety_alerts for all to authenticated using (public.app_role() = 'hse') with check (public.app_role() = 'hse');
create policy "konten dibaca" on public.p5m_modules for select to authenticated using (public.app_role() is not null);
create policy "konten dikelola hse" on public.p5m_modules for all to authenticated using (public.app_role() = 'hse') with check (public.app_role() = 'hse');
create policy "konten dibaca" on public.emergency_contacts for select to authenticated using (public.app_role() is not null);
create policy "konten dikelola hse" on public.emergency_contacts for all to authenticated using (public.app_role() = 'hse') with check (public.app_role() = 'hse');
create policy "konten dibaca" on public.emergency_procedures for select to authenticated using (public.app_role() is not null);
create policy "konten dikelola hse" on public.emergency_procedures for all to authenticated using (public.app_role() = 'hse') with check (public.app_role() = 'hse');
create policy "konten dibaca" on public.hazmat for select to authenticated using (public.app_role() is not null);
create policy "konten dikelola hse" on public.hazmat for all to authenticated using (public.app_role() = 'hse') with check (public.app_role() = 'hse');

-- Absensi P5M: HSE & Admin baca semua, pekerja miliknya; HSE boleh mencatat untuk pekerja
create policy "absensi dibaca" on public.p5m_attendance for select to authenticated
  using (public.app_role() in ('hse','admin') or employee_id = public.app_employee_id());
create policy "absensi dicatat hse" on public.p5m_attendance for insert to authenticated
  with check (public.app_role() = 'hse' and method = 'dicatat_hse');

-- Laporan bahaya: HSE & Admin baca semua; pelapor baca miliknya. Perubahan lewat fungsi.
create policy "laporan dibaca" on public.hazard_reports for select to authenticated
  using (public.app_role() in ('hse','admin') or public.is_my_report(id));
create policy "pemilik dibaca sendiri" on public.hazard_report_owners for select to authenticated
  using (profile_id = auth.uid());
create policy "foto laporan dibaca" on public.hazard_report_photos for select to authenticated
  using (public.app_role() in ('hse','admin') or public.is_my_report(report_id));
create policy "foto laporan ditambah pelapor" on public.hazard_report_photos for insert to authenticated
  with check (public.is_my_report(report_id) and path like report_id::text || '/%');
create policy "riwayat laporan dibaca" on public.hazard_report_updates for select to authenticated
  using (public.app_role() in ('hse','admin') or public.is_my_report(report_id));

-- Foto laporan (privat). Lokasi: <report_id>/<nama-file>
insert into storage.buckets (id, name, public, file_size_limit, allowed_mime_types)
values ('hazard-photos', 'hazard-photos', false, 3145728, array['image/jpeg','image/png','image/webp'])
on conflict (id) do nothing;

create policy "foto bahaya dibaca" on storage.objects for select to authenticated
  using (bucket_id = 'hazard-photos'
         and (public.app_role() in ('hse','admin')
              or public.is_my_report(nullif(regexp_replace((storage.foldername(name))[1], '\D', '', 'g'), '')::bigint)));
create policy "foto bahaya diunggah pelapor" on storage.objects for insert to authenticated
  with check (bucket_id = 'hazard-photos'
              and public.is_my_report(nullif(regexp_replace((storage.foldername(name))[1], '\D', '', 'g'), '')::bigint));


-- ---------- Data contoh (sebelum trigger audit dibuat) ----------
update public.areas set assembly_point = case name
  when 'Area Produksi A' then 'Titik Kumpul A: lapangan parkir utara'
  when 'Area Produksi B' then 'Titik Kumpul A: lapangan parkir utara'
  when 'Gudang Bahan Baku' then 'Titik Kumpul B: halaman depan gudang'
  when 'Workshop Maintenance' then 'Titik Kumpul C: area taman timur'
  when 'Area Utilitas' then 'Titik Kumpul C: area taman timur'
  else assembly_point end
where name in ('Area Produksi A','Area Produksi B','Gudang Bahan Baku','Workshop Maintenance','Area Utilitas');

insert into public.emergency_contacts (name, phone, description, sort) values
  ('Pos Komando K3 / Tim Tanggap Darurat', '081200001100', 'Kebakaran, tumpahan B3, evakuasi (nomor contoh)', 1),
  ('Klinik & Tim P3K', '081200001101', 'Cedera dan keadaan medis (nomor contoh)', 2),
  ('Pos Satpam', '081200001102', 'Keamanan dan akses kendaraan darurat (nomor contoh)', 3),
  ('Panggilan Darurat Nasional', '112', 'Layanan darurat terpadu', 4),
  ('Pemadam Kebakaran', '113', 'Dinas pemadam kebakaran', 5),
  ('Ambulans', '118', 'Layanan ambulans', 6);

insert into public.emergency_procedures (title, kind, steps, sort) values
  ('Kebakaran', 'kebakaran', '["Teriakkan \"Kebakaran!\" dan tekan tombol alarm terdekat.","Padamkan dengan APAR hanya jika api masih kecil dan Anda terlatih: tarik pin, arahkan ke pangkal api, tekan tuas, sapukan.","Jika api membesar, tinggalkan area lewat jalur evakuasi. Jangan memakai lift.","Berkumpul di titik kumpul dan lapor ke koordinator area.","Jangan masuk kembali sebelum dinyatakan aman oleh Tim Tanggap Darurat."]', 1),
  ('Cedera berat / keadaan medis', 'medis', '["Pastikan area aman bagi Anda sebelum mendekati korban.","Hubungi Klinik/P3K dan sebutkan lokasi dengan jelas.","Jangan memindahkan korban kecuali ada bahaya lanjutan seperti api, gas, atau runtuhan.","Berikan pertolongan pertama sesuai pelatihan. Tekan luka yang berdarah dengan kain bersih.","Temani korban sampai tim medis datang."]', 2),
  ('Tumpahan B3 / kebocoran gas', 'b3', '["Jauhi area dan peringatkan orang di sekitar.","Jauhkan sumber api. Di area gas bocor, jangan menyalakan atau mematikan saklar listrik.","Laporkan ke Pos K3, sebutkan nama bahan bila tahu.","Penanganan tumpahan hanya oleh personel terlatih dengan APD dan spill kit.","Jika bahan mengenai kulit atau mata, bilas dengan air mengalir minimal 15 menit lalu cari pertolongan medis."]', 3),
  ('Gempa bumi', 'gempa', '["Merunduk, lindungi kepala, dan berpegangan di bawah meja yang kokoh.","Jauhi kaca, rak tinggi, dan mesin.","Setelah guncangan berhenti, evakuasi ke titik kumpul lewat tangga.","Waspadai gempa susulan dan ikuti arahan koordinator area."]', 4);

insert into public.hazmat (name, hazard_class, location, ppe, first_aid, storage) values
  ('Thinner (pelarut organik)', 'Mudah menyala', 'Area Produksi A (contoh)', 'Respirator kartrid uap organik, sarung tangan nitril, kacamata pelindung', 'Terkena mata: bilas air mengalir 15 menit. Terhirup: pindahkan ke udara segar. Cari pertolongan medis bila keluhan berlanjut.', 'Wadah tertutup rapat, area berventilasi, jauh dari sumber api dan percikan las'),
  ('Asam sulfat (elektrolit aki forklift)', 'Korosif', 'Area pengisian aki forklift (contoh)', 'Pelindung wajah, apron tahan asam, sarung tangan karet tahan bahan kimia', 'Bilas bagian yang terkena dengan air mengalir minimal 15 menit, lepas pakaian yang terkontaminasi, segera ke klinik', 'Area pengisian berventilasi, jauh dari logam dan bahan basa, sediakan eyewash'),
  ('LPG', 'Gas mudah menyala, bertekanan', 'Kantin dan workshop (contoh)', 'Sarung tangan kerja, kacamata pelindung', 'Terhirup: pindahkan ke udara segar. Kontak cairan dapat menyebabkan luka dingin, segera cari pertolongan medis.', 'Tabung berdiri tegak, area berventilasi, jauh dari api; periksa kebocoran dengan air sabun, bukan api'),
  ('Solar', 'Mudah menyala', 'Genset di Area Utilitas (contoh)', 'Sarung tangan nitril, kacamata pelindung', 'Kulit: cuci dengan sabun dan air. Tertelan: jangan dipaksa muntah, segera ke klinik.', 'Tangki tertutup dengan bak penampung tumpahan, jauh dari sumber api'),
  ('Oli bekas', 'Limbah B3', 'Workshop Maintenance (contoh)', 'Sarung tangan nitril, apron', 'Kulit: cuci dengan sabun dan air. Mata: bilas air mengalir 15 menit.', 'Wadah tertutup berlabel limbah B3 di tempat penyimpanan sementara limbah B3'),
  ('Gas argon / CO2 (tabung las)', 'Gas bertekanan; dapat menyebabkan sesak napas di ruang tertutup', 'Workshop Maintenance (contoh)', 'Sarung tangan kerja, sepatu keselamatan', 'Terhirup berlebihan: pindahkan ke udara segar dan hubungi klinik', 'Tabung tegak dirantai, tutup katup terpasang, ruang berventilasi');

insert into public.p5m_modules (title, tag, duration_min, summary, key_points) values
  ('Waspada titik jepit dan keselamatan tangan', 'Mesin', 3, 'Tangan adalah aset paling berharga saat bekerja. Jangan pernah menempatkan jari di antara dua benda bergerak, gunakan alat bantu, dan pastikan mesin mati total sebelum membersihkan material yang macet.', '["Kenali bagian berputar dan titik jepit sebelum mulai bekerja.","Gunakan sarung tangan sesuai pekerjaan; hindari sarung tangan kain di mesin bor yang berputar.","Lihat, pikirkan, baru bertindak."]'),
  ('Berkendara forklift saat lantai licin', 'Musim hujan', 4, 'Kelembapan dan percikan air hujan di area bongkar muat mengurangi cengkeraman ban forklift dan sepatu keselamatan. Kurangi kecepatan, nyalakan lampu rotari, dan bunyikan klakson di setiap persimpangan.', '["Batas kecepatan di dalam gudang 10 km/jam, di area basah 5 km/jam (contoh aturan perusahaan).","Bunyikan klakson dua kali di tikungan buta.","Segera bersihkan genangan dan pasang rambu lantai basah."]'),
  ('Mengangkat beban dengan benar', 'Ergonomi', 5, 'Cedera punggung sering terjadi karena posisi membungkuk saat mengangkat beban. Gunakan kekuatan otot kaki, bukan punggung.', '["Dekatkan beban ke tubuh.","Tekuk lutut, jaga punggung tetap lurus, lalu angkat perlahan.","Minta bantuan rekan atau gunakan alat angkut untuk beban berat."]'),
  ('APD wajib di area produksi', 'APD', 3, 'Alat pelindung diri adalah lapisan perlindungan terakhir. Pastikan APD dipakai dengan benar dan dalam kondisi layak sebelum masuk area produksi.', '["Helm, kacamata pelindung, dan sepatu keselamatan wajib di area produksi.","Pakai pelindung telinga di zona bising.","Laporkan APD rusak ke pengawas dan minta penggantian."]'),
  ('Housekeeping 5R', '5R', 4, 'Area kerja yang rapi mencegah tersandung, tertimpa barang, dan kebakaran. 5R: Ringkas, Rapi, Resik, Rawat, Rajin.', '["Singkirkan barang yang tidak diperlukan dari area kerja.","Jaga jalur pejalan kaki dan pintu darurat tetap bebas hambatan.","Bersihkan ceceran oli atau air segera."]');

insert into public.safety_alerts (title, description, level, area_id, shift_id, starts_at, ends_at) values
  ('Pekerjaan panas (las dan gerinda) sedang berlangsung', 'Ada izin kerja panas aktif. Wajib ada petugas pengawas api, jauhkan bahan mudah terbakar dari area kerja.', 'HIGH', (select id from public.areas where name = 'Area Produksi B'), null, now(), now() + interval '7 days'),
  ('Potensi hujan dan angin kencang', 'Lantai area bongkar muat licin. Kurangi kecepatan forklift dan gunakan jalur pejalan kaki.', 'MEDIUM', (select id from public.areas where name = 'Gudang Bahan Baku'), null, now(), now() + interval '7 days'),
  ('Bongkar muat kontainer', 'Pejalan kaki wajib memakai jalur hijau dan rompi reflektif di sekitar area bongkar muat.', 'MEDIUM', (select id from public.areas where name = 'Gudang Bahan Baku'), (select id from public.shifts where name = 'Shift 1'), now(), now() + interval '7 days');

-- ---------- Audit perubahan konten ----------
create or replace function public.audit_content()
returns trigger language plpgsql security definer set search_path = '' as $$
declare v_label text := case tg_table_name
  when 'safety_alerts' then 'peringatan' when 'p5m_modules' then 'p5m' when 'emergency_contacts' then 'kontak_darurat'
  when 'emergency_procedures' then 'prosedur_darurat' when 'hazmat' then 'b3' when 'safety_settings' then 'rekor_keselamatan' else tg_table_name end;
begin
  perform public.log_event(
    case tg_op when 'INSERT' then 'tambah_konten' when 'UPDATE' then 'ubah_konten' else 'hapus_konten' end,
    v_label, coalesce((to_jsonb(new)->>'id'), (to_jsonb(old)->>'id')),
    jsonb_build_object('judul', coalesce(to_jsonb(new)->>'title', to_jsonb(new)->>'name', to_jsonb(old)->>'title', to_jsonb(old)->>'name', v_label)));
  return null;
end $$;
revoke all on function public.audit_content() from public, anon, authenticated;
create trigger safety_alerts_audit after insert or update or delete on public.safety_alerts for each row execute function public.audit_content();
create trigger p5m_audit after insert or update or delete on public.p5m_modules for each row execute function public.audit_content();
create trigger contacts_audit after insert or update or delete on public.emergency_contacts for each row execute function public.audit_content();
create trigger procedures_audit after insert or update or delete on public.emergency_procedures for each row execute function public.audit_content();
create trigger hazmat_audit after insert or update or delete on public.hazmat for each row execute function public.audit_content();
create trigger settings_audit after update on public.safety_settings for each row execute function public.audit_content();
