// 게임 화면: 메뉴바 + 보드 + 정보바(InfoBar) + 채팅 로그
import { h } from '../util/dom.js';
import { createMenuBar } from '../ui/menubar.js';
import { confirmBox } from '../ui/modal.js';
import { GameBoard } from '../game/board.js';
import { KIRUDA_ICONS } from '../game/cards.js';

export default function mount(root, app) {
  const net = app.net;
  const boardEl = h('div.board', { tabindex: -1 });
  const dsbEl = h('div.dsb-layer');
  const panelEl = h('div.panel-layer');
  const logEl = h('div.chat-log.dsb', { role: 'log', 'aria-live': 'polite', hidden: true });
  const tools = h('div.board-tools');
  boardEl.append(dsbEl, panelEl, logEl, tools);

  // ---- 정보바 ----
  const kImg = h('img', { alt: '', src: './assets/ui/nokiruda.png' });
  const kTxt = h('span');
  const minEl = h('span.ib-min');
  const prog = h('div.ib-prog', { role: 'progressbar' }, h('i'));
  const friendEl = h('span.ib-friend');
  const textEl = h('span.ib-text', { role: 'status' });
  const timerEl = h('span.ib-timer');
  const chatIn = h('input', { type: 'text', maxLength: 200, 'aria-label': '채팅 입력', placeholder: '채팅 (Enter 전송, Esc 닫기)' });
  const infobar = h('div.infobar', h('div.ib-kiruda', kImg, kTxt), minEl, prog, friendEl, textEl, h('div.ib-chat', chatIn), timerEl);
  const ib = {
    set(p) {
      if ('kiruda' in p) { kImg.src = `./assets/ui/${KIRUDA_ICONS[p.kiruda] ?? 'nokiruda'}.png`; kTxt.textContent = ''; }
      if ('min' in p) minEl.textContent = p.min > 0 ? String(p.min) : '';
      if ('goalStr' in p && p.goalStr && app.options.get('useTerm')) minEl.textContent = p.goalStr;
      if ('friend' in p) friendEl.textContent = p.friend ? `프렌드: ${p.friend}` : '';
      if ('text' in p) textEl.textContent = p.text;
      if ('progress' in p) { prog.firstChild.style.width = `${Math.round((p.progress ?? 0) * 100)}%`; prog.classList.remove('ind'); }
      if ('thinking' in p) prog.classList.toggle('ind', !!p.thinking);
    },
    onTimer(left) { timerEl.textContent = left == null ? '' : `${left}초`; },
  };

  // ---- 채팅 ----
  const hist = []; let hi = 0;
  const openChat = () => { infobar.classList.add('chatting'); chatIn.focus(); };
  const closeChat = () => { infobar.classList.remove('chatting'); chatIn.blur(); };
  chatIn.addEventListener('keydown', (e) => {
    e.stopPropagation();
    if (e.key === 'Enter') { const t = chatIn.value.trim(); if (t) { net.chat(t); hist.push(t); if (hist.length > app.options.get('chatBufferSize')) hist.shift(); hi = hist.length; } chatIn.value = ''; closeChat(); }
    else if (e.key === 'Escape') closeChat();
    else if (e.key === 'ArrowUp') { e.preventDefault(); if (hi > 0) chatIn.value = hist[--hi]; }
    else if (e.key === 'ArrowDown') { e.preventDefault(); chatIn.value = hi < hist.length - 1 ? hist[++hi] : ''; hi = Math.min(hist.length, hi + 1); }
  });
  const log = ({ nick, text, sys }) => {
    logEl.append(h('p', sys ? { class: 'sys' } : null, nick ? [h('b', `${nick}: `), text] : text));
    while (logEl.children.length > 100) logEl.firstChild.remove();
    logEl.scrollTop = logEl.scrollHeight;
  };
  const offChat = net.on('chat', (m) => { if (m.system || !m.from) log({ text: m.text, sys: true }); });

  const offErr = net.on('error', (m) => { if (m.code === 'ACT_REJECTED') board.onReject(m.reason, m.kind); });
  // ---- 보드 ----
  const board = new GameBoard(app, { boardEl, dsbEl, panelEl, infobar: ib, log, onSnap: (s) => app.openScoreboard({ players: s.players.filter((p) => p.num >= 0 || true), rule: s.rule, nPlayers: s.rule.nPlayerNum }) });
  // 점수판은 보일 때만 갱신된다 (toggleScoreboard 의 data 호출)

  const btn = (label, fn, title) => h('button.dsb-btn', { type: 'button', title, onclick: fn }, label);
  const logBtn = btn('채팅 기록', () => { logEl.hidden = !logEl.hidden; });
  tools.append(btn('채팅', openChat, '채팅 입력 (Enter)'), logBtn,
    btn('지난 트릭', () => board.showLastTrick(), '직전 트릭 보기'),
    btn('힌트', () => board.requestHint(), '추천 수 보기'));

  const leave = async () => {
    if (!(await confirmBox('게임을 나가시겠습니까?'))) return;
    net.send('room.leave', {}); net.room = null; app.go('start');
  };
  const bar = createMenuBar(app, { inRoom: true, onHome: leave });
  const screen = h('div.screen.game', bar, boardEl, infobar);
  root.append(screen);

  const onKey = (e) => {
    if (e.target.tagName === 'INPUT' || e.target.tagName === 'TEXTAREA') return;
    if (e.key === 'Enter') { if (board.inputs.active) board.onEnterKey(); else openChat(); }
    else if (e.key === 't' || e.key === 'T') openChat();
  };
  document.addEventListener('keydown', onKey);

  app.attachGameSink((m) => board.handle(m));
  return {
    destroy() {
      app.detachGameSink(); document.removeEventListener('keydown', onKey);
      offChat(); offErr(); board.destroy(); bar.destroy(); screen.remove();
    },
  };
}
