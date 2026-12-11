// 앱 셸: 옵션/소리/네트워크 세션 소유, 화면 전환, 테마 적용, 보스키.
import { Options } from './store/options.js';
import { Sound } from './util/sound.js';
import { Net } from './net.js';
import { WsTransport } from './transport/ws.js';
import { LocalTransport } from './transport/local.js';
import { clear } from './util/dom.js';
import { toast, alertBox } from './ui/modal.js';

// 화면 이름 -> 모듈. 각 모듈은 `export default function mount(root, app, params) { return {destroy?()} }`
const SCREENS = {
  start: () => import('./screens/start.js'),
  rooms: () => import('./screens/rooms.js'),
  lobby: () => import('./screens/lobby.js'),
  game: () => import('./screens/game.js'),
};

export class App {
  constructor(root, { transportFactory } = {}) {
    this.root = root;
    this.options = new Options();
    this.sound = new Sound(this.options);
    const useLocal = new URLSearchParams(globalThis.location?.search ?? '').get('transport') === 'local';
    this.transportFactory = transportFactory ?? (() => (useLocal ? new LocalTransport() : new WsTransport()));
    this.net = new Net(() => this.transportFactory());
    this.screenName = null; this.screen = null; this._navSeq = 0;
    this.gameSink = null; this.gameBuf = [];
    this.toast = toast;
  }

  /** 'ws'(서버) / 'local'(브라우저 안 WASM) 전송으로 바꾼다. 이미 같은 종류면 그대로 둔다. */
  async useTransport(kind) {
    if (this.net.transport?.kind === (kind === 'local' ? 'local' : 'ws') && this.net.status !== 'closed') return;   // 이미 (재)접속 중
    this.net.disconnect();
    this.transportFactory = kind === 'local' ? () => new LocalTransport() : () => new WsTransport();
  }

  start() {
    this.applyTheme();
    this.options.on('change', (keys) => { this.applyTheme(); this.emitOptionChange?.(keys); });
    this.#wireNet();
    this.#wireBossKey();
    // 첫 사용자 제스처에서 오디오 잠금 해제
    addEventListener('pointerdown', () => this.sound.unlock(), { once: true });
    const q = new URLSearchParams(globalThis.location?.search ?? '');
    this.invite = Number.parseInt(q.get('room') ?? '', 10) || null;      // 초대 링크 ?room=번호
    this.go('start');
    this.#resume();
  }

