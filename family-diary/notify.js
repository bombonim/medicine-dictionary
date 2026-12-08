'use strict';
/* ---------- 알림 (안드로이드 앱에서만) ----------
   알림 일정은 여기서 만들어 앱(FamilyApp)에 넘기고, 앱이 휴대폰 안에서 예약합니다.
   - 오늘의 한마디: 매일 저녁 9시 (시각은 더보기에서 바꿀 수 있음), 앞으로 60일치
   - 생일·기념일: 1주일 전 · 전날 · 당일
   - 질문 차례: 내 차례인 날의 전날 (아직 안 정했으면)
   - 가족 새 게시물: 앱이 15분쯤마다 서버를 확인해서 알려 줌 (가족 공유 정보를 앱에 넘김) */

const NOTIFY_KEY = 'family-notify';
const NOTIFY_DEFAULT = {
  word: { on: true, time: '21:00' },
  events: { on: true, time: '09:00' },
  turn: { on: true, time: '20:00' },
  posts: { on: true },
};
const WORD_DAYS = 60;
const EVENT_BEFORE = [7, 1, 0];
const inApp = () => !!(window.FamilyApp && window.FamilyApp.postMessage);

function notifySettings() {
  let s = {};
  try { s = JSON.parse(localStorage.getItem(NOTIFY_KEY)) || {}; } catch {}
  return { word: { ...NOTIFY_DEFAULT.word, ...s.word }, events: { ...NOTIFY_DEFAULT.events, ...s.events }, turn: { ...NOTIFY_DEFAULT.turn, ...s.turn }, posts: { ...NOTIFY_DEFAULT.posts, ...s.posts } };
}
function saveNotifySettings(s) {
  try { localStorage.setItem(NOTIFY_KEY, JSON.stringify(s)); } catch {}
  syncNotify();
  syncFamilyConfig();
}
// 앱이 혼자서 가족 새 게시물을 확인할 수 있게 가족 공유 정보를 넘김 (바뀔 때만)
let lastFamilyConfig = null;
function syncFamilyConfig() {
  if (!inApp() || !window.shared) return;
  const s = shared();
  const cfg = s && !s.removed && WORKER_URL ? { space: s.space, device: myDevice(), posts: notifySettings().posts.on } : {};
  const msg = 'family:' + JSON.stringify(cfg);
  if (msg === lastFamilyConfig) return;
  lastFamilyConfig = msg;
  window.FamilyApp.postMessage(msg);
}
// 앱 안에서 이미 받은 가족 게시물은 따로 알리지 않게
function tellSeenPosts(ids) {
  if (inApp() && ids.length) window.FamilyApp.postMessage('seen:' + JSON.stringify({ ids }));
}
const atOf = (ds, time) => { const d = parseDate(ds); const [hh, mm] = time.split(':').map(Number); d.setHours(hh, mm, 0, 0); return d; };

function wordReminders(time) {
  const out = [];
  const now = new Date();
  for (let i = 0; i < WORD_DAYS; i++) {
    const d = new Date(); d.setDate(d.getDate() + i);
    const ds = toDateStr(d);
    if (atOf(ds, time) <= now) continue;
    out.push({ at: `${ds}T${time}`, title: '오늘의 한마디를 남겨 주세요 ✏️', body: 'Q. ' + questionFor(ds), open: 'word' });
  }
  return out;
}
// 내 질문 차례 전날 (가족 구성이 바뀌면 다음 동기화 때 다시 계산)
function turnReminders(time) {
  const out = [];
  const now = new Date();
  for (let i = 0; i < WORD_DAYS; i++) {
    const d = new Date(); d.setDate(d.getDate() + i);
    const ds = toDateStr(d);
    const next = new Date(d); next.setDate(next.getDate() + 1);
    const nds = toDateStr(next);
    if (atOf(ds, time) <= now || !turnFor(nds).me || customQuestion(nds)) continue;
    out.push({ at: `${ds}T${time}`, title: '내일 질문은 내 차례예요 🙋', body: '가족에게 묻고 싶은 질문을 정해 주세요', open: 'question' });
  }
  return out;
}
function eventReminders(time) {
  const out = [];
  const now = new Date();
  const maxBefore = Math.max(...EVENT_BEFORE);
  for (let i = 0; i <= 366 + maxBefore; i++) {
    const d = new Date(); d.setDate(d.getDate() + i);
    const ds = toDateStr(d);
    for (const ev of eventsOn(ds)) {
      for (const before of EVENT_BEFORE) {
        const at = parseDate(ds); at.setDate(at.getDate() - before);
        const atDs = toDateStr(at);
        if (atOf(atDs, time) <= now || i - before > 366) continue;
        const name = eventName(ev);
        const when = before === 0 ? '오늘은' : before === 1 ? '내일은' : '일주일 뒤면';
        const count = eventCount(ev, ds);
        out.push({
          at: `${atDs}T${time}`,
          title: `${when} ${name}${ieyo(name)} ${before === 0 ? eventIcon(ev) : ''}`.trim(),
          body: `${fmtDate(ds)}${count ? ' · ' + count : ''}`,
          open: 'calendar:' + ds,
        });
      }
    }
  }
  return out.sort((a, b) => a.at.localeCompare(b.at)).slice(0, 120);
}

