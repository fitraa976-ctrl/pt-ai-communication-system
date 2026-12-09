-- =====================================================
-- Tema migas (bagian 3): isi data PT AI Energi Nusantara
-- Simulasi perusahaan migas hulu sampai hilir. Data fiktif, bukan data perusahaan nyata.
-- Hanya UPDATE baris tertentu (pakai WHERE id) dan INSERT data baru.
-- =====================================================

-- Departemen
update public.departments set name = 'Operasi Produksi' where id = 1;
update public.departments set name = 'Maintenance & Inspeksi' where id = 2;
update public.departments set name = 'Logistik & Gudang' where id = 3;
update public.departments set name = 'Laboratorium & QC' where id = 4;
insert into public.departments (name) select 'Pengeboran & Workover'
 where not exists (select 1 from public.departments where name = 'Pengeboran & Workover');

-- Area kerja + titik kumpul (titik kumpul migas dipilih di sisi atas angin)
update public.areas set name = 'Sumur Produksi Cluster BNS', description = 'Wellpad BNS-03 sampai BNS-09, wellhead dan flowline',
  assembly_point = 'Titik Kumpul 1: gerbang wellpad BNS. Lihat windsock, pilih sisi atas angin.' where id = 1;
update public.areas set name = 'Stasiun Pengumpul SP-2', description = 'Manifold, separator, kompresor gas, dan pompa transfer',
  assembly_point = 'Titik Kumpul 2: lapangan parkir SP-2. Lihat windsock, pilih sisi atas angin.' where id = 2;
update public.areas set name = 'Tangki Timbun & Dermaga Muat', description = 'Tangki minyak mentah dan kondensat, jalur truk tangki, dermaga kapal',
  assembly_point = 'Titik Kumpul 3: halaman pos jaga dermaga' where id = 3;
update public.areas set name = 'Workshop & Gudang Material', description = 'Workshop mekanik dan listrik, gudang suku cadang dan bahan kimia',
  assembly_point = 'Titik Kumpul 4: area parkir workshop' where id = 4;
update public.areas set name = 'Unit Kilang & Utilitas', description = 'Unit pengolahan, boiler, genset, dan ruang kompresor',
  assembly_point = 'Titik Kumpul 5: lapangan apel kilang sisi barat' where id = 5;

-- Shift lapangan 12 jam
update public.shifts set name = 'Shift Pagi', start_time = '06:00', end_time = '18:00' where id = 1;
update public.shifts set name = 'Shift Malam', start_time = '18:00', end_time = '06:00' where id = 2;
update public.shifts set name = 'Rotasi 14/14 Lapangan', start_time = '06:00', end_time = '18:00',
  description = '14 hari kerja di lapangan, 14 hari libur' where id = 3;
update public.shifts set name = 'Non-Shift (Kantor)', start_time = '08:00', end_time = '17:00' where id = 4;

-- Kategori pengumuman tambahan
insert into public.categories (name, description)
select x.n, x.d from (values
  ('Izin Kerja', 'Informasi izin kerja: hot work, confined space, kerja di ketinggian, LOTO'),
  ('Keselamatan Proses', 'Bahaya proses: tekanan, gas, kebocoran, perubahan operasi'),
  ('Apel Darurat', 'Simulasi dan pelaksanaan apel darurat di titik kumpul')
) as x(n, d) where not exists (select 1 from public.categories c where c.name = x.n);

-- Kontraktor (fiktif)
insert into public.contractors (name, description)
select x.n, x.d from (values
  ('PT Sarana Bor Nusantara', 'Jasa pengeboran dan workover'),
  ('CV Teknik Pipa Mandiri', 'Pengelasan, perbaikan, dan pemasangan pipa'),
  ('PT Lintas Logistik Energi', 'Angkutan truk tangki dan alat berat')
) as x(n, d) where not exists (select 1 from public.contractors c where c.name = x.n);

-- Jabatan karyawan + perusahaan
update public.employees set position = 'Operator Produksi' where id = 1;
update public.employees set position = 'Operator Panel (DCS)' where id = 2;
update public.employees set position = 'Supervisor Produksi' where id = 3;
update public.employees set position = 'Juru Las Pipa',
  contractor_id = (select id from public.contractors where name = 'CV Teknik Pipa Mandiri') where id = 4;
