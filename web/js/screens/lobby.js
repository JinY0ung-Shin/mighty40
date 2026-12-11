// 로비 (DConnect 의 대기실): 좌석·AI·룰·채팅·관전자·강퇴·위임·시작
import { h } from '../util/dom.js';
import { openDialog, alertBox, confirmBox, promptBox, toast } from '../ui/modal.js';
import { createMenuBar } from '../ui/menubar.js';
import { createRuleChooser } from '../ui/rule-editor.js';
import { loadAiList, openAiInfo } from '../ui/ai-info.js';
import { formatRatio } from '../rule/describe.js';

const fmtRec = (r) => (r ? `주공:${r.wm}승${r.lm}패 프렌드:${r.wf}승${r.lf}패 야당:${r.wa}승${r.la}패` : '');
const winRate = (r) => { if (!r) return 0; const w = r.wm + r.wf + r.wa, l = r.lm + r.lf + r.la; return w + l ? Math.trunc(w * 100 / (w + l)) : 0; };

/** room.state 두 개를 비교해 입장/퇴장 시스템 메시지를 만든다 (원본 DConnect "님이 입장하였습니다 - 주공:…") */
export function diffRoomMessages(prev, next) {
  const out = [];
  if (!prev) return out;
  const map = (s) => { const m = new Map(); for (const x of s.seats ?? []) if (x.kind === 'human' && x.uid != null) m.set(x.uid, { nick: x.nick, rec: x.record, spec: false }); for (const x of s.spectators ?? []) m.set(x.uid, { nick: x.nick, spec: true }); return m; };
  const a = map(prev), b = map(next);
  for (const [uid, v] of b) if (!a.has(uid)) out.push(v.spec ? `${v.nick} 님이 관전자로 입장하였습니다` : `${v.nick} 님이 입장하였습니다 - ${fmtRec(v.rec)} 승률:${winRate(v.rec)}%`);
  for (const [uid, v] of a) if (!b.has(uid)) out.push(`${v.nick} 님이 퇴장하였습니다`);
  return out;
}

