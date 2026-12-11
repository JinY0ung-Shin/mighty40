// 시작 화면: 이름 + 같이 하기(방 목록) / 혼자 하기 / 초대 링크 입장 / 새로고침 후 자동 복귀
import { h } from '../util/dom.js';
import { openDialog, alertBox, toast } from '../ui/modal.js';
import { createMenuBar } from '../ui/menubar.js';
import { createRuleChooser } from '../ui/rule-editor.js';
import { decodeRule, STANDARD_RULE_STRING } from '../rule/codec.js';
import { LocalTransport } from '../transport/local.js';
import { joinRoom } from './rooms.js';
import { loadAiList } from '../ui/ai-info.js';

/** 혼자하기: 온라인 AI 방 자동 구성 (room.create → room.seat ai × (n-1) → room.start) */
export async function startSolo(app, ruleStr) {
  await app.ensureConnected();
  if (app.net.room) throw new Error('이미 방에 들어가 있습니다. 방에서 나온 뒤 다시 시도하세요.');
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
  const status = h('div.statusbar', { role: 'status' }, '마이티 4.0');
  const conn = h('span.conn');
  const nick = h('input', { type: 'text', maxLength: 16, value: app.options.get('playerName'), placeholder: '이름(별명)', 'aria-label': '이름', autocomplete: 'nickname',
    onchange: () => app.options.set('playerName', nick.value.trim()), onkeydown: (e) => { if (e.key === 'Enter') (app.invite ? acceptInvite : goRooms)().catch(catchErr); } });
  const menu = h('div.start-menu', { role: 'menu' });
  const msg = h('p.start-sub', '');
  const catchErr = (e) => alertBox(e?.message || String(e), '오류');

  const needName = () => {
    const n = nick.value.trim();
    if (!n) { nick.focus(); throw new Error('이름(별명)을 입력하세요'); }
    app.options.set('playerName', n);
    return n;
  };
  async function online() {
    const n = needName();
    await app.useTransport('ws');
    // 이미 다른 이름으로 접속돼 있으면(자동 복귀 등) 그 세션을 끝내고 새 이름으로
    if (app.net.status === 'open' && app.net.me && app.net.me.nick.toLowerCase() !== n.toLowerCase() && !app.net.room) await app.net.bye();
    await app.ensureConnected(n);
  }
  async function goRooms() { await online(); if (!app.net.room) app.go('rooms'); }
  async function acceptInvite() {
    const id = app.invite;
    await online();
    if (app.net.room || app.net.me?.roomId) { app.clearInvite(); return; }   // 이미 어떤 방에 있으면 그 방으로 복귀 (room.state 가 화면을 옮긴다)
    try { await app.net.request('rooms.list'); } catch { /* push 로도 온다 */ }
    const r = (app.net.rooms ?? []).find((x) => x.roomId === id);
    app.clearInvite();
    if (!r) { alertBox('초대받은 방이 이미 닫혔습니다. 방 목록에서 다른 방을 찾아보세요.'); app.go('rooms'); return; }
    await joinRoom(app, r, false);
  }

  function draw() {
    const items = [];
    if (app.invite) items.push(['초대받은 방에 입장', acceptInvite, true]);
    items.push(['같이 하기 (방 목록)', goRooms, !app.invite], ['혼자 하기 (컴퓨터와)', soloDialog, false], ['마이티는...', async () => app.openAbout(), false]);
    menu.replaceChildren(...items.map(([label, fn, primary]) => h(`button.btn.big${primary ? '.primary' : ''}`, { type: 'button', role: 'menuitem',
      onclick: () => { app.sound.play('chulk', true); fn().catch(catchErr); } }, label)));
    msg.textContent = app.invite ? `${app.invite}번 방에 초대받았습니다. 이름을 확인하고 입장하세요.` : '방을 만들거나 열린 방에 들어가 다른 사람과 함께 합니다';
  }

  async function soloDialog() {
    const ch = createRuleChooser(app, { value: app.options.get('lastRule'), onChange: (s) => app.options.set('lastRule', s) });
    const names = app.options.get('aiNames').slice(0, 6);
    const localOk = LocalTransport.available;
    const dlg = openDialog({
      title: '혼자 하기', width: 460, className: 'solo-dlg',
      body: h('div',
        h('p', '컴퓨터 플레이어와 혼자서 게임을 합니다.'),
        h('fieldset', h('legend', '실행 방식'),
          h(`label.ctl${localOk ? '' : '.dim'}`, { title: localOk ? '' : '이 브라우저에서는 사용할 수 없습니다' },
            h('input', { type: 'radio', name: 'solomode', value: 'local', disabled: !localOk, checked: localOk }), ' 내 브라우저에서 (인터넷이 끊겨도 됨)'),
          h('label.ctl', h('input', { type: 'radio', name: 'solomode', value: 'online', checked: !localOk }), ' 서버에서')),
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

  const bar = createMenuBar(app, { inRoom: false });
  const upd = () => { conn.textContent = { open: `접속됨${app.net.me ? ` - ${app.net.me.nick}` : ''}`, connecting: '접속 중...', reconnecting: '재접속 중...', closed: '' }[app.net.status] ?? ''; };
  const offS = app.net.on('status', upd); const offW = app.net.on('welcome', upd); upd();
  draw();
  root.append(h('div.screen.start', bar,
    h('main.start-main', h('div.start-panel.dsb', h('h1.start-title', '마이티 4.0'), msg, h('label.ctl', '이름 ', nick), menu, h('div.start-conn', conn))), status));
  setTimeout(() => (nick.value.trim() ? menu.querySelector('button') : nick)?.focus(), 0);
  return { destroy() { offS(); offW(); bar.destroy(); } };
}
