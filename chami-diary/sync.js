'use strict';
/* ---------- 공유 (Supabase + Cloudflare R2) ----------
   호스트가 공유 코드를 만들고, 한 명이 그 코드로 등록하면 코드가 잠겨요.
   - 건강 기록: 둘 다 추가·수정·삭제 (작성자 없음)
   - 사진 게시물: 작성자가 붙고, 쓴 사람만 수정·삭제. 사진 파일은 R2(Worker 거침)
   서버 설정: supabase.sql → supabase-v2.sql, worker.js */

const SUPA_URL = 'https://uioylmrhsewjddtshclu.supabase.co';
const SUPA_KEY = 'sb_publishable_kJC0Vj-S_UgxBDcx5oZUAA_TDeXQMEO'; // 공개용 키 (등록된 기기 말고는 아무것도 못 읽음)
const WORKER_URL = 'https://chami-photos.njnj0410.workers.dev'; // 사진 창고 주소 (Cloudflare Worker). 비어 있으면 건강 기록만 공유
const SHARE_KEY = 'chami-share';
const PENDING_KEY = 'chami-share-pending';
const PENDING_POSTS_KEY = 'chami-share-pending-posts';
const DEVICE_KEY = 'chami-device';

const lsGet = (k, d) => { try { return JSON.parse(localStorage.getItem(k)) ?? d; } catch { return d; } };
const lsSet = (k, v) => { try { v == null ? localStorage.removeItem(k) : localStorage.setItem(k, JSON.stringify(v)); } catch {} };

const share = {
  load: () => lsGet(SHARE_KEY, null),
  save: s => lsSet(SHARE_KEY, s),
  pending: () => lsGet(PENDING_KEY, {}),
  setPending: p => lsSet(PENDING_KEY, p),
  pendingPosts: () => lsGet(PENDING_POSTS_KEY, {}),
  setPendingPosts: p => lsSet(PENDING_POSTS_KEY, p),
  busy: false,
  status: '',
  error: false,
  progress: '',
  timer: null,
};

function randomCode(n, abc = 'ABCDEFGHJKLMNPQRSTUVWXYZ23456789') { // 헷갈리는 0 O 1 I 제외
  return [...crypto.getRandomValues(new Uint8Array(n))].map(x => abc[x % abc.length]).join('');
}
const newShareCode = () => randomCode(25).match(/.{5}/g).join('-');
const normCode = c => c.toUpperCase().replace(/[^A-Z0-9]/g, '').match(/.{1,5}/g)?.join('-') || '';
function myDevice() {
  let d = lsGet(DEVICE_KEY, null);
  if (!d) { d = randomCode(24, 'abcdefghijkmnpqrstuvwxyz23456789'); lsSet(DEVICE_KEY, d); }
  return d;
}
function shared() { const s = share.load(); return s && s.registered ? s : null; }
const photosOn = () => !!(WORKER_URL && shared());
function myAuthor() { const s = shared(); return s ? { device: myDevice(), name: s.name } : null; }
function authorName(post) {
  if (!post.author) return '';
  const s = share.load();
  const m = s && (s.members || []).find(x => x.device === post.author.device);
  return (m && m.name) || post.author.name || '';
}
// 작성자만 수정·삭제 (공유 전 게시물이나 작성자 없는 게시물은 내 것)
function canEditPost(post) { return !post.author || post.author.device === myDevice(); }

/* ---------- 서버 ---------- */
async function rpc(fn, body) {
  const res = await fetch(`${SUPA_URL}/rest/v1/rpc/${fn}`, {
    method: 'POST',
    headers: { apikey: SUPA_KEY, 'Content-Type': 'application/json' },
    body: JSON.stringify(body),
    cache: 'no-store',
  });
  const text = await res.text();
  if (!res.ok) {
    let msg = '';
    try { msg = JSON.parse(text).message || ''; } catch {}
    const err = new Error(msg || `${fn} ${res.status}`);
    err.code = msg;
    throw err;
  }
  return text ? JSON.parse(text) : null;
}
async function photoReq(method, name, body) {
  const s = shared();
  const res = await fetch(`${WORKER_URL}/photo/${name}`, {
    method,
    headers: { 'X-Space': s.space, 'X-Device': myDevice(), ...(body ? { 'Content-Type': 'image/jpeg' } : {}) },
    body,
    cache: 'no-store',
  });
  if (!res.ok && !(method === 'DELETE' && res.status === 404)) throw new Error(`photo ${method} ${res.status}`);
  return res;
}