update public.employees set position = 'Teknisi Mekanik Rotating' where id = 5;
update public.employees set position = 'Teknisi Instrumen & Listrik' where id = 6;
update public.employees set position = 'Staff Logistik' where id = 7;
update public.employees set position = 'Pengemudi Truk Tangki',
  contractor_id = (select id from public.contractors where name = 'PT Lintas Logistik Energi') where id = 8;
update public.employees set position = 'Analis Laboratorium' where id = 9;
update public.employees set position = 'Operator Boiler & Utilitas' where id = 10;
update public.employees set position = 'HSE Officer' where id = 11;
update public.employees set position = 'Toolpusher (Pengawas Rig)', department_id = (select id from public.departments where name = 'Pengeboran & Workover'),
  contractor_id = (select id from public.contractors where name = 'PT Sarana Bor Nusantara') where id = 14;

insert into public.employees (nik, full_name, position, department_id, area_id, shift_id, join_date, status, contractor_id)
select x.nik, x.nama, x.jab, (select id from public.departments where name = x.dept), x.area, x.shift, date '2026-03-01', 'Aktif',
       (select id from public.contractors where name = x.kon)
from (values
  ('300001', 'Yoga Pratama', 'Juru Las Pipa', 'Maintenance & Inspeksi', 2, 1, 'CV Teknik Pipa Mandiri'),
  ('300002', 'Bayu Saputra', 'Rigger', 'Pengeboran & Workover', 1, 3, 'PT Sarana Bor Nusantara'),
  ('300003', 'Slamet Riyadi', 'Floorman Rig', 'Pengeboran & Workover', 1, 3, 'PT Sarana Bor Nusantara'),
  ('300004', 'Dedi Kurniawan', 'Operator Crane', 'Logistik & Gudang', 3, 1, 'PT Lintas Logistik Energi')
) as x(nik, nama, jab, dept, area, shift, kon)
where not exists (select 1 from public.employees e where e.nik = x.nik);

-- Materi P5M
update public.p5m_modules set title = 'Bahaya H2S: kenali, deteksi, selamatkan diri', tag = 'H2S', duration_min = 5,
  summary = 'H2S (hidrogen sulfida) adalah gas beracun yang bisa muncul di sumur, separator, dan tangki. Pada kadar tinggi, gas ini melumpuhkan indra penciuman sehingga baunya tidak lagi tercium. Detektor H2S personal adalah satu-satunya andalan.',
  key_points = '["Selalu pakai detektor H2S personal di area sumur, SP, dan tangki. Cek fungsi alat sebelum mulai kerja.", "Alarm berbunyi: tahan napas, segera pergi ke arah atas angin (lihat windsock), menuju titik kumpul.", "Jangan pernah menolong korban tanpa alat bantu napas (SCBA). Laporkan ke Control Room dan tunggu tim tanggap darurat.", "Jangan mengandalkan hidung: bau telur busuk bisa hilang saat kadarnya justru berbahaya."]'::jsonb
 where id = 1;
update public.p5m_modules set title = 'Izin kerja panas (hot work) di area hidrokarbon', tag = 'Izin Kerja', duration_min = 5,
  summary = 'Pengelasan, gerinda, dan pemotongan di area yang bisa mengandung gas mudah terbakar hanya boleh dilakukan dengan izin kerja panas yang masih berlaku dan pengukuran gas sebelum mulai.',
  key_points = '["Pastikan izin kerja panas sudah ditandatangani dan berlaku untuk lokasi serta jam kerja hari ini.", "Ukur gas mudah terbakar (LEL) sebelum mulai dan secara berkala. Hentikan pekerjaan bila detektor berbunyi.", "Harus ada petugas pengawas api (fire watch) dan APAR di dekat lokasi.", "Tutup saluran drainase dan bersihkan bahan mudah terbakar dalam radius kerja."]'::jsonb
 where id = 2;
update public.p5m_modules set title = 'Masuk ruang terbatas (confined space)', tag = 'Ruang terbatas', duration_min = 5,
  summary = 'Tangki, bejana, dan sumur pengamatan termasuk ruang terbatas. Udaranya bisa kekurangan oksigen atau mengandung gas beracun walau terlihat aman.',
  key_points = '["Masuk hanya dengan izin kerja ruang terbatas dan hasil uji gas (O2, LEL, H2S, CO) yang aman.", "Harus ada petugas jaga di luar yang tidak ikut masuk, dengan alat komunikasi.", "Isolasi semua pipa dan energi yang terhubung sebelum masuk.", "Bila ada yang pingsan di dalam, jangan langsung masuk menolong. Bunyikan alarm dan panggil tim penyelamat."]'::jsonb
 where id = 3;
