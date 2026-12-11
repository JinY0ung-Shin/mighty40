// 보스키 (원본 Mighty.cpp: Pause 키 → 4종 가짜 메시지 상자 / 0 = 임의). 아무 키나 클릭으로 해제(Pause 다시 누름 포함).
import { h } from '../util/dom.js';

const FAKES = [
  { title: '내 컴퓨터', icon: '✖', text: '현재 폴더가 가장 상위 폴더입니다.\n바탕 화면을 보려면 열려 있는 창을 아이콘 표시하십시오.', win: '내 컴퓨터' },
  { title: '내 컴퓨터', icon: '✖', text: 'msimg32.dll을(를) 지울 수 없습니다: 공유 위반입니다.\n\n원본이나 대상 프로그램이 실행중인것 같습니다.', win: '내 컴퓨터' },
  { title: 'Microsoft Internet Explorer', icon: '✖', text: 'http://www.microsoft.com 사이트를 열 수 없습니다.\n\n서버에 연결할 수 없습니다.', win: 'Microsoft Internet Explorer' },
  { title: 'util.zip(www.microsoft.com)', icon: 'i', text: '다운로드 완료', win: 'Microsoft Internet Explorer' },
];
let layer = null, savedTitle = '';

export function pickBoss(type, rnd = Math.random) { return type === 0 ? Math.floor(rnd() * 4) : Math.min(3, Math.max(0, type - 1)); }

export function toggleBoss(app) {
  if (layer) { hideBoss(); return false; }
  const f = FAKES[pickBoss(app.options.get('bossType'))];
  savedTitle = document.title; document.title = f.win;
  layer = h('div#bosskey.on', { tabindex: 0, role: 'alertdialog', 'aria-label': f.title },
    h('div.fakewin', h('div.fakebar', f.title), h('div.fakebody', h('span.fakeicon', f.icon), h('p', f.text)), h('button', { type: 'button', onclick: hideBoss }, '확인')));
  document.body.append(layer);
  layer.focus();
  layer.addEventListener('keydown', (e) => { if (e.key === 'Enter' || e.key === 'Escape' || e.key === 'Pause') { e.preventDefault(); hideBoss(); } });
  for (const a of document.querySelectorAll('audio')) a.pause();
  return true;
}
export function hideBoss() { layer?.remove(); layer = null; if (savedTitle) document.title = savedTitle; }