/* ---------- 바뀐 것 모아 두기 ---------- */
// 건강 기록 (health.js가 부름)
function shareQueue(rec, deleted = false) {
  if (!shared()) return;
  const p = share.pending();
  p[rec.id] = { id: rec.id, data: deleted ? null : rec, deleted, updated_at: deleted ? Date.now() : (rec.updatedAt || Date.now()) };
  share.setPending(p);
  shareSyncSoon(800);
}
// 게시물 (app.js가 부름). prev: 수정 전 게시물 → 빠진 사진은 창고에서도 지움
function shareQueuePost(post, prev, deleted = false) {
  if (!photosOn() || !canEditPost(post)) return;
  const p = share.pendingPosts();
  const old = p[post.id] || {};
  const keep = new Set(deleted ? [] : post.photos.filter(ph => ph.remote).flatMap(ph => [ph.remote.full, ph.remote.thumb]));
  const was = (prev || post).photos.filter(ph => ph.remote).flatMap(ph => [ph.remote.full, ph.remote.thumb]);
  const drop = [...new Set([...(old.drop || []), ...was.filter(n => n && !keep.has(n))])];
  p[post.id] = { id: post.id, deleted, updated_at: deleted ? Date.now() : (post.updatedAt || Date.now()), drop };
  share.setPendingPosts(p);
  shareSyncSoon(800);
}
function shareSyncSoon(ms = 0) {
  clearTimeout(share.timer);
  share.timer = setTimeout(shareSync, ms);
}

/* ---------- 동기화 ---------- */
async function shareSync() {
  const s = shared();
  if (!s || share.busy || s.removed) return;
  if (!navigator.onLine) { setShareStatus('인터넷 연결을 기다리는 중', true); return; }
  share.busy = true;
  setShareStatus('', false);
  let healthChanged = false, postsChanged = false;
  const args = { p_space: s.space, p_device: myDevice() };
  try {
    // 멤버 확인 (연결 해제됐는지, 상대 이름)
    const members = (await rpc('chami_members_of', args)) || [];
    if (!members.some(m => m.device === myDevice())) {
      share.save({ ...share.load(), removed: true });
      setShareStatus('호스트가 공유 연결을 해제했어요', true);
      return;
    }
    share.save({ ...share.load(), members: members.map(({ device, name, role }) => ({ device, name, role })) });

    healthChanged = await syncHealth(s, args);
    // 사진 쪽이 안 돼도 건강 기록은 계속 맞추도록 따로
    if (WORKER_URL) {
      try { postsChanged = await syncPosts(s, args); }
      catch (e) { postsChanged = true; e.where = '게시물'; throw e; }
    }

    share.save({ ...share.load(), lastSync: Date.now() });
    share.progress = '';
    setShareStatus('', false);
  } catch (e) {
    console.error(e);
    share.progress = '';
    const detail = `${e.where ? e.where + ' · ' : ''}${String(e.message || e).slice(0, 80)}`;
    setShareStatus(e.code === 'not member' ? '호스트가 공유 연결을 해제했어요' : `동기화하지 못했어요. 잠시 후 다시 시도해요 (${detail})`, true);
  } finally {
    share.busy = false;
  }
  if (healthChanged) {
    state.health = await DB.health.all();
    refreshHealth();
    syncNotify();
  }
  if (postsChanged) {
    sortPosts();
    state.calBg.clear();
    renderView();
    const open = $('#detail').classList.contains('open') && state.posts.find(p => p.id === $('#dt-body').dataset.id);
    if (open) openDetail(open);
  }
  if (state.view === 'more') renderShare();
}

const since = iso => (iso ? new Date(new Date(iso).getTime() - 5 * 60000).toISOString() : null); // 5분 겹치게
const latest = (rows, cur) => rows.reduce((m, r) => (r.server_at > m ? r.server_at : m), cur || '');

async function syncHealth(s, args) {
  let changed = false;
  const sent = share.pending();
  const rows = Object.values(sent);
  for (let i = 0; i < rows.length; i += 400) await rpc('chami_health_push', { ...args, p_rows: rows.slice(i, i + 400) });
  const now = share.pending();
  for (const r of rows) if (now[r.id] && now[r.id].updated_at === r.updated_at) delete now[r.id];
  share.setPending(now);

  const got = (await rpc('chami_health_pull', { ...args, p_since: since(s.lastPull) })) || [];
  const local = new Map(state.health.map(r => [r.id, r]));
  const waiting = share.pending();
  for (const row of got) {
    if (waiting[row.id] && waiting[row.id].updated_at >= row.updated_at) continue;
    const mine = local.get(row.id);
    if (row.deleted) {
      if (mine && (mine.updatedAt || 0) <= row.updated_at) { await DB.health.remove(row.id); changed = true; }
    } else if (row.data && (!mine || (mine.updatedAt || 0) < row.updated_at)) {
      await DB.health.put({ ...row.data, updatedAt: row.updated_at });
      changed = true;
    }
  }
  const cur = share.load();
  share.save({ ...cur, lastPull: latest(got, cur.lastPull) || cur.lastPull });
  return changed;
}

