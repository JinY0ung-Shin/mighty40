// 게이트웨이 세션. Transport 위에서 hello/재접속/요청-응답(rid)/이벤트 분배를 담당한다.
// 상위 UI 는 net.on('room.state', fn) 처럼 §3 메시지 type 으로 구독한다.
import { Emitter } from './util/emitter.js';

const TOKEN_KEY = 'mighty40.token';

export class Net extends Emitter {
  /** @param {() => import('./transport/transport.js').Transport} factory */
  constructor(factory, { storage = globalThis.sessionStorage } = {}) {   // 탭마다 따로(새로고침은 유지): 탭끼리 세션을 빼앗지 않게
    super();
    this.factory = factory; this.storage = storage;
    this.transport = null;
    this.status = 'closed';           // connecting | open | closed | reconnecting
    this.me = null;                   // {uid, nick}
    this.rooms = [];                  // RoomSummary[]
    this.presets = [];                // welcome.presets
    this.room = null;                 // 마지막 room.state
    this.serverInfo = null;           // {serverTime, version}
    this.ais = null;                  // ai.list
    this._rid = 1; this._pending = new Map();
    this._nick = ''; this._wantOpen = false; this._retry = 0; this._pingTimer = null; this._retryTimer = null;
  }

  get _tokenKey() { const t = this.transport; return `${TOKEN_KEY}:${t?.url ?? t?.kind ?? ''}`; }   // 서버(주소)별로 분리: 다른 서버로 토큰이 새지 않게
  get token() {
    if (this._mem?.key === this._tokenKey) return this._mem.token;      // 저장소가 막혀도 재접속은 되게 메모리에도 보관
    try { return this.storage?.getItem(this._tokenKey) || undefined; } catch { return undefined; }
  }
  _setStatus(s) { if (this.status !== s) { this.status = s; this.emit('status', s); } }

  /** 이 서버에 저장된 세션 토큰이 있는가 (새로고침 후 자동 복귀용) */
  hasSavedSession(transport) { try { return !!this.storage?.getItem(`${TOKEN_KEY}:${transport?.url ?? transport?.kind ?? ''}`); } catch { return false; } }
  forgetSession() { this._mem = null; try { this.storage?.removeItem(this._tokenKey); this.storage?.removeItem(`${this._tokenKey}:nick`); } catch { /* */ } }

  /** 접속. 성공하면 welcome 메시지를 resolve. */
  connect(nick) {
    this._nick = nick; this._wantOpen = true; this._retry = 0;
    this._forgetIfRenamed = true;
    return new Promise((resolve, reject) => {
      const off = () => { offW(); offE(); offC(); };
      const offW = this.on('welcome', (m) => { off(); resolve(m); });
      const offE = this.on('error', (m) => { if (m.rid === undefined) { off(); this.disconnect(); reject(Object.assign(new Error(m.msg || m.code), m)); } });
      // 재시도 없는 종료(오프라인 호스트를 쓸 수 없음 등)는 즉시 실패로 알린다
      const offC = this.on('closed', (info) => { if (info?.willRetry === false) { off(); this.disconnect(); reject(new Error(info.reason || '연결할 수 없습니다')); } });
      this._open();
    });
  }

