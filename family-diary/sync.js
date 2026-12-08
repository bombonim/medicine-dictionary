'use strict';
/* ---------- 가족 공유 (Supabase + Cloudflare R2) ----------
   한 사람이 가족 코드를 만들고, 가족들이 그 코드로 등록해요 (최대 4명).
   - 한마디·사진 게시물·내가 정한 질문·투표·내 한 표: 쓴 사람만 수정·삭제
   - 생일·기념일: 누구나 추가·수정·삭제
   - 사진 파일은 R2(Worker 거침). WORKER_URL이 비어 있으면 한마디와 기념일만 공유
   서버 설정: supabase.sql, worker.js */

const SUPA_URL = 'https://uioylmrhsewjddtshclu.supabase.co';
const SUPA_KEY = 'sb_publishable_kJC0Vj-S_UgxBDcx5oZUAA_TDeXQMEO'; // 공개용 키 (등록된 기기 말고는 아무것도 못 읽음)
const WORKER_URL = 'https://family-photos.njnj0410.workers.dev'; // 가족 사진 창고 주소 (Cloudflare Worker, worker.js). 비어 있으면 사진 게시물은 공유하지 않음
const MAX_MEMBERS = 4; // 아빠·엄마·보미·윤성
const SHARE_KEY = 'family-share';
const PENDING_KEY = 'family-share-pending';
const PENDING_POSTS_KEY = 'family-share-pending-posts';
const DEVICE_KEY = 'family-device';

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
// 카톡 메시지를 통째로 붙여 넣어도 코드만 골라냄
const normCode = c => {
  const up = c.toUpperCase();
  const m = up.match(/[A-Z0-9]{5}(?:\s*-\s*[A-Z0-9]{5}){4}/);
  return (m ? m[0] : up).replace(/[^A-Z0-9]/g, '').match(/.{1,5}/g)?.join('-') || '';
};
const inviteText = code => `[가족이 보약] 가족 코드\n${code}\n\n앱 → 오른쪽 위 ☰ → 더보기 → 가족 공유 → '받은 코드 입력'을 누르고, 이 메시지를 통째로 붙여 넣으세요.`;
function myDevice() {
  let d = lsGet(DEVICE_KEY, null);
  if (!d) { d = randomCode(24, 'abcdefghijkmnpqrstuvwxyz23456789'); lsSet(DEVICE_KEY, d); }
  return d;
}
function shared() { const s = share.load(); return s && s.registered ? s : null; }
const photosOn = () => !!(WORKER_URL && shared());
function myAuthor() { const s = shared(); return s ? { device: myDevice(), name: s.name } : null; }
function authorName(rec) {
  if (!rec.author) return '';
  const s = share.load();
  const m = s && (s.members || []).find(x => x.device === rec.author.device);
  return (m && m.name) || rec.author.name || '';
}
// 쓴 사람만 수정·삭제 (공유 전에 쓴 것이나 작성자 없는 것은 내 것)
function canEditPost(rec) { return !rec.author || rec.author.device === myDevice(); }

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
// 한마디·기념일 (words.js, events.js가 부름)
function shareQueueRecord(kind, rec, deleted = false) {
  if (!shared()) return;
  if (kind !== 'event' && !canEditPost(rec)) return;
  const p = share.pending();
  p[rec.id] = { id: rec.id, kind, data: deleted ? null : rec, deleted, updated_at: deleted ? Date.now() : (rec.updatedAt || Date.now()) };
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
  let recordsChanged = false, postsChanged = false;
  const args = { p_space: s.space, p_device: myDevice() };
  try {
    // 멤버 확인 (연결 해제됐는지, 가족 이름)
    const members = (await rpc('family_members_of', args)) || [];
    if (!members.some(m => m.device === myDevice())) {
      share.save({ ...share.load(), removed: true });
      setShareStatus('호스트가 가족 공유에서 이 휴대폰을 뺐어요', true);
      return;
    }
    share.save({ ...share.load(), members: members.map(({ device, name, role }) => ({ device, name, role })) });

    if (WORKER_URL && share.load().photosQueued !== WORKER_URL && state.loaded) await queueMyPosts();
    recordsChanged = await syncRecords(s, args);
    // 사진 쪽이 안 돼도 한마디·기념일은 계속 맞추도록 따로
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
    setShareStatus(e.code === 'not member' ? '호스트가 가족 공유에서 이 휴대폰을 뺐어요' : `동기화하지 못했어요. 잠시 후 다시 시도해요 (${detail})`, true);
  } finally {
    share.busy = false;
  }
  if (recordsChanged) {
    const [words, events, questions, polls, votes] = await Promise.all([DB.words.all(), DB.events.all(), DB.questions.all(), DB.polls.all(), DB.votes.all()]);
    state.words = words;
    state.events = events;
    state.questions = questions;
    state.polls = polls;
    state.votes = votes;
    if ($('#elist').classList.contains('open')) renderEventList();
    if ($('#plist').classList.contains('open')) renderPollList();
    if ($('#pdetail').classList.contains('open')) renderPoll();
    syncNotify();
  }
  if (postsChanged) {
    sortPosts();
    state.calBg.clear();
    const open = $('#detail').classList.contains('open') && state.posts.find(p => p.id === $('#dt-body').dataset.id);
    if (open) openDetail(open);
  }
  if (recordsChanged || postsChanged) renderView();
  else if (state.view === 'more') renderShare();
  if (window.syncFamilyConfig) syncFamilyConfig();
}