async function syncPosts(s, args) {
  let changed = false;
  // 1) 내 게시물 올리기: 사진 먼저 창고에, 그다음 글
  const queue = Object.values(share.pendingPosts());
  let n = 0;
  for (const q of queue) {
    n++;
    const post = state.posts.find(p => p.id === q.id);
    let row;
    if (q.deleted || !post) {
      row = { id: q.id, data: null, deleted: true, updated_at: q.updated_at };
    } else {
      const todo = post.photos.filter(ph => !ph.remote && ph.blob);
      if (todo.length) {
        let i = 0;
        for (const ph of todo) {
          share.progress = `사진 올리는 중 · 게시물 ${n}/${queue.length}, 사진 ${++i}/${todo.length}`;
          if (state.view === 'more') renderShare();
          const base = `${post.id}-${randomCode(8, 'abcdefghijkmnpqrstuvwxyz23456789')}`;
          const remote = { full: `${base}-f.jpg`, thumb: ph.thumb ? `${base}-t.jpg` : null };
          await photoReq('PUT', remote.full, ph.blob);
          if (ph.thumb) await photoReq('PUT', remote.thumb, ph.thumb);
          ph.remote = remote;
        }
        await DB.put(post);
      }
      const { photos, ...rest } = post;
      row = { id: post.id, deleted: false, updated_at: q.updated_at,
        data: { ...rest, photos: photos.filter(ph => ph.remote).map(ph => ph.remote) } };
    }
    await rpc('chami_posts_push', { ...args, p_rows: [row] });
    for (const name of q.drop || []) await photoReq('DELETE', name).catch(() => {});
    const now = share.pendingPosts();
    if (now[q.id] && now[q.id].updated_at === q.updated_at) delete now[q.id];
    share.setPendingPosts(now);
  }

  // 2) 상대 게시물 받기 (사진은 처음 한 번만 내려받아 이 폰에 저장)
  const got = (await rpc('chami_posts_pull', { ...args, p_since: since(s.lastPostPull) })) || [];
  const waiting = share.pendingPosts();
  let i = 0;
  for (const row of got) {
    i++;
    if (waiting[row.id] && waiting[row.id].updated_at >= row.updated_at) continue;
    const mine = state.posts.find(p => p.id === row.id);
    if (row.deleted) {
      if (mine) { await DB.remove(row.id); state.posts = state.posts.filter(p => p.id !== row.id); changed = true; }
      continue;
    }
    if (!row.data || (mine && (mine.updatedAt || 0) >= row.updated_at)) continue;
    const have = new Map((mine ? mine.photos : []).filter(ph => ph.remote).map(ph => [ph.remote.full, ph]));
    const photos = [];
    for (const r of row.data.photos || []) {
      const old = have.get(r.full);
      if (old) { photos.push(old); continue; }
      share.progress = `사진 받는 중 · 게시물 ${i}/${got.length}`;
      if (state.view === 'more') renderShare();
      const blob = await (await photoReq('GET', r.full)).blob();
      const thumb = r.thumb ? await (await photoReq('GET', r.thumb)).blob() : null;
      photos.push({ blob, thumb, remote: r });
    }
    const post = { ...row.data, id: row.id, tags: row.data.tags || [], photos, updatedAt: row.updated_at };
    await DB.put(post);
    state.posts = state.posts.filter(p => p.id !== row.id);
    state.posts.push(post);
    changed = true;
  }
  const cur = share.load();
  share.save({ ...cur, lastPostPull: latest(got, cur.lastPostPull) || cur.lastPostPull });
  return changed;
}

function setShareStatus(msg, error) {
  share.status = msg;
  share.error = error;
  if (state.view === 'more') renderShare();
}

