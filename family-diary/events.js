'use strict';
/* ---------- 생일 · 기념일 · 일정 ----------
   기록: { id, kind: 'birthday'|'anniv'|'memorial'|'event', title, lunar, leap, year|null, month, day, yearly, createdAt, updatedAt }
   음력은 브라우저의 중국력(Intl, ca-chinese)으로 양력 날짜를 찾아요. 한국 음력과는 아주 드물게 하루 차이가 날 수 있어요. */

const EVENT_KINDS = {
  birthday: { name: '생일', icon: '🎂', placeholder: '누구의 생일인가요? (예: 엄마)' },
  anniv: { name: '기념일', icon: '💝', placeholder: '예: 결혼기념일' },
  memorial: { name: '제사', icon: '🕯️', placeholder: '예: 할머니 (→ 할머니 제사)' },
  event: { name: '일정', icon: '📌', placeholder: '예: 가족 여행' },
};

/* ---------- 음력 ---------- */
const Lunar = (() => {
  let fmt = null;
  try {
    fmt = new Intl.DateTimeFormat('en-u-ca-chinese', { timeZone: 'UTC', year: 'numeric', month: 'numeric', day: 'numeric' });
    if (!/chinese/.test(fmt.resolvedOptions().calendar)) fmt = null;
  } catch { fmt = null; }
  const years = new Map(); // 양력 연도 → Map('8-15' | '6L-1' → [{ ds, ly }])

  function of(y, m, d) {
    const parts = fmt.formatToParts(new Date(Date.UTC(y, m - 1, d, 12)));
    const get = t => (parts.find(p => p.type === t) || {}).value || '';
    const mon = get('month');
    return { y: Number(get('relatedYear') || get('year')), m: parseInt(mon, 10), d: Number(get('day')), leap: /bis|L|閏|윤/.test(mon) };
  }
  function year(y) {
    if (years.has(y)) return years.get(y);
    const map = new Map();
    for (let t = Date.UTC(y, 0, 1, 12); new Date(t).getUTCFullYear() === y; t += 86400000) {
      const dt = new Date(t);
      const sm = dt.getUTCMonth() + 1, sd = dt.getUTCDate();
      const l = of(y, sm, sd);
      const key = `${l.m}${l.leap ? 'L' : ''}-${l.d}`;
      if (!map.has(key)) map.set(key, []);
      map.get(key).push({ ds: `${y}-${pad(sm)}-${pad(sd)}`, ly: l.y });
    }
    years.set(y, map);
    return map;
  }
  // 음력 m월 d일이 양력 y년에 오는 날들 (윤달이 없으면 평달, 30일이 없으면 29일)
  function solarDates(y, m, d, leap) {
    const map = year(y);
    const tries = [];
    for (const dd of d === 30 ? [30, 29] : [d]) {
      if (leap) tries.push(`${m}L-${dd}`);
      tries.push(`${m}-${dd}`);
    }
    for (const k of tries) if (map.has(k)) return map.get(k);
    return [];
  }
  return { ok: !!fmt, of, solarDates };
})();

/* ---------- 날짜 계산 ---------- */
const isLeapYear = y => (y % 4 === 0 && y % 100 !== 0) || y % 400 === 0;
const daysIn = (y, m) => new Date(y, m, 0).getDate();

function occurrences(ev, y) {
  if (ev.lunar) {
    if (!Lunar.ok) return [];
    let hits = Lunar.solarDates(y, ev.month, ev.day, ev.leap);
    if (!ev.yearly) hits = hits.filter(x => x.ly === ev.year);
    return hits.map(x => x.ds);
  }
  if (!ev.yearly && ev.year !== y) return [];
  if (ev.yearly && ev.year && y < ev.year) return [];
  const d = ev.month === 2 && ev.day === 29 && !isLeapYear(y) ? 28 : ev.day;
  return [`${y}-${pad(ev.month)}-${pad(d)}`];
}

// 양력 연도별 날짜 → 기념일 목록 (state.events가 바뀌면 새로 계산)
const evIndex = { ref: null, years: new Map() };
function eventsOn(ds) {
  if (evIndex.ref !== state.events) { evIndex.ref = state.events; evIndex.years.clear(); }
  const y = Number(ds.slice(0, 4));
  let map = evIndex.years.get(y);
  if (!map) {
    map = new Map();
    for (const ev of state.events) {
      for (const d of occurrences(ev, y)) {
        if (ev.lunar && ev.yearly && ev.year && Lunar.of(...d.split('-').map(Number)).y < ev.year) continue;
        if (!map.has(d)) map.set(d, []);
        map.get(d).push(ev);
      }
    }
    evIndex.years.set(y, map);
  }
  return map.get(ds) || [];
}
function nextOccurrence(ev, from = todayStr()) {
  const y0 = Number(from.slice(0, 4));
  for (let y = y0; y <= y0 + 2; y++) {
    const d = eventsOnYear(ev, y).find(x => x >= from);
    if (d) return d;
  }
  return null;
}
function lastOccurrence(ev) {
  if (ev.yearly) return null;
  for (const y of [ev.year, ev.year + 1]) { const d = occurrences(ev, y)[0]; if (d) return d; }
  return null;
}
const eventsOnYear = (ev, y) => occurrences(ev, y).filter(d => eventsOn(d).includes(ev));

