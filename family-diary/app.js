'use strict';

/* ---------- 기본 유틸 ---------- */
const $ = (s, el = document) => el.querySelector(s);
const $$ = (s, el = document) => [...el.querySelectorAll(s)];
const h = (tag, attrs = {}, ...children) => {
  const el = document.createElement(tag);
  for (const [k, v] of Object.entries(attrs)) {
    if (v == null || v === false) continue;
    if (k === 'class') el.className = v;
    else if (k.startsWith('on')) el.addEventListener(k.slice(2), v);
    else if (k === 'html') el.innerHTML = v;
    else el.setAttribute(k, v === true ? '' : v);
  }
  for (const c of children.flat()) if (c != null && c !== false) el.append(c.nodeType ? c : document.createTextNode(c));
  return el;
};
const pad = n => String(n).padStart(2, '0');
const toDateStr = d => `${d.getFullYear()}-${pad(d.getMonth() + 1)}-${pad(d.getDate())}`;
const todayStr = () => toDateStr(new Date());
const parseDate = s => { const [y, m, d] = s.split('-').map(Number); return new Date(y, m - 1, d); };
const DOW = '일월화수목금토';
function fmtDate(s, { short = false } = {}) {
  const d = parseDate(s);
  const sameYear = d.getFullYear() === new Date().getFullYear();
  const base = `${sameYear ? '' : d.getFullYear() + '년 '}${d.getMonth() + 1}월 ${d.getDate()}일`;
  return short ? base : `${base} ${DOW[d.getDay()]}요일`;
}
function relDay(s) {
  const diff = Math.round((parseDate(todayStr()) - parseDate(s)) / 86400000);
  return diff === 0 ? '오늘' : diff === 1 ? '어제' : '';
}
const uid = () => Date.now().toString(36) + Math.random().toString(36).slice(2, 8);
const normTag = t => t.replace(/^#+/, '').replace(/[\s,#]+/g, '').slice(0, 20);

const urlCache = new WeakMap();
function blobURL(blob) {
  if (!blob) return '';
  let u = urlCache.get(blob);
  if (!u) { u = URL.createObjectURL(blob); urlCache.set(blob, u); }
  return u;
}

let toastTimer;
function toast(msg) {
  const el = $('#toast');
  el.textContent = msg;
  el.classList.add('show');
  clearTimeout(toastTimer);
  toastTimer = setTimeout(() => el.classList.remove('show'), 2200);
}

const ICON = {
  more: '<svg viewBox="0 0 24 24"><circle cx="6" cy="12" r="1.3"/><circle cx="12" cy="12" r="1.3"/><circle cx="18" cy="12" r="1.3"/></svg>',
  spark: '<svg viewBox="0 0 24 24" class="spark"><path d="M12 3l1.8 5.2L19 10l-5.2 1.8L12 17l-1.8-5.2L5 10l5.2-1.8z"/></svg>',
  x: '<svg viewBox="0 0 24 24"><path d="M6 6l12 12M18 6L6 18"/></svg>',
  paw: '<svg viewBox="0 0 64 64" class="paw"><path d="M32 54S10 40.5 10 25.5A11.5 11.5 0 0 1 32 19a11.5 11.5 0 0 1 22 6.5C54 40.5 32 54 32 54z"/></svg>',
};

/* ---------- 가족 (사진에 누가 나왔는지) ---------- */
const PEOPLE = [
  { id: 'dad', name: '아빠' }, { id: 'mom', name: '엄마' }, { id: 'bomi', name: '보미' }, { id: 'yunseong', name: '윤성' },
];
const personName = id => (PEOPLE.find(p => p.id === id) || {}).name || '';

/* ---------- 상태 ---------- */
const state = {
  posts: [],
  words: [],
  events: [],
  questions: [],
  polls: [],
  votes: [],
  view: 'home',
  scroll: {},
  calMonth: (() => { const d = new Date(); return new Date(d.getFullYear(), d.getMonth(), 1); })(),
  calSelected: todayStr(),
  calBg: new Map(),
  searchTags: [],
  person: '',
  postsLayout: (() => { try { return localStorage.getItem('family-posts-layout') || 'grid'; } catch { return 'grid'; } })(),
};

function sortPosts() {
  state.posts.sort((a, b) => b.date.localeCompare(a.date) || b.createdAt - a.createdAt);
}
function tagCounts() {
  const m = new Map();
  for (const p of state.posts) for (const t of p.tags) m.set(t, (m.get(t) || 0) + 1);
  return [...m.entries()].sort((a, b) => b[1] - a[1] || a[0].localeCompare(b[0], 'ko'));
}
const postsOn = date => state.posts.filter(p => p.date === date);

/* ---------- 이미지 처리 ---------- */
function loadImage(file) {
  return new Promise((resolve, reject) => {
    const url = URL.createObjectURL(file);
    const img = new Image();
    img.onload = () => { resolve(img); setTimeout(() => URL.revokeObjectURL(url), 1000); };
    img.onerror = () => { URL.revokeObjectURL(url); reject(new Error('이미지를 읽을 수 없어요')); };
    img.src = url;
  });
}
function drawScaled(img, max) {
  const w0 = img.naturalWidth || img.width, h0 = img.naturalHeight || img.height;
  const s = Math.min(1, max / Math.max(w0, h0));
  const c = document.createElement('canvas');
  c.width = Math.round(w0 * s); c.height = Math.round(h0 * s);
  c.getContext('2d').drawImage(img, 0, 0, c.width, c.height);
  return c;
}
const canvasBlob = (c, q) => new Promise(res => c.toBlob(res, 'image/jpeg', q));
async function processFile(file) {
  const img = await loadImage(file);
  const full = drawScaled(img, 1600);
  const thumb = drawScaled(img, 480);
  const [blob, thumbBlob] = await Promise.all([canvasBlob(full, 0.85), canvasBlob(thumb, 0.8)]);
  return { blob, thumb: thumbBlob, canvas: thumb };
}

/* ---------- 시트(모달) + 뒤로가기 ---------- */
const sheetStack = [];
function openSheet(el) {
  el.hidden = false;
  el.style.zIndex = 50 + sheetStack.length;
  requestAnimationFrame(() => requestAnimationFrame(() => el.classList.add('open')));
  sheetStack.push(el);
  document.body.classList.add('locked');
  history.pushState({ sheet: el.id, depth: sheetStack.length }, '');
}
function hideSheet(el) {
  el.classList.remove('open');
  const i = sheetStack.lastIndexOf(el);
  if (i >= 0) sheetStack.splice(i, 1);
  setTimeout(() => { if (!el.classList.contains('open')) el.hidden = true; }, 280);
  if (!sheetStack.length) document.body.classList.remove('locked');
}
function closeSheet(el) {
  if (sheetStack[sheetStack.length - 1] === el && history.state && history.state.sheet === el.id) history.back();
  else hideSheet(el);
}
window.addEventListener('popstate', () => {
  const top = sheetStack[sheetStack.length - 1];
  if (top) {
    if (top.id === 'composer' && cmp.dirty && !confirm('작성 중인 기록을 버릴까요?')) {
      history.pushState({ sheet: top.id, depth: sheetStack.length }, '');
      return;
    }
    hideSheet(top);
  }
});

function actionSheet(title, actions) {
  const wrap = h('div', { class: 'action-wrap' });
  const close = () => { wrap.classList.remove('open'); setTimeout(() => wrap.remove(), 220); };
  const panel = h('div', { class: 'action-panel' },
    h('div', { class: 'action-group' },
      title ? h('div', { class: 'action-title' }, title) : null,
      actions.map(a => h('button', { class: 'action-btn' + (a.danger ? ' danger' : ''), onclick: () => { close(); a.run(); } }, a.label))),
    h('button', { class: 'action-btn cancel', onclick: close }, '취소'));
  wrap.append(h('div', { class: 'action-dim', onclick: close }), panel);
  document.body.append(wrap);
  requestAnimationFrame(() => wrap.classList.add('open'));
}

/* ---------- 탭 ---------- */
const TITLES = { home: '평호경현보미윤성', posts: '게시물', calendar: '캘린더', words: '오늘의 한마디', more: '더보기' };
function setView(v, { keepScroll = true } = {}) {
  state.scroll[state.view] = window.scrollY;
  state.view = v;
  $$('.view').forEach(s => s.classList.toggle('active', s.id === 'view-' + v));
  $$('.tab[data-view]').forEach(t => t.classList.toggle('active', t.dataset.view === v));
  $('#title').textContent = TITLES[v];
  $('#btn-settings').classList.toggle('active', v === 'more');
  renderView();
  window.scrollTo(0, keepScroll ? state.scroll[v] || 0 : 0);
}
function renderView() {
  const v = state.view;
  $('#subtitle').textContent = v === 'home' && state.posts.length ? `기록 ${state.posts.length}개` : '';
  if (v === 'home') renderFeed();
  else if (v === 'posts') renderPosts();
  else if (v === 'calendar') renderCalendar();
  else if (v === 'words') renderWords();
  else if (v === 'more') renderMore();
}
$$('.tab[data-view]').forEach(t => t.addEventListener('click', () => {
  if (t.dataset.view === state.view) window.scrollTo({ top: 0, behavior: 'smooth' });
  else setView(t.dataset.view);
}));
$('#btn-settings').addEventListener('click', () => setView(state.view === 'more' ? 'home' : 'more'));
$('#tab-add').addEventListener('click', () => {
  // 한마디 탭에서는 한마디 쓰기, 나머지는 사진 기록
  if (state.view === 'words') openWordSheet({ date: todayStr() });
  else openComposer({ date: state.view === 'calendar' ? state.calSelected : todayStr() });
});

/* ---------- 게시물 카드 ---------- */
function photoCarousel(post) {
  if (!post.photos.length) return null;
  const track = h('div', { class: 'carousel-track' },
    post.photos.map((ph, i) => h('img', { src: blobURL(ph.blob), alt: `사진 ${i + 1}`, loading: 'lazy', decoding: 'async' })));
  const box = h('div', { class: 'carousel' }, track);
  if (post.photos.length > 1) {
    const dots = h('div', { class: 'dots' }, post.photos.map((_, i) => h('i', { class: i ? '' : 'on' })));
    const count = h('span', { class: 'count' }, `1/${post.photos.length}`);
    track.addEventListener('scroll', () => {
      const i = Math.round(track.scrollLeft / track.clientWidth);
      $$('i', dots).forEach((d, j) => d.classList.toggle('on', i === j));
      count.textContent = `${i + 1}/${post.photos.length}`;
    }, { passive: true });
    box.append(dots, count);
  }
  return box;
}
function tagChips(tags, onTag) {
  return h('div', { class: 'chips' }, tags.map(t => h('button', { class: 'chip', onclick: e => { e.stopPropagation(); onTag(t); } }, '#' + t)));
}
function postCard(post, { showDate = false } = {}) {
  const mine = !window.canEditPost || canEditPost(post);
  const menu = mine ? h('button', { class: 'icon-btn sm', 'aria-label': '메뉴', html: ICON.more, onclick: () => postMenu(post) }) : null;
  const who = window.authorName && window.shared && shared() ? authorName(post) : '';
  return h('article', { class: 'post card' },
    photoCarousel(post),
    h('div', { class: 'post-body' },
      h('div', { class: 'post-meta' },
        h('span', { class: 'post-when' },
          who ? h('b', { class: 'post-author' }, who) : null,
          showDate ? h('span', { class: 'post-date' }, fmtDate(post.date)) : h('span', { class: 'post-time' }, timeLabel(post))),
        menu),
      post.text ? h('p', { class: 'post-text' }, post.text) : null,
      (post.people || []).length ? h('div', { class: 'post-people' }, PEOPLE.filter(p => post.people.includes(p.id)).map(p =>
        h('button', { class: 'person-chip', onclick: e => { e.stopPropagation(); showPerson(p.id); } }, p.name))) : null,
      post.tags.length ? tagChips(post.tags, searchByTag) : null));
}
// 그 사람이 나온 사진만 게시물 탭에서
function showPerson(id) {
  if (sheetStack.length) {
    const n = sheetStack.length;
    while (sheetStack.length) hideSheet(sheetStack[sheetStack.length - 1]);
    history.go(-n);
  }
  state.person = id;
  state.searchTags = [];
  $('#tag-search').value = '';
  setView('posts', { keepScroll: false });
}
function timeLabel(p) {
  const d = new Date(p.createdAt);
  return `${d.getHours() < 12 ? '오전' : '오후'} ${(d.getHours() % 12) || 12}:${pad(d.getMinutes())}에 기록`;
}
function postMenu(post) {
  actionSheet(fmtDate(post.date), [
    { label: '수정하기', run: () => openComposer({ post }) },
    { label: '삭제하기', danger: true, run: () => deletePost(post) },
  ]);
}
async function deletePost(post) {
  if (window.canEditPost && !canEditPost(post)) return toast('쓴 사람만 삭제할 수 있어요');
  if (!confirm('이 기록을 삭제할까요? 사진도 함께 지워져요.')) return;
  await DB.remove(post.id);
  if (window.shareQueuePost) shareQueuePost(post, null, true);
  state.posts = state.posts.filter(p => p.id !== post.id);
  state.calBg.delete(post.date);
  if ($('#detail').classList.contains('open')) closeSheet($('#detail'));
  renderView();
  toast('삭제했어요');
}
function openDetail(post) {
  $('#dt-title').textContent = fmtDate(post.date, { short: true });
  const body = $('#dt-body');
  body.replaceChildren(postCard(post, { showDate: true }));
  body.dataset.id = post.id;
  if (!$('#detail').classList.contains('open')) openSheet($('#detail'));
}
$('#dt-close').addEventListener('click', () => closeSheet($('#detail')));

/* ---------- 홈 피드 ---------- */
function emptyState(msg, sub, withButton = true) {
  return h('div', { class: 'empty' },
    h('div', { class: 'empty-icon', html: ICON.paw }),
    h('p', {}, msg), sub ? h('small', {}, sub) : null,
    withButton ? h('button', { class: 'btn', onclick: () => openComposer({ date: todayStr() }) }, '첫 기록 남기기') : null);
}
function renderFeed() {
  const feed = $('#feed');
  if (!state.posts.length) {
    feed.replaceChildren(emptyState('아직 기록이 없어요', '우리 가족의 오늘을 사진 한 장으로 남겨 볼까요?'));
    return;
  }
  const frag = document.createDocumentFragment();
  let cur = null;
  for (const p of state.posts) {
    if (p.date !== cur) {
      cur = p.date;
      const rel = relDay(cur);
      frag.append(h('h2', { class: 'date-head' }, fmtDate(cur), rel ? h('span', { class: 'rel' }, rel) : null));
    }
    frag.append(postCard(p));
  }
  feed.replaceChildren(frag);
}

/* ---------- 검색 ---------- */
function searchByTag(tag) {
  if (sheetStack.length) {
    const n = sheetStack.length;
    while (sheetStack.length) hideSheet(sheetStack[sheetStack.length - 1]);
    history.go(-n);
  }
  state.searchTags = [tag];
  $('#tag-search').value = '';
  setView('posts', { keepScroll: false });
}
function renderPosts() {
  const q = normTag($('#tag-search').value).toLowerCase();
  const counts = tagCounts();
  const sel = state.searchTags;

  $('#search-selected').replaceChildren(...sel.map(t =>
    h('button', { class: 'chip selected', onclick: () => { state.searchTags = sel.filter(x => x !== t); renderPosts(); } },
      '#' + t, h('span', { class: 'chip-x', html: ICON.x }))));

  const suggest = q ? counts.filter(([t]) => t.toLowerCase().includes(q) && !sel.includes(t)).slice(0, 12) : [];
  $('#search-suggest').replaceChildren(...(q && !suggest.length
    ? [h('small', { class: 'muted' }, `'${q}' 태그가 없어요`)]
    : suggest.map(([t, n]) => h('button', { class: 'chip', onclick: () => addSearchTag(t) }, '#' + t, h('em', {}, n)))));

  // 검색어가 없을 때: 자주 쓴 태그를 가로로 넘겨 볼 수 있게
  const row = q ? [] : counts.filter(([t]) => !sel.includes(t)).slice(0, 30);
  $('#tag-row').replaceChildren(...row.map(([t, n]) => h('button', { class: 'chip', onclick: () => addSearchTag(t) }, '#' + t, h('em', {}, n))));

  const pf = $('#person-filter');
  if (!pf.options.length) pf.append(h('option', { value: '' }, '모두'), ...PEOPLE.map(p => h('option', { value: p.id }, p.name)));
  pf.value = state.person;
  pf.classList.toggle('on', !!state.person);
  const found = state.posts.filter(p => sel.every(t => p.tags.includes(t)) && (!state.person || (p.people || []).includes(state.person)));
  $('#posts-count').textContent = sel.length || state.person ? `${found.length}개` : `전체 게시물 ${found.length}개`;
  $$('.layout-toggle button').forEach(b => b.classList.toggle('on', b.dataset.layout === state.postsLayout));
  const res = $('#posts-results');
  if (!state.posts.length) { res.replaceChildren(emptyState('아직 게시물이 없어요', '+ 버튼으로 우리 가족의 첫 사진을 올려 보세요')); return; }
  if (!found.length) { res.replaceChildren(h('p', { class: 'muted center pad' }, state.person && !sel.length ? `${personName(state.person)} 사진이 아직 없어요` : '조건에 맞는 게시물이 없어요')); return; }
  res.replaceChildren(state.postsLayout === 'grid'
    ? h('div', { class: 'grid' }, found.map(gridItem))
    : h('div', {}, found.map(p => postCard(p, { showDate: true }))));
}
$$('.layout-toggle button').forEach(b => b.addEventListener('click', () => {
  state.postsLayout = b.dataset.layout;
  try { localStorage.setItem('family-posts-layout', state.postsLayout); } catch {}
  renderPosts();
}));
function gridItem(p) {
  const ph = p.photos[0];
  return h('button', { class: 'grid-item', onclick: () => openDetail(p), 'aria-label': fmtDate(p.date) },
    ph ? h('img', { src: blobURL(ph.thumb || ph.blob), alt: '', loading: 'lazy' }) : h('span', { class: 'grid-text' }, p.text),
    p.photos.length > 1 ? h('span', { class: 'multi' }) : null,
    h('span', { class: 'grid-date' }, fmtDate(p.date, { short: true })));
}
function addSearchTag(t) {
  if (!state.searchTags.includes(t)) state.searchTags.push(t);
  $('#tag-search').value = '';
  renderPosts();
}
$('#tag-search').addEventListener('input', renderPosts);
$('#person-filter').addEventListener('change', e => { state.person = e.target.value; renderPosts(); });
$('#tag-search').addEventListener('keydown', e => {
  if (e.key !== 'Enter' || e.isComposing) return;
  e.preventDefault();
  const q = normTag(e.target.value);
  if (!q) return;
  const counts = tagCounts();
  const exact = counts.find(([t]) => t === q);
  const first = counts.find(([t]) => t.toLowerCase().includes(q.toLowerCase()) && !state.searchTags.includes(t));
  if (exact || first) addSearchTag((exact || first)[0]);
  e.target.blur();
});

/* ---------- 캘린더 ---------- */
function renderCalendar() {
  const m = state.calMonth;
  const y = m.getFullYear(), mo = m.getMonth();
  $('#cal-label').textContent = `${y}년 ${mo + 1}월`;
  const first = new Date(y, mo, 1).getDay();
  const days = new Date(y, mo + 1, 0).getDate();
  const today = todayStr();

  const byDate = new Map();
  for (const p of state.posts) {
    if (!p.date.startsWith(`${y}-${pad(mo + 1)}`)) continue;
    if (!byDate.has(p.date)) byDate.set(p.date, []);
    byDate.get(p.date).push(p);
  }

  const cells = [];
  for (let i = 0; i < first; i++) cells.push(h('span', { class: 'cal-cell blank' }));
  for (let d = 1; d <= days; d++) {
    const ds = `${y}-${pad(mo + 1)}-${pad(d)}`;
    const posts = byDate.get(ds) || [];
    const photos = posts.flatMap(p => p.photos);
    // 그날 사진 중 하나를 랜덤으로 골라 흐리게 배경으로 (달을 넘기기 전까지는 같은 사진 유지)
    let bg = null;
    if (photos.length) {
      bg = state.calBg.get(ds);
      if (!bg || !photos.includes(bg)) { bg = photos[Math.floor(Math.random() * photos.length)]; state.calBg.set(ds, bg); }
    }
    const dow = (first + d - 1) % 7;
    const hol = holidayShort(ds);
    cells.push(h('button', {
      class: ['cal-cell', posts.length && 'has', ds === today && 'today', ds === state.calSelected && 'selected', dow === 0 && 'sun', dow === 6 && 'sat', hol && 'holiday'].filter(Boolean).join(' '),
      'data-date': ds, 'aria-label': `${mo + 1}월 ${d}일${posts.length ? `, 기록 ${posts.length}개` : ''}${eventCalLabel(ds)}`,
      onclick: () => selectDay(ds),
    },
      bg ? h('span', { class: 'cal-bg', style: `background-image:url("${blobURL(bg.thumb || bg.blob)}")` }) : null,
      h('span', { class: 'cal-num' }, d),
      hol ? h('span', { class: 'cal-hol' }, hol) : null,
      posts.length > 1 ? h('span', { class: 'cal-badge' }, posts.length) : null,
      eventCalMarks(ds)));
  }
  $('#cal-grid').replaceChildren(...cells);
  renderPollButton();
  renderCalDay();
}
function selectDay(ds) {
  state.calSelected = ds;
  $$('.cal-cell[data-date]').forEach(c => c.classList.toggle('selected', c.dataset.date === ds));
  renderCalDay();
}
function renderCalDay() {
  const ds = state.calSelected;
  const rel = relDay(ds);
  $('#cal-day-title').textContent = fmtDate(ds) + (rel ? ` · ${rel}` : '');
  const posts = postsOn(ds);
  const extra = [eventDayBlock(ds), wordsDayBlock(ds)].filter(Boolean);
  $('#cal-day-posts').replaceChildren(...extra, ...(posts.length
    ? posts.map(p => postCard(p))
    : [h('p', { class: 'muted center pad' }, extra.length ? '이 날의 사진 기록은 없어요' : '이 날의 기록이 없어요')]));
}
function shiftMonth(n) {
  const m = state.calMonth;
  state.calMonth = new Date(m.getFullYear(), m.getMonth() + n, 1);
  state.calBg.clear();
  const grid = $('#cal-grid');
  grid.classList.remove('slide-l', 'slide-r');
  void grid.offsetWidth;
  grid.classList.add(n > 0 ? 'slide-l' : 'slide-r');
  renderCalendar();
}
$('#cal-prev').addEventListener('click', () => shiftMonth(-1));
$('#cal-next').addEventListener('click', () => shiftMonth(1));
$('#cal-label').addEventListener('click', () => {
  const d = new Date();
  state.calMonth = new Date(d.getFullYear(), d.getMonth(), 1);
  state.calSelected = todayStr();
  state.calBg.clear();
  renderCalendar();
});
$('#cal-add').addEventListener('click', () => openComposer({ date: state.calSelected }));
(() => { // 좌우 스와이프로 달 이동
  const g = $('#cal-grid');
  let sx = 0, sy = 0;
  g.addEventListener('touchstart', e => { sx = e.touches[0].clientX; sy = e.touches[0].clientY; }, { passive: true });
  g.addEventListener('touchend', e => {
    const dx = e.changedTouches[0].clientX - sx, dy = e.changedTouches[0].clientY - sy;
    if (Math.abs(dx) > 50 && Math.abs(dx) > Math.abs(dy) * 1.5) shiftMonth(dx < 0 ? 1 : -1);
  }, { passive: true });
})();

/* ---------- 더보기 ---------- */
function renderMore() {
  const photos = state.posts.reduce((n, p) => n + p.photos.length, 0);
  const days = new Set(state.posts.map(p => p.date)).size;
  const firstDate = state.posts.length ? state.posts[state.posts.length - 1].date : null;
  const stat = (n, label) => h('div', { class: 'stat' }, h('strong', {}, n), h('span', {}, label));
  $('#stats').replaceChildren(...[
    stat(state.posts.length, '기록'), stat(photos, '사진'), stat(state.words.length, '한마디'), stat(days, '기록한 날'),
    firstDate ? h('p', { class: 'since' }, `${fmtDate(firstDate)}부터 기록 중`) : null].filter(Boolean));
  const ios = /iphone|ipad|ipod/i.test(navigator.userAgent);
  const standalone = matchMedia('(display-mode: standalone)').matches || navigator.standalone || !!window.FamilyApp;
  $('#install-hint').textContent = standalone ? '' : ios
    ? 'iPhone: Safari 아래 공유 버튼 → "홈 화면에 추가"를 누르면 앱처럼 쓸 수 있어요.'
    : '브라우저 메뉴의 "홈 화면에 추가" 또는 "앱 설치"로 앱처럼 쓸 수 있어요.';
  if (window.renderShare) renderShare();
  if (window.renderNotify) renderNotify();
}
const blobToDataURL = b => new Promise(res => { const r = new FileReader(); r.onload = () => res(r.result); r.readAsDataURL(b); });
const dataURLToBlob = async u => (await fetch(u)).blob();
$('#btn-export').addEventListener('click', async () => {
  if (!state.posts.length && !state.words.length && !state.events.length) return toast('내보낼 기록이 없어요');
  toast('백업 파일을 만드는 중…');
  const posts = [];
  for (const p of state.posts) {
    posts.push({ ...p, photos: await Promise.all(p.photos.map(async ph => ({ blob: await blobToDataURL(ph.blob), thumb: ph.thumb ? await blobToDataURL(ph.thumb) : null }))) });
  }
  let shareInfo = null;
  try { shareInfo = { device: JSON.parse(localStorage.getItem('family-device')), share: JSON.parse(localStorage.getItem('family-share')) }; } catch {}
  const json = JSON.stringify({ app: 'family-diary', version: 1, exportedAt: new Date().toISOString(), posts, words: state.words, events: state.events, questions: state.questions, polls: state.polls, votes: state.votes, shareInfo });
  const name = `평호경현보미윤성-백업-${todayStr()}.json`;
  // 안드로이드 앱 안에서는 앱에 넘겨서 저장(공유 창)
  if (window.FamilyApp && window.FamilyApp.postMessage) { window.FamilyApp.postMessage('backup:' + name + '\n' + json); return; }
  const file = new File([json], name, { type: 'application/json' });
  if (navigator.canShare && navigator.canShare({ files: [file] }) && /android|iphone|ipad/i.test(navigator.userAgent)) {
    try { await navigator.share({ files: [file], title: name }); return; } catch (e) { if (e.name === 'AbortError') return; }
  }
  const a = h('a', { href: URL.createObjectURL(file), download: name });
  document.body.append(a); a.click(); a.remove();
  setTimeout(() => URL.revokeObjectURL(a.href), 5000);
});
$('#import-file').addEventListener('change', async e => {
  const f = e.target.files[0];
  e.target.value = '';
  if (!f) return;
  try {
    const data = JSON.parse(await f.text());
    if (data.app !== 'family-diary' || !Array.isArray(data.posts)) throw new Error('형식 오류');
    const words = Array.isArray(data.words) ? data.words : [];
    const events = Array.isArray(data.events) ? data.events : [];
    const extra = [words.length ? `한마디 ${words.length}개` : '', events.length ? `기념일 ${events.length}개` : ''].filter(Boolean).join(', ');
    if (!confirm(`사진 기록 ${data.posts.length}개${extra ? `, ${extra}` : ''}를 불러올까요? 같은 기록은 덮어써요.`)) return;
    for (const w of words) if (w && w.id && w.date) { await DB.words.put(w); if (window.shareQueueRecord) shareQueueRecord('word', w); }
    for (const e of events) if (e && e.id && e.kind) { await DB.events.put(e); if (window.shareQueueRecord) shareQueueRecord('event', e); }
    for (const q of Array.isArray(data.questions) ? data.questions : []) if (q && q.id && q.date) { await DB.questions.put(q); if (window.shareQueueRecord) shareQueueRecord('question', q); }
    for (const p of Array.isArray(data.polls) ? data.polls : []) if (p && p.id && p.options) { await DB.polls.put(p); if (window.shareQueueRecord) shareQueueRecord('poll', p); }
    for (const v of Array.isArray(data.votes) ? data.votes : []) if (v && v.id && v.poll) { await DB.votes.put(v); if (window.shareQueueRecord) shareQueueRecord('vote', v); }
    for (const p of data.posts) {
      const post = { ...p, tags: p.tags || [], photos: await Promise.all((p.photos || []).map(async ph => ({ blob: await dataURLToBlob(ph.blob), thumb: ph.thumb ? await dataURLToBlob(ph.thumb) : null }))) };
      await DB.put(post);
    }
    // 공유 중이 아닌 폰에 불러오면 공유 정보도 되살림 (같은 사람으로 이어서 공유)
    const si = data.shareInfo;
    if (si && si.device && si.share && si.share.registered && !localStorage.getItem('family-share')) {
      try {
        localStorage.setItem('family-device', JSON.stringify(si.device));
        localStorage.setItem('family-share', JSON.stringify({ ...si.share, lastPull: null, lastPostPull: null, removed: false }));
      } catch {}
    }
    await loadPosts();
    toast('백업을 불러왔어요');
  } catch (err) {
    console.error(err);
    toast('백업 파일을 읽지 못했어요');
  }
});
let installEvt = null;
window.addEventListener('beforeinstallprompt', e => { e.preventDefault(); installEvt = e; $('#btn-install').hidden = false; });
$('#btn-install').addEventListener('click', async () => {
  if (!installEvt) return;
  installEvt.prompt();
  await installEvt.userChoice;
  installEvt = null; $('#btn-install').hidden = true;
});

/* ---------- 글쓰기 ---------- */
const cmp = { editing: null, photos: [], tags: [], people: new Set(), aiTags: new Map(), labels: new Set(), pending: 0, dirty: false };

function openComposer({ post = null, date = todayStr() } = {}) {
  cmp.editing = post;
  cmp.photos = post ? post.photos.map(p => ({ ...p })) : [];
  cmp.tags = post ? [...post.tags] : [];
  cmp.people = new Set(post && post.people ? post.people : []);
  cmp.aiTags = new Map();
  cmp.labels = new Set(post && post.ai ? post.ai : []);
  cmp.pending = 0;
  cmp.dirty = false;
  $('#cmp-title').textContent = post ? '기록 수정' : '새 기록';
  $('#cmp-date').value = post ? post.date : date;
  $('#cmp-date').max = todayStr();
  $('#cmp-text').value = post ? post.text : '';
  $('#cmp-tag-input').value = '';
  updateCount();
  renderCmpPhotos();
  renderCmpTags();
  renderCmpPeople();
  renderSuggestions();
  $('#composer .sheet-body').scrollTop = 0;
  openSheet($('#composer'));
  if (!post) Analyzer.loadModel().catch(() => {}); // 미리 모델을 받아 두기
}
function updateCount() { $('#cmp-count').textContent = `${$('#cmp-text').value.length}/300`; }
function renderCmpPhotos() {
  const strip = $('#cmp-photos');
  $$('.photo-tile', strip).forEach(t => t.remove());
  const add = $('.photo-add', strip);
  cmp.photos.forEach((ph, i) => {
    strip.insertBefore(h('div', { class: 'photo-tile' + (ph.loading ? ' loading' : '') },
      ph.thumb || ph.blob ? h('img', { src: blobURL(ph.thumb || ph.blob), alt: '' }) : null,
      i === 0 && !ph.loading ? h('span', { class: 'cover' }, '대표') : null,
      h('button', { class: 'tile-x', 'aria-label': '사진 빼기', html: ICON.x, onclick: () => { cmp.photos.splice(i, 1); cmp.dirty = true; renderCmpPhotos(); } })), add);
  });
  add.hidden = cmp.photos.length >= 10;
}
function renderCmpPeople() {
  $('#cmp-people').replaceChildren(...PEOPLE.map(p => h('label', { class: 'person-check' + (cmp.people.has(p.id) ? ' on' : '') },
    h('input', { type: 'checkbox', checked: cmp.people.has(p.id), onchange: e => {
      if (e.target.checked) cmp.people.add(p.id); else cmp.people.delete(p.id);
      cmp.dirty = true;
      renderCmpPeople();
    } }), p.name)));
}
function renderCmpTags() {
  $('#cmp-tags').replaceChildren(...cmp.tags.map((t, i) =>
    h('button', { class: 'chip selected', onclick: () => { cmp.tags.splice(i, 1); cmp.dirty = true; renderCmpTags(); renderSuggestions(); } },
      '#' + t, h('span', { class: 'chip-x', html: ICON.x }))));
}
function addCmpTag(raw) {
  const t = normTag(raw);
  if (!t || cmp.tags.includes(t)) return;
  if (cmp.tags.length >= 15) return toast('태그는 15개까지 달 수 있어요');
  cmp.tags.push(t);
  cmp.dirty = true;
  renderCmpTags();
  renderSuggestions();
}
function renderSuggestions() {
  const scores = new Map(), kind = new Map();
  const put = (t, s, k) => { if ((scores.get(t) || 0) < s) { scores.set(t, s); kind.set(t, k); } };
  for (const [t, s] of cmp.aiTags) put(t, s, 'ai');
  // 비슷한 사진(인식 결과가 겹치는 지난 기록)에 달았던 태그
  if (cmp.labels.size) {
    for (const p of state.posts) {
      if (!p.ai || (cmp.editing && p.id === cmp.editing.id)) continue;
      const overlap = p.ai.filter(l => cmp.labels.has(l)).length;
      if (overlap) for (const t of p.tags) put(t, Math.min(0.9, 0.25 * overlap + (scores.get(t) || 0) * 0.5), 'similar');
    }
  }
  for (const [t, s] of Analyzer.dateTags($('#cmp-date').value)) put(t, s, 'date');
  tagCounts().slice(0, 8).forEach(([t], i) => put(t, 0.12 - i * 0.01, 'frequent'));

  const list = [...scores.entries()].filter(([t]) => !cmp.tags.includes(t)).sort((a, b) => b[1] - a[1]).slice(0, 16);
  $('#cmp-suggest').hidden = !list.length && !cmp.pending;
  $('#cmp-analyzing').hidden = !cmp.pending;
  $('#cmp-suggest-list').replaceChildren(...list.map(([t]) => {
    const k = kind.get(t);
    return h('button', { class: 'chip suggest-chip ' + k, onclick: () => addCmpTag(t), title: k === 'ai' ? '사진 분석' : k === 'similar' ? '비슷한 사진에서' : '' },
      k === 'ai' || k === 'similar' ? h('span', { html: ICON.spark }) : null, '#' + t);
  }));
}
async function onPickPhotos(e) {
  const files = [...e.target.files].slice(0, 10 - cmp.photos.length);
  e.target.value = '';
  if (!files.length) return;
  cmp.dirty = true;
  const slots = files.map(() => ({ loading: true }));
  cmp.photos.push(...slots);
  cmp.pending += files.length;
  renderCmpPhotos(); renderSuggestions();
  for (let i = 0; i < files.length; i++) {
    const slot = slots[i];
    try {
      const { blob, thumb, canvas } = await processFile(files[i]);
      Object.assign(slot, { blob, thumb, loading: false });
      renderCmpPhotos();
      const { tags, labels } = await Analyzer.analyze(canvas);
      for (const [t, s] of tags) cmp.aiTags.set(t, Math.max(cmp.aiTags.get(t) || 0, s));
      labels.forEach(l => cmp.labels.add(l));
    } catch (err) {
      console.error(err);
      const idx = cmp.photos.indexOf(slot);
      if (idx >= 0) cmp.photos.splice(idx, 1);
      toast('사진을 불러오지 못했어요');
      renderCmpPhotos();
    } finally {
      cmp.pending--;
      renderSuggestions();
    }
  }
}
$('#cmp-file').addEventListener('change', onPickPhotos);
$('#cmp-text').addEventListener('input', () => { cmp.dirty = true; updateCount(); });
$('#cmp-date').addEventListener('change', () => { cmp.dirty = true; renderSuggestions(); });
const tagInput = $('#cmp-tag-input');
tagInput.addEventListener('keydown', e => {
  if (e.isComposing || e.keyCode === 229) return;
  if (e.key === 'Enter' || e.key === ',') { e.preventDefault(); addCmpTag(tagInput.value); tagInput.value = ''; }
  else if (e.key === 'Backspace' && !tagInput.value && cmp.tags.length) { cmp.tags.pop(); renderCmpTags(); renderSuggestions(); }
});
tagInput.addEventListener('input', () => {
  const v = tagInput.value;
  if (/[\s,]/.test(v)) {
    const parts = v.split(/[\s,]+/);
    const last = parts.pop();
    parts.forEach(addCmpTag);
    tagInput.value = last;
  }
});
tagInput.addEventListener('blur', () => { if (tagInput.value.trim()) { addCmpTag(tagInput.value); tagInput.value = ''; } });
$('#composer .tag-input').addEventListener('click', e => { if (e.target.classList.contains('tag-input')) tagInput.focus(); });

$('#cmp-cancel').addEventListener('click', () => {
  if (cmp.dirty && !confirm('작성 중인 기록을 버릴까요?')) return;
  cmp.dirty = false;
  closeSheet($('#composer'));
});
$('#cmp-save').addEventListener('click', async () => {
  if (cmp.pending && cmp.photos.some(p => p.loading)) return toast('사진을 준비하고 있어요. 잠시만요!');
  if (tagInput.value.trim()) { addCmpTag(tagInput.value); tagInput.value = ''; }
  const text = $('#cmp-text').value.trim();
  const photos = cmp.photos.filter(p => p.blob).map(({ blob, thumb, remote }) => (remote ? { blob, thumb, remote } : { blob, thumb }));
  if (!photos.length && !text) return toast('사진이나 내용을 남겨 주세요');
  const date = $('#cmp-date').value || todayStr();
  const prev = cmp.editing;
  const post = {
    id: prev ? prev.id : uid(),
    date, text, tags: [...cmp.tags], photos,
    people: PEOPLE.map(p => p.id).filter(id => cmp.people.has(id)),
    ai: [...cmp.labels].slice(0, 20),
    createdAt: prev ? prev.createdAt : Date.now(),
    updatedAt: Date.now(),
  };
  const author = prev ? prev.author : window.myAuthor && myAuthor();
  if (author) post.author = author;
  try {
    await DB.put(post);
  } catch (err) {
    console.error(err);
    return toast('저장하지 못했어요. 저장 공간을 확인해 주세요');
  }
  if (navigator.storage && navigator.storage.persist) navigator.storage.persist().catch(() => {});
  state.posts = state.posts.filter(p => p.id !== post.id);
  state.posts.push(post);
  sortPosts();
  state.calBg.delete(date);
  if (prev) state.calBg.delete(prev.date);
  if (window.shareQueuePost) shareQueuePost(post, prev);
  cmp.dirty = false;
  closeSheet($('#composer'));
  if ($('#detail').classList.contains('open') && $('#dt-body').dataset.id === post.id) openDetail(post);
  if (!prev && state.view === 'calendar') {
    state.calSelected = date;
    const d = parseDate(date);
    state.calMonth = new Date(d.getFullYear(), d.getMonth(), 1);
  }
  if (!prev && state.view === 'more') setView('home', { keepScroll: false });
  else renderView();
  toast(prev ? '수정했어요' : '기록했어요');
});

/* ---------- 시작 ---------- */
async function loadPosts() {
  const [posts, words, events, questions, polls, votes] = await Promise.all([DB.all(), DB.words.all(), DB.events.all(), DB.questions.all(), DB.polls.all(), DB.votes.all()]);
  state.posts = posts.map(p => ({ ...p, tags: p.tags || [], photos: p.photos || [] }));
  state.words = words;
  state.events = events;
  state.questions = questions;
  state.polls = polls;
  state.votes = votes;
  await seedBirthdays();
  sortPosts();
  state.calBg.clear();
  state.loaded = true;
  renderView();
  if (window.syncNotify) syncNotify();
  if (window.shareSync) shareSync();
}
history.replaceState({ root: true }, '');
loadPosts().catch(err => {
  console.error(err);
  $('#feed').replaceChildren(emptyState('저장소를 열 수 없어요', '사생활 보호(시크릿) 모드에서는 기록을 저장할 수 없어요.', false));
});
if ('serviceWorker' in navigator && location.protocol !== 'file:') {
  const hadController = !!navigator.serviceWorker.controller;
  let reloaded = false;
  navigator.serviceWorker.addEventListener('controllerchange', () => {
    if (!hadController || reloaded) return;
    // 작성 중인 글이 있으면 날리지 않도록 새로고침을 미룸
    if (cmp.dirty || sheetStack.length) { toast('새 버전이 있어요. 앱을 다시 열면 적용돼요'); return; }
    reloaded = true;
    location.reload();
  });
  navigator.serviceWorker.register('sw.js', { updateViaCache: 'none' })
    .then(reg => { document.addEventListener('visibilitychange', () => { if (document.visibilityState === 'visible') reg.update().catch(() => {}); }); })
    .catch(() => {});
}