/* ---------- 등록 ---------- */
const REG_ERRORS = { 'no such code': '없는 공유 코드예요. 코드를 다시 확인해 주세요', 'code locked': '이미 두 사람이 쓰고 있는 코드예요', 'bad name': '이름을 1~20자로 정해 주세요' };
async function registerShare(space, name, join) {
  try {
    const members = await rpc('chami_register', { p_space: space, p_device: myDevice(), p_name: name, p_join: join });
    const me = members.find(m => m.device === myDevice());
    const prev = share.load();
    const fresh = !prev || prev.space !== space || !prev.registered;
    share.save({ ...(fresh ? {} : prev), space, name: me.name, role: me.role, registered: true, removed: false,
      members: members.map(({ device, name, role }) => ({ device, name, role })) });
    if (fresh) await queueEverything();
    return true;
  } catch (e) {
    console.error(e);
    toast(REG_ERRORS[e.code] || '연결하지 못했어요. 인터넷을 확인하고 다시 시도해 주세요');
    return false;
  }
}
// 처음 공유할 때: 이 폰의 건강 기록과 게시물을 모두 올림 (작성자는 나)
async function queueEverything() {
  const p = {};
  for (const r of state.health) p[r.id] = { id: r.id, data: r, deleted: false, updated_at: r.updatedAt || r.createdAt || Date.now() };
  share.setPending(p);
  if (!WORKER_URL) return;
  const me = myAuthor();
  const pp = {};
  for (const post of state.posts) {
    if (post.author && post.author.device !== me.device) continue;
    if (!post.author) { post.author = me; await DB.put(post); }
    pp[post.id] = { id: post.id, deleted: false, updated_at: post.updatedAt || post.createdAt || Date.now(), drop: [] };
  }
  share.setPendingPosts(pp);
}
async function kickGuest(m) {
  if (!confirm(`${m.name} 님의 연결을 해제할까요? 그 휴대폰은 더 이상 기록을 주고받지 못해요. 이미 받은 기록은 그 휴대폰에 남아요.`)) return;
  try {
    await rpc('chami_kick', { p_space: shared().space, p_device: myDevice(), p_target: m.device });
    toast('연결을 해제했어요');
    shareSync();
  } catch (e) { console.error(e); toast('해제하지 못했어요'); }
}
function stopShare() {
  const s = share.load();
  const host = s && s.role === 'host';
  if (!confirm(host
    ? '이 휴대폰에서 공유를 끌까요? 기록은 이 휴대폰에 그대로 남아요. 나중에 다시 켜려면 공유 코드를 따로 적어 두세요.'
    : '공유를 끌까요? 지금까지의 기록은 이 휴대폰에 그대로 남고, 앞으로는 서로 안 보여요.')) return;
  share.save(null);
  share.setPending({});
  share.setPendingPosts({});
  share.status = '';
  renderShare();
  renderView();
  toast('공유를 껐어요');
}

