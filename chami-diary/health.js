'use strict';
/* ---------- 건강 관리: 몸무게 · 간식 · 건강 상태 · 접종 ---------- */

const VACCINES = {
  combo: { name: '종합백신', sub: 'DHPPL', cycle: '1년마다', addMonths: 12 },
  rabies: { name: '광견병', sub: '', cycle: '1년마다', addMonths: 12 },
  heartworm: { name: '심장사상충', sub: '애드보킷', cycle: '매달', addMonths: 1 },
};
const VAX_ORDER = ['combo', 'rabies', 'heartworm'];
const STATUS = {
  good: { label: '좋음', icon: '<svg viewBox="0 0 24 24"><circle cx="12" cy="12" r="9"/><path d="M8.5 14c1 1.4 2.2 2 3.5 2s2.5-.6 3.5-2M9 9.5h.01M15 9.5h.01"/></svg>' },
  normal: { label: '보통', icon: '<svg viewBox="0 0 24 24"><circle cx="12" cy="12" r="9"/><path d="M8.5 15h7M9 9.5h.01M15 9.5h.01"/></svg>' },
  bad: { label: '안좋음', icon: '<svg viewBox="0 0 24 24"><circle cx="12" cy="12" r="9"/><path d="M8.5 16c1-1.4 2.2-2 3.5-2s2.5.6 3.5 2M9 9.5h.01M15 9.5h.01"/></svg>' },
};
const SYMPTOMS = ['구토', '설사', '기침', '재채기', '식욕부진', '무기력', '가려움', '눈곱', '절뚝임', '변비', '발열'];
const UNITS = ['개', '캔', 'g', '조각', '스푼', '봉지', 'ml'];
// 칼로리: 자동급식기 사료(리브클리어) 예약표 기준 + 22시 습식 고정 (예약표마다)
const FEED = { name: '리브클리어', kcalPerG: 3.7, wetTime: '22:00' };
// 자동급식기 예약표: 날짜별로 그날 적용된 예약을 씀 (바꾼 날 전 기록은 예전 예약 그대로)
const FEED_PLANS = [
  { from: '', times: ['07:00', '11:00', '15:00', '19:00'], grams: [12, 12, 12, 12], wet: 50 },          // 48g + 습식 50kcal
  { from: '2026-12-16', times: ['07:00', '10:00', '13:00', '16:00', '19:00'], grams: [12, 12, 6, 12, 12], wet: 30 }, // 54g + 습식 30kcal
];
const feedPlan = ds => FEED_PLANS.filter(p => p.from <= ds).pop();
const planGrams = plan => plan.grams.reduce((a, b) => a + b, 0);
// 간식 탭 기록 중 클로버케이크 닭·참치만 칼로리에 넣음
const CANS = [
  { key: 'chicken', name: '클로버케이크 닭', short: '닭', kcal: 28, re: /닭/ },
  { key: 'tuna', name: '클로버케이크 참치', short: '참치', kcal: 37, re: /참치/ },
];
// 맛동산(대변) 상태 → 색: good 초록, normal 노랑, bad 빨강
const POOP = { normal: { label: '정상', tone: 'good' }, soft: { label: '무른변', tone: 'normal' }, diarrhea: { label: '설사', tone: 'bad' }, hard: { label: '딱딱함', tone: 'normal' } };
const SYRINGE = '<svg viewBox="0 0 24 24"><path d="M18 2l4 4M20 4l-9.5 9.5M14 6l4 4M7.5 16.5L4 20M9 11l4 4-4.5 4.5a1.4 1.4 0 0 1-2 0l-2-2a1.4 1.4 0 0 1 0-2z"/></svg>';

const hs = {
  seg: (() => { try { const s = localStorage.getItem('chami-health-seg') || 'weight'; return s === 'condition' ? 'calorie' : s; } catch { return 'weight'; } })(),
  calDate: null,
  range: 90,
  vaxOpen: null,
};

const H = kind => state.health.filter(r => r.kind === kind);
const byDateDesc = (a, b) => b.date.localeCompare(a.date) || (b.createdAt || 0) - (a.createdAt || 0);
const fmtNum = n => (Math.round(n * 100) / 100).toString();
function dday(ds) {
  const diff = Math.round((parseDate(ds) - parseDate(todayStr())) / 86400000);
  return { diff, label: diff === 0 ? 'D-DAY' : diff > 0 ? `D-${diff}` : `${-diff}일 지남` };
}
function addMonths(ds, n) {
  const d = parseDate(ds);
  const day = d.getDate();
  const t = new Date(d.getFullYear(), d.getMonth() + n, 1);
  t.setDate(Math.min(day, new Date(t.getFullYear(), t.getMonth() + 1, 0).getDate()));
  return toDateStr(t);
}
// 예정 기록인데 그 뒤로(또는 조금 앞당겨) 접종 완료 기록이 있으면 이미 맞은 것으로 봄
// 앞당김 허용: 주기의 절반 (심장사상충 15일, 1년 주기는 약 6개월)
function vaxCovered(r) {
  if (r.status !== 'scheduled' || !VACCINES[r.vtype]) return false;
  const d = parseDate(r.date);
  d.setDate(d.getDate() - VACCINES[r.vtype].addMonths * 15);
  const from = toDateStr(d);
  return H('vaccine').some(x => x.vtype === r.vtype && x.status === 'done' && x.date >= from);
}
// 'done' 완료 · 'covered' 예정이었지만 맞음 · 'late' 지남 · 'sched' 예정
function vaxState(r) {
  if (r.status === 'done') return 'done';
  if (vaxCovered(r)) return 'covered';
  return r.date < todayStr() ? 'late' : 'sched';
}
const VAX_TAG = { done: ['done', '완료'], covered: ['done', '맞음'], late: ['late', '지남'], sched: ['sched', '예정'] };
function vaxInfo(type) {
  const recs = H('vaccine').filter(r => r.vtype === type);
  const done = recs.filter(r => r.status === 'done').sort(byDateDesc);
  const sched = recs.filter(r => r.status === 'scheduled' && !vaxCovered(r)).sort((a, b) => a.date.localeCompare(b.date));
  const last = done[0] || null;
  // 등록된 예정이 없으면 마지막 접종일 + 주기를 다음 예정일로 봄
  const next = sched[0] || (last ? { kind: 'vaccine', vtype: type, status: 'scheduled', date: addMonths(last.date, VACCINES[type].addMonths), auto: true } : null);
  return { recs, last, next, sched };
}
const vaxName = t => VACCINES[t].name + (VACCINES[t].sub ? `(${VACCINES[t].sub})` : '');

