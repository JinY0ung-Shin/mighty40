import { Transport } from './transport.js';

/**
 * 오프라인 전송 (PROTOCOL §5): 브라우저 안에서 mighty_host.wasm 을 Web Worker 로 돌리고,
 * 아래 LocalGateway 가 게이트웨이(server/)의 '혼자 하기' 부분만 흉내낸다.
 *   - 사람 1명(좌석 0) + AI 방 1개, 관전자/비밀번호/강퇴 등 다인 기능은 없음
 *   - 상위 UI(Net 세션)는 WsTransport 와 똑같이 다룬다
 *   - 돈/전적은 localStorage 에 닉네임별로 저장
 * WASM 은 pthread 를 쓰므로 페이지가 crossOriginIsolated(COOP/COEP) 여야 한다.
 */

function loadScript(src) {
  if (globalThis.createMightyHost) return Promise.resolve();
  return new Promise((resolve, reject) => {
    const s = document.createElement('script'); s.src = src; s.onload = () => resolve(); s.onerror = () => reject(new Error(`${src} 로드 실패`));
    document.head.append(s);
  });
}

const STORE_KEY = 'mighty40.offline.players';
const EMPTY_REC = () => ({ wm: 0, lm: 0, wf: 0, lf: 0, wa: 0, la: 0 });
const loadStore = () => { try { return JSON.parse(localStorage.getItem(STORE_KEY) || '{}'); } catch { return {}; } };
const saveStore = (s) => { try { localStorage.setItem(STORE_KEY, JSON.stringify(s)); } catch { /* 용량/비공개 모드 */ } };

export class LocalTransport extends Transport {
  /** @param {{workerUrl?: string}} opts */
  constructor(opts = {}) {
    super();
    this.scriptUrl = opts.scriptUrl ?? new URL('../../wasm/mighty_host.js', import.meta.url).href;
    this.mod = null; this.closed = false;
    this.nextId = 1; this.waiters = new Map();
    this.user = null; this.room = null; this.token = null;
    this.ais = []; this.presets = []; this.hostVersion = '';
    this.seq = 0; this.pending = new Map();   // pid -> Map(kind -> ask d)
    this.ruleCache = new Map();
  }
  get kind() { return 'local'; }
  /** WASM(pthread) 를 쓸 수 있는 환경인가 */
  static get available() {
    return typeof Worker !== 'undefined' && typeof SharedArrayBuffer !== 'undefined' && globalThis.crossOriginIsolated === true;
  }

