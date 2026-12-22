// 서버(Supabase) 연결: 로그인 · 불러오기 · 저장 · 실시간 반영
// 기록은 서버에 저장하고, 이 기기(IndexedDB)에는 사본만 둠 → 인터넷이 잠깐 끊겨도 보고 쓸 수 있음.
// 같은 제품을 두 사람이 동시에 고치면 버전 번호로 알아채서, 서로 다른 칸은 합치고 같은 칸은 먼저 저장한 쪽을 남김.
const SB_URL = 'https://llwcprfwyrtftwgrvsaa.supabase.co';
const SB_KEY = 'sb_publishable_-i2MpO8oABDLikGhmA0prg_VT4Dj21v';

const Cloud = (() => {
  const sb = window.supabase.createClient(SB_URL, SB_KEY, {
    auth: { persistSession: true, autoRefreshToken: true, storageKey: 'as-auth', detectSessionInUrl: false },
  });
  const ME_KEY = 'as-me';
  const SYNC_KEY = 'as-sync';
  let me = null;
  try { me = JSON.parse(localStorage.getItem(ME_KEY) || 'null'); } catch {}

  // 서버가 가진 마지막 내용 (충돌 때 "내가 바꾼 칸"을 알아내는 기준)
  const base = new Map();       // id → JSON 문자열
  const pushing = new Map();    // id → { promise, again }
  let online = navigator.onLine;
  let channel = null;
  const listeners = { change: [], status: [], conflict: [], signedOut: [], closed: [] };
  const hooks = {};   // app.js가 채움: cur() = 지금 작성 중인 제품
  const emit = (ev, ...a) => listeners[ev].forEach(f => { try { f(...a); } catch (e) { console.error(e); } });

  const isNetErr = e => !e || e instanceof TypeError || /fetch|network|Failed to fetch|Load failed|timeout/i.test(String(e.message || e));
  // 서버로 보내는 모양: 화면용 칸(_v 등)은 빼고
  const clean = it => { const o = { ...it }; delete o._v; return o; };
  const sameJSON = (a, b) => JSON.stringify(a ?? null) === JSON.stringify(b ?? null);

  // ───────── 로그인 ─────────
  async function fn(action, body = {}) {
    const { data } = await sb.auth.getSession();
    const token = data.session?.access_token;
    const res = await fetch(`${SB_URL}/functions/v1/staff`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json', apikey: SB_KEY, ...(token ? { Authorization: `Bearer ${token}` } : {}) },
      body: JSON.stringify({ action, ...body }),
    });
    let json = {};
    try { json = await res.json(); } catch {}
    if (!res.ok || json.error) { const e = new Error(json.message || '서버에서 문제가 생겼어요.'); e.code = json.error; throw e; }
    return json;
  }
  function setMe(m) { me = m; if (m) localStorage.setItem(ME_KEY, JSON.stringify(m)); else localStorage.removeItem(ME_KEY); }

  async function signIn(action, ini, pin) {
    const r = await fn(action, { ini, pin });
    const { error } = await sb.auth.setSession({ access_token: r.session.access_token, refresh_token: r.session.refresh_token });
    if (error) throw error;
    setMe(r.me);
    return r.me;
  }
  const login = (ini, pin) => signIn('login', ini, pin);
  const bootstrap = (ini, pin) => signIn('bootstrap', ini, pin);
  async function hasSession() { const { data } = await sb.auth.getSession(); return !!data.session && !!me; }

  async function signOut() {
    stop();
    try { await sb.auth.signOut({ scope: 'local' }); } catch {}
    setMe(null);
    status = null;
    localStorage.removeItem(STATUS_KEY);
    localStorage.removeItem(SYNC_KEY);
    base.clear();
  }

  // 서버에서 내 계정 상태 확인 (막힌 계정이면 false → 로그아웃)
  // 사용 시간 정보(기본 시간 · 휴일 · 추가 허용)도 같이 받아 이 기기에 둠 → 인터넷이 없어도 잠금 판단
  const STATUS_KEY = 'as-status';
  let status = null;
  try { status = JSON.parse(localStorage.getItem(STATUS_KEY) || 'null'); } catch {}
  async function refreshMe() {
    const { data: u, error: ue } = await sb.auth.getUser();
    if (ue && (isNetErr(ue) || ue.status === 0 || !ue.status || ue.status >= 500)) throw ue;   // 인터넷이 끊긴 건 로그아웃 사유가 아님
    if (!u?.user) return false;
    const { data, error } = await sb.rpc('my_status');
    if (error) throw error;
    if (!data || !data.active) return false;
    setMe({ id: data.id, ini: data.ini, role: data.role, perms: data.perms || [] });
    status = { ...data, fetchedAt: Date.now(), skew: Date.parse(data.now) - Date.now() };
    localStorage.setItem(STATUS_KEY, JSON.stringify(status));
    return status;
  }

  sb.auth.onAuthStateChange((ev) => {
    if (ev === 'SIGNED_OUT' && me) { stop(); setMe(null); emit('signedOut'); }
  });

  // ───────── 상태 표시 ─────────
  async function pendingCount() { return (await DB.outbox.all()).length; }
  async function setOnline(v) { online = v; emit('status', { online, pending: await pendingCount() }); }

  // ───────── 불러오기 ─────────
  async function pullTable(table, since) {
    const rows = [];
    for (let from = 0; ; from += 1000) {
      let q = sb.from(table).select('*').order('updated_at').range(from, from + 999);
      if (since) q = q.gt('updated_at', since);
      const { data, error } = await q;
      if (error) throw error;
      rows.push(...data);
      if (data.length < 1000) break;
    }
    return rows;
  }

  // 서버에서 바뀐 것만 받아서 state에 반영. 처음이면 전부 받음
  async function pull(state) {
    const sync = JSON.parse(localStorage.getItem(SYNC_KEY) || '{}');
    const full = sync.user !== me?.id || !sync.since;
    // 시계 차이를 감안해 조금 겹쳐서 받음
    const since = full ? null : new Date(new Date(sync.since).getTime() - 60000).toISOString();
    const [items, batches, settings] = await Promise.all([pullTable('items', since), pullTable('batches', since), pullTable('app_settings', null)]);
    const pend = new Set((await DB.outbox.all()).map(o => o.id));
    let maxTs = sync.since || '';
    const upItems = [], delItems = [];
    if (full) {
      // 처음 받을 때: 서버에 없는 사본은 지움 (보내지 못한 기록은 빼고)
      const server = new Set(items.map(r => r.id));
      state.items.filter(it => !server.has(it.id) && !pend.has(it.id) && it._v).forEach(it => delItems.push(it.id));
    }
    for (const r of items) {
      if (r.updated_at > maxTs) maxTs = r.updated_at;
      if (r.deleted_at) { delItems.push(r.id); continue; }
      const local = state.items.find(x => x.id === r.id);
      if (pend.has(r.id) && local) { base.set(r.id, JSON.stringify(r.data)); continue; } // 보낼 게 남아 있으면 그때 합침
      if (local && (local._v || 0) >= r.version) { base.set(r.id, JSON.stringify(clean(local))); continue; }
      const it = { ...r.data, _v: r.version };
      base.set(r.id, JSON.stringify(r.data));
      upItems.push(it);
    }
    const upBatches = [], delBatches = [];
    for (const r of batches) {
      if (r.updated_at > maxTs) maxTs = r.updated_at;
      if (r.deleted_at) delBatches.push(r.id); else upBatches.push({ ...r.data, _v: r.version });
    }
    // state에 반영
    const delSet = new Set(delItems);
    const upMap = new Map(upItems.map(x => [x.id, x]));
    state.items = state.items.filter(x => !delSet.has(x.id)).map(x => upMap.get(x.id) || x);
    const have = new Set(state.items.map(x => x.id));
    upItems.forEach(x => { if (!have.has(x.id)) state.items.push(x); });
    const delB = new Set(delBatches), upB = new Map(upBatches.map(b => [b.id, b]));
    if (full) { const sb_ = new Set(batches.map(b => b.id)); state.batches = state.batches.filter(b => sb_.has(b.id) || !b._v); }
    state.batches = state.batches.filter(b => !delB.has(b.id)).map(b => upB.get(b.id) || b);
    const haveB = new Set(state.batches.map(b => b.id));
    upBatches.forEach(b => { if (!haveB.has(b.id)) state.batches.push(b); });
    const models = settings.find(s => s.key === 'models');
    // 사본 저장
    if (upItems.length) await DB.items.putMany(upItems);
    if (delItems.length) await DB.items.removeMany(delItems);
    if (upBatches.length) await DB.batches.putMany(upBatches);
    if (delBatches.length) await DB.batches.removeMany(delBatches);
    localStorage.setItem(SYNC_KEY, JSON.stringify({ user: me?.id, since: maxTs || new Date(0).toISOString() }));
    return { models: models ? models.value : null, changed: upItems.length + delItems.length + upBatches.length + delBatches.length };
  }

  // ───────── 저장 ─────────
  // 같은 제품은 한 번에 하나씩 보냄 (자동 저장이 겹쳐도 내 것끼리 충돌하지 않게)
  function pushItem(state, id) {
    let p = pushing.get(id);
    if (p) { p.again = true; return p.promise; }
    p = { again: false };
    p.promise = (async () => {
      let r;
      try {
        do { p.again = false; r = await pushOnce(state, id); } while (p.again && r?.status !== 'deleted');
      } finally { pushing.delete(id); }
      return r;
    })();
    pushing.set(id, p);
    return p.promise;
  }

  async function pushOnce(state, id) {
    const it = state.items.find(x => x.id === id);
    if (!it) return null;
    const data = clean(it);
    const v = it._v || 0;
    await DB.outbox.put({ id, kind: 'item', at: Date.now() });
    let res;
    try {
      const { data: r, error } = await sb.rpc('save_item', { p_id: id, p_data: data, p_base: v });
      if (error) throw error;
      res = r;
    } catch (e) {
      if (isNetErr(e)) { setOnline(false); return { status: 'queued' }; }
      if (/closed/.test(e.message || '')) { emit('closed'); return { status: 'queued' }; }
      // 해피콜 · 입금 확인 · 출고 권한 없이 그 칸을 바꾸려 하면 서버가 거절함 → 서버에 있던 내용으로 되돌림
      if (/no_pay|no_happy|no_ship/.test(e.message || '')) {
        await DB.outbox.remove(id);
        try { const srv = JSON.parse(base.get(id) || 'null'); if (srv) replaceLocal(state, id, { ...srv, _v: v }); } catch {}
        emit('change', { type: 'resync' });
        return { status: 'denied' };
      }
      throw e;
    }
    if (!online) setOnline(true);
    if (res.status === 'ok') {
      setVersion(state, id, res.version);
      base.set(id, JSON.stringify(data));
      await DB.outbox.remove(id);
      emit('status', { online: true, pending: await pendingCount() });
      return res;
    }
    if (res.status === 'deleted') {
      await DB.outbox.remove(id);
      emit('change', { type: 'deleted', id, by: null, fromConflict: true });
      return res;
    }
    // 충돌: 서버 내용(theirs)에 내가 바꾼 칸만 얹어서 다시 보냄. 같은 칸을 둘 다 바꿨으면 서버 쪽을 남김
    const theirs = res.data;
    let baseObj = {};
    try { baseObj = JSON.parse(base.get(id) || '{}'); } catch {}
    const mine = data;
    const merged = { ...theirs };
    const lost = [];
    const keys = new Set([...Object.keys(mine), ...Object.keys(theirs), ...Object.keys(baseObj)]);
    for (const k of keys) {
      if (k === 'updatedAt') continue;
      const iChanged = !sameJSON(mine[k], baseObj[k]);
      const theyChanged = !sameJSON(theirs[k], baseObj[k]);
      if (iChanged && !theyChanged) merged[k] = mine[k];
      else if (iChanged && theyChanged && !sameJSON(mine[k], theirs[k])) lost.push(k);
    }
    merged.updatedAt = new Date().toISOString();
    base.set(id, JSON.stringify(theirs));
    replaceLocal(state, id, { ...merged, _v: res.version });
    emit('conflict', { id, by: res.updated_by, lost });
    // 합친 내용을 서버 최신 버전 위에 다시 저장
    return pushOnce(state, id);
  }

  function setVersion(state, id, v) {
    const it = state.items.find(x => x.id === id);
    if (it) it._v = v;
    const c = hooks.cur && hooks.cur();
    if (c && c.id === id) c._v = v;
    if (it) DB.items.put(it).catch(() => {});
  }
  function replaceLocal(state, id, obj) {
    const i = state.items.findIndex(x => x.id === id);
    if (i >= 0) state.items[i] = obj; else state.items.push(obj);
    DB.items.put(obj).catch(() => {});
  }

  // 보내지 못하고 남은 것 다시 보내기
  async function flushOutbox(state) {
    const list = await DB.outbox.all();
    for (const o of list) {
      if (o.kind === 'item') {
        if (!state.items.some(x => x.id === o.id)) { await DB.outbox.remove(o.id); continue; }
        const r = await pushItem(state, o.id).catch(e => { console.error(e); return null; });
        if (r?.status === 'queued') break;
      } else if (o.kind === 'photo') {
        const p = await DB.photos.get(o.id);
        if (!p) { await DB.outbox.remove(o.id); continue; }
        try { await uploadPhoto(o.id, p.blob); await DB.outbox.remove(o.id); } catch (e) { if (isNetErr(e)) break; console.error(e); }
      }
    }
    emit('status', { online, pending: await pendingCount() });
  }

  async function rpc(name, args) {
    const { data, error } = await sb.rpc(name, args);
    if (error) {
      const m = error.message || '';
      if (/closed/.test(m)) emit('closed');
      const e = new Error(isNetErr(error) ? '인터넷 연결을 확인해 주세요.'
        : /not_admin/.test(m) ? '이 일을 할 권한이 없어요. 관리자에게 부탁해 주세요.'
        : /closed/.test(m) ? '지금은 앱을 쓸 수 있는 시간이 아니에요.'
        : /bad_hours|bad_range/.test(m) ? '시작 시간이 끝 시간보다 앞이어야 해요.'
        : /too_long/.test(m) ? '한 번에 7일까지만 허용할 수 있어요.'
        : '서버에 저장하지 못했어요.');
      e.cause = error;
      throw e;
    }
    return data;
  }
  const insertItems = items => rpc('insert_items', { p_items: items.map(clean) });
  const saveBatch = b => rpc('save_batch', { p_batch: clean(b) });
  const deleteItems = ids => rpc('delete_items', { p_ids: ids });
  const deleteBatch = id => rpc('delete_batch', { p_id: id });
  const saveSetting = (key, value) => rpc('save_setting', { p_key: key, p_value: value });
  const addExtraHours = (start, end, note) => rpc('add_extra_hours', { p_start: start, p_end: end, p_note: note || '' });
  const delExtraHours = id => rpc('del_extra_hours', { p_id: id });
  const setHoliday = (day, name, on) => rpc('set_holiday', { p_day: day, p_name: name || '', p_on: on });
  // 활동 기록: 관리자만 읽을 수 있음. 내려받기 · 백업처럼 앱에서만 일어나는 일은 앱이 알려 줌 (실패해도 무시)
  const getActivity = (o = {}) => rpc('get_activity', { p_from: o.from || null, p_to: o.to || null,
    p_actor: o.actor || null, p_target: o.target || null, p_limit: o.limit || 500 });
  const logEvent = (action, detail = {}) => rpc('log_event', { p_action: action, p_detail: detail }).catch(() => {});

  // ───────── 사진 ─────────
  async function uploadPhoto(pid, blob) {
    const { error } = await sb.storage.from('photos').upload(`${pid}.jpg`, blob, { contentType: 'image/jpeg', upsert: true });
    if (error) throw error;
  }
  async function downloadPhoto(pid) {
    const { data, error } = await sb.storage.from('photos').download(`${pid}.jpg`);
    if (error) throw error;
    return data;
  }
  async function removePhotos(pids) {
    if (!pids.length) return;
    await sb.storage.from('photos').remove(pids.map(p => `${p}.jpg`)).catch(() => {});
  }

  // ───────── 실시간 ─────────
  function start(state) {
    stop();
    channel = sb.channel('as-sync')
      .on('postgres_changes', { event: '*', schema: 'public', table: 'items' }, ({ new: r }) => onItem(state, r))
      .on('postgres_changes', { event: '*', schema: 'public', table: 'batches' }, ({ new: r }) => onBatch(state, r))
      .on('postgres_changes', { event: '*', schema: 'public', table: 'app_settings' }, ({ new: r }) => r?.key && emit('change', { type: 'setting', key: r.key, value: r.value }))
      .subscribe(status => {
        // 다시 연결되면 그 사이에 바뀐 것 받기
        if (status === 'SUBSCRIBED') { setOnline(true); emit('change', { type: 'resync' }); }
      });
  }
  function stop() { if (channel) { sb.removeChannel(channel); channel = null; } }

  async function onItem(state, r) {
    if (!r?.id) return;
    const local = state.items.find(x => x.id === r.id);
    if (r.deleted_at) {
      if (!local) return;
      state.items = state.items.filter(x => x.id !== r.id);
      await DB.items.remove(r.id);
      await DB.outbox.remove(r.id);
      emit('change', { type: 'deleted', id: r.id, by: r.updated_by });
      return;
    }
    if (local && (local._v || 0) >= r.version) return;
    // 내가 보내는 중이면 그쪽에서 합침
    if (pushing.has(r.id) || (await DB.outbox.get(r.id))) return;
    base.set(r.id, JSON.stringify(r.data));
    replaceLocal(state, r.id, { ...r.data, _v: r.version });
    emit('change', { type: 'item', id: r.id, by: r.updated_by });
  }
  async function onBatch(state, r) {
    if (!r?.id) return;
    if (r.deleted_at) state.batches = state.batches.filter(b => b.id !== r.id);
    else {
      const b = { ...r.data, _v: r.version };
      const i = state.batches.findIndex(x => x.id === r.id);
      if (i >= 0) state.batches[i] = b; else state.batches.push(b);
      DB.batches.put(b).catch(() => {});
    }
    emit('change', { type: 'batch', id: r.id });
  }

  window.addEventListener('online', () => setOnline(true));
  window.addEventListener('offline', () => setOnline(false));

  return {
    sb, fn, login, bootstrap, signOut, hasSession, refreshMe, pull, pushItem, flushOutbox, start, stop,
    insertItems, saveBatch, deleteItems, deleteBatch, saveSetting, uploadPhoto, downloadPhoto, removePhotos,
    pendingCount, isNetErr, rpc, addExtraHours, delExtraHours, setHoliday, getActivity, logEvent,
    get me() { return me; },
    get status() { return status; },
    get online() { return online; },
    setBase: (id, data) => base.set(id, JSON.stringify(clean(data))),
    on: (ev, f) => listeners[ev].push(f),
    hooks,
  };
})();
