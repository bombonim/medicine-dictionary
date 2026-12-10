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
  { key: 'cancel', label: '수리 취소', tone: 'gray', desc: '고객 요청 등으로 안 고쳐요' },
];
const resultOf = k => RESULTS.find(r => r.key === k);

const DEFAULTS = {
  causes: ['부품 노후', '충격·파손', '침수·습기', '이물질·먼지', '전원부 불량', '기판(PCB) 불량', '모터 불량', '센서 불량', '배선·접촉 불량', '사용 부주의', '원인 불명'],
  actions: ['부품 교체', '청소', '분해 점검', '재조립', '납땜 수리', '배선 정리', '조정·세팅', '소프트웨어 초기화', '작동 시험'],
};

const STAGES = {
  new: { label: '새로 들어옴', tone: 'info' },
  progress: { label: '작성 중', tone: 'accent' },
  hold: { label: '부품 대기', tone: 'warn' },
  done: { label: '수리 끝남', tone: 'good' },
};

// ───────────────────────── 설정 ─────────────────────────
const Settings = {
  data: { tech: '', center: '', fontSize: 'l' },
  load() {
    try { Object.assign(this.data, JSON.parse(localStorage.getItem('as-settings') || '{}')); } catch {}
    document.documentElement.dataset.fs = this.data.fontSize;
  },
  set(k, v) {
    this.data[k] = v;
    localStorage.setItem('as-settings', JSON.stringify(this.data));
    if (k === 'fontSize') document.documentElement.dataset.fs = v;
  },
};

// ───────────────────────── 상태 ─────────────────────────
const state = {
  items: [],
  batches: [],
  query: '',
  filter: 'all',   // 수리할 제품 화면: all | new | progress | hold
  batch: 'all',
  pendingImport: null,
};

function touched(it) {
  return !!(it.serial || it.noSerial || it.mfg || it.result || it.causes?.length || it.actions?.length || it.actionNote ||
    it.parts?.length || it.memo || it.photos?.length || it.costType);
}
function stage(it) {
  if (it.status === 'done') return 'done';
  if (it.status === 'hold') return 'hold';
  return touched(it) ? 'progress' : 'new';
}
const batchOf = id => state.batches.find(b => b.id === id);