function daysBetween(a, b) { return Math.round((parseDate(b) - parseDate(a)) / 86400000); }
function ddayLabel(ds) {
  const n = daysBetween(todayStr(), ds);
  return n === 0 ? '오늘' : n > 0 ? `D-${n}` : `D+${-n}`;
}

// 받침 있으면 '이에요', 없으면 '예요'
function ieyo(word) {
  const c = word.trim().slice(-1).charCodeAt(0);
  if (c >= 0xac00 && c <= 0xd7a3) return (c - 0xac00) % 28 ? '이에요' : '예요';
  return '이에요';
}
// 제사는 '할머니'라고만 적어도 '할머니 제사'로 (이미 제사·기일·추도가 들어 있으면 그대로)
const eventName = ev => (ev.kind === 'birthday' ? `${ev.title} 생일`
  : ev.kind === 'memorial' && !/제사|기일|추도|추모/.test(ev.title) ? `${ev.title} 제사` : ev.title);
// 캘린더 칸에 들어갈 짧은 이름 (생일·제사는 사람 이름만)
const eventShort = ev => (ev.kind === 'memorial' ? ev.title.replace(/\s*(제사|기일|추도식?|추모일?)$/, '') || ev.title : ev.title);
const eventIcon = ev => (EVENT_KINDS[ev.kind] || EVENT_KINDS.event).icon;
function eventDateText(ev) {
  const base = `${ev.lunar ? '음력 ' : ''}${ev.leap && ev.lunar ? '윤' : ''}${ev.month}월 ${ev.day}일`;
  if (!ev.yearly) return `${ev.year}년 ${base}`;
  return ev.kind === 'birthday' ? base : `${base} · 매년`; // 생일은 태어난 해 없이 '몇 번째 생일'만
}
// 그 날이 몇 번째인지 (생일: N번째 생일, 기념일: N주년, 제사: N주기)
function eventCount(ev, ds) {
  if (!ev.yearly || !ev.year) return '';
  const y = ev.lunar ? Lunar.of(...ds.split('-').map(Number)).y : Number(ds.slice(0, 4));
  const n = y - ev.year;
  if (n <= 0) return ev.kind === 'birthday' && n === 0 ? '태어난 날' : '';
  return ev.kind === 'birthday' ? `${n}번째 생일` : ev.kind === 'anniv' ? `${n}주년` : ev.kind === 'memorial' ? `${n}주기` : `${n}년째`;
}

