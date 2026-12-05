// =====================================================
// EDGE FUNCTION: admin-users
// Kelola akun (hanya Administrator aktif).
// Kunci service role hanya ada di sini, tidak pernah di halaman web.
// =====================================================
import { createClient } from "npm:@supabase/supabase-js@2";

const CORS = {
  "Access-Control-Allow-Origin": "*",
  "Access-Control-Allow-Headers": "authorization, x-client-info, apikey, content-type",
  "Access-Control-Allow-Methods": "POST, OPTIONS",
};

const EMAIL_DOMAIN = "pt-ai.local";
const ROLES = ["admin", "hse", "employee"];
const BAN_FOREVER = "876000h"; // ~100 tahun

function json(body: unknown, status = 200) {
  return new Response(JSON.stringify(body), {
    status,
    headers: { ...CORS, "Content-Type": "application/json" },
  });
}

function fail(message: string, status = 400) {
  return json({ ok: false, error: message }, status);
}

function nikToEmail(nik: string) {
  return `${nik.trim().toLowerCase()}@${EMAIL_DOMAIN}`;
}

function validPassword(pw: unknown): pw is string {
  return typeof pw === "string" && pw.length >= 8 && pw.length <= 72;
}

Deno.serve(async (req) => {
  if (req.method === "OPTIONS") return new Response("ok", { headers: CORS });
  if (req.method !== "POST") return fail("Metode tidak diizinkan.", 405);

  const url = Deno.env.get("SUPABASE_URL")!;
  const serviceKey = Deno.env.get("SUPABASE_SERVICE_ROLE_KEY")!;
  const admin = createClient(url, serviceKey, {
    auth: { persistSession: false, autoRefreshToken: false },
  });

  // ---------- 1. Pastikan pemanggil adalah Administrator aktif ----------
  const token = (req.headers.get("Authorization") ?? "").replace(/^Bearer\s+/i, "");
  if (!token) return fail("Sesi tidak ditemukan. Silakan login ulang.", 401);

  const { data: userData, error: userErr } = await admin.auth.getUser(token);
  if (userErr || !userData?.user) return fail("Sesi tidak valid. Silakan login ulang.", 401);
  const callerId = userData.user.id;

  const { data: caller } = await admin
    .from("profiles")
    .select("id, nik, role, is_active")
    .eq("id", callerId)
    .maybeSingle();

  if (!caller || !caller.is_active || caller.role !== "admin") {
    return fail("Hanya Administrator yang boleh mengelola akun.", 403);
  }

  let body: Record<string, unknown>;
  try {
    body = await req.json();
  } catch {
    return fail("Format permintaan tidak valid.");
  }

  const action = String(body.action ?? "");

  const log = (aksi: string, entityId: string, detail: Record<string, unknown> = {}) =>
    admin.from("audit_logs").insert({
      actor_id: callerId,
      actor_nik: caller.nik,
      action: aksi,
      entity: "akun",
      entity_id: entityId,
      detail,
    });

  // ---------- 2. Jalankan aksi ----------
  try {
    // ===== BUAT AKUN =====
    if (action === "create") {
      const nik = String(body.nik ?? "").trim();
      const fullName = String(body.full_name ?? "").trim();
      const role = String(body.role ?? "");
      const employeeId = body.employee_id ? Number(body.employee_id) : null;
      const password = body.password;

      if (!/^[A-Za-z0-9._-]{3,30}$/.test(nik)) {
        return fail("NIK hanya boleh huruf, angka, titik, strip, atau garis bawah (3–30 karakter).");
      }
      if (!fullName) return fail("Nama wajib diisi.");
      if (!ROLES.includes(role)) return fail("Peran tidak dikenal.");
      if (role === "employee" && !employeeId) {
        return fail("Akun Employee wajib ditautkan ke data karyawan.");
      }
      if (!validPassword(password)) return fail("Password sementara minimal 8 karakter.");

      const { data: dupe } = await admin.from("profiles").select("id").eq("nik", nik).maybeSingle();
      if (dupe) return fail(`NIK ${nik} sudah punya akun.`);

      if (employeeId) {
        const { data: emp } = await admin.from("employees").select("id").eq("id", employeeId).maybeSingle();
        if (!emp) return fail("Data karyawan tidak ditemukan.");
        const { data: used } = await admin.from("profiles").select("nik").eq("employee_id", employeeId).maybeSingle();
        if (used) return fail(`Data karyawan ini sudah ditautkan ke akun ${used.nik}.`);
      }

      const { data: created, error: createErr } = await admin.auth.admin.createUser({
        email: nikToEmail(nik),
        password,
        email_confirm: true,
        user_metadata: { nik },
      });
      if (createErr || !created?.user) {
        return fail("Akun gagal dibuat: " + (createErr?.message ?? "tidak diketahui"));
      }

      const { error: profErr } = await admin.from("profiles").insert({
        id: created.user.id,
        nik,
        full_name: fullName,
        role,
        employee_id: employeeId,
        must_change_password: true,
      });
      if (profErr) {
        await admin.auth.admin.deleteUser(created.user.id); // batalkan agar tidak ada akun yatim
        return fail("Profil akun gagal disimpan: " + profErr.message);
      }

      await log("buat_akun", created.user.id, { nik, role });
      return json({ ok: true, id: created.user.id });
    }

    // Aksi lain butuh user_id target
    const userId = String(body.user_id ?? "");
    const { data: target } = await admin
      .from("profiles")
      .select("id, nik, role, is_active, employee_id")
      .eq("id", userId)
      .maybeSingle();
    if (!target) return fail("Akun tidak ditemukan.", 404);

    // ===== RESET PASSWORD =====
    if (action === "reset_password") {
      const password = body.password;
      if (!validPassword(password)) return fail("Password sementara minimal 8 karakter.");

      const { error } = await admin.auth.admin.updateUserById(userId, { password });
      if (error) return fail("Reset password gagal: " + error.message);

      // Trigger database menandai "sudah ganti" saat password berubah; reset oleh Admin = wajib ganti lagi
      await admin.from("profiles").update({ must_change_password: true }).eq("id", userId);
      await log("reset_password", userId, { nik: target.nik });
      return json({ ok: true });
    }

    // ===== AKTIF / NONAKTIF =====
    if (action === "set_active") {
      const active = body.active === true;
      if (userId === callerId && !active) return fail("Anda tidak bisa menonaktifkan akun sendiri.");

      const { error } = await admin.auth.admin.updateUserById(userId, {
        ban_duration: active ? "none" : BAN_FOREVER,
      });
      if (error) return fail("Status akun gagal diubah: " + error.message);

      await admin.from("profiles").update({ is_active: active }).eq("id", userId);
      await log(active ? "aktifkan_akun" : "nonaktifkan_akun", userId, { nik: target.nik });
      return json({ ok: true });
    }

    // ===== UBAH PERAN / NAMA / TAUTAN KARYAWAN =====
    if (action === "update") {
      const changes: Record<string, unknown> = {};

      if (body.full_name !== undefined) {
        const fullName = String(body.full_name).trim();
        if (!fullName) return fail("Nama wajib diisi.");
        changes.full_name = fullName;
      }
      if (body.role !== undefined) {
        const role = String(body.role);
        if (!ROLES.includes(role)) return fail("Peran tidak dikenal.");
        if (userId === callerId && role !== "admin") {
          return fail("Anda tidak bisa mencabut peran Administrator dari akun sendiri.");
        }
        changes.role = role;
      }
      if (body.employee_id !== undefined) {
        const employeeId = body.employee_id ? Number(body.employee_id) : null;
        if (employeeId) {
          const { data: used } = await admin
            .from("profiles").select("id, nik").eq("employee_id", employeeId).maybeSingle();
          if (used && used.id !== userId) return fail(`Data karyawan ini sudah ditautkan ke akun ${used.nik}.`);
        }
        changes.employee_id = employeeId;
      }

      const finalRole = (changes.role ?? target.role) as string;
      const finalEmp = changes.employee_id !== undefined ? changes.employee_id : target.employee_id;
      if (finalRole === "employee" && !finalEmp) {
        return fail("Akun Employee wajib ditautkan ke data karyawan.");
      }
      if (Object.keys(changes).length === 0) return fail("Tidak ada perubahan.");

      const { error } = await admin.from("profiles").update(changes).eq("id", userId);
      if (error) return fail("Perubahan gagal disimpan: " + error.message);

      await log("ubah_akun", userId, { nik: target.nik, ...changes });
      return json({ ok: true });
    }

    return fail("Aksi tidak dikenal.");
  } catch (e) {
    console.error(e);
    return fail("Terjadi kesalahan di server.", 500);
  }
});
