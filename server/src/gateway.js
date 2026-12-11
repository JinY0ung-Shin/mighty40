// 게이트웨이: 접속/세션/로비 + 메시지 라우팅
import { HostProcess } from './host.js';
import { Room } from './room.js';
import { Store } from './store.js';
import { Bucket, GwError, newToken, validate, cleanText } from './util.js';

const VERSION = '0.1.0';
const MAX_ROOMS = 300;
const MAX_USERS = 3000;

export class Gateway {
  constructor(cfg) {
    this.cfg = {
      hostBin: 'mighty_host', sessionTtlMs: 10 * 60_000, idleTtlMs: 60_000, disconnectAiMs: 30_000,
      helloTimeoutMs: 10_000, ...cfg,
    };
    this.store = new Store(this.cfg.dataFile || null);
    this.users = new Map();      // uid -> user
    this.byNick = new Map();     // lower nick -> user
    this.byToken = new Map();
    this.rooms = new Map();
    this.clients = new Set();
    this.nextUid = 1;
    this.nextRoomId = 1;
    this.ais = [];
    this.presets = [];
    this.hostVersion = '';
    this.staticHost = null;
    this.ruleCache = new Map();
    this.roomsPushTimer = null;
    this.handlers = this._buildHandlers();
  }

  // ---------- 정적 호스트 ----------
  _static() {
    if (!this.staticHost || this.staticHost.exited) {
      const h = new HostProcess(this.cfg.hostBin, 'static');
      h.on('msg', () => {});
      h.on('exit', () => { if (this.staticHost === h) this.staticHost = null; });
      this.staticHost = h;
    }
    return this.staticHost;
  }
  async hostReq(cmd) {
    try { return await this._static().request(cmd); }
    catch (e) { throw new GwError('HOST_ERROR', `호스트 오류: ${e.message}`); }
  }

  async init() {
    const hello = await this.hostReq({ cmd: 'hello' });
    this.ais = Array.isArray(hello.ais) ? hello.ais : [];
    this.hostVersion = hello.version || '';
    const pr = await this.hostReq({ cmd: 'presets' });
    this.presets = (pr.presets || []).map((p) => ({ name: p.name, rule: p.rule, ruleObj: p.ruleObj }));
  }

  defaultAi() { return this.ais[0]?.name || 'BSW'; }
  hasAi(name) { return this.ais.length === 0 ? true : this.ais.some((a) => a.name === name); }

  async checkRule(ruleStr) {
    if (typeof ruleStr !== 'string' || ruleStr.length < 1 || ruleStr.length > 200) throw new GwError('BAD_RULE', '룰 문자열이 올바르지 않습니다');
    const hit = this.ruleCache.get(ruleStr);
    if (hit) return hit;
    let dec;
    try { dec = await this.hostReq({ cmd: 'rule_decode', rule: ruleStr }); }
    catch (e) { if (e.code === 'HOST_ERROR' && /host (exited|timeout)/.test(e.message)) throw e; throw new GwError('BAD_RULE', '룰 문자열을 해석할 수 없습니다'); }
    const ruleObj = dec.rule;
    const n = ruleObj?.nPlayerNum;
    if (!Number.isInteger(n) || n < 2 || n > 7) throw new GwError('BAD_RULE', '룰의 인원 수가 올바르지 않습니다');
    let summary = '';
    try { summary = (await this.hostReq({ cmd: 'rule_describe', rule: ruleStr })).summary || ''; } catch { /* 선택 */ }
    const v = { ruleObj, summary };
    if (this.ruleCache.size > 500) this.ruleCache.clear();
    this.ruleCache.set(ruleStr, v);
    return v;
  }

  // ---------- 전송 ----------
  send(user, msg) {
    const c = user?.client;
    if (c) this.sendRaw(c, msg);
  }
  sendRaw(c, msg) {
    const ws = c.ws;
    if (ws.readyState !== 1) return;
    if (ws.bufferedAmount > 4 * 1024 * 1024) { ws.terminate(); return; }
    ws.send(JSON.stringify(msg));
  }
  reply(c, req, msg) {
    if (req && Number.isInteger(req.rid)) msg = { ...msg, rid: req.rid };
    this.sendRaw(c, msg);
  }
  sendError(c, req, code, msg) { this.reply(c, req, { t: 'error', code, msg }); }