const since = iso => (iso ? new Date(new Date(iso).getTime() - 5 * 60000).toISOString() : null); // 5분 겹치게
const latest = (rows, cur) => rows.reduce((m, r) => (r.server_at > m ? r.server_at : m), cur || '');
const STORE = { word: () => DB.words, event: () => DB.events, question: () => DB.questions, poll: () => DB.polls, vote: () => DB.votes };
const LOCAL = { word: () => state.words, event: () => state.events, question: () => state.questions, poll: () => state.polls, vote: () => state.votes };

async function syncRecords(s, args) {
  let changed = false;
  const sent = share.pending();
  const rows = Object.values(sent);
  for (let i = 0; i < rows.length; i += 400) await rpc('family_records_push', { ...args, p_rows: rows.slice(i, i + 400) });
  const now = share.pending();
  for (const r of rows) if (now[r.id] && now[r.id].updated_at === r.updated_at) delete now[r.id];
  share.setPending(now);

  const got = (await rpc('family_records_pull', { ...args, p_since: since(s.lastPull) })) || [];
  const waiting = share.pending();
  for (const row of got) {
    if (!STORE[row.kind]) continue;
    if (waiting[row.id] && waiting[row.id].updated_at >= row.updated_at) continue;
    const store = STORE[row.kind]();
    const mine = LOCAL[row.kind]().find(r => r.id === row.id);
    if (row.deleted) {
      if (mine && (mine.updatedAt || 0) <= row.updated_at) { await store.remove(row.id); changed = true; }
    } else if (row.data && (!mine || (mine.updatedAt || 0) < row.updated_at)) {
      await store.put({ ...row.data, updatedAt: row.updated_at });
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
    await rpc('family_posts_push', { ...args, p_rows: [row] });
    for (const name of q.drop || []) await photoReq('DELETE', name).catch(() => {});
    const now = share.pendingPosts();
    if (now[q.id] && now[q.id].updated_at === q.updated_at) delete now[q.id];
    share.setPendingPosts(now);
  }

  // 2) 가족 게시물 받기 (사진은 처음 한 번만 내려받아 이 폰에 저장)
  const got = (await rpc('family_posts_pull', { ...args, p_since: since(s.lastPostPull) })) || [];
  const waiting = share.pendingPosts();
  if (window.tellSeenPosts) tellSeenPosts(got.filter(r => r.author !== myDevice()).map(r => r.id));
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
const REG_ERRORS = {
  'no such code': '없는 가족 코드예요. 코드를 다시 확인해 주세요',
  'family full': `가족은 ${MAX_MEMBERS}명까지 등록할 수 있어요`,
  'bad name': '이름을 1~20자로 정해 주세요',
};
async function registerShare(space, name, join) {
  try {
    const members = await rpc('family_register', { p_space: space, p_device: myDevice(), p_name: name, p_join: join });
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
// 처음 공유할 때: 이 폰의 한마디·기념일·게시물을 모두 올림 (작성자는 나)
async function queueEverything() {
  const me = myAuthor();
  const p = {};
  for (const w of state.words) {
    if (w.author && w.author.device !== me.device) continue;
    if (!w.author) { w.author = me; await DB.words.put(w); }
    p[w.id] = { id: w.id, kind: 'word', data: w, deleted: false, updated_at: w.updatedAt || w.createdAt || Date.now() };
  }
  for (const [kind, list, store] of [['question', state.questions, DB.questions], ['poll', state.polls, DB.polls], ['vote', state.votes, DB.votes]]) {
    for (const r of list) {
      if (r.author && r.author.device !== me.device) continue;
      if (kind === 'vote' && r.device !== me.device) continue;
      if (!r.author) { r.author = me; await store.put(r); }
      p[r.id] = { id: r.id, kind, data: r, deleted: false, updated_at: r.updatedAt || r.createdAt || Date.now() };
    }
  }
  for (const ev of state.events) p[ev.id] = { id: ev.id, kind: 'event', data: ev, deleted: false, updated_at: ev.updatedAt || ev.createdAt || Date.now() };
  share.setPending(p);
  await queueMyPosts();
}
// 이 폰에서 쓴 사진 게시물을 모두 올릴 목록에 넣음.
// 사진 창고(WORKER_URL)를 나중에 연결했을 때도 한 번 실행돼요 (그 전에 가족 공유를 켠 폰의 옛 사진도 올라가게).
async function queueMyPosts() {
  if (!WORKER_URL) return;
  const me = myAuthor();
  const pp = share.pendingPosts();
  for (const post of state.posts) {
    if (post.author && post.author.device !== me.device) continue;
    if (!post.author) { post.author = me; await DB.put(post); }
    if (!pp[post.id]) pp[post.id] = { id: post.id, deleted: false, updated_at: post.updatedAt || post.createdAt || Date.now(), drop: [] };
  }
  share.setPendingPosts(pp);
  share.save({ ...share.load(), photosQueued: WORKER_URL });
}
async function kickMember(m) {
  if (!confirm(`${m.name} 님을 가족 공유에서 뺄까요? 그 휴대폰은 더 이상 기록을 주고받지 못해요. 이미 받은 기록은 그 휴대폰에 남아요.`)) return;
  try {
    await rpc('family_kick', { p_space: shared().space, p_device: myDevice(), p_target: m.device });
    toast('가족 공유에서 뺐어요');
    shareSync();
  } catch (e) { console.error(e); toast('빼지 못했어요'); }
}
function stopShare() {
  const s = share.load();
  const host = s && s.role === 'host';
  if (!confirm(host
    ? '이 휴대폰에서 가족 공유를 끌까요? 기록은 이 휴대폰에 그대로 남아요. 나중에 다시 켜려면 가족 코드를 따로 적어 두세요.'
    : '가족 공유를 끌까요? 지금까지의 기록은 이 휴대폰에 그대로 남고, 앞으로는 서로 안 보여요.')) return;
  share.save(null);
  share.setPending({});
  share.setPendingPosts({});
  share.status = '';
  if (window.syncFamilyConfig) syncFamilyConfig();
  renderShare();
  renderView();
  toast('가족 공유를 껐어요');
}

/* ---------- 더보기 > 가족 공유 ---------- */
let shareMode = null; // null | 'host' | 'join'
function renderShare() {
  const card = $('#share-card');
  if (!card) return;
  const s = share.load();
  const title = h('div', { class: 'n-title' }, '가족 공유');
  const desc = txt => h('p', { class: 'share-desc' }, txt);
  const nameInput = (value = '') => h('input', { type: 'text', class: 'share-input name', placeholder: '가족에게 보일 이름 (예: 엄마)', maxlength: 20, value, autocomplete: 'off' });

  if (!s) {
    if (shareMode) {
      const name = nameInput();
      const code = h('input', { type: 'text', class: 'share-input', placeholder: '받은 코드나 카톡 메시지를 꾹 눌러 붙여넣기', autocomplete: 'off', autocapitalize: 'characters', spellcheck: 'false' });
      const go = async e => {
        const btn = e.currentTarget;
        if (!name.value.trim()) return toast('이름을 입력해 주세요');
        let space = newShareCode();
        if (shareMode === 'join') {
          space = normCode(code.value);
          if (space.replace(/-/g, '').length < 25) return toast('가족 코드 25자리를 모두 입력해 주세요');
        }
        btn.disabled = true;
        const ok = await registerShare(space, name.value.trim(), shareMode === 'join');
        btn.disabled = false;
        if (!ok) return;
        toast(shareMode === 'join' ? '가족 공유에 등록했어요' : '가족 코드를 만들었어요');
        shareMode = null;
        renderShare();
        shareSync();
      };
      card.replaceChildren(title,
        desc(shareMode === 'join' ? '받은 가족 코드와 내 이름을 입력해 주세요. 카톡으로 받은 메시지를 통째로 붙여 넣어도 돼요.' : '가족 중 한 사람만 코드를 만들어요. 코드를 받았다면 취소하고 ‘받은 코드 입력’을 눌러 주세요.'),
        h('div', { class: 'share-join' }, name, shareMode === 'join' ? code : null,
          h('div', { class: 'share-btns' },
            h('button', { class: 'share-btn', onclick: () => { shareMode = null; renderShare(); } }, '취소'),
            h('button', { class: 'share-btn primary', onclick: go }, shareMode === 'join' ? '등록하기' : '코드 만들기'))));
      setTimeout(() => name.focus(), 50);
      return;
    }
    card.replaceChildren(title,
      desc(`한 사람이 가족 코드를 만들고, 가족들이 그 코드로 등록하면 ${WORKER_URL ? '사진 게시물, ' : ''}오늘의 한마디, 생일·기념일을 함께 봐요 (최대 ${MAX_MEMBERS}명). 글은 쓴 사람만 고칠 수 있어요.`),
      h('div', { class: 'share-btns' },
        h('button', { class: 'share-btn primary', onclick: () => { shareMode = 'host'; renderShare(); } }, '가족 코드 만들기'),
        h('button', { class: 'share-btn', onclick: () => { shareMode = 'join'; renderShare(); } }, '받은 코드 입력')));
    return;
  }

  const host = s.role === 'host';
  const members = s.members || [];
  const pending = Object.keys(share.pending()).length + Object.keys(share.pendingPosts()).length;
  const when = s.lastSync ? new Date(s.lastSync) : null;
  const status = share.progress || (share.busy ? '동기화 중…'
    : share.status ? share.status
    : pending ? `올릴 기록 ${pending}개`
    : when ? `${relDay(toDateStr(when)) || fmtDate(toDateStr(when), { short: true })} ${pad(when.getHours())}:${pad(when.getMinutes())} 동기화됨` : '');
  const memberRow = m => h('div', { class: 'share-member' },
    h('span', { class: 'share-who' }, h('b', {}, m.name), m.device === myDevice() ? h('small', {}, '나') : null, m.role === 'host' ? h('em', {}, '호스트') : null),
    host && m.role === 'guest' ? h('button', { class: 'share-mini danger', onclick: () => kickMember(m) }, '빼기') : null);

  const parts = [title, h('div', { class: 'share-members' }, members.map(memberRow))];
  if (!s.removed && members.length < MAX_MEMBERS) {
    const codeBox = h('input', { type: 'text', class: 'share-code', value: s.space, readonly: true, onclick: e => e.target.select() });
    const copy = async () => {
      try { await navigator.clipboard.writeText(inviteText(s.space)); } catch { codeBox.select(); document.execCommand('copy'); }
      toast('가족 코드를 복사했어요. 카톡에 붙여 넣어 보내 주세요');
    };
    parts.push(desc(`가족이 앱의 ‘받은 코드 입력’에 이 코드를 넣으면 함께 써요. (${members.length}/${MAX_MEMBERS}명)`),
      h('div', { class: 'share-code-row' }, codeBox, h('button', { class: 'share-btn primary', onclick: copy }, '복사')));
  }
  if (!WORKER_URL) parts.push(desc('지금은 오늘의 한마디와 생일·기념일만 공유돼요. 사진 게시물은 각자 휴대폰에만 있어요.'));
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