export default function mount(root, app) {
  const net = app.net;
  const log = h('div.chat-log', { role: 'log', 'aria-live': 'polite' });
  const seatsEl = h('div.seats'), specEl = h('div.specs'), ruleBox = h('div.rule-box'), actions = h('div.lobby-actions');
  const title = h('h2.room-title');
  let st = null, chooser = null, ais = [];
  app.lobbyChat ??= [];
  const addLine = (text, cls = '') => { app.lobbyChat.push({ text, cls }); if (app.lobbyChat.length > 300) app.lobbyChat.shift(); log.append(h(`div.line${cls ? '.' + cls : ''}`, text)); log.scrollTop = log.scrollHeight; };
  for (const l of app.lobbyChat) log.append(h(`div.line${l.cls ? '.' + l.cls : ''}`, l.text));
  const req = async (t, p) => { try { return await net.request(t, p); } catch (e) { alertBox(e.message || e.code); return null; } };

  const isHost = () => st && st.hostUid === net.me?.uid;

  function seatRow(s, i) {
    const you = st.you?.seat === s.seat && s.kind === 'human';
    const rec = s.record;
    const info = h('div.seat-info',
      h('span.badge', s.kind === 'human' ? (s.uid === st.hostUid ? '방장' : '사람') : s.kind === 'ai' ? '컴퓨터' : '빈자리'),
      h('strong', s.kind === 'empty' ? '(비어 있음)' : (s.nick ?? s.aiName ?? `컴퓨터${s.seat}`)), you ? h('span.you', ' (나)') : null,
      s.kind === 'human' && s.connected === false ? h('span.warn', ' 접속 끊김') : null,
      rec && s.kind === 'human' ? h('div.rec', `주공 ${formatRatio(rec.wm, rec.lm)} · 프렌드 ${formatRatio(rec.wf, rec.lf)} · 야당 ${formatRatio(rec.wa, rec.la)}`) : null);
    const btn = (label, fn, cls = '') => h(`button.btn${cls}`, { type: 'button', onclick: fn }, label);
    const acts = [];
    if (s.kind === 'empty') {
      if (isHost()) acts.push(btn('컴퓨터', async () => { if (!ais.length) ais = await loadAiList(app); const names = app.options.get('aiNames'); await req('room.seat', { seat: s.seat, kind: 'ai', name: names[(s.seat - 1) % 6] || `컴퓨터${s.seat}`, aiName: ais[0]?.name, aiSetting: app.options.get('aiSettings')[(s.seat - 1) % 6] || undefined }); }));
      if (st.you?.seat == null || st.you.spectator) acts.push(btn('앉기', () => req('room.sit', { seat: s.seat }), '.primary'));
    } else if (s.kind === 'ai' && isHost()) {
      acts.push(btn('정보/설정', async () => { if (!ais.length) ais = await loadAiList(app); const ai = ais.find((a) => a.name === s.aiName) ?? ais[0]; const r = await openAiInfo(app, ai, { setting: s.aiSetting }); if (r !== null) await req('room.seat', { seat: s.seat, kind: 'ai', aiName: s.aiName, aiSetting: r }); }),
        btn('이름 변경', async () => { const n = await promptBox('컴퓨터 이름', { value: s.nick ?? '', maxLength: 16 }); if (n) await req('room.seat', { seat: s.seat, kind: 'ai', name: n, aiName: s.aiName, aiSetting: s.aiSetting }); }),
        btn('비우기', () => req('room.seat', { seat: s.seat, kind: 'empty' })));
    } else if (s.kind === 'human') {
      if (you) acts.push(btn('일어나기(관전)', () => req('room.stand', {})));
      else if (isHost()) acts.push(btn('방장 위임', async () => { if (await confirmBox(`${s.nick} 님에게 방장을 넘길까요?`)) await req('room.transfer', { uid: s.uid }); }),
        btn('강퇴', () => kickDialog(s.uid, s.nick), '.danger'));
    }
    return h('div.seat', { class: s.kind }, h('span.no', `${i + 1}`), info, h('div.seat-acts', acts));
  }

  async function kickDialog(uid, nick) {
    const d = openDialog({ title: `${nick} 님 추방`, width: 340, body: h('p', '이 플레이어를 어떻게 할까요?'), buttons: [
      { label: '취소', value: 0 }, { label: '이 플레이어를 추방', value: 1 }, { label: '이 게임에서 영구적으로 추방', value: 2, primary: false }] });
    const v = await d.done; if (v) await req('room.kick', { uid, ban: v === 2 });
  }

  function render() {
    if (!st) return;
    title.textContent = `${st.name}  (${st.seats.filter((s) => s.kind !== 'empty').length}/${st.seats.length})`;
    seatsEl.replaceChildren(...st.seats.map(seatRow));
    const specs = st.spectators ?? [];
    const sp = st.settings?.allowSpectators;
    specEl.replaceChildren(h('h4', `관전자 : ${specs.length ? '' : '(없음)'}`),
      ...specs.map((x) => h('div.spec', x.nick, x.uid === net.me?.uid ? ' (나)' : '',
        isHost() && x.uid !== net.me?.uid ? h('button.btn', { type: 'button', onclick: () => kickDialog(x.uid, x.nick) }, '강퇴') : null)),
      isHost() ? h('div.row', h('button.btn', { type: 'button', onclick: async () => { const v = await new Promise((res) => openDialog({ title: '관전자', width: 320, body: h('p', `현재: 관전자 접속 ${sp ? '허용' : '거부'}`), buttons: [{ label: '취소', value: 0 }, { label: sp ? '관전자 접속 거부' : '관전자 접속 허용', value: 1 }, { label: '관전자 전부 추방', value: 2 }] }).done.then(res)); if (v === 1) await req('room.settings', { allowSpectators: !sp }); else if (v === 2) for (const x of specs) await req('room.kick', { uid: x.uid }); } }, `관전 ${sp ? '허용' : '거부'} (변경...)`)) : null);
    // 규칙
    if (!chooser) { chooser = createRuleChooser(app, { value: st.rule, readOnly: !isHost(), onChange: (s) => req('room.setRule', { rule: s }) }); ruleBox.replaceChildren(h('h4', '적용 규칙 :'), chooser.el); }
    else chooser.set(st.rule);
    const full = st.seats.every((s) => s.kind !== 'empty');
    actions.replaceChildren(
      isHost() ? h('button.btn.primary', { type: 'button', title: full ? '게임을 시작합니다' : '모든 좌석이 차 있어야 시작할 수 있습니다', onclick: () => { if (!full) { alertBox('모든 좌석이 차 있어야 시작할 수 있습니다 (빈 자리를 컴퓨터로 채우거나 사람을 기다리세요)'); return; } req('room.start', {}); } }, '시작') : h('span.note', '방장이 시작하기를 기다리는 중...'),
      isHost() ? h('button.btn', { type: 'button', onclick: settingsDialog }, '방 설정...') : null,
      h('button.btn', { type: 'button', onclick: leave }, '퇴장'));
  }

  async function settingsDialog() {
    const s = st.settings ?? {};
    const name = h('input', { type: 'text', value: st.name, maxLength: 30 }), pw = h('input', { type: 'password', placeholder: s.hasPassword ? '(변경 시에만 입력)' : '(없음)', maxLength: 20 });
    const to = h('input', { type: 'number', min: 0, max: 300, value: s.turnTimeout ?? 30 }), money = h('input', { type: 'number', min: 1, max: 1000, value: s.startMoney ?? 100 });
    const sp = h('input', { type: 'checkbox', checked: s.allowSpectators !== false });
    const hint = h('input', { type: 'checkbox', checked: !!s.allowHint });
    const d = openDialog({ title: '방 설정', width: 400, body: h('div.form', h('label.ctl', '방 이름 ', name), h('label.ctl', '비밀번호 ', pw), h('label.ctl', '입력 제한시간(초) ', to), h('label.ctl', '시작 점수 ', money), h('label.ctl', sp, ' 관전 허용'), h('label.ctl', hint, ' 힌트 허용')),
      buttons: [{ label: '취소', value: false }, { label: '확인', primary: true, onClick: async (dd) => { const p = { name: name.value.trim() || st.name, turnTimeout: Number(to.value) || 0, startMoney: Math.min(1000, Math.max(1, Math.round(Number(money.value)) || 100)), allowSpectators: sp.checked, allowHint: hint.checked }; if (pw.value) p.password = pw.value; await req('room.settings', p); dd.close(true); return false; } }] });
    return d.done;
  }
  async function leave() { net.send('room.leave', {}); app.lobbyChat = []; net.room = null; app.go('start'); }

  // ---- 채팅 ----
  const input = h('input', { type: 'text', maxLength: 200, placeholder: '채팅 (Enter)', 'aria-label': '채팅 입력' });
  const hist = []; let hi = 0;
  input.addEventListener('keydown', (e) => {
    if (e.key === 'Enter') { const t = input.value.trim(); if (!t) return; net.chat(t); hist.push(t); if (hist.length > app.options.get('chatBufferSize')) hist.shift(); hi = hist.length; input.value = ''; }
    else if (e.key === 'ArrowUp') { e.preventDefault(); if (hi > 0) input.value = hist[--hi]; input.select(); }
    else if (e.key === 'ArrowDown') { e.preventDefault(); input.value = hi < hist.length - 1 ? hist[++hi] : ''; if (hi >= hist.length - 1) hi = hist.length; }
  });
  const dupRe = /님이 (입장|퇴장|관전자로 입장)하였습니다/;
  const offChat = net.on('chat', (m) => {
    if (m.system || !m.from) { if (dupRe.test(m.text)) return; addLine(m.text, 'sys'); }
    else addLine(`${m.from.nick} : ${m.text}`);
  });
  let prev = null;
  const offState = net.on('room.state', (m) => {
    for (const t of diffRoomMessages(prev, m)) addLine(t, 'sys');
    prev = m; st = m; render();
  });
  const offClosed = net.on('room.closed', () => { app.lobbyChat = []; });

  const bar = createMenuBar(app, { inRoom: true, onHome: leave });
  root.append(h('div.screen.lobby', bar, h('main.lobby-main',
    h('section.lobby-left', title, seatsEl, specEl, ruleBox),
    h('section.lobby-right', h('h4', '채팅'), log, h('div.chat-in', input), actions))));
  if (net.room) { prev = null; st = net.room; render(); prev = net.room; }
  if (!net.ais) loadAiList(app).then((a) => { ais = a; }); else ais = net.ais;
  return { destroy() { offChat(); offState(); offClosed(); bar.destroy(); } };
}