async function saveHealth(rec) {
  rec.updatedAt = Date.now();
  if (!rec.createdAt) rec.createdAt = Date.now();
  await DB.health.put(rec);
  state.health = state.health.filter(r => r.id !== rec.id);
  state.health.push(rec);
  if (window.shareQueue) shareQueue(rec);
  if (rec.kind === 'vaccine') syncNotify();
  if (navigator.storage && navigator.storage.persist) navigator.storage.persist().catch(() => {});
}
async function removeHealth(rec) {
  await DB.health.remove(rec.id);
  state.health = state.health.filter(r => r.id !== rec.id);
  if (window.shareQueue) shareQueue(rec, true);
  if (rec.kind === 'vaccine') syncNotify();
}
function refreshHealth() {
  renderView();
  if (hs.vaxOpen && $('#vdetail').classList.contains('open')) renderVaxDetail(hs.vaxOpen);
}

/* ---------- 화면 ---------- */
$$('#health-seg button').forEach(b => b.addEventListener('click', () => {
  hs.seg = b.dataset.seg;
  try { localStorage.setItem('chami-health-seg', hs.seg); } catch {}
  renderHealth();
}));

function renderHealth() {
  $$('#health-seg button').forEach(b => b.classList.toggle('active', b.dataset.seg === hs.seg));
  const body = $('#health-body');
  const fn = { weight: renderWeight, snack: renderSnack, potty: renderPotty, calorie: renderCalorie, condition: renderCondition, vaccine: renderVaccine }[hs.seg] || renderWeight;
  body.replaceChildren(...fn().filter(Boolean));
  if (hs.seg === 'weight') drawWeightChart();
}

const addBtn = (label, onclick) => h('button', { class: 'add-row', onclick }, h('span', { html: '<svg viewBox="0 0 24 24"><path d="M12 5v14M5 12h14"/></svg>' }), label);
const emptyNote = txt => h('p', { class: 'muted center pad' }, txt);
function dateGroups(list, itemFn, headFn) {
  const out = [];
  let cur = null, box = null;
  for (const r of list) {
    if (r.date !== cur) {
      cur = r.date;
      const rel = relDay(cur);
      out.push(h('h3', { class: 'h-date' }, fmtDate(cur), rel ? h('span', { class: 'rel' }, rel) : null, headFn ? headFn(cur) : null));
      box = h('div', { class: 'card list' });
      out.push(box);
    }
    box.append(itemFn(r));
  }
  return out;
}
function recMenu(rec, title, extra = []) {
  actionSheet(title, [
    ...extra,
    { label: '수정하기', run: () => openHealthForm(rec.kind, rec) },
    { label: '삭제하기', danger: true, run: async () => { if (!confirm('이 기록을 삭제할까요?')) return; await removeHealth(rec); refreshHealth(); toast('삭제했어요'); } },
  ]);
}

