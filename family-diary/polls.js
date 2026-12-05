'use strict';
/* ---------- 투표 (캘린더 탭) ----------
   투표: { id, question, options: [{ id, text }], multi, deadline|null, closed, author?, createdAt, updatedAt }
         질문·항목·마감은 만든 사람만 바꿀 수 있어요.
   한 표: { id: 'v-<투표 id>-<기기>', poll, device, choices: [항목 id], author?, updatedAt }
         한 사람당 투표 하나에 한 표, 다시 투표하면 바뀌어요.
   마감일이 있으면 캘린더 그 날에 🗳️ 로 보여요. */

const POLL_MAX_OPTIONS = 8;
const pollEnded = p => !!p.closed || (!!p.deadline && p.deadline < todayStr());
const votesOf = p => state.votes.filter(v => v.poll === p.id && (v.choices || []).length);
const myVote = p => state.votes.find(v => v.poll === p.id && v.device === myDevice());
const isPollMine = p => (window.canEditPost ? canEditPost(p) : true);
function voterName(device) {
  if (device === myDevice()) return '나';
  const s = window.shared && shared();
  const m = s && (s.members || []).find(x => x.device === device);
  return m ? m.name : '가족';
}
const pollsOpen = () => state.polls.filter(p => !pollEnded(p));

/* ---------- 캘린더 연동 ---------- */
const pollsDueOn = ds => state.polls.filter(p => p.deadline === ds);
function pollDayRows(ds) {
  return pollsDueOn(ds).map(p => h('button', { class: 'h-item', onclick: () => openPoll(p) },
    h('span', { class: 'h-main row' }, h('span', { class: 'ev-icon' }, '🗳️'),
      h('span', { class: 'h-main' }, h('b', {}, p.question), h('small', {}, `투표 마감 · ${votesOf(p).length}명 참여`))),
    h('span', { class: 'dday' + (pollEnded(p) ? ' none' : ' soon') }, pollEnded(p) ? '끝남' : myVote(p) ? '투표함' : '투표하기')));
}
function renderPollButton() {
  const btn = $('#cal-polls');
  const open = pollsOpen();
  const todo = open.filter(p => !myVote(p)).length;
  btn.replaceChildren('🗳️ 투표', ...(open.length ? [h('span', { class: 'poll-count' + (todo ? ' todo' : '') }, todo ? `${todo}개 기다려요` : `${open.length}개 진행 중`)] : []));
}
$('#cal-polls').addEventListener('click', openPollList);

/* ---------- 목록 ---------- */
function pollCard(p) {
  const n = votesOf(p).length;
  const voted = !!myVote(p);
  const ended = pollEnded(p);
  const by = p.author && !isPollMine(p) ? (window.authorName ? authorName(p) : '') : '나';
  return h('button', { class: 'h-item poll-item', onclick: () => openPoll(p) },
    h('span', { class: 'h-main' },
      h('b', {}, p.question),
      h('small', {}, [by ? `${by}의 투표` : '', `${n}명 참여`, p.deadline ? (ended ? `${fmtDate(p.deadline, { short: true })} 마감` : `${ddayLabel(p.deadline)} 마감`) : ''].filter(Boolean).join(' · '))),
    h('span', { class: 'dday' + (ended ? ' none' : voted ? '' : ' soon') }, ended ? '끝남' : voted ? '투표함' : '투표하기'));
}
function renderPollList() {
  const body = $('#pl-body');
  if (!state.polls.length) {
    body.replaceChildren(h('div', { class: 'empty' },
      h('div', { class: 'empty-icon big-emoji' }, '🗳️'),
      h('p', {}, '아직 투표가 없어요'),
      h('small', {}, '저녁 메뉴, 여행지, 주말 계획… 가족에게 물어보세요.'),
      h('button', { class: 'btn', onclick: () => openPollForm() }, '첫 투표 만들기')));
    return;
  }
  const monthAgo = (() => { const d = new Date(); d.setMonth(d.getMonth() - 1); return toDateStr(d); })();
  const byNew = (a, b) => b.createdAt - a.createdAt;
  const open = state.polls.filter(p => !pollEnded(p)).sort(byNew);
  // 끝난 투표는 한 달 안에 만든(또는 마감된) 것만
  const ended = state.polls.filter(p => pollEnded(p) && ((p.deadline || '') >= monthAgo || toDateStr(new Date(p.updatedAt || p.createdAt)) >= monthAgo)).sort(byNew);
  const section = (title, list) => list.length ? [h('h2', { class: 'section-title' }, title), h('div', { class: 'card list' }, list.map(pollCard))] : [];
  body.replaceChildren(...section('진행 중', open), ...section('끝난 투표', ended),
    !open.length && !ended.length ? h('p', { class: 'muted center pad' }, '진행 중인 투표가 없어요') : null);
}
function openPollList() {
  renderPollList();
  openSheet($('#plist'));
}
$('#pl-close').addEventListener('click', () => closeSheet($('#plist')));
$('#pl-add').addEventListener('click', () => openPollForm());