/* ---------- 캘린더 연동 (app.js가 부름) ---------- */
// 생일·제사는 '🎂아빠'처럼 이모지 + 이름, 나머지는 이모지만
const NAMED_KINDS = ['birthday', 'memorial'];
function eventCalMarks(ds) {
  const evs = eventsOn(ds);
  const named = evs.filter(ev => NAMED_KINDS.includes(ev.kind))
    .sort((a, b) => NAMED_KINDS.indexOf(a.kind) - NAMED_KINDS.indexOf(b.kind) || (a.year || 9999) - (b.year || 9999));
  const icons = [...new Set(evs.filter(ev => !named.includes(ev)).map(eventIcon))];
  if (pollsDueOn(ds).length) icons.push('🗳️');
  if (!named.length && !icons.length) return null;
  return h('span', { class: 'cal-ev' },
    named.slice(0, 2).map(ev => h('span', { class: 'cal-name' }, eventIcon(ev), h('b', {}, eventShort(ev)))),
    icons.length ? h('span', { class: 'cal-icons' }, icons.slice(0, named.length ? 1 : 2).join('')) : null);
}
function eventCalLabel(ds) {
  const names = [...holidaysOn(ds), ...eventsOn(ds).map(eventName), ...pollsDueOn(ds).map(p => '투표 마감 ' + p.question)];
  return names.length ? ', ' + names.join(', ') : '';
}
// ds가 있으면 그 날 기준(캘린더), 없으면 다음에 오는 날 기준(목록)
function eventRow(ev, ds) {
  const when = ds || nextOccurrence(ev) || lastOccurrence(ev);
  let sub;
  if (ds) sub = [eventCount(ev, ds), ev.lunar ? eventDateText(ev).replace(' · 매년', '') : ''].filter(Boolean).join(' · ');
  else {
    const date = ev.lunar && when ? `${eventDateText(ev).replace(' · 매년', '')} (${fmtDate(when, { short: true })})` : eventDateText(ev);
    sub = [date, when ? eventCount(ev, when) : ''].filter(Boolean).join(' · ');
  }
  const n = when ? daysBetween(todayStr(), when) : null;
  return h('button', { class: 'h-item', onclick: () => openEventSheet(ev) },
    h('span', { class: 'h-main row' }, h('span', { class: 'ev-icon' }, eventIcon(ev)),
      h('span', { class: 'h-main' }, h('b', {}, eventName(ev)), sub ? h('small', {}, sub) : null)),
    when && !(ds && n < 0) ? h('span', { class: 'dday' + (n === 0 ? ' today' : n < 0 ? ' none' : n <= 7 ? ' soon' : '') }, ddayLabel(when)) : null);
}
function eventDayBlock(ds) {
  const evs = eventsOn(ds);
  const hols = holidaysOn(ds).filter((n, i, a) => a.indexOf(n) === i);
  const polls = pollDayRows(ds);
  if (!evs.length && !hols.length && !polls.length) return null;
  return h('div', { class: 'card list cal-block' },
    hols.map(n => h('div', { class: 'h-item' },
      h('span', { class: 'h-main row' }, h('span', { class: 'ev-icon hol' }, '🇰🇷'), h('span', { class: 'h-main' }, h('b', {}, n))),
      h('span', { class: 'hol-tag' }, '공휴일'))),
    evs.map(ev => eventRow(ev, ds)), polls);
}

/* ---------- 가족 생일 (처음 한 번 넣어 둠, 수정·삭제 가능) ----------
   모든 휴대폰에서 같은 id를 써서 가족 공유를 켜도 두 번 생기지 않아요. */
const FAMILY_BIRTHDAYS = [
  { id: 'bd-pyeongho', title: '아빠', year: 1961, month: 10, day: 15 },
  { id: 'bd-kyunghyun', title: '엄마', year: 1962, month: 4, day: 30 },
  { id: 'bd-bomi', title: '보미', year: 1996, month: 3, day: 15 },
  { id: 'bd-yunseong', title: '윤성', year: 1998, month: 4, day: 3 },
];
const SEED_VERSION = 2; // 기본값이 바뀌면 올림. 가족이 직접 고친 기록(updatedAt이 큼)은 그대로 둠
async function seedBirthdays() {
  try { if (Number(localStorage.getItem('family-seeded-birthdays')) >= SEED_VERSION) return; } catch { return; }
  for (const b of FAMILY_BIRTHDAYS) {
    const old = state.events.find(e => e.id === b.id);
    if (old && old.updatedAt > SEED_VERSION) continue;
    const rec = { ...b, kind: 'birthday', lunar: false, leap: false, yearly: true, createdAt: 1, updatedAt: SEED_VERSION };
    await DB.events.put(rec);
    state.events = [...state.events.filter(e => e.id !== b.id), rec];
  }
  try { localStorage.setItem('family-seeded-birthdays', String(SEED_VERSION)); } catch {}
}
$('#cal-events').addEventListener('click', openEventList);

/* ---------- 목록 시트 ---------- */
function renderEventList() {
  const body = $('#el-body');
  if (!state.events.length) {
    body.replaceChildren(h('div', { class: 'empty' },
      h('div', { class: 'empty-icon big-emoji' }, '🎂'),
      h('p', {}, '아직 등록한 날이 없어요'),
      h('small', {}, '가족 생일과 기념일을 등록하면 캘린더에 표시되고, 앱에서 알림도 보내 드려요.'),
      h('button', { class: 'btn', onclick: () => openEventSheet() }, '첫 기념일 등록하기')));
    return;
  }
  const today = todayStr();
  // 생일은 날짜순이 아니라 나이순(아빠 → 엄마 → 보미 → 윤성)으로 따로 모아 보여 줘요
  const age = ev => (ev.year || 9999) * 10000 + ev.month * 100 + ev.day;
  const bdays = state.events.filter(ev => ev.kind === 'birthday' && ev.yearly).sort((a, b) => age(a) - age(b));
  const withNext = state.events.filter(ev => !bdays.includes(ev)).map(ev => ({ ev, next: nextOccurrence(ev, today) }));
  const coming = withNext.filter(x => x.next).sort((a, b) => a.next.localeCompare(b.next));
  // 지난 일정은 한 달 전까지만
  const monthAgo = (() => { const d = new Date(); d.setMonth(d.getMonth() - 1); return toDateStr(d); })();
  const past = withNext.filter(x => !x.next).map(x => ({ ...x, last: lastOccurrence(x.ev) || '' }))
    .filter(x => x.last >= monthAgo).sort((a, b) => b.last.localeCompare(a.last));
  const section = (title, rows) => rows.length ? [h('h2', { class: 'section-title' }, title),
    h('div', { class: 'card list' }, rows.map(({ ev }) => eventRow(ev, null)))] : [];
  body.replaceChildren(...section('가족 생일', bdays.map(ev => ({ ev }))), ...section('다가오는 날', coming), ...section('지난 일정', past));
}
function openEventList() {
  renderEventList();
  openSheet($('#elist'));
}
$('#el-close').addEventListener('click', () => closeSheet($('#elist')));
$('#el-add').addEventListener('click', () => openEventSheet());