/* 몸무게 */
function renderWeight() {
  const list = H('weight').sort(byDateDesc);
  const latest = list[0], prev = list[1];
  const out = [];
  if (latest) {
    const diff = prev ? latest.kg - prev.kg : null;
    out.push(h('div', { class: 'card h-summary' },
      h('div', {}, h('small', {}, '현재 몸무게'),
        h('div', { class: 'big' }, fmtNum(latest.kg), h('span', {}, 'kg')),
        h('small', {}, fmtDate(latest.date, { short: true }) + ' 기록')),
      diff != null ? h('div', { class: 'delta ' + (diff > 0 ? 'up' : diff < 0 ? 'down' : '') },
        diff === 0 ? '변화 없음' : `${diff > 0 ? '▲' : '▼'} ${fmtNum(Math.abs(diff))}kg`, h('small', {}, '지난 기록 대비')) : null));
  }
  out.push(addBtn('몸무게 기록하기', () => openHealthForm('weight')));
  if (!list.length) { out.push(emptyNote('몸무게를 기록하면 그래프로 보여 드려요')); return out; }

  const ranges = [[30, '1개월'], [90, '3개월'], [365, '1년'], [0, '전체']];
  out.push(h('div', { class: 'card chart-card' },
    h('div', { class: 'chart-head' },
      h('strong', {}, '몸무게 변화'),
      h('div', { class: 'range' }, ranges.map(([d, l]) => h('button', { class: hs.range === d ? 'on' : '', onclick: () => { hs.range = d; renderHealth(); } }, l)))),
    h('div', { id: 'w-chart', class: 'chart' })));

  out.push(h('h3', { class: 'h-date' }, '기록'));
  out.push(h('div', { class: 'card list' }, list.map((r, i) => {
    const p = list[i + 1];
    const d = p ? r.kg - p.kg : 0;
    return h('button', { class: 'h-item', onclick: () => recMenu(r, fmtDate(r.date)) },
      h('span', { class: 'h-main' }, h('b', {}, `${fmtNum(r.kg)} kg`), r.memo ? h('small', {}, r.memo) : null),
      h('span', { class: 'h-side' }, fmtDate(r.date, { short: true }),
        p && d ? h('small', { class: d > 0 ? 'up' : 'down' }, `${d > 0 ? '+' : '−'}${fmtNum(Math.abs(d))}`) : null));
  })));
  return out;
}
function drawWeightChart() {
  const box = $('#w-chart');
  if (!box) return;
  let pts = H('weight').sort((a, b) => a.date.localeCompare(b.date) || a.createdAt - b.createdAt);
  if (hs.range) {
    const from = toDateStr(new Date(Date.now() - hs.range * 86400000));
    pts = pts.filter(p => p.date >= from);
  }
  if (!pts.length) { box.replaceChildren(emptyNote('이 기간에는 기록이 없어요')); return; }
  const W = box.clientWidth || 320, Hh = 190, L = 38, R = 16, T = 18, B = 26;
  const t = p => parseDate(p.date).getTime();
  let t0 = t(pts[0]), t1 = t(pts[pts.length - 1]);
  if (t0 === t1) { t0 -= 86400000 * 3; t1 += 86400000 * 3; }
  let lo = Math.min(...pts.map(p => p.kg)), hi = Math.max(...pts.map(p => p.kg));
  const span = Math.max(hi - lo, 0.4);
  const raw = span / 3;
  const mag = Math.pow(10, Math.floor(Math.log10(raw)));
  const step = [1, 2, 2.5, 5, 10].map(m => m * mag).find(s => s >= raw);
  lo = Math.floor((lo - span * 0.15) / step) * step;
  hi = Math.ceil((hi + span * 0.15) / step) * step;
  const x = p => L + (t(p) - t0) / (t1 - t0) * (W - L - R);
  const y = v => T + (hi - v) / (hi - lo) * (Hh - T - B);
  const grid = [];
  for (let v = lo; v <= hi + 1e-9; v += step) grid.push(v);
  const decimals = Math.min(2, (String(+step.toFixed(4)).split('.')[1] || '').length);
  const md = ds => { const d = parseDate(ds); return `${d.getMonth() + 1}/${d.getDate()}`; };
  const xt = pts.length === 1 ? [pts[0]] : [pts[0], pts[pts.length - 1]];
  const path = pts.map((p, i) => `${i ? 'L' : 'M'}${x(p).toFixed(1)},${y(p.kg).toFixed(1)}`).join('');
  const last = pts[pts.length - 1];
  box.innerHTML = `
    <svg class="w-svg" viewBox="0 0 ${W} ${Hh}" width="${W}" height="${Hh}" role="img" aria-label="몸무게 변화 그래프">
      ${grid.map(v => `<line class="g" x1="${L}" x2="${W - R}" y1="${y(v)}" y2="${y(v)}"/><text class="ax" x="${L - 8}" y="${y(v) + 4}" text-anchor="end">${v.toFixed(decimals)}</text>`).join('')}
      ${xt.map((p, i) => `<text class="ax" x="${x(p)}" y="${Hh - 6}" text-anchor="${xt.length === 1 ? 'middle' : i ? 'end' : 'start'}">${md(p.date)}</text>`).join('')}
      <path class="ln" d="${path}"/>
      ${pts.map(p => `<circle class="pt" cx="${x(p)}" cy="${y(p.kg)}" r="4"/>`).join('')}
      <text class="lbl" x="${Math.min(x(last), W - R)}" y="${y(last.kg) - 10}" text-anchor="${pts.length > 1 ? 'end' : 'middle'}">${fmtNum(last.kg)}kg</text>
      <line class="cross" x1="0" x2="0" y1="${T}" y2="${Hh - B}" visibility="hidden"/>
      <circle class="pt hot" r="6" visibility="hidden"/>
      <rect class="hit" x="${L - 10}" y="0" width="${W - L - R + 20}" height="${Hh}"/>
    </svg>
    <div class="tip" hidden></div>`;
  const svg = $('svg', box), tip = $('.tip', box), cross = $('.cross', svg), hot = $('.hot', svg);
  const show = e => {
    const r = svg.getBoundingClientRect();
    const px = (e.clientX - r.left) * (W / r.width);
    let best = pts[0];
    for (const p of pts) if (Math.abs(x(p) - px) < Math.abs(x(best) - px)) best = p;
    const bx = x(best), by = y(best.kg);
    cross.setAttribute('x1', bx); cross.setAttribute('x2', bx); cross.setAttribute('visibility', 'visible');
    hot.setAttribute('cx', bx); hot.setAttribute('cy', by); hot.setAttribute('visibility', 'visible');
    tip.hidden = false;
    tip.innerHTML = `<b>${fmtNum(best.kg)} kg</b><span>${fmtDate(best.date, { short: true })}</span>`;
    const tw = tip.offsetWidth;
    tip.style.left = Math.max(0, Math.min(bx * r.width / W - tw / 2, r.width - tw)) + 'px';
    tip.style.top = Math.max(0, by * r.height / Hh - 54) + 'px';
  };
  const hide = () => { tip.hidden = true; cross.setAttribute('visibility', 'hidden'); hot.setAttribute('visibility', 'hidden'); };
  const hit = $('.hit', svg);
  hit.addEventListener('pointerdown', show);
  hit.addEventListener('pointermove', show);
  hit.addEventListener('pointerleave', hide);
}
let resizeT;
window.addEventListener('resize', () => { clearTimeout(resizeT); resizeT = setTimeout(() => { if (state.view === 'health' && hs.seg === 'weight') drawWeightChart(); }, 150); });

/* 간식 */
function snackNames() {
  const m = new Map();
  for (const r of H('snack').sort(byDateDesc)) {
    const e = m.get(r.name);
    if (e) e.count++; else m.set(r.name, { name: r.name, amount: r.amount, unit: r.unit, count: 1 });
  }
  return [...m.values()].sort((a, b) => b.count - a.count);
}
function renderSnack() {
  const list = H('snack').sort(byDateDesc);
  const today = todayStr();
  const weekAgo = toDateStr(new Date(Date.now() - 6 * 86400000));
  const out = [h('div', { class: 'card h-summary' },
    h('div', {}, h('small', {}, '오늘 먹은 간식'), h('div', { class: 'big' }, list.filter(r => r.date === today).length, h('span', {}, '번'))),
    h('div', { class: 'delta' }, `${list.filter(r => r.date >= weekAgo).length}번`, h('small', {}, '최근 7일')))];
  out.push(addBtn('간식 기록하기', () => openHealthForm('snack')));
  const names = snackNames().slice(0, 8);
  if (names.length) {
    out.push(h('h3', { class: 'h-date' }, '자주 먹는 간식', h('small', { class: 'muted' }, '눌러서 바로 기록')));
    out.push(h('div', { class: 'chips' }, names.map(n => h('button', { class: 'chip', onclick: () => openHealthForm('snack', null, { name: n.name, amount: n.amount, unit: n.unit }) },
      n.name, h('em', {}, `${fmtNum(n.amount)}${n.unit}`)))));
  }
  if (!list.length) { out.push(emptyNote('참이가 먹은 간식을 기록해 보세요')); return out; }
  out.push(...dateGroups(list, r => h('button', { class: 'h-item', onclick: () => recMenu(r, r.name) },
    h('span', { class: 'h-main' }, h('b', {}, r.name), r.memo ? h('small', {}, r.memo) : null),
    h('span', { class: 'h-side' }, h('b', {}, `${fmtNum(r.amount)}${r.unit}`)))));
  return out;
}