/* ---------- 투표하기 / 결과 ---------- */
const pv = { poll: null, picked: new Set(), changing: false };
function openPoll(p, { changing = false } = {}) {
  pv.poll = p;
  pv.changing = changing;
  const mine = myVote(p);
  pv.picked = new Set(mine ? mine.choices : []);
  renderPoll();
  if (!$('#pdetail').classList.contains('open')) openSheet($('#pdetail'));
}
function renderPoll() {
  const p = state.polls.find(x => x.id === pv.poll.id) || pv.poll;
  pv.poll = p;
  const ended = pollEnded(p);
  const mine = myVote(p);
  const votes = votesOf(p);
  const showResult = ended || (mine && !pv.changing);
  const total = votes.length;
  const max = Math.max(1, ...p.options.map(o => votes.filter(v => v.choices.includes(o.id)).length));

  const head = h('div', { class: 'poll-head' },
    h('h2', {}, p.question),
    h('p', {}, [p.multi ? '여러 개 고를 수 있어요' : '하나만 고를 수 있어요',
      p.deadline ? `${fmtDate(p.deadline)} 마감${ended ? '' : ` (${ddayLabel(p.deadline)})`}` : '',
      p.closed ? '마감됨' : ''].filter(Boolean).join(' · ')));

  const rows = p.options.map(o => {
    const who = votes.filter(v => v.choices.includes(o.id));
    if (showResult) {
      const top = who.length && who.length === max;
      return h('div', { class: 'poll-opt result' + (top ? ' top' : '') + (mine && mine.choices.includes(o.id) ? ' mine' : '') },
        h('span', { class: 'poll-bar', style: `width:${total ? Math.round(who.length / total * 100) : 0}%` }),
        h('span', { class: 'poll-text' }, o.text),
        h('span', { class: 'poll-n' }, `${who.length}표`),
        who.length ? h('span', { class: 'poll-who' }, who.map(v => voterName(v.device)).join(', ')) : null);
    }
    const on = pv.picked.has(o.id);
    return h('button', { class: 'poll-opt' + (on ? ' on' : ''), onclick: () => {
      if (p.multi) { on ? pv.picked.delete(o.id) : pv.picked.add(o.id); }
      else pv.picked = new Set([o.id]);
      renderPoll();
    } }, h('span', { class: 'poll-mark' + (p.multi ? ' sq' : '') }, on ? '✓' : ''), h('span', { class: 'poll-text' }, o.text));
  });

  const actions = [];
  if (!ended) {
    if (showResult) actions.push(h('button', { class: 'btn ghost-btn', onclick: () => { pv.changing = true; renderPoll(); } }, '다시 투표하기'));
    else actions.push(h('button', { class: 'btn', onclick: castVote }, mine ? '이걸로 바꾸기' : '투표하기'));
  }
  const s = window.shared && shared();
  const notYet = s && !ended ? (s.members || []).filter(m => !votes.some(v => v.device === m.device)).map(m => m.name) : [];
  $('#pd-body').replaceChildren(head,
    h('div', { class: 'poll-opts' }, rows),
    h('p', { class: 'poll-foot' }, `${total}명 참여${notYet.length ? ` · 아직: ${notYet.join(', ')}` : ''}`),
    ...actions,
    ...(isPollMine(p) ? [h('div', { class: 'poll-owner' },
      h('button', { class: 'text-btn', onclick: () => setPollClosed(p, !p.closed) }, p.closed ? '투표 다시 열기' : '지금 마감하기'),
      h('button', { class: 'text-btn danger-link inline', onclick: () => deletePoll(p) }, '투표 삭제'))] : []));
  $('#pd-title').textContent = ended ? '투표 결과' : '투표';
}
async function castVote() {
  const p = pv.poll;
  if (pollEnded(p)) return toast('끝난 투표예요');
  if (!pv.picked.size) return toast('항목을 골라 주세요');
  const prev = myVote(p);
  const v = { ...(prev || {}), id: `v-${p.id}-${myDevice()}`, poll: p.id, device: myDevice(),
    choices: p.options.map(o => o.id).filter(id => pv.picked.has(id)), createdAt: prev ? prev.createdAt : Date.now(), updatedAt: Date.now() };
  const author = prev && prev.author ? prev.author : window.myAuthor && myAuthor();
  if (author) v.author = author;
  await DB.votes.put(v);
  state.votes = [...state.votes.filter(x => x.id !== v.id), v];
  if (window.shareQueueRecord) shareQueueRecord('vote', v);
  pv.changing = false;
  afterPollChange();
  toast(prev ? '투표를 바꿨어요' : '투표했어요');
}
async function savePoll(p) {
  p.updatedAt = Date.now();
  await DB.polls.put(p);
  state.polls = [...state.polls.filter(x => x.id !== p.id), p];
  if (window.shareQueueRecord) shareQueueRecord('poll', p);
}
async function setPollClosed(p, closed) {
  if (!isPollMine(p)) return;
  if (closed && !confirm('지금 투표를 마감할까요?')) return;
  await savePoll({ ...p, closed });
  afterPollChange();
  toast(closed ? '마감했어요' : '다시 열었어요');
}
async function deletePoll(p) {
  if (!isPollMine(p)) return toast('만든 사람만 지울 수 있어요');
  if (!confirm(`'${p.question}' 투표를 지울까요?`)) return;
  await DB.polls.remove(p.id);
  state.polls = state.polls.filter(x => x.id !== p.id);
  if (window.shareQueueRecord) shareQueueRecord('poll', p, true);
  closeSheet($('#pdetail'));
  afterPollChange();
  toast('지웠어요');
}
$('#pd-close').addEventListener('click', () => closeSheet($('#pdetail')));

