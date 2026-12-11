// 방 목록 + 방 만들기 (DConnect 의 접속/호스트 부분)
import { h } from '../util/dom.js';
import { openDialog, alertBox, promptBox } from '../ui/modal.js';
import { createMenuBar } from '../ui/menubar.js';
import { createRuleChooser } from '../ui/rule-editor.js';
import { ruleSummary } from '../rule/describe.js';
import { decodeRule } from '../rule/codec.js';

/** 서버 에러코드 -> 원본 DConnect 문구 */
export function joinErrorText(e) {
  const map = { ROOM_FULL: '이미 인원이 다 찼습니다', NAME_TAKEN: '같은 이름이 존재합니다', DUPLICATE_NICK: '같은 이름이 존재합니다', ACCESS_DENIED: '접근이 거부되었습니다', BAD_PASSWORD: '접근이 거부되었습니다 (비밀번호)', SPECTATE_DENIED: '관전자를 허용하지 않습니다', NO_SPECTATORS: '관전자를 허용하지 않습니다', ROOM_NOT_FOUND: '방을 찾을 수 없습니다', KICKED: '게임에서 추방당했습니다 !!' };
  return map[e?.code] ?? e?.msg ?? e?.message ?? '유저가 불량합니다';
}

export function roomRuleText(r) {
  if (r.ruleSummary) return r.ruleSummary;
  try { return ruleSummary(decodeRule(r.rule)); } catch { return r.rule ?? ''; }
}

/** 방 만들기 대화상자 → room.create (+ room.settings) */
export function openCreateRoomDialog(app) {
  const o = app.options;
  const name = h('input', { type: 'text', value: `${app.net.me?.nick ?? o.get('playerName') ?? ''}의 방`, maxLength: 30, autofocus: true });
  const pw = h('input', { type: 'password', maxLength: 20, autocomplete: 'off' });
  const timeout = h('input', { type: 'number', min: 0, max: 300, value: 30 });
  const spec = h('input', { type: 'checkbox', checked: o.get('observer') });
  const ch = createRuleChooser(app, { value: o.get('lastRule'), onChange: (s) => o.set('lastRule', s) });
  return openDialog({
    title: '방 만들기 (딜러가 되어 다른 사용자의 접속을 기다립니다)', width: 480,
    body: h('div.form', h('label.ctl', '방 이름 ', name), h('label.ctl', '비밀번호(선택) ', pw), h('label.ctl', '입력 제한시간(초, 0=무제한) ', timeout),
      h('label.ctl', spec, ' 관전 허용'), h('h4', '규칙'), ch.el),
    buttons: [{ label: '취소', value: false }, { label: '만들기', primary: true, onClick: async (d) => {
      try {
        o.set({ lastRule: ch.get(), observer: spec.checked });
        await app.net.request('room.create', { name: name.value.trim() || '마이티', rule: ch.get(), password: pw.value || undefined, turnTimeout: Number(timeout.value) || 0, allowSpectators: spec.checked });
        d.close(true);
      } catch (e) { alertBox(e.message || e.code); }
      return false;
    } }],
  }).done;
}

export async function joinRoom(app, r, spectate) {
  let password;
  if (r.hasPassword) { password = await promptBox('이 방은 비밀번호가 필요합니다', { title: '비밀번호', maxLength: 20 }); if (password === null || password === undefined) return; }
  try { await app.net.request('room.join', { roomId: r.roomId, password, spectate: !!spectate }); }
  catch (e) { alertBox(joinErrorText(e), '연결이 실패하였습니다 !'); }
}

export default function mount(root, app) {
  const body = h('tbody');
  const note = h('p.note', '');
  const spectateOnly = h('input', { type: 'checkbox' });
  const draw = () => {
    const rooms = app.net.rooms ?? [];
    body.replaceChildren(...(rooms.length ? rooms.map((r) => h('tr',
      h('td', r.name, r.hasPassword ? h('span', { title: '비밀번호 있음' }, ' [잠김]') : null),
      h('td', r.hostNick), h('td', `${r.players}/${r.maxPlayers}`), h('td', String(r.spectators ?? 0)), h('td.rule', roomRuleText(r)),
      h('td', r.state === 'playing' ? '게임 중' : '대기 중'),
      h('td.act', h('button.btn', { type: 'button', onclick: () => joinRoom(app, r, spectateOnly.checked || r.players >= r.maxPlayers || r.state === 'playing') }, spectateOnly.checked || r.players >= r.maxPlayers ? '관전' : '입장'),
        r.state === 'playing' || r.players >= r.maxPlayers ? null : h('button.btn', { type: 'button', onclick: () => joinRoom(app, r, true) }, '관전'))))
      : [h('tr', h('td', { colSpan: 7 }, '열려 있는 방이 없습니다. 방을 만들어 보세요.'))]));
  };
  const refresh = async () => { try { await app.net.request('rooms.list'); } catch { /* 서버가 push 만 지원 */ } draw(); };
  const offR = app.net.on('rooms', draw);
  const bar = createMenuBar(app, { inRoom: false });
  root.append(h('div.screen.rooms', bar, h('main.rooms-main',
    h('div.rooms-head', h('h2', `방 목록 - ${app.net.me?.nick ?? ''}`), h('div.btns',
      h('label.ctl', spectateOnly, ' 관전자로 접속'),
      h('button.btn', { type: 'button', onclick: refresh }, '새로고침'), h('button.btn.primary', { type: 'button', onclick: () => openCreateRoomDialog(app) }, '방 만들기'),
      h('button.btn', { type: 'button', onclick: () => { app.net.disconnect(); app.go('start'); } }, '이전 메뉴로'))),
    h('div.table-wrap', h('table.rooms', h('thead', h('tr', ['방 이름', '방장', '인원', '관전', '규칙', '상태', ''].map((c) => h('th', c)))), body)), note)));
  draw();
  return { destroy() { offR(); bar.destroy(); } };
}