/* 대소변: 맛동산(대변) · 감자(소변) */
const poopBadge = k => POOP[k] ? h('span', { class: 'status ' + POOP[k].tone }, POOP[k].label) : null;
const hasPoop = r => !!(r.poopCount || r.poopStatus || r.poop);
const hasPee = r => !!(r.peeCount || r.pee);
// 개수: 예전 기록(개수 없음)은 1개로 셈
const poopN = r => r.poopCount != null ? r.poopCount : (hasPoop(r) ? 1 : 0);
const peeN = r => r.peeCount != null ? r.peeCount : (r.pee ? 1 : 0);
const pottySum = recs => `${recs.reduce((a, r) => a + poopN(r), 0)}맛동산 ${recs.reduce((a, r) => a + peeN(r), 0)}감자`;
function pottyLines(r) {
  return [
    hasPoop(r) ? h('span', { class: 'potty-line' }, h('b', {}, '맛동산'), r.poopCount ? h('span', { class: 'cnt' }, `${r.poopCount}개`) : null, poopBadge(r.poopStatus), r.poop ? h('span', { class: 'txt' }, r.poop) : null) : null,
    hasPee(r) ? h('span', { class: 'potty-line' }, h('b', {}, '감자'), r.peeCount ? h('span', { class: 'cnt' }, `${r.peeCount}개`) : null, r.pee ? h('span', { class: 'txt' }, r.pee) : null) : null,
  ];
}
function renderPotty() {
  const list = H('potty').sort((a, b) => b.date.localeCompare(a.date) || (b.time || '').localeCompare(a.time || '') || (b.createdAt || 0) - (a.createdAt || 0));
  const today = list.filter(r => r.date === todayStr());
  const weekAgo = toDateStr(new Date(Date.now() - 6 * 86400000));
  const loose = list.filter(r => r.date >= weekAgo && (r.poopStatus === 'soft' || r.poopStatus === 'diarrhea')).length;
  const out = [h('div', { class: 'card h-summary' },
    h('div', {}, h('small', {}, '오늘'), h('div', { class: 'big' }, today.reduce((a, r) => a + poopN(r), 0), h('span', {}, '맛동산 '), today.reduce((a, r) => a + peeN(r), 0), h('span', {}, '감자'))),
    h('div', { class: 'delta' + (loose ? ' up' : '') }, `${loose}번`, h('small', {}, '최근 7일 무른변·설사')))];
  out.push(addBtn('대소변 기록하기', () => openHealthForm('potty')));
  if (!list.length) { out.push(emptyNote('맛동산 상태와 감자 개수·크기를 기록해 보세요')); return out; }
  out.push(...dateGroups(list, r => h('button', { class: 'h-item cond', onclick: () => recMenu(r, fmtDate(r.date)) },
    h('span', { class: 'h-main' },
      r.time ? h('span', { class: 'h-time' }, r.time) : null,
      ...pottyLines(r),
      r.memo ? h('p', { class: 'memo' }, r.memo) : null)), ds => h('span', { class: 'day-sum' }, pottySum(list.filter(r => r.date === ds)))));
  return out;
}