  roomsList() { return [...this.rooms.values()].filter((r) => !r.settings.solo).map((r) => r.summary()); }
  scheduleRoomsPush() {
    if (this.roomsPushTimer) return;
    this.roomsPushTimer = setTimeout(() => {
      this.roomsPushTimer = null;
      const msg = { t: 'rooms', rooms: this.roomsList() };
      for (const u of this.users.values()) if (!u.roomId) this.send(u, msg);
    }, 30);
  }

  // ---------- 접속 ----------
  attach(ws, ip) {
    const c = {
      ws, ip, user: null, bucket: new Bucket(40, 20), chatBucket: new Bucket(5, 1),
      violations: 0, alive: true,
    };
    this.clients.add(c);
    c.helloTimer = setTimeout(() => { if (!c.user) ws.close(4001, 'hello timeout'); }, this.cfg.helloTimeoutMs);
    ws.on('pong', () => { c.alive = true; });
    ws.on('message', (data, isBinary) => {
      if (isBinary) return this.sendError(c, null, 'BAD_MSG', '텍스트 메시지만 허용됩니다');
      this.onMessage(c, data.toString('utf8'));
    });
    ws.on('close', () => this.onClose(c));
    ws.on('error', () => {});
    return c;
  }

  onClose(c) {
    clearTimeout(c.helloTimer);
    this.clients.delete(c);
    const u = c.user;
    if (!u || u.client !== c) return;
    u.client = null;
    const room = u.roomId ? this.rooms.get(u.roomId) : null;
    clearTimeout(u.aiTimer); clearTimeout(u.expireTimer);
    if (room) {
      const idx = room.seatOf(u);
      if (room.state === 'playing' && idx >= 0) {
        u.aiTimer = setTimeout(() => room.replaceSeatWithAi(idx), this.cfg.disconnectAiMs);
      }
      room.onDisconnect(u);
    }
    const ttl = room && room.state === 'playing' ? this.cfg.sessionTtlMs : this.cfg.idleTtlMs;
    u.expireTimer = setTimeout(() => this.expireUser(u), ttl);
  }

  expireUser(u) {
    if (u.client) return;
    clearTimeout(u.aiTimer);
    const room = u.roomId ? this.rooms.get(u.roomId) : null;
    if (room) room.removeUser(u, 'expire');
    this._dropUser(u);
  }
  _dropUser(u) {
    clearTimeout(u.aiTimer); clearTimeout(u.expireTimer);
    if (this.users.get(u.uid) === u) this.users.delete(u.uid);
    if (this.byNick.get(u.nick.toLowerCase()) === u) this.byNick.delete(u.nick.toLowerCase());
    if (this.byToken.get(u.token) === u) this.byToken.delete(u.token);
  }
  /** 방을 떠난 사용자가 접속이 끊긴 상태면 세션도 정리 */
  afterRoomLeave(u) {
    if (!u.client) this._dropUser(u);
    else this.scheduleRoomsPush();
  }

