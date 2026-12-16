'use strict';
/* ---------- 알림 (안드로이드 앱에서만) ----------
   알림 일정은 여기서 만들어 앱(ChamiApp)에 넘기고, 앱이 휴대폰 안에서 예약합니다. */

const NOTIFY_KEY = 'chami-notify';
const NOTIFY_DEFAULT = {
  vax: { on: true, time: '09:00' },                // 1주일 전 · 전날 · 당일
  weight: { on: true, dow: 0, time: '09:00' },     // 매주
  snack: { on: true, times: ['13:00', '20:00'] },  // 하루 두 번
};
const VAX_BEFORE = [7, 1, 0];
const inApp = () => !!(window.ChamiApp && window.ChamiApp.postMessage);

function notifySettings() {
  let s = {};
  try { s = JSON.parse(localStorage.getItem(NOTIFY_KEY)) || {}; } catch {}
  return {
    vax: { ...NOTIFY_DEFAULT.vax, ...s.vax },
    weight: { ...NOTIFY_DEFAULT.weight, ...s.weight },
    snack: { ...NOTIFY_DEFAULT.snack, ...s.snack },
  };
}
function saveNotifySettings(s) {
  try { localStorage.setItem(NOTIFY_KEY, JSON.stringify(s)); } catch {}
  syncNotify();
}

function vaxRemindersFor(r, time, now) {
  const out = [];
  for (const before of VAX_BEFORE) {
    const d = parseDate(r.date);
    d.setDate(d.getDate() - before);
    const [hh, mm] = time.split(':').map(Number);
    d.setHours(hh, mm, 0, 0);
    if (d <= now) continue;
    const when = before === 0 ? '오늘' : before === 1 ? '내일' : '1주일 뒤';
    out.push({
      at: `${toDateStr(d)}T${time}`,
      title: `${when} ${vaxName(r.vtype)} 접종일이에요`,
      body: `${fmtDate(r.date)} 예정이에요`,
      open: 'vaccine',
    });
  }
  return out;
}
function vaxReminders(time) {
  const out = [];
  const now = new Date();
  for (const r of state.health) {
    if (r.kind !== 'vaccine' || r.status !== 'scheduled' || !r.date || !VACCINES[r.vtype] || vaxCovered(r)) continue;
    out.push(...vaxRemindersFor(r, time, now));
  }
  // 예정 기록이 없는 접종은 마지막 접종일 + 주기로 알림
  for (const t of VAX_ORDER) {
    const n = vaxInfo(t).next;
    if (n && n.auto) out.push(...vaxRemindersFor(n, time, now));
  }
  return out.sort((a, b) => a.at.localeCompare(b.at)).slice(0, 60);
}

let notifyTimer = null;
function syncNotify() {
  if (!inApp()) return;
  clearTimeout(notifyTimer);
  notifyTimer = setTimeout(() => {
    const s = notifySettings();
    const payload = {
      vax: s.vax.on ? vaxReminders(s.vax.time) : [],
      weight: s.weight.on ? { dow: s.weight.dow, time: s.weight.time } : null,
      snack: s.snack.on ? s.snack.times : [],
    };
    window.ChamiApp.postMessage('notify:' + JSON.stringify(payload));
  }, 300);
}

// 알림을 눌렀을 때 앱이 부름: 해당 건강 기록 화면으로
window.chamiOpen = target => {
  if (!['weight', 'snack', 'potty', 'vaccine'].includes(target)) return;
  if (cmp.dirty) return; // 작성 중인 글은 그대로 둠
  if (sheetStack.length) {
    const n = sheetStack.length;
    while (sheetStack.length) hideSheet(sheetStack[sheetStack.length - 1]);
    history.go(-n);
  }
  hs.seg = target;
  try { localStorage.setItem('chami-health-seg', target); } catch {}
  setView('health', { keepScroll: false });
};

/* ---------- 더보기 > 알림 설정 ---------- */
function renderNotify() {
  const card = $('#notify-card');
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
    row('접종 예정일', '1주일 전 · 전날 · 당일', s.vax.on, v => update(x => { x.vax.on = v; }), [
      timeInput(s.vax.time, v => update(x => { x.vax.time = v; })),
    ]),
    row('몸무게 재기', '매주', s.weight.on, v => update(x => { x.weight.on = v; }), [
      h('select', { class: 'n-time', onchange: e => update(x => { x.weight.dow = Number(e.target.value); }) },
        [...DOW].map((d, i) => h('option', { value: i, selected: i === s.weight.dow }, d + '요일'))),
      timeInput(s.weight.time, v => update(x => { x.weight.time = v; })),
    ]),
    row('간식 기록', '하루 두 번', s.snack.on, v => update(x => { x.snack.on = v; }), [
      timeInput(s.snack.times[0], v => update(x => { x.snack.times[0] = v; })),
      timeInput(s.snack.times[1], v => update(x => { x.snack.times[1] = v; })),
    ]),
  );
}

renderNotify();
if (state.loaded) syncNotify();