/* 칼로리 */
const kc = n => (Math.round(n * 10) / 10).toLocaleString('ko-KR', { maximumFractionDigits: 1 });
const feedRec = ds => H('feed').find(r => r.date === ds);
function feedGrams(ds) {
  const r = feedRec(ds);
  const plan = feedPlan(ds);
  return r && Array.isArray(r.grams) && r.grams.length === plan.times.length ? r.grams : [...plan.grams];
}
const isCan = (r, c) => { const n = (r.name || '').replace(/\s/g, ''); return n.includes('클로버케이크') && c.re.test(n) && r.unit !== 'g' && r.unit !== 'ml'; };
const canRecs = (ds, c) => H('snack').filter(r => r.date === ds && isCan(r, c));
function calorieOf(ds) {
  const grams = feedGrams(ds);
  const g = grams.reduce((a, b) => a + b, 0);
  const feed = g * FEED.kcalPerG;
  const cans = CANS.map(c => { const count = canRecs(ds, c).reduce((n, r) => n + (r.amount || 0), 0); return { ...c, count, total: count * c.kcal }; });
  const snack = cans.reduce((n, c) => n + c.total, 0);
  const plan = feedPlan(ds);
  const total = feed + plan.wet + snack;
  const base = planGrams(plan) * FEED.kcalPerG;
  const target = base + plan.wet;
  return { grams, g, feed, cans, snack, total, target, remain: target - total };
}
let feedSaveTimer = null;
function adjustFeed(ds, i, d) {
  const grams = [...feedGrams(ds)];
  grams[i] = Math.max(0, Math.min(40, grams[i] + d));
  const rec = { ...(feedRec(ds) || { id: 'feed-' + ds, kind: 'feed', date: ds, memo: '' }), grams };
  state.health = state.health.filter(r => r.id !== rec.id);
  state.health.push(rec);
  renderHealth();
  // 여러 번 누를 때는 멈춘 뒤 한 번만 저장(공유도 한 번만)
  clearTimeout(feedSaveTimer);
  feedPending = rec;
  feedSaveTimer = setTimeout(flushFeed, 700);
}
let feedPending = null;
function flushFeed() {
  clearTimeout(feedSaveTimer);
  if (feedPending) { const rec = feedPending; feedPending = null; saveHealth(rec); }
}
document.addEventListener('visibilitychange', () => { if (document.visibilityState === 'hidden') flushFeed(); });
// 클로버케이크 캔 수 바꾸기 (d: +0.5, -0.5, +1 …). 그날 마지막 기록에 더하거나 빼서 간식 탭에는 한 줄로 남김
async function changeCans(ds, c, d) {
  const last = canRecs(ds, c).sort((a, b) => (b.createdAt || 0) - (a.createdAt || 0))[0];
  if (d > 0) {
    if (last) await saveHealth({ ...last, amount: Math.round(((last.amount || 0) + d) * 10) / 10 });
    else await saveHealth({ id: uid(), kind: 'snack', date: ds, name: c.name, amount: d, unit: '캔', memo: '' });
  } else {
    if (!last) return;
    const left = Math.round(((last.amount || 0) + d) * 10) / 10;
    if (left > 0) await saveHealth({ ...last, amount: left });
    else await removeHealth(last);
  }
  renderHealth();
}
function stepper(value, onMinus, onPlus, label) {
  return h('span', { class: 'stepper' },
    h('button', { type: 'button', 'aria-label': label + ' 줄이기', onclick: onMinus, html: '<svg viewBox="0 0 24 24"><path d="M6 9l6 6 6-6"/></svg>' }),
    h('b', {}, value),
    h('button', { type: 'button', 'aria-label': label + ' 늘리기', onclick: onPlus, html: '<svg viewBox="0 0 24 24"><path d="M6 15l6-6 6 6"/></svg>' }));
}
function renderCalorie() {
  const today = todayStr();
  const ds = hs.calDate || today;
  const k = calorieOf(ds);
  const shift = n => { const d = parseDate(ds); d.setDate(d.getDate() + n); hs.calDate = toDateStr(d); renderHealth(); };
  const rel = relDay(ds);
  const out = [h('div', { class: 'cal-nav' },
    h('button', { class: 'icon-btn', 'aria-label': '전날', onclick: () => shift(-1), html: '<svg viewBox="0 0 24 24"><path d="M15 5l-7 7 7 7"/></svg>' }),
    h('button', { class: 'cal-nav-label', onclick: () => { hs.calDate = null; renderHealth(); } }, fmtDate(ds), rel ? h('span', { class: 'rel' }, rel) : null),
    h('button', { class: 'icon-btn', 'aria-label': '다음날', disabled: ds >= today, onclick: () => shift(1), html: '<svg viewBox="0 0 24 24"><path d="M9 5l7 7-7 7"/></svg>' }))];

  // 요약: 총 칼로리와 기준 대비
  const r = Math.round(k.remain * 10) / 10;
  const state_ = r > 0 ? 'short' : r < 0 ? 'over' : 'ok';
  out.push(h('div', { class: 'card h-summary' },
    h('div', {}, h('small', {}, '총 칼로리'), h('div', { class: 'big' }, kc(k.total), h('span', {}, 'kcal'))),
    h('div', { class: 'delta' + (state_ === 'short' ? ' up' : state_ === 'over' ? ' down' : '') },
      state_ === 'ok' ? '딱 맞아요' : `${kc(Math.abs(r))}kcal ${state_ === 'short' ? '부족' : '초과'}`,
      h('small', {}, `기준 ${kc(k.target)}kcal`))));

  // 부족하면 클로버케이크로 몇 캔인지
  if (state_ === 'short') {
    out.push(h('div', { class: 'card kcal-fill' },
      h('p', {}, h('b', {}, `${kc(r)}kcal`), '를 채우려면'),
      h('div', { class: 'fill-opts' }, CANS.map(c => h('button', { class: 'fill-opt', onclick: () => changeCans(ds, c, 1) },
        h('span', {}, c.short), h('b', {}, `약 ${kc(r / c.kcal)}캔`), h('small', {}, `+1캔 기록 · ${c.kcal}kcal`))))));
  }

  // 사료 4번 (위아래 화살표로 1g씩)
  const plan = feedPlan(ds);
  const feedRows = plan.times.map((t, i) => h('div', { class: 'kcal-row' },
    h('span', { class: 'kcal-time' }, t),
    h('span', { class: 'kcal-name' }, '사료'),
    stepper(`${k.grams[i]}g`, () => adjustFeed(ds, i, -1), () => adjustFeed(ds, i, 1), `${t} 사료`),
    h('span', { class: 'kcal-val' + (k.grams[i] !== plan.grams[i] ? ' changed' : '') }, `${kc(k.grams[i] * FEED.kcalPerG)}kcal`)));
  const feedDiff = k.feed - planGrams(plan) * FEED.kcalPerG;
  out.push(h('h3', { class: 'h-date' }, `사료 · ${FEED.name}`, h('small', { class: 'muted' }, `1g = ${FEED.kcalPerG}kcal`)),
    h('div', { class: 'card list kcal-card' }, ...feedRows,
      h('div', { class: 'kcal-row wet' }, h('span', { class: 'kcal-time' }, FEED.wetTime), h('span', { class: 'kcal-name' }, '습식'), h('span', { class: 'kcal-fixed' }, '고정'), h('span', { class: 'kcal-val' }, `${plan.wet}kcal`)),
      h('div', { class: 'kcal-row sum' }, h('span', { class: 'kcal-name' }, `사료 합계 ${k.g}g`, h('small', {}, ` / 기준 ${planGrams(plan)}g`)),
        h('span', { class: 'kcal-val' + (feedDiff ? (feedDiff < 0 ? ' minus' : ' plus') : '') }, feedDiff ? `${feedDiff > 0 ? '+' : '−'}${kc(Math.abs(feedDiff))}kcal` : '기준대로'))));

  // 간식: 간식 탭의 클로버케이크 닭·참치 기록
  out.push(h('h3', { class: 'h-date' }, '간식', h('small', { class: 'muted' }, '간식 탭의 클로버케이크 기록')),
    h('div', { class: 'card list kcal-card' }, k.cans.map(c => h('div', { class: 'kcal-row' },
      h('span', { class: 'kcal-name stack' }, c.name, h('small', {}, `${c.kcal}kcal/캔`)),
      stepper(`${kc(c.count)}캔`, () => changeCans(ds, c, -0.5), () => changeCans(ds, c, 0.5), c.name),
      h('span', { class: 'kcal-val' }, `${kc(c.total)}kcal`)))));
  return out;
}

/* 건강 상태 */
function statusBadge(s) {
  return h('span', { class: 'status ' + s }, h('span', { html: STATUS[s].icon }), STATUS[s].label);
}
function renderCondition() {
  const list = H('condition').sort(byDateDesc);
  const out = [];
  const latest = list[0];
  if (latest) {
    const recent = list.filter(r => r.date >= toDateStr(new Date(Date.now() - 29 * 86400000)));
    out.push(h('div', { class: 'card h-summary' },
      h('div', {}, h('small', {}, `최근 상태 · ${fmtDate(latest.date, { short: true })}`), h('div', { class: 'status-big' }, statusBadge(latest.status))),
      h('div', { class: 'delta' }, `${recent.filter(r => r.status === 'bad').length}번`, h('small', {}, '최근 30일 안좋음'))));
  }
  out.push(addBtn('건강 상태 기록하기', () => openHealthForm('condition')));
  if (!list.length) { out.push(emptyNote('컨디션, 증상, 병원 다녀온 일을 날짜별로 정리해 드려요')); return out; }
  out.push(...dateGroups(list, r => h('button', { class: 'h-item cond', onclick: () => recMenu(r, fmtDate(r.date)) },
    h('span', { class: 'h-main' },
      h('span', { class: 'row' }, statusBadge(r.status), ...(r.symptoms || []).map(s => h('span', { class: 'chip sm' }, s))),
      r.memo ? h('p', { class: 'memo' }, r.memo) : null))));
  return out;
}

