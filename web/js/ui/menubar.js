// 메뉴 모음 (Mighty.rc IDR_MAINFRAME): 게임(점수판 보기/옵션/초기 메뉴로/종료) · 도움말(도움말 F1/Mighty 정보)
import { h } from '../util/dom.js';

/**
 * @param {{inRoom?:boolean, onHome?:()=>void, onExit?:()=>void}} opts  inRoom=false 면 '초기 메뉴로' 비활성
 * @returns {HTMLElement & {destroy():void}}
 */
export function createMenuBar(app, { inRoom = false, onHome, onExit } = {}) {
  let openMenu = null;
  const close = () => { if (openMenu) { openMenu.classList.remove('open'); openMenu.querySelector('button').setAttribute('aria-expanded', 'false'); openMenu = null; } };
  const item = (label, fn, { disabled = false, title } = {}) => h('button.mi', { type: 'button', role: 'menuitem', disabled, title, onclick: () => { close(); fn(); } }, label);
  const menu = (label, items) => {
    const m = h('div.menu');
    const b = h('button.mb', { type: 'button', 'aria-haspopup': 'true', 'aria-expanded': 'false', onclick: (e) => { e.stopPropagation(); const was = openMenu === m; close(); if (!was) { m.classList.add('open'); b.setAttribute('aria-expanded', 'true'); openMenu = m; } } }, label);
    m.append(b, h('div.mlist', { role: 'menu' }, items));
    return m;
  };
  const el = h('nav.menubar', { 'aria-label': '메뉴' },
    menu('게임(G)', [
      item('점수판 보기(V)', () => app.openScoreboard(), { title: '점수판을 보이거나 감춥니다' }),
      item('옵션(O)...', () => app.openOptions(), { title: '게임의 옵션을 설정합니다' }),
      item('초기 메뉴로(I)', () => onHome?.(), { disabled: !inRoom, title: '현재 진행중인 게임을 종료하고 초기메뉴로 돌아갑니다' }),
      item('종료(X)', () => (onExit ? onExit() : app.net.disconnect()), { title: '연결을 끊습니다 (브라우저 탭은 직접 닫으세요)' })]),
    menu('도움말(H)', [item('도움말(H)...  F1', () => app.openHelp()), item('Mighty 정보(A)...', () => app.openAbout())]),
    h('button.mb.boss', { type: 'button', title: "보스키 (Pause)", onclick: () => app.toggleBoss() }, '보스키'));
  const onDoc = () => close();
  const onKey = (e) => { if (e.key === 'F1') { e.preventDefault(); app.openHelp(); } else if (e.key === 'Escape') close(); };
  document.addEventListener('click', onDoc); document.addEventListener('keydown', onKey);
  el.destroy = () => { document.removeEventListener('click', onDoc); document.removeEventListener('keydown', onKey); };
  return el;
}