let notifyTimer = null;
function syncNotify() {
  if (!inApp() || !state.loaded) return;
  clearTimeout(notifyTimer);
  notifyTimer = setTimeout(() => {
    const s = notifySettings();
    const items = [...(s.word.on ? wordReminders(s.word.time) : []), ...(s.turn.on ? turnReminders(s.turn.time) : []), ...(s.events.on ? eventReminders(s.events.time) : [])];
    window.FamilyApp.postMessage('notify:' + JSON.stringify({ items }));
  }, 300);
}

// 알림을 눌렀을 때 앱이 부름
window.familyOpen = target => {
  if (cmp.dirty) return; // 작성 중인 글은 그대로 둠
  if (sheetStack.length) {
    const n = sheetStack.length;
    while (sheetStack.length) hideSheet(sheetStack[sheetStack.length - 1]);
    history.go(-n);
  }
  if (target === 'home' || target.startsWith('post:')) {
    setView('home', { keepScroll: false });
    const id = target.slice(5);
    const show = () => { const p = id && state.posts.find(x => x.id === id); if (p) openDetail(p); return p; };
    if (!show() && window.shareSync) shareSync().then(() => setTimeout(show, 300));
  } else if (target === 'question') {
    setView('words', { keepScroll: false });
    if (canSetQuestion(tomorrowStr())) setTimeout(() => openQuestionSheet(tomorrowStr()), 350);
  } else if (target === 'word') {
    setView('words', { keepScroll: false });
    if (!myWordOn(todayStr())) setTimeout(() => openWordSheet({ date: todayStr() }), 350);
  } else if (/^calendar:\d{4}-\d{2}-\d{2}$/.test(target)) {
    openDay(target.slice(9));
  }
};

/* ---------- 더보기 > 알림 설정 ---------- */
function renderNotify() {
  const card = $('#notify-card');
  $('#notify-hint').textContent = inApp() ? '' : '한마디 · 질문 차례 · 기념일 알림은 안드로이드 앱에서 받을 수 있어요.';
  if (!inApp()) { card.hidden = true; return; }
  card.hidden = false;
  const s = notifySettings();
  const toggle = (on, onchange) => h('label', { class: 'switch' },
    h('input', { type: 'checkbox', checked: on, onchange: e => onchange(e.target.checked) }), h('i'));
  const timeInput = (value, onchange) => h('input', { type: 'time', class: 'n-time', value, onchange: e => { if (e.target.value) onchange(e.target.value); } });
  const row = (title, sub, on, onToggle, controls) => h('div', { class: 'n-row' + (on ? '' : ' off') },
    h('div', { class: 'n-head' }, h('div', {}, h('span', {}, title), h('small', {}, sub)), toggle(on, onToggle)),
    on ? h('div', { class: 'n-controls' }, controls) : null);
  const update = fn => { fn(s); saveNotifySettings(s); renderNotify(); };

  card.replaceChildren(
    h('div', { class: 'n-title' }, '알림'),
    row('오늘의 한마디', '매일', s.word.on, v => update(x => { x.word.on = v; }), [
      timeInput(s.word.time, v => update(x => { x.word.time = v; })),
    ]),
    row('내 질문 차례', '차례 전날 (이미 정했으면 울리지 않아요)', s.turn.on, v => update(x => { x.turn.on = v; }), [
      timeInput(s.turn.time, v => update(x => { x.turn.time = v; })),
    ]),
    row('생일 · 기념일', '1주일 전 · 전날 · 당일', s.events.on, v => update(x => { x.events.on = v; }), [
      timeInput(s.events.time, v => update(x => { x.events.time = v; })),
    ]),
    row('가족 새 게시물', '가족이 사진을 올리면 (15분쯤 늦게 올 수 있어요)', s.posts.on, v => update(x => { x.posts.on = v; }), []),
  );
}

renderNotify();
if (state.loaded) { syncNotify(); syncFamilyConfig(); }
