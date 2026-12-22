// AS 수리내역: 직원 로그인 · 계정 관리 (Supabase Edge Function "staff")
// 직원은 이니셜 + PIN 4자리로 로그인. 실제 비밀번호는 서버 비밀값(PIN_PEPPER)과 섞어서 만들기 때문에
// 앱을 거치지 않고 로그인 서버에 PIN을 대입해 보는 공격이 통하지 않고, 여기서 틀린 횟수를 세어 잠금.
import { createClient } from 'npm:@supabase/supabase-js@2';

const URL_ = Deno.env.get('SUPABASE_URL')!;
const SERVICE = Deno.env.get('SUPABASE_SERVICE_ROLE_KEY')!;
const ANON = Deno.env.get('SUPABASE_ANON_KEY')!;
const PEPPER = Deno.env.get('PIN_PEPPER')!;
const MAX_FAIL = 5;          // 이만큼 틀리면
const LOCK_MIN = 15;         // 이 시간(분) 동안 잠금

const admin = createClient(URL_, SERVICE, { auth: { persistSession: false, autoRefreshToken: false } });

const cors = {
  'Access-Control-Allow-Origin': '*',
  'Access-Control-Allow-Headers': 'authorization, x-client-info, apikey, content-type',
  'Access-Control-Allow-Methods': 'POST, OPTIONS',
};
const json = (body: unknown, status = 200) =>
  new Response(JSON.stringify(body), { status, headers: { ...cors, 'Content-Type': 'application/json' } });
const fail = (code: string, message: string, status = 400) => json({ error: code, message }, status);

// 관리자가 직원에게 줄 수 있는 권한 (업무 + 관리)
const PERMS = ['intake', 'repair', 'happy', 'pay', 'ship', 'import', 'export', 'delete', 'models', 'team', 'backup', 'hours', 'anytime'];
// 기사(tech)는 해피콜 · 입금 확인을 받을 수 없음
const TECH_NO = ['happy', 'pay'];
type Role = 'tech' | 'staff' | 'admin';
const roleOf = (v: unknown): Role => v === 'admin' ? 'admin' : v === 'staff' ? 'staff' : 'tech';
const cleanPerms = (v: unknown, role: Role) => role === 'admin' ? [] :
  Array.isArray(v) ? [...new Set((v as unknown[]).map(String).filter(p => PERMS.includes(p) && !(role === 'tech' && TECH_NO.includes(p))))] : [];
// 지금 있는 이니셜은 못 씀. 예전에 지운 직원의 이니셜은 경고만 (관리자가 확인하면 씀)
async function iniUsed(ini: string, okDeleted: unknown) {
  const { data: a } = await admin.from('staff').select('id').eq('ini', ini).maybeSingle();
  if (a) return fail('ini_taken', `${ini}는 이미 있는 이니셜이에요.`);
  if (okDeleted === true) return null;
  const { data: d } = await admin.from('deleted_ini').select('ini, deleted_at').eq('ini', ini).maybeSingle();
  if (d) return fail('ini_deleted', `${ini}는 예전에 지운 직원이 쓰던 이니셜이에요.`, 409);
  return null;
}
const DAY_KO = ['', '월', '화', '수', '목', '금', '토', '일'];

async function hoursText() {
  const { data } = await admin.from('app_settings').select('value').eq('key', 'hours').maybeSingle();
  const h = data?.value || { start: '08:25', end: '17:35', days: [1, 2, 3, 4, 5] };
  const days = [...h.days].sort().join(',') === '1,2,3,4,5' ? '평일' : h.days.map((d: number) => DAY_KO[d]).join('·');
  return `${days} ${h.start} ~ ${h.end} (휴일 빼고)`;
}

const normIni = (v: unknown) => String(v ?? '').toUpperCase().replace(/\s+/g, '').slice(0, 6);
const validIni = (v: string) => /^[A-Z0-9가-힣]{1,6}$/.test(v);
const validPin = (v: unknown) => /^\d{4}$/.test(String(v ?? ''));

async function passwordFor(userId: string, pin: string) {
  const key = await crypto.subtle.importKey('raw', new TextEncoder().encode(PEPPER), { name: 'HMAC', hash: 'SHA-256' }, false, ['sign']);
  const sig = await crypto.subtle.sign('HMAC', key, new TextEncoder().encode(`${userId}:${pin}`));
  return [...new Uint8Array(sig)].map(b => b.toString(16).padStart(2, '0')).join('');
}

