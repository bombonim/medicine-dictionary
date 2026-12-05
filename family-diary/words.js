'use strict';
/* ---------- 오늘의 한마디 ----------
   하루에 한 사람당 한마디. 기록: { id, date, text, mood, author?, createdAt, updatedAt }
   오늘의 질문: 가족이 하루씩 돌아가며 맡고, 자기 차례인 날의 질문을 하루 전에 정해요.
   정한 질문: { id: 'q-YYYY-MM-DD', date, text, author?, createdAt, updatedAt }
   정하지 않은 날은 기본 질문(questions.js)이 날짜에 따라 나와요. */

const MOODS = ['😊', '😆', '🥰', '😌', '😴', '😢', '😤', '🤒'];
const WORD_MAX = 100;

const dayNum = ds => Math.round(parseDate(ds).getTime() / 86400000);
const mod = (a, n) => ((a % n) + n) % n;
const customQuestion = ds => state.questions.find(q => q.date === ds && q.text);
function defaultQuestion(ds) { return QUESTIONS[mod(dayNum(ds), QUESTIONS.length)]; }
function questionFor(ds) { const q = customQuestion(ds); return q ? q.text : defaultQuestion(ds); }
const tomorrowStr = () => { const d = new Date(); d.setDate(d.getDate() + 1); return toDateStr(d); };

/* ---------- 질문 차례 ---------- */
// 가족 공유 중이면 등록한 순서대로 하루씩 돌아가요. 혼자 쓰면 매일 내 차례.
function turnFor(ds) {
  const s = window.shared && shared();
  const ms = s && !s.removed ? s.members || [] : [];
  if (!ms.length) return { device: myDevice(), name: '나', me: true };
  const m = ms[mod(dayNum(ds), ms.length)];
  return { ...m, me: m.device === myDevice() };
}
// 그 날 질문을 내가 지금 정할 수 있는지: 내 차례이고, 오늘이 그 전날
const canSetQuestion = ds => ds === tomorrowStr() && turnFor(ds).me;
// 받침 있으면 '이', 없으면 '가'
function iga(word) {
  const c = word.trim().slice(-1).charCodeAt(0);
  return c >= 0xac00 && c <= 0xd7a3 && (c - 0xac00) % 28 ? '이' : '가';
}
function questionBy(ds) {
  const q = customQuestion(ds);
  if (!q) return '';
  if (!q.author || canEditPost(q)) return '내가';
  const name = authorName(q) || '가족';
  return name + iga(name);
}
const isMine = w => (window.canEditPost ? canEditPost(w) : true);
const wordsOn = ds => state.words.filter(w => w.date === ds).sort((a, b) => a.createdAt - b.createdAt);
const myWordOn = ds => state.words.find(w => w.date === ds && isMine(w));
const wordAuthor = w => (window.authorName && window.shared && shared() ? authorName(w) || '나' : '');