update public.p5m_modules set title = 'Isolasi energi (LOTO) sebelum perbaikan', tag = 'LOTO', duration_min = 5,
  summary = 'Pompa, kompresor, dan katup bertekanan bisa bergerak atau melepaskan tekanan tiba-tiba. Lock Out Tag Out (LOTO) memastikan sumber energi benar-benar terputus sebelum perbaikan.',
  key_points = '["Matikan, kunci, dan pasang label pada setiap sumber energi: listrik, tekanan, dan putaran.", "Buang sisa tekanan di dalam pipa atau bejana, lalu buktikan aman dengan mencoba menyalakan.", "Setiap orang yang bekerja memasang gembok miliknya sendiri.", "Gembok hanya boleh dilepas oleh pemiliknya setelah pekerjaan selesai."]'::jsonb
 where id = 4;
update public.p5m_modules set title = 'Bekerja di ketinggian: tangki dan pipe rack', tag = 'Ketinggian', duration_min = 5,
  summary = 'Atap tangki, pipe rack, dan menara rig adalah lokasi kerja di ketinggian. Jatuh dari ketinggian adalah salah satu penyebab kematian terbesar di industri migas.',
  key_points = '["Wajib full body harness dengan dua tali pengait. Selalu kaitkan minimal satu (100% tie-off).", "Periksa harness dan titik kaitan sebelum dipakai.", "Amankan alat kerja dengan tali agar tidak jatuh menimpa orang di bawah.", "Hentikan pekerjaan saat angin kencang, hujan petir, atau atap tangki licin."]'::jsonb
 where id = 5;
insert into public.p5m_modules (title, tag, duration_min, summary, key_points)
select x.t, x.g, 5, x.s, x.k::jsonb from (values
  ('Mengangkat dengan crane: rigging dan aba-aba', 'Lifting',
   'Pengangkatan pipa, drum, dan peralatan rig memakai crane. Kecelakaan biasanya terjadi karena sling rusak, beban tidak seimbang, atau orang berdiri di bawah beban.',
   '["Ikuti rencana angkat (lifting plan) dan periksa sling, shackle, serta hook sebelum dipakai.", "Hanya satu orang pemberi aba-aba yang ditunjuk dan terlihat jelas oleh operator crane.", "Jangan pernah berdiri atau lewat di bawah beban yang diangkat.", "Gunakan tali pemandu (tag line), jangan memegang beban dengan tangan."]'),
  ('Mengemudi aman di jalan lapangan', 'Berkendara',
   'Jalan menuju sumur dan dermaga sering sempit, berdebu, dan dilalui truk tangki. Manajemen perjalanan membantu memastikan setiap pengemudi tiba dengan selamat.',
   '["Lapor ke pos keamanan sebelum berangkat dan setelah tiba (journey management).", "Patuhi batas kecepatan lapangan dan nyalakan lampu walau siang hari.", "Jangan memakai HP saat mengemudi. Menepi bila perlu menelepon.", "Istirahat setiap 2 jam mengemudi. Berhenti bila mengantuk."]')
) as x(t, g, s, k) where not exists (select 1 from public.p5m_modules m where m.title = x.t);

-- Pustaka B3
update public.hazmat set name = 'Hidrogen sulfida (H2S)', hazard_class = 'Gas sangat beracun dan mudah menyala',
  location = 'Sumur Produksi Cluster BNS, separator SP-2, atap tangki minyak mentah',
  ppe = 'Detektor H2S personal, SCBA untuk masuk area di atas batas aman',
  first_aid = 'Jangan menolong tanpa SCBA. Pindahkan korban ke udara segar di sisi atas angin, beri napas buatan bila terlatih, segera hubungi tim medis.',
  storage = 'Tidak disimpan. Muncul dari fluida sumur; dipantau dengan detektor tetap dan portable.' where id = 1;
update public.hazmat set name = 'Kondensat (hidrokarbon cair ringan)', hazard_class = 'Cairan sangat mudah menyala, uapnya lebih berat dari udara',
  location = 'Tangki Timbun & Dermaga Muat, drain separator SP-2',
  ppe = 'Pakaian tahan api (FR coverall), sarung tangan nitril, kacamata pelindung',
  first_aid = 'Terkena kulit: lepas pakaian yang terkena, cuci dengan sabun. Terhirup: pindahkan ke udara segar. Tertelan: jangan dimuntahkan, segera ke klinik.',
  storage = 'Tangki tertutup dengan grounding, jauh dari sumber api, area bebas rokok dan HP non-ex.' where id = 2;