// 활동 기록 남기기 (실패해도 로그인 · 관리 작업은 그대로 진행)
let reqIp: string | null = null;
async function logAct(actor: string | null, actorId: string | null, action: string,
  targetId: string | null = null, target: string | null = null, detail: Record<string, unknown> = {}) {
  const { error } = await admin.from('activity_log').insert({ actor, actor_id: actorId, action, target_id: targetId, target, detail, ip: reqIp });
  if (error) console.error('activity_log', error.message);
}

async function staffCount() {
  const { count, error } = await admin.from('staff').select('id', { count: 'exact', head: true });
  if (error) throw error;
  return count ?? 0;
}

async function createStaff(ini: string, pin: string, role: Role, perms: string[] = [], okDeleted: unknown = false) {
  const used = await iniUsed(ini, okDeleted);
  if (used) return used;
  const email = `${crypto.randomUUID()}@staff.as-repair.app`;
  const tmp = crypto.randomUUID() + crypto.randomUUID();
  const { data, error } = await admin.auth.admin.createUser({ email, password: tmp, email_confirm: true });
  if (error || !data.user) return fail('create_failed', '계정을 만들지 못했어요.', 500);
  const uid = data.user.id;
  const { error: e2 } = await admin.auth.admin.updateUserById(uid, { password: await passwordFor(uid, pin) });
  const { error: e3 } = await admin.from('staff').insert({ id: uid, ini, role, perms });
  if (e2 || e3) { await admin.auth.admin.deleteUser(uid); return fail('create_failed', '계정을 만들지 못했어요.', 500); }
  return json({ ok: true, id: uid, ini, role, perms });
}

async function login(iniRaw: unknown, pin: unknown) {
  const ini = normIni(iniRaw);
  const wrong = () => fail('wrong', '이니셜이나 비밀번호가 맞지 않아요.', 401);
  if (!validIni(ini) || !validPin(pin)) return wrong();
  const { data: s } = await admin.from('staff').select('*').eq('ini', ini).maybeSingle();
  if (!s) { await logAct(ini, null, 'login_fail', null, null, { reason: 'unknown_ini' }); return wrong(); }
  if (!s.active) {
    await logAct(s.ini, s.id, 'login_fail', s.id, s.ini, { reason: 'blocked' });
    return fail('blocked', '사용이 막힌 계정이에요. 관리자에게 물어봐 주세요.', 403);
  }
  if (s.locked_until && new Date(s.locked_until) > new Date()) {
    const min = Math.ceil((new Date(s.locked_until).getTime() - Date.now()) / 60000);
    await logAct(s.ini, s.id, 'login_fail', s.id, s.ini, { reason: 'locked' });
    return fail('locked', `비밀번호를 여러 번 틀려서 잠겼어요. ${min}분 뒤에 다시 해 주세요.`, 423);
  }
  const { data: u } = await admin.auth.admin.getUserById(s.id);
  const email = u?.user?.email;
  const client = createClient(URL_, ANON, { auth: { persistSession: false, autoRefreshToken: false } });
  const { data, error } = email
    ? await client.auth.signInWithPassword({ email, password: await passwordFor(s.id, String(pin)) })
    : { data: null, error: new Error('no email') };
  if (error || !data?.session) {
    const n = (s.failed_count ?? 0) + 1;
    const lock = n >= MAX_FAIL;
    await admin.from('staff').update({
      failed_count: lock ? 0 : n,
      locked_until: lock ? new Date(Date.now() + LOCK_MIN * 60000).toISOString() : s.locked_until,
    }).eq('id', s.id);
    await logAct(s.ini, s.id, lock ? 'login_locked' : 'login_fail', s.id, s.ini, { reason: 'wrong_pin', count: lock ? MAX_FAIL : n });
    if (lock) return fail('locked', `비밀번호를 ${MAX_FAIL}번 틀려서 ${LOCK_MIN}분 동안 잠겼어요.`, 423);
    return fail('wrong', `이니셜이나 비밀번호가 맞지 않아요. (${MAX_FAIL - n}번 더 틀리면 잠겨요)`, 401);
  }
  await admin.from('staff').update({ failed_count: 0, locked_until: null }).eq('id', s.id);
  // 사용 시간이 아니면 로그인시키지 않음 (전체 관리자 · '시간 제한 없음' 권한은 언제나)
  const { data: ok } = await admin.rpc('can_use', { p_uid: s.id });
  if (!ok) {
    await client.auth.signOut().catch(() => {});
    await logAct(s.ini, s.id, 'login_fail', s.id, s.ini, { reason: 'closed' });
    return fail('closed', `지금은 앱을 쓸 수 없는 시간이에요. 사용 시간: ${await hoursText()}`, 403);
  }
  await admin.from('staff').update({ last_login_at: new Date().toISOString() }).eq('id', s.id);
  await logAct(s.ini, s.id, 'login', s.id, s.ini);
  const { access_token, refresh_token, expires_at } = data.session;
  return json({ ok: true, session: { access_token, refresh_token, expires_at }, me: { id: s.id, ini: s.ini, role: s.role, perms: s.perms || [] } });
}