  // ---------- 메시지 처리 ----------
  async onMessage(c, raw) {
    if (!c.bucket.take()) {
      if (++c.violations > 100) return c.ws.close(1008, 'rate limit');
      return this.sendError(c, null, 'RATE_LIMITED', '메시지를 너무 빨리 보내고 있습니다');
    }
    let msg;
    try { msg = JSON.parse(raw); } catch { return this.sendError(c, null, 'BAD_JSON', 'JSON 이 아닙니다'); }
    if (!msg || typeof msg !== 'object' || Array.isArray(msg) || typeof msg.t !== 'string') {
      return this.sendError(c, null, 'BAD_MSG', "'t' 필드가 필요합니다");
    }
    const h = Object.hasOwn(this.handlers, msg.t) ? this.handlers[msg.t] : null;
    if (!h) return this.sendError(c, msg, 'UNKNOWN_TYPE', `알 수 없는 메시지: ${msg.t.slice(0, 40)}`);
    try {
      if (msg.rid !== undefined && !Number.isInteger(msg.rid)) throw new GwError('BAD_ARG', 'rid 는 정수여야 합니다');
      if (h.schema) validate(msg, h.schema);
      if (h.auth !== false && !c.user) throw new GwError('NOT_HELLO', '먼저 hello 가 필요합니다');
      const user = c.user;
      let room = null;
      if (h.room) {
        room = user.roomId ? this.rooms.get(user.roomId) : null;
        if (!room) throw new GwError('NOT_IN_ROOM', '방에 들어가 있지 않습니다');
      }
      if (h.chat && !c.chatBucket.take()) throw new GwError('CHAT_RATE', '채팅을 너무 빨리 보내고 있습니다');
      await h.fn(c, msg, user, room);
      // rid 가 있는데 핸들러가 직접 응답하지 않는 요청은 ok 로 확인 응답
      if (Number.isInteger(msg.rid) && !h.replies) this.reply(c, msg, { t: 'ok', of: msg.t });
    } catch (e) {
      if (e instanceof GwError) return this.sendError(c, msg, e.code, e.message);
      console.error('[gateway] 처리 중 예외', msg.t, e);
      this.sendError(c, msg, 'INTERNAL', '서버 오류');
    }
  }

  _chatText(s) {
    const t = cleanText(s);
    if (!t) throw new GwError('BAD_ARG', '빈 메시지');
    if ([...t].length > 200) throw new GwError('BAD_ARG', '채팅은 200자 이하');
    return t;
  }