/* ---------- 카드 ---------- */
function wordItem(w, { compact = false } = {}) {
  const who = wordAuthor(w);
  const mine = isMine(w);
  return h('div', { class: 'word' + (mine ? ' mine' : ''), onclick: mine ? () => wordMenu(w) : null },
    h('span', { class: 'word-mood' }, w.mood || '💬'),
    h('div', { class: 'word-main' },
      who || !compact ? h('div', { class: 'word-meta' },
        who ? h('b', { class: 'post-author' }, who) : null,
        compact ? null : h('span', {}, timeLabel(w).replace('에 기록', ''))) : null,
      h('p', { class: 'word-text' }, w.text)));
}
function wordMenu(w) {
  actionSheet(`${fmtDate(w.date)} 한마디`, [
    { label: '수정하기', run: () => openWordSheet({ word: w }) },
    { label: '삭제하기', danger: true, run: () => deleteWord(w) },
  ]);
}
// 오늘 누가 썼는지 (공유 중일 때)
function writtenStatus(ds) {
  const s = window.shared && shared();
  if (!s || !(s.members || []).length) return null;
  const words = wordsOn(ds);
  return h('div', { class: 'who-wrote' }, s.members.map(m => {
    const done = words.some(w => (w.author ? w.author.device === m.device : m.device === myDevice()));
    return h('span', { class: 'who' + (done ? ' done' : '') }, done ? '✓ ' : '', m.name);
  }));
}
function todayWordCard({ home = false } = {}) {
  const ds = todayStr();
  const mine = myWordOn(ds);
  const words = wordsOn(ds);
  const others = words.filter(w => w !== mine);
  return h('div', { class: 'card word-card' + (home ? ' home' : '') },
    h('div', { class: 'word-q' }, h('small', {}, questionBy(ds) ? `✍️ ${questionBy(ds)} 낸 오늘의 질문` : '오늘의 질문'), h('strong', {}, questionFor(ds))),
    writtenStatus(ds),
    (home ? words : others).length ? h('div', { class: 'word-list' }, (home ? words : others).map(w => wordItem(w, { compact: home }))) : null,
    mine
      ? (home ? null : h('div', { class: 'word-list mine-box' }, wordItem(mine)))
      : h('button', { class: 'btn word-btn', onclick: () => openWordSheet({ date: ds }) }, '✏️ 나도 한마디 남기기'),
    tomorrowQuestionBox({ home }));
}
// 내일의 질문: 내 차례면 정하기/바꾸기, 아니면 누구 차례인지만 (내용은 당일에 공개)
function tomorrowQuestionBox({ home = false } = {}) {
  const tm = tomorrowStr();
  const turn = turnFor(tm);
  const set = customQuestion(tm);
  if (turn.me) {
    if (home && set) return null;
    return h('button', { class: 'tq' + (set ? '' : ' mine'), onclick: () => openQuestionSheet(tm) },
      h('span', { class: 'tq-icon' }, set ? '✅' : '🙋'),
      h('span', { class: 'tq-main' },
        h('b', {}, set ? '내일 질문을 정했어요' : '내일 질문은 내 차례예요!'),
        h('small', {}, set ? set.text : '오늘 안에 정하면 내일 가족 모두에게 보여요')),
      h('span', { class: 'tq-go' }, set ? '바꾸기' : '정하기'));
  }
  if (home) return null;
  return h('div', { class: 'tq' },
    h('span', { class: 'tq-icon' }, set ? '🤫' : '⏳'),
    h('span', { class: 'tq-main' },
      h('b', {}, set ? `${turn.name}${iga(turn.name)} 내일 질문을 정했어요` : `내일 질문은 ${turn.name} 차례예요`),
      h('small', {}, set ? '내일 공개돼요' : '정하지 않으면 기본 질문이 나와요')));
}

/* ---------- 홈 위쪽: 오늘의 기념일 + 오늘의 한마디 ---------- */
function renderHomeToday() {
  const box = $('#home-today');
  const ds = todayStr();
  const parts = [];
  const todayEv = eventsOn(ds);
  if (todayEv.length) {
    parts.push(h('div', { class: 'card ev-banner', onclick: () => openDay(ds) },
      h('span', { class: 'ev-banner-icon' }, eventIcon(todayEv[0])),
      h('div', {}, h('b', {}, `오늘은 ${todayEv.map(eventName).join(', ')}${ieyo(eventName(todayEv[todayEv.length - 1]))}`),
        h('small', {}, todayEv.map(ev => eventCount(ev, ds)).filter(Boolean).join(' · ') || '축하해요!'))));
  } else {
    // 일주일 안에 다가오는 날
    const soon = [];
    for (let i = 1; i <= 7; i++) {
      const d = new Date(); d.setDate(d.getDate() + i);
      const dd = toDateStr(d);
      for (const ev of eventsOn(dd)) soon.push({ ev, dd });
    }
    if (soon.length) {
      const { ev, dd } = soon[0];
      parts.push(h('div', { class: 'card ev-banner soft', onclick: () => openDay(dd) },
        h('span', { class: 'ev-banner-icon' }, eventIcon(ev)),
        h('div', {}, h('b', {}, `${eventName(ev)} ${ddayLabel(dd)}`),
          h('small', {}, fmtDate(dd) + (soon.length > 1 ? ` 외 ${soon.length - 1}개` : '')))));
    }
  }
  if (state.loaded) parts.push(todayWordCard({ home: true }));
  box.replaceChildren(...parts);
}
function openDay(ds) {
  const d = parseDate(ds);
  state.calMonth = new Date(d.getFullYear(), d.getMonth(), 1);
  state.calSelected = ds;
  state.calBg.clear();
  setView('calendar', { keepScroll: false });
}