/* 접종 */
function vaxCard(type) {
  const v = VACCINES[type];
  const { last, next } = vaxInfo(type);
  const dd = next ? dday(next.date) : null;
  return h('button', { class: 'card vax-card', onclick: () => openVaxDetail(type) },
    h('span', { class: 'vax-icon v-' + type, html: SYRINGE }),
    h('span', { class: 'vax-main' },
      h('b', {}, v.name, v.sub ? h('small', {}, v.sub) : null),
      h('small', {}, last ? `마지막 접종 ${fmtDate(last.date, { short: true })}` : '접종 기록 없음')),
    h('span', { class: 'vax-next' },
      next ? h('span', { class: 'dday' + (dd.diff < 0 ? ' late' : dd.diff <= 7 ? ' soon' : '') }, dd.label) : h('span', { class: 'dday none' }, '예정 없음'),
      next ? h('small', {}, fmtDate(next.date, { short: true })) : null));
}
function renderVaccine() {
  const upcoming = VAX_ORDER.map(t => ({ t, n: vaxInfo(t).next })).filter(x => x.n).sort((a, b) => a.n.date.localeCompare(b.n.date));
  const out = [];
  if (upcoming.length) {
    const { t, n } = upcoming[0];
    const dd = dday(n.date);
    out.push(h('div', { class: 'card h-summary' },
      h('div', {}, h('small', {}, '가장 가까운 접종'), h('div', { class: 'big sm' }, vaxName(t)), h('small', {}, fmtDate(n.date))),
      h('div', { class: 'delta ' + (dd.diff < 0 ? 'up' : '') }, dd.label)));
  }
  out.push(h('div', { class: 'vax-list' }, VAX_ORDER.map(vaxCard)));
  out.push(h('p', { class: 'note' }, '접종 예정일은 캘린더 탭에도 표시돼요. 항목을 누르면 접종 기록과 예정일을 관리할 수 있어요.'));
  return out;
}
function openVaxDetail(type) {
  hs.vaxOpen = type;
  renderVaxDetail(type);
  if (!$('#vdetail').classList.contains('open')) openSheet($('#vdetail'));
}
function renderVaxDetail(type) {
  const v = VACCINES[type];
  const { recs, last, next } = vaxInfo(type);
  $('#vd-title').textContent = v.name;
  const dd = next ? dday(next.date) : null;
  const sorted = [...recs].sort(byDateDesc);
  $('#vd-body').replaceChildren(...[
    h('div', { class: 'vd-hero' },
      h('span', { class: 'vax-icon lg v-' + type, html: SYRINGE }),
      h('h2', {}, v.name, v.sub ? h('small', {}, v.sub) : null),
      h('p', { class: 'muted' }, `권장 주기: ${v.cycle}`)),
    h('div', { class: 'vd-grid' },
      h('div', { class: 'card vd-box' }, h('small', {}, '다음 예정일'),
        next ? [h('b', {}, fmtDate(next.date, { short: true })), h('span', { class: 'dday' + (dd.diff < 0 ? ' late' : dd.diff <= 7 ? ' soon' : '') }, dd.label)] : h('b', { class: 'muted' }, '없음')),
      h('div', { class: 'card vd-box' }, h('small', {}, '마지막 접종'),
        last ? [h('b', {}, fmtDate(last.date, { short: true })), h('span', { class: 'muted' }, `${-dday(last.date).diff}일 전`)] : h('b', { class: 'muted' }, '없음'))),
    h('div', { class: 'vd-actions' },
      h('button', { class: 'btn', onclick: () => openHealthForm('vaccine', null, { vtype: type, status: 'done' }) }, '접종 완료 기록'),
      h('button', { class: 'btn ghost', onclick: () => openHealthForm('vaccine', null, { vtype: type, status: 'scheduled', date: last ? addMonths(last.date, v.addMonths) : todayStr() }) }, '예정일 추가')),
    next ? h('button', { class: 'text-btn link', onclick: () => goCalendar(next.date) }, '캘린더에서 예정일 보기 →') : null,
    h('h3', { class: 'h-date' }, '접종 기록'),
    sorted.length ? h('div', { class: 'card list' }, sorted.map(r => {
      const [cls, label] = VAX_TAG[vaxState(r)];
      return h('button', { class: 'h-item', onclick: () => vaxMenu(r) },
        h('span', { class: 'h-main' }, h('b', {}, fmtDate(r.date)), r.memo ? h('small', {}, r.memo) : null),
        h('span', { class: 'h-side' }, h('span', { class: 'tag-st ' + cls }, label)));
    })) : emptyNote('아직 기록이 없어요')].filter(Boolean));
}
function vaxMenu(r) {
  const extra = r.status === 'scheduled' && !vaxCovered(r) ? [{ label: '접종 완료로 표시', run: () => openHealthForm('vaccine', r, { status: 'done', date: r.date > todayStr() ? todayStr() : r.date }) }] : [];
  recMenu(r, `${vaxName(r.vtype)} · ${fmtDate(r.date, { short: true })}`, extra);
}
function goCalendar(ds) {
  const n = sheetStack.length;
  while (sheetStack.length) hideSheet(sheetStack[sheetStack.length - 1]);
  if (n) history.go(-n);
  const d = parseDate(ds);
  state.calMonth = new Date(d.getFullYear(), d.getMonth(), 1);
  state.calSelected = ds;
  state.calBg.clear();
  setView('calendar', { keepScroll: false });
}
$('#vd-close').addEventListener('click', () => closeSheet($('#vdetail')));