// 관리자인지 확인 (Authorization: Bearer <로그인 토큰>)
async function requireAdmin(req: Request) {
  const token = (req.headers.get('Authorization') || '').replace(/^Bearer\s+/i, '');
  if (!token) return null;
  const { data } = await admin.auth.getUser(token);
  if (!data?.user) return null;
  const { data: s } = await admin.from('staff').select('*').eq('id', data.user.id).maybeSingle();
  return s && s.active && s.role === 'admin' ? s : null;
}

async function adminCount() {
  const { count } = await admin.from('staff').select('id', { count: 'exact', head: true }).eq('role', 'admin').eq('active', true);
  return count ?? 0;
}

Deno.serve(async req => {
  if (req.method === 'OPTIONS') return new Response('ok', { headers: cors });
  if (req.method !== 'POST') return fail('method', 'POST only', 405);
  let body: Record<string, unknown> = {};
  reqIp = (req.headers.get('x-forwarded-for') || req.headers.get('x-real-ip') || '').split(',')[0].trim() || null;
  try { body = await req.json(); } catch { return fail('bad_json', '요청이 잘못됐어요.'); }
  try {
    switch (body.action) {
      // 첫 관리자가 있는지 (없으면 앱이 "첫 관리자 만들기" 화면을 보여 줌)
      case 'status':
        return json({ ok: true, hasStaff: (await staffCount()) > 0 });

      // 직원이 한 명도 없을 때만: 첫 관리자 만들기
      case 'bootstrap': {
        if ((await staffCount()) > 0) return fail('exists', '이미 관리자가 있어요. 관리자에게 계정을 받아 주세요.', 409);
        const ini = normIni(body.ini);
        if (!validIni(ini)) return fail('bad_ini', '이니셜은 영문·숫자·한글 6자까지예요.');
        if (!validPin(body.pin)) return fail('bad_pin', '비밀번호는 숫자 4자리예요.');
        const r = await createStaff(ini, String(body.pin), 'admin');
        if (r.status !== 200) return r;
        return login(ini, body.pin);
      }

      case 'login':
        return login(body.ini, body.pin);
    }

    // ── 여기부터 관리자만 ──
    const me = await requireAdmin(req);
    if (!me) return fail('not_admin', '관리자만 할 수 있어요.', 403);
    const id = String(body.id ?? '');
    const { data: target } = id ? await admin.from('staff').select('*').eq('id', id).maybeSingle() : { data: null };

    switch (body.action) {
      case 'list': {
        const { data } = await admin.from('staff').select('id, ini, role, perms, active, last_login_at, locked_until, created_at').order('created_at');
        return json({ ok: true, staff: data });
      }
      case 'create': {
        const ini = normIni(body.ini);
        if (!validIni(ini)) return fail('bad_ini', '이니셜은 영문·숫자·한글 6자까지예요.');
        if (!validPin(body.pin)) return fail('bad_pin', '비밀번호는 숫자 4자리예요.');
        const role = roleOf(body.role);
        const perms = cleanPerms(body.perms, role);
        const r = await createStaff(ini, String(body.pin), role, perms, body.okDeleted);
        if (r.status === 200) await logAct(me.ini, me.id, 'staff_create', null, ini, { role, perms });
        return r;
      }
      case 'reset_pin': {
        if (!target) return fail('no_staff', '직원을 찾을 수 없어요.', 404);
        if (!validPin(body.pin)) return fail('bad_pin', '비밀번호는 숫자 4자리예요.');
        await admin.auth.admin.updateUserById(target.id, { password: await passwordFor(target.id, String(body.pin)) });
        await admin.from('staff').update({ failed_count: 0, locked_until: null }).eq('id', target.id);
        await logAct(me.ini, me.id, 'staff_pin_reset', target.id, target.ini);
        return json({ ok: true });
      }
      case 'set_active': {
        if (!target) return fail('no_staff', '직원을 찾을 수 없어요.', 404);
        const active = !!body.active;
        if (!active && target.id === me.id) return fail('self', '내 계정은 막을 수 없어요.');
        if (!active && target.role === 'admin' && (await adminCount()) <= 1) return fail('last_admin', '마지막 관리자는 막을 수 없어요.');
        // 막으면 그 계정으로 로그인된 기기들도 바로 못 쓰게 함
        await admin.auth.admin.updateUserById(target.id, { ban_duration: active ? 'none' : '876000h' });
        await admin.from('staff').update({ active, failed_count: 0, locked_until: null }).eq('id', target.id);
        await logAct(me.ini, me.id, active ? 'staff_unblock' : 'staff_block', target.id, target.ini);
        return json({ ok: true });
      }
      case 'set_role': {
        if (!target) return fail('no_staff', '직원을 찾을 수 없어요.', 404);
        const role = roleOf(body.role);
        if (target.id === me.id && role !== 'admin') return fail('self', '내 계정은 관리자에서 바꿀 수 없어요.');
        if (role !== 'admin' && target.role === 'admin' && (await adminCount()) <= 1) return fail('last_admin', '관리자가 한 명은 있어야 해요.');
        const perms = cleanPerms(Array.isArray(body.perms) ? body.perms : target.perms, role);
        await admin.from('staff').update({ role, perms }).eq('id', target.id);
        await logAct(me.ini, me.id, 'staff_role', target.id, target.ini, { changes: { role: [target.role, role], perms: [target.perms || [], perms] } });
        return json({ ok: true, role, perms });
      }
      case 'rename': {
        if (!target) return fail('no_staff', '직원을 찾을 수 없어요.', 404);
        const ini = normIni(body.ini);
        if (!validIni(ini)) return fail('bad_ini', '이니셜은 영문·숫자·한글 6자까지예요.');
        if (ini === target.ini) return json({ ok: true, changed: 0 });
        const used = await iniUsed(ini, body.okDeleted);
        if (used) return used;
        const { data: n, error } = await admin.rpc('rename_tech', { p_old: target.ini, p_new: ini, p_id: target.id, p_by: me.ini });
        if (error) throw error;
        await logAct(me.ini, me.id, 'staff_rename', target.id, ini, { changes: { ini: [target.ini, ini] }, count: n });
        return json({ ok: true, changed: n });
      }
      case 'set_perms': {
        if (!target) return fail('no_staff', '직원을 찾을 수 없어요.', 404);
        const perms = cleanPerms(body.perms, roleOf(target.role));
        await admin.from('staff').update({ perms }).eq('id', target.id);
        await logAct(me.ini, me.id, 'staff_perms', target.id, target.ini, { changes: { perms: [target.perms || [], perms] } });
        return json({ ok: true, perms });
      }
      // 직원 지우기 (퇴사): 로그인 계정과 직원 목록에서 지움. 수리 · 활동 기록의 이니셜은 그대로 남음
      case 'delete': {
        if (!target) return fail('no_staff', '직원을 찾을 수 없어요.', 404);
        if (target.id === me.id) return fail('self', '내 계정은 지울 수 없어요.');
        if (target.role === 'admin' && target.active && (await adminCount()) <= 1) return fail('last_admin', '마지막 관리자는 지울 수 없어요.');
        if (normIni(body.confirm) !== target.ini) return fail('confirm', '이니셜이 맞지 않아 지우지 않았어요.');
        const { error: e1 } = await admin.from('deleted_ini').upsert({ ini: target.ini, deleted_by: me.ini });
        if (e1) throw e1;
        const { error: e2 } = await admin.auth.admin.deleteUser(target.id);   // 직원 목록(staff)도 함께 지워짐
        if (e2) throw e2;
        await logAct(me.ini, me.id, 'staff_delete', target.id, target.ini, { role: target.role });
        return json({ ok: true });
      }
      case 'unlock': {
        if (!target) return fail('no_staff', '직원을 찾을 수 없어요.', 404);
        await admin.from('staff').update({ failed_count: 0, locked_until: null }).eq('id', target.id);
        await logAct(me.ini, me.id, 'staff_unlock', target.id, target.ini);
        return json({ ok: true });
      }
    }
    return fail('bad_action', '알 수 없는 요청이에요.');
  } catch (e) {
    console.error(e);
    return fail('server', '서버에서 문제가 생겼어요. 잠시 뒤 다시 해 주세요.', 500);
  }
});
