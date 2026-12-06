-- =====================================================
-- Data contoh laporan bahaya (dummy, untuk demo dashboard)
-- 5 laporan Desember 2026 + 2 laporan November 2026.
-- Nama pelapor = karyawan contoh. Hanya INSERT, tidak mengubah data lain.
-- =====================================================
do $$
declare
  budi uuid := (select id from public.profiles where nik = '100001');
  agus uuid := (select id from public.profiles where nik = '100003');
  rina uuid := (select p.id from public.profiles p join public.employees e on e.id = p.employee_id where e.full_name = 'Rina Marlina');
  r record;
  v_id bigint;
begin
  if exists (select 1 from public.hazard_reports) then
    raise notice 'Sudah ada laporan bahaya, data contoh tidak ditambahkan.';
    return;
  end if;

  for r in
    select * from (values
      -- owner, anonim, kategori, risiko, area, lokasi, judul, cerita, tindakan segera, status, pic, perbaikan, target, dibuat, ditutup
      ('budi','f','kondisi','MEDIUM',3,'Lorong depan Gudang B3','Lantai licin dekat Gudang B3',
       'Ada ceceran oli di lantai lorong depan Gudang B3. Dua orang hampir terpeleset saat membawa jeriken.',
       'Area sudah saya beri kardus dan kerucut sementara.','selesai','Joko (Gudang)',
       'Ceceran oli dibersihkan, dipasang alas anti-slip dan rambu lantai licin.',null,
       timestamptz '2026-12-02 08:10+07', timestamptz '2026-12-03 10:00+07'),
      ('agus','t','kondisi','HIGH',4,'Mesin bor duduk no. 2','Kabel terkelupas di mesin bor Workshop',
       'Kabel power mesin bor duduk nomor 2 terkelupas dekat steker. Tembaganya kelihatan dan mesin masih dipakai.',
       'Steker sudah dicabut dan mesin diberi tanda jangan dipakai.','selesai','Rudi (Maintenance)',
       'Kabel diganti baru dan mesin diperiksa teknisi listrik sebelum dipakai lagi.',null,
       timestamptz '2026-12-03 13:20+07', timestamptz '2026-12-04 09:00+07'),
      ('rina','t','perilaku','MEDIUM',2,'Meja gerinda line 2','Gerinda tanpa kacamata pelindung',
       'Beberapa pekerja menggerinda tanpa kacamata karena stok kacamata di meja kosong.',
       null,'tindakan','Supervisor Produksi B',
       'Stok kacamata ditambah di setiap meja gerinda dan dibahas di P5M.',date '2026-12-10',
       timestamptz '2026-12-04 10:45+07', null),
      ('rina','f','nearmiss','HIGH',3,'Tikungan rak C','Hampir tertabrak forklift di tikungan gudang',
       'Forklift berbelok cepat di tikungan rak C dan hampir menabrak pekerja yang berjalan kaki. Tidak ada cermin cembung.',
       'Saya ingatkan operator untuk membunyikan klakson.','ditinjau',null,null,null,
       timestamptz '2026-12-05 15:30+07', null),
      ('budi','f','kondisi','LOW',1,'Pintu darurat sisi timur','Palet menghalangi jalur evakuasi',
       'Tumpukan palet kosong menutup sebagian jalur menuju pintu darurat sisi timur.',
       null,'baru',null,null,null,
       timestamptz '2026-12-06 07:50+07', null),
      ('agus','t','kondisi','MEDIUM',5,'Tangga ruang kompresor','Lampu penerangan tangga mati',
       'Lampu di tangga menuju ruang kompresor mati, tangga gelap saat shift malam.',
       null,'selesai','Andi (Utilitas)','Lampu diganti dan ditambah lampu darurat.',null,
       timestamptz '2026-11-18 21:15+07', timestamptz '2026-11-19 14:00+07'),
      ('rina','f','kondisi','MEDIUM',3,'Dekat pintu gudang','APAR terhalang drum',
       'APAR di dekat pintu gudang tertutup drum kosong sehingga sulit dijangkau.',
       null,'selesai','Joko (Gudang)','Drum dipindahkan dan lantai di depan APAR diberi garis kuning.',null,
       timestamptz '2026-11-25 09:30+07', timestamptz '2026-11-26 11:00+07')
    ) as t(owner, anon, category, severity, area_id, loc, title, descr, immediate, status, pic, corrective, due, created, closed)
  loop
    insert into public.hazard_reports (category, severity, area_id, location_detail, title, description, immediate_action,
                                       is_anonymous, reporter_name, reporter_nik, status, pic, corrective_action, due_date,
                                       closed_at, created_at, updated_at)
    select r.category, r.severity, r.area_id, r.loc, r.title, r.descr, r.immediate,
           r.anon::boolean,
           case when r.anon::boolean then null else p.full_name end,
           case when r.anon::boolean then null else p.nik end,
           r.status, r.pic, r.corrective, r.due, r.closed, r.created, coalesce(r.closed, r.created)
      from public.profiles p
     where p.id = case r.owner when 'budi' then budi when 'agus' then agus else rina end
    returning id into v_id;

    insert into public.hazard_report_owners (report_id, profile_id)
    values (v_id, case r.owner when 'budi' then budi when 'agus' then agus else rina end);

    insert into public.hazard_report_updates (report_id, status, note, by_name, created_at)
    values (v_id, 'baru', 'Laporan diterima sistem.', 'Sistem', r.created);
    if r.status in ('ditinjau','tindakan','selesai') then
      insert into public.hazard_report_updates (report_id, status, note, by_name, created_at)
      values (v_id, 'ditinjau', 'Laporan diterima HSE dan sedang dicek ke lokasi.', 'Nadia Putri', r.created + interval '40 minutes');
    end if;
    if r.status in ('tindakan','selesai') then
      insert into public.hazard_report_updates (report_id, status, note, by_name, created_at)
      values (v_id, 'tindakan', 'PIC: ' || r.pic || '. ' || r.corrective, 'Nadia Putri', r.created + interval '2 hours');
    end if;
    if r.status = 'selesai' then
      insert into public.hazard_report_updates (report_id, status, note, by_name, created_at)
      values (v_id, 'selesai', 'Sudah diperbaiki dan dicek ulang di lokasi. Terima kasih atas laporannya.', 'Nadia Putri', r.closed);
    end if;
  end loop;
end $$;