/* ---------- 캘린더 연동 ---------- */
function healthCalMarks(ds) {
  const vs = H('vaccine').filter(r => r.date === ds);
  if (!vs.length) return null;
  const types = [...new Set(vs.map(r => r.vtype))];
  return h('span', { class: 'cal-vax' }, types.map(t => h('i', { class: 'v-' + t + (vs.some(r => r.vtype === t && ['done', 'covered'].includes(vaxState(r))) ? ' done' : '') })));
}
function healthCalLabel(ds) {
  const vs = H('vaccine').filter(r => r.date === ds);
  return vs.length ? ', ' + vs.map(r => `${VACCINES[r.vtype].name} ${r.status === 'done' ? '접종' : vaxCovered(r) ? '예정(맞음)' : '예정'}`).join(', ') : '';
}
function healthDayBlock(ds) {
  const items = [];
  for (const r of H('vaccine').filter(r => r.date === ds)) {
    const st = vaxState(r);
    items.push(h('button', { class: 'h-item', onclick: () => openVaxDetail(r.vtype) },
      h('span', { class: 'h-main row' }, h('span', { class: 'vax-icon sm v-' + r.vtype, html: SYRINGE }), h('b', {}, vaxName(r.vtype))),
      h('span', { class: 'h-side' }, h('span', { class: 'tag-st ' + VAX_TAG[st][0] }, { done: '접종 완료', covered: '예정 · 접종함', late: '예정일 지남', sched: `접종 예정 · ${dday(ds).label}` }[st]))));
  }
  const goSeg = seg => () => { hs.seg = seg; setView('health', { keepScroll: false }); };
  for (const r of H('weight').filter(r => r.date === ds)) items.push(h('button', { class: 'h-item', onclick: goSeg('weight') }, h('span', { class: 'h-main' }, h('b', {}, '몸무게')), h('span', { class: 'h-side' }, h('b', {}, `${fmtNum(r.kg)} kg`))));
  const sn = H('snack').filter(r => r.date === ds);
  if (sn.length) items.push(h('button', { class: 'h-item', onclick: goSeg('snack') }, h('span', { class: 'h-main' }, h('b', {}, '간식'), h('small', {}, sn.map(r => `${r.name} ${fmtNum(r.amount)}${r.unit}`).join(', '))), h('span', { class: 'h-side' }, `${sn.length}번`)));
  const pt = H('potty').filter(r => r.date === ds);
  if (pt.length) {
    const st = [...new Set(pt.map(r => r.poopStatus).filter(Boolean))];
    items.push(h('button', { class: 'h-item', onclick: goSeg('potty') },
      h('span', { class: 'h-main' }, h('b', {}, '대소변'), h('small', {}, pottySum(pt))),
      h('span', { class: 'h-side row' }, st.map(poopBadge))));
  }
  for (const r of H('condition').filter(r => r.date === ds)) items.push(h('button', { class: 'h-item', onclick: goSeg('condition') }, h('span', { class: 'h-main' }, h('b', {}, '건강 상태'), (r.symptoms || []).length ? h('small', {}, r.symptoms.join(', ')) : null), h('span', { class: 'h-side' }, statusBadge(r.status))));
  return items.length ? h('div', { class: 'card list cal-health' }, items) : null;
}

