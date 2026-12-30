// 등록 코드를 아는 사람만 백업 계정을 만들거나 비밀번호를 다시 정할 수 있다.
import { createClient } from "npm:@supabase/supabase-js@2";

const reply = (status: number, error?: string) =>
  new Response(JSON.stringify(error ? { error } : { ok: true }), {
    status,
    headers: { "Content-Type": "application/json" },
  });

Deno.serve(async (req) => {
  if (req.method !== "POST") return reply(405, "method");
  const body = await req.json().catch(() => null);
  const code = String(body?.code ?? "").toUpperCase().replace(/[^A-Z0-9]/g, "");
  const email = String(body?.email ?? "").trim().toLowerCase();
  const password = String(body?.password ?? "");
  if (!code || !/^[^@\s]+@[^@\s]+$/.test(email) || password.length < 8) return reply(400, "input");

  const digest = await crypto.subtle.digest("SHA-256", new TextEncoder().encode(code));
  const hash = [...new Uint8Array(digest)].map((b) => b.toString(16).padStart(2, "0")).join("");

  const db = createClient(Deno.env.get("SUPABASE_URL")!, Deno.env.get("SUPABASE_SERVICE_ROLE_KEY")!, {
    auth: { persistSession: false },
  });
  const found = await db.rpc("owner_for_code", { p_hash: hash });
  if (found.error) return reply(500, "server");
  const row = found.data?.[0];
  if (!row?.valid) return reply(403, "code");

  let userId: string | null = row.user_id;
  if (!userId) {
    const opened = await db.rpc("open_signup", { p_hash: hash });
    if (opened.error) return reply(500, "server");
    const made = await db.auth.admin.createUser({ email, password, email_confirm: true });
    if (made.data.user) {
      userId = made.data.user.id;
    } else {
      // 지난번에 계정만 만들어지고 연결이 끊긴 경우
      const list = await db.auth.admin.listUsers();
      userId = list.data.users.find((u) => u.email === email)?.id ?? null;
      if (!userId) return reply(500, "server");
    }
    const linked = await db.rpc("set_owner", { p_hash: hash, p_user: userId });
    if (linked.error) return reply(500, "server");
  }
  const updated = await db.auth.admin.updateUserById(userId, { email, password, email_confirm: true });
  return updated.error ? reply(500, "server") : reply(200);
});
