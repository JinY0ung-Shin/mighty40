// 시작 화면 (DStartUp): 나홀로 마이티 / 다함께 마이티(여기서 하기·다른 곳으로 접속) / 마이티는...
import { h } from '../util/dom.js';
import { openDialog, alertBox, toast } from '../ui/modal.js';
import { createMenuBar } from '../ui/menubar.js';
import { createRuleChooser } from '../ui/rule-editor.js';
import { decodeRule, STANDARD_RULE_STRING } from '../rule/codec.js';
import { WsTransport } from '../transport/ws.js';
import { LocalTransport } from '../transport/local.js';
import { openCreateRoomDialog } from './rooms.js';
import { loadAiList } from '../ui/ai-info.js';

const DESC = {
  main: ['마이티 게임을 종료합니다', '혼자서 컴퓨터와 마이티 게임을 합니다', '네트워크를 통해서 다른 사용자와 마이티 게임을 합니다', '마이티 정보를 보여줍니다'],
  multi: ['이전 메뉴로 돌아갑니다', '딜러가 되어 다른 사용자의 접속을 기다립니다', '다른 딜러에게 접속합니다', 'Mighty.Net 에 접속합니다'],
};
const BOOK_KEY = 'mighty40.addressBook';
export const loadAddressBook = () => { try { return JSON.parse(localStorage.getItem(BOOK_KEY) || '[]'); } catch { return []; } };
function pushAddress(a) { const l = [a, ...loadAddressBook().filter((x) => x !== a)].slice(0, 4); localStorage.setItem(BOOK_KEY, JSON.stringify(l)); }

/** 혼자하기: 온라인 AI 방 자동 구성 (room.create → room.seat ai × (n-1) → room.start) */
export async function startSolo(app, ruleStr) {
  await app.ensureConnected();
  let rule; try { rule = decodeRule(ruleStr); } catch { ruleStr = STANDARD_RULE_STRING; rule = decodeRule(ruleStr); }
  const ais = await loadAiList(app);
  const names = app.options.get('aiNames'), settings = app.options.get('aiSettings');
  await app.net.request('room.create', { name: `${app.net.me.nick}의 방`, rule: ruleStr, allowSpectators: false, solo: true });
  for (let i = 1; i < rule.nPlayerNum; i++) {
    await app.net.request('room.seat', { seat: i, kind: 'ai', name: names[i - 1] || `컴퓨터${i}`, aiName: ais[0]?.name, aiSetting: settings[i - 1] || undefined });
  }
  await app.net.request('room.start', {});
}