/* ---------- 입력 폼 ---------- */
const field = (label, ...inputs) => h('label', { class: 'field' }, h('span', { class: 'field-label' }, label), ...inputs);
let formSave = null;
function openHealthForm(kind, rec = null, preset = {}) {
  const v = { ...(rec || {}), ...preset };
  const body = $('#hs-body');
  const titles = { weight: '몸무게', snack: '간식', potty: '대소변', condition: '건강 상태', vaccine: '접종' };
  $('#hs-title').textContent = `${titles[kind]} ${rec ? '수정' : '기록'}`;
  const date = h('input', { type: 'date', value: v.date || todayStr() });
  if (kind !== 'vaccine') date.max = todayStr();
  const memo = h('textarea', { rows: 2, maxlength: 200, placeholder: '메모 (선택)' });
  memo.value = v.memo || '';
  let collect;

  if (kind === 'weight') {
    const last = H('weight').sort(byDateDesc)[0];
    const kg = h('input', { type: 'number', inputmode: 'decimal', step: '0.01', min: '0', placeholder: last ? fmtNum(last.kg) : '예: 4.8', value: v.kg != null ? fmtNum(v.kg) : '' });
    body.replaceChildren(field('날짜', date), field('몸무게 (kg)', h('div', { class: 'unit-input' }, kg, h('span', {}, 'kg'))), field('메모', memo));
    setTimeout(() => kg.focus(), 320);
    collect = () => {
      const n = parseFloat(kg.value);
      if (!(n > 0 && n < 200)) { toast('몸무게를 입력해 주세요'); return null; }
      return { kg: n };
    };
  } else if (kind === 'snack') {
    const names = snackNames();
    const dl = h('datalist', { id: 'snack-names' }, names.map(n => h('option', { value: n.name })));
    const name = h('input', { type: 'text', list: 'snack-names', maxlength: 30, placeholder: '예: 닭가슴살 육포', value: v.name || '' });
    const amount = h('input', { type: 'number', inputmode: 'decimal', step: 'any', min: '0', placeholder: '1', value: v.amount != null ? fmtNum(v.amount) : '' });
    let unit = v.unit || '개';
    const unitBox = h('div', { class: 'seg-mini' });
    const drawUnits = () => unitBox.replaceChildren(...UNITS.map(u => h('button', { type: 'button', class: u === unit ? 'on' : '', onclick: () => { unit = u; drawUnits(); } }, u)));
    drawUnits();
    // 예전에 먹은 간식이면 지난번 양을 회색 안내로 보여 주고, 비워 두면 그 양으로 저장
    name.addEventListener('input', () => {
      const n = names.find(x => x.name === name.value.trim());
      amount.placeholder = n ? fmtNum(n.amount) : '1';
      if (n && !amount.value) { unit = n.unit; drawUnits(); }
    });
    body.replaceChildren(field('날짜', date), field('간식 이름', name, dl), field('먹은 양', amount, unitBox), field('메모', memo));
    if (!v.name) setTimeout(() => name.focus(), 320);
    collect = () => {
      const nm = name.value.trim();
      const a = parseFloat(amount.value || amount.placeholder || '1');
      if (!nm) { toast('간식 이름을 입력해 주세요'); return null; }
      if (!(a > 0)) { toast('먹은 양을 입력해 주세요'); return null; }
      return { name: nm, amount: a, unit };
    };
  } else if (kind === 'potty') {
    const now = new Date();
    const time = h('input', { type: 'time', value: v.time || (rec ? '' : `${pad(now.getHours())}:${pad(now.getMinutes())}`) });
    let poopStatus = v.poopStatus || null;
    const stBox = h('div', { class: 'seg-mini' });
    // 한 번 더 누르면 선택 해제 (감자만 기록할 때)
    const drawSt = () => stBox.replaceChildren(...Object.entries(POOP).map(([k, p]) =>
      h('button', { type: 'button', class: k === poopStatus ? 'on' : '', onclick: () => { poopStatus = k === poopStatus ? null : k; drawSt(); } }, p.label)));
    drawSt();
    const poop = h('textarea', { rows: 2, maxlength: 200, placeholder: '예: 엄지손가락만 한 크기, 진한 갈색' });
    poop.value = v.poop || '';
    const pee = h('textarea', { rows: 2, maxlength: 200, placeholder: '예: 큰 거 1개 작은 거 2개' });
    pee.value = v.pee || '';
    const cnt = { poop: rec ? poopN(v) : 0, pee: rec ? peeN(v) : 0 };
    const cntBox = k => {
      const box = h('div', { class: 'potty-cnt' });
      const draw = () => box.replaceChildren(stepper(`${cnt[k]}개`,
        () => { cnt[k] = Math.max(0, cnt[k] - 1); draw(); },
        () => { cnt[k] = Math.min(30, cnt[k] + 1); draw(); }, k === 'poop' ? '맛동산 개수' : '감자 개수'));
      draw();
      return box;
    };
    body.replaceChildren(
      h('div', { class: 'row-2' }, field('날짜', date), field('시간', time)),
      h('div', { class: 'field' }, h('span', { class: 'field-label' }, '맛동산'), cntBox('poop'), stBox, poop),
      h('div', { class: 'field' }, h('span', { class: 'field-label' }, '감자'), cntBox('pee'), pee), field('메모', memo));
    collect = () => {
      const r = { time: time.value, poopStatus, poop: poop.value.trim(), pee: pee.value.trim(), poopCount: cnt.poop, peeCount: cnt.pee };
      // 상태나 메모만 적고 개수를 안 골랐으면 1개로
      if (!r.poopCount && (r.poopStatus || r.poop)) r.poopCount = 1;
      if (!r.peeCount && r.pee) r.peeCount = 1;
      if (!r.poopCount && !r.peeCount) { toast('맛동산이나 감자 개수를 골라 주세요'); return null; }
      return r;
    };
  } else if (kind === 'condition') {
    let status = v.status || 'good';
    const sel = new Set(v.symptoms || []);
    const stBox = h('div', { class: 'status-pick' });
    const drawSt = () => stBox.replaceChildren(...Object.entries(STATUS).map(([k, s]) =>
      h('button', { type: 'button', class: 'status ' + k + (k === status ? ' on' : ''), onclick: () => { status = k; drawSt(); } }, h('span', { html: s.icon }), s.label)));
    drawSt();
    const symBox = h('div', { class: 'chips' });
    const custom = h('input', { type: 'text', class: 'mini-input', placeholder: '+ 직접 입력', maxlength: 15, enterkeyhint: 'done' });
    const drawSym = () => {
      const all = [...new Set([...SYMPTOMS, ...sel])];
      symBox.replaceChildren(...all.map(s => h('button', { type: 'button', class: 'chip' + (sel.has(s) ? ' selected' : ''), onclick: () => { sel.has(s) ? sel.delete(s) : sel.add(s); drawSym(); } }, s)), custom);
    };
    const addCustom = () => { const t = custom.value.trim(); if (t) { sel.add(t); custom.value = ''; drawSym(); } };
    custom.addEventListener('keydown', e => { if (e.key === 'Enter' && !e.isComposing) { e.preventDefault(); addCustom(); } });
    custom.addEventListener('blur', addCustom);
    drawSym();
    memo.placeholder = '예: 병원 다녀옴, 약 먹음, 산책 후 기운 없음';
    memo.rows = 3;
    body.replaceChildren(field('날짜', date), h('div', { class: 'field' }, h('span', { class: 'field-label' }, '컨디션'), stBox),
      h('div', { class: 'field' }, h('span', { class: 'field-label' }, '증상 (해당하는 것 선택)'), symBox), field('메모', memo));
    collect = () => { addCustom(); return { status, symptoms: [...sel] }; };
  } else if (kind === 'vaccine') {
    let vtype = v.vtype || 'combo', status = v.status || 'done';
    const typeBox = h('div', { class: 'seg-mini wide' });
    const stBox = h('div', { class: 'seg-mini wide' });
    const nextChk = h('input', { type: 'checkbox' });
    const nextDate = h('input', { type: 'date' });
    const nextRow = h('div', { class: 'field next-row' },
      h('label', { class: 'check' }, nextChk, h('span', {}, '다음 접종 예정일도 등록')), nextDate);
    const suggestNext = () => { nextDate.value = addMonths(date.value || todayStr(), VACCINES[vtype].addMonths); };
    const draw = () => {
      typeBox.replaceChildren(...VAX_ORDER.map(t => h('button', { type: 'button', class: t === vtype ? 'on' : '', onclick: () => { vtype = t; draw(); suggestNext(); } }, VACCINES[t].name)));
      stBox.replaceChildren(...[['done', '접종 완료'], ['scheduled', '접종 예정']].map(([k, l]) => h('button', { type: 'button', class: k === status ? 'on' : '', onclick: () => { status = k; draw(); } }, l)));
      // 새 완료 기록일 때만 다음 예정일 자동 등록 제안 (이미 예정이 있으면 기본 해제)
      const hasFuture = vaxInfo(vtype).sched.some(r => r.date > (date.value || todayStr()) && (!rec || r.id !== rec.id));
      nextRow.hidden = status !== 'done';
      nextChk.checked = status === 'done' && !hasFuture;
      nextDate.disabled = !nextChk.checked;
    };
    nextChk.addEventListener('change', () => { nextDate.disabled = !nextChk.checked; });
    date.addEventListener('change', () => { suggestNext(); draw(); });
    draw(); suggestNext();
    memo.placeholder = '예: OO동물병원, 3차 접종';
    body.replaceChildren(h('div', { class: 'field' }, h('span', { class: 'field-label' }, '접종 항목'), typeBox),
      h('div', { class: 'field' }, h('span', { class: 'field-label' }, '상태'), stBox),
      field('날짜', date), nextRow, field('메모', memo));
    collect = () => ({ vtype, status, _next: status === 'done' && nextChk.checked && nextDate.value ? nextDate.value : null });
  }

  formSave = async () => {
    const data = collect();
    if (!data) return;
    if (!date.value) return toast('날짜를 선택해 주세요');
    const { _next, ...fields } = data;
    const out = { ...(rec || {}), id: rec ? rec.id : uid(), kind, date: date.value, memo: memo.value.trim(), ...fields };
    try {
      await saveHealth(out);
      if (_next && !vaxInfo(out.vtype).sched.some(r => r.date === _next)) {
        await saveHealth({ id: uid(), kind: 'vaccine', vtype: out.vtype, status: 'scheduled', date: _next, memo: '' });
      }
    } catch (e) {
      console.error(e);
      return toast('저장하지 못했어요');
    }
    closeSheet($('#hsheet'));
    refreshHealth();
    toast(_next ? `저장했어요 · 다음 예정일 ${fmtDate(_next, { short: true })}` : rec ? '수정했어요' : '기록했어요');
  };
  $('#hsheet .sheet-body').scrollTop = 0;
  openSheet($('#hsheet'));
}
$('#hs-cancel').addEventListener('click', () => closeSheet($('#hsheet')));
$('#hs-save').addEventListener('click', () => formSave && formSave());