/* ---------- 만들기 ---------- */
const pf = { options: [] };
function openPollForm() {
  pf.options = ['', ''];
  const question = h('input', { type: 'text', maxlength: 60, placeholder: '예: 이번 주말 외식 메뉴는?', autocomplete: 'off' });
  const list = h('div', { class: 'poll-form-opts' });
  const multi = h('input', { type: 'checkbox' });
  const deadline = h('input', { type: 'date', min: todayStr() });
  const paint = () => {
    list.replaceChildren(...pf.options.map((t, i) => h('div', { class: 'poll-form-row' },
      h('input', { type: 'text', maxlength: 40, value: t, placeholder: `항목 ${i + 1}`, autocomplete: 'off', oninput: e => { pf.options[i] = e.target.value; } }),
      pf.options.length > 2 ? h('button', { class: 'icon-btn sm', 'aria-label': '항목 빼기', html: ICON.x, onclick: () => { pf.options.splice(i, 1); paint(); } }) : null)),
      pf.options.length < POLL_MAX_OPTIONS ? h('button', { class: 'add-opt', onclick: () => { pf.options.push(''); paint(); setTimeout(() => { const ins = $$('input', list); ins[ins.length - 1].focus(); }, 30); } }, '+ 항목 추가') : null);
  };
  paint();
  $('#pf-body').replaceChildren(
    h('label', { class: 'field' }, h('span', { class: 'field-label' }, '투표 질문'), question),
    h('div', { class: 'field' }, h('span', { class: 'field-label' }, `항목 (2~${POLL_MAX_OPTIONS}개)`), list),
    h('label', { class: 'check top' }, multi, '여러 개 고를 수 있게'),
    h('label', { class: 'field' }, h('span', { class: 'field-label' }, '마감일 (선택, 캘린더에 표시돼요)'), deadline));
  pf.inputs = { question, multi, deadline };
  openSheet($('#pform'));
  setTimeout(() => question.focus(), 320);
}
$('#pf-cancel').addEventListener('click', () => closeSheet($('#pform')));
$('#pf-save').addEventListener('click', async () => {
  const { question, multi, deadline } = pf.inputs;
  const q = question.value.trim();
  const opts = pf.options.map(t => t.trim()).filter(Boolean);
  if (!q) return toast('투표 질문을 적어 주세요');
  if (opts.length < 2) return toast('항목을 두 개 이상 적어 주세요');
  if (new Set(opts).size !== opts.length) return toast('같은 항목이 있어요');
  if (deadline.value && deadline.value < todayStr()) return toast('마감일은 오늘 이후로 골라 주세요');
  const p = { id: 'p' + uid(), question: q, options: opts.map((text, i) => ({ id: 'o' + i, text })), multi: multi.checked,
    deadline: deadline.value || null, closed: false, createdAt: Date.now(), updatedAt: Date.now() };
  const author = window.myAuthor && myAuthor();
  if (author) p.author = author;
  await savePoll(p);
  closeSheet($('#pform'));
  afterPollChange();
  setTimeout(() => openPoll(p), 300);
  toast('투표를 만들었어요');
});

function afterPollChange() {
  if ($('#plist').classList.contains('open')) renderPollList();
  if ($('#pdetail').classList.contains('open')) renderPoll();
  renderView();
}
