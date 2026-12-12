'use strict';
// ───────────────────────── 기본 도구 ─────────────────────────
const $ = (s, r = document) => r.querySelector(s);
const $$ = (s, r = document) => [...r.querySelectorAll(s)];
const esc = s => String(s ?? '').replace(/[&<>"']/g, c => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[c]));
const uid = () => Date.now().toString(36) + Math.random().toString(36).slice(2, 8);
const pad = n => String(n).padStart(2, '0');
const ymd = d => `${d.getFullYear()}-${pad(d.getMonth() + 1)}-${pad(d.getDate())}`;
const today = () => ymd(new Date());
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
    document.documentElement.dataset.fs = this.data.fontSize;
  },
  set(k, v) {
    this.data[k] = v;
    localStorage.setItem('as-settings', JSON.stringify(this.data));
    if (k === 'fontSize') document.documentElement.dataset.fs = v;
  },
};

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
const saveModels = () => Settings.set('models', Settings.data.models);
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
  filters: { in: 'all', todo: 'all' },
  pendingImport: null,
};

function touched(it) {
  return !!(it.serial || it.noSerial || it.mfg || it.result || it.causes?.length || it.actions?.length || it.actionNote ||
    it.parts?.length || it.memo || it.photos?.length || it.accessories?.length);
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
    result: '', causes: [], actions: [], actionNote: '', parts: [], costType: '', cost: 0,
    memo: '', tech: '', repairDate: '', photos: [],
    status: 'wait', createdAt: now, updatedAt: now, doneAt: '',
    happyCall: false, happyCallAt: '', happyCallBy: '',
    shipped: false, shipDate: '', shippedAt: '',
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

async function saveItem(it) {
  it.updatedAt = new Date().toISOString();
  const i = state.items.findIndex(x => x.id === it.id);
  if (i >= 0) state.items[i] = it; else state.items.push(it);
  await DB.items.put(it);
  updateCounts();
}

function sortItems(list) {
  const bOrder = new Map(state.batches.map(b => [b.id, b.importedAt]));
  return list.sort((a, b) => (bOrder.get(a.batchId) || '').localeCompare(bOrder.get(b.batchId) || '') || a.seq - b.seq);
}
// 긴급 건은 맨 위로 (sort는 순서를 유지하므로 나머지 순서는 그대로)
const urgentFirst = list => list.sort((a, b) => (b.urgent ? 1 : 0) - (a.urgent ? 1 : 0));
// 수리 완료 → [해피콜 완료]를 눌러야 출고로 넘어감
const shipWaiting = () => state.items.filter(it => it.status === 'done' && it.happyCall && !it.shipped);
const stageLabel = it => (it.shipped ? '출고 완료' : STAGES[stage(it)].label);

function updateCounts() {
  let inn = 0, todo = 0, done = 0;
  for (const it of state.items) { const t = tabOf(it); if (t === 'in') inn++; else if (t === 'todo') todo++; else done++; }
  $('#cnt-in').textContent = inn || '';
  $('#cnt-todo').textContent = todo || '';
  $('#cnt-done').textContent = done || '';
  $('#cnt-ship').textContent = shipWaiting().length || '';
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
  $('#btn-me').hidden = !tab || !Settings.data.tech;
  $('#me-ini').textContent = Settings.data.tech;
  if (!Settings.data.tech) return renderSetup();
  try {
    switch (page) {
      case 'done': return await renderList('done');
      case 'todo': return await renderList('todo');
      case 'more': return await renderMore();
      case 'ship': return await renderShipList();
      case 'shipitem': return await renderShip(id);
      case 'models': return await renderModels();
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
function renderSetup() {
  $('#tabbar').hidden = true;
  document.body.classList.remove('with-tabbar');
  setTitle('처음 시작');
  $('#view').innerHTML = `
    <form class="page" id="setup-form" autocomplete="off">
      <div class="welcome">
        <div class="welcome-icon">👋</div>
        <h2>내 이니셜을 넣어 주세요</h2>
        <p>수리 기록의 <b>담당 기사</b>로 자동으로 들어가요.<br>한 번 정하면 관리자만 바꿀 수 있어요.</p>
      </div>
      <section class="card">
        <label class="label" for="setup-ini">내 이니셜 <em class="req">필수</em></label>
        <input class="input input-serial" id="setup-ini" maxlength="6" autocapitalize="characters" spellcheck="false" placeholder="예: KJS">
      </section>
      <button class="btn btn-primary btn-xl btn-block" type="submit">시작하기</button>
    </form>`;
  $('#setup-form').addEventListener('submit', async e => {
    e.preventDefault();
    const v = normIni($('#setup-ini').value);
    if (!v) { toast('이니셜을 넣어 주세요', 'bad'); return; }
    if (!await ask(`담당 기사를 <b>${esc(v)}</b>(으)로 정할까요?`, { ok: '네, 정할게요', sub: '나중에는 관리자만 바꿀 수 있어요.' })) return;
    Settings.set('tech', v);
    toast(`${v}님, 반가워요`, 'ok');
    route();
  });
}

let backTarget = null;
function setBack(target, label = '목록') {
  backTarget = target;
  $('#btn-back').hidden = !target;
  $('#back-label').textContent = label;
  $('.topbar').classList.toggle('has-back', !!target);
}
function setTitle(t) { $('#title').textContent = t; document.title = t + ' · AS 수리내역'; }

// ───────────────────────── 목록 ─────────────────────────
function itemCard(it, act = 'open') {
  const st = stage(it);
  const b = batchOf(it.batchId);
  const res = resultOf(it.result);
  const urgent = it.urgent && !it.shipped;
  const badge = (urgent ? `<span class="badge tone-urgent">🚨 긴급</span>` : '')
    + (st === 'done' && res ? `<span class="badge tone-${res.tone}">${res.label}</span>` : `<span class="badge tone-${STAGES[st].tone}">${STAGES[st].label}</span>`)
    + (it.shipped ? `<span class="badge tone-gray">📦 출고</span>` : st === 'done' && it.happyCall ? `<span class="badge tone-accent">📞 해피콜 완료</span>` : '');
  const meta = it.shipped
    ? `<span>${shortDate(it.shipDate)} 출고${it.costType ? ' · ' + (it.costType === 'paid' ? '유상' : '무상') : ''}</span>`
    : st === 'done'
      ? `<span>${shortDate(it.repairDate)} 수리${it.tech ? ' · ' + esc(it.tech) : ''}</span>`
      : `<span>${b ? esc(b.label) : ''}${it.seq ? ` · ${it.seq}번` : ''}</span>`;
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
  if (!state.items.length) {
    main.innerHTML = `
      <div class="welcome">
        <div class="welcome-icon">📋</div>
        <h2>아직 불러온 입고리스트가 없어요</h2>
        <p>물류팀에서 받은 <b>엑셀 파일</b>을 불러오면<br>제품 목록이 여기에 나와요.</p>
        <button class="btn btn-primary btn-xl" data-act="import">엑셀 입고리스트 불러오기</button>
        <button class="btn btn-ghost btn-xl" data-act="add">한 건 직접 입력하기</button>
        <button class="btn btn-link" data-act="sample">연습용 예시로 먼저 해보기</button>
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
          ${doneDates.map(d => `<option value="${d.date}" ${state.doneDate === d.date ? 'selected' : ''}>${d.date ? korDate(d.date) : '날짜 없음'} (${d.n}건)</option>`).join('')}
        </select>` : '') : batches.length > 1 ? `
        <select id="batch-sel" class="select" aria-label="입고 묶음">
          <option value="all">모든 입고 (${batches.length}개 묶음)</option>
          ${batches.map(b => `<option value="${b.id}" ${state.batch === b.id ? 'selected' : ''}>${esc(b.label)}</option>`).join('')}
        </select>` : ''}
      ${kind !== 'done' ? `<div class="filters" id="filters"></div>` : ''}
    </div>
    ${kind === 'in' ? `<p class="hint tab-hint">시리얼 · 제조년월 · 함께 들어온 부속품을 다 넣으면 <b>수리 대기</b>로 넘어가요.</p>` : ''}
    <div id="cards" class="cards"></div>
    ${kind === 'in' ? `<div class="list-foot"><button class="btn btn-ghost" data-act="import">＋ 입고리스트 더 불러오기</button><button class="btn btn-ghost" data-act="add">＋ 한 건 직접 입력</button></div>` : ''}`;
  const q = $('#q');
  q.addEventListener('input', () => { state.query = q.value; $('[data-act=clear-q]').hidden = !q.value; renderCards(kind); });
  const bs = $('#batch-sel');
  if (bs) bs.addEventListener('change', () => { state.batch = bs.value; renderCards(kind); });
  const ds = $('#date-sel');
  if (ds) ds.addEventListener('change', () => { state.doneDate = ds.value; renderCards(kind); });
  renderCards(kind);
}

function doneDateList() {
  const m = new Map();
  state.items.forEach(it => { if (it.status === 'done') m.set(it.repairDate || '', (m.get(it.repairDate || '') || 0) + 1); });
  return [...m].map(([date, n]) => ({ date, n })).sort((a, b) => b.date.localeCompare(a.date));
}

function renderCards(kind) {
  const base = state.items.filter(it => (kind === 'done' ? it.status === 'done' && (it.repairDate || '') === state.doneDate : tabOf(it) === kind))
    .filter(it => kind === 'done' || state.batch === 'all' || it.batchId === state.batch)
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
  if (!list.length) {
    el.innerHTML = `<div class="empty">${state.query ? `“${esc(state.query)}”에 맞는 제품이 없어요.` : kind === 'done' ? '아직 수리를 끝낸 제품이 없어요.' : kind === 'in' ? '정보를 넣을 입고 제품이 없어요. 👍' : '수리 대기 제품이 없어요. 👍'}</div>`;
    return;
  }
  el.innerHTML = (kind === 'done' ? `<h3 class="group-title">${state.doneDate ? korDate(state.doneDate) : '날짜 없음'} 수리 완료 <b>${list.length}</b>건</h3>` : '')
    + list.map(it => itemCard(it)).join('');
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
          <a class="btn btn-small btn-ghost" href="#/edit/${cur.id}">접수 정보 고치기</a>
        </div>
        <dl class="kv">
          <dt>모델명</dt><dd class="strong">${esc(cur.model) || '-'}</dd>
          <dt>접수 증상</dt><dd>${esc(cur.symptom) || '-'}</dd>
          ${extras.map(([k, v]) => `<dt>${esc(k)}</dt><dd>${esc(v)}</dd>`).join('')}
          ${b ? `<dt>입고</dt><dd>${esc(b.label)}${cur.seq ? ` · ${cur.seq}번째 줄` : ''}</dd>` : ''}
        </dl>
      </section>

      <h2 class="step"><span>1</span>제품 정보</h2>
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

      <h2 class="step"><span>2</span>점검 결과</h2>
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

      ${Settings.data.admin ? `<button class="btn btn-ghost btn-block danger-text" data-act="delete-item">이 제품 목록에서 지우기 <small>관리자</small></button>` : ''}
    </div>
    <div class="bottom-bar">
      <button class="btn btn-primary btn-xl btn-block" data-act="complete">${wasDone ? '고친 내용 저장하기' : '작성 완료'}</button>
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
  renderSerialCheck(); renderMfg(); renderAcc(); renderResults(); renderChips('causes'); renderChips('actions');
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
  const now = new Date();
  let y = 2000 + yy;
  if (y > now.getFullYear()) y -= 100;  // 예: 98.05 → 1998년
  return `${y}-${pad(mm)}`;
}
function renderMfg(d = cur.mfg && cur.mfg !== 'unknown' ? mfgText(cur.mfg).replace('.', '') : '') {
  const el = $('#mfg-check');
  if (!el) return;
  $('#f-mfg').disabled = cur.mfg === 'unknown';
  if (cur.mfg === 'unknown' || !d) { el.innerHTML = ''; return; }
  if (d.length < 4) { el.innerHTML = `<p class="hint">숫자 4자리를 넣어 주세요 (지금 ${d.length}자리)</p>`; return; }
  if (!cur.mfg) { el.innerHTML = `<p class="hint danger-text">월은 01 ~ 12 사이로 넣어 주세요</p>`; return; }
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
    + `<a class="chip big add" href="${modelLink(cur.model)}">⚙ ${info ? '부속품 목록 고치기' : '설정에서 부속품 등록'}</a>`;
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
    : `<p class="hint">이 모델은 등록된 부품이 없어요. <a href="${modelLink(cur.model)}">설정에서 부품 등록하기</a></p>`;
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
  const p = await DB.photos.get(pid);
  if (!p) return '';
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
  cur.status = cur.result === 'parts' ? 'hold' : 'done';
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
const fmtWhen = iso => { if (!iso) return ''; const d = new Date(iso); return `${d.getMonth() + 1}월 ${d.getDate()}일 ${pad(d.getHours())}:${pad(d.getMinutes())}`; };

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
          ? `<div class="banner good">📞 <b>해피콜 완료</b> · ${fmtWhen(it.happyCallAt)}${it.costType ? ` · 수리비 <b>${costName(it)}</b>` : ''}<br><small>출고 탭으로 넘어갔어요.</small></div>
             <button class="btn btn-ghost btn-block" data-act="happy-undo" data-id="${it.id}">해피콜 완료 취소</button>`
          : `<section class="card happy-card" id="sec-cost">
               <div class="label">수리비 <em class="req">필수</em></div>
               <div class="seg" id="cost-seg">${costSeg(it)}</div>
               <button class="btn btn-happy btn-xl btn-block" data-act="happy" data-id="${it.id}">📞 해피콜 완료<small>누르면 출고로 넘어가요</small></button>
             </section>`) : ''}
      ${reportHTML(it, urls)}
      <div class="report-actions no-print">
        <button class="btn btn-primary btn-xl btn-block" data-act="go-todo">수리 대기 제품 →<small>${waiting ? `남은 ${waiting}건 전체 보기` : '남은 제품이 없어요'}</small></button>
        <div class="row2">
          <button class="btn btn-ghost btn-lg" data-act="pdf" data-id="${it.id}">📄 PDF 다운로드</button>
          <a class="btn btn-ghost btn-lg" href="#/item/${it.id}">✏ 수정하기</a>
        </div>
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
    const model = $('#a-model').value.trim();
    if (!model) { toast('모델명을 입력해 주세요', 'bad'); $('#a-model').focus(); return; }
    const fields = {
      name: maskName($('#a-name').value),
      phone4: $('#a-phone').value.replace(/\D/g, ''),
      model,
      symptom: $('#a-sym').value.trim(),
      urgent: ub.classList.contains('on'),
    };
    if (it) {
      await saveItem({ ...it, ...fields });
      toast('고쳤어요');
      go(`#/item/${id}`);
    } else {
      let b = state.batches.find(x => x.manual && x.date === today());
      if (!b) {
        b = { id: uid(), label: `${shortDate(today())} 직접 입력`, manual: true, date: today(), importedAt: new Date().toISOString(), fileName: '' };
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
  const rows = Excel.toItems(prep, map);
  const existing = new Set(state.items.map(dupKey));
  const fresh = rows.filter(r => !existing.has(dupKey(r)));
  const dup = rows.length - fresh.length;
  pi.fresh = fresh;
  const defLabel = `${shortDate(today())} 입고`;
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
        <label class="label" for="batch-label">이 묶음 이름</label>
        <input class="input" id="batch-label" value="${esc(pi.label || defLabel)}">
      </section>
      <button class="btn btn-primary btn-xl btn-block" data-act="do-import" ${fresh.length ? '' : 'disabled'}>${fresh.length}건 추가하기</button>
    </div>`;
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

async function doImport() {
  const pi = state.pendingImport;
  if (!pi || !pi.fresh.length) return;
  const now = new Date().toISOString();
  const b = { id: uid(), label: $('#batch-label').value.trim() || `${shortDate(today())} 입고`, fileName: pi.fileName, importedAt: now, date: today() };
  const items = pi.fresh.map((r, i) => blankItem({ ...r, batchId: b.id, seq: i + 1 }));
  await DB.batches.put(b);
  await DB.items.putMany(items);
  state.batches.push(b);
  state.items.push(...items);
  state.pendingImport = null;
  state.batch = b.id;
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
  const old = state.batches.filter(b => b.sample);
  if (old.length) {
    await deleteItems(state.items.filter(x => old.some(b => b.id === x.batchId)).map(x => x.id));
    for (const b of old) await DB.batches.remove(b.id);
    state.batches = state.batches.filter(b => !b.sample);
  }
  SAMPLE_MODELS.forEach(m => { if (!modelExact(m.model)) Settings.data.models.push(JSON.parse(JSON.stringify(m))); });
  saveModels();
  const b = { id: uid(), label: '연습용 예시', fileName: '', importedAt: new Date().toISOString(), date: today(), sample: true };
  const t = today();
  const y = ymd(new Date(Date.now() - 864e5));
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
  await DB.batches.put(b);
  await DB.items.putMany(items);
  state.batches.push(b);
  state.items.push(...items);
  state.batch = 'all'; state.filters = { in: 'all', todo: 'all' }; state.query = '';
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
  const headers = ['입고 묶음', '순번', ...extraKeys, '긴급', '고객명', '연락처', '모델명', '접수 증상', '진행 상태',
    '시리얼 번호', '제조년월', '입고 부속품', '처리 결과', '고장 원인', '수리 내용', '상세 내용', '교체 부품', '중고 부품', '수리일', '담당 기사', '메모', '사진 수', '해피콜', '출고일', '유/무상'];
  const rows = list.map(it => [
    batchOf(it.batchId)?.label || '', it.seq || '',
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
    it.repairDate, it.tech, it.memo, (it.photos || []).length || '',
    it.happyCall ? (it.happyCallAt || '').slice(0, 10) : '',
    it.shipped ? it.shipDate : '',
    it.costType === 'free' ? '무상' : it.costType === 'paid' ? '유상' : '',
  ]);
  try {
    toast('엑셀 파일을 만드는 중이에요…');
    const blob = await Excel.exportRows(headers, rows);
    saveBlob(blob, `수리결과_${today()}.xlsx`);
    toast(`${rows.length}건을 엑셀로 저장했어요`, 'ok');
  } catch (e) {
    tell('엑셀 파일을 만들지 못했어요.', esc(e.message || ''));
  }
}

// ───────────────────────── 백업 ─────────────────────────
const blobToDataURL = b => new Promise(r => { const f = new FileReader(); f.onload = () => r(f.result); f.readAsDataURL(b); });
const dataURLToBlob = async u => (await fetch(u)).blob();

async function backup() {
  toast('백업 파일을 만드는 중이에요…');
  const photos = await DB.photos.all();
  const data = {
    app: 'as-repair', version: 1, exportedAt: new Date().toISOString(),
    settings: Settings.data, batches: state.batches, items: state.items,
    photos: await Promise.all(photos.map(async p => ({ id: p.id, itemId: p.itemId, data: await blobToDataURL(p.blob) }))),
  };
  saveBlob(new Blob([JSON.stringify(data)], { type: 'application/json' }), `AS수리내역_백업_${today()}.json`);
}

async function restore() {
  const file = await pickFile('file-backup');
  if (!file) return;
  let data;
  try { data = JSON.parse(await file.text()); } catch { return tell('백업 파일이 아니에요.'); }
  if (data.app !== 'as-repair') return tell('이 앱의 백업 파일이 아니에요.');
  const ok = await ask(`백업의 ${data.items.length}건을 합칠까요?`, { sub: '같은 기록은 더 최근에 고친 쪽을 남겨요. 지금 기록은 지워지지 않아요.', ok: '합치기' });
  if (!ok) return;
  const mine = new Map(state.items.map(x => [x.id, x]));
  const items = data.items.filter(x => !mine.has(x.id) || (x.updatedAt || '') > (mine.get(x.id).updatedAt || ''));
  const batches = data.batches.filter(x => !batchOf(x.id));
  const photos = await Promise.all((data.photos || []).map(async p => ({ id: p.id, itemId: p.itemId, blob: await dataURLToBlob(p.data) })));
  await DB.batches.putMany(batches);
  await DB.items.putMany(items);
  await DB.photos.putMany(photos);
  await loadAll();
  toast(`${items.length}건을 합쳤어요`, 'ok');
  route();
}

// ───────────────────────── 엑셀 · 설정 화면 ─────────────────────────
function renderMore() {
  setTitle('엑셀 · 설정');
  const batches = [...state.batches].sort((a, b) => b.importedAt.localeCompare(a.importedAt));
  const fs = Settings.data.fontSize;
  $('#view').innerHTML = `
    <div class="page">
      <h2 class="step plain">입고리스트</h2>
      <section class="card">
        <button class="btn btn-primary btn-xl btn-block" data-act="import">📥 엑셀 입고리스트 불러오기</button>
        <p class="hint">물류팀 엑셀(.xlsx · .xls · .csv)의 <b>이름 · 연락처 · 모델명 · 증상</b> 칸을 자동으로 찾아요.</p>
        <button class="btn btn-ghost btn-lg btn-block" data-act="add">＋ 한 건 직접 입력</button>
      </section>
      ${batches.length ? `
      <section class="card">
        <div class="label">불러온 묶음</div>
        <ul class="batch-list">${batches.map(b => {
          const its = state.items.filter(x => x.batchId === b.id);
          const done = its.filter(x => x.status === 'done').length;
          return `<li><div><b>${esc(b.label)}</b><small>${done} / ${its.length}건 끝남${b.fileName ? ' · ' + esc(b.fileName) : ''}</small></div>
            ${Settings.data.admin ? `<button class="btn btn-small btn-ghost danger-text" data-act="del-batch" data-id="${b.id}">지우기</button>` : ''}</li>`;
        }).join('')}</ul>
      </section>` : ''}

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
      </section>

      <h2 class="step plain">설정</h2>
      <section class="card">
        <div class="label">관리자 모드 <span class="opt">이 기기에서만 · 지우기 버튼들이 보여요</span></div>
        ${Settings.data.admin
          ? `<p class="notice">🔓 관리자 모드가 <b>켜져</b> 있어요.</p><button class="btn btn-ghost btn-lg btn-block" data-act="admin-off">관리자 모드 끄기</button>`
          : `<button class="btn btn-ghost btn-lg btn-block" data-act="admin-on">🔒 관리자 모드 켜기</button>`}
      </section>
      <section class="card">
        <div class="label">글자 크기</div>
        <div class="seg seg-5">
          ${[['xs', '아주<br>작게'], ['s', '작게'], ['m', '보통'], ['l', '크게'], ['xl', '아주<br>크게']].map(([k, l]) => `<button class="${fs === k ? 'on' : ''}" data-act="font" data-k="${k}" aria-pressed="${fs === k}">${l}</button>`).join('')}
        </div>
        <div class="label">담당 기사 <span class="opt">새 기록에 자동으로 들어가요</span></div>
        <div class="tech-fixed">${esc(Settings.data.tech) || '-'}</div>
        ${Settings.data.admin
          ? `<button class="btn btn-ghost btn-lg btn-block" data-act="tech-change">담당 기사 바꾸기 <small>관리자 · 이전 기록도 함께 바뀌어요</small></button>`
          : `<p class="hint">바꾸려면 관리자 모드를 켜 주세요.</p>`}
      </section>
      <section class="card">
        <div class="label">모델별 부속품 · 부품</div>
        <p class="hint">모델마다 <b>부속품</b>(입고 때 체크)과 <b>교체 부품</b>(수리 때 고름)을 미리 넣어 두면 눌러서 고를 수 있어요.</p>
        <a class="btn btn-ghost btn-lg btn-block" href="#/models">⚙ 모델 ${Settings.data.models.length}개 관리하기</a>
      </section>

      <h2 class="step plain">백업</h2>
      <section class="card">
        <p class="notice">기록은 <b>이 기기 안에만</b> 저장돼요. 기기를 바꾸거나 인터넷 기록을 지우기 전에 백업 파일을 만들어 두세요.</p>
        <div class="row2">
          <button class="btn btn-ghost btn-lg" data-act="backup">백업 파일 만들기</button>
          <button class="btn btn-ghost btn-lg" data-act="restore">백업 불러오기</button>
        </div>
        ${Settings.data.admin ? `<button class="btn btn-ghost btn-block danger-text" data-act="wipe">모든 기록 지우기 <small>관리자</small></button>` : ''}
      </section>
      <button class="btn btn-link btn-block" data-act="sample">${state.batches.some(b => b.sample) ? '연습용 예시 새로 넣기' : '연습용 예시 넣기'}</button>
      <p class="ver">AS 수리내역 · 오프라인에서도 쓸 수 있어요</p>
    </div>`;
}

// ───────────────────────── 출고 ─────────────────────────
function renderShipList() {
  setTitle('출고');
  $('#view').innerHTML = `
    <div class="list-tools">
      <div class="search">
        <svg viewBox="0 0 24 24"><circle cx="11" cy="11" r="7"/><path d="M20 20l-3.5-3.5"/></svg>
        <input id="q" type="search" placeholder="이름 · 연락처 · 모델" value="${esc(state.query)}" autocomplete="off" enterkeyhint="search">
        <button class="search-clear" data-act="clear-q" aria-label="지우기" ${state.query ? '' : 'hidden'}>✕</button>
      </div>
    </div>
    <div id="cards" class="cards"></div>`;
  const q = $('#q');
  q.addEventListener('input', () => { state.query = q.value; $('[data-act=clear-q]').hidden = !q.value; renderShipCards(); });
  renderShipCards();
}

function renderShipCards() {
  const qq = state.query.trim();
  const wait = urgentFirst(shipWaiting().filter(it => matches(it, qq)).sort((a, b) => (a.doneAt || '').localeCompare(b.doneAt || '')));
  const done = state.items.filter(it => it.shipped && matches(it, qq)).sort((a, b) => (b.shippedAt || '').localeCompare(a.shippedAt || '')).slice(0, 200);
  let html = `<h3 class="group-title">출고 기다리는 제품 <b>${wait.length}</b>건</h3>`;
  html += wait.length ? wait.map(it => itemCard(it, 'open-ship')).join('') : `<div class="empty">${qq ? `“${esc(qq)}”에 맞는 제품이 없어요.` : '출고할 제품이 없어요. 수리 완료에서 <b>해피콜 완료</b>를 누르면 여기에 나와요.'}</div>`;
  let last = null;
  done.forEach(it => {
    if (it.shipDate !== last) { last = it.shipDate; html += `<h3 class="group-title">${korDate(it.shipDate)} 출고 <b>${done.filter(x => x.shipDate === last).length}</b>건</h3>`; }
    html += itemCard(it, 'open-ship');
  });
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
      ${it.shipped ? `<div class="banner good">📦 <b>${korDate(it.shipDate)}</b>에 출고했어요.</div>` : ''}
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
          <dt>수리비</dt><dd>${costName(it) || '-'}</dd>
          <dt>수리</dt><dd>${korDate(it.repairDate)}${it.tech ? ' · ' + esc(it.tech) : ''}</dd>
        </dl>
      </section>
      <section class="card">
        <div class="label">함께 돌려줄 부속품 <span class="opt">빠진 게 없는지 확인하세요</span></div>
        ${(it.accessories || []).length ? `<div class="chips">${it.accessories.map(a => `<span class="chip big static">${esc(a)}</span>`).join('')}</div>` : '<p class="hint">입고 때 체크한 부속품이 없어요.</p>'}
      </section>
      <a class="btn btn-ghost btn-lg btn-block" href="#/report/${it.id}">📄 수리 내역서 보기</a>
      ${it.shipped ? `<button class="btn btn-ghost btn-block danger-text" data-act="unship" data-id="${it.id}">출고 취소하기</button>` : ''}
    </div>
    ${it.shipped ? '' : `<div class="bottom-bar"><button class="btn btn-primary btn-xl btn-block" data-act="ship" data-id="${it.id}" ${it.happyCall ? '' : 'disabled'}>📦 출고 완료${it.happyCall ? '' : '<small>해피콜 완료 후에 할 수 있어요</small>'}</button></div>`}`;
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
  const t = today(), ws = ymd(weekStart(new Date())), mo = t.slice(0, 7);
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
  if (p === 'week') return it.repairDate >= ymd(weekStart(new Date())) && it.repairDate <= t;
  if (p === 'month') return it.repairDate.startsWith(t.slice(0, 7));
  return true;
};
const PERIOD_NAMES = { today: '오늘', week: '이번 주', month: '이번 달', all: '전체' };

function buckets(list, period, count = period === 'day' ? 14 : period === 'week' ? 12 : 12) {
  const now = new Date();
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
      ${Settings.data.admin ? `<a class="btn btn-primary btn-lg btn-block" href="#/team">📊 기사별 실적 비교 <small>관리자</small></a>` : ''}
    </div>`;
}

function renderTeam() {
  if (!Settings.data.admin) { toast('관리자만 볼 수 있어요', 'bad'); return go('#/me'); }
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
      <p class="notice">이 기기에 있는 기록만 계산해요. 다른 기사 기기의 기록은 그 기기에서 <b>백업 파일 만들기</b> → 이 기기에서 <b>백업 불러오기</b>로 합치면 함께 보여요.</p>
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
      <button class="btn btn-ghost btn-block danger-text" data-act="model-del" id="model-del" ${modelExact(modelDraft.model) && Settings.data.admin ? '' : 'hidden'}>이 모델 지우기 <small>관리자</small></button>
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
  if (del) del.hidden = !modelExact(modelDraft.model) || !Settings.data.admin;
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

async function deleteItems(ids) {
  const photoIds = state.items.filter(x => ids.includes(x.id)).flatMap(x => x.photos || []);
  await DB.items.removeMany(ids);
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
  import: startImport,
  'do-import': doImport,
  add: () => go('#/add'),
  sample: addSample,
  'clear-q': () => {
    state.query = ''; const q = $('#q'); q.value = ''; q.focus(); $('[data-act=clear-q]').hidden = true;
    if (location.hash.startsWith('#/ship')) renderShipCards(); else renderCards(location.hash.includes('done') ? 'done' : 'todo');
  },
  'admin-on': async () => {
    const pinHash = async v => { const b = await crypto.subtle.digest('SHA-256', new TextEncoder().encode('as-admin|' + v)); return [...new Uint8Array(b)].map(x => x.toString(16).padStart(2, '0')).join(''); };
    if (!Settings.data.adminPin) {
      const a = await askText('관리자 비밀번호로 쓸 숫자 4자리를 정해 주세요', { placeholder: '숫자 4자리', ok: '다음', numeric: true });
      if (a == null) return;
      if (!/^\d{4}$/.test(a)) return tell('숫자 4자리로 넣어 주세요.');
      const b = await askText('한 번 더 넣어 주세요', { placeholder: '숫자 4자리', ok: '정하기', numeric: true });
      if (b == null) return;
      if (a !== b) return tell('두 번 넣은 숫자가 달라요. 다시 해 주세요.');
      Settings.set('adminPin', await pinHash(a));
    } else {
      const v = await askText('관리자 비밀번호 4자리', { placeholder: '숫자 4자리', ok: '켜기', numeric: true });
      if (v == null) return;
      if (await pinHash(v) !== Settings.data.adminPin) return tell('비밀번호가 맞지 않아요.');
    }
    Settings.set('admin', true);
    toast('관리자 모드를 켰어요', 'ok');
    renderMore();
  },
  'tech-change': async () => {
    if (!Settings.data.admin) return;
    const old = Settings.data.tech;
    const v = normIni(await askText('새 담당 기사 이니셜', { placeholder: '예: KJS', value: old, ok: '다음' }) || '');
    if (!v || v === old) return;
    const mine = state.items.filter(it => it.tech === old);
    if (!await ask(`담당 기사를 <b>${esc(old)}</b> → <b>${esc(v)}</b>(으)로 바꿀까요?`, { ok: '바꾸기', sub: mine.length ? `이전 수리 기록 <b>${mine.length}건</b>의 담당 기사도 함께 바뀌어요.` : '바꿀 이전 기록은 없어요.' })) return;
    const now = new Date().toISOString();
    mine.forEach(it => { it.tech = v; it.updatedAt = now; });
    await DB.items.putMany(mine);
    Settings.set('tech', v);
    toast(`${mine.length}건의 담당 기사를 ${v}(으)로 바꿨어요`, 'ok');
    renderMore();
  },
  me: () => go('#/me'),
  'me-period': el => { state.mePeriod = el.dataset.k; renderMe(); },
  'team-period': el => { state.teamPeriod = el.dataset.k; renderTeam(); },
  'col-tip': el => {
    const box = el.closest('.card') || document;
    $$('.col.on', box).forEach(c => c.classList.remove('on'));
    el.classList.add('on');
    const r = $('.chart-readout', el.closest('.colchart').parentElement) || $('.chart-readout', box);
    if (r) r.textContent = el.dataset.tip;
  },
  'admin-off': () => { Settings.set('admin', false); toast('관리자 모드를 껐어요'); renderMore(); },
  'go-todo': () => { state.filters = { in: 'all', todo: 'all' }; state.batch = 'all'; state.query = ''; go('#/todo'); },
  'open-ship': el => go('#/shipitem/' + el.dataset.id),
  'cost-pick': async el => {
    const it = state.items.find(x => x.id === el.dataset.id);
    if (!it || it.happyCall) return;
    it.costType = el.dataset.k;
    await saveItem(it);
    $('#cost-seg').innerHTML = costSeg(it);
  },
  happy: async el => {
    const it = state.items.find(x => x.id === el.dataset.id);
    if (!it || it.status !== 'done') return;
    if (!it.costType) {
      toast('수리비 무상 · 유상을 먼저 골라 주세요', 'bad');
      const sec = $('#sec-cost');
      sec.scrollIntoView({ behavior: 'smooth', block: 'center' });
      sec.classList.remove('flash'); void sec.offsetWidth; sec.classList.add('flash');
      return;
    }
    if (!await ask('해피콜을 끝냈나요?', { ok: '네, 해피콜 완료', sub: `<b>${esc(it.name)}</b> · ${esc(it.model)} · 수리비 <b>${costName(it)}</b><br>출고 탭으로 넘어가요.` })) return;
    Object.assign(it, { happyCall: true, happyCallAt: new Date().toISOString(), happyCallBy: Settings.data.tech });
    await saveItem(it);
    toast('📞 해피콜 완료 · 출고로 넘어갔어요', 'ok');
    route();
  },
  'happy-undo': async el => {
    const it = state.items.find(x => x.id === el.dataset.id);
    if (!it || it.shipped || !await ask('해피콜 완료를 취소할까요?', { ok: '취소하기', danger: true, sub: '출고 탭에서 빠지고 수리 완료에만 남아요.' })) return;
    Object.assign(it, { happyCall: false, happyCallAt: '', happyCallBy: '' });
    await saveItem(it);
    toast('해피콜 완료를 취소했어요');
    route();
  },
  ship: async el => {
    const it = state.items.find(x => x.id === el.dataset.id);
    if (!it) return;
    if (!it.happyCall) return toast('먼저 수리 완료에서 해피콜 완료를 눌러 주세요', 'bad');
    Object.assign(it, { shipped: true, shipDate: today(), shippedAt: new Date().toISOString() });
    await saveItem(it);
    toast(`📦 ${it.name || ''} 출고했어요`, 'ok');
    location.replace('#/ship');
  },
  unship: async el => {
    const it = state.items.find(x => x.id === el.dataset.id);
    if (!it || !await ask('출고를 취소할까요?', { ok: '출고 취소', danger: true, sub: '다시 “출고 기다리는 제품”으로 돌아가요.' })) return;
    Object.assign(it, { shipped: false, shipDate: '', shippedAt: '' });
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
    if (!Settings.data.admin) return;
    if (!await ask(`“${esc(modelDraft.model)}” 모델을 지울까요?`, { ok: '지우기', danger: true, sub: '이미 쓴 수리 기록은 그대로 남아요.' })) return;
    Settings.data.models = Settings.data.models.filter(m => m !== modelDraft);
    saveModels();
    toast('지웠어요');
    location.replace('#/models');
  },
  pdf: el => {
    const it = state.items.find(x => x.id === el.dataset.id);
    if (it) downloadPDF([it], `수리내역서_${it.name}_${it.model}_${it.repairDate || today()}.pdf`);
  },
  'pdf-many': el => {
    const date = el.dataset.date;
    const list = state.items.filter(it => it.status !== 'wait' && it.repairDate === date).sort((a, b) => (a.doneAt || '').localeCompare(b.doneAt || ''));
    if (list.length) downloadPDF(list, `수리내역서_${date}_${list.length}장.pdf`);
  },
  filter: el => { state.filters[el.dataset.kind] = el.dataset.f; renderCards(el.dataset.kind); },
  result: el => { cur.result = el.dataset.k; renderResults(); touch(); },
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
      cur.photos.push(pid);
      renderPhotos();
      touch();
    } catch (e) { toast(e.message, 'bad'); }
  },
  'del-photo': async el => {
    if (!await ask('이 사진을 지울까요?', { ok: '지우기', danger: true })) return;
    const pid = el.dataset.pid;
    cur.photos = cur.photos.filter(x => x !== pid);
    await DB.photos.remove(pid);
    renderPhotos();
    touch();
  },
  'view-photo': el => modal(`<img class="photo-full" src="${el.src}" alt=""><div class="modal-btns"><button class="btn btn-primary" data-close="">닫기</button></div>`),
  complete,
  'delete-item': async () => {
    if (!Settings.data.admin) return;
    if (!await ask(`<b>${esc(cur.name)}</b> · ${esc(cur.model)}<br>이 제품을 목록에서 지울까요?`, { ok: '지우기', danger: true, sub: '작성한 수리 기록도 함께 지워져요.' })) return;
    const id = cur.id;
    clearTimeout(saveTimer); saveTimer = null;
    cur = null;
    await deleteItems([id]);
    toast('지웠어요');
    go('#/in');
  },
  export: exportExcel,
  backup,
  restore,
  font: el => { Settings.set('fontSize', el.dataset.k); renderMore(); },
  'del-batch': async el => {
    if (!Settings.data.admin) return;
    const b = batchOf(el.dataset.id);
    const its = state.items.filter(x => x.batchId === b.id);
    const done = its.filter(x => x.status !== 'wait').length;
    if (!await ask(`“${esc(b.label)}” ${its.length}건을 지울까요?`, { ok: '지우기', danger: true, sub: done ? `<b class="danger-text">작성한 수리 기록 ${done}건도 함께 지워져요.</b> 먼저 엑셀로 저장해 두세요.` : '' })) return;
    await deleteItems(its.map(x => x.id));
    await DB.batches.remove(b.id);
    state.batches = state.batches.filter(x => x.id !== b.id);
    toast('지웠어요');
    renderMore();
  },
  wipe: async () => {
    if (!Settings.data.admin) return;
    if (!await ask('모든 기록을 지울까요?', { ok: '다 지우기', danger: true, sub: '되돌릴 수 없어요. 먼저 백업 파일을 만들어 두세요.' })) return;
    if (!await ask('정말 지울까요? 한 번 더 확인해요.', { ok: '네, 다 지울게요', danger: true })) return;
    await Promise.all([DB.items.clear(), DB.batches.clear(), DB.photos.clear()]);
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

window.addEventListener('hashchange', route);
// 앱을 닫거나 다른 앱으로 갈 때 바로 저장
document.addEventListener('visibilitychange', () => { if (document.hidden && saveTimer) flush(); });
window.addEventListener('pagehide', () => { if (saveTimer) flush(); });

async function loadAll() {
  const [items, batches] = await Promise.all([DB.items.all(), DB.batches.all()]);
  state.items = items.map(normItem);
  state.batches = batches;
  updateCounts();
}

(async function boot() {
  Settings.load();
  try { await loadAll(); } catch (e) {
    console.error(e);
    $('#view').innerHTML = `<div class="empty">저장 공간을 열 수 없어요. 사생활 보호(시크릿) 모드라면 일반 모드로 열어 주세요.</div>`;
    return;
  }
  route();
  if ('serviceWorker' in navigator && location.protocol !== 'file:') navigator.serviceWorker.register('sw.js').catch(() => {});
})();