  // ---------- Transport ----------
  connect() {
    if (!LocalTransport.available) {
      queueMicrotask(() => this.onclose?.({ code: 0, willRetry: false, reason: '이 브라우저/서버 설정에서는 오프라인 실행(WebAssembly 스레드)을 쓸 수 없습니다 (COOP/COEP 헤더 필요)' }));
      return;
    }
    this.#spawn();
    this.#init().then(() => this.onopen?.(), (e) => this.#fatal(e.message));
  }
  #readyResolve = null;
  // WASM 호스트 한 인스턴스를 띄운다. (PROXY_TO_PTHREAD 빌드라 페이지 스레드는 막히지 않는다.)
  #spawn() {
    this.ready = new Promise((resolve) => { this.#readyResolve = resolve; });
    const gen = (this.gen = (this.gen ?? 0) + 1);
    this.mod = null;
    loadScript(this.scriptUrl).then(() => globalThis.createMightyHost({
      onHostMessage: (line) => { if (gen === this.gen) this.#onHost(JSON.parse(line)); },
      print: () => {}, printErr: (s) => { if (globalThis.localStorage?.getItem('mighty40.debug')) console.warn('[host]', s); },
    })).then((m) => { if (gen !== this.gen) { this.#terminate(m); return; } this.mod = m; this.#flush(); })
      .catch((e) => this.#fatal(`오프라인 호스트를 불러오지 못했습니다: ${e?.message ?? e}`));
  }
  #queue = [];
  #flush() { for (const l of this.#queue.splice(0)) this.mod.ccall('host_command', null, ['string'], [l]); }
  #terminate(m) { try { m?.PThread?.terminateAllThreads?.(); } catch { /* */ } }
  async #init() {
    await this.ready;
    const hello = await this.#req({ cmd: 'hello' });
    this.ais = hello.ais ?? []; this.hostVersion = hello.version ?? '';
    this.presets = ((await this.#req({ cmd: 'presets' })).presets ?? []).map((p) => ({ name: p.name, rule: p.rule, ruleObj: p.ruleObj }));
  }
  close() { this.closed = true; this.#killHost(); }
  #killHost() { this.gen = (this.gen ?? 0) + 1; this.#terminate(this.mod); this.mod = null; this.#queue = []; }
  #fatal(reason) { if (this.closed) return; this.closed = true; this.#killHost(); this.onclose?.({ code: 0, reason, willRetry: false }); }

  send(msg) {
    if (this.closed) throw new Error('not connected');
    Promise.resolve().then(() => this.#handle(msg)).catch((e) => this.#err(msg, e));
  }
  #out(m, rid) { if (this.closed) return; queueMicrotask(() => this.onmessage?.(rid !== undefined ? { ...m, rid } : m)); }
  #err(msg, e) { this.#out({ t: 'error', code: e.code ?? 'ERROR', msg: e.message ?? String(e) }, msg?.rid); }
  #gerr(code, message) { return Object.assign(new Error(message), { code }); }

  // ---------- 호스트 Worker ----------
  #post(cmd) {
    const line = JSON.stringify(cmd);
    if (this.mod) this.mod.ccall('host_command', null, ['string'], [line]); else this.#queue.push(line);
  }
  #req(cmd, timeout = 10000) {
    return new Promise((resolve, reject) => {
      const id = this.nextId++;
      const timer = setTimeout(() => { this.waiters.delete(id); reject(new Error('host timeout')); }, timeout);
      this.waiters.set(id, { resolve: (m) => { clearTimeout(timer); resolve(m); }, reject: (e) => { clearTimeout(timer); reject(e); } });
      this.#post({ ...cmd, id });
    });
  }
  #onHost(m) {
    if (m.re !== undefined) {
      const w = this.waiters.get(m.re); if (!w) return; this.waiters.delete(m.re);
      if (m.ok === false) w.reject(Object.assign(new Error(m.error || 'host error'), { code: m.code })); else w.resolve(m);
      return;
    }
    switch (m.ev) {
      case 'ready': this.#readyResolve?.(); return;
      case 'started': case 'stopped': return;
      case 'error':
        if (m.code === 'WASM_LOAD') this.#fatal(`오프라인 호스트를 불러오지 못했습니다: ${m.msg}`);
        return;
      case 'reject':
        this.#out({ t: 'error', code: 'ACT_REJECTED', msg: `입력이 거부되었습니다: ${m.d?.reason}`, kind: m.d?.kind, reason: m.d?.reason });
        return;
      case 'snapshot': return;
      default: break;
    }
    if (typeof m.ev !== 'string' || !this.room) return;
    const seq = Number.isInteger(m.seq) ? m.seq : ++this.seq;
    this.seq = Math.max(this.seq, seq);
    if (m.ev === 'ask' && m.to !== undefined) {
      if (!this.pending.has(m.to)) this.pending.set(m.to, new Map());
      this.pending.get(m.to).set(m.d?.kind, m.d);
    } else if (m.ev === 'ask_done') this.pending.get(m.d?.pid ?? m.to)?.delete(m.d?.kind);
    // 사람은 좌석 0 하나뿐이므로 다른 좌석 대상 이벤트는 버린다. 손패 마스킹도 여기서 한다(남의 손은 null).
    if (m.to !== undefined && m.to !== 0) return;
    const out = { t: 'g', seq, ev: m.ev, d: this.#maskData(m.ev, m.d, m.snap), snap: this.#maskSnap(m.snap) };
    if (m.to !== undefined) out.to = m.to;
    this.#out(out);
    if (m.ev === 'end') this.#applyReport(m);
    else if (m.ev === 'terminate') this.#endSession();
  }

  // 게이트웨이 mask.js 와 같은 규칙 (viewer = 좌석 0 의 사람)
  #maskSnap(snap) {
    if (!snap || typeof snap !== 'object') return snap;
    const ended = snap.phase === 'end';
    const out = { ...snap };
    const players = Array.isArray(snap.players) ? snap.players : [];
    out.players = players.map((p) => (ended || p.pid === 0 ? p : { ...p, hand: null }));
    if (!ended && snap.friendRevealed === false && Number.isInteger(snap.friend) && snap.friend >= 0 && !(snap.goal && snap.goal.friend < 0)
        && players[snap.friend]?.pid !== 0) out.friend = -1;
    const masterPid = players[snap.master]?.pid;
    if (!(ended || masterPid === 0)) out.drop = null;
    return out;
  }
  #maskData(ev, d, snap) {
    if (!d || typeof d !== 'object') return d;
    const players = Array.isArray(snap?.players) ? snap.players : [];
    const ended = snap?.phase === 'end';
    const pidOf = (id) => players[id]?.pid;
    if (ev === 'privilege_end') return ended || pidOf(snap?.master) === 0 ? d : { ...d, drop: null };
    if (ev === 'select2ma') return pidOf(snap?.currentPlayer) === 0 ? d : { ...d, cards: null };
    if (ev === 'deal' && typeof d.to === 'number' && d.to >= 0 && d.card && !(ended || pidOf(d.to) === 0)) return { ...d, card: 0 };
    if (ev === 'deal' && d.to === -1 && typeof d.from === 'number' && d.from >= 0 && d.card && !(ended || pidOf(d.from) === 0)) return { ...d, card: 0 };
    return d;
  }

  // ---------- LocalGateway: 클라이언트 → (가짜) 서버 ----------
  async #handle(m) {
    const rid = m.rid;
    const ok = (extra = {}) => this.#out({ t: 'ok', of: m.t, ...extra }, rid);
    switch (m.t) {
      case 'hello': return this.#hello(m);
      case 'ping': return this.#out({ t: 'pong', ts: Date.now() }, rid);
      case 'ai.list': return this.#out({ t: 'ai.list', ais: this.ais }, rid);
      case 'rooms.list': return this.#out({ t: 'rooms', rooms: [] }, rid);
      case 'rule.decode': { const r = await this.#checkRule(m.rule); return this.#out({ t: 'rule.decoded', rule: r.ruleObj, summary: r.summary }, rid); }
      case 'rule.encode': {
        let r; try { r = await this.#req({ cmd: 'rule_encode', rule: m.rule }); } catch { throw this.#gerr('BAD_RULE', '룰을 인코딩할 수 없습니다'); }
        const chk = await this.#checkRule(r.rule);
        return this.#out({ t: 'rule.encoded', rule: r.rule, summary: chk.summary }, rid);
      }
      case 'room.create': return this.#create(m);
      case 'room.leave': this.#leave(); return this.#out({ t: 'room.left' }, rid);
      case 'room.seat': return this.#seat(m);
      case 'room.setRule': return this.#setRule(m);
      case 'room.settings': return this.#settings(m);
      case 'room.start': return this.#start(m);
      case 'chat': case 'room.chat': return this.#chat(m);
      case 'act': return this.#act(m);
      case 'help': case 'hint': return this.#helpHint(m);
      default:
        throw this.#gerr('UNSUPPORTED', '오프라인 모드에서는 지원하지 않는 기능입니다');
    }
  }

  #hello(m) {
    const nick = String(m.nick ?? '').replace(/[\u0000-\u001f\u007f]/g, '').trim().slice(0, 16);
    if (!nick) throw this.#gerr('BAD_NICK', '이름(별명)을 입력하세요');
    this.token = m.token || Math.random().toString(36).slice(2);
    this.user = { uid: 1, nick };
    this.#out({
      t: 'welcome', uid: 1, nick, token: this.token, serverTime: Date.now(), version: 'local-1', hostVersion: this.hostVersion,
      rooms: [], presets: this.presets,
    }, m.rid);
  }

  async #checkRule(ruleStr) {
    if (typeof ruleStr !== 'string' || ruleStr.length < 1 || ruleStr.length > 200) throw this.#gerr('BAD_RULE', '룰 문자열이 올바르지 않습니다');
    const hit = this.ruleCache.get(ruleStr); if (hit) return hit;
    let dec; try { dec = await this.#req({ cmd: 'rule_decode', rule: ruleStr }); } catch { throw this.#gerr('BAD_RULE', '룰 문자열을 해석할 수 없습니다'); }
    const n = dec.rule?.nPlayerNum;
    if (!Number.isInteger(n) || n < 2 || n > 7) throw this.#gerr('BAD_RULE', '룰의 인원 수가 올바르지 않습니다');
    let summary = ''; try { summary = (await this.#req({ cmd: 'rule_describe', rule: ruleStr })).summary || ''; } catch { /* 선택 */ }
    const v = { ruleObj: dec.rule, summary }; this.ruleCache.set(ruleStr, v); return v;
  }

  #stat(nick) {
    const s = loadStore()[nick.toLowerCase()];
    return { money: Number.isFinite(s?.money) ? s.money : this.room.settings.startMoney, record: { ...EMPTY_REC(), ...(s?.record ?? {}) } };
  }
  #seatView(s, i) {
    const o = { seat: i, kind: s.kind, money: s.money, record: s.record };
    if (s.kind === 'human') { o.uid = 1; o.nick = this.user.nick; o.connected = true; }
    else if (s.kind === 'ai') { o.nick = s.nick; o.aiName = s.aiName; if (s.aiSetting) o.aiSetting = s.aiSetting; }
    return o;
  }
  #stateMsg() {
    const r = this.room;
    return {
      t: 'room.state', roomId: 1, name: r.settings.name, hostUid: 1, rule: r.ruleStr, ruleObj: r.ruleObj, ruleSummary: r.summary,
      settings: { ...r.settings, hasPassword: false }, state: r.state,
      seats: r.seats.map((s, i) => this.#seatView(s, i)), spectators: [], you: { uid: 1, seat: 0, spectator: false },
    };
  }
  #pushState(rid) { this.#out(this.#stateMsg(), rid); }
  #refreshStats() {
    const r = this.room; if (!r) return;
    r.seats.forEach((s, i) => { if (s.kind === 'human') Object.assign(r.seats[i], this.#stat(this.user.nick)); });
  }
  #requireRoom() { if (!this.room) throw this.#gerr('NOT_IN_ROOM', '방에 들어가 있지 않습니다'); return this.room; }
  #requireLobby() { if (this.#requireRoom().state !== 'lobby') throw this.#gerr('BAD_STATE', '게임 중에는 할 수 없습니다'); }

  async #create(m) {
    if (this.room) throw this.#gerr('ALREADY_IN_ROOM', '이미 방에 들어가 있습니다');
    const { ruleObj, summary } = await this.#checkRule(m.rule);
    const n = ruleObj.nPlayerNum;
    const settings = { name: String(m.name || `${this.user.nick}의 방`).slice(0, 30), password: '', turnTimeout: 60, allowSpectators: false, startMoney: 100, allowHint: true, spectatorSeesAll: false };
    this.room = { ruleStr: m.rule, ruleObj, summary, settings, state: 'lobby', seats: [], n };
    this.room.seats = Array.from({ length: n }, (_, i) => (i === 0
      ? { kind: 'human', ...this.#stat(this.user.nick) } : { kind: 'empty', money: 0, record: EMPTY_REC() }));
    this.#pushState(m.rid);
  }
  #leave() {
    if (this.room?.state === 'playing') this.#post({ cmd: 'stop' });
    this.room = null; this.pending.clear();
    this.#restartHostSoon();
  }
  // 호스트는 게임 1회 후 종료(stopped)하므로 새 게임을 위해 Worker 를 새로 띄운다.
  #restartHostSoon() { this.needFresh = true; }
  async #freshHost() {
    if (!this.needFresh) return;
    this.needFresh = false;
    this.#killHost();
    for (const [, w] of this.waiters) w.reject(new Error('host restarted')); this.waiters.clear();
    this.#spawn();
    await this.ready;
  }

  #seat(m) {
    this.#requireLobby(); const r = this.room;
    const i = m.seat;
    if (!Number.isInteger(i) || i < 1 || i >= r.n) throw this.#gerr('BAD_SEAT', '좌석 번호가 올바르지 않습니다');
    if (m.kind === 'empty') r.seats[i] = { kind: 'empty', money: 0, record: EMPTY_REC() };
    else if (m.kind === 'ai') {
      const aiName = this.ais.some((a) => a.name === m.aiName) ? m.aiName : (this.ais[0]?.name ?? 'BSW');
      r.seats[i] = { kind: 'ai', aiName, aiSetting: m.aiSetting ?? '', nick: String(m.name || `AI ${i + 1}`).slice(0, 16), money: r.settings.startMoney, record: EMPTY_REC() };
    } else throw this.#gerr('BAD_SEAT', '오프라인에서는 AI 좌석만 둘 수 있습니다');
    this.#pushState(m.rid);
  }
  async #setRule(m) {
    this.#requireLobby(); const r = this.room;
    const { ruleObj, summary } = await this.#checkRule(m.rule);
    r.ruleStr = m.rule; r.ruleObj = ruleObj; r.summary = summary; r.n = ruleObj.nPlayerNum;
    const old = r.seats; r.seats = Array.from({ length: r.n }, (_, i) => old[i] ?? { kind: 'empty', money: 0, record: EMPTY_REC() });
    this.#pushState(m.rid);
  }
  #settings(m) {
    this.#requireLobby(); const r = this.room; const s = m.settings ?? m;
    if (Number.isFinite(s.turnTimeout)) r.settings.turnTimeout = Math.max(0, Math.min(300, s.turnTimeout | 0));
    if (typeof s.allowHint === 'boolean') r.settings.allowHint = s.allowHint;
    if (Number.isFinite(s.startMoney)) r.settings.startMoney = Math.max(1, Math.min(1000, s.startMoney | 0));
    if (typeof s.name === 'string' && s.name.trim()) r.settings.name = s.name.trim().slice(0, 30);
    this.#pushState(m.rid);
  }

  async #start(m) {
    this.#requireLobby(); const r = this.room;
    if (r.seats.some((s) => s.kind === 'empty')) throw this.#gerr('SEATS_NOT_FULL', '빈 좌석이 있습니다');
    await this.#freshHost();
    r.state = 'playing'; this.seq = 0; this.pending.clear();
    const seats = r.seats.map((s, i) => (s.kind === 'human'
      ? { pid: i, kind: 'web', name: this.user.nick, money: s.money, record: s.record }
      : { pid: i, kind: 'ai', name: s.nick, ai: s.aiName, aiSetting: s.aiSetting || '', money: s.money, record: s.record }));
    const tt = r.settings.turnTimeout * 1000;
    this.#post({ cmd: 'start', rule: r.ruleStr, seats, timeout: { turn: tt, election: tt, privilege: tt ? Math.max(tt, 60000) : 0, other: tt } });
    this.#out({ t: 'chat', from: null, text: '게임을 시작합니다.', system: true, ts: Date.now() });
    this.#pushState(m.rid);
  }

  #applyReport(m) {
    const players = m.snap?.players || []; const rep = m.d?.report || {};
    const store = loadStore();
    for (const rec of Array.isArray(rep.records) ? rep.records : []) {
      const p = players[rec.id]; if (!p || p.pid !== 0) continue;
      const money = Array.isArray(rep.money) && Number.isFinite(rep.money[rec.id]) ? rep.money[rec.id] : p.money;
      store[this.user.nick.toLowerCase()] = { money, record: rec.recordAll || rec.record };
    }
    saveStore(store);
    this.#refreshStats(); this.#pushState();
  }
  #endSession() {
    const r = this.room; if (!r) return;
    r.state = 'lobby'; this.pending.clear(); this.needFresh = true;
    this.#refreshStats();
    this.#out({ t: 'chat', from: null, text: '게임이 종료되어 대기실로 돌아갑니다.', system: true, ts: Date.now() });
    this.#pushState();
  }

  #chat(m) {
    const text = String(m.text ?? '').slice(0, 200); if (!text.trim()) return;
    if (this.room?.state === 'playing') this.#post({ cmd: 'chat', pid: 0, text });
    else this.#out({ t: 'chat', from: { uid: 1, nick: this.user.nick }, text, ts: Date.now() });
  }
  #act(m) {
    const r = this.#requireRoom();
    if (r.state !== 'playing') throw this.#gerr('BAD_STATE', '게임 중이 아닙니다');
    const pend = this.pending.get(0);
    if (!pend || !pend.has(m.kind)) throw this.#gerr('NO_PENDING_ASK', '지금 받는 입력이 아닙니다');
    const { t: _t, rid: _rid, ...fields } = m;
    this.#post({ cmd: 'act', pid: 0, ...fields });
    this.#out({ t: 'ok', of: 'act' }, m.rid);
  }
  #helpHint(m) {
    const r = this.#requireRoom();
    if (r.state !== 'playing') throw this.#gerr('BAD_STATE', '게임 중이 아닙니다');
    if (m.t === 'hint' && !r.settings.allowHint) throw this.#gerr('HINT_DISABLED', '힌트가 꺼져 있는 방입니다');
    const { t, rid, ...rest } = m;
    this.#post({ cmd: t, ...rest, pid: 0 });
    if (rid !== undefined) this.#out({ t: 'ok', of: t }, rid);
  }
}