  /** 이 서버에 남은 세션(새로고침 전 접속)이 있으면 자동으로 다시 붙는다. 방/게임 중이었다면 room.state 가 그 화면으로 옮긴다. */
  async #resume() {
    const name = (this.options.get('playerName') ?? '').trim();
    const probe = this.transportFactory();
    if (!name || probe.kind !== 'ws' || !this.net.hasSavedSession(probe)) return;
    try { await this.ensureConnected(name); } catch { /* 시작 화면에 그대로 남는다 */ }
  }

  /** 초대 링크로 입장을 끝냈으면 주소창에서 ?room= 을 지운다 (새로고침 시 다시 입장 시도하지 않게) */
  clearInvite() {
    this.invite = null;
    try { const u = new URL(location.href); u.searchParams.delete('room'); history.replaceState(null, '', u); } catch { /* */ }
  }
  /** 방에서 나간다. 혼자 하던 방이면 시작 화면, 여럿이 하던 방이면 방 목록으로. */
  leaveRoom() {
    const r = this.net.room;
    const solo = this.net.transport?.kind === 'local' || !r || (r.seats ?? []).filter((s) => s.kind === 'human').length <= 1;
    try { this.net.send('room.leave', {}); } catch { /* 이미 끊김 */ }
    this.net.room = null; this.lobbyChat = [];
    this.go(solo ? 'start' : 'rooms');
  }
  /** 현재 방의 초대 링크 */
  inviteUrl(roomId) {
    const u = new URL(location.href); const keep = ['ws', 'transport'].map((k) => [k, u.searchParams.get(k)]);   // 다른 서버 주소 지정은 유지
    u.search = ''; u.hash = '';
    for (const [k, v] of keep) if (v) u.searchParams.set(k, v);
    u.searchParams.set('room', String(roomId)); return u.href;
  }

  // ---- 테마: 옵션 -> CSS 변수 ----
  applyTheme() {
    const o = this.options.v, s = document.documentElement.style;
    s.setProperty('--back-color', o.backColor);
    s.setProperty('--att-color', o.attColor); s.setProperty('--def-color', o.defColor);
    s.setProperty('--dsb-text', o.dsbText); s.setProperty('--dsb-strong1', o.dsbStrong1);
    s.setProperty('--dsb-strong2', o.dsbStrong2); s.setProperty('--dsb-gray', o.dsbGray);
    document.body.dataset.shade = ['dither', 'opaque', 'dark'][o.dsbShadeMode] ?? 'dark';
    document.body.classList.toggle('dsb-text-opaque', !!o.dsbOpaque);
    document.body.classList.toggle('no-motion', !o.slowMachine);
  }

  // ---- 화면 전환 ----
  async go(name, params = {}) {
    const seq = ++this._navSeq;
    const mod = await SCREENS[name]();
    if (seq !== this._navSeq) return;                 // 더 최근 전환이 있음
    this.screen?.destroy?.(); clear(this.root);
    this.screenName = name;
    this.screen = mod.default(this.root, this, params) ?? {};
  }

  // ---- 접속 ----
  /** 닉네임으로 접속 (이미 접속돼 있으면 즉시 resolve). */
  async ensureConnected(nick) {
    if (this.net.status === 'open' && this.net.me) return this.net.me;
    if (this.connecting && this.net.status !== 'closed') return this.connecting;   // 자동 복귀 중에 버튼을 눌러도 접속은 하나만
    const name = (nick ?? this.options.get('playerName')).trim() || `아무개${Math.floor(Math.random() * 900 + 100)}`;
    this.options.set('playerName', name);
    this.connecting = this.net.connect(name).then(() => this.net.me).finally(() => { this.connecting = null; });
    return this.connecting;
  }

  #wireNet() {
    const net = this.net;
    net.on('error', (m) => { if (m.rid === undefined && m.code !== 'ACT_REJECTED') toast(`${m.msg || m.code}`, 4000, 'error'); });
    net.on('room.state', (m) => {
      const want = m.state === 'playing' ? 'game' : 'lobby';
      if (this.screenName !== want) this.go(want);
    });
    const why = { KICKED: '방장이 당신을 내보냈습니다', EMPTY: '방에 사람이 없어 닫혔습니다', HOST_CRASHED: '게임 서버 오류로 방이 닫혔습니다', SERVER_SHUTDOWN: '서버가 종료되었습니다' };
    net.on('room.closed', (m) => {
      if (m.reason !== 'LEFT') toast(why[m.reason] ?? (m.reason ? `방이 닫혔습니다: ${m.reason}` : '방이 닫혔습니다'), 4000);
      if (this.screenName === 'lobby' || this.screenName === 'game') this.go(this.net.transport?.kind === 'local' ? 'start' : 'rooms');
    });
    const route = (m) => { if (this.gameSink) this.gameSink(m); else this.gameBuf.push(m); };
    net.on('g', route); net.on('game.sync', route);
    net.on('closed', (info) => { if (info?.willRetry === false) alertBox(info.reason || '연결이 종료되었습니다'); });
  }
  /** 게임 화면이 마운트되면 버퍼에 쌓인 g/game.sync 를 가져가며 sink 를 등록한다 */
  attachGameSink(fn) { this.gameSink = fn; const b = this.gameBuf; this.gameBuf = []; b.forEach(fn); }
  detachGameSink() { this.gameSink = null; this.gameBuf = []; }

  // ---- 공통 대화상자 (fork A 가 구현하는 ui/* 모듈을 지연 로드) ----
  openOptions(page = 0) { return import('./ui/options-dialog.js').then((m) => m.openOptionsDialog(this, page)); }
  openHelp() { return import('./ui/about.js').then((m) => m.openHelpDialog(this)); }
  openAbout() { return import('./ui/about.js').then((m) => m.openAboutDialog(this)); }
  openRuleEditor(ruleStr, opts) { return import('./ui/rule-editor.js').then((m) => m.openRuleEditor(this, ruleStr, opts)); }
  openAiInfo(ai, opts) { return import('./ui/ai-info.js').then((m) => m.openAiInfo(this, ai, opts)); }
  openScoreboard(data) { return import('./ui/scoreboard.js').then((m) => m.toggleScoreboard(this, data)); }

  // ---- 보스키 (원본: Pause 키) ----
  #wireBossKey() {
    addEventListener('keydown', (e) => {
      if (e.key === 'Pause' || e.key === 'ScrollLock' || (e.ctrlKey && e.altKey && e.key.toLowerCase() === 'b')) { e.preventDefault(); this.toggleBoss(); }
    });
  }
  toggleBoss() { return import('./ui/bosskey.js').then((m) => m.toggleBoss(this)); }
}
