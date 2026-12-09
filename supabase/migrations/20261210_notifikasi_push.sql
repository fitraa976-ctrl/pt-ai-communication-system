-- Notifikasi ke HP (Web Push) + pengingat otomatis.
-- Kunci VAPID dan rahasia antar-layanan disimpan di Vault (push_vapid_public, push_vapid_private, push_cron_secret),
-- tidak pernah di repo atau di kode web. Pengiriman dilakukan Edge Function "push".

create extension if not exists pg_cron;

create table if not exists public.push_subscriptions (
  id bigint generated always as identity primary key,
  profile_id uuid not null references public.profiles(id) on delete cascade,
  endpoint text not null unique check (endpoint ~ '^https://' and char_length(endpoint) <= 1000),
  p256dh text not null check (char_length(p256dh) between 80 and 100),
  auth text not null check (char_length(auth) between 16 and 30),
  user_agent text check (char_length(user_agent) <= 300),
  created_at timestamptz not null default now(),
  last_seen_at timestamptz not null default now(),
  last_ok_at timestamptz,
  fail_count int not null default 0
);
create index if not exists push_subscriptions_profile_idx on public.push_subscriptions (profile_id);
alter table public.push_subscriptions enable row level security; -- akses hanya lewat fungsi

create table if not exists public.push_log (
  id bigint generated always as identity primary key,
  profile_id uuid not null references public.profiles(id) on delete cascade,
  kind text not null,
  ref text not null,
  sent_at timestamptz not null default now(),
  unique (profile_id, kind, ref)
);
alter table public.push_log enable row level security;

-- ---------- Dipanggil dari aplikasi ----------
create or replace function public.save_push_subscription(p_endpoint text, p_p256dh text, p_auth text, p_ua text default null)
returns void language plpgsql security definer set search_path to '' as $$
begin
  if not exists (select 1 from public.profiles where id = auth.uid() and is_active) then
    raise exception 'Sesi tidak valid. Silakan login ulang.';
  end if;
  -- HP yang sama dipakai bergantian: langganan pindah ke akun yang sedang login
  insert into public.push_subscriptions (profile_id, endpoint, p256dh, auth, user_agent)
  values (auth.uid(), p_endpoint, p_p256dh, p_auth, left(p_ua, 300))
  on conflict (endpoint) do update
    set profile_id = excluded.profile_id, p256dh = excluded.p256dh, auth = excluded.auth,
        user_agent = excluded.user_agent, last_seen_at = now(), fail_count = 0;
end $$;

create or replace function public.remove_push_subscription(p_endpoint text)
returns void language sql security definer set search_path to '' as $$
  delete from public.push_subscriptions where endpoint = p_endpoint and profile_id = auth.uid();
$$;

-- Berapa pekerja yang sudah mengaktifkan notifikasi (untuk HSE/Admin)
create or replace function public.push_stats()
returns jsonb language plpgsql stable security definer set search_path to '' as $$
declare r jsonb;
begin
  if public.app_role() not in ('hse', 'admin') then raise exception 'Tidak diizinkan.'; end if;
  select jsonb_build_object(
    'workers', (select count(*) from public.profiles where role = 'employee' and is_active),
    'workers_on', (select count(distinct s.profile_id) from public.push_subscriptions s join public.profiles p on p.id = s.profile_id where p.role = 'employee' and p.is_active),
    'hse_on', (select count(distinct s.profile_id) from public.push_subscriptions s join public.profiles p on p.id = s.profile_id where p.role = 'hse' and p.is_active)
  ) into r;
  return r;
end $$;

-- ---------- Hanya untuk Edge Function (service_role) ----------
create or replace function public.push_config()
returns jsonb language sql stable security definer set search_path to '' as $$
  select jsonb_object_agg(name, decrypted_secret) from vault.decrypted_secrets
   where name in ('push_vapid_public', 'push_vapid_private', 'push_cron_secret');
$$;