/* ---------- 입력 시트 ---------- */
let evForm = null;
function openEventSheet(ev = null, preset = {}) {
  const v = ev ? { ...ev } : { kind: 'birthday', lunar: false, leap: false, yearly: true, year: null, ...preset };
  const d0 = preset.date ? parseDate(preset.date) : new Date();
  if (!ev) { v.month = v.month || d0.getMonth() + 1; v.day = v.day || d0.getDate(); }
  $('#es-title').textContent = ev ? '기념일 수정' : '기념일 추가';
  const body = $('#es-body');
  const field = (label, ...inputs) => h('div', { class: 'field' }, h('span', { class: 'field-label' }, label), ...inputs);

  const kindSeg = h('div', { class: 'seg-mini wide' });
  const title = h('input', { type: 'text', maxlength: 20, autocomplete: 'off', value: v.title || '' });
  const calSeg = h('div', { class: 'seg-mini wide' });
  const year = h('input', { type: 'number', inputmode: 'numeric', min: 1900, max: 2100, placeholder: '연도', value: v.year || '' });
  const month = h('select', { class: 'sel' }, Array.from({ length: 12 }, (_, i) => h('option', { value: i + 1 }, `${i + 1}월`)));
  const day = h('select', { class: 'sel' });
  const leap = h('input', { type: 'checkbox' });
  const leapRow = h('label', { class: 'check' }, leap, '윤달');
  const yearly = h('input', { type: 'checkbox' });
  const yearlyRow = h('label', { class: 'check' }, yearly, '매년 반복');
  const preview = h('p', { class: 'ev-preview' });
  // 생일은 태어난 해를 화면에 보이지 않게: 날짜 줄에서 빼고, 누르면 고칠 수 있게 접어 둠
  const dateRow = h('div', { class: 'date-row' });
  const yearBox = h('div', { class: 'year-box' });
  let layout = null, yearOpen = !v.year;
  function placeYear() {
    const bday = v.kind === 'birthday' && yearly.checked;
    const key = `${bday}|${yearOpen}`;
    if (key === layout) return;
    layout = key;
    dateRow.replaceChildren(...(bday ? [month, day] : [year, month, day]));
    dateRow.classList.toggle('two', bday);
    yearBox.hidden = !bday;
    if (!bday) return;
    yearBox.replaceChildren(yearOpen
      ? h('label', { class: 'year-in' }, h('span', {}, '태어난 해'), year, h('small', {}, '몇 번째 생일인지 계산할 때만 써요'))
      : h('button', { class: 'text-btn year-toggle', onclick: () => { yearOpen = true; placeYear(); setTimeout(() => year.focus(), 30); } }, '태어난 해 고치기'));
  }
  month.value = v.month; leap.checked = !!v.leap; yearly.checked = v.yearly !== false;

  function fillDays() {
    const keep = Number(day.value) || v.day;
    const max = v.lunar ? 30 : daysIn(2024, Number(month.value)); // 2월 29일도 고를 수 있게 윤년 기준
    day.replaceChildren(...Array.from({ length: max }, (_, i) => h('option', { value: i + 1 }, `${i + 1}일`)));
    day.value = Math.min(keep, max);
  }
  function paint() {
    kindSeg.replaceChildren(...Object.entries(EVENT_KINDS).map(([k, x]) =>
      h('button', { class: v.kind === k ? 'on' : '', onclick: () => {
        const was = v.kind; v.kind = k;
        if (!ev && was !== k) { yearly.checked = k !== 'event'; v.lunar = k === 'memorial' && Lunar.ok; fillDays(); }
        if (k === 'event' && v.lunar) { v.lunar = false; fillDays(); } // 일정은 양력만
        paint();
      } }, `${x.icon} ${x.name}`)));
    title.placeholder = EVENT_KINDS[v.kind].placeholder;
    calSeg.hidden = !Lunar.ok || v.kind === 'event'; // 일정은 양력/음력 고르지 않음
    calSeg.replaceChildren(...[['양력', false], ['음력', true]].map(([t, l]) =>
      h('button', { class: v.lunar === l ? 'on' : '', onclick: () => { v.lunar = l; fillDays(); paint(); } }, t)));
    leapRow.hidden = !v.lunar;
    year.placeholder = yearly.checked ? (v.kind === 'birthday' ? '예: 1996' : v.kind === 'memorial' ? '돌아가신 해 (선택)' : '처음 해 (선택)') : '연도';
    placeYear();
    updatePreview();
  }
  function current() {
    const y = Number(year.value) || null;
    const lunar = !!v.lunar && v.kind !== 'event';
    return { kind: v.kind, title: title.value.trim(), lunar, leap: lunar && leap.checked,
      year: y, month: Number(month.value), day: Number(day.value), yearly: yearly.checked };
  }
  function updatePreview() {
    const c = current();
    if (!c.yearly && !c.year) { preview.textContent = '한 번만 있는 일정은 연도를 적어 주세요'; return; }
    const tmp = { ...c, id: '_preview' };
    const y0 = new Date().getFullYear();
    let next = null;
    for (let y = y0; y <= y0 + 2 && !next; y++) next = occurrences(tmp, y).find(d => d >= todayStr()) || null;
    if (!c.yearly && !next) next = occurrences(tmp, c.year)[0] || occurrences(tmp, c.year + 1)[0] || null;
    preview.textContent = next ? `${next >= todayStr() ? '다음' : ''} ${c.lunar ? '양력 ' : ''}${fmtDate(next)} · ${ddayLabel(next)}${eventCount(tmp, next) ? ' · ' + eventCount(tmp, next) : ''}`.trim() : '';
  }
  [year, month, day, leap, yearly, title].forEach(el => el.addEventListener(el.tagName === 'INPUT' && el.type !== 'checkbox' ? 'input' : 'change', () => {
    if (el === month) fillDays();
    paint();
  }));
  fillDays();
  paint();

  body.replaceChildren(
    field('종류', kindSeg),
    field('이름', title),
    field('날짜', calSeg, dateRow, yearBox, leapRow, yearlyRow, preview),
    ...(ev ? [h('button', { class: 'text-btn danger-link', onclick: () => deleteEvent(ev) }, '이 기념일 삭제')] : []),
  );
  evForm = { ev, current };
  if (!$('#esheet').classList.contains('open')) openSheet($('#esheet'));
  if (!ev) setTimeout(() => title.focus(), 320);
}
$('#es-cancel').addEventListener('click', () => closeSheet($('#esheet')));
$('#es-save').addEventListener('click', async () => {
  if (!evForm) return;
  const c = evForm.current();
  if (!c.title) return toast('이름을 적어 주세요');
  if (!c.yearly && !c.year) return toast('한 번만 있는 일정은 연도를 적어 주세요');
  if (c.year && (c.year < 1900 || c.year > 2100)) return toast('연도를 다시 확인해 주세요');
  if (!c.lunar && c.month === 2 && c.day === 29 && !c.yearly && c.year && !isLeapYear(c.year)) return toast(`${c.year}년에는 2월 29일이 없어요`);
  const prev = evForm.ev;
  const rec = { ...(prev || {}), ...c, id: prev ? prev.id : uid(), createdAt: prev ? prev.createdAt : Date.now(), updatedAt: Date.now() };
  await DB.events.put(rec);
  state.events = [...state.events.filter(e => e.id !== rec.id), rec];
  if (window.shareQueueRecord) shareQueueRecord('event', rec);
  afterEventChange();
  closeSheet($('#esheet'));
  toast(prev ? '수정했어요' : '등록했어요');
});
async function deleteEvent(ev) {
  if (!confirm(`'${eventName(ev)}'을(를) 삭제할까요?`)) return;
  await DB.events.remove(ev.id);
  state.events = state.events.filter(e => e.id !== ev.id);
  if (window.shareQueueRecord) shareQueueRecord('event', ev, true);
  afterEventChange();
  closeSheet($('#esheet'));
  toast('삭제했어요');
}
function afterEventChange() {
  if ($('#elist').classList.contains('open')) renderEventList();
  renderView();
  if (window.syncNotify) syncNotify();
}