/* ---------- 한마디 탭 ---------- */
function renderWords() {
  $('#words-today').replaceChildren(todayWordCard());
  const today = todayStr();
  const past = state.words.filter(w => w.date !== today).sort((a, b) => b.date.localeCompare(a.date) || a.createdAt - b.createdAt);
  const list = $('#words-list');
  if (!past.length) {
    list.replaceChildren(h('p', { class: 'muted center pad' }, state.words.length ? '' : '하루 한마디씩 남기면 여기에 차곡차곡 쌓여요'));
    return;
  }
  const frag = document.createDocumentFragment();
  let cur = null, card = null;
  for (const w of past) {
    if (w.date !== cur) {
      cur = w.date;
      const rel = relDay(cur);
      frag.append(h('h2', { class: 'date-head' }, fmtDate(cur), rel ? h('span', { class: 'rel' }, rel) : null),
        h('p', { class: 'word-q-small' }, 'Q. ' + questionFor(cur)));
      card = h('div', { class: 'card word-list' });
      frag.append(card);
    }
    card.append(wordItem(w));
  }
  list.replaceChildren(frag);
}
function wordsDayBlock(ds) {
  const words = wordsOn(ds);
  if (!words.length) return null;
  return h('div', { class: 'card cal-block word-list' },
    h('div', { class: 'word-q-small in' }, '💬 한마디 · Q. ' + questionFor(ds)), words.map(w => wordItem(w)));
}

/* ---------- 쓰기 시트 ---------- */
const ws = { editing: null, mood: '', dirty: false };
function openWordSheet({ date = todayStr(), word = null } = {}) {
  if (!word) word = myWordOn(date) || null; // 그날 이미 쓴 한마디가 있으면 고치기
  ws.editing = word;
  ws.mood = word ? word.mood || '' : '';
  $('#ws-title').textContent = word ? '한마디 수정' : '오늘의 한마디';
  const dateIn = h('input', { type: 'date', value: word ? word.date : date, max: todayStr() });
  const q = h('p', { class: 'ws-q' }, 'Q. ' + questionFor(dateIn.value));
  const moods = h('div', { class: 'moods' });
  const paintMoods = () => moods.replaceChildren(...MOODS.map(m =>
    h('button', { class: 'mood' + (ws.mood === m ? ' on' : ''), 'aria-label': '기분 ' + m, onclick: () => { ws.mood = ws.mood === m ? '' : m; paintMoods(); } }, m)));
  paintMoods();
  const count = h('small', {}, '');
  const text = h('textarea', { rows: 3, maxlength: WORD_MAX, placeholder: '질문에 답해도 좋고, 아무 말이나 좋아요' });
  text.value = word ? word.text : '';
  const upd = () => { count.textContent = `${text.value.length}/${WORD_MAX}`; };
  text.addEventListener('input', upd); upd();
  dateIn.addEventListener('change', () => {
    q.textContent = 'Q. ' + questionFor(dateIn.value || todayStr());
    const other = !ws.editing && myWordOn(dateIn.value);
    if (other) { toast('그날 쓴 한마디를 불러왔어요'); openWordSheet({ word: other }); }
  });
  $('#ws-body').replaceChildren(
    q,
    h('div', { class: 'field' }, h('span', { class: 'field-label' }, '기분'), moods),
    h('label', { class: 'field' }, h('span', { class: 'field-label' }, '한마디 ', count), text),
    h('label', { class: 'field' }, h('span', { class: 'field-label' }, '날짜'), dateIn));
  ws.inputs = { dateIn, text };
  if (!$('#wsheet').classList.contains('open')) openSheet($('#wsheet'));
  setTimeout(() => text.focus(), 320);
}
$('#ws-cancel').addEventListener('click', () => closeSheet($('#wsheet')));
$('#ws-save').addEventListener('click', async () => {
  const { dateIn, text } = ws.inputs;
  const body = text.value.trim();
  if (!body) return toast('한마디를 적어 주세요');
  const prev = ws.editing;
  const date = dateIn.value || todayStr();
  const w = { ...(prev || {}), id: prev ? prev.id : uid(), date, text: body, mood: ws.mood,
    createdAt: prev ? prev.createdAt : Date.now(), updatedAt: Date.now() };
  const author = prev ? prev.author : window.myAuthor && myAuthor();
  if (author) w.author = author;
  try { await DB.words.put(w); } catch (e) { console.error(e); return toast('저장하지 못했어요'); }
  state.words = [...state.words.filter(x => x.id !== w.id), w];
  if (window.shareQueueRecord) shareQueueRecord('word', w);
  closeSheet($('#wsheet'));
  renderView();
  if (window.syncNotify) syncNotify(); // 오늘 썼으면 오늘 알림은 건너뜀
  toast(prev ? '수정했어요' : '한마디를 남겼어요');
});
async function deleteWord(w) {
  if (!isMine(w)) return toast('쓴 사람만 삭제할 수 있어요');
  if (!confirm('이 한마디를 삭제할까요?')) return;
  await DB.words.remove(w.id);
  state.words = state.words.filter(x => x.id !== w.id);
  if (window.shareQueueRecord) shareQueueRecord('word', w, true);
  renderView();
  if (window.syncNotify) syncNotify();
  toast('삭제했어요');
}