update public.hazmat set name = 'Gas alam (metana)', hazard_class = 'Gas mudah menyala, bertekanan',
  location = 'Kompresor gas SP-2, flowline sumur, unit kilang',
  ppe = 'Detektor gas (LEL), pakaian tahan api, alat kerja anti percik di area klasifikasi',
  first_aid = 'Sesak napas di ruang tertutup: pindahkan ke udara segar dan hubungi tim medis.',
  storage = 'Dialirkan dalam pipa bertekanan. Kebocoran dipantau detektor gas tetap.' where id = 3;
update public.hazmat set name = 'Solar (bahan bakar genset dan kendaraan)', location = 'Tangki solar genset Unit Kilang & Utilitas, workshop' where id = 4;
update public.hazmat set location = 'Penampungan sementara limbah B3 di Workshop & Gudang Material' where id = 5;
update public.hazmat set name = 'Metanol (inhibitor hidrat)', hazard_class = 'Cairan mudah menyala dan beracun',
  location = 'Skid injeksi kimia di sumur dan SP-2',
  ppe = 'Sarung tangan nitril, kacamata pelindung, respirator uap organik saat transfer',
  first_aid = 'Tertelan sedikit pun berbahaya: segera ke klinik. Terkena mata: bilas air mengalir 15 menit.',
  storage = 'Drum tertutup dengan label, area berventilasi, jauh dari sumber api.' where id = 6;
insert into public.hazmat (name, hazard_class, location, ppe, first_aid, storage)
select x.a, x.b, x.c, x.d, x.e, x.f from (values
  ('Benzena (dalam kondensat dan produk kilang)', 'Karsinogen, mudah menyala',
   'Unit Kilang & Utilitas, laboratorium, tangki kondensat', 'Respirator uap organik, sarung tangan nitril, kacamata pelindung',
   'Terhirup: pindahkan ke udara segar. Paparan berulang berbahaya bagi darah; laporkan setiap paparan ke klinik.',
   'Wadah tertutup rapat dengan label, ruang berventilasi.'),
  ('Amina (MDEA) unit penghilang H2S', 'Korosif dan iritan',
   'Unit Kilang & Utilitas', 'Sarung tangan kimia, face shield, apron kimia',
   'Terkena kulit atau mata: bilas air mengalir minimal 15 menit, lalu ke klinik.',
   'Tangki tertutup di area berbundwall, jauhkan dari asam.')
) as x(a, b, c, d, e, f) where not exists (select 1 from public.hazmat h where h.name = x.a);

-- Prosedur darurat
update public.emergency_procedures set steps = '["Teriakkan \"Kebakaran!\" dan tekan tombol alarm (manual call point) terdekat.", "Laporkan ke Control Room: lokasi, apa yang terbakar, dan ada korban atau tidak.", "Padamkan dengan APAR hanya jika api masih kecil dan Anda terlatih. Jangan mencoba memadamkan api dari kebocoran gas bertekanan.", "Jika api membesar, tinggalkan area lewat jalur evakuasi menuju titik kumpul di sisi atas angin.", "Lapor kehadiran di titik kumpul dan jangan kembali sebelum dinyatakan aman oleh Tim Tanggap Darurat."]'::jsonb where id = 1;
update public.emergency_procedures set title = 'Kebocoran gas H2S atau gas beracun', steps = '["Saat detektor H2S berbunyi: tahan napas dan segera tinggalkan area.", "Lihat windsock. Bergerak ke arah atas angin atau menyamping dari arah angin, jangan searah angin.", "Laporkan ke Control Room lewat radio atau telepon begitu berada di tempat aman.", "Jangan menolong korban tanpa SCBA. Tunggu tim penyelamat yang memakai alat bantu napas.", "Berkumpul di titik kumpul dan lapor kehadiran di aplikasi saat ada apel darurat."]'::jsonb where id = 3;
update public.emergency_procedures set title = 'Tumpahan minyak atau kondensat', kind = 'b3', steps = '["Hentikan sumber tumpahan bila aman: tutup katup atau hentikan pompa.", "Jauhkan semua sumber api, matikan mesin kendaraan di sekitar, dan jangan memakai HP non-ex di dekat tumpahan.", "Laporkan ke Control Room dan tim HSE.", "Batasi sebaran dengan absorbent atau oil boom. Cegah tumpahan masuk ke saluran air atau laut.", "Kumpulkan bahan bekas penanganan sebagai limbah B3."]'::jsonb where id = 4;
insert into public.emergency_procedures (title, kind, steps, sort)
select 'Gempa bumi', 'gempa', '["Saat guncangan: menjauh dari tangki, pipe rack, dan bangunan tinggi. Lindungi kepala.", "Setelah guncangan berhenti, menuju titik kumpul lewat jalur evakuasi.", "Laporkan bau gas atau kebocoran yang terlihat ke Control Room.", "Jangan kembali ke area kerja sebelum ada pemeriksaan keselamatan instalasi."]'::jsonb, 5
 where not exists (select 1 from public.emergency_procedures where kind = 'gempa');