/* ---------- 더보기 > 공유 ---------- */
let shareMode = null; // null | 'host' | 'join'
function renderShare() {
  const card = $('#share-card');
  if (!card) return;
  const s = share.load();
  const title = h('div', { class: 'n-title' }, '공유');
  const desc = txt => h('p', { class: 'share-desc' }, txt);
  const nameInput = (value = '') => h('input', { type: 'text', class: 'share-input name', placeholder: '내 이름 (예: 봄)', maxlength: 20, value, autocomplete: 'off' });

  // 1단계에서 공유하던 폰: 이름만 정하면 계속 공유
  if (s && !s.registered) {
    const name = nameInput();
    card.replaceChildren(title,
      desc('공유 방식이 바뀌었어요. 게시물에 표시될 이름을 정하면 공유가 이어져요.'),
      h('div', { class: 'share-join' }, name, h('div', { class: 'share-btns' },
        h('button', { class: 'share-btn danger', onclick: stopShare }, '공유 끄기'),
        h('button', { class: 'share-btn primary', onclick: async () => {
          if (!name.value.trim()) return toast('이름을 입력해 주세요');
          if (await registerShare(s.space, name.value.trim(), false)) { toast('공유를 이어서 해요'); renderShare(); shareSync(); }
        } }, '확인'))));
    return;
  }

  if (!s) {
    if (shareMode) {
      const name = nameInput();
      const code = h('input', { type: 'text', class: 'share-input', placeholder: 'XXXXX-XXXXX-XXXXX-XXXXX-XXXXX', autocomplete: 'off', autocapitalize: 'characters', spellcheck: 'false' });
      const go = async e => {
        const btn = e.currentTarget;
        if (!name.value.trim()) return toast('이름을 입력해 주세요');
        let space = newShareCode();
        if (shareMode === 'join') {
          space = normCode(code.value);
          if (space.replace(/-/g, '').length < 25) return toast('공유 코드 25자리를 모두 입력해 주세요');
        }
        btn.disabled = true;
        const ok = await registerShare(space, name.value.trim(), shareMode === 'join');
        btn.disabled = false;
        if (!ok) return;
        toast(shareMode === 'join' ? '공유에 등록했어요' : '공유 코드를 만들었어요');
        shareMode = null;
        renderShare();
        shareSync();
      };
      card.replaceChildren(title,
        desc(shareMode === 'join' ? '받은 공유 코드와 내 이름을 입력해 주세요.' : '게시물에 표시될 내 이름을 정해 주세요. 공유 코드가 만들어져요.'),
        h('div', { class: 'share-join' }, name, shareMode === 'join' ? code : null,
          h('div', { class: 'share-btns' },
            h('button', { class: 'share-btn', onclick: () => { shareMode = null; renderShare(); } }, '취소'),
            h('button', { class: 'share-btn primary', onclick: go }, shareMode === 'join' ? '등록하기' : '코드 만들기'))));
      setTimeout(() => name.focus(), 50);
      return;
    }
    card.replaceChildren(title,
      desc(WORKER_URL
        ? '한 사람이 공유 코드를 만들고, 다른 한 사람이 그 코드로 등록하면 게시물과 건강 기록을 함께 써요. 게시물은 쓴 사람만 고칠 수 있어요.'
        : '한 사람이 공유 코드를 만들고, 다른 한 사람이 그 코드로 등록하면 건강 기록(몸무게·간식·대소변·건강 상태·접종)을 함께 써요.'),
      h('div', { class: 'share-btns' },
        h('button', { class: 'share-btn primary', onclick: () => { shareMode = 'host'; renderShare(); } }, '새로 공유 시작'),
        h('button', { class: 'share-btn', onclick: () => { shareMode = 'join'; renderShare(); } }, '받은 코드 입력')));
    return;
  }

  const host = s.role === 'host';
  const members = s.members || [];
  const guest = members.find(m => m.role === 'guest');
  const pending = Object.keys(share.pending()).length + Object.keys(share.pendingPosts()).length;
  const when = s.lastSync ? new Date(s.lastSync) : null;
  const status = share.progress || (share.busy ? '동기화 중…'
    : share.status ? share.status
    : pending ? `올릴 기록 ${pending}개`
    : when ? `${relDay(toDateStr(when)) || fmtDate(toDateStr(when), { short: true })} ${pad(when.getHours())}:${pad(when.getMinutes())} 동기화됨` : '');
  const memberRow = m => h('div', { class: 'share-member' },
    h('span', { class: 'share-who' }, h('b', {}, m.name), m.device === myDevice() ? h('small', {}, '나') : null, h('em', {}, m.role === 'host' ? '호스트' : '등록')),
    host && m.role === 'guest' ? h('button', { class: 'share-mini danger', onclick: () => kickGuest(m) }, '연결 해제') : null);

  const parts = [title, h('div', { class: 'share-members' }, members.map(memberRow))];
  if (host && !guest && !s.removed) {
    const codeBox = h('input', { type: 'text', class: 'share-code', value: s.space, readonly: true, onclick: e => e.target.select() });
    const copy = async () => {
      try { await navigator.clipboard.writeText(s.space); } catch { codeBox.select(); document.execCommand('copy'); }
      toast('공유 코드를 복사했어요. 같이 쓸 사람에게 보내 주세요');
    };
    parts.push(desc('같이 쓸 사람이 앱의 ‘받은 코드 입력’에 이 코드를 넣으면 등록돼요. 한 명이 등록하면 코드가 잠겨요.'),
      h('div', { class: 'share-code-row' }, codeBox, h('button', { class: 'share-btn primary', onclick: copy }, '복사')));
  }
  parts.push(h('p', { class: 'share-status' + (share.error ? ' err' : '') }, status),
    h('div', { class: 'share-btns' },
      s.removed ? null : h('button', { class: 'share-btn', onclick: () => shareSync() }, '지금 동기화'),
      h('button', { class: 'share-btn danger', onclick: stopShare }, '공유 끄기')));
  card.replaceChildren(...parts);
}

renderShare();
if (state.loaded) shareSync();
document.addEventListener('visibilitychange', () => { if (document.visibilityState === 'visible') shareSyncSoon(); });
window.addEventListener('online', () => shareSyncSoon());
setInterval(() => { if (document.visibilityState === 'visible') shareSync(); }, 30000);