function blankItem(fields) {
  const now = new Date().toISOString();
  return {
    id: uid(), batchId: '', seq: 0,
    name: '', phone4: '', model: '', symptom: '', extra: {},
    serial: '', noSerial: false, mfg: '',
    result: '', causes: [], actions: [], actionNote: '', parts: [], costType: '', cost: 0,
    memo: '', tech: '', repairDate: '', photos: [],
    status: 'wait', createdAt: now, updatedAt: now, doneAt: '',
    ...fields,
  };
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
function todoItems() { return sortItems(state.items.filter(it => it.status !== 'done')); }

function updateCounts() {
  const todo = state.items.filter(it => it.status !== 'done').length;
  const done = state.items.length - todo;
  $('#cnt-todo').textContent = todo || '';
  $('#cnt-done').textContent = done || '';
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

function askText(title, { placeholder = '', value = '', ok = '넣기' } = {}) {
  return new Promise(resolve => {
    let input;
    modal(`
      <p class="modal-msg">${esc(title)}</p>
      <input class="input" id="ask-text" placeholder="${esc(placeholder)}" value="${esc(value)}" enterkeyhint="done" autocomplete="off">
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
// #/todo  #/done  #/more  #/item/ID  #/report/ID  #/import  #/add  #/edit/ID  #/print/날짜
let leaveHook = null;
let prevHash = '', curHash = '';
function go(hash) { location.hash = hash; }

async function route() {
  prevHash = curHash;
  curHash = location.hash || '#/todo';
  if (leaveHook) { await leaveHook(); leaveHook = null; }
  closeAllModals();
  setSaveState('');
  const [path, qs] = (location.hash.slice(1) || '/todo').split('?');
  const [, page, id] = path.split('/');
  const params = new URLSearchParams(qs || '');
  const main = $('#view');
  main.scrollTop = 0;
  window.scrollTo(0, 0);
  const tab = ['todo', 'done', 'more'].includes(page) ? page : null;
  $('#tabbar').hidden = !tab;
  $$('#tabbar a').forEach(a => a.classList.toggle('active', a.dataset.tab === tab));
  document.body.classList.toggle('with-tabbar', !!tab);
  setBack(null);
  try {
    switch (page) {
      case 'done': return renderList('done');
      case 'more': return renderMore();
      case 'item': return renderItem(id);
      case 'report': return renderReport(id, params.get('new'));
      case 'import': return renderImport();
      case 'add': return renderAddForm();
      case 'edit': return renderAddForm(id);
      case 'print': return renderPrintMany(id);
      default: return renderList('todo');
    }
  } catch (err) {
    console.error(err);
    main.innerHTML = `<div class="empty"><p>화면을 여는 중 문제가 생겼어요.</p><a class="btn btn-primary" href="#/todo">처음으로</a></div>`;
  }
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
function itemCard(it) {
  const st = stage(it);
  const b = batchOf(it.batchId);
  const res = resultOf(it.result);
  const badge = st === 'done' && res ? `<span class="badge tone-${res.tone}">${res.label}</span>` : `<span class="badge tone-${STAGES[st].tone}">${STAGES[st].label}</span>`;
  const meta = st === 'done'
    ? `<span>${shortDate(it.repairDate)} 수리${it.tech ? ' · ' + esc(it.tech) : ''}</span>`
    : `<span>${b ? esc(b.label) : ''}${it.seq ? ` · ${it.seq}번` : ''}</span>`;
  return `
    <button class="card item-card st-${st}" data-act="open" data-id="${it.id}">
      <div class="card-top">${badge}${meta}</div>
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
  const hay = [it.name, it.phone4, it.model, it.symptom, it.serial, it.tech].join('|').toLowerCase().replace(/\s+/g, '');
  if (hay.includes(qs)) return true;
  // 마스킹된 이름 "홍*동"을 "홍길동"으로 찾아도 맞게
  if (it.name && it.name.length === qs.length) {
    return [...it.name].every((c, i) => /[*＊○●xX]/.test(c) || c === qs[i]);
  }
  return false;
}

function renderList(kind) {
  setTitle(kind === 'done' ? '수리 끝난 제품' : '수리할 제품');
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
  main.innerHTML = `
    <div class="list-tools">
      <div class="search">
        <svg viewBox="0 0 24 24"><circle cx="11" cy="11" r="7"/><path d="M20 20l-3.5-3.5"/></svg>
        <input id="q" type="search" placeholder="이름 · 전화 4자리 · 모델" value="${esc(state.query)}" autocomplete="off" enterkeyhint="search">
        <button class="search-clear" data-act="clear-q" aria-label="지우기" ${state.query ? '' : 'hidden'}>✕</button>
      </div>
      ${batches.length > 1 ? `
        <select id="batch-sel" class="select" aria-label="입고 묶음">
          <option value="all">모든 입고 (${batches.length}개 묶음)</option>
          ${batches.map(b => `<option value="${b.id}" ${state.batch === b.id ? 'selected' : ''}>${esc(b.label)}</option>`).join('')}
        </select>` : ''}
      ${kind === 'todo' ? `<div class="filters" id="filters"></div>` : ''}
    </div>
    <div id="cards" class="cards"></div>
    ${kind === 'todo' ? `<div class="list-foot"><button class="btn btn-ghost" data-act="import">＋ 입고리스트 더 불러오기</button><button class="btn btn-ghost" data-act="add">＋ 한 건 직접 입력</button></div>` : ''}`;
  const q = $('#q');
  q.addEventListener('input', () => { state.query = q.value; $('[data-act=clear-q]').hidden = !q.value; renderCards(kind); });
  const bs = $('#batch-sel');
  if (bs) bs.addEventListener('change', () => { state.batch = bs.value; renderCards(kind); });
  renderCards(kind);
}

function renderCards(kind) {
  const base = state.items.filter(it => (kind === 'done' ? it.status === 'done' : it.status !== 'done'))
    .filter(it => state.batch === 'all' || it.batchId === state.batch)
    .filter(it => matches(it, state.query.trim()));
  if (kind === 'todo') {
    const cnt = { all: base.length, new: 0, progress: 0, hold: 0 };
    base.forEach(it => { cnt[stage(it)]++; });
    $('#filters').innerHTML = [['all', '전체'], ['new', '새로 들어옴'], ['progress', '작성 중'], ['hold', '부품 대기']]
      .map(([k, l]) => `<button class="chip ${state.filter === k ? 'on' : ''}" data-act="filter" data-f="${k}">${l} <b>${cnt[k]}</b></button>`).join('');
  }
  let list = kind === 'todo' && state.filter !== 'all' ? base.filter(it => stage(it) === state.filter) : base;
  list = kind === 'done'
    ? list.sort((a, b) => (b.repairDate || '').localeCompare(a.repairDate || '') || (b.doneAt || '').localeCompare(a.doneAt || ''))
    : sortItems(list);
  const el = $('#cards');
  if (!list.length) {
    el.innerHTML = `<div class="empty">${state.query ? `“${esc(state.query)}”에 맞는 제품이 없어요.` : kind === 'done' ? '아직 수리를 끝낸 제품이 없어요.' : '수리할 제품이 없어요. 👍'}</div>`;
    return;
  }
  if (kind === 'done') {
    // 수리한 날짜별로 묶어서 보여줌
    let html = '', last = null;
    list.forEach(it => {
      const d = it.repairDate || '';
      if (d !== last) { html += `<h3 class="group-title">${d ? korDate(d) : '날짜 없음'}</h3>`; last = d; }
      html += itemCard(it);
    });
    el.innerHTML = html;
  } else {
    el.innerHTML = list.map(itemCard).join('');
  }
}

// ───────────────────────── 수리 기록 작성 ─────────────────────────
let cur = null;        // 지금 작성 중인 제품
let saveTimer = null;
function touch() {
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
  if (!found) { toast('제품을 찾을 수 없어요'); return go('#/todo'); }
  cur = JSON.parse(JSON.stringify(found));
  const wasDone = cur.status === 'done' || cur.status === 'hold';
  if (!cur.tech) cur.tech = Settings.data.tech;
  setTitle('수리 기록');
  setBack(cur.status === 'done' ? '#/done' : '#/todo');
  leaveHook = async () => { if (saveTimer) await flush(); cur = null; };
  const b = batchOf(cur.batchId);
  const extras = Object.entries(cur.extra || {});
  $('#view').innerHTML = `
    <div class="page item-page">
      <section class="card cust-card">
        <div class="cust-head">
          <div>
            <div class="cust-name">${esc(cur.name) || '이름 없음'}</div>
            ${cur.phone4 ? `<div class="cust-phone">☎ 전화 가운데 <b>${esc(cur.phone4)}</b></div>` : ''}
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
        <label class="label" for="f-serial">시리얼 번호 <em class="req">꼭 입력</em></label>
        <p class="hint">제품 뒷면·옆면 스티커의 <b>S/N</b> 또는 <b>Serial No.</b></p>
        <input id="f-serial" class="input input-serial" data-field="serial" value="${esc(cur.serial)}"
          autocapitalize="characters" autocomplete="off" autocorrect="off" spellcheck="false" enterkeyhint="done" placeholder="여기를 눌러 입력">
        <div id="serial-check"></div>
        <label class="check"><input type="checkbox" id="f-noserial" ${cur.noSerial ? 'checked' : ''}><span>스티커가 없거나 읽을 수 없어요</span></label>
      </section>
      <section class="card" id="sec-mfg">
        <div class="label">제조년월 <em class="req">꼭 입력</em></div>
        <p class="hint">스티커의 <b>제조년월 · MFG · DATE</b></p>
        <button class="picker-btn" data-act="pick-mfg" id="mfg-btn"></button>
      </section>

      <h2 class="step"><span>2</span>점검 결과</h2>
      <section class="card" id="sec-result">
        <div class="label">처리 결과 <em class="req">꼭 선택</em></div>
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
        <div id="parts"></div>
        <button class="btn btn-ghost btn-block" data-act="add-part">＋ 부품 추가</button>
        <datalist id="part-names"></datalist>
      </section>
      <section class="card" id="sec-cost">
        <div class="label">수리비</div>
        <div class="seg" id="cost-seg"></div>
        <div class="money" id="cost-wrap"></div>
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
          <label class="label" for="f-tech">담당 기사</label>
          <input id="f-tech" class="input" data-field="tech" value="${esc(cur.tech)}" placeholder="이름" autocomplete="off">
        </div>
        <div>
          <label class="label" for="f-date">수리한 날</label>
          <input id="f-date" class="input" type="date" data-field="repairDate" value="${esc(cur.repairDate || today())}">
        </div>
      </section>

      <button class="btn btn-ghost btn-block danger-text" data-act="delete-item">이 제품 목록에서 지우기</button>
    </div>
    <div class="bottom-bar">
      <button class="btn btn-primary btn-xl btn-block" data-act="complete">${wasDone ? '고친 내용 저장하기' : '작성 완료'}</button>
    </div>`;
  document.body.classList.add('with-bottom-bar');
  const prevLeave = leaveHook;
  leaveHook = async () => { document.body.classList.remove('with-bottom-bar'); await prevLeave(); };

  $('#f-noserial').addEventListener('change', e => { cur.noSerial = e.target.checked; renderSerialCheck(); touch(); });
  renderSerialCheck(); renderMfg(); renderResults(); renderChips('causes'); renderChips('actions');
  renderParts(); renderCost(); renderPhotos();
}

function renderSerialCheck() {
  const el = $('#serial-check');
  if (!el) return;
  const s = cur.serial;
  $('#f-serial').disabled = cur.noSerial;
  if (cur.noSerial || !s) { el.innerHTML = ''; return; }
  const groups = s.match(/.{1,4}/g) || [];
  const confusing = /[0O1IL58BSZ2]/.test(s);
  const key = serialKey(s);
  const same = key.length >= 4 ? state.items.filter(x => x.id !== cur.id && serialKey(x.serial) === key) : [];
  el.innerHTML = `
    <div class="serial-preview" aria-label="입력한 시리얼 확인">${groups.map(g => `<span>${esc(g)}</span>`).join('')}</div>
    <p class="hint">${s.length}글자${confusing ? ' · 숫자 <b>0</b>과 영문 <b>O</b>, 숫자 <b>1</b>과 영문 <b>I</b>를 한 번 더 확인하세요' : ''}</p>
    ${same.map(x => `
      <a class="notice warn" href="#/report/${x.id}">
        ⚠ 같은 시리얼을 <b>${x.repairDate ? korDate(x.repairDate) : '이전에'}</b> 접수했어요
        (${esc(resultOf(x.result)?.label || STAGES[stage(x)].label)}${x.causes?.length ? ' · ' + esc(x.causes.join(', ')) : ''}) — 눌러서 보기
      </a>`).join('')}`;
}

function renderMfg() {
  const btn = $('#mfg-btn');
  if (!cur.mfg) btn.innerHTML = `<span class="ph">눌러서 고르기</span><svg viewBox="0 0 24 24"><path d="M9 6l6 6-6 6"/></svg>`;
  else if (cur.mfg === 'unknown') btn.innerHTML = `<span>확인 불가</span><small>바꾸기</small>`;
  else {
    const [y, m] = cur.mfg.split('-').map(Number);
    btn.innerHTML = `<span><b>${y}</b>년 <b>${m}</b>월</span><small>바꾸기</small>`;
  }
  btn.classList.toggle('filled', !!cur.mfg);
}

async function pickMfg() {
  const now = new Date();
  const years = Array.from({ length: 20 }, (_, i) => now.getFullYear() - i);
  let year = cur.mfg && cur.mfg !== 'unknown' ? +cur.mfg.slice(0, 4) : null;
  const v = await modal(`<div id="mfg-body"></div>`, {
    sheet: true,
    onOpen: (m, close) => {
      const body = $('#mfg-body', m);
      const showYears = () => {
        body.innerHTML = `
          <p class="modal-msg">① 제조 <b>연도</b>를 고르세요</p>
          <div class="grid grid-4">${years.map(y => `<button class="pick ${y === year ? 'on' : ''}" data-y="${y}">${y}</button>`).join('')}</div>
          <div class="modal-btns">
            <button class="btn btn-ghost" data-close="unknown">확인 불가</button>
            <button class="btn btn-ghost" data-close="">닫기</button>
          </div>`;
      };
      const showMonths = () => {
        const curM = cur.mfg && cur.mfg.startsWith(year + '-') ? +cur.mfg.slice(5, 7) : null;
        body.innerHTML = `
          <p class="modal-msg"><b>${year}년</b> ② <b>월</b>을 고르세요</p>
          <div class="grid grid-4">${Array.from({ length: 12 }, (_, i) => i + 1).map(mm => {
            const future = year === now.getFullYear() && mm > now.getMonth() + 1;
            return `<button class="pick ${mm === curM ? 'on' : ''}" data-m="${mm}" ${future ? 'disabled' : ''}>${mm}월</button>`;
          }).join('')}</div>
          <div class="modal-btns">
            <button class="btn btn-ghost" data-back-year>← 연도 다시 고르기</button>
          </div>`;
      };
      body.addEventListener('click', e => {
        const y = e.target.closest('[data-y]');
        if (y) { year = +y.dataset.y; showMonths(); return; }
        const mm = e.target.closest('[data-m]');
        if (mm) { close(`${year}-${pad(mm.dataset.m)}`); return; }
        if (e.target.closest('[data-back-year]')) showYears();
      });
      showYears();
    },
  });
  if (v) { cur.mfg = v; renderMfg(); touch(); }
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

function renderParts() {
  const names = new Map();
  state.items.forEach(it => (it.parts || []).forEach(p => {
    if (!p.name) return;
    names.set(p.name, (names.get(p.name) || 0) + (it.model === cur.model ? 10 : 1));
  }));
  $('#part-names').innerHTML = [...names].sort((a, b) => b[1] - a[1]).map(([n]) => `<option value="${esc(n)}">`).join('');
  $('#parts').innerHTML = cur.parts.map((p, i) => `
    <div class="part-row">
      <input class="input" list="part-names" data-part="${i}" value="${esc(p.name)}" placeholder="부품 이름" autocomplete="off">
      <div class="stepper">
        <button data-act="qty" data-i="${i}" data-d="-1" aria-label="수량 줄이기">−</button>
        <b>${p.qty}</b>
        <button data-act="qty" data-i="${i}" data-d="1" aria-label="수량 늘리기">＋</button>
      </div>
      <button class="icon-del" data-act="del-part" data-i="${i}" aria-label="부품 지우기">✕</button>
    </div>`).join('');
}

function renderCost() {
  $('#cost-seg').innerHTML = [['free', '무상'], ['paid', '유상']].map(([k, l]) =>
    `<button class="${cur.costType === k ? 'on' : ''}" data-act="cost-type" data-k="${k}">${l}</button>`).join('');
  $('#cost-wrap').innerHTML = cur.costType === 'paid' ? `
    <input class="input" id="f-cost" inputmode="numeric" pattern="[0-9]*" value="${cur.cost ? won(cur.cost) : ''}" placeholder="금액" autocomplete="off">
    <span>원</span>` : '';
  const f = $('#f-cost');
  if (f) f.addEventListener('input', () => {
    const n = Number(f.value.replace(/\D/g, '')) || 0;
    cur.cost = n;
    f.value = n ? won(n) : '';
    touch();
  });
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
  if (!it.serial && !it.noSerial) miss.push(['sec-serial', '시리얼 번호']);
  if (!it.mfg) miss.push(['sec-mfg', '제조년월']);
  if (!it.result) miss.push(['sec-result', '처리 결과']);
  if (it.result === 'fixed' && !it.actions.length && !it.actionNote.trim()) miss.push(['sec-actions', '수리 내용']);
  if (it.costType === 'paid' && !it.cost) miss.push(['sec-cost', '수리비 금액']);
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
  if (cur.tech) Settings.set('tech', cur.tech);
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
        ${Settings.data.center ? `<div class="center">${esc(Settings.data.center)}</div>` : ''}
      </header>
      <h3>접수 정보</h3>
      <table class="rt">
        ${row('고객명', esc(it.name))}
        ${row('연락처', it.phone4 ? `***-${esc(it.phone4)}-****` : '')}
        ${row('모델명', esc(it.model), 'strong')}
        ${row('시리얼 번호', it.noSerial ? '확인 불가' : esc(it.serial), 'mono strong')}
        ${row('제조년월', mfg)}
        ${row('접수 증상', esc(it.symptom))}
        ${extras.map(([k, v]) => row(esc(k), esc(v))).join('')}
        ${b ? row('입고', esc(b.label)) : ''}
      </table>
      <h3>수리 정보</h3>
      <table class="rt">
        ${row('처리 결과', res ? `<span class="badge tone-${res.tone}">${res.label}</span>` : '')}
        ${row('고장 원인', esc((it.causes || []).join(', ')))}
        ${row('수리 내용', [esc((it.actions || []).join(', ')), esc(it.actionNote)].filter(Boolean).join('<br>'))}
        ${row('교체 부품', (it.parts || []).filter(p => p.name).map(p => `${esc(p.name)} × ${p.qty}`).join('<br>'))}
        ${row('수리비', it.costType === 'free' ? '무상' : it.costType === 'paid' ? `${won(it.cost)}원 (유상)` : '')}
        ${row('수리한 날', korDate(it.repairDate))}
        ${row('담당 기사', esc(it.tech))}
        ${it.memo ? row('메모', esc(it.memo).replace(/\n/g, '<br>')) : ''}
      </table>
      ${urls.length ? `<div class="report-photos">${urls.map(u => `<img src="${u}" alt="">`).join('')}</div>` : ''}
      <footer class="sign">담당 기사 <span>${esc(it.tech)}</span> (서명)</footer>
    </article>`;
}

function nextTodo(afterId) {
  const list = todoItems().filter(x => x.status !== 'hold');
  const cur = state.items.find(x => x.id === afterId);
  const sameBatch = list.filter(x => x.id !== afterId && cur && x.batchId === cur.batchId);
  return sameBatch.find(x => x.seq > (cur?.seq || 0)) || sameBatch[0] || list.find(x => x.id !== afterId);
}

async function renderReport(id, isNew) {
  const it = state.items.find(x => x.id === id);
  if (!it) { toast('기록을 찾을 수 없어요'); return go('#/done'); }
  setTitle('수리 내역서');
  setBack(it.status === 'done' ? '#/done' : '#/todo');
  const urls = await Promise.all((it.photos || []).map(photoURL));
  const next = nextTodo(id);
  const hold = it.status === 'hold';
  const unfinished = it.status === 'wait';
  $('#view').innerHTML = `
    <div class="page">
      ${isNew ? `<div class="banner ${hold ? 'warn' : 'good'}">${hold ? '⏳ <b>부품 대기</b>로 저장했어요.<br><small>부품이 오면 “수리할 제품”에서 다시 열어 결과를 바꿔 주세요.</small>' : '✓ <b>저장했어요!</b>'}</div>` : ''}
      ${unfinished ? `<div class="banner warn">아직 <b>작성 완료</b>를 누르지 않은 기록이에요.</div>` : ''}
      ${reportHTML(it, urls)}
      <div class="report-actions no-print">
        ${next ? `<button class="btn btn-primary btn-xl btn-block" data-act="open" data-id="${next.id}">다음 제품 수리하기 →<small>${esc(next.name)} · ${esc(next.model)}</small></button>` : ''}
        <div class="row2">
          <button class="btn btn-ghost btn-lg" data-act="print">🖨 인쇄 · PDF</button>
          <a class="btn btn-ghost btn-lg" href="#/item/${it.id}">✏ 수정하기</a>
        </div>
        ${!next ? `<a class="btn btn-ghost btn-lg btn-block" href="#/todo">목록으로</a>` : ''}
      </div>
    </div>`;
}

function renderPrintMany(date) {
  date = date || today();
  const list = state.items.filter(it => it.status !== 'wait' && it.repairDate === date)
    .sort((a, b) => (a.doneAt || '').localeCompare(b.doneAt || ''));
  setTitle('내역서 모아 인쇄');
  setBack('#/more', '돌아가기');
  $('#view').innerHTML = `
    <div class="page">
      <div class="card no-print">
        <label class="label" for="print-date">수리한 날</label>
        <input id="print-date" class="input" type="date" value="${date}">
        <p class="hint">${korDate(date)}에 작성한 내역서 <b>${list.length}장</b></p>
        ${list.length ? `<button class="btn btn-primary btn-xl btn-block" data-act="print">🖨 ${list.length}장 인쇄 · PDF</button>` : ''}
      </div>
      <div id="print-list"></div>
    </div>`;
  $('#print-date').addEventListener('change', e => go('#/print/' + e.target.value));
  Promise.all(list.map(async it => reportHTML(it, await Promise.all((it.photos || []).map(photoURL)))))
    .then(parts => { $('#print-list').innerHTML = parts.join(''); });
}

// ───────────────────────── 직접 입력 / 접수 정보 고치기 ─────────────────────────
function renderAddForm(id) {
  const it = id ? state.items.find(x => x.id === id) : null;
  if (id && !it) return go('#/todo');
  setTitle(it ? '접수 정보 고치기' : '한 건 직접 입력');
  setBack(it ? `#/item/${id}` : '#/todo', it ? '돌아가기' : '목록');
  $('#view').innerHTML = `
    <form class="page" id="add-form" autocomplete="off">
      <section class="card">
        <label class="label" for="a-name">고객 이름</label>
        <input class="input" id="a-name" value="${esc(it?.name)}" placeholder="예: 홍*동">
        <label class="label" for="a-phone">전화번호 가운데 4자리</label>
        <input class="input" id="a-phone" inputmode="numeric" pattern="[0-9]*" maxlength="4" value="${esc(it?.phone4)}" placeholder="예: 1234">
        <label class="label" for="a-model">모델명 <em class="req">꼭 입력</em></label>
        <input class="input" id="a-model" value="${esc(it?.model)}" placeholder="예: WM-1234" autocapitalize="characters">
        <label class="label" for="a-sym">접수 증상</label>
        <textarea class="input" id="a-sym" rows="3" placeholder="예: 탈수가 안 돼요">${esc(it?.symptom)}</textarea>
      </section>
      <button class="btn btn-primary btn-xl btn-block" type="submit">${it ? '고친 내용 저장' : '추가하고 수리 기록 쓰기'}</button>
    </form>`;
  $('#add-form').addEventListener('submit', async e => {
    e.preventDefault();
    const model = $('#a-model').value.trim();
    if (!model) { toast('모델명을 입력해 주세요', 'bad'); $('#a-model').focus(); return; }
    const fields = {
      name: $('#a-name').value.trim(),
      phone4: $('#a-phone').value.replace(/\D/g, ''),
      model,
      symptom: $('#a-sym').value.trim(),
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
      // 직접 입력한 건은 다음 화면에서 바로 수리 기록 작성
      history.replaceState(null, '', '#/todo');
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
  setBack('#/todo', '취소');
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
  state.filter = 'all';
  state.query = '';
  updateCounts();
  toast(`${items.length}건을 추가했어요`, 'ok');
  history.replaceState(null, '', '#/more');
  go('#/todo');
}

async function addSample() {
  const b = { id: uid(), label: '연습용 예시', fileName: '', importedAt: new Date().toISOString(), date: today(), sample: true };
  const rows = [
    ['김*수', '3821', 'WM-T21A 세탁기', '탈수할 때 소리가 크고 멈춤'],
    ['이*희', '5530', 'RF-850D 냉장고', '냉동실은 되는데 냉장실이 시원하지 않음'],
    ['박*호', '1047', 'MW-23K 전자레인지', '돌아가는데 데워지지 않음'],
    ['최*영', '7712', 'AC-09S 에어컨', '전원이 안 켜짐'],
    ['정*아', '2298', 'VC-S70 청소기', '흡입력이 약함, 타는 냄새'],
  ];
  const items = rows.map((r, i) => blankItem({ name: r[0], phone4: r[1], model: r[2], symptom: r[3], batchId: b.id, seq: i + 1, extra: { 접수번호: `연습-${i + 1}` } }));
  await DB.batches.put(b);
  await DB.items.putMany(items);
  state.batches.push(b);
  state.items.push(...items);
  updateCounts();
  toast('연습용 예시 5건을 넣었어요. “엑셀 · 설정”에서 언제든 지울 수 있어요.');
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
  const headers = ['입고 묶음', '순번', ...extraKeys, '고객명', '연락처', '모델명', '접수 증상', '진행 상태',
    '시리얼 번호', '제조년월', '처리 결과', '고장 원인', '수리 내용', '상세 내용', '교체 부품', '유/무상', '수리비', '수리일', '담당 기사', '메모', '사진 수'];
  const rows = list.map(it => [
    batchOf(it.batchId)?.label || '', it.seq || '',
    ...extraKeys.map(k => it.extra?.[k] || ''),
    it.name, it.phone4 ? `***-${it.phone4}-****` : '', it.model, it.symptom, STAGES[stage(it)].label,
    it.noSerial ? '확인 불가' : it.serial,
    it.mfg === 'unknown' ? '확인 불가' : it.mfg ? it.mfg.replace('-', '.') : '',
    resultOf(it.result)?.label || '',
    (it.causes || []).join(', '), (it.actions || []).join(', '), it.actionNote,
    (it.parts || []).filter(p => p.name).map(p => `${p.name}×${p.qty}`).join(', '),
    it.costType === 'free' ? '무상' : it.costType === 'paid' ? '유상' : '',
    it.costType === 'paid' ? it.cost : '',
    it.repairDate, it.tech, it.memo, (it.photos || []).length || '',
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
            <button class="btn btn-small btn-ghost danger-text" data-act="del-batch" data-id="${b.id}">지우기</button></li>`;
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
        <div class="label">수리내역서 모아 인쇄</div>
        <p class="hint">날짜를 고르면 그날 작성한 내역서를 한 번에 인쇄하거나 PDF로 저장해요.</p>
        <a class="btn btn-ghost btn-lg btn-block" href="#/print/${today()}">🖨 오늘 내역서 모아 보기</a>
      </section>

      <h2 class="step plain">설정</h2>
      <section class="card">
        <div class="label">글자 크기</div>
        <div class="seg seg-3">
          ${[['m', '보통'], ['l', '크게'], ['xl', '아주 크게']].map(([k, l]) => `<button class="${fs === k ? 'on' : ''}" data-act="font" data-k="${k}">${l}</button>`).join('')}
        </div>
        <label class="label" for="s-tech">담당 기사 이름 <span class="opt">새 기록에 자동으로 들어가요</span></label>
        <input class="input" id="s-tech" value="${esc(Settings.data.tech)}" placeholder="이름" autocomplete="off">
        <label class="label" for="s-center">센터 이름 <span class="opt">수리내역서 위에 나와요</span></label>
        <input class="input" id="s-center" value="${esc(Settings.data.center)}" placeholder="예: OO전자 서울 AS센터" autocomplete="off">
      </section>

      <h2 class="step plain">백업</h2>
      <section class="card">
        <p class="notice">기록은 <b>이 기기 안에만</b> 저장돼요. 기기를 바꾸거나 인터넷 기록을 지우기 전에 백업 파일을 만들어 두세요.</p>
        <div class="row2">
          <button class="btn btn-ghost btn-lg" data-act="backup">백업 파일 만들기</button>
          <button class="btn btn-ghost btn-lg" data-act="restore">백업 불러오기</button>
        </div>
        <button class="btn btn-ghost btn-block danger-text" data-act="wipe">모든 기록 지우기</button>
      </section>
      ${!state.batches.some(b => b.sample) ? `<button class="btn btn-link btn-block" data-act="sample">연습용 예시 5건 넣기</button>` : ''}
      <p class="ver">AS 수리내역 · 오프라인에서도 쓸 수 있어요</p>
    </div>`;
  $('#s-tech').addEventListener('change', e => Settings.set('tech', e.target.value.trim()));
  $('#s-center').addEventListener('change', e => Settings.set('center', e.target.value.trim()));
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
    const target = backTarget || '#/todo';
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
  'clear-q': () => { state.query = ''; const q = $('#q'); q.value = ''; q.focus(); $('[data-act=clear-q]').hidden = true; renderCards(location.hash.includes('done') ? 'done' : 'todo'); },
  filter: el => { state.filter = el.dataset.f; renderCards('todo'); },
  'pick-mfg': pickMfg,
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
    cur.parts.push({ name: '', qty: 1 });
    renderParts();
    touch();
    const inputs = $$('#parts input');
    inputs[inputs.length - 1].focus();
  },
  qty: el => {
    const p = cur.parts[+el.dataset.i];
    p.qty = Math.max(1, p.qty + +el.dataset.d);
    renderParts();
    touch();
  },
  'del-part': el => { cur.parts.splice(+el.dataset.i, 1); renderParts(); touch(); },
  'cost-type': el => {
    cur.costType = cur.costType === el.dataset.k ? '' : el.dataset.k;
    if (cur.costType !== 'paid') cur.cost = 0;
    renderCost();
    touch();
    if (cur.costType === 'paid') $('#f-cost').focus();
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
    if (!await ask(`<b>${esc(cur.name)}</b> · ${esc(cur.model)}<br>이 제품을 목록에서 지울까요?`, { ok: '지우기', danger: true, sub: '작성한 수리 기록도 함께 지워져요.' })) return;
    const id = cur.id;
    clearTimeout(saveTimer); saveTimer = null;
    cur = null;
    await deleteItems([id]);
    toast('지웠어요');
    go('#/todo');
  },
  print: () => window.print(),
  export: exportExcel,
  backup,
  restore,
  font: el => { Settings.set('fontSize', el.dataset.k); renderMore(); },
  'del-batch': async el => {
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
    if (!await ask('모든 기록을 지울까요?', { ok: '다 지우기', danger: true, sub: '되돌릴 수 없어요. 먼저 백업 파일을 만들어 두세요.' })) return;
    if (!await ask('정말 지울까요? 한 번 더 확인해요.', { ok: '네, 다 지울게요', danger: true })) return;
    await Promise.all([DB.items.clear(), DB.batches.clear(), DB.photos.clear()]);
    state.items = []; state.batches = [];
    updateCounts();
    toast('모두 지웠어요');
    go('#/todo');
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
      v = v.toUpperCase().replace(/\s+/g, '');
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
  [state.items, state.batches] = await Promise.all([DB.items.all(), DB.batches.all()]);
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
