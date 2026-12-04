'use strict';
/* ---------- 건강 기록 공유 (Supabase) ----------
   같은 공유 코드를 넣은 휴대폰끼리 건강 탭 기록(몸무게·간식·대소변·건강 상태·접종)을 함께 씁니다.
   사진 게시물은 공유하지 않아요. 서버 설정은 supabase.sql 참고. */

const SUPA_URL = 'https://uioylmrhsewjddtshclu.supabase.co';
const SUPA_KEY = 'sb_publishable_kJC0Vj-S_UgxBDcx5oZUAA_TDeXQMEO'; // 공개용 키 (코드 없이는 아무것도 못 읽음)
const SHARE_KEY = 'chami-share';
const PENDING_KEY = 'chami-share-pending';

const share = {
  load() { try { return JSON.parse(localStorage.getItem(SHARE_KEY)) || null; } catch { return null; } },
  save(s) { try { s ? localStorage.setItem(SHARE_KEY, JSON.stringify(s)) : localStorage.removeItem(SHARE_KEY); } catch {} },
  pending() { try { return JSON.parse(localStorage.getItem(PENDING_KEY)) || {}; } catch { return {}; } },
  setPending(p) { try { localStorage.setItem(PENDING_KEY, JSON.stringify(p)); } catch {} },
  busy: false,
  status: '',
  error: false,
  timer: null,
};

function newShareCode() {
  const abc = 'ABCDEFGHJKLMNPQRSTUVWXYZ23456789'; // 헷갈리는 0 O 1 I 제외
  const r = crypto.getRandomValues(new Uint8Array(25));
  const s = [...r].map(n => abc[n % abc.length]).join('');
  return s.match(/.{5}/g).join('-');
}
const normCode = c => c.toUpperCase().replace(/[^A-Z0-9]/g, '').match(/.{1,5}/g)?.join('-') || '';

async function rpc(fn, body) {
  const res = await fetch(`${SUPA_URL}/rest/v1/rpc/${fn}`, {
    method: 'POST',
    headers: { apikey: SUPA_KEY, 'Content-Type': 'application/json' },
    body: JSON.stringify(body),
    cache: 'no-store',
  });
  if (!res.ok) throw new Error(`${fn} ${res.status}`);
  const text = await res.text();
  return text ? JSON.parse(text) : null;
}

// 저장·삭제할 때 health.js가 부름
function shareQueue(rec, deleted = false) {
  if (!share.load()) return;
  const p = share.pending();
  p[rec.id] = { id: rec.id, data: deleted ? null : rec, deleted, updated_at: deleted ? Date.now() : (rec.updatedAt || Date.now()) };
  share.setPending(p);
  shareSyncSoon(800);
}
function shareSyncSoon(ms = 0) {
  clearTimeout(share.timer);
  share.timer = setTimeout(shareSync, ms);
}

async function shareSync() {
  const s = share.load();
  if (!s || share.busy) return;
  if (!navigator.onLine) { setShareStatus('인터넷 연결을 기다리는 중', true); return; }
  share.busy = true;
  let changed = false;
  try {
    // 1) 내 변경 올리기
    const sent = share.pending();
    const rows = Object.values(sent);
    for (let i = 0; i < rows.length; i += 400) await rpc('chami_push', { p_space: s.space, p_rows: rows.slice(i, i + 400) });
    const now = share.pending();
    for (const r of rows) if (now[r.id] && now[r.id].updated_at === r.updated_at) delete now[r.id];
    share.setPending(now);

    // 2) 다른 폰 변경 받기 (5분 겹치게 받아서 놓치는 것 없게)
    const since = s.lastPull ? new Date(new Date(s.lastPull).getTime() - 5 * 60000).toISOString() : null;
    const got = (await rpc('chami_pull', { p_space: s.space, p_since: since })) || [];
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
    const last = got.reduce((m, r) => (r.server_at > m ? r.server_at : m), s.lastPull || '');
    const cur = share.load();
    if (cur && cur.space === s.space) share.save({ ...cur, lastPull: last || cur.lastPull, lastSync: Date.now() });
    setShareStatus('', false);
  } catch (e) {
    console.error(e);
    setShareStatus('동기화하지 못했어요. 잠시 후 다시 시도해요', true);
  } finally {
    share.busy = false;
  }
  if (changed) {
    state.health = await DB.health.all();
    refreshHealth();
    syncNotify();
  }
  if (state.view === 'more') renderShare();
}
function setShareStatus(msg, error) {
  share.status = msg;
  share.error = error;
  if (state.view === 'more') renderShare();
}

