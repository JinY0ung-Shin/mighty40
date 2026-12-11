// 정산 화면 (원본 DReport): 지지율/점수 변화, 분석, 전적, 통산전적, 게임 끝(최종 결과)
import { h } from '../util/dom.js';
import { formatMoney } from '../rule/describe.js';

const pct = (w, l) => { const perm = w + l === 0 ? 0 : Math.floor((w * 1000) / (w + l)); return `${Math.floor(perm / 10)}.${perm % 10}%`; };

/**
 * @param {{report:object, snap:object, myId:number, options:object, canContinue:boolean, onAnswer:(cont:boolean)=>void, onClose:()=>void, sound:(n:string,stop?:boolean)=>void}} o
 * myId: 내 id (관전자 -1)
 */
export function buildReport({ report, snap, myId, options, canContinue, onAnswer, onClose, sound }) {
  const players = snap.players.filter((p) => p.num >= 0 || !snap.dead?.includes(p.id));
  const alive = snap.players.filter((p) => !(snap.dead ?? []).includes(p.id));
  const nPlayerNum = snap.rule.nPlayerNum;
  const asSupport = options.get('moneyAsSupport');
  const master = report.master ?? snap.master, friend = report.friend ?? snap.friend;
  const isDef = (p) => p.id === master || (friend >= 0 && p.id === friend);
  const defWin = !!report.defWin;
  const meDef = myId >= 0 ? (myId === master || myId === friend) : true;
  const win = myId >= 0 ? (defWin === meDef) : defWin;     // 관전자는 여당 기준
  // per-num/per-id 배열을 사람에게 매핑 (길이가 살아있는 인원이면 num 순, 아니면 id 순)
  const pick = (arr, p) => {
    if (!Array.isArray(arr)) return undefined;
    if (arr.length === alive.length && alive.length !== snap.players.length) return arr[p.num];
    return arr[arr.length === snap.players.length ? p.id : (p.num >= 0 ? p.num : p.id)];
  };
  const moneyAfter = (p) => pick(report.money, p) ?? p.money;
  const moneyBefore = (p) => pick(report.moneyBefore, p) ?? p.prevMoney;
  const hist = (k, p) => { const a = report.history?.[k]; return a ? pick(a, p) ?? 0 : (k === 4 ? pick(report.contrib, p) ?? 0 : 0); };
  const gameOver = alive.some((p) => moneyAfter(p) <= 0);
  const rec = (p, all) => { const r = report.records?.find((x) => x.id === p.id); return (all ? (r?.recordAll ?? p.recordAll) : (r?.record ?? p.record)) ?? { wm: 0, lm: 0, wf: 0, lf: 0, wa: 0, la: 0 }; };
  const me = myId >= 0 ? snap.players[myId] : null;
  let rank = 1; if (me) for (const p of snap.players) if (p.id !== me.id && moneyAfter(p) > moneyAfter(me)) rank++;
  const network = true;

  let page = 0;
  const root = h('div.report.dsb', { role: 'dialog', 'aria-label': '정산' });
  const rows = (fn, extraHead) => {
    const order = [...alive].sort((a, b) => (isDef(b) - isDef(a)));
    return h('table', extraHead ? h('thead', h('tr', extraHead)) : null, h('tbody', order.map((p) => h(`tr.${isDef(p) ? 'def' : 'att'}${p.id === myId ? '.me' : ''}`, fn(p)))));
  };
  const pageContent = () => {
    if (gameOver && page === 3) {
      const gr = (me ?? snap.players[0]).recordAll ?? {};
      const w = gr.wa + gr.wf + gr.wm, l = gr.la + gr.lf + gr.lm;
      return h('div', h('h2', '최종 결과'),
        h('p', `주공 : ${gr.wm} 승 ${gr.lm} 패 (${pct(gr.wm, gr.lm)})`), h('p', `프렌드 : ${gr.wf} 승 ${gr.lf} 패 (${pct(gr.wf, gr.lf)})`), h('p', `야당 : ${gr.wa} 승 ${gr.la} 패 (${pct(gr.wa, gr.la)})`),
        h('hr'), h('p.strong2', { style: { textAlign: 'center', fontSize: '1.3em' } }, `${w} 승 ${l} 패 (${pct(w, l)})`), h('div.big', `${rank} 등`));
    }
    if (page === 0) {
      const two = nPlayerNum === 2;
      return h('div', h('p', two ? `${snap.goal.minScore} 턴 공약에 ${report.defPointed} 턴 득점` : `${snap.goal.minScore} 장 공약에 ${report.defPointed} 장 득점`),
        h('p.calc', `[기본]: ${report.calcMethod?.[0] ?? ''}`), h('p.calc', { style: { paddingLeft: '2em' } }, report.calcMethod?.[1] ?? ''),
        rows((p) => [h('td', p.name), h('td', pick(report.expr, p) ?? ''), h('td', '->'), h('td.strong1', formatMoney(moneyAfter(p), nPlayerNum, asSupport))], [h('th', ''), h('th', '계산'), h('th', ''), h('th', asSupport ? '지지율' : '점수')]));
    }
    if (page === 1) return rows((p) => [h('td', p.name), ...[0, 1, 2].map((k) => h('td', String(hist(k, p)))), h('td', `${hist(3, p)}%`), h('td', `${hist(4, p)}%`)], [h('th', ''), ...['득점', '도움', '실점', '점유율', '팀공헌도'].map((t) => h('th', t))]);
    const all = page === 3;
    return h('div', all ? null : null, rows((p) => { const r = rec(p, all); return [h('td', p.name), h('td', `${r.wm}/${r.lm}`), h('td', `${r.wf}/${r.lf}`), h('td', `${r.wa}/${r.la}`), h('td.strong2', `${r.wm + r.wf + r.wa}/${r.lm + r.lf + r.la}`)]; }, [h('th', all ? '통산 승/패' : '승/패'), h('th', '주공'), h('th', '프렌드'), h('th', '야당'), h('th', '전체')]));
  };
  const render = () => {
    const tabs = [['지지율변화', 0], nPlayerNum !== 2 ? ['분석보기', 1] : null, ['전적보기', 2], network ? ['통산전적', 3] : null].filter(Boolean);
    const title = gameOver && page === 3 ? '- 게임 끝 -' : myId < 0 ? (defWin ? '여당 승' : '야당 승') : win ? '승리 !' : '패배 !';
    const foot = h('div.foot');
    if (!canContinue) foot.append(h('button.dsb-btn.go', { type: 'button', onclick: () => onClose() }, '닫기'));
    else if (!gameOver) foot.append(h('button.dsb-btn', { type: 'button', onclick: () => onAnswer(false) }, '은퇴'), h('button.dsb-btn.go', { type: 'button', onclick: () => onAnswer(true) }, '   확인   '));
    else if (page !== 3) foot.append(h('button.dsb-btn.go', { type: 'button', onclick: () => { page = 3; render(); } }, '   게임 끝   '));
    else foot.append(h('button.dsb-btn.go', { type: 'button', onclick: () => onAnswer(false) }, '   확인   '));
    root.replaceChildren(
      h(`h2.${win ? 'win' : 'lose'}`, title),
      h('div.tabs', { role: 'tablist' }, tabs.map(([t, i]) => h('button.dsb-btn', { type: 'button', role: 'tab', 'aria-selected': String(page === i), class: page === i ? 'on' : '', onclick: () => { page = i; render(); } }, i === 0 && !asSupport ? '점수변화' : t))),
      pageContent(), foot);
    root.querySelector('.foot .go')?.focus();
  };
  sound(win ? 'win' : 'lose', true);
  render();
  return root;
}