  _buildHandlers() {
    const S = { type: 'str' };
    const I = (min, max, opt) => ({ type: 'int', min, max, opt });
    const gw = this;
    return {
      hello: { replies: true,
        auth: false, schema: { nick: { type: 'str', min: 0, max: 40, opt: true }, token: { type: 'str', max: 100, opt: true } },
        fn: (c, m) => gw.hello(c, m),
      },
      ping: { replies: true, auth: false, fn: (c, m) => gw.reply(c, m, { t: 'pong' }) },
      'rooms.list': { replies: true, fn: (c, m) => gw.reply(c, m, { t: 'rooms', rooms: gw.roomsList() }) },
      'room.list': { replies: true, fn: (c, m) => gw.reply(c, m, { t: 'rooms', rooms: gw.roomsList() }) },
      'ai.list': { replies: true, fn: (c, m) => gw.reply(c, m, { t: 'ai.list', ais: gw.ais }) },
      'rule.decode': { replies: true,
        schema: { rule: { type: 'str', max: 200 } },
        fn: async (c, m) => { const r = await gw.checkRule(m.rule); gw.reply(c, m, { t: 'rule.decoded', rule: r.ruleObj, summary: r.summary }); },
      },
      'rule.encode': { replies: true,
        schema: { rule: { type: 'obj' } },
        fn: async (c, m) => {
          let r;
          try { r = await gw.hostReq({ cmd: 'rule_encode', rule: m.rule }); } catch (e) { throw e.code ? e : new GwError('BAD_RULE', '룰을 인코딩할 수 없습니다'); }
          const chk = await gw.checkRule(r.rule);
          gw.reply(c, m, { t: 'rule.encoded', rule: r.rule, summary: chk.summary });
        },
      },
      'room.create': { replies: true,
        schema: {
          name: { type: 'str', min: 1, max: 30 }, rule: { type: 'str', max: 200 },
          password: { type: 'str', max: 32, opt: true }, turnTimeout: I(0, 600, true),
          allowSpectators: { type: 'bool', opt: true }, solo: { type: 'bool', opt: true },
        },
        fn: async (c, m, u) => {
          if (u.roomId) throw new GwError('ALREADY_IN_ROOM', '이미 방에 있습니다');
          if (gw.rooms.size >= MAX_ROOMS) throw new GwError('TOO_MANY_ROOMS', '방이 너무 많습니다');
          const name = cleanText(m.name);
          if (!name) throw new GwError('BAD_ARG', '방 이름이 비었습니다');
          const { ruleObj, summary } = await gw.checkRule(m.rule);
          if (u.roomId) throw new GwError('ALREADY_IN_ROOM', '이미 방에 있습니다');
          const room = new Room(gw, gw.nextRoomId++, {
            name, ruleStr: m.rule, ruleObj, summary, hostUser: u, password: m.password,
            turnTimeout: m.turnTimeout ?? 30, allowSpectators: m.solo ? false : (m.allowSpectators ?? true), solo: !!m.solo,
          });
          gw.rooms.set(room.id, room);
          gw.scheduleRoomsPush();
          gw.reply(c, m, room.stateFor(u));
        },
      },
      'room.join': { replies: true,
        schema: { roomId: I(1), password: { type: 'str', max: 32, opt: true }, spectate: { type: 'bool', opt: true } },
        fn: (c, m, u) => {
          if (u.roomId) throw new GwError('ALREADY_IN_ROOM', '이미 방에 있습니다');
          const room = gw.rooms.get(m.roomId);
          if (!room) throw new GwError('NO_ROOM', '그런 방이 없습니다');
          room.join(u, m);
          gw.reply(c, m, room.stateFor(u));
        },
      },
      'room.leave': { room: true, fn: (c, m, u, r) => { r.removeUser(u, 'leave'); } },
      // 세션을 끝낸다 (이름을 바꿔 다시 접속할 때). 방에 있으면 나간 것으로 처리.
      bye: { replies: true, fn: (c, m, u) => {
        const room = u.roomId ? gw.rooms.get(u.roomId) : null;
        gw.reply(c, m, { t: 'ok', of: 'bye' });
        u.client = null; c.user = null;
        if (room) room.removeUser(u, 'leave');
        gw._dropUser(u);
      } },
      'room.setRule': { schema: { rule: { type: 'str', max: 200 } }, room: true, fn: (c, m, u, r) => r.setRule(u, m.rule) },
      'room.seat': {
        room: true,
        schema: { seat: I(0, 6), kind: { type: 'str', oneOf: ['empty', 'ai'] }, name: { type: 'str', max: 40, opt: true }, aiName: { type: 'str', max: 40, opt: true }, aiSetting: { type: 'str', max: 400, opt: true } },
        fn: (c, m, u, r) => r.seatSet(u, m),
      },
      'room.sit': { room: true, schema: { seat: I(0, 6) }, fn: (c, m, u, r) => r.sit(u, m.seat) },
      'room.stand': { room: true, fn: (c, m, u, r) => r.stand(u) },
      'room.kick': { room: true, schema: { uid: I(1) }, fn: (c, m, u, r) => r.kick(u, m.uid) },
      'room.transfer': { room: true, schema: { uid: I(1) }, fn: (c, m, u, r) => r.transfer(u, m.uid) },
      'room.settings': {
        room: true,
        schema: {
          name: { type: 'str', min: 1, max: 30, opt: true }, password: { type: 'str', max: 32, opt: true },
          turnTimeout: I(0, 600, true), allowSpectators: { type: 'bool', opt: true }, startMoney: I(1, 1000, true),
          allowHint: { type: 'bool', opt: true }, spectatorSeesAll: { type: 'bool', opt: true },
        },
        fn: (c, m, u, r) => {
          const s = { ...m };
          if (s.name !== undefined) { s.name = cleanText(s.name); if (!s.name) throw new GwError('BAD_ARG', '방 이름이 비었습니다'); }
          r.updateSettings(u, s);
        },
      },
      'room.start': { room: true, schema: { fillAi: { type: 'bool', opt: true } }, fn: (c, m, u, r) => r.start(u, { fillAi: !!m.fillAi }) },
      'room.chat': { room: true, chat: true, schema: { text: { type: 'str', max: 1000 } }, fn: (c, m, u, r) => r.chat(u, gw._chatText(m.text)) },
      chat: { room: true, chat: true, schema: { text: { type: 'str', max: 1000 } }, fn: (c, m, u, r) => r.chat(u, gw._chatText(m.text)) },
      act: {
        room: true, schema: { kind: { type: 'str', oneOf: ['election', 'elected', 'kill', 'turn', 'select2ma', 'continue'] } },
        fn: (c, m, u, r) => r.act(u, gw._actFields(m)),
      },
      help: { room: true, schema: { card: I(0, 53) }, fn: (c, m, u, r) => r.helpOrHint(u, { cmd: 'help', card: m.card }) },
      hint: { room: true, fn: (c, m, u, r) => r.helpOrHint(u, { cmd: 'hint' }) },
    };
  }