// 공유 시작: 이 폰의 건강 기록을 모두 올림 (다른 폰 기록과 합쳐짐)
function startShare(space) {
  share.save({ space, lastPull: null, lastSync: null });
  const p = {};
  for (const r of state.health) p[r.id] = { id: r.id, data: r, deleted: false, updated_at: r.updatedAt || r.createdAt || Date.now() };
  share.setPending(p);
  renderShare();
  shareSync();
}
function stopShare() {
  if (!confirm('공유를 끌까요? 지금까지의 기록은 이 휴대폰에 그대로 남고, 앞으로는 서로 안 보여요.')) return;
  share.save(null);
  share.setPending({});
  share.status = '';
  renderShare();
  toast('공유를 껐어요');
}

/* ---------- 더보기 > 건강 기록 공유 ---------- */
let shareJoinOpen = false;
function renderShare() {
  const card = $('#share-card');
  const s = share.load();
  const title = h('div', { class: 'n-title' }, '건강 기록 공유');
  if (!s) {
    const input = h('input', { type: 'text', class: 'share-input', placeholder: 'XXXXX-XXXXX-XXXXX-XXXXX-XXXXX', autocomplete: 'off', autocapitalize: 'characters', spellcheck: 'false' });
    const join = () => {
      const code = normCode(input.value);
      if (code.replace(/-/g, '').length < 25) return toast('공유 코드 25자리를 모두 입력해 주세요');
      shareJoinOpen = false;
      startShare(code);
      toast('공유를 시작했어요');
    };
    card.replaceChildren(title,
      h('p', { class: 'share-desc' }, '몸무게·간식·대소변·건강 상태·접종 기록을 다른 휴대폰과 함께 써요. 사진 게시물은 공유되지 않아요.'),
      shareJoinOpen
        ? h('div', { class: 'share-join' }, input, h('div', { class: 'share-btns' },
            h('button', { class: 'share-btn', onclick: () => { shareJoinOpen = false; renderShare(); } }, '취소'),
            h('button', { class: 'share-btn primary', onclick: join }, '연결하기')))
        : h('div', { class: 'share-btns' },
            h('button', { class: 'share-btn primary', onclick: () => { startShare(newShareCode()); toast('공유 코드를 만들었어요'); } }, '새로 공유 시작'),
            h('button', { class: 'share-btn', onclick: () => { shareJoinOpen = true; renderShare(); setTimeout(() => $('.share-input')?.focus(), 50); } }, '받은 코드 입력')));
    return;
  }
  const codeBox = h('input', { type: 'text', class: 'share-code', value: s.space, readonly: true, onclick: e => e.target.select() });
  const copy = async () => {
    try { await navigator.clipboard.writeText(s.space); }
    catch { codeBox.select(); document.execCommand('copy'); }
    toast('공유 코드를 복사했어요. 같이 쓸 사람에게 보내 주세요');
  };
  const pending = Object.keys(share.pending()).length;
  const when = s.lastSync ? new Date(s.lastSync) : null;
  const status = share.busy ? '동기화 중…'
    : share.status ? share.status
    : pending ? `올릴 기록 ${pending}개`
    : when ? `${relDay(toDateStr(when)) || fmtDate(toDateStr(when), { short: true })} ${pad(when.getHours())}:${pad(when.getMinutes())} 동기화됨` : '';
  card.replaceChildren(title,
    h('p', { class: 'share-desc' }, '이 코드를 같이 쓸 사람의 앱에서 ‘받은 코드 입력’에 넣으면 건강 기록을 함께 써요. 코드는 아는 사람만 기록을 볼 수 있으니 아무 데나 올리지 마세요.'),
    h('div', { class: 'share-code-row' }, codeBox, h('button', { class: 'share-btn primary', onclick: copy }, '복사')),
    h('p', { class: 'share-status' + (share.error ? ' err' : '') }, status),
    h('div', { class: 'share-btns' },
      h('button', { class: 'share-btn', onclick: () => shareSync() }, '지금 동기화'),
      h('button', { class: 'share-btn danger', onclick: stopShare }, '공유 끄기')));
}

renderShare();
if (state.loaded) shareSync();
document.addEventListener('visibilitychange', () => { if (document.visibilityState === 'visible') shareSyncSoon(); });
window.addEventListener('online', () => shareSyncSoon());
setInterval(() => { if (document.visibilityState === 'visible') shareSync(); }, 30000);