-- Kontak darurat
update public.emergency_contacts set name = 'Control Room (Ruang Kendali Produksi)', description = 'Laporan pertama untuk kebocoran gas, kebakaran, dan semua keadaan darurat' where id = 1;
update public.emergency_contacts set name = 'Klinik Lapangan & Tim Medis', description = 'Cedera, pingsan, dan keadaan medis' where id = 2;
update public.emergency_contacts set name = 'Pos Keamanan Gerbang Utama', description = 'Keamanan, manajemen perjalanan, akses kendaraan darurat' where id = 3;
insert into public.emergency_contacts (name, phone, description, sort)
select 'Komandan Tim Tanggap Darurat', '081200001103', 'Kebakaran besar, penyelamatan ruang terbatas, evakuasi', 2
 where not exists (select 1 from public.emergency_contacts where phone = '081200001103');

-- Peringatan aktif
update public.safety_alerts set title = 'Pekerjaan panas: pengelasan pipa manifold di SP-2',
  description = 'Izin kerja panas aktif. Gas test setiap 2 jam, fire watch wajib di lokasi, jauhkan bahan mudah terbakar.',
  level = 'HIGH', area_id = 2, shift_id = null, starts_at = now() - interval '3 hours', ends_at = now() + interval '5 days' where id = 1;
update public.safety_alerts set title = 'Pembacaan H2S di atas 10 ppm di sumur BNS-07',
  description = 'Wajib detektor H2S personal dan SCBA siaga. Masuk area wellpad hanya dengan izin dari Control Room.',
  level = 'HIGH', area_id = 1, shift_id = null, starts_at = now() - interval '1 hour', ends_at = now() + interval '3 days' where id = 2;
update public.safety_alerts set title = 'Bongkar muat kapal tanker di dermaga',
  description = 'Jalur truk tangki ditutup sementara. Pejalan kaki memakai jalur hijau dan rompi reflektif.',
  level = 'MEDIUM', area_id = 3, shift_id = null, starts_at = now() - interval '2 hours', ends_at = now() + interval '4 days' where id = 3;

-- Pengumuman aktif
update public.announcements set title = 'Wajib APD lengkap dan detektor H2S personal di area lapangan',
  body = E'Mulai hari ini, setiap orang yang masuk ke Sumur Produksi Cluster BNS, Stasiun Pengumpul SP-2, dan Tangki Timbun wajib memakai:\n- Helm, kacamata, sepatu safety, dan sarung tangan\n- Pakaian tahan api (FR coverall)\n- Detektor H2S personal yang sudah dicek fungsinya\n\nPekerja kontraktor berlaku aturan yang sama. Pengawas area berhak menghentikan pekerjaan bila APD tidak lengkap.',
  category_id = (select id from public.categories where name = 'Safety Alert') where id = 7;

-- Laporan bahaya disesuaikan dengan area migas
update public.hazard_reports set category = 'kebocoran', title = 'Ceceran kondensat di lantai pompa transfer', location_detail = 'Pompa transfer P-301 dekat dermaga',
  description = 'Ada ceceran kondensat di lantai sekitar pompa transfer P-301. Dua orang hampir terpeleset saat lewat.',
  immediate_action = 'Area sudah saya beri kerucut dan absorbent sementara.', pic = 'Joko (Logistik)',
  corrective_action = 'Seal pompa diganti, ceceran dibersihkan dengan absorbent, dan dipasang drip tray di bawah pompa.' where id = 2;
update public.hazard_reports set title = 'Kabel terkelupas di mesin las portable', location_detail = 'Workshop mekanik, meja las no. 2',
  description = 'Kabel power mesin las portable terkelupas dekat steker. Tembaganya kelihatan dan mesin masih dipakai.',
  corrective_action = 'Kabel diganti baru dan mesin diperiksa teknisi listrik sebelum dipakai lagi.' where id = 3;