/* ---------- 내일 질문 정하기 시트 ---------- */
const qs = { date: null, text: null };
function openQuestionSheet(ds) {
  if (!canSetQuestion(ds)) return toast('질문은 내 차례인 날의 하루 전에만 정할 수 있어요');
  qs.date = ds;
  const cur = customQuestion(ds);
  const text = h('textarea', { rows: 3, maxlength: 80, placeholder: '가족에게 묻고 싶은 질문을 적어 주세요' });
  text.value = cur ? cur.text : '';
  const count = h('small', {}, '');
  const upd = () => { count.textContent = `${text.value.length}/80`; };
  text.addEventListener('input', upd); upd();
  // 기본 질문 중에서 골라도 돼요
  let k = mod(dayNum(ds), QUESTIONS.length);
  const pick = h('button', { class: 'chip pick' }, '');
  const showPick = () => { pick.textContent = '💡 ' + QUESTIONS[k]; };
  pick.addEventListener('click', () => { text.value = QUESTIONS[k]; upd(); });
  const shuffle = h('button', { class: 'text-btn shuffle', onclick: () => { k = Math.floor(Math.random() * QUESTIONS.length); showPick(); } }, '🔄 다른 추천');
  showPick();
  $('#qs-body').replaceChildren(
    h('p', { class: 'ws-q' }, `${fmtDate(ds)}의 질문`),
    h('p', { class: 'share-desc flush' }, '내일 가족 모두가 이 질문에 한마디씩 답해요. 오늘 안에는 몇 번이든 바꿀 수 있어요.'),
    h('label', { class: 'field' }, h('span', { class: 'field-label' }, '질문 ', count), text),
    h('div', { class: 'field' }, h('span', { class: 'field-label' }, '추천 질문 (누르면 넣어져요)', shuffle), h('div', { class: 'chips' }, pick)),
    ...(cur ? [h('button', { class: 'text-btn danger-link', onclick: () => saveQuestion('') }, '기본 질문으로 되돌리기')] : []));
  qs.text = text;
  if (!$('#qsheet').classList.contains('open')) openSheet($('#qsheet'));
  setTimeout(() => text.focus(), 320);
}
async function saveQuestion(raw) {
  const ds = qs.date;
  if (!canSetQuestion(ds)) { closeSheet($('#qsheet')); return toast('이제는 질문을 바꿀 수 없어요'); }
  const text = raw.trim().replace(/\s+/g, ' ');
  const prev = state.questions.find(q => q.date === ds);
  if (prev && !canEditPost(prev)) return toast('이미 다른 가족이 정한 질문이에요');
  const q = { ...(prev || {}), id: 'q-' + ds, date: ds, text, createdAt: prev ? prev.createdAt : Date.now(), updatedAt: Date.now() };
  const author = prev && prev.author ? prev.author : window.myAuthor && myAuthor();
  if (author) q.author = author;
  await DB.questions.put(q);
  state.questions = [...state.questions.filter(x => x.id !== q.id), q];
  if (window.shareQueueRecord) shareQueueRecord('question', q);
  closeSheet($('#qsheet'));
  renderView();
  if (window.syncNotify) syncNotify();
  toast(text ? '내일 질문을 정했어요' : '기본 질문으로 되돌렸어요');
}
$('#qs-cancel').addEventListener('click', () => closeSheet($('#qsheet')));
$('#qs-save').addEventListener('click', () => {
  if (!qs.text.value.trim()) return toast('질문을 적어 주세요');
  saveQuestion(qs.text.value);
});

// 날짜가 바뀐 채로 앱을 열어 두었을 때 오늘 화면을 새로
let lastDay = todayStr();
document.addEventListener('visibilitychange', () => {
  if (document.visibilityState !== 'visible' || lastDay === todayStr()) return;
  lastDay = todayStr();
  renderView();
  if (window.syncNotify) syncNotify();
});
if (state.loaded) renderView();