create or replace function public.push_subs_json(p_profiles uuid[])
returns jsonb language sql stable security definer set search_path to '' as $$
  select coalesce(jsonb_agg(jsonb_build_object('id', s.id, 'endpoint', s.endpoint, 'p256dh', s.p256dh, 'auth', s.auth)), '[]'::jsonb)
    from public.push_subscriptions s join public.profiles p on p.id = s.profile_id
   where s.profile_id = any(p_profiles) and p.is_active;
$$;

-- Pesan untuk satu kejadian. p_kind: announcement | hazard_new | hazard_status | test
create or replace function public.push_build(p_kind text, p_ref bigint, p_caller uuid default null)
returns jsonb language plpgsql stable security definer set search_path to '' as $$
declare
  a public.announcements;
  h public.hazard_reports;
  v_ids uuid[];
  v_title text; v_body text; v_url text; v_urg text := 'normal'; v_sticky boolean := false;
  st_label text;
begin
  if p_kind = 'test' then
    return jsonb_build_array(jsonb_build_object('title', 'Notifikasi aktif',
      'body', 'HP ini akan menerima pengumuman penting dan peringatan K3.', 'url', '', 'tag', 'test',
      'urgency', 'normal', 'subs', public.push_subs_json(array[p_caller])));
  end if;

  if p_kind = 'announcement' then
    select * into a from public.announcements where id = p_ref and status = 'published';
    if a.id is null or a.priority = 'LOW' then return '[]'::jsonb; end if;
    select array_agg(p.id) into v_ids
      from public.announcement_recipients r join public.profiles p on p.employee_id = r.employee_id
     where r.announcement_id = a.id and r.confirmed_at is null and p.is_active;
    v_body := left(regexp_replace(a.body, '\s+', ' ', 'g'), 160);
    if a.confirm_type = 'muster' then
      v_title := 'APEL DARURAT: ' || a.title; v_urg := 'high'; v_sticky := true;
      v_body := 'Hentikan pekerjaan dengan aman, menuju titik kumpul, lalu lapor hadir.';
    elsif a.priority = 'HIGH' then
      v_title := 'Penting: ' || a.title; v_urg := 'high'; v_sticky := true;
    else
      v_title := a.title;
    end if;
    return jsonb_build_array(jsonb_build_object('title', left(v_title, 120), 'body', v_body,
      'url', 'pekerja/baca.html?id=' || a.id, 'tag', 'ann-' || a.id, 'urgency', v_urg, 'sticky', v_sticky,
      'subs', public.push_subs_json(coalesce(v_ids, '{}'))));
  end if;

  if p_kind = 'hazard_new' then
    select * into h from public.hazard_reports where id = p_ref;
    if h.id is null or h.severity <> 'HIGH' then return '[]'::jsonb; end if;
    select array_agg(id) into v_ids from public.profiles where role = 'hse' and is_active;
    return jsonb_build_array(jsonb_build_object(
      'title', 'Laporan bahaya risiko tinggi: ' || left(h.title, 90),
      'body', concat_ws(', ', (select name from public.areas where id = h.area_id), h.location_detail) || '. Segera tinjau.',
      'url', 'hse/bahaya.html#r' || h.id, 'tag', 'hz-' || h.id, 'urgency', 'high', 'sticky', true,
      'subs', public.push_subs_json(coalesce(v_ids, '{}'))));
  end if;

  if p_kind = 'hazard_status' then
    select * into h from public.hazard_reports where id = p_ref;
    if h.id is null or h.status = 'baru' then return '[]'::jsonb; end if;
    select array_agg(profile_id) into v_ids from public.hazard_report_owners where report_id = h.id;
    st_label := case h.status when 'ditinjau' then 'sudah ditinjau tim HSE' when 'tindakan' then 'sedang diperbaiki'
                 when 'selesai' then 'selesai ditindaklanjuti. Terima kasih sudah melapor' else 'ditutup oleh tim HSE' end;
    return jsonb_build_array(jsonb_build_object(
      'title', 'Laporan ' || h.code || ' ' || st_label,
      'body', left(h.title, 120), 'url', 'pekerja/lapor.html#r' || h.id, 'tag', 'hzs-' || h.id,
      'urgency', 'normal', 'subs', public.push_subs_json(coalesce(v_ids, '{}'))));
  end if;
  return '[]'::jsonb;
