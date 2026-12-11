// 정보(About) 및 도움말(F1)
import { h } from '../util/dom.js';
import { openDialog } from './modal.js';

export function openAboutDialog(app) {
  return openDialog({
    title: '마이티 정보', width: 380,
    body: h('div.about',
      h('img', { src: 'assets/ui/mighty.png', alt: '', width: 32, height: 32 }),
      h('h3', ' 마이티 네트워크 4.0'),
      h('p', 'Mighty Network 4.0 (웹 포팅)\n마이티 네트워크 4.0 4.0.1.38'),
      h('p', 'Copyright (C) 1999 장문성 (sw6ueyz@hitel.net)\n2006 - 2011 UPnL'),
      h('p', 'ver 3.21 by puzzlet\nver 4.0 by Yoshi-TS4'),
      h('p.note', '마이티 네트워크 4.0.1.38 (2011-03-19)')),
    buttons: [{ label: '확인', primary: true }],
  }).done;
}

export function openHelpDialog(app) {
  const li = (...a) => h('li', ...a);
  return openDialog({
    title: '도움말', width: 520,
    body: h('div.help-text',
      h('h3', '마이티란?'), h('p', '다섯 명이 하는 트릭 테이킹 카드 게임입니다. 선거로 주공이 정해지고, 주공은 프렌드를 불러 여당을 이루어 목표 점수 이상을 얻으면 이깁니다. (2~7마 지원, 규칙은 지방마다 다르며 규칙 편집기에서 바꿀 수 있습니다)'),
      h('h3', '조작법'),
      h('ul',
        li('카드를 클릭(터치)하면 냅니다. 낼 수 없는 카드는 흐리게 표시됩니다.'),
        li('선이 조커나 조커콜을 낼 때는 무늬/조커콜 여부를 묻는 선택 상자가 나타납니다.'),
        li('방향키 ←→ 로 카드를 고르고 Enter 로 냅니다. Tab 으로 버튼 이동.'),
        li('카드에 커서를 가만히 두면 카드 설명(툴팁)이 표시됩니다.'),
        li('아래쪽 정보바의 입력창에서 Enter 로 채팅, ↑↓ 로 이전 입력을 불러옵니다.'),
        li("보스키: 'Pause' 키 (또는 Ctrl+Alt+B) 로 화면을 감춥니다."),
        li('F1: 이 도움말')),
      h('h3', '옵션'), h('p', '게임 메뉴의 옵션에서 카드 정렬, 배경, 속도, 소리, 규칙 등을 바꿀 수 있습니다. 설정은 이 브라우저에 저장됩니다.')),
    buttons: [{ label: '확인', primary: true }],
  }).done;
}
