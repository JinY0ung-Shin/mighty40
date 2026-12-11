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
    if (this.net.transport?.kind === (kind === 'local' ? 'local' : 'ws') && this.net.status === 'open') return;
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
    this.go('start');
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
    const name = (nick ?? this.options.get('playerName')).trim() || `아무개${Math.floor(Math.random() * 900 + 100)}`;
    this.options.set('playerName', name);
    await this.net.connect(name);
    return this.net.me;
  }

  #wireNet() {
    const net = this.net;
    net.on('error', (m) => { if (m.rid === undefined && m.code !== 'ACT_REJECTED') toast(`${m.msg || m.code}`, 4000, 'error'); });
    net.on('room.state', (m) => {
      const want = m.state === 'playing' ? 'game' : 'lobby';
      if (this.screenName !== want) this.go(want);
    });
    net.on('room.closed', (m) => { toast(m.reason ? `방이 닫혔습니다: ${m.reason}` : '방이 닫혔습니다', 4000); this.go(this.screenName === 'start' ? 'start' : 'rooms'); });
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