end $$;

-- Pengingat terjadwal (dipanggil tiap jam). Setiap pengingat dicatat di push_log supaya tidak berulang.
create or replace function public.push_reminder_batch()
returns jsonb language plpgsql security definer set search_path to '' as $$
declare
  v_out jsonb := '[]'::jsonb;
  r record;
  v_ids uuid[];
  v_today date := (now() at time zone 'Asia/Jakarta')::date;
  n_new int; n_high int; n_late int; n_ci int; n_eval int; n_insp int := 0; v_body text;
begin
  -- 1) Pengumuman prioritas Tinggi yang belum dikonfirmasi 2 jam setelah terbit: satu kali pengingat
  for r in
    select a.id, a.title from public.announcements a
     where a.status = 'published' and a.priority = 'HIGH' and a.confirm_type <> 'muster'
       and a.published_at < now() - interval '2 hours' and a.published_at > now() - interval '26 hours'
       and (a.expires_at is null or a.expires_at > now())
  loop
    with t as (
      select p.id from public.announcement_recipients ar join public.profiles p on p.employee_id = ar.employee_id
       where ar.announcement_id = r.id and ar.confirmed_at is null and p.is_active
         and exists (select 1 from public.push_subscriptions s where s.profile_id = p.id)
         and not exists (select 1 from public.push_log l where l.profile_id = p.id and l.kind = 'remind-ann' and l.ref = r.id::text)
    ), ins as (
      insert into public.push_log (profile_id, kind, ref) select id, 'remind-ann', r.id::text from t returning profile_id
    ) select array_agg(profile_id) into v_ids from ins;
    if v_ids is not null then
      v_out := v_out || jsonb_build_array(jsonb_build_object('title', 'Belum dikonfirmasi: ' || left(r.title, 100),
        'body', 'Pengumuman prioritas Tinggi ini menunggu konfirmasi Anda.', 'url', 'pekerja/baca.html?id=' || r.id,
        'tag', 'ann-' || r.id, 'urgency', 'high', 'sticky', true, 'subs', public.push_subs_json(v_ids)));
    end if;
  end loop;

  -- 2) Ringkasan pagi untuk HSE, pukul 07.00 WIB, hanya bila ada yang perlu diperhatikan
  if extract(hour from now() at time zone 'Asia/Jakarta') = 7 then
    select count(*) filter (where status = 'baru'),
           count(*) filter (where severity = 'HIGH' and status not in ('selesai', 'ditolak')),
           count(*) filter (where due_date < v_today and status not in ('selesai', 'ditolak'))
      into n_new, n_high, n_late from public.hazard_reports;
    select count(*), count(*) filter (where status = 'evaluasi' and handled_at is null)
      into n_ci, n_eval from public.shift_checkins where shift_date = v_today;
    if to_regclass('public.equipment') is not null then
      execute 'select count(*) from public.equipment where is_active and (last_inspected_at is null or last_inspected_at < now() - make_interval(days => interval_days))' into n_insp;
    end if;
    if n_new + n_high + n_late + n_eval + n_insp > 0 then
      v_body := concat_ws(', ',
        case when n_new > 0 then n_new || ' laporan bahaya baru' end,
        case when n_high > 0 then n_high || ' risiko tinggi masih terbuka' end,
        case when n_late > 0 then n_late || ' lewat target perbaikan' end,
        case when n_eval > 0 then n_eval || ' pekerja perlu ditemui' end,
        case when n_insp > 0 then n_insp || ' peralatan lewat jadwal inspeksi' end) || '. Check-in hari ini: ' || n_ci || '.';
      with t as (
        select p.id from public.profiles p where p.role = 'hse' and p.is_active
           and exists (select 1 from public.push_subscriptions s where s.profile_id = p.id)
           and not exists (select 1 from public.push_log l where l.profile_id = p.id and l.kind = 'hse-morning' and l.ref = v_today::text)
      ), ins as (
        insert into public.push_log (profile_id, kind, ref) select id, 'hse-morning', v_today::text from t returning profile_id
      ) select array_agg(profile_id) into v_ids from ins;
      if v_ids is not null then
        v_out := v_out || jsonb_build_array(jsonb_build_object('title', 'Ringkasan K3 pagi ini', 'body', v_body,
          'url', 'hse/index.html', 'tag', 'hse-morning', 'urgency', 'normal', 'subs', public.push_subs_json(v_ids)));
      end if;
    end if;
  end if;

  delete from public.push_log where sent_at < now() - interval '60 days';
  return v_out;
