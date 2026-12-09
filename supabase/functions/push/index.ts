// Edge Function "push": mengirim notifikasi ke HP.
// Dipanggil oleh database (pemicu & jadwal, dengan header x-push-secret) atau oleh pengguna (type "test", dengan login).
import { createClient } from "npm:@supabase/supabase-js@2";
import { send, vapidKey } from "./webpush.js";

const admin = createClient(Deno.env.get("SUPABASE_URL")!, Deno.env.get("SUPABASE_SERVICE_ROLE_KEY")!, {
  auth: { persistSession: false, autoRefreshToken: false },
});
const CORS = {
  "Access-Control-Allow-Origin": "*",
  "Access-Control-Allow-Headers": "authorization, x-client-info, apikey, content-type",
  "Access-Control-Allow-Methods": "POST, OPTIONS",
};
const json = (o: unknown, status = 200) =>
  new Response(JSON.stringify(o), { status, headers: { ...CORS, "Content-Type": "application/json" } });
const SUBJECT = "https://fitraa976-ctrl.github.io/pt-ai-communication-system/";
const EVENTS = ["announcement", "hazard_new", "hazard_status", "cron"];

let cfg: Record<string, string> | null = null;
let key: CryptoKey | null = null;
async function config() {
  if (!cfg) {
    const { data, error } = await admin.rpc("push_config");
    if (error || !data?.push_vapid_private) throw new Error("Konfigurasi notifikasi belum lengkap.");
    cfg = data;
    key = await vapidKey(data.push_vapid_public, data.push_vapid_private);
  }
  return cfg!;
}

Deno.serve(async (req) => {
  if (req.method === "OPTIONS") return new Response(null, { headers: CORS });
  if (req.method !== "POST") return json({ error: "Metode tidak didukung." }, 405);
  try {
    const c = await config();
    const body = await req.json().catch(() => ({}));
    let messages: any[] = [];

    const secret = req.headers.get("x-push-secret");
    if (secret !== null) {
      if (secret !== c.push_cron_secret) return json({ error: "Tidak diizinkan." }, 403);
      if (!EVENTS.includes(body.type)) return json({ error: "Jenis tidak dikenal." }, 400);
      const { data, error } = body.type === "cron"
        ? await admin.rpc("push_reminder_batch")
        : await admin.rpc("push_build", { p_kind: body.type, p_ref: Number(body.ref) || 0 });
      if (error) throw error;
      messages = data || [];
    } else if (body.type === "test") {
      const token = (req.headers.get("Authorization") || "").replace(/^Bearer\s+/i, "");
      const { data: u } = await admin.auth.getUser(token);
      if (!u?.user) return json({ error: "Silakan login ulang." }, 401);
      const { data, error } = await admin.rpc("push_build", { p_kind: "test", p_ref: 0, p_caller: u.user.id });
      if (error) throw error;
      messages = data || [];
    } else {
      return json({ error: "Tidak diizinkan." }, 403);
    }

    const ok: number[] = [], gone: number[] = [];
    let failed = 0;
    const jobs: (() => Promise<void>)[] = [];
    for (const m of messages) {
      const muster = String(m.title || "").startsWith("APEL DARURAT");
      const opts = {
        key: key!, publicKey: c.push_vapid_public, subject: SUBJECT,
        urgency: m.urgency === "high" ? "high" : "normal",
        ttl: muster ? 3600 : 86400, // apel darurat basi setelah 1 jam; lainnya ditahan 24 jam sampai HP dapat sinyal
        topic: m.tag,
      };
      const payload = { title: m.title, body: m.body, url: m.url || "", tag: m.tag, sticky: !!m.sticky };
      for (const s of m.subs || []) {
        jobs.push(async () => {
          const r = await send(s, payload, opts);
          if (r === "ok") ok.push(s.id);
          else if (r === "gone") gone.push(s.id);
          else failed++;
        });
      }
    }
    for (let i = 0; i < jobs.length; i += 25) await Promise.all(jobs.slice(i, i + 25).map((j) => j()));
    if (ok.length || gone.length) await admin.rpc("push_mark", { p_ok: ok, p_gone: gone });
    return json({ sent: ok.length, failed, removed: gone.length });
  } catch (e) {
    return json({ error: String((e as Error)?.message || e) }, 500);
  }
});