  /** act 메시지에서 허용 필드만 골라 타입 검증 */
  _actFields(m) {
    const o = { kind: m.kind };
    const ints = { card: [0, 53], effect: [0, 4], kiruda: [0, 4], minScore: [-1, 100], friend: [-10, 200], selecting: [0, 1] };
    for (const [k, [lo, hi]] of Object.entries(ints)) {
      if (m[k] === undefined) continue;
      if (!Number.isInteger(m[k]) || m[k] < lo || m[k] > hi) throw new GwError('BAD_ARG', `${k}: 값이 올바르지 않습니다`);
      o[k] = m[k];
    }
    if (m.drop !== undefined) {
      if (!Array.isArray(m.drop) || m.drop.length > 3 || !m.drop.every((x) => Number.isInteger(x) && x >= 0 && x <= 53)) throw new GwError('BAD_ARG', 'drop: 값이 올바르지 않습니다');
      o.drop = m.drop;
    }
    if (m.cont !== undefined) {
      if (typeof m.cont !== 'boolean') throw new GwError('BAD_ARG', 'cont: boolean 이어야 합니다');
      o.cont = m.cont;
    }
    return o;
  }

  hello(c, m) {
    if (c.user) throw new GwError('ALREADY_HELLO', '이미 hello 했습니다');
    let user = null;
    if (m.token) {
      const u = this.byToken.get(m.token);
      if (u) {
        user = u;
        if (u.client) { const old = u.client; u.client = null; old.user = null; old.ws.close(4000, 'replaced'); }
        clearTimeout(u.aiTimer); clearTimeout(u.expireTimer);
      }
    }
    if (!user) {
      const nick = cleanText(m.nick ?? '');
      if (nick.length < 1 || [...nick].length > 16) throw new GwError('BAD_NICK', '닉네임은 1~16자입니다');
      if (this.byNick.has(nick.toLowerCase())) throw new GwError('NICK_TAKEN', '이미 사용 중인 닉네임입니다');
      if (this.users.size >= MAX_USERS) throw new GwError('SERVER_FULL', '서버가 가득 찼습니다');
      user = { uid: this.nextUid++, nick, token: newToken(), client: null, roomId: null };
      this.users.set(user.uid, user);
      this.byNick.set(nick.toLowerCase(), user);
      this.byToken.set(user.token, user);
    }
    clearTimeout(c.helloTimer);
    user.client = c; c.user = user;
    this.reply(c, m, {
      t: 'welcome', uid: user.uid, nick: user.nick, token: user.token, serverTime: Date.now(),
      version: VERSION, hostVersion: this.hostVersion, rooms: this.roomsList(),
      roomId: (user.roomId && this.rooms.has(user.roomId)) ? user.roomId : null,
      presets: this.presets.map((p) => ({ name: p.name, rule: p.rule, ruleObj: p.ruleObj })),
    });
    const room = user.roomId ? this.rooms.get(user.roomId) : null;
    if (room) room.onReconnect(user);
    else user.roomId = null;
  }

  heartbeat() {
    for (const c of this.clients) {
      if (!c.alive) { c.ws.terminate(); continue; }
      c.alive = false;
      try { c.ws.ping(); } catch {}
    }
  }

  shutdown() {
    for (const r of [...this.rooms.values()]) r.destroy();
    this.staticHost?.stop();
    this.store.flush();
    for (const c of this.clients) c.ws.close(1001, 'shutdown');
  }
}