end $$;

-- Hasil kirim: tandai berhasil, hapus langganan yang sudah tidak berlaku (HP ganti, izin dicabut)
create or replace function public.push_mark(p_ok bigint[], p_gone bigint[])
returns void language sql security definer set search_path to '' as $$
  update public.push_subscriptions set last_ok_at = now(), fail_count = 0 where id = any(p_ok);
  delete from public.push_subscriptions where id = any(p_gone);
$$;

revoke all on function public.push_config(), public.push_subs_json(uuid[]), public.push_build(text, bigint, uuid),
  public.push_reminder_batch(), public.push_mark(bigint[], bigint[]) from public, anon, authenticated;
grant execute on function public.push_config(), public.push_subs_json(uuid[]), public.push_build(text, bigint, uuid),
  public.push_reminder_batch(), public.push_mark(bigint[], bigint[]) to service_role;
revoke all on function public.save_push_subscription(text, text, text, text), public.remove_push_subscription(text), public.push_stats() from public, anon;
grant execute on function public.save_push_subscription(text, text, text, text), public.remove_push_subscription(text), public.push_stats() to authenticated;

-- ---------- Pemicu: kirim begitu ada kejadian (lewat pg_net, setelah transaksi selesai) ----------
create or replace function public.push_fire(p_kind text, p_ref bigint)
returns void language plpgsql security definer set search_path to '' as $$
declare v_secret text;
begin
  select decrypted_secret into v_secret from vault.decrypted_secrets where name = 'push_cron_secret';
  if v_secret is null then return; end if;
  perform net.http_post(
    url := 'https://lfnblavykfvktipgmwip.supabase.co/functions/v1/push',
    body := jsonb_build_object('type', p_kind, 'ref', p_ref),
    headers := jsonb_build_object('Content-Type', 'application/json', 'x-push-secret', v_secret),
    timeout_milliseconds := 20000);
exception when others then null; -- notifikasi tidak boleh menggagalkan transaksi utama
end $$;
revoke all on function public.push_fire(text, bigint) from public, anon, authenticated;

create or replace function public.trg_push_announcement()
returns trigger language plpgsql security definer set search_path to '' as $$
begin
  if new.status = 'published' and new.published_at is distinct from old.published_at then
    perform public.push_fire('announcement', new.id);
  end if;
  return null;
end $$;
drop trigger if exists push_announcement on public.announcements;
create trigger push_announcement after update on public.announcements
  for each row execute function public.trg_push_announcement();

create or replace function public.trg_push_hazard()
returns trigger language plpgsql security definer set search_path to '' as $$
begin
  if tg_op = 'INSERT' and new.severity = 'HIGH' then
    perform public.push_fire('hazard_new', new.id);
  elsif tg_op = 'UPDATE' and new.status is distinct from old.status then
    perform public.push_fire('hazard_status', new.id);
  end if;
  return null;
end $$;
drop trigger if exists push_hazard on public.hazard_reports;
create trigger push_hazard after insert or update of status on public.hazard_reports
  for each row execute function public.trg_push_hazard();

-- ---------- Jadwal pengingat: tiap jam menit ke-5 ----------
create or replace function public.push_cron_tick()
returns void language plpgsql security definer set search_path to '' as $$
begin perform public.push_fire('cron', 0); end $$;
revoke all on function public.push_cron_tick() from public, anon, authenticated;
select cron.unschedule(jobid) from cron.job where jobname = 'push-reminders';
select cron.schedule('push-reminders', '5 * * * *', 'select public.push_cron_tick()');