  _open() {
    clearTimeout(this._retryTimer);
    this.transport?.close();
    const t = (this.transport = this.factory());
    this._setStatus(this._retry ? 'reconnecting' : 'connecting');
    t.onopen = () => {
      this._setStatus('open');
      // 저장된 세션이 다른 이름이면(이름을 바꿈) 그 세션으로 복귀하지 않고 새 이름으로 접속한다
      if (this._forgetIfRenamed) {
        this._forgetIfRenamed = false;
        let saved = null; try { saved = this.storage?.getItem(`${this._tokenKey}:nick`); } catch { /* */ }
        if (saved && this._nick && saved.toLowerCase() !== this._nick.toLowerCase()) this.forgetSession();
      }
      t.send({ t: 'hello', nick: this._nick, token: this.token });
      clearInterval(this._pingTimer);
      this._pingTimer = setInterval(() => { try { t.send({ t: 'ping' }); } catch { /* */ } }, 25000);
    };
    t.onmessage = (m) => this._dispatch(m);
    t.onclose = (info) => {
      if (this.transport !== t) return;
      // 4000 = 같은 세션(토큰)으로 다른 창/탭이 접속함. 재접속하면 두 창이 서로를 끊으며 무한 반복하므로 멈춘다.
      if (info?.code === 4000) info = { ...info, willRetry: false, reason: '다른 창(탭)에서 같은 이름으로 접속해서 이 창의 연결을 끊었습니다. 이 창에서 계속하려면 새로고침하세요.' };
      clearInterval(this._pingTimer);
      for (const p of this._pending.values()) p.reject(new Error('연결이 끊어졌습니다'));
      this._pending.clear();
      this._setStatus('closed');
      this.emit('closed', info);
      if (this._wantOpen && info?.willRetry !== false) {
        const wait = Math.min(10000, 1000 * 2 ** Math.min(this._retry++, 4));
        this._retryTimer = setTimeout(() => this._open(), wait);
      }
    };
    t.connect();
  }

  disconnect() {
    this._wantOpen = false; clearTimeout(this._retryTimer); clearInterval(this._pingTimer);
    const t = this.transport; this.transport = null; t?.close();
    this._setStatus('closed');
  }

  _dispatch(m) {
    if (m.rid !== undefined && this._pending.has(m.rid)) {
      const p = this._pending.get(m.rid); this._pending.delete(m.rid);
      if (m.t === 'error') p.reject(Object.assign(new Error(m.msg || m.code), m)); else p.resolve(m);
    }
    switch (m.t) {
      case 'welcome':
        this.me = { uid: m.uid, nick: m.nick, roomId: m.roomId ?? null };
        if (m.token) this._mem = { key: this._tokenKey, token: m.token };
        if (m.token) try { this.storage?.setItem(this._tokenKey, m.token); this.storage?.setItem(`${this._tokenKey}:nick`, m.nick); } catch { /* */ }
        this.rooms = m.rooms ?? []; this.presets = m.presets ?? []; this.serverInfo = { serverTime: m.serverTime, version: m.version };
        break;
      case 'rooms': this.rooms = m.rooms ?? []; break;
      case 'room.state': this.room = m; break;
      case 'room.closed': this.room = null; break;
      case 'ai.list': this.ais = m.ais; break;
      default:
    }
    this.emit(m.t, m);
    this.emit('message', m);
  }

  /** 세션을 끝내고 연결을 끊는다 (이름을 바꿔 새로 접속할 때) */
  async bye() {
    try { if (this.status === 'open') await this.request('bye'); } catch { /* 이미 끊김 */ }
    this.forgetSession(); this.disconnect(); this.me = null; this.room = null;
  }

  /** 응답을 기다리지 않는 전송 */
  send(t, payload = {}) { this.transport.send({ t, ...payload }); }

  /** rid 로 응답을 기다리는 요청. 응답 메시지 전체를 resolve, error 면 reject. */
  request(t, payload = {}, timeout = 10000) {
    const rid = this._rid++;
    return new Promise((resolve, reject) => {
      const timer = setTimeout(() => { this._pending.delete(rid); reject(new Error(`${t} 응답 시간 초과`)); }, timeout);
      this._pending.set(rid, { resolve: (m) => { clearTimeout(timer); resolve(m); }, reject: (e) => { clearTimeout(timer); reject(e); } });
      try { this.transport.send({ t, rid, ...payload }); } catch (e) { clearTimeout(timer); this._pending.delete(rid); reject(e); }
    });
  }

  // ---- 자주 쓰는 편의 함수 (PROTOCOL §3) ----
  /** 룰 JSON <-> 문자열: 게이트웨이가 호스트에 중계 (rule.encode / rule.decode) */
  async encodeRule(rule) { return (await this.request('rule.encode', { rule })).rule; }
  async decodeRule(rule) { return (await this.request('rule.decode', { rule })).rule; }
  act(kind, fields = {}) { this.send('act', { kind, ...fields }); }
  chat(text) { this.send('chat', { text }); }
}