update public.hazard_reports set location_detail = 'Area fabrikasi pipa SP-2', pic = 'Supervisor Maintenance' where id = 4;
update public.hazard_reports set title = 'Hampir tertabrak truk tangki di jalur dermaga', location_detail = 'Tikungan jalur truk dekat tangki T-02',
  description = 'Truk tangki berbelok cepat di tikungan dekat tangki T-02 dan hampir menabrak pekerja yang berjalan kaki. Tidak ada cermin cembung.',
  immediate_action = 'Saya ingatkan pengemudi untuk mengurangi kecepatan.' where id = 5;
update public.hazard_reports set title = 'Material pipa menghalangi jalur evakuasi wellpad', location_detail = 'Wellpad BNS-05, jalur menuju gerbang',
  description = 'Tumpukan pipa sisa pekerjaan menutup sebagian jalur evakuasi menuju gerbang wellpad BNS-05.' where id = 6;
update public.hazard_reports set title = 'Lampu tangga ruang kompresor gas mati' where id = 7;
update public.hazard_reports set location_detail = 'Gudang material, dekat pintu barat', pic = 'Joko (Logistik)' where id = 8;
update public.hazard_report_updates set note = replace(note, 'Joko (Gudang)', 'Joko (Logistik)') where report_id in (2, 8) and note like '%Joko (Gudang)%';
update public.hazard_report_updates set note = 'PIC: Joko (Logistik). Seal pompa diganti, ceceran dibersihkan dengan absorbent, dan dipasang drip tray di bawah pompa.' where report_id = 2 and status = 'tindakan';
update public.hazard_report_updates set note = 'PIC: Supervisor Maintenance. Stok kacamata ditambah di setiap meja gerinda dan dibahas di P5M.' where report_id = 4 and status = 'tindakan';
update public.hazard_report_updates set note = 'PIC: Rudi (Maintenance). Kabel diganti baru dan mesin diperiksa teknisi listrik sebelum dipakai lagi.' where report_id = 3 and status = 'tindakan';

-- Label "(contoh)" lama di data
update public.hazmat set location = replace(location, ' (contoh)', '') where location like '%(contoh)%';
update public.emergency_contacts set description = replace(description, ' (nomor contoh)', '') where description like '%(nomor contoh)%';

-- Satu laporan kategori gas untuk demo (hanya bila belum ada)
do $$
declare v_owner uuid := (select id from public.profiles where nik = '100001'); v_id bigint;
begin
  if exists (select 1 from public.hazard_reports where category = 'gas') or v_owner is null then return; end if;
  insert into public.hazard_reports (category, severity, area_id, location_detail, title, description, immediate_action,
     is_anonymous, reporter_name, reporter_nik, status, pic, corrective_action, due_date, created_at, updated_at)
  select 'gas', 'HIGH', 1, 'Wellhead BNS-07, sisi flowline', 'Detektor H2S personal berbunyi di dekat wellhead BNS-07',
     'Saat inspeksi pagi, detektor H2S personal saya berbunyi di sisi flowline wellhead BNS-07. Saya langsung menjauh ke arah atas angin.',
     'Area saya tinggalkan dan saya lapor ke Control Room lewat radio.', false, p.full_name, p.nik,
     'tindakan', 'Rudi (Maintenance)', 'Cek kebocoran flange flowline dengan detektor gas, ganti gasket, dan pasang detektor H2S tetap tambahan.',
     date '2026-12-12', timestamptz '2026-12-08 07:40+07', timestamptz '2026-12-08 10:10+07'
  from public.profiles p where p.id = v_owner
  returning id into v_id;
  insert into public.hazard_report_owners (report_id, profile_id) values (v_id, v_owner);
  insert into public.hazard_report_updates (report_id, status, note, by_name, created_at) values
    (v_id, 'baru', 'Laporan diterima sistem.', 'Sistem', timestamptz '2026-12-08 07:40+07'),
    (v_id, 'ditinjau', 'Area wellpad BNS-07 dibatasi. Tim HSE dan Control Room memeriksa dengan detektor gas.', 'Nadia Putri', timestamptz '2026-12-08 08:05+07'),
    (v_id, 'tindakan', 'PIC: Rudi (Maintenance). Cek kebocoran flange flowline dengan detektor gas, ganti gasket, dan pasang detektor H2S tetap tambahan.', 'Nadia Putri', timestamptz '2026-12-08 10:10+07');
end $$;