export default function mount(root, app) {
  let level = 'main';
  const status = h('div.statusbar', { role: 'status' }, '마이티 네트워크 4.0');
  const conn = h('span.conn');
  const nick = h('input', { type: 'text', maxLength: 16, value: app.options.get('playerName'), placeholder: '이름(별명)', 'aria-label': '플레이어의 이름', onchange: () => app.options.set('playerName', nick.value.trim()) });
  const menu = h('div.start-menu', { role: 'menu' });
  const title = h('h1.start-title', '마이티 게임을 시작합니다 !!');
  const sub = h('p.start-sub', '다른 사용자와 함께 합니다');

  const catchErr = (e) => alertBox(e?.message || String(e), '오류');
  const entries = {
    main: [
      ['마이티 끝내기', () => { app.net.disconnect(); toast('연결을 끊었습니다. 브라우저 탭을 닫으면 종료됩니다.'); }],
      ['나홀로 마이티', () => soloDialog().catch(catchErr)],
      ['다함께 마이티 (방 목록)', () => goRooms().catch(catchErr)],
      ['다른 서버로 접속', () => connectDialog().catch(catchErr)],
      ['마이티는...', () => app.openAbout()],
    ],
    multi: [
      ['이전 메뉴로', () => setLevel('main')],
      ['여기서 하기', () => hostHere().catch(catchErr)],
      ['다른곳으로 접속', () => connectDialog().catch(catchErr)],
      ['Mighty.Net (방 목록)', () => goRooms().catch(catchErr)],
    ],
  };
  function setLevel(l) { level = l; draw(); menu.querySelector('button')?.focus(); }
  function draw() {
    title.textContent = level === 'main' ? '마이티 게임을 시작합니다 !!' : '다른 사용자와 함께 합니다';
    menu.replaceChildren(...entries[level].map(([label, fn], i) => {
      const b = h('button.btn.big', { type: 'button', role: 'menuitem', onclick: () => { app.sound.play('chulk', true); fn(); } }, label);
      const say = () => { status.textContent = DESC[level][i]; };
      b.addEventListener('mouseenter', say); b.addEventListener('focus', say);
      return b;
    }));
  }
  async function ensure() { await app.ensureConnected(nick.value); }
  async function goRooms() { await ensure(); app.go('rooms'); }
  async function hostHere() { await ensure(); await openCreateRoomDialog(app); }

  async function soloDialog() {
    const ch = createRuleChooser(app, { value: app.options.get('lastRule'), onChange: (s) => app.options.set('lastRule', s) });
    const names = app.options.get('aiNames').slice(0, 6);
    const localOk = LocalTransport.available;
    const dlg = openDialog({
      title: '나홀로 마이티', width: 460, className: 'solo-dlg',
      body: h('div',
        h('p', '컴퓨터 플레이어와 혼자서 게임을 합니다.'),
        h('fieldset', h('legend', '실행 방식'),
          h('label.ctl', h('input', { type: 'radio', name: 'solomode', value: 'online', checked: !localOk }), ' 온라인 AI 방 (서버에서 실행)'),
          h(`label.ctl${localOk ? '' : '.dim'}`, { title: localOk ? '' : '이 환경에서는 사용할 수 없습니다 (SharedArrayBuffer/COOP·COEP 필요)' },
            h('input', { type: 'radio', name: 'solomode', value: 'local', disabled: !localOk, checked: localOk }), ' 오프라인 (내 브라우저에서 실행)')),
        h('h4', '규칙'), ch.el,
        h('p.note', `컴퓨터 이름: ${names.join(', ')}  (옵션 > 인공지능 에서 변경)`)),
      buttons: [{ label: '취소', value: false }, { label: '시작', primary: true, onClick: async (d) => {
        try {
          app.options.set('lastRule', ch.get());
          const mode = d.el.querySelector('input[name=solomode]:checked')?.value ?? 'online';
          await app.useTransport(mode === 'local' ? 'local' : 'ws');
          d.close(true); await startSolo(app, ch.get());
        } catch (e) { alertBox(e.message); }
        return false;
      } }],
    });
    return dlg.done;
  }

  async function connectDialog() {
    const book = loadAddressBook();
    const input = h('input', { type: 'text', list: 'addr-book', value: book[0] ?? '', autofocus: true, style: { width: '100%' }, 'aria-label': '서버 주소' });
    const dl = h('datalist#addr-book', book.map((a) => h('option', { value: a })));
    const msg = h('p.note', '');
    const dlg = openDialog({
      title: '접속할 서버의 주소를 입력하세요', width: 440,
      body: h('div', input, dl, h('p.note', '형식: 주소(:포트번호) 또는 ws://주소/ws\n예1: 123.45.123.45\n예2: www.snu.ac.kr:4111'), msg),
      buttons: [{ label: '취소', value: false }, { label: '확인', primary: true, onClick: async (d) => {
        const raw = input.value.trim(); if (!raw) return false;
        const url = /^wss?:\/\//.test(raw) ? raw : `${location.protocol === 'https:' ? 'wss' : 'ws'}://${raw.includes('/') ? raw : `${raw}/ws`}`;
        msg.textContent = '아래 주소로 접속중...'; app.net.disconnect();
        app.transportFactory = () => new WsTransport(url);
        try { await ensure(); pushAddress(raw); d.close(true); app.go('rooms'); } catch (e) { msg.textContent = `연결이 실패하였습니다 !  (${e.message || e.code})`; }
        return false;
      } }],
    });
    return dlg.done;
  }

  const bar = createMenuBar(app, { inRoom: false });
  const upd = () => { conn.textContent = { open: '접속됨', connecting: '접속 중...', reconnecting: '재접속 중...', closed: '연결 안 됨' }[app.net.status] ?? ''; };
  const offS = app.net.on('status', upd); upd();
  draw();
  root.append(h('div.screen.start', bar,
    h('main.start-main', h('div.start-panel.dsb', title, sub, h('label.ctl', '이름 ', nick), menu, h('div.start-conn', conn))), status));
  setTimeout(() => menu.querySelector('button:nth-child(2)')?.focus(), 0);
  return { destroy() { offS(); bar.destroy(); } };
}
