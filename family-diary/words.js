'use strict';
/* ---------- 오늘의 한마디 ----------
   하루에 한 사람당 한마디. 기록: { id, date, text, mood, author?, createdAt, updatedAt }
   날마다 바뀌는 '오늘의 질문'은 날짜로 정해져서 가족 모두 같은 질문을 봐요. */

const QUESTIONS = [
  '오늘 가장 기억에 남는 순간은?', '오늘 나를 웃게 한 건 뭐였어요?', '오늘 먹은 것 중 제일 맛있었던 건?',
  '오늘 고마웠던 사람이 있나요?', '오늘 나에게 칭찬 한마디를 해 준다면?', '요즘 가장 듣고 싶은 말은?',
  '오늘 가족에게 하고 싶은 말은?', '오늘 기분을 날씨로 표현하면?', '이번 주말에 하고 싶은 건?',
  '요즘 빠져 있는 것이 있나요?', '오늘 새로 알게 된 것은?', '오늘 조금 힘들었던 일이 있었나요?',
  '지금 가장 먹고 싶은 음식은?', '가족과 함께 가 보고 싶은 곳은?', '오늘 하루를 한 단어로 말하면?',
  '어렸을 때 가장 좋아했던 놀이는?', '요즘 자주 듣는 노래는?', '오늘 잘한 일 하나만 자랑해 주세요',
  '내일 기대되는 일이 있나요?', '최근에 본 것 중 추천하고 싶은 건?', '가족 중 누구에게 고맙다고 말하고 싶나요?',
  '오늘 가장 오래 생각한 건 뭐였어요?', '소원 하나를 들어준다면?', '요즘 나를 행복하게 하는 작은 것은?',
  '오늘 몇 번 웃었나요?', '우리 가족의 좋은 점 하나를 꼽는다면?', '오늘 하늘은 어땠나요?',
  '올해 꼭 해 보고 싶은 일은?', '오늘 누군가를 도와준 일이 있나요?', '가족에게 추천하고 싶은 음식은?',
  '요즘 걱정되는 게 있다면?', '오늘 가장 편안했던 순간은?', '가장 좋아하는 계절과 이유는?',
  '함께 다시 가고 싶은 여행지는?', '오늘 들은 말 중에 기억에 남는 말은?', '오늘 나에게 준 작은 선물은?',
  '10년 뒤 우리 가족은 어떤 모습일까요?', '오늘 하루 점수를 매긴다면 몇 점?', '오늘 가장 바빴던 때는?',
  '가족이랑 같이 하고 싶은 일 하나는?', '요즘 배우고 싶은 것이 있나요?', '오늘 저녁 메뉴는 뭐였어요?',
  '오늘의 나에게 수고했다고 한마디!', '가장 최근에 크게 웃었던 일은?', '오늘 가장 예뻤던 장면은?',
  '요즘 고민 하나를 나눈다면?', '다음 가족 외식 메뉴를 고른다면?', '오늘 자기 전에 하고 싶은 말은?',
];
const MOODS = ['😊', '😆', '🥰', '😌', '😴', '😢', '😤', '🤒'];
const WORD_MAX = 100;

function questionFor(ds) {
  const n = Math.round(parseDate(ds).getTime() / 86400000);
  return QUESTIONS[((n % QUESTIONS.length) + QUESTIONS.length) % QUESTIONS.length];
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
    h('div', { class: 'word-q' }, h('small', {}, '오늘의 질문'), h('strong', {}, questionFor(ds))),
    writtenStatus(ds),
    (home ? words : others).length ? h('div', { class: 'word-list' }, (home ? words : others).map(w => wordItem(w, { compact: home }))) : null,
    mine
      ? (home ? null : h('div', { class: 'word-list mine-box' }, wordItem(mine)))
      : h('button', { class: 'btn word-btn', onclick: () => openWordSheet({ date: ds }) }, '✏️ 나도 한마디 남기기'));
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

// 날짜가 바뀐 채로 앱을 열어 두었을 때 오늘 화면을 새로
let lastDay = todayStr();
document.addEventListener('visibilitychange', () => {
  if (document.visibilityState !== 'visible' || lastDay === todayStr()) return;
  lastDay = todayStr();
  renderView();
  if (window.syncNotify) syncNotify();
});
if (state.loaded) renderView();
