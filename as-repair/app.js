'use strict';
// ───────────────────────── 기본 도구 ─────────────────────────
const $ = (s, r = document) => r.querySelector(s);
const $$ = (s, r = document) => [...r.querySelectorAll(s)];
const esc = s => String(s ?? '').replace(/[&<>"']/g, c => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[c]));
const uid = () => Date.now().toString(36) + Math.random().toString(36).slice(2, 8);
const pad = n => String(n).padStart(2, '0');
const ymd = d => `${d.getFullYear()}-${pad(d.getMonth() + 1)}-${pad(d.getDate())}`;
// 날짜 · 시각은 휴대폰 시간대와 상관없이 한국 시간(KST)으로 셈
// kNow(ms): 그 순간의 한국 시각이 '로컬 시각 칸'(getDate · getHours …)에 들어 있는 Date
const kNow = (ms = Date.now()) => new Date(ms + (540 + new Date(ms).getTimezoneOffset()) * 60000);
const today = () => ymd(kNow());
const won = n => (Number(n) || 0).toLocaleString('ko-KR');
const korDate = s => {
  if (!s) return '';
  const [y, m, d] = s.slice(0, 10).split('-').map(Number);
  return `${y}년 ${m}월 ${d}일`;
};
const shortDate = s => {
  if (!s) return '';
  const [, m, d] = s.slice(0, 10).split('-').map(Number);
  return `${m}월 ${d}일`;
};
const serialKey = s => String(s || '').toUpperCase().replace(/[^0-9A-Z]/g, '');

const RESULTS = [
  { key: 'fixed', label: '수리 완료', tone: 'good', desc: '고쳐서 정상으로 작동해요' },
  { key: 'ok', label: '이상 없음', tone: 'info', desc: '점검했는데 고장이 아니에요' },
  { key: 'parts', label: '부품 대기', tone: 'warn', desc: '부품이 와야 고칠 수 있어요' },
  { key: 'unfixable', label: '수리 불가', tone: 'bad', desc: '고칠 수 없어요' },
  { key: 'cancel', label: '폐기', tone: 'gray', desc: '고치지 않고 폐기해요' },
];
const resultOf = k => RESULTS.find(r => r.key === k);

const DEFAULTS = {
  causes: ['부품 노후', '충격·파손', '침수·습기', '이물질·먼지', '전원부 불량', '기판(PCB) 불량', '모터 불량', '센서 불량', '배선·접촉 불량', '사용 부주의', '원인 불명'],
  actions: ['부품 교체', '청소', '분해 점검', '재조립', '납땜 수리', '배선 정리', '조정·세팅', '소프트웨어 초기화', '작동 시험'],
};

const STAGES = {
  new: { label: '새로 들어옴', tone: 'info' },
  progress: { label: '정보 입력 중', tone: 'accent' },
  ready: { label: '수리 대기', tone: 'accent' },
  hold: { label: '부품 대기', tone: 'warn' },
  done: { label: '수리 완료', tone: 'good' },
};

// ───────────────────────── 설정 ─────────────────────────
const Settings = {
  data: { tech: '', fontSize: 'm', models: [] },
  load() {
    try { Object.assign(this.data, JSON.parse(localStorage.getItem('as-settings') || '{}')); } catch {}
    delete this.data.center;
    if (!Array.isArray(this.data.models)) this.data.models = [];
    // 글씨 크기 5단계로 바꾸면서 예전 값을 한 단계씩 작게 옮김 (예전 '크게'가 기본이라 너무 컸음)
    if (this.data.fsVer !== 2) {
      this.data.fontSize = { m: 's', l: 'm', xl: 'l' }[this.data.fontSize] || 'm';
      this.data.fsVer = 2;
      localStorage.setItem('as-settings', JSON.stringify(this.data));
    }
    if (!['xs', 's', 'm', 'l', 'xl'].includes(this.data.fontSize)) this.data.fontSize = 'm';
    // 예전 기기별 이니셜 · 관리자 비밀번호는 서버 계정으로 바뀌어서 지움
    delete this.data.tech; delete this.data.admin; delete this.data.adminPin;
    Object.defineProperty(this.data, 'tech', { get: () => Cloud.me?.ini || '', enumerable: false });
    Object.defineProperty(this.data, 'admin', { get: () => Cloud.me?.role === 'admin', enumerable: false });
    document.documentElement.dataset.fs = this.data.fontSize;
  },
  set(k, v) {
    this.data[k] = v;
    localStorage.setItem('as-settings', JSON.stringify(this.data));
    if (k === 'fontSize') document.documentElement.dataset.fs = v;
  },
};

// ───────── 권한 ─────────
// 관리자는 전부. 기사 · 기사 외 직원은 관리자가 골라 준 것만 (기사는 해피콜 · 입금 확인 불가)
const PERMS = [
  ['intake', '입고 정보 입력', '시리얼 · 제조년월 · 부속품, 한 건 직접 입력', 'work'],
  ['repair', '수리 기록 작성', '점검 결과 · 교체 부품 · 사진', 'work'],
  ['happy', '해피콜', '수리비 무상/유상 고르기 · 해피콜 완료', 'work'],
  ['pay', '유상 입금 확인', '출고 탭에서 입금 확인 버튼을 누름', 'work'],
  ['ship', '출고 완료', '포장한 뒤 출고 완료 버튼을 누름', 'work'],
  ['import', '엑셀 입고리스트 불러오기', '물류팀 엑셀로 제품 목록 올리기'],
  ['export', '엑셀 내보내기 · 내역서 모아 받기', '수리 결과 엑셀 · PDF'],
  ['delete', '제품 · 묶음 지우기', '잘못 들어온 제품을 목록에서 지움'],
  ['models', '모델별 부속품 · 부품 관리', '모델 추가 · 고치기 · 지우기'],
  ['team', '기사별 실적 비교', '모든 기사의 실적 보기'],
  ['backup', '백업 만들기 · 불러오기', ''],
  ['hours', '사용 시간 · 휴일 관리', '시간 더 열어주기 · 휴일 넣기'],
  ['anytime', '시간 제한 없이 사용', '주말 · 밤에도 앱을 씀'],
];
const PERM_SHORT = { import: '입고 엑셀', export: '내보내기', delete: '지우기', models: '모델 관리', team: '실적 비교', backup: '백업', hours: '사용 시간', anytime: '시간 제한 없음', pay: '입금 확인',
  intake: '입고 입력', repair: '수리 기록', happy: '해피콜', ship: '출고' };
const ROLE_NAME = { admin: '관리자', tech: '기사', staff: '기사 외 직원' };
const TECH_NO = ['happy', 'pay'];                    // 기사는 받을 수 없는 권한
const ROLE_DEFAULT = { tech: ['intake', 'repair', 'ship'], staff: [] };   // 직원 추가할 때 미리 체크
const can = p => Cloud.me?.role === 'admin'
  || (!(Cloud.me?.role === 'tech' && TECH_NO.includes(p)) && (Cloud.me?.perms || []).includes(p));

// ───────── 사용 시간 (한국 시간 기준) ─────────
const DAY_KO = ['', '월', '화', '수', '목', '금', '토', '일'];
const DEF_HOURS = { start: '08:25', end: '17:35', days: [1, 2, 3, 4, 5] };
const hoursOf = () => ({ ...DEF_HOURS, ...(Cloud.status?.hours || {}) });
function hoursText(h = hoursOf()) {
  const d = [...h.days].map(Number).sort((a, b) => a - b);
  const days = d.join(',') === '1,2,3,4,5' ? '평일(월~금)' : d.map(x => DAY_KO[x]).join('·');
  return `${days} ${h.start} ~ ${h.end}`;
}
const kst = ms => { const d = new Date(ms + 9 * 3600e3).toISOString(); return { date: d.slice(0, 10), dow: new Date(ms + 9 * 3600e3).getUTCDay() || 7, hm: d.slice(11, 16) }; };
const serverNow = () => Date.now() + (Cloud.status?.skew || 0);
const kstMs = (date, hm) => Date.parse(`${date}T${hm}:00+09:00`);
const holidayOn = date => (Cloud.status?.holidays || []).find(x => x.day === date);
const extraAt = t => (Cloud.status?.extra || []).find(e => Date.parse(e.start_at) <= t && t < Date.parse(e.end_at));
// 직원이 지금 쓸 수 있는 시간인지 (서버와 같은 규칙)
function openForAll(t = serverNow()) {
  if (extraAt(t)) return true;
  const h = hoursOf(), k = kst(t);
  if (!h.days.map(Number).includes(k.dow) || holidayOn(k.date)) return false;
  return k.hm >= h.start && k.hm < h.end;
}
const freePass = () => can('anytime');   // 관리자 · '시간 제한 없이' 권한
const localOpen = () => !Cloud.me || !Cloud.status || freePass() || openForAll();
// 다음에 열리는 때
function nextOpen(t = serverNow()) {
  const h = hoursOf();
  let best = Infinity;
  for (const e of Cloud.status?.extra || []) { const a = Date.parse(e.start_at); if (a > t && a < best) best = a; }
  for (let i = 0; i < 21; i++) {
    const k = kst(t + i * 864e5);
    if (!h.days.map(Number).includes(k.dow) || holidayOn(k.date)) continue;
    const a = kstMs(k.date, h.start);
    if (a > t && a < best) best = a;
  }
  return best === Infinity ? null : best;
}
function fmtKst(ms, withTime = true) {
  const k = kst(ms), n = kst(serverNow());
  const [, m, d] = k.date.split('-').map(Number);
  const day = k.date === n.date ? '오늘' : k.date === kst(serverNow() + 864e5).date ? '내일' : '';
  const label = `${m}월 ${d}일 (${DAY_KO[k.dow]})`;
  return (day ? `${day} ${label}` : label) + (withTime ? ` ${k.hm}` : '');
}

// 모델별 부속품·부품 목록 (설정에서 등록)
const modelKey = s => String(s || '').toUpperCase().replace(/[^0-9A-Z가-힣]/g, '');
function modelExact(name) { const k = modelKey(name); return k ? Settings.data.models.find(m => modelKey(m.model) === k) || null : null; }
function modelInfo(model) {
  const k = modelKey(model);
  if (!k) return null;
  const exact = modelExact(model);
  if (exact) return exact;
  // "WM-T21A 세탁기"처럼 모델명 뒤에 글이 더 붙어 있어도 같은 모델로 봄
  return Settings.data.models.filter(m => { const mk = modelKey(m.model); return mk.length >= 3 && k.startsWith(mk); })
    .sort((a, b) => modelKey(b.model).length - modelKey(a.model).length)[0] || null;
}
const saveModels = () => {
  Settings.set('models', Settings.data.models);
  Cloud.saveSetting('models', Settings.data.models).catch(e => toast(e.message || '모델 목록을 서버에 저장하지 못했어요', 'bad'));
};
const modelLink = model => `#/model/${encodeURIComponent((modelInfo(model) || { model }).model)}`;

// ───────────────────────── 상태 ─────────────────────────
const state = {
  items: [],
  batches: [],
  query: '',
  filter: 'all',   // 수리 대기 제품 화면: all | new | progress | hold
  doneDate: null,  // 수리 완료 화면에서 고른 날짜
  mePeriod: 'day',     // 마이페이지 그래프: day | week | month
  teamPeriod: 'month', // 기사별 비교: today | week | month | all
  batch: 'all',
  shipChip: 'today', // 출고 탭: today | pay | done
  inDate: 'all',     // 입고 탭: 고른 입고일 (all = 모든 날짜)
  shipAll: false,
  filters: { in: 'all', todo: 'all' },
  pendingImport: null,
};

function touched(it) {
  return !!(it.serial || it.noSerial || it.mfg || it.result || it.causes?.length || it.actions?.length || it.actionNote ||
    it.parts?.length || it.repairCount || it.fault || it.memo || it.photos?.length || it.accessories?.length);
}
// 제품 정보(시리얼 · 제조년월 · 함께 들어온 부속품)가 다 들어가면 입고 → 수리 대기
function infoDone(it) {
  const serialOk = it.noSerial || /^\d{4}$/.test(it.serial || '');
  const mfgOk = it.mfg === 'unknown' || /^\d{4}-\d{2}$/.test(it.mfg || '');
  const accOk = it.noAcc || (it.accessories || []).length > 0;
  return serialOk && mfgOk && accOk;
}
function infoMissing(it) {
  const m = [];
  if (!(it.noSerial || /^\d{4}$/.test(it.serial || ''))) m.push('시리얼');
  if (!(it.mfg === 'unknown' || /^\d{4}-\d{2}$/.test(it.mfg || ''))) m.push('제조년월');
  if (!(it.noAcc || (it.accessories || []).length)) m.push('부속품');
  return m;
}
// 아직 수리 완료가 아닌 제품이 어느 탭에 있는지: 'in'(입고) | 'todo'(수리 대기)
const tabOf = it => (it.status === 'done' ? 'done' : it.status === 'hold' || infoDone(it) ? 'todo' : 'in');
function stage(it) {
  if (it.status === 'done') return 'done';
  if (it.status === 'hold') return 'hold';
  if (infoDone(it)) return 'ready';
  return touched(it) ? 'progress' : 'new';
}
const batchOf = id => state.batches.find(b => b.id === id);

function blankItem(fields) {
  const now = new Date().toISOString();
  return {
    id: uid(), batchId: '', seq: 0,
    name: '', phone4: '', model: '', symptom: '', extra: {}, urgent: false,
    serial: '', noSerial: false, mfg: '', accessories: [], noAcc: false,
    result: '', causes: [], actions: [], actionNote: '', parts: [], repairCount: '', fault: '', costType: '', cost: 0,
    memo: '', tech: '', repairDate: '', photos: [],
    status: 'wait', createdAt: now, updatedAt: now, doneAt: '',
    happyCall: false, happyCallAt: '', happyCallBy: '', paid: false, paidAt: '', paidBy: '',
    shipped: false, shipDate: '', shippedAt: '', shippedBy: '',
    ...fields,
  };
}

// 예전 버전에서 저장한 기록에는 새로 생긴 칸이 없을 수 있어서 빈 값으로 채움
const ARRAY_FIELDS = ['causes', 'actions', 'parts', 'photos', 'accessories'];
function normItem(it) {
  const base = blankItem({});
  const n = { ...base, ...it };
  for (const k of Object.keys(base)) if (n[k] == null) n[k] = base[k];
  for (const k of ARRAY_FIELDS) if (!Array.isArray(n[k])) n[k] = [];
  n.parts = n.parts.filter(p => p && typeof p === 'object').map(p => ({ ...p, name: String(p.name ?? ''), qty: Math.max(1, Number(p.qty) || 1), used: !!p.used }));
  if (!n.extra || typeof n.extra !== 'object') n.extra = {};
  return n;
}

// 저장: 기기 사본에 먼저 넣고 서버로 보냄. 인터넷이 끊겼으면 연결될 때 보냄
async function saveItem(it) {
  it.updatedAt = new Date().toISOString();
  const i = state.items.findIndex(x => x.id === it.id);
  if (i >= 0) state.items[i] = it; else state.items.push(it);
  await DB.items.put(it);
  updateCounts();
  return Cloud.pushItem(state, it.id);
}

function sortItems(list) {
  const bOrder = new Map(state.batches.map(b => [b.id, b.importedAt]));
  return list.sort((a, b) => (bOrder.get(a.batchId) || '').localeCompare(bOrder.get(b.batchId) || '') || a.seq - b.seq);
}
// 긴급 건은 맨 위로 (sort는 순서를 유지하므로 나머지 순서는 그대로)
const urgentFirst = list => list.sort((a, b) => (b.urgent ? 1 : 0) - (a.urgent ? 1 : 0));
// 수리 완료 → [해피콜 완료]를 눌러야 출고로 넘어감
// 유상은 해피콜 → 입금 확인까지 돼야 출고 가능
const needsPay = it => it.costType === 'paid' && !it.paid;
const afterHappy = it => it.status === 'done' && it.happyCall && !it.shipped;
const shipWaiting = () => state.items.filter(it => afterHappy(it) && !needsPay(it));
const payWaiting = () => state.items.filter(it => afterHappy(it) && needsPay(it));
const PAY_LATE = 5;   // 입금 대기 며칠째부터 빨갛게
// 그날부터 오늘까지 지난 날수 (한국 날짜 기준)
const kDay = iso => /^\d{4}-\d\d-\d\d$/.test(iso) ? iso : ymd(kNow(Date.parse(iso)));
const daysAgo = iso => { if (!iso) return 0; return Math.max(0, Math.round((Date.parse(today()) - Date.parse(kDay(iso))) / 864e5)); };
// 입고일 = 엑셀 올릴 때 고른 날짜 (묶음의 date). 예전 기록은 올린 시각의 한국 날짜
const inDateOf = it => { const b = batchOf(it.batchId); return b ? (b.date || (b.importedAt ? kDay(b.importedAt) : '')) : ''; };
const IN_STALE = 7;   // 입고에 며칠째 남아 있으면 경고
const daysSinceDate = d => d ? daysAgo(d + 'T00:00:00') : 0;
const dayName = d => { const n = daysSinceDate(d); return !d ? '날짜 모름' : n === 0 ? `오늘 · ${shortDate(d)}` : n === 1 ? `어제 · ${shortDate(d)}` : shortDate(d); };
const payWaitText = it => { const d = daysAgo(it.happyCallAt); return d ? `입금 대기 · ${d}일 지남` : '입금 대기 · 오늘'; };
const stageLabel = it => (it.shipped ? '출고 완료' : afterHappy(it) && needsPay(it) ? '입금 대기' : STAGES[stage(it)].label);

function updateCounts() {
  let inn = 0, todo = 0, done = 0;
  for (const it of state.items) { const t = tabOf(it); if (t === 'in') inn++; else if (t === 'todo') todo++; else done++; }
  $('#cnt-in').textContent = inn || '';
  $('#cnt-todo').textContent = todo || '';
  $('#cnt-done').textContent = done || '';
  const sw = shipWaiting().length, pw = can('pay') ? payWaiting().length : 0;
  $('#cnt-ship').textContent = pw ? `${sw}+${pw}` : sw || '';
  $('#cnt-ship').title = pw ? `오늘 출고 ${sw}건 · 입금 대기 ${pw}건` : '';
}

// ───────────────────────── 화면 공통 ─────────────────────────
let toastTimer;
function toast(msg, tone = '') {
  const t = $('#toast');
  t.textContent = msg;
  t.className = 'toast ' + tone;
  t.hidden = false;
  clearTimeout(toastTimer);
  toastTimer = setTimeout(() => { t.hidden = true; }, 2600);
}

function setSaveState(text, tone = '') {
  const el = $('#save-state');
  el.textContent = text;
  el.className = 'save-state ' + tone;
}

// 큰 글씨 확인창 (기본 confirm 창은 글씨가 작아서 직접 만듦)
function modal(html, { onOpen, sheet = false } = {}) {
  return new Promise(resolve => {
    const root = $('#modal-root');
    const wrap = document.createElement('div');
    wrap.className = 'modal-wrap' + (sheet ? ' sheet' : '');
    wrap.innerHTML = `<div class="modal" role="dialog" aria-modal="true">${html}</div>`;
    root.appendChild(wrap);
    document.body.classList.add('locked');
    const close = v => {
      wrap.remove();
      if (!root.children.length) document.body.classList.remove('locked');
      resolve(v);
    };
    wrap.addEventListener('click', e => {
      if (e.target === wrap) return close(undefined);
      const b = e.target.closest('[data-close]');
      if (b) close(b.dataset.close);
    });
    wrap._close = close;
    onOpen && onOpen(wrap.firstElementChild, close);
  });
}
function closeAllModals() { $$('#modal-root .modal-wrap').forEach(w => w._close && w._close(undefined)); }

async function ask(message, { ok = '확인', cancel = '취소', danger = false, sub = '' } = {}) {
  const v = await modal(`
    <p class="modal-msg">${message}</p>
    ${sub ? `<p class="modal-sub">${sub}</p>` : ''}
    <div class="modal-btns">
      ${cancel ? `<button class="btn btn-ghost" data-close="no">${esc(cancel)}</button>` : ''}
      <button class="btn ${danger ? 'btn-danger' : 'btn-primary'}" data-close="yes">${esc(ok)}</button>
    </div>`);
  return v === 'yes';
}
const tell = (message, sub = '') => ask(message, { ok: '알겠어요', cancel: '', sub });

function askText(title, { placeholder = '', value = '', ok = '넣기', numeric = false } = {}) {
  return new Promise(resolve => {
    let input;
    modal(`
      <p class="modal-msg">${esc(title)}</p>
      <input class="input" id="ask-text" placeholder="${esc(placeholder)}" value="${esc(value)}" enterkeyhint="done" autocomplete="off"
        ${numeric ? 'type="password" inputmode="numeric" pattern="[0-9]*" maxlength="4"' : ''}>
      <div class="modal-btns">
        <button class="btn btn-ghost" data-close="no">취소</button>
        <button class="btn btn-primary" data-close="yes">${esc(ok)}</button>
      </div>`, {
      onOpen: (m, close) => {
        input = $('#ask-text', m);
        setTimeout(() => input.focus(), 50);
        input.addEventListener('keydown', e => { if (e.key === 'Enter') close('yes'); });
      },
    }).then(v => resolve(v === 'yes' ? input.value.trim() : null));
  });
}

function saveBlob(blob, name) {
  const a = document.createElement('a');
  a.href = URL.createObjectURL(blob);
  a.download = name;
  document.body.appendChild(a);
  a.click();
  a.remove();
  setTimeout(() => URL.revokeObjectURL(a.href), 10000);
}

function pickFile(id) {
  return new Promise(resolve => {
    const inp = $('#' + id);
    inp.value = '';
    inp.onchange = () => resolve(inp.files[0] || null);
    inp.click();
  });
}

// ───────────────────────── 라우터 ─────────────────────────
// #/in  #/todo  #/done  #/ship  #/more  #/item/ID  #/report/ID  #/shipitem/ID  #/import  #/add  #/edit/ID  #/print/날짜  #/models  #/model/모델명
let leaveHook = null;
let prevHash = '', curHash = '';
function go(hash) { location.hash = hash; }

async function route() {
  prevHash = curHash;
  curHash = location.hash || '#/in';
  if (leaveHook) { await leaveHook(); leaveHook = null; }
  closeAllModals();
  setSaveState('');
  const [path, qs] = (location.hash.slice(1) || '/in').split('?');
  const [, page, id] = path.split('/');
  const params = new URLSearchParams(qs || '');
  const main = $('#view');
  main.scrollTop = 0;
  window.scrollTo(0, 0);
  const tab = ['in', 'todo', 'done', 'ship', 'more'].includes(page) ? page : null;
  $('#tabbar').hidden = !tab;
  $$('#tabbar a').forEach(a => a.classList.toggle('active', a.dataset.tab === tab));
  document.body.classList.toggle('with-tabbar', !!tab);
  setBack(null);
  $('#btn-me').hidden = !tab || !Cloud.me;
  $('#tab-more-label').textContent = can('import') || can('export') ? '엑셀 · 설정' : '설정';
  $('#me-ini').textContent = Settings.data.tech;
  if (!Cloud.me) return renderLogin();
  try {
    // 엑셀 · 설정의 관리 화면은 주소로 직접 들어와도 권한이 있어야 함
    const need = { models: 'models', model: 'models', print: 'export', import: 'import', hours: 'hours', add: 'intake', edit: 'intake' }[page];
    if (need && !can(need)) { toast('권한이 없어요. 관리자에게 부탁해 주세요.', 'bad'); return go('#/more'); }
    switch (page) {
      case 'done': return await renderList('done');
      case 'todo': return await renderList('todo');
      case 'more': return await renderMore();
      case 'ship': return await renderShipList();
      case 'shipitem': return await renderShip(id);
      case 'models': return await renderModels();
      case 'staff': return await renderStaff();
      case 'hours': return await renderHours();
      case 'activity': return await renderActivity(id);
      case 'me': return await renderMe();
      case 'team': return await renderTeam();
      case 'model': return await renderModelEdit(decodeURIComponent(id || ''));
      case 'item': return await renderItem(id);
      case 'report': return await renderReport(id, params.get('new'));
      case 'import': return await renderImport();
      case 'add': return await renderAddForm();
      case 'edit': return await renderAddForm(id);
      case 'print': return await renderPrintMany(id);
      default: return await renderList('in');
    }
  } catch (err) {
    console.error(err);
    main.innerHTML = `<div class="empty"><p>화면을 여는 중 문제가 생겼어요.</p><a class="btn btn-primary" href="#/in">처음으로</a></div>`;
  }
}

const normIni = v => String(v || '').toUpperCase().replace(/\s+/g, '').slice(0, 6);
let loginMsg = '';
async function renderLogin() {
  $('#tabbar').hidden = true;
  document.body.classList.remove('with-tabbar');
  $('#btn-me').hidden = true;
  setBack(null);
  setTitle('로그인');
  $('#view').innerHTML = `<div class="empty">서버에 연결하는 중이에요…</div>`;
  let first = false;
  try { first = !(await Cloud.fn('status')).hasStaff; } catch { /* 연결 안 되면 일반 로그인 화면 */ }
  $('#view').innerHTML = `
    <form class="page" id="login-form" autocomplete="off">
      <div class="welcome">
        <div class="welcome-icon">${first ? '👑' : '🔐'}</div>
        <h2>${first ? '첫 관리자 만들기' : '로그인'}</h2>
        <p>${first ? '아직 직원이 한 명도 없어요.<br>먼저 <b>관리자</b> 계정을 만들어 주세요. 다른 직원은 관리자가 만들어요.' : '이니셜과 비밀번호 4자리를 넣어 주세요.<br>이 기기에서는 다음부터 자동으로 들어가요.'}</p>
      </div>
      ${loginMsg ? `<div class="banner warn">${esc(loginMsg)}</div>` : ''}
      <section class="card">
        <label class="label" for="l-ini">이니셜</label>
        <input class="input input-serial" id="l-ini" maxlength="6" autocapitalize="characters" spellcheck="false" placeholder="예: KJS" autocomplete="username">
        <label class="label" for="l-pin">비밀번호 <span class="opt">숫자 4자리</span></label>
        <input class="input input-serial input-pin" id="l-pin" type="password" inputmode="numeric" pattern="[0-9]*" maxlength="4" placeholder="••••" autocomplete="${first ? 'new-password' : 'current-password'}">
        ${first ? `<label class="label" for="l-pin2">비밀번호 한 번 더</label>
        <input class="input input-serial input-pin" id="l-pin2" type="password" inputmode="numeric" pattern="[0-9]*" maxlength="4" placeholder="••••" autocomplete="new-password">` : ''}
      </section>
      <button class="btn btn-primary btn-xl btn-block" type="submit">${first ? '관리자 만들고 시작하기' : '들어가기'}</button>
    </form>`;
  loginMsg = '';
  $$('.input-pin').forEach(el => el.addEventListener('input', () => { el.value = el.value.replace(/\D/g, '').slice(0, 4); }));
  const form = $('#login-form');
  form.addEventListener('submit', async e => {
    e.preventDefault();
    const btn = form.querySelector('button[type=submit]');
    if (btn.disabled) return;
    const ini = normIni($('#l-ini').value), pin = $('#l-pin').value;
    if (!ini) { toast('이니셜을 넣어 주세요', 'bad'); return $('#l-ini').focus(); }
    if (!/^\d{4}$/.test(pin)) { toast('비밀번호는 숫자 4자리예요', 'bad'); return $('#l-pin').focus(); }
    if (first && pin !== $('#l-pin2').value) { toast('두 번 넣은 비밀번호가 달라요', 'bad'); return $('#l-pin2').focus(); }
    btn.disabled = true;
    try {
      await (first ? Cloud.bootstrap(ini, pin) : Cloud.login(ini, pin));
      toast(`${Cloud.me.ini}님, 반가워요`, 'ok');
      await startSession(true);
    } catch (err) {
      btn.disabled = false;
      $('#l-pin').value = '';
      tell(Cloud.isNetErr(err) ? '인터넷에 연결되지 않았어요.' : esc(err.message || '로그인하지 못했어요.'), Cloud.isNetErr(err) ? '와이파이나 데이터를 확인하고 다시 해 주세요.' : '');
    }
  });
}

let backTarget = null;
function setBack(target, label = '목록') {
  backTarget = target;
  $('#btn-back').hidden = !target;
  $('#back-label').textContent = label;
  $('.topbar').classList.toggle('has-back', !!target);
}
function setTitle(t) { $('#title').textContent = t; document.title = t + ' · HTNS AS'; }

// ───────────────────────── 목록 ─────────────────────────
function itemCard(it, act = 'open') {
  const st = stage(it);
  const b = batchOf(it.batchId);
  const res = resultOf(it.result);
  const urgent = it.urgent && !it.shipped;
  const badge = (urgent ? `<span class="badge tone-urgent">🚨 긴급</span>` : '')
    + (st === 'done' && res ? `<span class="badge tone-${res.tone}">${res.label}</span>` : `<span class="badge tone-${STAGES[st].tone}">${STAGES[st].label}</span>`)
    + (it.shipped ? `<span class="badge tone-gray">📦 출고</span>`
      : st === 'done' && it.happyCall && needsPay(it) ? `<span class="badge ${daysAgo(it.happyCallAt) >= PAY_LATE ? 'tone-urgent' : 'tone-warn'}">💳 ${payWaitText(it)}</span>`
      : st === 'done' && it.happyCall && it.costType === 'paid' ? `<span class="badge tone-accent">💳 입금 완료</span>`
      : st === 'done' && it.happyCall ? `<span class="badge tone-accent">📞 해피콜 완료</span>` : '');
  const meta = it.shipped
    ? `<span>${shortDate(it.shipDate)} 출고${it.costType ? ' · ' + (it.costType === 'paid' ? '유상' : '무상') : ''}</span>`
    : st === 'done'
      ? `<span>${shortDate(it.repairDate)} 수리${it.tech ? ' · ' + esc(it.tech) : ''}</span>`
      : `<span>${[b ? esc(b.label) : '', it.seq ? `${it.seq}번` : ''].filter(Boolean).join(' · ')}</span>`;
  return `
    <button class="card item-card st-${st}${urgent ? ' urgent' : ''}" data-act="${act}" data-id="${it.id}">
      <div class="card-top"><span class="badges">${badge}</span>${meta}</div>
      <div class="cust">
        <b class="name">${esc(it.name) || '이름 없음'}</b>
        ${it.phone4 ? `<span class="phone">☎ <b>${esc(it.phone4)}</b></span>` : ''}
      </div>
      <div class="model">${esc(it.model) || '모델명 없음'}</div>
      ${it.symptom ? `<div class="symptom">${esc(it.symptom)}</div>` : ''}
      ${it.serial ? `<div class="serial-mini">S/N ${esc(it.serial)}</div>` : ''}
    </button>`;
}

function matches(it, q) {
  if (!q) return true;
  const qs = q.toLowerCase().replace(/\s+/g, '');
  const hay = [it.name, it.phone4, it.model, it.symptom, it.serial, it.tech, it.status === 'wait' ? '' : resultOf(it.result)?.label].join('|').toLowerCase().replace(/\s+/g, '');
  if (hay.includes(qs)) return true;
  // 마스킹된 이름 "홍*동"을 "홍길동"으로 찾아도 맞게
  if (it.name && it.name.length === qs.length) {
    return [...it.name].every((c, i) => /[*＊○●xX]/.test(c) || c === qs[i]);
  }
  return false;
}

function renderList(kind) {
  setTitle(kind === 'done' ? '수리 완료' : kind === 'in' ? '입고' : '수리 대기');
  const main = $('#view');
  const batches = [...state.batches].sort((a, b) => b.importedAt.localeCompare(a.importedAt));
  if (!state.items.length && state.loading) {
    main.innerHTML = `<div class="empty">서버에서 기록을 불러오는 중이에요…</div>`;
    return;
  }
  if (!state.items.length) {
    main.innerHTML = `
      <div class="welcome">
        <div class="welcome-icon">📋</div>
        <h2>아직 들어온 제품이 없어요</h2>
        <p>${can('import') ? '<b>엑셀 · 설정</b> 탭에서 물류팀 엑셀을 불러오면<br>제품 목록이 여기에 나와요.' : '관리자가 입고리스트를 올리면<br>제품 목록이 여기에 나와요.'}</p>
        ${can('intake') ? `<button class="btn btn-ghost btn-xl" data-act="add">한 건 직접 입력하기</button>` : ''}
        ${Settings.data.admin ? `<button class="btn btn-link" data-act="sample">연습용 예시로 먼저 해보기</button>` : ''}
      </div>`;
    return;
  }
  if (state.batch !== 'all' && !batchOf(state.batch)) state.batch = 'all';
  // 수리 완료: 수리한 날짜를 하나 골라서 그날 것만 보여줌
  const doneDates = kind === 'done' ? doneDateList() : [];
  if (kind === 'done' && !doneDates.some(d => d.date === state.doneDate)) state.doneDate = doneDates[0]?.date ?? '';
  main.innerHTML = `
    <div class="list-tools">
      <div class="search">
        <svg viewBox="0 0 24 24"><circle cx="11" cy="11" r="7"/><path d="M20 20l-3.5-3.5"/></svg>
        <input id="q" type="search" placeholder="이름 · 연락처 · 모델" value="${esc(state.query)}" autocomplete="off" enterkeyhint="search">
        <button class="search-clear" data-act="clear-q" aria-label="지우기" ${state.query ? '' : 'hidden'}>✕</button>
      </div>
      ${kind === 'done' ? (doneDates.length ? `
        <select id="date-sel" class="select" aria-label="수리한 날짜">
          ${doneDates.map(d => `<option value="${esc(d.date)}" ${state.doneDate === d.date ? 'selected' : ''}>${d.date ? korDate(d.date) : '날짜 없음'} (${d.n}건)</option>`).join('')}
        </select>` : '') : kind === 'in' ? inDateSelect() : batches.length > 1 ? `
        <select id="batch-sel" class="select" aria-label="입고 묶음">
          <option value="all">모든 입고 (${batches.length}개 묶음)</option>
          ${batches.map(b => `<option value="${b.id}" ${state.batch === b.id ? 'selected' : ''}>${esc(b.label)}</option>`).join('')}
        </select>` : ''}
      ${kind !== 'done' ? `<div class="filters" id="filters"></div>` : ''}
    </div>
    ${kind === 'in' ? `<p class="hint tab-hint">시리얼 · 제조년월 · 함께 들어온 부속품을 다 넣으면 <b>수리 대기</b>로 넘어가요.</p>` : ''}
    <div id="cards" class="cards"></div>
    ${kind === 'in' && can('intake') ? `<div class="list-foot"><button class="btn btn-ghost" data-act="add">＋ 한 건 직접 입력</button></div>` : ''}`;
  const q = $('#q');
  q.addEventListener('input', () => { state.query = q.value; $('[data-act=clear-q]').hidden = !q.value; renderCards(kind); });
  const bs = $('#batch-sel');
  if (bs) bs.addEventListener('change', () => { state.batch = bs.value; renderCards(kind); });
  const ds = $('#date-sel');
  if (ds) ds.addEventListener('change', () => { state.doneDate = ds.value; renderCards(kind); });
  const ids = $('#in-date-sel');
  if (ids) ids.addEventListener('change', () => { state.inDate = ids.value; renderCards(kind); });
  renderCards(kind);
}

function inDateList() {
  const m = new Map();
  state.items.forEach(it => { if (tabOf(it) === 'in') { const d = inDateOf(it); m.set(d, (m.get(d) || 0) + 1); } });
  return [...m].map(([date, n]) => ({ date, n })).sort((a, b) => (b.date || '0').localeCompare(a.date || '0'));
}
function inDateSelect() {
  const ds = inDateList();
  if (state.inDate !== 'all' && !ds.some(d => d.date === state.inDate)) state.inDate = 'all';
  if (ds.length < 2 && state.inDate === 'all') return '';
  const total = ds.reduce((a, d) => a + d.n, 0);
  return `<select id="in-date-sel" class="select" aria-label="입고일">
      <option value="all">모든 날짜 (${total}건)</option>
      ${ds.map(d => `<option value="${esc(d.date)}" ${state.inDate === d.date ? 'selected' : ''}>${dayName(d.date)} 입고 (${d.n}건)</option>`).join('')}
    </select>`;
}

function doneDateList() {
  const m = new Map();
  state.items.forEach(it => { if (it.status === 'done') m.set(it.repairDate || '', (m.get(it.repairDate || '') || 0) + 1); });
  return [...m].map(([date, n]) => ({ date, n })).sort((a, b) => b.date.localeCompare(a.date));
}

function renderCards(kind) {
  const base = state.items.filter(it => (kind === 'done' ? it.status === 'done' && (it.repairDate || '') === state.doneDate : tabOf(it) === kind))
    .filter(it => kind === 'done' || kind === 'in' || state.batch === 'all' || it.batchId === state.batch)
    // 입고: 날짜를 골랐으면 그날 것만. 검색할 때는 모든 날짜에서 찾음
    .filter(it => kind !== 'in' || state.inDate === 'all' || state.query.trim() || it.urgent || inDateOf(it) === state.inDate)
    .filter(it => matches(it, state.query.trim()));
  let f = 'all';
  if (kind !== 'done') {
    const opts = kind === 'in' ? [['all', '전체'], ['new', '새로 들어옴'], ['progress', '정보 입력 중']] : [['all', '전체'], ['ready', '수리 전'], ['hold', '부품 대기']];
    f = state.filters[kind] || 'all';
    if (!opts.some(o => o[0] === f)) f = 'all';
    const cnt = { all: base.length };
    base.forEach(it => { const st = stage(it); cnt[st] = (cnt[st] || 0) + 1; });
    $('#filters').innerHTML = opts
      .map(([k, l]) => `<button class="chip ${f === k ? 'on' : ''}" data-act="filter" data-kind="${kind}" data-f="${k}">${l} <b>${cnt[k] || 0}</b></button>`).join('');
  }
  let list = f !== 'all' ? base.filter(it => stage(it) === f) : base;
  list = kind === 'done'
    ? list.sort((a, b) => (b.repairDate || '').localeCompare(a.repairDate || '') || (b.doneAt || '').localeCompare(a.doneAt || ''))
    : urgentFirst(sortItems(list));
  const el = $('#cards');
  if (!list.length && !(kind === 'in' && state.inDate !== 'all' && !state.query.trim())) {
    el.innerHTML = `<div class="empty">${state.query ? `“${esc(state.query)}”에 맞는 제품이 없어요.` : kind === 'done' ? '아직 수리를 끝낸 제품이 없어요.' : kind === 'in' ? '정보를 넣을 입고 제품이 없어요. 👍' : '수리 대기 제품이 없어요. 👍'}</div>`;
    return;
  }
  if (kind === 'in') {
    const others = state.inDate === 'all' || state.query.trim() ? 0
      : state.items.filter(it => tabOf(it) === 'in' && !it.urgent && inDateOf(it) !== state.inDate).length;
    el.innerHTML = inGroupsHTML(list)
      + (others ? `<button class="btn btn-ghost btn-lg btn-block" data-act="in-all">다른 날짜에 ${others}건 더 있어요<small>눌러서 모든 날짜 보기</small></button>` : '');
    return;
  }
  el.innerHTML = (kind === 'done' ? `<h3 class="group-title">${state.doneDate ? korDate(state.doneDate) : '날짜 없음'} 수리 완료 <b>${list.length}</b>건</h3>` : '')
    + list.map(it => itemCard(it)).join('');
}

// 입고 목록: 긴급 묶음을 맨 위에, 나머지는 입고일별 (최신 날짜가 위)
function inGroupsHTML(list) {
  const urgent = list.filter(it => it.urgent);
  const rest = list.filter(it => !it.urgent);
  let html = '';
  if (urgent.length) html += `<h3 class="group-title urgent-title">🚨 긴급 <b>${urgent.length}</b>건</h3>` + urgent.map(it => itemCard(it)).join('');
  const days = new Map();
  rest.forEach(it => { const d = inDateOf(it); if (!days.has(d)) days.set(d, []); days.get(d).push(it); });
  [...days].sort((a, b) => (b[0] || '0').localeCompare(a[0] || '0')).forEach(([d, xs]) => {
    const n = daysSinceDate(d);
    const stale = d && n >= IN_STALE;
    html += `<h3 class="group-title${stale ? ' stale' : ''}">${dayName(d)} 입고 <b>${xs.length}</b>건${stale ? ` <span class="stale-note">⚠ 입고한 지 ${n}일 지났어요</span>` : ''}</h3>`
      + xs.map(it => itemCard(it)).join('');
  });
  return html;
}

// ───────────────────────── 수리 기록 작성 ─────────────────────────
let cur = null;        // 지금 작성 중인 제품
let saveTimer = null;
let curInfoDone = false;
function touch() {
  // 제품 정보가 다 채워지면(또는 다시 빠지면) 바로 알려줌
  if (cur && cur.status === 'wait') {
    const d = infoDone(cur);
    if (d !== curInfoDone) {
      curInfoDone = d;
      toast(d ? '✓ 제품 정보를 다 넣었어요. 수리 대기로 넘어갔어요.' : '제품 정보가 빠져서 다시 입고로 돌아갔어요', d ? 'ok' : '');
    }
  }
  setSaveState('저장 중…');
  clearTimeout(saveTimer);
  saveTimer = setTimeout(flush, 400);
}
async function flush() {
  clearTimeout(saveTimer);
  saveTimer = null;
  if (!cur) return;
  try {
    await saveItem(cur);
    setSaveState('✓ 자동 저장됨', 'ok');
  } catch (e) {
    console.error(e);
    setSaveState('저장 실패', 'bad');
    toast('저장하지 못했어요. 저장 공간을 확인해 주세요.', 'bad');
  }
}

function renderItem(id) {
  const found = state.items.find(x => x.id === id);
  if (!found) { toast('제품을 찾을 수 없어요'); return go('#/in'); }
  if (!can('intake') && !can('repair')) {
    toast('입고 정보 입력 · 수리 기록 권한이 없어요', 'bad');
    return go(found.status === 'done' ? `#/report/${found.id}` : '#/' + tabOf(found));
  }
  cur = normItem(JSON.parse(JSON.stringify(found)));
  const wasDone = cur.status === 'done' || cur.status === 'hold';
  if (!cur.tech) cur.tech = Settings.data.tech;  // 처음 등록한 내 이니셜로 고정
  setTitle('수리 기록');
  const from = tabOf(cur);
  curInfoDone = infoDone(cur);
  setBack('#/' + from, from === 'in' ? '입고' : from === 'todo' ? '수리 대기' : '목록');
  leaveHook = async () => { if (saveTimer) await flush(); cur = null; };
  const b = batchOf(cur.batchId);
  const extras = Object.entries(cur.extra || {});
  $('#view').innerHTML = `
    <div class="page item-page">
      ${cur.urgent ? `<div class="banner bad">🚨 <b>긴급</b> 건이에요. 먼저 수리해 주세요.</div>` : ''}
      <section class="card cust-card">
        <div class="cust-head">
          <div>
            <div class="cust-name">${esc(cur.name) || '이름 없음'}</div>
            ${cur.phone4 ? `<div class="cust-phone">☎ 연락처 <b>${esc(cur.phone4)}</b></div>` : ''}
          </div>
          ${can('intake') ? `<a class="btn btn-small btn-ghost" href="#/edit/${cur.id}">접수 정보 고치기</a>` : ''}
        </div>
        <dl class="kv">
          <dt>모델명</dt><dd class="strong">${esc(cur.model) || '-'}</dd>
          <dt>접수 증상</dt><dd>${esc(cur.symptom) || '-'}</dd>
          ${extras.map(([k, v]) => `<dt>${esc(k)}</dt><dd>${esc(v)}</dd>`).join('')}
          ${b ? `<dt>입고</dt><dd>${esc(b.label)}${cur.seq ? ` · ${cur.seq}번째 줄` : ''}</dd>` : ''}
        </dl>
      </section>

      <h2 class="step"><span>1</span>제품 정보</h2>
      ${can('intake') ? '' : '<p class="hint perm-lock-note">🔒 입고 정보 입력 권한이 없어서 볼 수만 있어요.</p>'}
      <fieldset class="perm-fs" ${can('intake') ? '' : 'disabled'}>
      <section class="card" id="sec-serial">
        <label class="label" for="f-serial">시리얼 번호 <em class="req">필수</em></label>
        <input id="f-serial" class="input input-serial input-mfg" data-field="serial" value="${esc(cur.serial)}" maxlength="4"
          inputmode="numeric" pattern="[0-9]*" autocomplete="off" enterkeyhint="done" placeholder="숫자 4자리">
        <div id="serial-check"></div>
        <label class="check"><input type="checkbox" id="f-noserial" ${cur.noSerial ? 'checked' : ''}><span>스티커가 없거나 읽을 수 없어요</span></label>
      </section>
      <section class="card" id="sec-mfg">
        <label class="label" for="f-mfg">제조년월 <em class="req">필수</em></label>
        <p class="hint">스티커의 <b>제조년월 · MFG · DATE</b>를 숫자 4자리로 (예: 2302 → 23.02)</p>
        <input id="f-mfg" class="input input-serial input-mfg" inputmode="numeric" maxlength="5" value="${mfgText(cur.mfg)}"
          autocomplete="off" enterkeyhint="done" placeholder="예: 23.02">
        <div id="mfg-check"></div>
        <label class="check"><input type="checkbox" id="f-nomfg" ${cur.mfg === 'unknown' ? 'checked' : ''}><span>스티커가 없거나 읽을 수 없어요</span></label>
      </section>
      <section class="card" id="sec-acc">
        <div class="label">함께 들어온 부속품 <em class="req">필수</em> <span class="opt">여러 개 골라도 돼요</span></div>
        <div class="chips" id="chips-acc"></div>
        <label class="check"><input type="checkbox" id="f-noacc" ${cur.noAcc ? 'checked' : ''}><span>부속품 없이 제품만 들어왔어요</span></label>
      </section>
      </fieldset>

      <h2 class="step"><span>2</span>점검 결과</h2>
      ${can('repair') ? '' : '<p class="hint perm-lock-note">🔒 수리 기록 작성 권한이 없어서 볼 수만 있어요.</p>'}
      <fieldset class="perm-fs" ${can('repair') ? '' : 'disabled'}>
      <section class="card" id="sec-result">
        <div class="label">처리 결과 <em class="req">필수</em></div>
        <div class="results" id="results"></div>
      </section>
      <section class="card" id="sec-causes">
        <div class="label">고장 원인 <span class="opt">여러 개 골라도 돼요</span></div>
        <div class="chips" id="chips-causes"></div>
      </section>
      <section class="card" id="sec-actions">
        <div class="label">수리 내용 <span class="opt">여러 개 골라도 돼요</span></div>
        <div class="chips" id="chips-actions"></div>
        <textarea class="input" data-field="actionNote" rows="3" placeholder="자세한 내용 (예: 배수 펌프 교체 후 탈수 시험 정상)">${esc(cur.actionNote)}</textarea>
      </section>
      <section class="card" id="sec-parts">
        <div class="label">교체한 부품 <span class="opt">없으면 비워 두세요</span></div>
        <p class="hint parts-hint">한 번 누르면 <b class="k-new">새 부품</b> · 두 번 누르면 <b class="k-used">중고 부품</b> · 한 번 더 누르면 빠져요</p>
        <div class="chips" id="chips-parts"></div>
        <div id="parts"></div>
        <button class="btn btn-ghost btn-block" data-act="add-part">＋ 부품 추가</button>
      </section>
      <section class="card" id="sec-count">
        <div class="label">수리 횟수</div>
        <div class="chk-row" id="count-row"></div>
      </section>
      <section class="card" id="sec-fault">
        <div class="label">고객 과실</div>
        <div class="seg" id="fault-row"></div>
      </section>
      <section class="card" id="sec-photos">
        <div class="label">사진 <span class="opt">필요할 때만 · 최대 6장</span></div>
        <div class="photos" id="photos"></div>
      </section>
      <section class="card">
        <label class="label" for="f-memo">메모</label>
        <textarea id="f-memo" class="input" data-field="memo" rows="3" placeholder="고객 안내 사항 등">${esc(cur.memo)}</textarea>
      </section>

      <h2 class="step"><span>3</span>담당 · 날짜</h2>
      <section class="card two-col">
        <div>
          <div class="label">담당 기사</div>
          <div class="tech-fixed">${esc(cur.tech) || '-'}</div>
        </div>
        <div>
          <label class="label" for="f-date">수리한 날</label>
          <input id="f-date" class="input" type="date" data-field="repairDate" value="${esc(cur.repairDate || today())}">
        </div>
      </section>
      </fieldset>

      ${can('delete') ? `<button class="btn btn-ghost btn-block danger-text" data-act="delete-item">이 제품 목록에서 지우기</button>` : ''}
    </div>
    <div class="bottom-bar">
      ${can('repair') ? `<button class="btn btn-primary btn-xl btn-block" data-act="complete">${wasDone ? '고친 내용 저장하기' : '작성 완료'}</button>`
        : `<button class="btn btn-primary btn-xl btn-block" data-act="intake-save">입고 정보 저장하고 목록으로<small>쓴 내용은 자동으로 저장돼요</small></button>`}
    </div>`;
  document.body.classList.add('with-bottom-bar');
  const prevLeave = leaveHook;
  leaveHook = async () => { document.body.classList.remove('with-bottom-bar'); await prevLeave(); };

  $('#f-noacc').addEventListener('change', e => {
    cur.noAcc = e.target.checked;
    if (cur.noAcc) cur.accessories = [];
    renderAcc();
    touch();
  });
  $('#f-noserial').addEventListener('change', e => { cur.noSerial = e.target.checked; renderSerialCheck(); touch(); });
  $('#f-mfg').addEventListener('input', e => {
    const d = e.target.value.replace(/\D/g, '').slice(0, 4);
    e.target.value = d.length > 2 ? d.slice(0, 2) + '.' + d.slice(2) : d;
    cur.mfg = parseMfg(d);
    renderMfg(d);
    touch();
  });
  $('#f-nomfg').addEventListener('change', e => {
    cur.mfg = e.target.checked ? 'unknown' : '';
    if (e.target.checked) $('#f-mfg').value = '';
    renderMfg($('#f-mfg').value.replace(/\D/g, ''));
    touch();
  });
  renderSerialCheck(); renderMfg(); renderAcc(); renderResults(); renderCountFault(); renderChips('causes'); renderChips('actions');
  renderParts(); renderPhotos();
}

function renderSerialCheck() {
  const el = $('#serial-check');
  if (!el) return;
  const s = cur.serial;
  $('#f-serial').disabled = cur.noSerial;
  if (cur.noSerial || !s) { el.innerHTML = ''; return; }
  const key = serialKey(s);
  // 숫자 4자리라 다른 모델과 겹칠 수 있어서 같은 모델끼리만 비교
  const mk = modelKey((modelInfo(cur.model) || { model: cur.model }).model);
  const same = key.length >= 4 ? state.items.filter(x => x.id !== cur.id && serialKey(x.serial) === key && modelKey((modelInfo(x.model) || { model: x.model }).model) === mk) : [];
  el.innerHTML = `
    <p class="hint ${s.length === 4 ? 'mfg-ok' : 'danger-text'}">${s.length === 4 ? '✓ 4자리' : `4자리 중 ${s.length}자리`}</p>
    ${same.map(x => `
      <a class="notice warn" href="#/report/${x.id}">
        ⚠ 같은 시리얼을 <b>${x.repairDate ? korDate(x.repairDate) : '이전에'}</b> 접수했어요
        (${esc(resultOf(x.result)?.label || STAGES[stage(x)].label)}${x.causes?.length ? ' · ' + esc(x.causes.join(', ')) : ''}) — 눌러서 보기
      </a>`).join('')}`;
}

// 제조년월: 숫자 4자리(YYMM)를 받아 'YYYY-MM'으로 저장
function mfgText(m) { return m && m !== 'unknown' ? m.slice(2, 4) + '.' + m.slice(5, 7) : ''; }
function parseMfg(d) {
  if (d.length !== 4) return '';
  const yy = +d.slice(0, 2), mm = +d.slice(2);
  if (mm < 1 || mm > 12) return '';
  const now = kNow();
  let y = 2000 + yy;
  if (y > now.getFullYear()) {
    if (yy < 70) return '';   // 예: 27.01 → 아직 안 온 해라 잘못 넣은 것
    y -= 100;                 // 예: 98.05 → 1998년
  }
  if (y === now.getFullYear() && mm > now.getMonth() + 1) return '';
  return `${y}-${pad(mm)}`;
}
function renderMfg(d = cur.mfg && cur.mfg !== 'unknown' ? mfgText(cur.mfg).replace('.', '') : '') {
  const el = $('#mfg-check');
  if (!el) return;
  $('#f-mfg').disabled = cur.mfg === 'unknown';
  if (cur.mfg === 'unknown' || !d) { el.innerHTML = ''; return; }
  if (d.length < 4) { el.innerHTML = `<p class="hint">숫자 4자리를 넣어 주세요 (지금 ${d.length}자리)</p>`; return; }
  if (!cur.mfg) { el.innerHTML = `<p class="hint danger-text">${+d.slice(2) < 1 || +d.slice(2) > 12 ? '월은 01 ~ 12 사이로 넣어 주세요' : '아직 오지 않은 날짜예요. 다시 확인해 주세요'}</p>`; return; }
  const [y, m] = cur.mfg.split('-').map(Number);
  el.innerHTML = `<p class="hint mfg-ok">✓ <b>${y}년 ${m}월</b></p>`;
}

function renderAcc() {
  const info = modelInfo(cur.model);
  $('#chips-acc').classList.toggle('is-off', !!cur.noAcc);
  const list = [...new Set([...(info?.accessories || []), ...cur.accessories])];
  $('#chips-acc').innerHTML = (list.length
    ? list.map(v => `<button class="chip big ${cur.accessories.includes(v) ? 'on' : ''}" data-act="acc" data-v="${esc(v)}" aria-pressed="${cur.accessories.includes(v)}">${esc(v)}</button>`).join('')
    : `<p class="hint">이 모델은 아직 부속품 목록이 없어요.</p>`)
    + (can('models') ? `<a class="chip big add" href="${modelLink(cur.model)}">⚙ ${info ? '부속품 목록 고치기' : '설정에서 부속품 등록'}</a>` : '');
}

const REPAIR_COUNTS = [['1', '1회'], ['2', '2회'], ['3+', '3회 이상']];
const countName = k => (REPAIR_COUNTS.find(c => c[0] === k) || [])[1] || '';
const faultName = k => (k === 'yes' ? '유' : k === 'no' ? '무' : '');
// 수리 횟수 (체크박스처럼, 하나만 · 다시 누르면 빠짐) · 고객 과실 (유 / 무)
function renderCountFault() {
  const cr = $('#count-row'), fr = $('#fault-row');
  if (cr) cr.innerHTML = REPAIR_COUNTS.map(([k, l]) => `<button class="chk-btn ${cur.repairCount === k ? 'on' : ''}" data-act="repair-count" data-k="${k}" role="checkbox" aria-checked="${cur.repairCount === k}"><span class="box" aria-hidden="true"></span>${l}</button>`).join('');
  if (fr) fr.innerHTML = [['yes', '유'], ['no', '무']].map(([k, l]) => `<button class="${cur.fault === k ? 'on' : ''}" data-act="fault" data-k="${k}" aria-pressed="${cur.fault === k}">${l}</button>`).join('');
}
function renderResults() {
  $('#results').innerHTML = RESULTS.map(r => `
    <button class="result tone-${r.tone} ${cur.result === r.key ? 'on' : ''}" data-act="result" data-k="${r.key}" aria-pressed="${cur.result === r.key}">
      <span class="radio"></span>
      <span><b>${r.label}</b><small>${r.desc}</small></span>
    </button>`).join('');
}

// 자주 쓴 문구를 위로 (같은 모델에서 쓴 것 먼저)
function suggestions(field, model) {
  const all = new Map(), same = new Map();
  for (const it of state.items) {
    if (it.id === cur?.id) continue;
    for (const v of it[field] || []) {
      all.set(v, (all.get(v) || 0) + 1);
      if (model && it.model === model) same.set(v, (same.get(v) || 0) + 1);
    }
  }
  const byCount = m => [...m].sort((a, b) => b[1] - a[1]).map(x => x[0]);
  const list = [...new Set([...byCount(same), ...byCount(all), ...DEFAULTS[field]])].slice(0, 16);
  for (const v of cur[field]) if (!list.includes(v)) list.push(v);
  return list;
}

function renderChips(field) {
  const el = $('#chips-' + field);
  el.innerHTML = suggestions(field, cur.model).map(v => `
    <button class="chip big ${cur[field].includes(v) ? 'on' : ''}" data-act="chip" data-field="${field}" data-v="${esc(v)}" aria-pressed="${cur[field].includes(v)}">${esc(v)}</button>`).join('')
    + `<button class="chip big add" data-act="chip-add" data-field="${field}">＋ 직접 쓰기</button>`;
}

// 새 부품 / 중고 부품을 따로 적기 위한 도우미
function partsText(it, used, sep = '<br>', html = true) {
  return (it.parts || []).filter(p => p.name && !!p.used === used)
    .map(p => `${html ? esc(p.name) : p.name} × ${p.qty}`).join(sep);
}

// 교체 부품: 설정에서 모델별로 등록한 것만 고르고, 없는 건 [+ 부품 추가]로 직접 입력
// 칩을 한 번 누르면 새 부품, 두 번 누르면 중고 부품, 세 번 누르면 빠짐
function renderParts() {
  const info = modelInfo(cur.model);
  const reg = info?.parts || [];
  const chosen = new Map(cur.parts.filter(p => !p.custom).map(p => [p.name, p]));
  $('#chips-parts').innerHTML = reg.length
    ? reg.map(n => {
        const p = chosen.get(n);
        const cls = !p ? '' : p.used ? 'used' : 'on';
        return `<button class="chip big ${cls}" data-act="part-pick" data-v="${esc(n)}" aria-pressed="${!!p}">${p?.used ? '<em>중고</em>' : ''}${esc(n)}</button>`;
      }).join('')
    : `<p class="hint">이 모델은 등록된 부품이 없어요.${can('models') ? ` <a href="${modelLink(cur.model)}">설정에서 부품 등록하기</a>` : ' 관리자에게 등록을 부탁해 주세요.'}</p>`;
  $('#parts').innerHTML = cur.parts.map((p, i) => `
    <div class="part-row ${p.used ? 'is-used' : ''}">
      ${p.custom ? `<input class="input" data-part="${i}" value="${esc(p.name)}" placeholder="부품 이름 입력" autocomplete="off">` : `<div class="part-name">${esc(p.name)}</div>`}
      <button class="used-tog ${p.used ? 'on' : ''}" data-act="part-used" data-i="${i}" aria-pressed="${p.used}">${p.used ? '중고' : '새것'}</button>
      <div class="stepper">
        <button data-act="qty" data-i="${i}" data-d="-1" aria-label="${p.qty > 1 ? '수량 줄이기' : '부품 빼기'}">−</button>
        <b>${p.qty}</b>
        <button data-act="qty" data-i="${i}" data-d="1" aria-label="수량 늘리기">＋</button>
      </div>
    </div>`).join('');
}

const photoURLs = new Map();
async function photoURL(pid) {
  if (photoURLs.has(pid)) return photoURLs.get(pid);
  let p = await DB.photos.get(pid);
  if (!p) {
    // 다른 기기에서 찍은 사진은 서버에서 받아서 이 기기에 보관
    try { const blob = await Cloud.downloadPhoto(pid); p = { id: pid, blob }; await DB.photos.put(p); } catch { return ''; }
  }
  const u = URL.createObjectURL(p.blob);
  photoURLs.set(pid, u);
  return u;
}

async function renderPhotos() {
  const el = $('#photos');
  const urls = await Promise.all(cur.photos.map(photoURL));
  el.innerHTML = cur.photos.map((pid, i) => `
    <div class="photo"><img src="${urls[i]}" alt="사진 ${i + 1}" data-act="view-photo" data-pid="${pid}">
      <button class="icon-del" data-act="del-photo" data-pid="${pid}" aria-label="사진 지우기">✕</button></div>`).join('')
    + (cur.photos.length < 6 ? `<button class="photo add" data-act="add-photo"><svg viewBox="0 0 24 24"><path d="M4 8h3l2-3h6l2 3h3v11H4z"/><circle cx="12" cy="13" r="3.5"/></svg><span>사진 찍기</span></button>` : '');
}

// 사진은 긴 변 1600px JPEG로 줄여서 저장
function shrink(file) {
  return new Promise((resolve, reject) => {
    const img = new Image();
    const u = URL.createObjectURL(file);
    img.onload = () => {
      const max = 1600;
      const r = Math.min(1, max / Math.max(img.width, img.height));
      const c = document.createElement('canvas');
      c.width = Math.round(img.width * r);
      c.height = Math.round(img.height * r);
      c.getContext('2d').drawImage(img, 0, 0, c.width, c.height);
      URL.revokeObjectURL(u);
      c.toBlob(b => (b ? resolve(b) : reject(new Error('사진 변환 실패'))), 'image/jpeg', 0.82);
    };
    img.onerror = () => { URL.revokeObjectURL(u); reject(new Error('사진을 열 수 없어요')); };
    img.src = u;
  });
}

function missingFields(it) {
  const miss = [];
  if (!it.noSerial && (it.serial || '').length !== 4) miss.push(['sec-serial', it.serial ? `시리얼 번호 4자리 (지금 ${it.serial.length}자리)` : '시리얼 번호']);
  if (!it.mfg) miss.push(['sec-mfg', '제조년월']);
  if (!it.noAcc && !(it.accessories || []).length) miss.push(['sec-acc', '함께 들어온 부속품 (없으면 “부속품 없이” 체크)']);
  if (!it.result) miss.push(['sec-result', '처리 결과']);
  if (it.result === 'fixed' && !it.actions.length && !it.actionNote.trim()) miss.push(['sec-actions', '수리 내용']);
  return miss;
}

async function complete() {
  if (!can('repair')) return toast('수리 기록 작성 권한이 없어요', 'bad');
  const miss = missingFields(cur);
  if (miss.length) {
    const goFirst = await ask(`아직 안 쓴 칸이 있어요`, {
      sub: miss.map(m => `· ${m[1]}`).join('<br>'), ok: '그 칸으로 가기', cancel: '',
    });
    if (goFirst) {
      const sec = $('#' + miss[0][0]);
      sec.scrollIntoView({ behavior: 'smooth', block: 'center' });
      sec.classList.remove('flash'); void sec.offsetWidth; sec.classList.add('flash');
    }
    return;
  }
  cur.parts = cur.parts.filter(p => p.name.trim());
  const nextStatus = cur.result === 'parts' ? 'hold' : 'done';
  if (nextStatus !== 'done' && (cur.happyCall || cur.shipped)) {
    if (cur.paid && !can('pay')) return tell('바꿀 수 없어요', '입금 확인이 끝난 제품이에요.<br>입금 확인 권한이 있는 사람에게 부탁해 주세요.');
    const done = [cur.happyCall && '해피콜', cur.paid && '입금 확인', cur.shipped && '출고'].filter(Boolean).join(' · ');
    if (!await ask('부품 대기로 바꿀까요?', { ok: '네, 바꾸기', danger: true, sub: `이미 <b>${done}</b>까지 끝난 제품이에요.<br>바꾸면 이 기록이 지워지고 <b>수리 대기</b>로 돌아가요.<br>부품을 받아 다시 수리 완료하면 해피콜부터 다시 해요.` })) return;
    Object.assign(cur, { happyCall: false, happyCallAt: '', happyCallBy: '', paid: false, paidAt: '', paidBy: '', shipped: false, shipDate: '', shippedAt: '', shippedBy: '' });
  }
  cur.status = nextStatus;
  cur.repairDate = cur.repairDate || today();
  cur.doneAt = cur.doneAt || new Date().toISOString();
  if (!cur.tech) cur.tech = Settings.data.tech;
  await flush();
  // 작성 화면 대신 내역서로 (뒤로 가기 하면 목록으로)
  location.replace(`#/report/${cur.id}?new=1`);
}

// ───────────────────────── 수리내역서 ─────────────────────────
function reportHTML(it, urls = []) {
  const res = resultOf(it.result);
  const b = batchOf(it.batchId);
  const mfg = it.mfg === 'unknown' ? '확인 불가' : it.mfg ? `${+it.mfg.slice(0, 4)}년 ${+it.mfg.slice(5, 7)}월` : '-';
  const row = (k, v, cls = '') => `<tr><th>${k}</th><td class="${cls}">${v || '-'}</td></tr>`;
  const extras = Object.entries(it.extra || {});
  return `
    <article class="report">
      <header class="report-head">
        <h2>수리 내역서</h2>
      </header>
      <h3>접수 정보</h3>
      <table class="rt">
        ${row('고객명', esc(it.name))}
        ${row('연락처', it.phone4 ? `***-${esc(it.phone4)}-****` : '')}
        ${row('모델명', esc(it.model), 'strong')}
        ${row('시리얼 번호', it.noSerial ? '확인 불가' : esc(it.serial), 'mono strong')}
        ${row('제조년월', mfg)}
        ${row('입고 부속품', esc((it.accessories || []).join(', ')))}
        ${row('접수 증상', esc(it.symptom))}
        ${extras.map(([k, v]) => row(esc(k), esc(v))).join('')}
        ${b ? row('입고', esc(b.label)) : ''}
      </table>
      <h3>수리 정보</h3>
      <table class="rt">
        ${row('처리 결과', res ? `<span class="badge tone-${res.tone}">${res.label}</span>` : '')}
        ${row('고장 원인', esc((it.causes || []).join(', ')))}
        ${row('수리 내용', [esc((it.actions || []).join(', ')), esc(it.actionNote)].filter(Boolean).join('<br>'))}
        ${row('교체 부품 (새것)', partsText(it, false))}
        ${partsText(it, true) ? row('중고 부품', partsText(it, true)) : ''}
        ${it.repairCount ? row('수리 횟수', countName(it.repairCount)) : ''}
        ${it.fault ? row('고객 과실', faultName(it.fault)) : ''}
        ${it.costType ? row('수리비', costName(it)) : ''}
        ${row('수리한 날', korDate(it.repairDate))}
        ${row('담당 기사', esc(it.tech))}
        ${it.memo ? row('메모', esc(it.memo).replace(/\n/g, '<br>')) : ''}
        ${it.shipped ? row('출고', korDate(it.shipDate)) : ''}
      </table>
      ${urls.length ? `<div class="report-photos">${urls.map(u => `<img src="${u}" alt="">`).join('')}</div>` : ''}
    </article>`;
}

const costName = it => (it.costType === 'paid' ? '유상' : it.costType === 'free' ? '무상' : '');
const costSeg = it => [['free', '무상'], ['paid', '유상']].map(([k, l]) =>
  `<button class="${it.costType === k ? 'on' : ''}" data-act="cost-pick" data-id="${it.id}" data-k="${k}" aria-pressed="${it.costType === k}">${l}</button>`).join('');
const fmtWhen = iso => { if (!iso) return ''; const d = kNow(Date.parse(iso)); return `${d.getMonth() + 1}월 ${d.getDate()}일 ${pad(d.getHours())}:${pad(d.getMinutes())}`; };

async function renderReport(id, isNew) {
  const it = state.items.find(x => x.id === id);
  if (!it) { toast('기록을 찾을 수 없어요'); return go('#/done'); }
  setTitle('수리 내역서');
  setBack('#/' + tabOf(it));
  const urls = await Promise.all((it.photos || []).map(photoURL));
  const waiting = state.items.filter(x => tabOf(x) === 'todo').length;
  const hold = it.status === 'hold';
  const unfinished = it.status === 'wait';
  $('#view').innerHTML = `
    <div class="page">
      ${isNew ? `<div class="banner ${hold ? 'warn' : 'good'}">${hold ? '⏳ <b>부품 대기</b>로 저장했어요.<br><small>부품이 오면 “수리 대기”에서 다시 열어 결과를 바꿔 주세요.</small>' : '✓ <b>저장했어요!</b>'}</div>` : ''}
      ${unfinished ? `<div class="banner warn">아직 <b>작성 완료</b>를 누르지 않은 기록이에요.</div>` : ''}
      ${it.status === 'done' && !it.shipped ? (it.happyCall
          ? `<div class="banner good">📞 <b>해피콜 완료</b> · ${fmtWhen(it.happyCallAt)}${it.costType ? ` · 수리비 <b>${costName(it)}</b>` : ''}<br><small>${needsPay(it) ? '입금이 확인되면 출고할 수 있어요. 출고 탭 <b>입금 대기</b>에 있어요.' : '출고 탭으로 넘어갔어요.'}</small></div>
             ${!can('happy') || (it.paid && !can('pay')) ? '' : `<button class="btn btn-ghost btn-block" data-act="happy-undo" data-id="${it.id}">해피콜 완료 취소</button>`}`
          : !can('happy') ? `<div class="banner warn">📞 <b>해피콜 대기 중</b><br><small>해피콜 담당자가 수리비를 정하고 해피콜을 하면 출고 탭으로 넘어가요.</small></div>`
          : `<section class="card happy-card" id="sec-cost">
               <div class="label">수리비 <em class="req">필수</em></div>
               <div class="seg" id="cost-seg">${costSeg(it)}</div>
               <button class="btn btn-happy btn-xl btn-block" data-act="happy" data-id="${it.id}">📞 해피콜 완료<small>무상은 바로 출고로, 유상은 입금 대기로 넘어가요</small></button>
             </section>`) : ''}
      ${reportHTML(it, urls)}
      <div class="report-actions no-print">
        <button class="btn btn-primary btn-xl btn-block" data-act="go-todo">수리 대기 제품 →<small>${waiting ? `남은 ${waiting}건 전체 보기` : '남은 제품이 없어요'}</small></button>
        <div class="row2">
          <button class="btn btn-ghost btn-lg" data-act="pdf" data-id="${it.id}">📄 PDF 다운로드</button>
          ${can('repair') || can('intake') ? `<a class="btn btn-ghost btn-lg" href="#/item/${it.id}">✏ 수정하기</a>` : ''}
        </div>
        ${Settings.data.admin ? `<button class="btn btn-ghost btn-block" data-act="item-log" data-id="${it.id}">🕘 이 제품의 변경 이력 <small>관리자</small></button>` : ''}
      </div>
    </div>`;
}

function renderPrintMany(date) {
  date = date || today();
  const list = state.items.filter(it => it.status !== 'wait' && it.repairDate === date)
    .sort((a, b) => (a.doneAt || '').localeCompare(b.doneAt || ''));
  setTitle('내역서 모아 PDF');
  setBack('#/more', '돌아가기');
  $('#view').innerHTML = `
    <div class="page">
      <div class="card no-print">
        <label class="label" for="print-date">수리한 날</label>
        <input id="print-date" class="input" type="date" value="${date}">
        <p class="hint">${korDate(date)}에 작성한 내역서 <b>${list.length}장</b></p>
        ${list.length ? `<button class="btn btn-primary btn-xl btn-block" data-act="pdf-many" data-date="${date}">📄 ${list.length}장 PDF 다운로드</button>` : ''}
      </div>
      <div id="print-list"></div>
    </div>`;
  $('#print-date').addEventListener('change', e => go('#/print/' + e.target.value));
  Promise.all(list.map(async it => reportHTML(it, await Promise.all((it.photos || []).map(photoURL)))))
    .then(parts => { $('#print-list').innerHTML = parts.join(''); });
}

// ───────────────────────── 직접 입력 / 접수 정보 고치기 ─────────────────────────
// 이름 가리기: 두 글자 → 가운데 *(홍동 → 홍*동), 한 글자 → 뒤에 *(홍 → 홍*)
// 세 글자 이상 그대로 쓰면 첫 글자와 끝 글자만 남김. 이미 *가 있으면 그대로 둠
function maskName(v) {
  const s = String(v || '').replace(/\s+/g, '');
  if (!s || /[*＊○●]/.test(s)) return s;
  const c = [...s];
  if (c.length === 1) return c[0] + '*';
  if (c.length === 2) return c[0] + '*' + c[1];
  return c[0] + '*'.repeat(c.length - 2) + c[c.length - 1];
}
function renderAddForm(id) {
  const it = id ? state.items.find(x => x.id === id) : null;
  if (id && !it) return go('#/in');
  setTitle(it ? '접수 정보 고치기' : '한 건 직접 입력');
  setBack(it ? `#/item/${id}` : '#/in', it ? '돌아가기' : '입고');
  $('#view').innerHTML = `
    <form class="page" id="add-form" autocomplete="off">
      <button type="button" class="urgent-btn ${it?.urgent ? 'on' : ''}" id="a-urgent" aria-pressed="${!!it?.urgent}">
        <span class="urgent-box"></span><span><b>🚨 긴급</b><small>누르면 목록 맨 위에 빨간색으로 보여요</small></span>
      </button>
      <section class="card">
        <label class="label" for="a-name">고객 이름</label>
        <p class="hint">아는 글자만 쓰면 <b>*</b>는 저절로 들어가요 (홍동 → 홍*동, 홍 → 홍*)</p>
        <input class="input" id="a-name" value="${esc(it?.name)}" placeholder="예: 홍동" autocomplete="off">
        <div class="hint name-preview" id="a-name-prev"></div>
        <label class="label" for="a-phone">연락처</label>
        <input class="input" id="a-phone" inputmode="numeric" pattern="[0-9]*" maxlength="4" value="${esc(it?.phone4)}" placeholder="예: 1234">
        <label class="label" for="a-model">모델명 <em class="req">필수</em></label>
        <input class="input" id="a-model" value="${esc(it?.model)}" placeholder="예: WM-1234" autocapitalize="characters">
        <label class="label" for="a-sym">접수 증상</label>
        <textarea class="input" id="a-sym" rows="3" placeholder="예: 탈수가 안 돼요">${esc(it?.symptom)}</textarea>
      </section>
      <button class="btn btn-primary btn-xl btn-block" type="submit">${it ? '고친 내용 저장' : '추가하고 수리 기록 쓰기'}</button>
    </form>`;
  const nameIn = $('#a-name');
  const showName = () => {
    const raw = nameIn.value.trim(), m = maskName(raw);
    $('#a-name-prev').innerHTML = raw && m !== raw ? `저장될 이름: <b>${esc(m)}</b>` : '';
  };
  nameIn.addEventListener('input', showName);
  nameIn.addEventListener('blur', () => { nameIn.value = maskName(nameIn.value); showName(); });
  showName();
  const ub = $('#a-urgent');
  ub.addEventListener('click', () => { const on = !ub.classList.contains('on'); ub.classList.toggle('on', on); ub.setAttribute('aria-pressed', on); });
  $('#add-form').addEventListener('submit', async e => {
    e.preventDefault();
    const sbtn = $('#add-form button[type=submit]');
    if (sbtn.disabled) return;
    const model = $('#a-model').value.trim();
    if (!model) { toast('모델명을 입력해 주세요', 'bad'); $('#a-model').focus(); return; }
    const fields = {
      name: maskName($('#a-name').value),
      phone4: $('#a-phone').value.replace(/\D/g, ''),
      model,
      symptom: $('#a-sym').value.trim(),
      urgent: ub.classList.contains('on'),
    };
    sbtn.disabled = true;
    try {
    if (it) {
      await saveItem({ ...it, ...fields });
      toast('고쳤어요');
      go(`#/item/${id}`);
    } else {
      let b = state.batches.find(x => x.manual && x.date === today());
      if (!b) {
        b = { id: uid(), label: `${shortDate(today())} 직접 입력`, manual: true, date: today(), importedAt: new Date().toISOString(), fileName: '' };
        await Cloud.saveBatch(b);
        state.batches.push(b);
        await DB.batches.put(b);
      }
      const seq = state.items.filter(x => x.batchId === b.id).length + 1;
      const n = blankItem({ ...fields, batchId: b.id, seq });
      await saveItem(n);
      if (n.urgent) toast('🚨 긴급으로 등록했어요', 'bad');
      // 직접 입력한 건은 다음 화면에서 바로 수리 기록 작성
      history.replaceState(null, '', '#/in');
      go(`#/item/${n.id}`);
    }
    } catch (err) {
      console.error(err);
      sbtn.disabled = false;
      tell('저장하지 못했어요.', esc(err.message || ''));
    }
  });
}

// ───────────────────────── 엑셀 불러오기 ─────────────────────────
async function startImport() {
  const file = await pickFile('file-excel');
  if (!file) return;
  toast('파일을 읽는 중이에요…');
  try {
    const sheets = await Excel.readFile(file);
    state.pendingImport = { fileName: file.name, sheets, sheetIdx: 0, prep: Excel.prepare(sheets[0]) };
    go('#/import');
  } catch (e) {
    console.error(e);
    tell('엑셀 파일을 읽지 못했어요.', esc(e.message || '') + '<br>파일이 .xlsx · .xls · .csv 인지 확인해 주세요.');
  }
}

function dupKey(x) { return [x.name, x.phone4, x.model, x.symptom].map(v => String(v || '').replace(/\s+/g, '')).join('|'); }

function renderImport() {
  const pi = state.pendingImport;
  if (!pi) return go('#/more');
  setTitle('입고리스트 확인');
  setBack('#/in', '취소');
  const { prep } = pi;
  const map = pi.map || (pi.map = { ...prep.map });
  const rows = Excel.toItems(prep, map).map(r => ({ ...r, name: maskName(r.name) }));   // 엑셀 이름도 가운데를 가려서 저장
  const existing = new Set(state.items.map(dupKey));
  const fresh = rows.filter(r => !existing.has(dupKey(r)));
  const dup = rows.length - fresh.length;
  pi.fresh = fresh;
  const defLabel = `${shortDate(pi.date || today())} 입고`;
  const sel = (field, label) => `
    <div class="map-row">
      <span>${label}</span>
      <select class="select" data-map="${field}">
        <option value="-1">(없음)</option>
        ${prep.headers.map((h, i) => `<option value="${i}" ${map[field] === i ? 'selected' : ''}>${esc(h)}</option>`).join('')}
      </select>
    </div>`;
  const missing = ['name', 'model'].filter(f => map[f] < 0);
  $('#view').innerHTML = `
    <div class="page">
      <section class="card">
        <div class="file-name">📄 ${esc(pi.fileName)}</div>
        ${pi.sheets.length > 1 ? `
          <label class="label" for="sheet-sel">시트</label>
          <select class="select" id="sheet-sel">${pi.sheets.map((s, i) => `<option value="${i}" ${i === pi.sheetIdx ? 'selected' : ''}>${esc(s.name)} (${s.rows.length}줄)</option>`).join('')}</select>` : ''}
        <p class="big-count"><b>${fresh.length}</b>건을 추가할 수 있어요</p>
        ${dup ? `<p class="hint">이미 들어 있는 ${dup}건은 빼고 추가해요.</p>` : ''}
        ${missing.length ? `<p class="notice warn">⚠ ${missing.map(f => ({ name: '이름', model: '모델명' }[f])).join(', ')} 칸을 못 찾았어요. 아래에서 골라 주세요.</p>` : ''}
      </section>

      <details class="card" ${missing.length ? 'open' : ''}>
        <summary class="label">엑셀 칸 맞추기 <span class="opt">자동으로 맞췄어요 · 틀리면 고르세요</span></summary>
        ${sel('name', '이름')}${sel('phone', '연락처')}${sel('model', '모델명')}${sel('symptom', '증상')}
      </details>

      <h2 class="step plain">미리 보기 <span class="opt">처음 ${Math.min(3, fresh.length)}건</span></h2>
      <div class="cards">${fresh.slice(0, 3).map((r, i) => itemCard(blankItem({ ...r, seq: i + 1 }))).join('') || '<div class="empty">추가할 제품이 없어요.</div>'}</div>

      <section class="card">
        <label class="label" for="batch-date">입고일 <span class="opt">제품이 실제로 들어온 날</span></label>
        <input class="input" id="batch-date" type="date" value="${pi.date || today()}" max="${today()}">
        <label class="label" for="batch-label" style="margin-top:.8rem">이 묶음 이름</label>
        <input class="input" id="batch-label" value="${esc(pi.label || defLabel)}">
      </section>
      <button class="btn btn-primary btn-xl btn-block" data-act="do-import" ${fresh.length ? '' : 'disabled'}>${fresh.length}건 추가하기</button>
    </div>`;
  const bd = $('#batch-date'), bl = $('#batch-label');
  bl.addEventListener('input', () => { pi.label = bl.value; });
  bd.addEventListener('change', async () => {
    const was = `${shortDate(pi.date || today())} 입고`;
    let v = bd.value || today();
    if (v > today()) { toast('입고일은 오늘보다 뒤일 수 없어요. 오늘로 바꿨어요.', 'bad'); v = today(); }
    else if (daysAgo(v) > 30 && !await ask(`${korDate(v)} 입고가 맞나요?`, { ok: '네, 맞아요', cancel: '다시 고를게요', sub: `오늘보다 ${daysAgo(v)}일 전이에요. 날짜를 잘못 고르지 않았는지 확인해 주세요.` })) v = pi.date || today();
    pi.date = v;
    bd.value = pi.date;
    if (!pi.label || pi.label === was) { pi.label = ''; bl.value = `${shortDate(pi.date)} 입고`; }
  });
  $$('[data-map]').forEach(s => s.addEventListener('change', () => {
    pi.label = $('#batch-label').value;
    map[s.dataset.map] = +s.value;
    renderImport();
  }));
  const ss = $('#sheet-sel');
  if (ss) ss.addEventListener('change', () => {
    pi.sheetIdx = +ss.value;
    pi.prep = Excel.prepare(pi.sheets[pi.sheetIdx]);
    pi.map = null;
    renderImport();
  });
}

let importing = false;
async function doImport() {
  const pi = state.pendingImport;
  if (!pi || !pi.fresh.length || importing) return;
  importing = true;
  const btn = $('[data-act=do-import]');
  if (btn) { btn.disabled = true; btn.textContent = '서버에 올리는 중…'; }
  const now = new Date().toISOString();
  const inDay = pi.date && pi.date <= today() ? pi.date : today();
  const b = { id: uid(), label: $('#batch-label').value.trim() || `${shortDate(inDay)} 입고`, fileName: pi.fileName, importedAt: now, date: inDay };
  let items = pi.fresh.map((r, i) => blankItem({ ...r, batchId: b.id, seq: i + 1 }));
  try {
    await Cloud.saveBatch(b);
    const ok = new Set();
    for (let i = 0; i < items.length; i += 500) (await Cloud.insertItems(items.slice(i, i + 500))).forEach(id => ok.add(id));
    items = items.filter(x => ok.has(x.id));
    items.forEach(x => { x._v = 1; Cloud.setBase(x.id, x); });
  } catch (e) {
    console.error(e);
    importing = false;
    if (btn) { btn.disabled = false; btn.textContent = `${pi.fresh.length}건 추가하기`; }
    return tell('서버에 올리지 못했어요.', esc(e.message || '') + '<br>인터넷 연결을 확인하고 다시 해 주세요.');
  }
  importing = false;
  await DB.batches.put(b);
  await DB.items.putMany(items);
  if (!state.batches.some(x => x.id === b.id)) state.batches.push(b);
  const have = new Set(state.items.map(x => x.id));
  state.items.push(...items.filter(x => !have.has(x.id)));
  state.pendingImport = null;
  state.batch = 'all';
  state.inDate = b.date;
  state.filters = { in: 'all', todo: 'all' };
  state.query = '';
  updateCounts();
  toast(`${items.length}건을 추가했어요`, 'ok');
  history.replaceState(null, '', '#/more');
  go('#/in');
}

const SAMPLE_MODELS = [
  { model: 'WM-T21A', accessories: ['급수호스', '배수호스', '전원선', '설명서'], parts: ['배수펌프', '도어 스위치', '메인보드', '베어링'] },
  { model: 'RF-850D', accessories: ['선반', '달걀 트레이', '전원선'], parts: ['냉매 센서', '팬 모터', '컴프레서 릴레이', '도어 패킹'] },
  { model: 'MW-23K', accessories: ['회전 접시', '회전 링'], parts: ['마그네트론', '고압 다이오드', '도어 스위치', '퓨즈'] },
  { model: 'AC-09S', accessories: ['리모컨', '실외기 배관'], parts: ['메인보드', '팬 모터', '온도 센서', '리모컨'] },
  { model: 'VC-S70', accessories: ['충전기', '브러시', '먼지통', '필터'], parts: ['모터', '필터', '배터리', '브러시 롤'] },
];

async function addSample() {
  // 이전 연습용 예시는 지우고 새로 넣음
  if (!Settings.data.admin) return;
  const old = state.batches.filter(b => b.sample);
  if (old.length) {
    for (const b of old) { await Cloud.deleteBatch(b.id); await DB.batches.remove(b.id); }
    await deleteItems(state.items.filter(x => old.some(b => b.id === x.batchId)).map(x => x.id), { server: false });
    state.batches = state.batches.filter(b => !b.sample);
  }
  SAMPLE_MODELS.forEach(m => { if (!modelExact(m.model)) Settings.data.models.push(JSON.parse(JSON.stringify(m))); });
  saveModels();
  const b = { id: uid(), label: '연습용 예시', fileName: '', importedAt: new Date().toISOString(), date: today(), sample: true };
  const t = today();
  const y = ymd(kNow(Date.now() - 864e5));
  const tech = Settings.data.tech || '김기사';
  const rows = [
    [{ name: '김*수', phone4: '3821', model: 'WM-T21A 세탁기', symptom: '탈수할 때 소리가 크고 멈춤', urgent: true }],
    [{ name: '이*희', phone4: '5530', model: 'RF-850D 냉장고', symptom: '냉동실은 되는데 냉장실이 시원하지 않음', serial: '1180', mfg: '2021-08', accessories: ['선반', '전원선'] }],
    [{ name: '박*호', phone4: '1047', model: 'MW-23K 전자레인지', symptom: '돌아가는데 데워지지 않음', serial: '0442', mfg: 'unknown', noAcc: true }],
    [{ name: '최*영', phone4: '7712', model: 'AC-09S 에어컨', symptom: '전원이 안 켜짐' }],
    [{ name: '정*아', phone4: '2298', model: 'VC-S70 청소기', symptom: '흡입력이 약함, 타는 냄새' }],
    [{ name: '한*진', phone4: '3390', model: 'WM-T21A 세탁기', symptom: '물이 안 빠짐', serial: '0381', mfg: '2022-05',
      accessories: ['급수호스', '전원선'], result: 'fixed', causes: ['이물질·먼지', '부품 노후'], actions: ['부품 교체', '청소', '작동 시험'],
      actionNote: '배수펌프 안에 동전 걸림. 배수펌프 교체 후 탈수 시험 정상', parts: [{ name: '배수펌프', qty: 1 }],
      memo: '고객께 주머니 확인 안내 부탁', tech, repairDate: t, status: 'done', doneAt: new Date().toISOString(),
      happyCall: true, happyCallAt: new Date().toISOString(), happyCallBy: tech, costType: 'paid' }],
    [{ name: '오*석', phone4: '6614', model: 'RF-850D 냉장고', symptom: '문이 잘 안 닫히고 성에가 낌', serial: '2207', mfg: '2019-11',
      accessories: ['선반', '달걀 트레이'], result: 'fixed', causes: ['부품 노후'], actions: ['부품 교체', '조정·세팅'],
      actionNote: '냉장·냉동실 도어 패킹 교체, 문 높이 조정', parts: [{ name: '도어 패킹', qty: 2 }, { name: '팬 모터', qty: 1, used: true }, { name: '경첩 커버', qty: 1, custom: true }],
      tech, repairDate: t, status: 'done', doneAt: new Date().toISOString() }],
    [{ name: '윤*미', phone4: '4402', model: 'MW-23K 전자레인지', symptom: '돌릴 때 불꽃이 튐', serial: '0915', mfg: '2017-03',
      accessories: ['회전 접시', '회전 링'], result: 'unfixable', causes: ['부품 노후', '기판(PCB) 불량'], actions: ['분해 점검'],
      actionNote: '내부 코팅 손상 및 기판 탄 흔적. 부품 단종으로 수리 불가 안내', parts: [],
      tech, repairDate: y, status: 'done', doneAt: new Date(Date.now() - 864e5).toISOString(),
      happyCall: true, happyCallAt: new Date(Date.now() - 864e5).toISOString(), happyCallBy: tech,
      shipped: true, shipDate: t, shippedAt: new Date().toISOString(), costType: 'free' }],
  ];
  const items = rows.map(([f], i) => blankItem({ ...f, batchId: b.id, seq: i + 1, extra: { 접수번호: `연습-${i + 1}` } }));
  await Cloud.saveBatch(b);
  await Cloud.insertItems(items);
  items.forEach(x => { x._v = 1; Cloud.setBase(x.id, x); });
  await DB.batches.put(b);
  await DB.items.putMany(items);
  state.batches.push(b);
  state.items.push(...items);
  state.batch = 'all'; state.inDate = 'all'; state.filters = { in: 'all', todo: 'all' }; state.query = '';
  updateCounts();
  toast('연습용 예시 8건을 넣었어요 (입고 3 · 수리 대기 2 · 수리 완료 3)');
  route();
}

// ───────────────────────── 엑셀 내보내기 ─────────────────────────
async function exportExcel() {
  const scopeBatch = $('#ex-batch').value;
  const onlyDone = $('#ex-done').checked;
  let list = state.items.filter(it => scopeBatch === 'all' || it.batchId === scopeBatch);
  if (onlyDone) list = list.filter(it => it.status !== 'wait');
  if (!list.length) return tell('내보낼 기록이 없어요.');
  list = sortItems(list);
  const extraKeys = [...new Set(list.flatMap(it => Object.keys(it.extra || {})))];
  const headers = ['입고 묶음', '입고일', '순번', ...extraKeys, '긴급', '고객명', '연락처', '모델명', '접수 증상', '진행 상태',
    '시리얼 번호', '제조년월', '입고 부속품', '처리 결과', '고장 원인', '수리 내용', '상세 내용', '교체 부품', '중고 부품', '수리 횟수', '고객 과실', '수리일', '담당 기사', '메모', '사진 수', '해피콜', '출고일', '유/무상', '입금 확인일'];
  const rows = list.map(it => [
    batchOf(it.batchId)?.label || '', inDateOf(it), it.seq || '',
    ...extraKeys.map(k => it.extra?.[k] || ''),
    it.urgent ? '긴급' : '',
    it.name, it.phone4 ? `***-${it.phone4}-****` : '', it.model, it.symptom, stageLabel(it),
    it.noSerial ? '확인 불가' : it.serial,
    it.mfg === 'unknown' ? '확인 불가' : it.mfg ? it.mfg.replace('-', '.') : '',
    (it.accessories || []).join(', '),
    resultOf(it.result)?.label || '',
    (it.causes || []).join(', '), (it.actions || []).join(', '), it.actionNote,
    partsText(it, false, ', ', false),
    partsText(it, true, ', ', false),
    countName(it.repairCount), faultName(it.fault),
    it.repairDate, it.tech, it.memo, (it.photos || []).length || '',
    it.happyCall && it.happyCallAt ? kDay(it.happyCallAt) : '',
    it.shipped ? it.shipDate : '',
    it.costType === 'free' ? '무상' : it.costType === 'paid' ? '유상' : '',
    it.paid && it.paidAt ? kDay(it.paidAt) : '',
  ]);
  try {
    toast('엑셀 파일을 만드는 중이에요…');
    const blob = await Excel.exportRows(headers, rows);
    saveBlob(blob, `수리결과_${today()}.xlsx`);
    toast(`${rows.length}건을 엑셀로 저장했어요`, 'ok');
    Cloud.logEvent('export_excel', { count: rows.length, scope: scopeBatch === 'all' ? '모든 묶음' : (batchOf(scopeBatch)?.label || '') });
  } catch (e) {
    tell('엑셀 파일을 만들지 못했어요.', esc(e.message || ''));
  }
}

// ───────────────────────── 백업 ─────────────────────────
const blobToDataURL = b => new Promise(r => { const f = new FileReader(); f.onload = () => r(f.result); f.readAsDataURL(b); });
const dataURLToBlob = async u => (await fetch(u)).blob();

async function backup() {
  // 사진은 서버에 있고, 넣으면 파일이 너무 커져서(수백 MB) 만들지 못할 수 있어 뺌
  const strip = x => { const o = { ...x }; delete o._v; return o; };
  const data = {
    app: 'as-repair', version: 2, exportedAt: new Date().toISOString(), by: Settings.data.tech,
    models: Settings.data.models, batches: state.batches.map(strip), items: state.items.map(strip),
  };
  saveBlob(new Blob([JSON.stringify(data)], { type: 'application/json' }), `AS수리내역_백업_${today()}.json`);
  toast('백업 파일을 저장했어요 (사진 제외)', 'ok');
  Cloud.logEvent('backup', { count: data.items.length });
}

// 백업 불러오기 (관리자): 서버에 없는 기록만 새로 넣음. 이미 있거나 지운 기록은 건드리지 않음
async function restore() {
  if (!can('backup')) return;
  const file = await pickFile('file-backup');
  if (!file) return;
  let data;
  try { data = JSON.parse(await file.text()); } catch { return tell('백업 파일이 아니에요.'); }
  if (data.app !== 'as-repair' || !Array.isArray(data.items)) return tell('이 앱의 백업 파일이 아니에요.');
  const have = new Set(state.items.map(x => x.id));
  const items = data.items.filter(x => x && x.id && !have.has(x.id));
  if (!items.length) return tell('새로 넣을 기록이 없어요.', '백업의 기록이 모두 이미 서버에 있어요.');
  if (!await ask(`서버에 없는 기록 ${items.length}건을 넣을까요?`, { sub: '이미 있는 기록과 지운 기록은 그대로 둬요.', ok: '넣기' })) return;
  toast('서버에 올리는 중이에요…');
  const bIds = new Set(items.map(x => x.batchId));
  for (const b of (data.batches || []).filter(b => bIds.has(b.id) && !batchOf(b.id))) await Cloud.saveBatch(b);
  let n = 0;
  for (let i = 0; i < items.length; i += 500) n += (await Cloud.insertItems(items.slice(i, i + 500))).length;
  await syncNow();
  toast(`${n}건을 넣었어요`, 'ok');
  Cloud.logEvent('restore', { count: n });
  route();
}

// ───────────────────────── 엑셀 · 설정 화면 ─────────────────────────
function renderMore() {
  const isAdmin = Settings.data.admin;
  const excel = can('import') || can('export');
  setTitle(excel ? '엑셀 · 설정' : '설정');
  const batches = [...state.batches].sort((a, b) => b.importedAt.localeCompare(a.importedAt));
  const fs = Settings.data.fontSize;
  const myPerms = (Cloud.me?.perms || []).filter(p => PERM_SHORT[p] && can(p));
  const account = `
      <section class="card">
        <div class="label">내 계정</div>
        <div class="tech-fixed">${esc(Settings.data.tech) || '-'} <small>${ROLE_NAME[Cloud.me?.role] || '기사'}</small></div>
        ${!isAdmin && myPerms.length ? `<div class="perm-badges">${myPerms.map(p => `<span class="badge tone-info">${PERM_SHORT[p]}</span>`).join('')}</div>` : ''}
        <p class="hint">수리 기록의 <b>담당 기사</b>로 자동으로 들어가요.${isAdmin ? '' : ' 이니셜은 관리자가 바꿀 수 있어요.'}</p>
        <p class="hint">앱 사용 시간: <b>${esc(hoursText())}</b> · 휴일 빼고${freePass() ? ' <small>(나는 시간 제한 없음)</small>' : ''}</p>
        ${isAdmin ? `<a class="btn btn-primary btn-lg btn-block" href="#/staff">👥 직원 관리 <small>추가 · 비밀번호 · 권한 · 막기</small></a>
        <a class="btn btn-ghost btn-lg btn-block" href="#/activity">🕘 활동 기록 <small>누가 · 언제 · 무엇을 했는지</small></a>` : ''}
        <button class="btn btn-ghost btn-lg btn-block" data-act="logout">로그아웃</button>
      </section>
      <section class="card">
        <div class="label">글자 크기</div>
        <div class="seg seg-5">
          ${[['xs', '아주<br>작게'], ['s', '작게'], ['m', '보통'], ['l', '크게'], ['xl', '아주<br>크게']].map(([k, l]) => `<button class="${fs === k ? 'on' : ''}" data-act="font" data-k="${k}" aria-pressed="${fs === k}">${l}</button>`).join('')}
        </div>
      </section>`;
  const parts = [];
  // 입고리스트: 불러오기 권한 / 묶음 지우기 권한
  if (can('import') || (can('delete') && batches.length)) {
    parts.push(`<h2 class="step plain">입고리스트</h2>`);
    if (can('import')) parts.push(`
      <section class="card">
        <button class="btn btn-primary btn-xl btn-block" data-act="import">📥 엑셀 입고리스트 불러오기</button>
        <p class="hint">물류팀 엑셀(.xlsx · .xls · .csv)의 <b>이름 · 연락처 · 모델명 · 증상</b> 칸을 자동으로 찾아요.</p>
        ${can('intake') ? `<button class="btn btn-ghost btn-lg btn-block" data-act="add">＋ 한 건 직접 입력</button>` : ''}
      </section>`);
    if (batches.length) parts.push(`
      <section class="card">
        <div class="label">불러온 묶음</div>
        <ul class="batch-list">${batches.map(b => {
          const its = state.items.filter(x => x.batchId === b.id);
          const done = its.filter(x => x.status === 'done').length;
          return `<li><div><b>${esc(b.label)}</b><small>${done} / ${its.length}건 끝남${b.fileName ? ' · ' + esc(b.fileName) : ''}</small></div>
            ${can('delete') ? `<button class="btn btn-small btn-ghost danger-text" data-act="del-batch" data-id="${b.id}">지우기</button>` : ''}</li>`;
        }).join('')}</ul>
      </section>`);
  }
  if (can('export')) parts.push(`
      <h2 class="step plain">보고 · 내보내기</h2>
      <section class="card">
        <div class="label">수리 결과 엑셀로 저장</div>
        <select class="select" id="ex-batch">
          <option value="all">모든 묶음</option>
          ${batches.map(b => `<option value="${b.id}">${esc(b.label)}</option>`).join('')}
        </select>
        <label class="check"><input type="checkbox" id="ex-done" checked><span>작성한 것만 (새로 들어온 건 빼기)</span></label>
        <button class="btn btn-primary btn-lg btn-block" data-act="export">📤 엑셀 파일 만들기</button>
      </section>
      <section class="card">
        <div class="label">수리내역서 모아 PDF 다운로드</div>
        <p class="hint">날짜를 고르면 그날 작성한 내역서를 PDF 파일 하나로 받아요.</p>
        <a class="btn btn-ghost btn-lg btn-block" href="#/print/${today()}">📄 오늘 내역서 모아 보기</a>
      </section>`);
  parts.push(`<h2 class="step plain">설정</h2>${account}`);
  if (can('hours')) parts.push(`
      <section class="card">
        <div class="label">사용 시간 · 휴일</div>
        <p class="hint">직원은 <b>${esc(hoursText())}</b>에만 쓸 수 있어요. 휴일 · 다른 시간에 일해야 하면 <b>시간 더 열어주기</b>를 해 주세요.</p>
        <a class="btn btn-ghost btn-lg btn-block" href="#/hours">🕘 사용 시간 관리하기</a>
      </section>`);
  if (can('models')) parts.push(`
      <section class="card">
        <div class="label">모델별 부속품 · 부품</div>
        <p class="hint">모델마다 <b>부속품</b>(입고 때 체크)과 <b>교체 부품</b>(수리 때 고름)을 미리 넣어 두면 눌러서 고를 수 있어요.</p>
        <a class="btn btn-ghost btn-lg btn-block" href="#/models">⚙ 모델 ${Settings.data.models.length}개 관리하기</a>
      </section>`);
  if (can('backup') || isAdmin) parts.push(`
      <h2 class="step plain">백업</h2>
      <section class="card">
        <p class="notice">기록은 <b>서버</b>에 저장돼서 모든 직원이 같은 내용을 봐요. 백업 파일은 만일을 위한 사본이에요 (사진은 빠져요).</p>
        <div class="row2">
          <button class="btn btn-ghost btn-lg" data-act="backup">백업 파일 만들기</button>
          <button class="btn btn-ghost btn-lg" data-act="restore">백업 불러오기</button>
        </div>
        ${isAdmin ? `<button class="btn btn-ghost btn-block danger-text" data-act="wipe">모든 기록 지우기 <small>관리자</small></button>` : ''}
      </section>`);
  if (isAdmin) parts.push(`<button class="btn btn-link btn-block" data-act="sample">${state.batches.some(b => b.sample) ? '연습용 예시 새로 넣기' : '연습용 예시 넣기'} <small>관리자 · 모든 직원에게 보여요</small></button>`);
  $('#view').innerHTML = `<div class="page">${parts.join('')}
      <p class="ver">AS 수리내역 · 서버에 저장돼요 · 인터넷이 잠깐 끊겨도 쓸 수 있어요</p></div>`;
}

// ───────────────────────── 출고 ─────────────────────────
function renderShipList() {
  setTitle('출고');
  if (!['today', 'pay', 'done'].includes(state.shipChip)) state.shipChip = 'today';
  $('#view').innerHTML = `
    <div class="list-tools">
      <div class="search">
        <svg viewBox="0 0 24 24"><circle cx="11" cy="11" r="7"/><path d="M20 20l-3.5-3.5"/></svg>
        <input id="q" type="search" placeholder="송장 이름 · 연락처 4자리 · 모델" value="${esc(state.query)}" autocomplete="off" enterkeyhint="search">
        <button class="search-clear" data-act="clear-q" aria-label="지우기" ${state.query ? '' : 'hidden'}>✕</button>
      </div>
      <div class="ship-tabs" id="ship-tabs"></div>
    </div>
    <div id="cards" class="cards"></div>`;
  const q = $('#q');
  q.addEventListener('input', () => { state.query = q.value; $('[data-act=clear-q]').hidden = !q.value; renderShipCards(); });
  renderShipCards();
}

function renderShipCards() {
  const qq = state.query.trim();
  const t = today();
  const ready = urgentFirst(shipWaiting().sort((a, b) => (a.doneAt || '').localeCompare(b.doneAt || '')));
  const pay = urgentFirst(payWaiting().sort((a, b) => (a.happyCallAt || '').localeCompare(b.happyCallAt || '')));
  const shipped = state.items.filter(it => it.shipped).sort((a, b) => (b.shippedAt || '').localeCompare(a.shippedAt || ''));
  const doneToday = shipped.filter(it => it.shipDate === t);
  const chip = state.shipChip;
  const tabs = [['today', '오늘 출고', ready.length], ['pay', '입금 대기', pay.length], ['done', '출고 완료', doneToday.length]];
  const lateN = pay.filter(it => daysAgo(it.happyCallAt) >= PAY_LATE).length;
  $('#ship-tabs').innerHTML = tabs.map(([k, l, n]) =>
    `<button class="${chip === k && !qq ? 'on' : ''}${k === 'pay' && lateN ? ' late' : ''}" data-act="ship-chip" data-k="${k}" aria-pressed="${chip === k && !qq}">${l}<b>${n}</b></button>`).join('');
  const cards = list => list.map(it => itemCard(it, 'open-ship')).join('');
  let html = '';
  if (qq) {
    // 검색할 때는 세 칸을 모두 찾아서 보여 줌 (지난 출고 포함)
    const groups = [['오늘 출고', ready], ['입금 대기', pay], ['출고 완료', shipped]].map(([l, xs]) => [l, xs.filter(it => matches(it, qq)).slice(0, 200)]);
    groups.forEach(([l, xs]) => { if (xs.length) html += `<h3 class="group-title">${l} <b>${xs.length}</b>건</h3>${cards(xs)}`; });
    if (!html) html = `<div class="empty">“${esc(qq)}”에 맞는 제품이 없어요.</div>`;
  } else if (chip === 'today') {
    html = `<p class="ship-hint">무상은 해피콜이 끝나면, 유상은 입금이 확인되면 여기로 와요.<br>송장을 받으면 위 검색칸에 이름이나 연락처 4자리를 넣어 찾으세요.</p>`;
    html += ready.length ? cards(ready) : `<div class="empty">오늘 출고할 제품이 없어요.</div>`;
  } else if (chip === 'pay') {
    html = `<p class="ship-hint">유상 수리만 여기 있어요. ${can('pay') ? '제품을 눌러 <b>입금 확인</b>을 하면 오늘 출고로 넘어가요.' : '입금 확인은 권한을 받은 사람이 하고, 확인되면 오늘 출고로 넘어가요.'}${lateN ? `<br><b class="danger-text">${PAY_LATE}일 이상 기다린 제품이 ${lateN}건 있어요.</b>` : ''}</p>`;
    html += pay.length ? cards(pay) : `<div class="empty">입금을 기다리는 제품이 없어요.</div>`;
  } else {
    const list = state.shipAll ? shipped.slice(0, 200) : doneToday;
    if (!state.shipAll) html += `<h3 class="group-title">오늘 출고 <b>${doneToday.length}</b>건</h3>`;
    if (!list.length) html += `<div class="empty">아직 오늘 출고한 제품이 없어요.</div>`;
    let last = null;
    list.forEach(it => {
      if (state.shipAll && it.shipDate !== last) { last = it.shipDate; html += `<h3 class="group-title">${korDate(it.shipDate)} 출고 <b>${list.filter(x => x.shipDate === last).length}</b>건</h3>`; }
      html += itemCard(it, 'open-ship');
    });
    if (!state.shipAll && shipped.length > doneToday.length) html += `<button class="btn btn-ghost btn-lg btn-block" data-act="ship-more">지난 출고 보기<small>검색칸에서 이름으로 찾아도 돼요</small></button>`;
  }
  $('#cards').innerHTML = html;
}

function renderShip(id) {
  const it = state.items.find(x => x.id === id);
  if (!it) { toast('제품을 찾을 수 없어요'); return go('#/ship'); }
  setTitle(it.shipped ? '출고 완료' : '출고하기');
  setBack('#/ship', '출고');
  const res = resultOf(it.result);
  const parts = partsText(it, false, ', ');
  const usedParts = partsText(it, true, ', ');
  $('#view').innerHTML = `
    <div class="page">
      ${it.urgent && !it.shipped ? `<div class="banner bad">🚨 <b>긴급</b> 건이에요. 먼저 출고해 주세요.</div>` : ''}
      ${it.shipped ? `<div class="banner good">📦 <b>${korDate(it.shipDate)}</b>에 출고했어요.${it.shippedBy ? ` <small>· ${esc(it.shippedBy)}</small>` : ''}</div>` : ''}
      ${!it.shipped && needsPay(it) ? `<div class="banner ${daysAgo(it.happyCallAt) >= PAY_LATE ? 'bad' : 'warn'}">💳 <b>유상 수리 · ${payWaitText(it)}</b><br><small>${can('pay') ? '입금이 확인되면 아래 <b>입금 확인</b>을 눌러 주세요.' : '입금 확인은 권한을 받은 사람이 해요. 확인되면 오늘 출고로 넘어가요.'}</small></div>` : ''}
      <section class="card cust-card">
        <div class="cust-head">
          <div>
            <div class="cust-name">${esc(it.name) || '이름 없음'}</div>
            ${it.phone4 ? `<div class="cust-phone">☎ 연락처 <b>${esc(it.phone4)}</b></div>` : ''}
          </div>
        </div>
        <dl class="kv">
          <dt>모델명</dt><dd class="strong">${esc(it.model) || '-'}</dd>
          <dt>시리얼</dt><dd>${it.noSerial ? '확인 불가' : esc(it.serial) || '-'}</dd>
          <dt>처리 결과</dt><dd>${res ? `<span class="badge tone-${res.tone}">${res.label}</span>` : '-'}</dd>
          <dt>교체 부품</dt><dd>${parts || '없음'}</dd>
          ${usedParts ? `<dt>중고 부품</dt><dd>${usedParts}</dd>` : ''}
          <dt>수리비</dt><dd>${costName(it) || '-'}${it.costType === 'paid' ? (it.paid ? ` · 💳 입금 확인 ${fmtWhen(it.paidAt)}${it.paidBy ? ' · ' + esc(it.paidBy) : ''}` : ' · 입금 전') : ''}</dd>
          <dt>수리</dt><dd>${korDate(it.repairDate)}${it.tech ? ' · ' + esc(it.tech) : ''}</dd>
        </dl>
      </section>
      <section class="card">
        <div class="label">함께 돌려줄 부속품 <span class="opt">빠진 게 없는지 확인하세요</span></div>
        ${(it.accessories || []).length ? `<div class="chips">${it.accessories.map(a => `<span class="chip big static">${esc(a)}</span>`).join('')}</div>` : '<p class="hint">입고 때 체크한 부속품이 없어요.</p>'}
      </section>
      <a class="btn btn-ghost btn-lg btn-block" href="#/report/${it.id}">📄 수리 내역서 보기</a>
      ${it.shipped && can('ship') ? `<button class="btn btn-ghost btn-block danger-text" data-act="unship" data-id="${it.id}">출고 취소하기</button>` : ''}
      ${!it.shipped && it.paid && it.costType === 'paid' && can('pay') ? `<button class="btn btn-ghost btn-block danger-text" data-act="pay-undo" data-id="${it.id}">입금 확인 취소하기</button>` : ''}
    </div>
    ${it.shipped ? '' : it.happyCall && needsPay(it)
      ? (can('pay') ? `<div class="bottom-bar"><button class="btn btn-happy btn-xl btn-block" data-act="pay" data-id="${it.id}">💳 입금 확인<small>확인하면 오늘 출고로 넘어가요</small></button></div>` : '')
      : can('ship') ? `<div class="bottom-bar"><button class="btn btn-primary btn-xl btn-block" data-act="ship" data-id="${it.id}" ${it.happyCall ? '' : 'disabled'}>📦 포장하고 출고 완료${it.happyCall ? '<small>담당 기사가 포장한 뒤 눌러 주세요</small>' : '<small>해피콜 완료 후에 할 수 있어요</small>'}</button></div>` : ''}`;
  if (!it.shipped) {
    document.body.classList.add('with-bottom-bar');
    leaveHook = async () => document.body.classList.remove('with-bottom-bar');
  }
}

// ───────────────────────── 실적 (마이페이지 · 기사별 비교) ─────────────────────────
const parseD = s => { const [y, m, d] = s.split('-').map(Number); return new Date(y, m - 1, d); };
function weekStart(d) { const x = new Date(d.getFullYear(), d.getMonth(), d.getDate()); x.setDate(x.getDate() - (x.getDay() + 6) % 7); return x; }
// 수리 실적 = '작성 완료'한 기록 (수리 완료 · 이상 없음 · 수리 불가 · 폐기). 부품 대기는 빼요.
const doneRecords = tech => state.items.filter(it => it.status === 'done' && it.repairDate && (tech === undefined || (it.tech || '') === tech));
const modelName = m => (modelInfo(m) || { model: m || '모델 없음' }).model;

function periodSummary(list) {
  const t = today(), ws = ymd(weekStart(kNow())), mo = t.slice(0, 7);
  return {
    today: list.filter(it => it.repairDate === t).length,
    week: list.filter(it => it.repairDate >= ws && it.repairDate <= t).length,
    month: list.filter(it => it.repairDate.startsWith(mo)).length,
    all: list.length,
  };
}
const inPeriod = (it, p) => {
  const t = today();
  if (p === 'today') return it.repairDate === t;
  if (p === 'week') return it.repairDate >= ymd(weekStart(kNow())) && it.repairDate <= t;
  if (p === 'month') return it.repairDate.startsWith(t.slice(0, 7));
  return true;
};
const PERIOD_NAMES = { today: '오늘', week: '이번 주', month: '이번 달', all: '전체' };

function buckets(list, period, count = period === 'day' ? 14 : period === 'week' ? 12 : 12) {
  const now = kNow();
  const out = [];
  for (let i = count - 1; i >= 0; i--) {
    if (period === 'day') {
      const d = new Date(now.getFullYear(), now.getMonth(), now.getDate() - i);
      out.push({ key: ymd(d), label: `${d.getMonth() + 1}/${d.getDate()}`, full: korDate(ymd(d)), n: 0 });
    } else if (period === 'week') {
      const d = weekStart(now); d.setDate(d.getDate() - 7 * i);
      out.push({ key: ymd(d), label: `${d.getMonth() + 1}/${d.getDate()}`, full: `${shortDate(ymd(d))}부터 한 주`, n: 0 });
    } else {
      const d = new Date(now.getFullYear(), now.getMonth() - i, 1);
      out.push({ key: `${d.getFullYear()}-${pad(d.getMonth() + 1)}`, label: `${d.getMonth() + 1}월`, full: `${d.getFullYear()}년 ${d.getMonth() + 1}월`, n: 0 });
    }
  }
  const keyOf = it => period === 'day' ? it.repairDate : period === 'week' ? ymd(weekStart(parseD(it.repairDate))) : it.repairDate.slice(0, 7);
  const idx = new Map(out.map((b, i) => [b.key, i]));
  list.forEach(it => { const i = idx.get(keyOf(it)); if (i != null) out[i].n++; });
  return out;
}

// 세로 막대 그래프 (한 가지 색). 가장 높은 막대와 마지막 막대에만 숫자, 나머지는 눌러서 확인
function columnChart(bs, { max, small = false } = {}) {
  const top = Math.max(1, max ?? Math.max(...bs.map(b => b.n)));
  let maxI = 0; bs.forEach((b, i) => { if (b.n > bs[maxI].n) maxI = i; });
  const step = bs.length > 8 ? 2 : 1;
  return `
    <div class="colchart ${small ? 'small' : ''}">
      <div class="colchart-plot">${bs.map((b, i) => `
        <button class="col" data-act="col-tip" data-tip="${esc(b.full)} · ${b.n}건" aria-label="${esc(b.full)} ${b.n}건">
          <span class="col-val">${!small && b.n && (i === maxI || i === bs.length - 1) ? b.n : ''}</span>
          <span class="col-bar ${b.n ? '' : 'zero'}" style="height:${(b.n / top) * 100}%"></span>
        </button>`).join('')}</div>
      <div class="colchart-x">${bs.map((b, i) => `<span>${(bs.length - 1 - i) % step === 0 ? esc(b.label) : ''}</span>`).join('')}</div>
      ${small ? '' : '<p class="chart-readout">막대를 누르면 건수가 나와요</p>'}
    </div>`;
}

// 가로 막대 목록 (모델별 · 결과별 · 기사별)
function barList(rows, unit = '건') {
  if (!rows.length) return '<p class="hint">아직 기록이 없어요.</p>';
  const top = Math.max(1, ...rows.map(r => r.n));
  return `<ul class="hbars">${rows.map(r => `
    <li><span class="hb-label">${esc(r.label)}</span>
      <span class="hb-track"><span class="hb-bar" style="width:${(r.n / top) * 100}%"></span></span>
      <b class="hb-n">${r.n}${unit}</b></li>`).join('')}</ul>`;
}
function countBy(list, fn, limit = 10) {
  const m = new Map();
  list.forEach(it => { const k = fn(it); m.set(k, (m.get(k) || 0) + 1); });
  const rows = [...m].map(([label, n]) => ({ label, n })).sort((a, b) => b.n - a.n || a.label.localeCompare(b.label));
  if (rows.length > limit) {
    const rest = rows.splice(limit - 1);
    rows.push({ label: `그 밖에 ${rest.length}개`, n: rest.reduce((a, r) => a + r.n, 0) });
  }
  return rows;
}
const tiles = sm => `
  <div class="stat-tiles">
    ${['today', 'week', 'month', 'all'].map(k => `<div class="stat-tile"><small>${PERIOD_NAMES[k]}</small><b>${sm[k]}</b><span>건</span></div>`).join('')}
  </div>`;

function renderMe() {
  const me = Settings.data.tech;
  setTitle(`${me}님 실적`);
  setBack(prevHash && !prevHash.startsWith('#/me') ? prevHash.split('?')[0] : '#/in', '돌아가기');
  const list = doneRecords(me);
  const p = state.mePeriod;
  $('#view').innerHTML = `
    <div class="page">
      <p class="hint">내가 <b>작성 완료</b>한 수리 기록이에요 (부품 대기는 빼요).</p>
      ${tiles(periodSummary(list))}
      <section class="card">
        <div class="label">수리 건수</div>
        <div class="seg seg-3">${[['day', '일간'], ['week', '주간'], ['month', '월간']].map(([k, l]) => `<button class="${p === k ? 'on' : ''}" data-act="me-period" data-k="${k}" aria-pressed="${p === k}">${l}</button>`).join('')}</div>
        <p class="hint">${p === 'day' ? '최근 14일' : p === 'week' ? '최근 12주 (월요일부터)' : '최근 12개월'}</p>
        ${columnChart(buckets(list, p))}
      </section>
      <section class="card">
        <div class="label">모델별 건수 <span class="opt">전체 기간</span></div>
        ${barList(countBy(list, it => modelName(it.model)))}
      </section>
      <section class="card">
        <div class="label">처리 결과별 <span class="opt">전체 기간</span></div>
        ${barList(countBy(list, it => resultOf(it.result)?.label || '결과 없음'))}
      </section>
      ${can('team') ? `<a class="btn btn-primary btn-lg btn-block" href="#/team">📊 기사별 실적 비교</a>` : ''}
    </div>`;
}

function renderTeam() {
  if (!can('team')) { toast('권한이 없어요', 'bad'); return go('#/me'); }
  setTitle('기사별 실적 비교');
  setBack('#/me', '내 실적');
  const all = doneRecords();
  const techs = [...new Set(all.map(it => it.tech || '(담당 없음)'))];
  const of = t => all.filter(it => (it.tech || '(담당 없음)') === t);
  const p = state.teamPeriod;
  const sums = techs.map(t => ({ t, sm: periodSummary(of(t)) })).sort((a, b) => b.sm[p] - a.sm[p] || b.sm.all - a.sm.all || a.t.localeCompare(b.t));
  const months = techs.length ? Math.max(...techs.map(t => Math.max(...buckets(of(t), 'month', 6).map(b => b.n)))) : 1;
  $('#view').innerHTML = `
    <div class="page">
      <p class="notice">서버에 저장된 모든 직원의 기록으로 계산해요.</p>
      ${techs.length ? `
      <section class="card">
        <div class="label">기사별 수리 건수</div>
        <div class="seg seg-4">${Object.entries(PERIOD_NAMES).map(([k, l]) => `<button class="${p === k ? 'on' : ''}" data-act="team-period" data-k="${k}" aria-pressed="${p === k}">${l}</button>`).join('')}</div>
        ${barList(sums.map(x => ({ label: x.t, n: x.sm[p] })))}
      </section>
      <section class="card">
        <div class="label">한눈에 보기</div>
        <div class="table-wrap"><table class="stat-table">
          <thead><tr><th>기사</th><th>오늘</th><th>이번 주</th><th>이번 달</th><th>전체</th><th>많이 고친 모델</th></tr></thead>
          <tbody>${sums.map(x => {
            const topM = countBy(of(x.t), it => modelName(it.model), 99)[0];
            return `<tr><th>${esc(x.t)}</th><td>${x.sm.today}</td><td>${x.sm.week}</td><td>${x.sm.month}</td><td><b>${x.sm.all}</b></td><td>${topM ? `${esc(topM.label)} (${topM.n})` : '-'}</td></tr>`;
          }).join('')}</tbody>
        </table></div>
      </section>
      <section class="card">
        <div class="label">기사별 월간 추이 <span class="opt">최근 6개월 · 같은 눈금</span></div>
        <div class="multiples">${sums.map(x => `
          <div class="multiple"><div class="multiple-head"><b>${esc(x.t)}</b><small>6개월 ${buckets(of(x.t), 'month', 6).reduce((a, b) => a + b.n, 0)}건</small></div>
            ${columnChart(buckets(of(x.t), 'month', 6), { max: months, small: true })}</div>`).join('')}</div>
        <p class="chart-readout">막대를 누르면 건수가 나와요</p>
      </section>
      <section class="card">
        <div class="label">모델별 건수 <span class="opt">전체 기사 · ${PERIOD_NAMES[p]}</span></div>
        ${barList(countBy(all.filter(it => inPeriod(it, p)), it => modelName(it.model)))}
      </section>` : '<div class="empty">아직 작성 완료한 수리 기록이 없어요.</div>'}
    </div>`;
}

// ───────────────────────── 모델별 부속품 · 부품 ─────────────────────────
// ───────────────────────── 직원 관리 (관리자) ─────────────────────────
// ───────────────────────── 활동 기록 (관리자) ─────────────────────────
// 서버가 직접 남기는 기록이라 직원은 보거나 고칠 수 없음. 고객 이름 · 연락처는 "바뀜"만 남음
const ACT = {
  login: ['🔑 로그인', ''], login_fail: ['⚠ 로그인 실패', 'warn'], login_locked: ['⛔ 로그인 잠김', 'bad'], logout: ['로그아웃', ''],
  import: ['📥 엑셀 올리기', 'info'], add: ['＋ 한 건 직접 입력', 'info'], edit: ['✏ 고침', ''],
  repair_done: ['🔧 수리 완료', 'good'], repair_hold: ['⏳ 부품 대기', 'warn'],
  happycall: ['📞 해피콜 완료', 'good'], happycall_undo: ['해피콜 완료 취소', 'warn'],
  paid: ['💳 입금 확인', 'good'], paid_undo: ['입금 확인 취소', 'warn'],
  ship: ['📦 출고 완료', 'good'], ship_undo: ['출고 취소', 'warn'],
  delete: ['🗑 지움', 'bad'], delete_many: ['🗑 묶음 지움', 'bad'], edit_many: ['✏ 여러 건 고침', ''], batch_rename: ['묶음 이름 바꿈', ''],
  setting_hours: ['🕘 사용 시간 바꿈', 'warn'], setting_models: ['⚙ 모델 목록 바꿈', ''],
  holiday_add: ['휴일 추가', ''], holiday_del: ['휴일 빼기', ''], extra_add: ['🕘 시간 더 열어줌', 'warn'], extra_del: ['열어준 시간 취소', ''],
  export_excel: ['📤 엑셀 내려받기', 'warn'], export_pdf: ['📄 PDF 내려받기', 'warn'], backup: ['💾 백업 만들기', 'warn'], restore: ['💾 백업 불러오기', 'warn'],
  staff_create: ['👤 직원 추가', 'warn'], staff_pin_reset: ['🔑 비밀번호 다시 정함', 'warn'], staff_block: ['⛔ 계정 막음', 'bad'],
  staff_unblock: ['계정 풀어줌', 'warn'], staff_role: ['역할 바꿈', 'warn'], staff_rename: ['이니셜 바꿈', 'warn'],
  staff_perms: ['권한 바꿈', 'warn'], staff_unlock: ['잠금 풀어줌', 'warn'], staff_delete: ['🗑 직원 지움', 'bad'],
};
const ACT_FIELD = {
  name: '고객명', phone4: '연락처', model: '모델명', symptom: '접수 증상', urgent: '긴급', extra: '엑셀 기타 칸', seq: '순번', batchId: '입고 묶음',
  serial: '시리얼', noSerial: '시리얼 없음', mfg: '제조년월', accessories: '입고 부속품', noAcc: '부속품 없음',
  result: '처리 결과', causes: '고장 원인', actions: '수리 내용', actionNote: '상세 내용', parts: '교체 부품',
  repairCount: '수리 횟수', fault: '고객 과실', costType: '수리비', cost: '금액', memo: '메모', tech: '담당 기사', repairDate: '수리일',
  photos: '사진', status: '진행 상태', happyCall: '해피콜', happyCallBy: '해피콜 한 사람', happyCallAt: '해피콜 시각', paid: '입금 확인', paidBy: '입금 확인한 사람', paidAt: '입금 확인 시각',
  shipped: '출고', shipDate: '출고일', shippedAt: '출고 시각', shippedBy: '출고한 사람', doneAt: '수리 완료 시각',
  ini: '이니셜', role: '역할', perms: '권한', label: '묶음 이름',
};
const ACT_REASON = { unknown_ini: '없는 이니셜', blocked: '막힌 계정', locked: '잠겨 있는 동안 시도', wrong_pin: '비밀번호 틀림', closed: '사용 시간이 아님' };
function actVal(k, v) {
  if (v == null || v === '' || (Array.isArray(v) && !v.length)) return '없음';
  if (/At$/.test(k) && typeof v === 'string' && /T\d/.test(v)) return fmtWhen(v);
  if (k === 'result') return resultOf(v)?.label || v;
  if (k === 'status') return STAGES[v]?.label || ({ wait: '입력 전' })[v] || v;
  if (k === 'costType') return v === 'paid' ? '유상' : v === 'free' ? '무상' : v;
  if (k === 'fault') return faultName(v) || v;
  if (k === 'repairCount') return countName(v) || v;
  if (k === 'role') return ROLE_NAME[v] || v;
  if (k === 'perms') return v.map(p => PERM_SHORT[p] || p).join(', ');
  if (k === 'photos') return `${v.length}장`;
  if (k === 'parts') return v.map(p => `${p.name}${p.qty > 1 ? ' ×' + p.qty : ''}${p.used ? '(중고)' : ''}`).join(', ');
  if (k === 'mfg') return v === 'unknown' ? '알 수 없음' : v;
  if (typeof v === 'boolean') return v ? '예' : '아니오';
  if (Array.isArray(v)) return v.join(', ');
  if (typeof v === 'object') return Object.entries(v).map(([a, b]) => `${a}: ${b}`).join(', ') || '없음';
  const t = String(v);
  return t.length > 40 ? t.slice(0, 40) + '…' : t;
}
function actLines(r) {
  const d = r.detail || {}, out = [];
  for (const [k, pair] of Object.entries(d.changes || {})) {
    const f = ACT_FIELD[k] || k;
    if (pair?.[0] === '(바뀜)') { out.push(`<b>${esc(f)}</b> 바뀜`); continue; }
    out.push(`<b>${esc(f)}</b> ${esc(actVal(k, pair?.[0]))} → ${esc(actVal(k, pair?.[1]))}`);
  }
  if (d.reason) out.push(esc(ACT_REASON[d.reason] || d.reason) + (d.count ? ` (${d.count}번째)` : ''));
  else if (d.count) out.push(`${d.count}건`);
  if (d.file) out.push(`파일 ${esc(d.file)}`);
  if (d.scope) out.push(esc(d.scope));
  if (d.item) out.push(esc(d.item));
  if (d.date) out.push(`${esc(d.date)} 수리분`);
  if (d.start && d.end) out.push(`${esc(fmtWhen(d.start))} ~ ${esc(fmtWhen(d.end))}`);
  if (d.after) out.push(`${esc(d.before ? `${d.before.start}~${d.before.end}` : '')} → <b>${esc(`${d.after.start}~${d.after.end}`)}</b> · ${esc((d.after.days || []).map(x => DAY_KO[x]).join(''))}`);
  if (d.added?.length) out.push(`추가: ${esc(d.added.join(', '))}`);
  if (d.removed?.length) out.push(`삭제: ${esc(d.removed.join(', '))}`);
  if (d.changed?.length) out.push(`수정: ${esc(d.changed.join(', '))}`);
  return out;
}
function actRow(r, withDate) {
  const [label, tone] = ACT[r.action] || [r.action, ''];
  const d = kNow(Date.parse(r.at));
  const when = withDate ? fmtWhen(r.at) : `${pad(d.getHours())}:${pad(d.getMinutes())}`;
  const item = r.target_id && state.items.find(x => x.id === r.target_id);
  const target = r.target ? (item && !withDate ? `<a href="#/report/${esc(r.target_id)}">${esc(r.target)}</a>` : esc(r.target)) : '';
  const lines = actLines(r);
  return `<div class="act-row${tone ? ' act-' + tone : ''}">
      <div class="act-time">${esc(when)}</div>
      <div class="act-body">
        <div><b class="act-who">${esc(r.actor || '-')}</b> <span class="act-what">${label}</span></div>
        ${target ? `<div class="act-target">${target}</div>` : ''}
        ${lines.length ? `<div class="act-lines">${lines.map(l => `<div>${l}</div>`).join('')}</div>` : ''}
        ${r.ip && !withDate ? `<div class="act-ip">접속 주소 ${esc(r.ip)}</div>` : ''}
      </div>
    </div>`;
}
const actErr = e => Cloud.isNetErr(e) ? '인터넷에 연결되지 않았어요.'
  : /get_activity|schema cache|does not exist/i.test(e?.message || '') ? '서버에 활동 기록 기능이 아직 켜지지 않았어요.' : (e?.message || '불러오지 못했어요.');
async function renderActivity(date) {
  setTitle('활동 기록');
  setBack('#/more', '설정');
  if (!Settings.data.admin) { toast('관리자만 볼 수 있어요', 'bad'); return go('#/more'); }
  date = /^\d{4}-\d{2}-\d{2}$/.test(date || '') ? date : today();
  state.actDate = date;
  const who = state.actWho || '';
  $('#view').innerHTML = `<div class="empty">불러오는 중이에요…</div>`;
  const from = new Date(date + 'T00:00:00+09:00'), to = new Date(from.getTime() + 864e5);
  let rows = [];
  try {
    if (!state.actStaff) state.actStaff = ((await Cloud.fn('list')).staff || []).map(x => x.ini);
    rows = await Cloud.getActivity({ from: from.toISOString(), to: to.toISOString(), actor: who || null, limit: 1000 });
  } catch (e) {
    $('#view').innerHTML = `<div class="empty">${esc(actErr(e))}</div>`;
    return;
  }
  if (state.actDate !== date) return;
  const n = a => rows.filter(r => a.includes(r.action)).length;
  const watch = [
    ['로그인 실패', n(['login_fail', 'login_locked'])], ['지움', n(['delete', 'delete_many'])],
    ['내려받기', n(['export_excel', 'export_pdf', 'backup'])], ['계정 · 권한 · 시간 변경', rows.filter(r => /^(staff_|setting_hours|extra_|holiday_)/.test(r.action)).length],
  ];
  $('#view').innerHTML = `
    <div class="page">
      <section class="card">
        <div class="act-nav">
          <button class="btn btn-ghost" data-act="act-day" data-d="-1" aria-label="전날">◀</button>
          <input id="act-date" class="input" type="date" value="${date}" max="${today()}">
          <button class="btn btn-ghost" data-act="act-day" data-d="1" aria-label="다음 날" ${date >= today() ? 'disabled' : ''}>▶</button>
        </div>
        <label class="label" for="act-who">직원</label>
        <select id="act-who" class="select">
          <option value="">모든 직원</option>
          ${state.actStaff.map(i => `<option value="${esc(i)}" ${i === who ? 'selected' : ''}>${esc(i)}</option>`).join('')}
        </select>
        <p class="hint">${esc(korDate(date))} · <b>${rows.length}</b>건${rows.length >= 1000 ? ' (최근 1000건만 보여요)' : ''}</p>
        <div class="act-watch">${watch.map(([l, c]) => `<span class="badge ${c ? 'tone-warn' : 'tone-gray'}">${l} ${c}</span>`).join('')}</div>
      </section>
      <div class="act-list card">
        ${rows.length ? rows.map(r => actRow(r, false)).join('') : '<div class="empty">이 날 기록이 없어요.</div>'}
      </div>
      <p class="hint">기록은 서버가 자동으로 남기고, 관리자도 고치거나 지울 수 없어요. 고객 이름 · 연락처는 값 없이 <b>바뀜</b>만 남아요. 기록은 <b>2년</b> 보관 후 자동으로 지워져요.</p>
    </div>`;
  $('#act-date').addEventListener('change', e => e.target.value && go('#/activity/' + e.target.value));
  $('#act-who').addEventListener('change', e => { state.actWho = e.target.value; renderActivity(date); });
}

async function renderStaff() {
  setTitle('직원 관리');
  setBack('#/more', '설정');
  if (!Settings.data.admin) { toast('관리자만 볼 수 있어요', 'bad'); return go('#/more'); }
  $('#view').innerHTML = `<div class="empty">불러오는 중이에요…</div>`;
  let list = [];
  try { list = (await Cloud.fn('list')).staff || []; } catch (e) {
    $('#view').innerHTML = `<div class="empty">${esc(Cloud.isNetErr(e) ? '인터넷에 연결되지 않았어요.' : e.message)}</div>`;
    return;
  }
  const now = Date.now();
  const cnt = ini => state.items.filter(x => x.tech === ini && x.status === 'done').length;
  $('#view').innerHTML = `
    <div class="page">
      <button class="btn btn-primary btn-xl btn-block" data-act="staff-add">＋ 직원 추가</button>
      <p class="hint"><b>관리자</b>는 모든 기능을 써요. <b>기사</b>와 <b>기사 외 직원</b>은 <b>권한 고르기</b>로 준 기능만 써요. 기사에게는 해피콜 · 입금 확인을 줄 수 없어요.</p>
      <p class="hint">직원은 <b>이니셜 + 비밀번호 4자리</b>로 로그인해요. 잠깐 쉬거나 휴대폰을 잃어버리면 <b>막기</b>, 퇴사하면 <b>지우기</b>를 눌러 주세요. 지워도 수리 기록의 이니셜은 그대로 남아요.</p>
      <ul class="staff-list">
        ${list.map(s => {
          const locked = s.locked_until && new Date(s.locked_until).getTime() > now;
          const self = s.id === Cloud.me.id;
          return `<li class="card staff ${s.active ? '' : 'off'}">
            <div class="staff-head">
              <b class="staff-ini">${esc(s.ini)}</b>
              <span class="badge tone-${s.role === 'admin' ? 'accent' : s.role === 'staff' ? 'info' : 'gray'}">${ROLE_NAME[s.role] || '기사'}</span>
              ${s.active ? '' : '<span class="badge tone-bad">막힘</span>'}
              ${locked ? '<span class="badge tone-warn">비밀번호 잠김</span>' : ''}
              ${self ? '<span class="badge tone-info">나</span>' : ''}
            </div>
            ${s.role === 'admin' ? '<small class="perm-note">모든 권한 · 시간 제한 없음</small>'
              : `<div class="perm-badges">${(s.perms || []).filter(p => PERM_SHORT[p] && !(s.role === 'tech' && TECH_NO.includes(p))).map(p => `<span class="badge tone-info">${PERM_SHORT[p]}</span>`).join('') || '<small class="perm-note">받은 권한 없음 · 보기만 할 수 있어요</small>'}</div>`}
            <small>수리 완료 ${cnt(s.ini)}건 · 마지막 로그인 ${s.last_login_at ? esc(fmtWhen(s.last_login_at)) : '없음'}</small>
            <div class="staff-btns">
              ${s.role === 'admin' ? '' : `<button class="btn btn-primary btn-small" data-act="staff-perms" data-id="${s.id}" data-ini="${esc(s.ini)}" data-role="${esc(s.role)}" data-perms="${esc((s.perms || []).join(','))}">권한 고르기</button>`}
              <button class="btn btn-ghost btn-small" data-act="staff-pin" data-id="${s.id}" data-ini="${esc(s.ini)}">비밀번호 다시 정하기</button>
              <button class="btn btn-ghost btn-small" data-act="staff-rename" data-id="${s.id}" data-ini="${esc(s.ini)}">이니셜 바꾸기</button>
              ${locked ? `<button class="btn btn-ghost btn-small" data-act="staff-unlock" data-id="${s.id}">잠김 풀기</button>` : ''}
              ${self ? '' : `<button class="btn btn-ghost btn-small" data-act="staff-role" data-id="${s.id}" data-role="${esc(s.role)}" data-ini="${esc(s.ini)}" data-perms="${esc((s.perms || []).join(','))}">종류 바꾸기</button>
              <button class="btn btn-ghost btn-small ${s.active ? 'danger-text' : ''}" data-act="staff-active" data-id="${s.id}" data-on="${s.active ? '0' : '1'}" data-ini="${esc(s.ini)}">${s.active ? '막기' : '다시 쓰게 하기'}</button>
              <button class="btn btn-ghost btn-small danger-text" data-act="staff-del" data-id="${s.id}" data-ini="${esc(s.ini)}">지우기</button>`}
            </div>
          </li>`;
        }).join('')}
      </ul>
    </div>`;
}

// ───────────────────────── 사용 시간 · 휴일 (권한: hours) ─────────────────────────
async function renderHours() {
  setTitle('사용 시간 · 휴일');
  setBack('#/more', '설정');
  try { await Cloud.refreshMe(); } catch { /* 인터넷이 없으면 저장된 정보로 보여 줌 */ }
  const st = Cloud.status || {};
  const h = hoursOf();
  const t = serverNow(), k = kst(t);
  const open = openForAll(t);
  const ex = extraAt(t);
  const hol = holidayOn(k.date);
  const nx = open ? null : nextOpen(t);
  const extras = (st.extra || []).filter(e => Date.parse(e.end_at) > t);
  const hols = (st.holidays || []).filter(x => x.day >= k.date);
  const range = e => {
    const a = Date.parse(e.start_at), b = Date.parse(e.end_at);
    return kst(a).date === kst(b - 1).date ? `${fmtKst(a)} ~ ${kst(b).hm}` : `${fmtKst(a)} ~ ${fmtKst(b)}`;
  };
  const endToday = kstMs(k.date, '22:00');
  $('#view').innerHTML = `
    <div class="page">
      <section class="card hours-now ${open ? 'on' : 'off'}">
        <div class="label">지금 (${fmtKst(t)})</div>
        <p class="hours-state">직원은 지금 <b>${open ? '쓸 수 있어요' : '쓸 수 없어요'}</b></p>
        <p class="hint">${ex ? `시간을 더 열어 둔 중이에요 · ${esc(range(ex))}${ex.note ? ' · ' + esc(ex.note) : ''}` : hol ? `오늘은 휴일(${esc(hol.name || '휴일')})이에요.` : open ? `기본 사용 시간 안이에요.` : nx ? `다음에 열리는 때: <b>${fmtKst(nx)}</b>` : ''}</p>
      </section>

      <h2 class="step plain">시간 더 열어주기 <small>모든 직원</small></h2>
      <section class="card">
        <p class="hint">주말 · 휴일 · 늦은 시간에 일해야 할 때 <b>모든 직원</b>이 쓸 수 있게 열어 줘요. 끝나는 시간이 되면 자동으로 닫혀요.</p>
        <div class="row2">
          <button class="btn btn-ghost btn-lg" data-act="xh-quick" data-h="1">지금부터 1시간</button>
          <button class="btn btn-ghost btn-lg" data-act="xh-quick" data-h="3">지금부터 3시간</button>
        </div>
        ${t < endToday ? `<button class="btn btn-ghost btn-lg btn-block" data-act="xh-quick" data-until="${endToday}">지금부터 오늘 밤 10시까지</button>` : ''}
        <div class="label">날짜 · 시간 정해서 열기</div>
        <div class="xh-form">
          <input class="input" type="date" id="xh-day" value="${k.date}" min="${k.date}">
          <div class="row2">
            <label class="xh-time"><span>시작</span><input class="input" type="time" id="xh-start" value="08:00"></label>
            <label class="xh-time"><span>끝</span><input class="input" type="time" id="xh-end" value="18:00"></label>
          </div>
          <input class="input" id="xh-note" placeholder="메모 (예: 토요일 특근)" maxlength="40">
          <button class="btn btn-primary btn-lg btn-block" data-act="xh-add">이 시간 열어주기</button>
        </div>
        <div class="label">열어 둔 시간</div>
        ${extras.length ? `<ul class="batch-list">${extras.map(e => `
          <li><div><b>${esc(range(e))}</b><small>${Date.parse(e.start_at) <= t ? '<b class="good-text">지금 열려 있음</b>' : '예정'}${e.note ? ' · ' + esc(e.note) : ''}</small></div>
            <button class="btn btn-small btn-ghost danger-text" data-act="xh-del" data-id="${e.id}">취소</button></li>`).join('')}</ul>`
          : '<p class="hint">열어 둔 시간이 없어요.</p>'}
      </section>

      <h2 class="step plain">기본 사용 시간</h2>
      <section class="card">
        <div class="label">쓸 수 있는 요일</div>
        <div class="chips day-chips">${[1, 2, 3, 4, 5, 6, 7].map(d => `<button class="chip big ${h.days.map(Number).includes(d) ? 'on' : ''}" data-act="hours-day" data-d="${d}" aria-pressed="${h.days.map(Number).includes(d)}">${DAY_KO[d]}</button>`).join('')}</div>
        <div class="row2">
          <label class="xh-time"><span>시작</span><input class="input" type="time" id="h-start" value="${esc(h.start)}"></label>
          <label class="xh-time"><span>끝</span><input class="input" type="time" id="h-end" value="${esc(h.end)}"></label>
        </div>
        <button class="btn btn-primary btn-lg btn-block" data-act="hours-save">기본 시간 저장</button>
        <p class="hint">관리자 · <b>시간 제한 없이 사용</b> 권한이 있는 직원은 언제든 쓸 수 있어요.</p>
      </section>

      <h2 class="step plain">휴일 · 공휴일</h2>
      <section class="card">
        <p class="hint">휴일에는 요일과 상관없이 직원이 쓸 수 없어요. 회사 휴무일도 넣을 수 있어요.</p>
        <div class="row2">
          <input class="input" type="date" id="hol-day" min="${k.date}">
          <input class="input" id="hol-name" placeholder="이름 (예: 창립기념일)" maxlength="20">
        </div>
        <button class="btn btn-ghost btn-lg btn-block" data-act="hol-add">＋ 휴일 넣기</button>
        ${hols.length ? `<ul class="batch-list">${hols.map(x => `
          <li><div><b>${fmtKst(kstMs(x.day, '12:00'), false)}</b><small>${esc(x.name || '휴일')}</small></div>
            <button class="btn btn-small btn-ghost danger-text" data-act="hol-del" data-day="${x.day}" data-name="${esc(x.name || '')}">빼기</button></li>`).join('')}</ul>`
          : '<p class="hint">앞으로 등록된 휴일이 없어요.</p>'}
      </section>
    </div>`;
}
async function hoursCall(f, okMsg) {
  try { await f(); toast(okMsg, 'ok'); }
  catch (e) { tell(esc(e.message)); }
  await renderHours();
}

async function askPin(title) {
  const a = await askText(title, { placeholder: '숫자 4자리', ok: '다음', numeric: true });
  if (a == null) return null;
  if (!/^\d{4}$/.test(a)) { tell('비밀번호는 숫자 4자리로 넣어 주세요.'); return null; }
  const b = await askText('한 번 더 넣어 주세요', { placeholder: '숫자 4자리', ok: '정하기', numeric: true });
  if (b == null) return null;
  if (a !== b) { tell('두 번 넣은 숫자가 달라요. 다시 해 주세요.'); return null; }
  return a;
}
// 직원 종류 + 권한 고르기 창. roles: 고를 수 있는 종류 (없으면 종류는 고정)
async function permModal(ini, role, has, { roles = null, title = '' } = {}) {
  let box;
  const work = PERMS.filter(p => p[3] === 'work'), mgmt = PERMS.filter(p => p[3] !== 'work');
  const row = ([k, l, d]) => `<label class="check"><input type="checkbox" value="${k}" ${has.includes(k) ? 'checked' : ''}><span>${l}${d ? `<small>${d}</small>` : ''}<small class="tech-no">기사는 받을 수 없어요</small></span></label>`;
  const v = await modal(`
    <p class="modal-msg">${title || `<b>${esc(ini)}</b>님 권한`}</p>
    ${roles ? `<div class="seg seg-${roles.length} role-seg">${roles.map(r => `<button type="button" data-role="${r}" class="${r === role ? 'on' : ''}" aria-pressed="${r === role}">${ROLE_NAME[r]}</button>`).join('')}</div>` : ''}
    <p class="modal-sub" id="perm-sub"></p>
    <div class="perm-list" id="perm-box">
      <div class="perm-group">업무</div>${work.map(row).join('')}
      <div class="perm-group">관리</div>${mgmt.map(row).join('')}
    </div>
    <div class="modal-btns">
      <button class="btn btn-ghost" data-close="no">취소</button>
      <button class="btn btn-primary" data-close="yes">저장</button>
    </div>`, { onOpen: m => {
      box = m;
      const apply = (r, reset) => {
        role = r;
        box.querySelectorAll('.role-seg button').forEach(b => { b.classList.toggle('on', b.dataset.role === r); b.setAttribute('aria-pressed', b.dataset.role === r); });
        box.querySelector('#perm-box').hidden = r === 'admin';
        box.querySelector('#perm-sub').innerHTML = r === 'admin' ? '관리자는 모든 기능을 쓰고, 직원을 관리할 수 있어요.'
          : r === 'tech' ? '<b>기사</b>: 체크한 기능만 써요. 해피콜 · 입금 확인은 줄 수 없어요.'
          : '<b>기사 외 직원</b>: 체크한 기능만 써요. 예) 해피콜 담당은 해피콜 · 입금 확인만.';
        box.querySelectorAll('#perm-box input').forEach(i => {
          const no = r === 'tech' && TECH_NO.includes(i.value);
          if (reset && PERMS.find(p => p[0] === i.value)[3] === 'work') i.checked = (ROLE_DEFAULT[r] || []).includes(i.value);
          if (no) i.checked = false;
          i.disabled = no;
          i.closest('label').classList.toggle('locked', no);
        });
      };
      box.querySelectorAll('.role-seg button').forEach(b => b.addEventListener('click', () => apply(b.dataset.role, true)));
      apply(role, false);
    } });
  if (v !== 'yes') return null;
  return { role, perms: role === 'admin' ? [] : [...box.querySelectorAll('#perm-box input:checked:not(:disabled)')].map(i => i.value) };
}
// 예전에 지운 직원의 이니셜이면 경고하고, 그래도 쓰겠다고 하면 다시 보냄
async function staffIniCall(action, body, okMsg) {
  try { const r = await Cloud.fn(action, body); toast(typeof okMsg === 'function' ? okMsg(r) : okMsg, 'ok'); return r; }
  catch (e) {
    if (e.code === 'ini_deleted') {
      if (!await ask('예전에 지운 직원의 이니셜이에요', { ok: '그래도 쓰기', cancel: '다른 이니셜로', sub: `<b>${esc(body.ini)}</b>는 지운 직원이 쓰던 이니셜이에요.<br>같은 이니셜을 쓰면 예전 수리 기록과 <b>구분하기 어려워요</b>.` })) return null;
      return staffCall(action, { ...body, okDeleted: true }, okMsg);
    }
    tell(Cloud.isNetErr(e) ? '인터넷에 연결되지 않았어요.' : esc(e.message)); return null;
  }
}

async function staffCall(action, body, okMsg) {
  try { const r = await Cloud.fn(action, body); if (okMsg) toast(typeof okMsg === 'function' ? okMsg(r) : okMsg, 'ok'); return r; }
  catch (e) { tell(Cloud.isNetErr(e) ? '인터넷에 연결되지 않았어요.' : esc(e.message)); return null; }
}

function renderModels() {
  setTitle('모델별 부속품·부품');
  setBack('#/more', '설정');
  const list = [...Settings.data.models].sort((a, b) => a.model.localeCompare(b.model));
  const unreg = [...new Set(state.items.map(it => it.model).filter(m => m && !modelInfo(m)))];
  $('#view').innerHTML = `
    <div class="page">
      <p class="hint">모델마다 <b>부속품</b>(입고 때 체크)과 <b>교체 부품</b>(수리 때 고름)을 넣어 두세요.</p>
      <button class="btn btn-primary btn-lg btn-block" data-act="model-new">＋ 새 모델 추가</button>
      <section class="card">
        ${list.length ? `<ul class="batch-list">${list.map(m => `
          <li><div><b>${esc(m.model)}</b><small>부속품 ${m.accessories.length}개 · 부품 ${m.parts.length}개</small></div>
            <a class="btn btn-small btn-ghost" href="#/model/${encodeURIComponent(m.model)}">고치기</a></li>`).join('')}</ul>`
          : '<p class="hint">아직 등록한 모델이 없어요.</p>'}
      </section>
      ${unreg.length ? `
      <section class="card">
        <div class="label">입고됐는데 아직 등록 안 된 모델</div>
        <div class="chips">${unreg.map(m => `<a class="chip big add" href="#/model/${encodeURIComponent(m)}">＋ ${esc(m)}</a>`).join('')}</div>
      </section>` : ''}
    </div>`;
}

let modelDraft = null;
function renderModelEdit(name) {
  if (!name) return go('#/models');
  modelDraft = modelExact(name) || { model: name.trim(), accessories: [], parts: [] };
  setTitle(modelDraft.model);
  setBack(prevHash.startsWith('#/item/') ? prevHash.split('?')[0] : '#/models', '돌아가기');
  const box = (kind, title, hint) => `
    <section class="card">
      <div class="label">${title} <span class="opt">${hint}</span></div>
      <div class="chips" id="list-${kind}"></div>
      <button class="btn btn-ghost btn-block" data-act="model-add" data-kind="${kind}">＋ ${title} 추가</button>
    </section>`;
  $('#view').innerHTML = `
    <div class="page">
      <section class="card"><div class="label">모델명</div><div class="model-title">${esc(modelDraft.model)}</div>
        <p class="hint">“${esc(modelDraft.model)}”로 시작하는 모델명에 모두 쓰여요.</p></section>
      ${box('accessories', '부속품', '입고 때 체크해요 · 예: 리모컨, 전원선')}
      ${box('parts', '교체 부품', '수리 때 골라요 · 예: 배수펌프, 메인보드')}
      <button class="btn btn-ghost btn-block danger-text" data-act="model-del" id="model-del" ${modelExact(modelDraft.model) && can('models') ? '' : 'hidden'}>이 모델 지우기</button>
    </div>`;
  renderModelLists();
}

function renderModelLists() {
  ['accessories', 'parts'].forEach(kind => {
    const arr = modelDraft[kind];
    $('#list-' + kind).innerHTML = arr.length
      ? arr.map((v, i) => `<span class="chip big tag">${esc(v)}<button data-act="model-rm" data-kind="${kind}" data-i="${i}" aria-label="${esc(v)} 지우기">✕</button></span>`).join('')
      : '<p class="hint">아직 없어요.</p>';
  });
  const del = $('#model-del');
  if (del) del.hidden = !modelExact(modelDraft.model) || !can('models');
}

// ───────────────────────── PDF 다운로드 ─────────────────────────
function loadScript(src) {
  return new Promise((resolve, reject) => {
    const s = document.createElement('script');
    s.src = src;
    s.onload = resolve;
    s.onerror = () => reject(new Error('PDF 도구를 불러오지 못했어요'));
    document.head.appendChild(s);
  });
}

// JPEG 그림을 A4 한 장씩 넣은 PDF 파일을 직접 만듦 (외부 서버 없이 기기 안에서)
function makePDF(images) {
  const enc = new TextEncoder();
  const chunks = []; const offs = []; let len = 0;
  const push = d => { const b = typeof d === 'string' ? enc.encode(d) : d; chunks.push(b); len += b.length; };
  const obj = (id, body) => { offs[id] = len; push(`${id} 0 obj\n`); body(); push('\nendobj\n'); };
  const W = 595.28, H = 841.89, M = 28;
  push('%PDF-1.4\n'); push(new Uint8Array([0x25, 0xE2, 0xE3, 0xCF, 0xD3, 0x0A]));
  obj(1, () => push('<< /Type /Catalog /Pages 2 0 R >>'));
  obj(2, () => push(`<< /Type /Pages /Kids [${images.map((_, i) => `${3 + i * 3} 0 R`).join(' ')}] /Count ${images.length} >>`));
  images.forEach((im, i) => {
    const pg = 3 + i * 3;
    const sc = Math.min((W - 2 * M) / im.w, (H - 2 * M) / im.h);
    const dw = im.w * sc, dh = im.h * sc;
    const cs = `q ${dw.toFixed(2)} 0 0 ${dh.toFixed(2)} ${((W - dw) / 2).toFixed(2)} ${(H - M - dh).toFixed(2)} cm /Im0 Do Q`;
    obj(pg, () => push(`<< /Type /Page /Parent 2 0 R /MediaBox [0 0 ${W} ${H}] /Resources << /XObject << /Im0 ${pg + 2} 0 R >> >> /Contents ${pg + 1} 0 R >>`));
    obj(pg + 1, () => push(`<< /Length ${cs.length} >>\nstream\n${cs}\nendstream`));
    obj(pg + 2, () => {
      push(`<< /Type /XObject /Subtype /Image /Width ${im.w} /Height ${im.h} /ColorSpace /DeviceRGB /BitsPerComponent 8 /Filter /DCTDecode /Length ${im.bytes.length} >>\nstream\n`);
      push(im.bytes); push('\nendstream');
    });
  });
  const total = 3 + images.length * 3;
  const xref = len;
  let x = `xref\n0 ${total}\n0000000000 65535 f \n`;
  for (let i = 1; i < total; i++) x += String(offs[i]).padStart(10, '0') + ' 00000 n \n';
  push(`${x}trailer\n<< /Size ${total} /Root 1 0 R >>\nstartxref\n${xref}\n%%EOF\n`);
  return new Blob(chunks, { type: 'application/pdf' });
}

let pdfBusy = false;
async function downloadPDF(items, filename) {
  if (pdfBusy) return;
  pdfBusy = true;
  const stage = document.createElement('div');
  stage.className = 'pdf-stage';
  document.body.appendChild(stage);
  try {
    toast('PDF를 만드는 중이에요…');
    if (!window.html2canvas) await loadScript('vendor/html2canvas.min.js');
    const images = [];
    for (const it of items) {
      stage.innerHTML = reportHTML(it, await Promise.all((it.photos || []).map(photoURL)));
      await Promise.all([...stage.querySelectorAll('img')].map(img => (img.complete ? null : new Promise(r => { img.onload = img.onerror = r; }))));
      const canvas = await window.html2canvas(stage.firstElementChild, { scale: 2, backgroundColor: '#ffffff', logging: false });
      const data = canvas.toDataURL('image/jpeg', 0.9);
      const bin = atob(data.split(',')[1]);
      const bytes = new Uint8Array(bin.length);
      for (let i = 0; i < bin.length; i++) bytes[i] = bin.charCodeAt(i);
      images.push({ bytes, w: canvas.width, h: canvas.height });
    }
    saveBlob(makePDF(images), filename.replace(/[\\/:*?"<>|\s]+/g, '_'));
    toast(`PDF ${images.length}장을 저장했어요`, 'ok');
  } catch (e) {
    console.error(e);
    tell('PDF를 만들지 못했어요.', esc(e.message || ''));
  } finally {
    stage.remove();
    pdfBusy = false;
  }
}

async function deleteItems(ids, { server = true } = {}) {
  const photoIds = state.items.filter(x => ids.includes(x.id)).flatMap(x => x.photos || []);
  if (server && ids.length) await Cloud.deleteItems(ids);
  if (server) Cloud.removePhotos(photoIds);
  await DB.items.removeMany(ids);
  await DB.outbox.removeMany(ids);
  await DB.photos.removeMany(photoIds);
  state.items = state.items.filter(x => !ids.includes(x.id));
  updateCounts();
}

// ───────────────────────── 버튼 동작 ─────────────────────────
const actions = {
  // 바로 앞 화면이 돌아갈 곳이면 뒤로가기(휴대폰 뒤로 버튼과 같게), 아니면 그 화면으로 바꿈
  back: () => {
    const target = backTarget || '#/in';
    if (prevHash && prevHash.split('?')[0] === target) history.back();
    else location.replace(target);
  },
  open: el => {
    const it = state.items.find(x => x.id === el.dataset.id);
    if (!it) return;
    go(it.status === 'done' ? `#/report/${it.id}` : `#/item/${it.id}`);
  },
  import: () => can('import') && startImport(),
  'do-import': doImport,
  add: () => go('#/add'),
  sample: addSample,
  'clear-q': () => {
    state.query = ''; const q = $('#q'); q.value = ''; q.focus(); $('[data-act=clear-q]').hidden = true;
    if (location.hash.startsWith('#/ship')) renderShipCards(); else renderCards(listKind());
  },
  'staff-add': async () => {
    const ini = normIni(await askText('새 직원 이니셜', { placeholder: '예: KJS', ok: '다음' }) || '');
    if (!ini) return;
    const pin = await askPin(`${ini}님이 쓸 비밀번호 4자리`);
    if (!pin) return;
    const pick = await permModal(ini, 'tech', ROLE_DEFAULT.tech, { roles: ['tech', 'staff'], title: `<b>${esc(ini)}</b>님은 어떤 직원인가요?` });
    if (!pick) return;
    if (await staffIniCall('create', { ini, pin, ...pick }, `${ini}님을 ${ROLE_NAME[pick.role]}(으)로 추가했어요`)) {
      tell(`${esc(ini)}님 계정을 만들었어요`, `${esc(ini)}님 휴대폰에서 이 앱을 열고 이니셜 <b>${esc(ini)}</b>와 방금 정한 비밀번호로 로그인하면 돼요.`);
      renderStaff();
    }
  },
  'staff-pin': async el => {
    const pin = await askPin(`${el.dataset.ini}님의 새 비밀번호 4자리`);
    if (pin && await staffCall('reset_pin', { id: el.dataset.id, pin }, '비밀번호를 바꿨어요')) renderStaff();
  },
  'staff-rename': async el => {
    const old = el.dataset.ini;
    const ini = normIni(await askText('새 이니셜', { placeholder: '예: KJS', value: old, ok: '다음' }) || '');
    if (!ini || ini === old) return;
    const n = state.items.filter(x => x.tech === old).length;
    if (!await ask(`<b>${esc(old)}</b> → <b>${esc(ini)}</b>(으)로 바꿀까요?`, { ok: '바꾸기', sub: n ? `이전 수리 기록 <b>${n}건</b>의 담당 기사도 함께 바뀌어요. 로그인할 때도 새 이니셜을 써요.` : '로그인할 때 새 이니셜을 써요.' })) return;
    const r = await staffIniCall('rename', { id: el.dataset.id, ini }, x => `바꿨어요 (기록 ${x.changed}건)`);
    if (r) {
      if (el.dataset.id === Cloud.me.id) await Cloud.refreshMe();
      await syncNow();
      renderStaff();
    }
  },
  'staff-perms': async el => {
    const has = (el.dataset.perms || '').split(',').filter(Boolean);
    const pick = await permModal(el.dataset.ini, el.dataset.role || 'tech', has);
    if (pick && await staffCall('set_perms', { id: el.dataset.id, perms: pick.perms }, `${el.dataset.ini}님 권한을 바꿨어요`)) renderStaff();
  },
  'staff-del': async el => {
    const ini = el.dataset.ini;
    const n = state.items.filter(x => x.tech === ini).length;
    if (!await ask(`${esc(ini)}님을 지울까요?`, { ok: '다음', danger: true, sub: `퇴사한 직원일 때 지워요. 로그인할 수 없게 되고 직원 목록에서 빠져요.<br>${n ? `수리 기록 <b>${n}건</b>의 담당 이니셜은 그대로 남아요.` : '수리 기록은 그대로 남아요.'}<br>잠깐 쉬는 거라면 <b>막기</b>를 써 주세요.` })) return;
    const typed = normIni(await askText(`지우려면 이니셜 ${ini}를 똑같이 넣어 주세요`, { placeholder: ini, ok: '지우기' }) || '');
    if (!typed) return;
    if (typed !== ini) return tell('이니셜이 맞지 않아 지우지 않았어요.');
    if (await staffCall('delete', { id: el.dataset.id, confirm: typed }, `${ini}님을 지웠어요`)) renderStaff();
  },
  'xh-quick': async el => {
    const a = serverNow();
    const b = el.dataset.until ? Number(el.dataset.until) : a + Number(el.dataset.h) * 3600e3;
    const label = el.dataset.until ? '오늘 밤 10시까지' : `${el.dataset.h}시간 동안`;
    if (!await ask(`지금부터 ${label} 모든 직원이 쓸 수 있게 열까요?`, { ok: '열어주기', sub: `${fmtKst(a)} ~ ${kst(b).hm}` })) return;
    await hoursCall(() => Cloud.addExtraHours(new Date(a).toISOString(), new Date(b).toISOString(), ''), '시간을 열었어요');
  },
  'xh-add': async () => {
    const day = $('#xh-day').value, st = $('#xh-start').value, en = $('#xh-end').value, note = $('#xh-note').value.trim();
    if (!day || !st || !en) return tell('날짜와 시작 · 끝 시간을 넣어 주세요.');
    if (en <= st) return tell('끝 시간이 시작 시간보다 뒤여야 해요.');
    const a = kstMs(day, st), b = kstMs(day, en);
    if (b <= serverNow()) return tell('이미 지난 시간이에요.');
    if (!await ask(`${fmtKst(a)} ~ ${en}`, { ok: '열어주기', sub: '이 시간에 모든 직원이 앱을 쓸 수 있어요.' })) return;
    await hoursCall(() => Cloud.addExtraHours(new Date(a).toISOString(), new Date(b).toISOString(), note), '시간을 열었어요');
  },
  'xh-del': async el => {
    if (!await ask('열어 둔 시간을 취소할까요?', { ok: '취소하기', cancel: '그대로 두기', danger: true })) return;
    await hoursCall(() => Cloud.delExtraHours(Number(el.dataset.id)), '취소했어요');
  },
  'hours-day': el => { const on = !el.classList.contains('on'); el.classList.toggle('on', on); el.setAttribute('aria-pressed', on); },
  'hours-save': async () => {
    const days = $$('.day-chips .chip.on').map(b => Number(b.dataset.d));
    const start = $('#h-start').value, end = $('#h-end').value;
    if (!days.length) return tell('쓸 수 있는 요일을 하나 이상 골라 주세요.');
    if (!start || !end || end <= start) return tell('끝 시간이 시작 시간보다 뒤여야 해요.');
    const h = { start, end, days };
    if (!await ask('기본 사용 시간을 바꿀까요?', { ok: '저장', sub: `${esc(hoursText(h))} · 휴일 빼고` })) return;
    await hoursCall(() => Cloud.saveSetting('hours', h), '저장했어요');
  },
  'hol-add': async () => {
    const day = $('#hol-day').value, name = $('#hol-name').value.trim();
    if (!day) return tell('날짜를 골라 주세요.');
    await hoursCall(() => Cloud.setHoliday(day, name || '휴일', true), '휴일을 넣었어요');
  },
  'hol-del': async el => {
    if (!await ask(`${fmtKst(kstMs(el.dataset.day, '12:00'), false)} ${esc(el.dataset.name)}을(를) 휴일에서 뺄까요?`, { ok: '빼기', sub: '빼면 그날도 기본 사용 시간에 쓸 수 있어요.' })) return;
    await hoursCall(() => Cloud.setHoliday(el.dataset.day, el.dataset.name, false), '휴일에서 뺐어요');
  },
  'lock-retry': async el => { el.disabled = true; await syncNow(); el.disabled = false; if (lockedNow) toast('아직 사용 시간이 아니에요', 'bad'); },
  'staff-unlock': async el => { if (await staffCall('unlock', { id: el.dataset.id }, '잠김을 풀었어요')) renderStaff(); },
  'staff-role': async el => {
    const has = (el.dataset.perms || '').split(',').filter(Boolean);
    const pick = await permModal(el.dataset.ini, el.dataset.role || 'tech', has, { roles: ['tech', 'staff', 'admin'], title: `<b>${esc(el.dataset.ini)}</b>님 종류 바꾸기` });
    if (!pick) return;
    if (pick.role === 'admin' && el.dataset.role !== 'admin' && !await ask(`${esc(el.dataset.ini)}님을 관리자로 바꿀까요?`, { ok: '바꾸기', sub: '관리자는 기록을 지우고 직원을 관리할 수 있어요.' })) return;
    if (await staffCall('set_role', { id: el.dataset.id, ...pick }, `${ROLE_NAME[pick.role]}(으)로 바꿨어요`)) renderStaff();
  },
  'staff-active': async el => {
    const on = el.dataset.on === '1';
    if (!await ask(on ? `${esc(el.dataset.ini)}님이 다시 쓸 수 있게 할까요?` : `${esc(el.dataset.ini)}님 계정을 막을까요?`, { ok: on ? '다시 쓰게 하기' : '막기', danger: !on, sub: on ? '' : '그 계정으로 로그인한 모든 기기에서 바로 못 써요. 쓴 기록은 그대로 남아요.' })) return;
    if (await staffCall('set_active', { id: el.dataset.id, active: on }, on ? '다시 쓸 수 있어요' : '막았어요')) renderStaff();
  },
  logout: async () => {
    const pend = await Cloud.pendingCount();
    if (!await ask('로그아웃할까요?', { ok: '로그아웃', sub: pend ? `<b class="danger-text">아직 서버에 못 보낸 기록이 ${pend}건 있어요.</b> 인터넷이 연결된 곳에서 로그아웃해 주세요.` : '이 기기에 저장된 사본도 지워요. 기록은 서버에 그대로 있어요.' })) return;
    await Cloud.logEvent('logout');
    await logoutLocal();
  },
  me: () => go('#/me'),
  'item-log': async el => {
    const id = el.dataset.id;
    const m = modal(`<h3>변경 이력</h3><div id="item-log" class="act-list"><div class="empty">불러오는 중이에요…</div></div>
      <div class="modal-btns"><button class="btn btn-primary" data-close="">닫기</button></div>`, { sheet: true });
    let rows = [];
    try { rows = await Cloud.getActivity({ target: id, limit: 200 }); } catch (e) {
      $('#item-log').innerHTML = `<div class="empty">${esc(actErr(e))}</div>`; return;
    }
    $('#item-log').innerHTML = rows.length ? rows.map(r => actRow(r, true)).join('')
      : `<div class="empty">이력이 없어요.<br><small>활동 기록 기능이 생기기 전의 일은 남아 있지 않아요.</small></div>`;
    return m;
  },
  'act-day': el => { const d = new Date((state.actDate || today()) + 'T12:00:00'); d.setDate(d.getDate() + Number(el.dataset.d)); go('#/activity/' + ymd(d)); },
  'me-period': el => { state.mePeriod = el.dataset.k; renderMe(); },
  'team-period': el => { state.teamPeriod = el.dataset.k; renderTeam(); },
  'col-tip': el => {
    const box = el.closest('.card') || document;
    $$('.col.on', box).forEach(c => c.classList.remove('on'));
    el.classList.add('on');
    const r = $('.chart-readout', el.closest('.colchart').parentElement) || $('.chart-readout', box);
    if (r) r.textContent = el.dataset.tip;
  },
  'go-todo': () => { state.filters = { in: 'all', todo: 'all' }; state.batch = 'all'; state.inDate = 'all'; state.query = ''; go('#/todo'); },
  'open-ship': el => go('#/shipitem/' + el.dataset.id),
  'cost-pick': async el => {
    const it = state.items.find(x => x.id === el.dataset.id);
    if (!it || it.happyCall || !can('happy')) return;
    it.costType = el.dataset.k;
    await saveItem(it);
    $('#cost-seg').innerHTML = costSeg(it);
  },
  happy: async el => {
    const it = state.items.find(x => x.id === el.dataset.id);
    if (!it || it.status !== 'done') return;
    if (!can('happy')) return toast('해피콜 권한이 없어요', 'bad');
    if (!it.costType) {
      toast('수리비 무상 · 유상을 먼저 골라 주세요', 'bad');
      const sec = $('#sec-cost');
      sec.scrollIntoView({ behavior: 'smooth', block: 'center' });
      sec.classList.remove('flash'); void sec.offsetWidth; sec.classList.add('flash');
      return;
    }
    if (!await ask('해피콜을 끝냈나요?', { ok: '네, 해피콜 완료', sub: `<b>${esc(it.name)}</b> · ${esc(it.model)} · 수리비 <b>${costName(it)}</b><br>${it.costType === 'paid' ? '출고 탭 <b>입금 대기</b>로 넘어가요.' : '출고 탭으로 넘어가요.'}` })) return;
    Object.assign(it, { happyCall: true, happyCallAt: new Date().toISOString(), happyCallBy: Settings.data.tech });
    await saveItem(it);
    toast(it.costType === 'paid' ? '📞 해피콜 완료 · 입금 대기로 넘어갔어요' : '📞 해피콜 완료 · 출고로 넘어갔어요', 'ok');
    route();
  },
  'happy-undo': async el => {
    const it = state.items.find(x => x.id === el.dataset.id);
    if (!it || it.shipped || !can('happy')) return;
    if (it.paid && !can('pay')) return toast('입금 확인이 끝난 제품이라 입금 확인 권한이 있는 사람만 취소할 수 있어요', 'bad');
    if (!await ask('해피콜 완료를 취소할까요?', { ok: '취소하기', danger: true, sub: `출고 탭에서 빠지고 수리 완료에만 남아요.${it.paid ? '<br><b>입금 확인 기록도 함께 지워져요.</b>' : ''}` })) return;
    Object.assign(it, { happyCall: false, happyCallAt: '', happyCallBy: '', paid: false, paidAt: '', paidBy: '' });
    await saveItem(it);
    toast('해피콜 완료를 취소했어요');
    route();
  },
  'intake-save': async () => { if (saveTimer) await flush(); toast('입고 정보를 저장했어요', 'ok'); go(backTarget || '#/in'); },
  'in-all': () => { state.inDate = 'all'; renderList('in'); },
  'ship-chip': el => { state.shipChip = el.dataset.k; state.shipAll = false; state.query = ''; renderShipList(); },
  'ship-more': () => { state.shipAll = true; renderShipCards(); },
  pay: async el => {
    const it = state.items.find(x => x.id === el.dataset.id);
    if (!it || !afterHappy(it) || !needsPay(it)) return;
    if (!can('pay')) return toast('입금 확인 권한이 없어요. 관리자에게 부탁해 주세요.', 'bad');
    if (!await ask('입금을 확인했나요?', { ok: '네, 입금 확인', sub: `<b>${esc(it.name)}</b> · ${esc(it.model)} · 수리비 <b>유상</b><br>확인하면 바로 <b>오늘 출고</b>로 넘어가요.` })) return;
    Object.assign(it, { paid: true, paidAt: new Date().toISOString(), paidBy: Settings.data.tech });
    await saveItem(it);
    toast('💳 입금 확인 · 오늘 출고로 넘어갔어요', 'ok');
    location.replace('#/ship');
  },
  'pay-undo': async el => {
    const it = state.items.find(x => x.id === el.dataset.id);
    if (!it || it.shipped || !it.paid || !can('pay') || !await ask('입금 확인을 취소할까요?', { ok: '취소하기', danger: true, sub: '다시 <b>입금 대기</b>로 돌아가요.' })) return;
    Object.assign(it, { paid: false, paidAt: '', paidBy: '' });
    await saveItem(it);
    toast('입금 확인을 취소했어요');
    route();
  },
  ship: async el => {
    const it = state.items.find(x => x.id === el.dataset.id);
    if (!it) return;
    if (!it.happyCall) return toast('먼저 수리 완료에서 해피콜 완료를 눌러 주세요', 'bad');
    if (needsPay(it)) return toast('유상 수리는 입금 확인을 먼저 해 주세요', 'bad');
    if (!can('ship')) return toast('출고 완료 권한이 없어요', 'bad');
    Object.assign(it, { shipped: true, shipDate: today(), shippedAt: new Date().toISOString(), shippedBy: Settings.data.tech });
    await saveItem(it);
    toast(`📦 ${it.name || ''} 출고했어요`, 'ok');
    location.replace('#/ship');
  },
  unship: async el => {
    const it = state.items.find(x => x.id === el.dataset.id);
    if (!it || !can('ship') || !await ask('출고를 취소할까요?', { ok: '출고 취소', danger: true, sub: '다시 <b>오늘 출고</b>로 돌아가요.' })) return;
    Object.assign(it, { shipped: false, shipDate: '', shippedAt: '', shippedBy: '' });
    await saveItem(it);
    toast('출고를 취소했어요');
    route();
  },
  acc: el => {
    const v = el.dataset.v;
    cur.accessories = cur.accessories.includes(v) ? cur.accessories.filter(x => x !== v) : [...cur.accessories, v];
    if (cur.accessories.length && cur.noAcc) { cur.noAcc = false; $('#f-noacc').checked = false; $('#chips-acc').classList.remove('is-off'); }
    el.classList.toggle('on');
    el.setAttribute('aria-pressed', cur.accessories.includes(v));
    touch();
  },
  'part-pick': el => {
    const v = el.dataset.v;
    const i = cur.parts.findIndex(p => !p.custom && p.name === v);
    if (i < 0) cur.parts.push({ name: v, qty: 1, used: false });
    else if (!cur.parts[i].used) cur.parts[i].used = true;
    else cur.parts.splice(i, 1);
    renderParts();
    touch();
  },
  'model-new': async () => {
    const v = await askText('새 모델명을 써 주세요', { placeholder: '예: WM-T21A', ok: '다음' });
    if (v) go('#/model/' + encodeURIComponent(v));
  },
  'model-add': async el => {
    const kind = el.dataset.kind;
    const v = await askText(kind === 'parts' ? '교체 부품 이름' : '부속품 이름', { placeholder: '여러 개는 쉼표(,)로 나눠 쓰세요', ok: '추가' });
    if (!v) return;
    const add = v.split(/[,，\n]/).map(x => x.trim()).filter(x => x && !modelDraft[kind].includes(x));
    if (!add.length) return toast('이미 들어 있어요');
    modelDraft[kind].push(...add);
    if (!modelExact(modelDraft.model)) Settings.data.models.push(modelDraft);
    saveModels();
    renderModelLists();
    toast(`${add.length}개 추가했어요`, 'ok');
  },
  'model-rm': el => {
    modelDraft[el.dataset.kind].splice(+el.dataset.i, 1);
    saveModels();
    renderModelLists();
  },
  'model-del': async () => {
    if (!can('models')) return;
    if (!await ask(`“${esc(modelDraft.model)}” 모델을 지울까요?`, { ok: '지우기', danger: true, sub: '이미 쓴 수리 기록은 그대로 남아요.' })) return;
    Settings.data.models = Settings.data.models.filter(m => m !== modelDraft);
    saveModels();
    toast('지웠어요');
    location.replace('#/models');
  },
  pdf: el => {
    const it = state.items.find(x => x.id === el.dataset.id);
    if (!it) return;
    downloadPDF([it], `수리내역서_${it.name}_${it.model}_${it.repairDate || today()}.pdf`);
    Cloud.logEvent('export_pdf', { count: 1, item: [it.name, it.model].filter(Boolean).join(' · ') });
  },
  'pdf-many': el => {
    const date = el.dataset.date;
    const list = state.items.filter(it => it.status !== 'wait' && it.repairDate === date).sort((a, b) => (a.doneAt || '').localeCompare(b.doneAt || ''));
    if (!list.length) return;
    downloadPDF(list, `수리내역서_${date}_${list.length}장.pdf`);
    Cloud.logEvent('export_pdf', { count: list.length, date });
  },
  filter: el => { state.filters[el.dataset.kind] = el.dataset.f; renderCards(el.dataset.kind); },
  result: el => { cur.result = el.dataset.k; renderResults(); touch(); },
  'repair-count': el => { cur.repairCount = cur.repairCount === el.dataset.k ? '' : el.dataset.k; renderCountFault(); touch(); },
  fault: el => { cur.fault = cur.fault === el.dataset.k ? '' : el.dataset.k; renderCountFault(); touch(); },
  chip: el => {
    const f = el.dataset.field, v = el.dataset.v;
    cur[f] = cur[f].includes(v) ? cur[f].filter(x => x !== v) : [...cur[f], v];
    el.classList.toggle('on');
    el.setAttribute('aria-pressed', cur[f].includes(v));
    touch();
  },
  'chip-add': async el => {
    const f = el.dataset.field;
    const v = await askText(f === 'causes' ? '고장 원인을 써 주세요' : '수리 내용을 써 주세요', { placeholder: f === 'causes' ? '예: 배수 펌프 막힘' : '예: 배수 펌프 교체' });
    if (!v) return;
    if (!cur[f].includes(v)) cur[f].push(v);
    renderChips(f);
    touch();
  },
  'add-part': () => {
    cur.parts.push({ name: '', qty: 1, custom: true, used: false });
    renderParts();
    touch();
    const inputs = $$('#parts input');
    inputs[inputs.length - 1].focus();
  },
  'part-used': el => {
    const p = cur.parts[+el.dataset.i];
    if (!p) return;
    p.used = !p.used;
    renderParts();
    touch();
  },
  // −를 1개일 때 누르면 그 부품을 지움
  qty: el => {
    const i = +el.dataset.i;
    const p = cur.parts[i];
    p.qty += +el.dataset.d;
    if (p.qty < 1) cur.parts.splice(i, 1);
    renderParts();
    touch();
  },
  'add-photo': async () => {
    const file = await pickFile('file-photo');
    if (!file || !cur) return;
    try {
      const blob = await shrink(file);
      const pid = uid();
      await DB.photos.put({ id: pid, itemId: cur.id, blob });
      try { await Cloud.uploadPhoto(pid, blob); }
      catch (e) { if (!Cloud.isNetErr(e)) throw new Error('사진을 서버에 올리지 못했어요.'); await DB.outbox.put({ id: pid, kind: 'photo', at: Date.now() }); }
      cur.photos.push(pid);
      renderPhotos();
      touch();
    } catch (e) { toast(e.message || '사진을 넣지 못했어요', 'bad'); }
  },
  'del-photo': async el => {
    if (!await ask('이 사진을 지울까요?', { ok: '지우기', danger: true })) return;
    const pid = el.dataset.pid;
    cur.photos = cur.photos.filter(x => x !== pid);
    await DB.photos.remove(pid);
    Cloud.removePhotos([pid]);
    renderPhotos();
    touch();
  },
  'view-photo': el => modal(`<img class="photo-full" src="${el.src}" alt=""><div class="modal-btns"><button class="btn btn-primary" data-close="">닫기</button></div>`),
  complete,
  'delete-item': async () => {
    if (!can('delete')) return;
    if (!await ask(`<b>${esc(cur.name)}</b> · ${esc(cur.model)}<br>이 제품을 목록에서 지울까요?`, { ok: '지우기', danger: true, sub: '작성한 수리 기록도 함께 지워져요.' })) return;
    const id = cur.id;
    clearTimeout(saveTimer); saveTimer = null;
    cur = null;
    await deleteItems([id]);
    toast('지웠어요');
    go('#/in');
  },
  export: () => can('export') && exportExcel(),
  backup: () => can('backup') && backup(),
  restore,
  font: el => { Settings.set('fontSize', el.dataset.k); renderMore(); },
  'del-batch': async el => {
    if (!can('delete')) return;
    const b = batchOf(el.dataset.id);
    const its = state.items.filter(x => x.batchId === b.id);
    const done = its.filter(x => x.status !== 'wait').length;
    if (!await ask(`“${esc(b.label)}” ${its.length}건을 지울까요?`, { ok: '지우기', danger: true, sub: done ? `<b class="danger-text">작성한 수리 기록 ${done}건도 함께 지워져요.</b> 먼저 엑셀로 저장해 두세요.` : '' })) return;
    await Cloud.deleteBatch(b.id);
    await deleteItems(its.map(x => x.id), { server: false });
    Cloud.removePhotos(its.flatMap(x => x.photos || []));
    await DB.batches.remove(b.id);
    state.batches = state.batches.filter(x => x.id !== b.id);
    toast('지웠어요');
    renderMore();
  },
  wipe: async () => {
    if (!Settings.data.admin) return;
    if (!await ask('모든 기록을 지울까요?', { ok: '다 지우기', danger: true, sub: '모든 직원의 화면에서 사라져요. 되돌릴 수 없어요. 먼저 엑셀로 저장해 두세요.' })) return;
    if (!await ask('정말 지울까요? 한 번 더 확인해요.', { ok: '네, 다 지울게요', danger: true })) return;
    for (const b of state.batches) await Cloud.deleteBatch(b.id);
    const rest = state.items.map(x => x.id);
    if (rest.length) await Cloud.deleteItems(rest);
    Cloud.removePhotos(state.items.flatMap(x => x.photos || []));
    await Promise.all([DB.items.clear(), DB.batches.clear(), DB.photos.clear(), DB.outbox.clear()]);
    state.items = []; state.batches = [];
    updateCounts();
    toast('모두 지웠어요');
    go('#/in');
  },
};

document.addEventListener('click', e => {
  const el = e.target.closest('[data-act]');
  if (!el || el.disabled) return;
  const fn = actions[el.dataset.act];
  if (!fn) return;
  e.preventDefault();
  Promise.resolve(fn(el)).catch(err => { console.error(err); toast('문제가 생겼어요. 다시 해 주세요.', 'bad'); });
});

// 작성 화면 글자 입력 → 자동 저장
document.addEventListener('input', e => {
  if (!cur) return;
  const t = e.target;
  if (t.dataset.field) {
    let v = t.value;
    if (t.dataset.field === 'serial') {
      v = v.replace(/\D/g, '').slice(0, 4);
      if (t.value !== v) { const p = t.selectionStart; t.value = v; try { t.setSelectionRange(p, p); } catch {} }
      cur.serial = v;
      renderSerialCheck();
    } else cur[t.dataset.field] = v;
    touch();
  } else if (t.dataset.part != null) {
    cur.parts[+t.dataset.part].name = t.value;
    touch();
  }
});

// 화면을 바꾼 뒤에 띄울 알림 (화면이 바뀌면 열린 창이 닫히므로)
let pendingNotice = null;
async function routeAndNotice() {
  await route();
  if (pendingNotice) { const n = pendingNotice; pendingNotice = null; n(); }
}
window.addEventListener('hashchange', routeAndNotice);
// 앱을 닫거나 다른 앱으로 갈 때 바로 저장
document.addEventListener('visibilitychange', () => { if (document.hidden && saveTimer) flush(); });
window.addEventListener('pagehide', () => { if (saveTimer) flush(); });

async function loadAll() {
  const [items, batches] = await Promise.all([DB.items.all(), DB.batches.all()]);
  state.items = items.map(normItem);
  state.batches = batches;
  updateCounts();
}

const listKind = () => { const p = (location.hash.slice(2) || 'in').split(/[/?]/)[0]; return ['in', 'todo', 'done'].includes(p) ? p : 'in'; };

// 서버에서 바뀐 것 받기
let syncing = null;
function syncNow() {
  if (syncing) return syncing;
  syncing = (async () => {
    try {
      // 막힌 계정이면 바로 로그아웃
      const st = await Cloud.refreshMe();
      if (!st) {
        loginMsg = '사용이 막혔거나 없는 계정이에요. 관리자에게 물어봐 주세요.';
        logoutLocal(true);
        return null;
      }
      $('#me-ini').textContent = Settings.data.tech;
      // 사용 시간이 아니면 잠금 화면 (로그아웃은 아님)
      if (!st.can_use) { setLock(true); return null; }
      const wasLocked = lockedNow;
      setLock(false);
      const r = await Cloud.pull(state);
      state.items = state.items.map(normItem);
      if (r.models && !sameModels(r.models)) Settings.set('models', r.models);
      updateCounts();
      await Cloud.flushOutbox(state);
      if (wasLocked) setTimeout(route, 0);
      return r;
    } catch (e) {
      if (!Cloud.isNetErr(e)) console.error(e);
      setNet({ online: false });
      // 인터넷이 없으면 이 기기에 저장된 시간표로 판단
      if (Cloud.me) setLock(!localOpen());
      return null;
    } finally { syncing = null; }
  })();
  return syncing;
}
const sameModels = m => JSON.stringify(m) === JSON.stringify(Settings.data.models);

// 다른 직원이 바꾼 내용을 화면에 반영
let refreshTimer = null;
function refreshView(changedId) {
  updateCounts();
  clearTimeout(refreshTimer);
  refreshTimer = setTimeout(() => {
    const page = (location.hash.slice(2) || 'in').split(/[/?]/)[0];
    const id = (location.hash.split('/')[2] || '').split('?')[0];
    // 목록 화면: 카드가 있으면 카드만 새로, 없으면(불러오는 중 · 빈 화면) 화면 전체를 다시 그림
    if (['in', 'todo', 'done'].includes(page)) { if ($('#cards')) renderCards(page); else if (!$('.modal-wrap')) route(); }
    else if (page === 'ship') { if ($('#cards')) renderShipCards(); else if (!$('.modal-wrap')) route(); }
    else if (['more', 'me', 'team', 'staff'].includes(page)) route();
    else if (['report', 'shipitem'].includes(page) && (!changedId || changedId === id)) route();
  }, 250);
}

function setNet({ online, pending } = {}) {
  const el = $('#net');
  if (!el) return;
  const off = online === false;
  el.hidden = !off && !pending;
  el.className = 'net ' + (off ? 'off' : 'wait');
  el.textContent = off ? `📡 인터넷 연결이 끊겼어요${pending ? ` · 저장 대기 ${pending}건` : ''} · 연결되면 저장돼요` : pending ? `⏳ 서버에 보내는 중 ${pending}건` : '';
}

Cloud.hooks.cur = () => cur;
Cloud.on('status', setNet);
// 하단 '입고' 탭을 다시 누르면 고른 날짜를 풀고 모든 날짜를 보여 줌
document.addEventListener('click', e => { if (e.target.closest('#tabbar a[data-tab=in]')) state.inDate = 'all'; }, true);

Cloud.on('change', ev => {
  if (ev.type === 'resync') { syncNow().then(() => refreshView()); return; }
  if (ev.type === 'setting') {
    if (ev.key === 'models' && !sameModels(ev.value)) { Settings.set('models', ev.value); if (/^#\/models?\b/.test(location.hash) && !$('.modal-wrap')) route(); }
    return;
  }
  if (ev.type === 'deleted' && cur && cur.id === ev.id) {
    clearTimeout(saveTimer); saveTimer = null; cur = null;
    pendingNotice = () => tell('이 제품은 지워졌어요.', ev.by ? `${esc(ev.by)}님이 지웠어요. 쓰던 내용은 저장되지 않았어요.` : '관리자가 지운 제품이에요. 쓰던 내용은 저장되지 않았어요.');
    const back = backTarget || '#/in';
    if (location.hash === back) routeAndNotice(); else go(back);
    return;
  }
  if (ev.type === 'item' && cur && cur.id === ev.id && /^#\/item\//.test(location.hash)) {
    if (saveTimer) return;   // 내가 쓰는 중이면 저장할 때 합침
    toast(`${ev.by || '다른 분'}님이 고친 내용을 불러왔어요`);
    route();
    return;
  }
  refreshView(ev.id);
});
Cloud.on('conflict', ({ id, by, lost }) => {
  if (!cur || cur.id !== id) return;
  const fresh = state.items.find(x => x.id === id);
  if (!fresh) return;
  const show = () => {
  if (lost.length) {
    const names = { serial: '시리얼', noSerial: '시리얼', mfg: '제조년월', accessories: '부속품', noAcc: '부속품', result: '처리 결과', causes: '고장 원인', actions: '수리 내용', actionNote: '상세 내용', parts: '교체 부품', repairCount: '수리 횟수', fault: '고객 과실', photos: '사진', memo: '메모', status: '진행 상태', costType: '수리비', happyCall: '해피콜', happyCallAt: '해피콜', happyCallBy: '해피콜', paid: '입금 확인', paidAt: '입금 확인', paidBy: '입금 확인', shipped: '출고', shipDate: '출고', shippedAt: '출고' };
    const list = [...new Set(lost.map(k => names[k] || k))].join(', ');
    tell(`${esc(by || '다른 분')}님이 같은 칸을 먼저 고쳤어요`, `<b>${esc(list)}</b> 칸은 ${esc(by || '다른 분')}님 내용으로 바뀌었어요. 다른 칸은 내 내용과 합쳤어요.`);
  } else toast(`${by || '다른 분'}님 수정 내용과 합쳤어요`);
  };
  if (/^#\/item\//.test(location.hash) && !saveTimer) { pendingNotice = show; routeAndNotice(); } else show();
});
Cloud.on('closed', () => syncNow());

// ───────── 사용 시간 잠금 화면 ─────────
let lockedNow = false;
function setLock(on) {
  const el = $('#lock');
  if (!el) return;
  const fresh = on && !lockedNow;
  if (fresh && saveTimer) flush();   // 쓰던 내용은 이 기기에 저장해 두고 열리면 올림
  lockedNow = on;
  document.body.classList.toggle('closed', on);
  el.hidden = !on;
  if (!on) { el.innerHTML = ''; return; }
  const t = serverNow(), k = kst(t), hol = holidayOn(k.date), nx = nextOpen(t);
  el.innerHTML = `
    <div class="lock-box" role="alertdialog" aria-labelledby="lock-t">
      <div class="lock-ico" aria-hidden="true">🔒</div>
      <h2 id="lock-t">지금은 앱을 쓸 수 없는 시간이에요</h2>
      <p class="lock-hours">사용 시간<br><b>${esc(hoursText())}</b><br><small>주말 · 공휴일은 쉬어요</small></p>
      ${hol ? `<p class="lock-sub">오늘은 <b>${esc(hol.name || '휴일')}</b>이에요.</p>` : ''}
      ${nx ? `<p class="lock-next">다음에 열리는 때<br><b>${fmtKst(nx)}</b></p>` : ''}
      <p class="lock-sub">쓰던 기록은 이 기기에 저장돼 있다가, 열리면 자동으로 서버에 올라가요.<br>급한 일이면 관리자에게 시간을 열어 달라고 해 주세요.</p>
      <button class="btn btn-primary btn-lg btn-block" data-act="lock-retry">다시 확인하기</button>
      <button class="btn btn-ghost btn-lg btn-block" data-act="logout">다른 계정으로 로그인</button>
    </div>`;
  if (fresh) closeAllModals();
}
// 30초마다: 시간이 지나 닫히거나 열렸는지 확인. 잠겨 있을 땐 1분마다 서버에 물어봄 (관리자가 시간을 열었을 수 있음)
setInterval(() => {
  if (!Cloud.me || document.hidden) return;
  const age = Date.now() - (Cloud.status?.fetchedAt || 0);
  if (localOpen() === lockedNow || age > (lockedNow ? 60e3 : 5 * 60e3)) syncNow().then(r => r?.changed && refreshView());
  else if (lockedNow) setLock(true);   // 다음에 열리는 때 글자 새로 고침
}, 30e3);

Cloud.on('signedOut', () => { loginMsg = '로그인이 풀렸어요. 다시 로그인해 주세요.'; logoutLocal(true); });

async function logoutLocal(silent) {
  clearTimeout(saveTimer); saveTimer = null; cur = null;
  setLock(false);
  await Cloud.signOut();
  await Promise.all([DB.items.clear(), DB.batches.clear(), DB.photos.clear(), DB.outbox.clear()]).catch(() => {});
  state.items = []; state.batches = [];
  updateCounts();
  if (!silent) toast('로그아웃했어요');
  location.hash = '#/in';
  route();
}

// 로그인한 뒤: 사본을 먼저 보여 주고, 서버에서 최신 내용을 받아 바꿈
async function startSession(fresh) {
  await loadAll();
  state.loading = true;
  route();
  const r = await syncNow();
  state.loading = false;
  if (!Cloud.me) return;
  Cloud.start(state);
  refreshView();
  if (r && fresh) await offerLegacyUpload();
}

// 서버를 쓰기 전에 이 기기에만 저장했던 기록 → 서버에 올릴지 물어봄
async function offerLegacyUpload() {
  const sampleB = new Set(state.batches.filter(b => b.sample && !b._v).map(b => b.id));
  const legacy = state.items.filter(x => !x._v && !sampleB.has(x.batchId));
  // 연습용 예시는 올리지 않고 지움
  const sampleItems = state.items.filter(x => !x._v && sampleB.has(x.batchId)).map(x => x.id);
  if (sampleItems.length) { await deleteItems(sampleItems, { server: false }); state.batches = state.batches.filter(b => !sampleB.has(b.id)); for (const id of sampleB) await DB.batches.remove(id); }
  if (!legacy.length) return refreshView();
  const pend = new Set((await DB.outbox.all()).map(o => o.id));
  const todo = legacy.filter(x => !pend.has(x.id));
  if (!todo.length) return;
  // 서버에 이미 같은 고객·모델·증상이 있으면 (다른 기기에서 같은 엑셀을 불러온 것) 빼고 올림
  const serverKeys = new Set(state.items.filter(x => x._v).map(dupKey));
  const fresh = todo.filter(x => !serverKeys.has(dupKey(x)));
  const dup = todo.length - fresh.length;
  const ok = await ask(`이 기기에만 있던 기록 ${todo.length}건이 있어요`, {
    sub: `서버에 올려야 다른 직원도 볼 수 있어요.${dup ? `<br>그중 <b>${dup}건</b>은 서버에 이미 같은 제품이 있어서 빼고 올려요.` : ''}`,
    ok: `${fresh.length}건 올리기`, cancel: '나중에',
  });
  if (!ok) return;
  try {
    const bIds = new Set(fresh.map(x => x.batchId));
    for (const b of state.batches.filter(b => bIds.has(b.id) && !b._v)) await Cloud.saveBatch(b);
    let n = 0;
    for (let i = 0; i < fresh.length; i += 500) n += (await Cloud.insertItems(fresh.slice(i, i + 500))).length;
    for (const pid of fresh.flatMap(x => x.photos || [])) {
      const p = await DB.photos.get(pid);
      if (p) await Cloud.uploadPhoto(pid, p.blob).catch(() => DB.outbox.put({ id: pid, kind: 'photo', at: Date.now() }));
    }
    // 서버에 이미 있던 같은 제품의 사본은 이 기기에서 지움
    const dupIds = todo.filter(x => serverKeys.has(dupKey(x))).map(x => x.id);
    if (dupIds.length) await deleteItems(dupIds, { server: false });
    localStorage.removeItem('as-sync');
    await syncNow();
    toast(`${n}건을 서버에 올렸어요`, 'ok');
    refreshView();
  } catch (e) {
    console.error(e);
    tell('서버에 올리지 못했어요.', esc(e.message || '') + '<br>설정 화면에서 다시 로그인하면 또 물어봐요.');
  }
}

window.addEventListener('online', () => { if (Cloud.me) syncNow().then(() => refreshView()); });
// 앱으로 돌아오면 그 사이 바뀐 것 받기
document.addEventListener('visibilitychange', () => { if (!document.hidden && Cloud.me) syncNow().then(r => r?.changed && refreshView()); });

(async function boot() {
  Settings.load();
  if ('serviceWorker' in navigator && location.protocol !== 'file:') navigator.serviceWorker.register('sw.js').catch(() => {});
  if (!(await Cloud.hasSession())) {
    // 예전 기기 데이터는 로그인 뒤 올릴 수 있게 남겨 둠
    try { await loadAll(); } catch {}
    return route();
  }
  try { await startSession(false); } catch (e) {
    console.error(e);
    $('#view').innerHTML = `<div class="empty">저장 공간을 열 수 없어요. 사생활 보호(시크릿) 모드라면 일반 모드로 열어 주세요.</div>`;
  }
})();
