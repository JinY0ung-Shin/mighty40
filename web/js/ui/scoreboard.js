// 점수판(DScoreBoard, 떠 있는 작은 창) + 네트워크 게임 전적(DDetailScore)
import { h } from '../util/dom.js';
import { openDialog, confirmBox } from './modal.js';
import { formatMoney, formatRatio } from '../rule/describe.js';

let win = null, last = null, appRef = null;
const POS_KEY = 'mighty40.scoreboardPos';

/**
 * data: {nPlayers, players:[{name, money, record:{wm..la}, recordAll}], network?:bool}  (= snap 의 players 를 그대로 넘겨도 됨: {players, rule})
 * data 없이 호출 = 보이기/감추기 토글. data 와 함께 호출 = 내용 갱신(보이는 중일 때만 다시 그림).
 */
export function toggleScoreboard(app, data) {
  appRef = app;
  if (data !== undefined) { last = data; if (win) render(); return !!win; }
  if (win) { closeBoard(); return false; }
  openBoard(); return true;
}
export function setScoreboardData(app, data) { appRef = app; last = data; if (win) render(); }

function closeBoard() { win?.remove(); win = null; appRef?.options.set('showScoreboard', false); }
function openBoard() {
  let pos = { x: 40, y: 60 }; try { Object.assign(pos, JSON.parse(localStorage.getItem(POS_KEY) || '{}')); } catch { /* */ }
  const head = h('div.sb-head', { tabindex: 0 }, h('span', '전적'), h('button', { type: 'button', 'aria-label': '점수판 닫기', onclick: closeBoard }, '×'));
  win = h('div.scoreboard.dsb', { role: 'dialog', 'aria-label': '전적', style: { left: `${Math.max(0, pos.x)}px`, top: `${Math.max(0, pos.y)}px` } }, head, h('div.sb-body'));
  document.body.append(win);
  // 드래그 이동 (마우스/터치)
  head.addEventListener('pointerdown', (e) => {
    if (e.target.tagName === 'BUTTON') return;
    const sx = e.clientX - win.offsetLeft, sy = e.clientY - win.offsetTop; head.setPointerCapture(e.pointerId);
    const mv = (ev) => { win.style.left = `${Math.max(0, ev.clientX - sx)}px`; win.style.top = `${Math.max(0, ev.clientY - sy)}px`; };
    const up = () => { head.removeEventListener('pointermove', mv); head.removeEventListener('pointerup', up); localStorage.setItem(POS_KEY, JSON.stringify({ x: win.offsetLeft, y: win.offsetTop })); };
    head.addEventListener('pointermove', mv); head.addEventListener('pointerup', up);
  });
  appRef?.options.set('showScoreboard', true);
  render();
}

function render() {
  const body = win.querySelector('.sb-body');
  const o = appRef.options.v;
  const players = last?.players ?? [];
  const n = last?.nPlayers ?? last?.rule?.nPlayerNum ?? players.length;
  const net = last ? last.network !== false : false;           // 온라인에서는 항상 통산 전적 열 표시
  const cols = ['이름', o.moneyAsSupport ? '지지율' : '비자금', '주공전적', '프렌드전적', '야당전적', '종합전적'];
  if (net) cols.push('통산주공전적', '통산프렌드전적', '통산야당전적', '통산종합전적');
  const rec = (r) => r ?? { wm: 0, lm: 0, wf: 0, lf: 0, wa: 0, la: 0 };
  const rows = players.map((p) => {
    const c = rec(p.record), a = rec(p.recordAll);
    const row = [p.name, formatMoney(p.money ?? 0, n, o.moneyAsSupport), formatRatio(c.wm, c.lm), formatRatio(c.wf, c.lf), formatRatio(c.wa, c.la),
      formatRatio(c.wm + c.wf + c.wa, c.lm + c.lf + c.la)];
    if (net) row.push(formatRatio(a.wm, a.lm), formatRatio(a.wf, a.lf), formatRatio(a.wa, a.la), formatRatio(a.wm + a.wf + a.wa, a.lm + a.lf + a.la));
    return row;
  });
  body.replaceChildren(rows.length
    ? h('table', h('thead', h('tr', cols.map((c) => h('th', c)))), h('tbody', rows.map((r) => h('tr', r.map((c, i) => h(i ? 'td' : 'th', { scope: i ? null : 'row' }, c))))))
    : h('p.note', '아직 게임이 시작되지 않았습니다'));
}

// ---- DDetailScore: 네트워크 게임 전적 (2~7마별 승/패, 이 브라우저에 누적) ----
const DS_KEY = 'mighty40.detailScore';
/** {2:{m:[w,l],f:[w,l],a:[w,l]}, ...} */
export function loadDetailScore() { try { return JSON.parse(localStorage.getItem(DS_KEY) || '{}'); } catch { return {}; } }
/** 게임 화면이 정산 때 호출: recordAll(통산) 값으로 해당 인원수 전적을 갱신 (원본 ~CPlayerHuman) */
export function saveDetailScore(nPlayers, recordAll) {
  const d = loadDetailScore();
  d[nPlayers] = { m: [recordAll.wm, recordAll.lm], f: [recordAll.wf, recordAll.lf], a: [recordAll.wa, recordAll.la] };
  localStorage.setItem(DS_KEY, JSON.stringify(d));
}
export function openDetailScore(app) {
  const body = h('div.detail-score');
  const draw = () => {
    const d = loadDetailScore();
    body.replaceChildren(...[2, 3, 4, 5, 6, 7].map((n) => {
      const e = d[n] ?? {}; const f = (k) => { const [w, l] = e[k] ?? [0, 0]; return `${w}승${l}패`; };
      return h('div.ds-cell', h('h4', `${n} 마`), h('dl', h('dt', '주공 :'), h('dd', f('m')), n > 2 ? [h('dt', '프렌드 :'), h('dd', f('f'))] : null, h('dt', '야당 :'), h('dd', f('a'))));
    }));
  };
  draw();
  return openDialog({
    title: '네트워크 게임 전적', body, width: 420,
    buttons: [
      { label: '기록 삭제', title: '지금까지의 기록을 지웁니다', onClick: async () => { if (await confirmBox('지금까지 쌓아왔던 전적을 삭제하겠습니까?')) { localStorage.removeItem(DS_KEY); draw(); } return false; } },
      { label: '확인', primary: true },
    ],
  }).done;
}
