// 방(Room): 로비 상태 + mighty_host 프로세스 1개 관리 + 이벤트 마스킹 중계
import { HostProcess } from './host.js';
import { maskSnap, maskData } from './mask.js';
import { emptyRecord } from './store.js';
import { GwError, passEq, cleanText } from './util.js';

const SPEC_PID_BASE = 7;
const MAX_SPECTATORS = 30;
const SNAPSHOT_TIMEOUT_MS = 3000;

export class Room {
  constructor(gw, id, { name, ruleStr, ruleObj, summary, hostUser, password, turnTimeout, allowSpectators, solo = false }) {
    this.gw = gw;
    this.id = id;
    this.ruleStr = ruleStr;
    this.ruleObj = ruleObj;
    this.ruleSummary = summary || '';
    this.settings = {
      name, password: password || '', turnTimeout, allowSpectators,
      startMoney: 100, allowHint: true, spectatorSeesAll: false, solo,
    };
    this.hostUid = hostUser.uid;
    this.state = 'lobby';
    this.members = new Map(); // uid -> user
    this.specPid = new Map(); // uid -> 관전 pid
    this.nextSpecPid = SPEC_PID_BASE;
    this.kicked = new Set();
    this.seats = [];
    this._resizeSeats(ruleObj.nPlayerNum);
    this.host = null;
    this.seq = 0;
    this.lastSeq = 0;
    this.pendingAsks = new Map(); // pid -> Map(kind -> d)
    this.snapWaiters = [];
    this.syncing = new Set();
    this.sessionHumans = new Map(); // pid -> nick (start 시점)
    this.closed = false;
    // 방장은 0번 좌석
    this.members.set(hostUser.uid, hostUser);
    hostUser.roomId = id;
    this._seatUser(0, hostUser);
  }

  // ---------- 조회 ----------
  get n() { return this.seats.length; }
  userByUid(uid) { return this.members.get(uid) || null; }
  seatOf(user) { return this.seats.findIndex((s) => s.kind === 'human' && s.uid === user.uid); }
  pidOf(user) {
    const s = this.seatOf(user);
    return s >= 0 ? s : (this.specPid.get(user.uid) ?? -1);
  }
  userByPid(pid) {
    if (pid >= 0 && pid < this.n) {
      const s = this.seats[pid];
      return s.kind === 'human' ? this.members.get(s.uid) || null : null;
    }
    for (const [uid, p] of this.specPid) if (p === pid) return this.members.get(uid) || null;
    return null;
  }
  hasHumans() { return this.members.size > 0; }
  occupied() { return this.seats.filter((s) => s.kind !== 'empty').length; }

  summary() {
    return {
      roomId: this.id, name: this.settings.name,
      hostNick: this.members.get(this.hostUid)?.nick ?? '',
      players: this.occupied(), maxPlayers: this.n,
      humans: this.seats.filter((s) => s.kind === 'human').length, ais: this.seats.filter((s) => s.kind === 'ai').length,
      spectators: [...this.members.values()].filter((u) => this.seatOf(u) < 0).length,
      rule: this.ruleStr, ruleSummary: this.ruleSummary,
      hasPassword: !!this.settings.password, state: this.state,
    };
  }

  _seatView(s, i) {
    const o = { seat: i, kind: s.kind, money: s.money, record: s.record };
    if (s.kind === 'human') {
      const u = this.members.get(s.uid);
      o.uid = s.uid; o.nick = u?.nick ?? s.nick; o.connected = !!u?.client;
      if (s.replaced) o.aiControlled = true;
    } else if (s.kind === 'ai') {
      o.nick = s.nick; o.aiName = s.aiName; if (s.aiSetting) o.aiSetting = s.aiSetting;
    }
    return o;
  }

  stateFor(user) {
    const seat = this.seatOf(user);
    const { password, ...pub } = this.settings;
    return {
      t: 'room.state', roomId: this.id, name: this.settings.name, hostUid: this.hostUid,
      rule: this.ruleStr, ruleObj: this.ruleObj, ruleSummary: this.ruleSummary,
      settings: { ...pub, hasPassword: !!password },
      state: this.state,
      seats: this.seats.map((s, i) => this._seatView(s, i)),
      spectators: [...this.members.values()].filter((u) => this.seatOf(u) < 0).map((u) => ({ uid: u.uid, nick: u.nick, connected: !!u.client })),
      you: { uid: user.uid, seat: seat >= 0 ? seat : null, spectator: seat < 0 },
    };
  }

  broadcastState() {
    if (this.closed) return;
    for (const u of this.members.values()) this.gw.send(u, this.stateFor(u));
    this.gw.scheduleRoomsPush();
  }
  broadcast(msg) { for (const u of this.members.values()) this.gw.send(u, msg); }
  sysChat(text) { this.broadcast({ t: 'chat', from: null, text, system: true, ts: Date.now() }); }

  // ---------- 좌석 ----------
  _blankSeat() { return { kind: 'empty', money: 0, record: emptyRecord() }; }
  _resizeSeats(n) {
    while (this.seats.length < n) this.seats.push(this._blankSeat());
    const removed = [];
    while (this.seats.length > n) removed.push(this.seats.pop());
    return removed;
  }
  _refreshSeatStats(i) {
    const s = this.seats[i];
    if (s.kind === 'human') {
      const u = this.members.get(s.uid);
      const v = this.gw.store.get(u?.nick ?? s.nick, this.settings.startMoney);
      s.money = v.money; s.record = v.record;
    } else if (s.kind === 'ai') { s.money = this.settings.startMoney; s.record = emptyRecord(); }
    else { s.money = 0; s.record = emptyRecord(); }
  }
  _seatUser(i, user) {
    this.specPid.delete(user.uid);
    this.seats[i] = { kind: 'human', uid: user.uid, nick: user.nick, money: 0, record: emptyRecord() };
    this._refreshSeatStats(i);
  }
  _makeSpectator(user) {
    if (!this.specPid.has(user.uid)) this.specPid.set(user.uid, this.nextSpecPid++);
  }

  // ---------- 입장/퇴장 ----------
  join(user, { password, spectate }) {
    if (this.closed) throw new GwError('NO_ROOM', '방이 없습니다');
    if (this.kicked.has(user.uid)) throw new GwError('KICKED', '강퇴된 방입니다');
    if (this.settings.solo && user.uid !== this.hostUid) throw new GwError('NO_ROOM', '혼자 하는 방에는 들어갈 수 없습니다');
    if (this.settings.password && !(typeof password === 'string' && passEq(password, this.settings.password))) {
      throw new GwError('BAD_PASSWORD', '비밀번호가 틀렸습니다');
    }
    let seat = -1;
    if (!spectate && this.state === 'lobby') {
      seat = this.seats.findIndex((s) => s.kind === 'empty');
      if (seat < 0) seat = this.seats.findIndex((s) => s.kind === 'ai');   // 컴퓨터 자리는 사람에게 양보
    }
    if (seat < 0) {
      if (!this.settings.allowSpectators && this.hostUid !== user.uid) throw new GwError('ROOM_FULL', '자리가 없고 관전이 허용되지 않습니다');
      if ([...this.members.values()].filter((u) => this.seatOf(u) < 0).length >= MAX_SPECTATORS) throw new GwError('ROOM_FULL', '관전자가 가득 찼습니다');
    }
    this.members.set(user.uid, user);
    user.roomId = this.id;
    if (seat >= 0) this._seatUser(seat, user); else this._makeSpectator(user);
    this.sysChat(`${user.nick} 님이 ${seat >= 0 ? '입장' : '관전으로 입장'}했습니다.`);
    if (this.state === 'playing' && seat < 0) {
      this.broadcastState();
      this.sync(user);
    } else {
      this.broadcastState();
    }
  }

  /** 퇴장/강퇴/세션 만료 공통 처리 */
  removeUser(user, why = 'leave') {
    if (!this.members.has(user.uid)) return;
    const idx = this.seatOf(user);
    const defAi = this.gw.defaultAi();
    if (this.state === 'playing') {
      if (idx >= 0) {
        const s = this.seats[idx];
        if (!s.replaced) this.host?.send({ cmd: 'replace', pid: idx, kind: 'ai', ai: defAi });
        this.seats[idx] = { kind: 'ai', aiName: defAi, nick: `AI ${idx + 1}`, money: s.money, record: emptyRecord() };
      } else {
        /* 관전자는 게이트웨이가 처리 */
      }
    } else if (idx >= 0) {
      this.seats[idx] = this._blankSeat();
    }
    this.members.delete(user.uid);
    this.specPid.delete(user.uid);
    this.syncing.delete(user.uid);
    user.roomId = null;
    if (why === 'kick') { this.kicked.add(user.uid); this.gw.send(user, { t: 'room.closed', reason: 'KICKED' }); }
    else if (why === 'leave') this.gw.send(user, { t: 'room.closed', reason: 'LEFT' });
    this.gw.afterRoomLeave(user);
    if (!this.hasHumans()) return this.close('EMPTY');
    if (this.hostUid === user.uid) {
      const next = [...this.members.values()].find((u) => this.seatOf(u) >= 0) || [...this.members.values()][0];
      this.hostUid = next.uid;
      this.sysChat(`${next.nick} 님이 방장이 되었습니다.`);
    }
    this.sysChat(`${user.nick} 님이 ${why === 'kick' ? '강퇴되었습니다' : '퇴장했습니다'}.`);
    this.broadcastState();
  }

  close(reason) {
    if (this.closed) return;
    this.closed = true;
    for (const w of this.snapWaiters) w(null);
    this.snapWaiters = [];
    if (this.host) { this.host.stop(); this.host = null; }
    for (const u of this.members.values()) {
      u.roomId = null;
      this.gw.send(u, { t: 'room.closed', reason });
      this.gw.afterRoomLeave(u);
    }
    this.members.clear();
    this.gw.rooms.delete(this.id);
    this.gw.scheduleRoomsPush();
  }

  // ---------- 로비 조작 (방장) ----------
  requireHost(user) { if (user.uid !== this.hostUid) throw new GwError('NOT_HOST', '방장만 할 수 있습니다'); }
  requireLobby() { if (this.state !== 'lobby') throw new GwError('BAD_STATE', '게임 중에는 할 수 없습니다'); }

  async setRule(user, ruleStr) {
    this.requireHost(user); this.requireLobby();
    const { ruleObj, summary } = await this.gw.checkRule(ruleStr);
    this.requireLobby();
    this.ruleStr = ruleStr; this.ruleObj = ruleObj; this.ruleSummary = summary;
    const removed = this._resizeSeats(ruleObj.nPlayerNum);
    for (const s of removed) if (s.kind === 'human') {
      const u = this.members.get(s.uid);
      if (u) this._makeSpectator(u);
    }
    // 줄어든 뒤에도 방장이 관전이 될 수 있으므로 그대로 둔다
    for (let i = 0; i < this.n; i++) this._refreshSeatStats(i);
    this.sysChat('룰이 변경되었습니다.');
    this.broadcastState();
  }

  seatSet(user, { seat, kind, name: aiNick, aiName, aiSetting }) {
    this.requireHost(user); this.requireLobby();
    if (seat >= this.n) throw new GwError('BAD_ARG', '없는 좌석');
    const cur = this.seats[seat];
    if (cur.kind === 'human') {
      if (cur.uid === user.uid) throw new GwError('BAD_ARG', '자신의 좌석은 바꿀 수 없습니다 (room.stand 사용)');
      const u = this.members.get(cur.uid);
      if (u) this._makeSpectator(u);
    }
    if (kind === 'empty') this.seats[seat] = this._blankSeat();
    else {
      const name = aiName ?? this.gw.defaultAi();
      if (!this.gw.hasAi(name)) throw new GwError('BAD_ARG', '알 수 없는 AI');
      const nick = cleanText(aiNick ?? '').slice(0, 16) || `AI ${seat + 1}`;
      this.seats[seat] = { kind: 'ai', aiName: name, aiSetting: aiSetting || '', nick, money: 0, record: emptyRecord() };
      this._refreshSeatStats(seat);
    }
    this.broadcastState();
  }

  sit(user, seat) {
    this.requireLobby();
    if (seat >= this.n) throw new GwError('BAD_ARG', '없는 좌석');
    if (this.seats[seat].kind === 'human') throw new GwError('SEAT_TAKEN', '다른 사람이 앉아 있습니다');
    const old = this.seatOf(user);
    if (old >= 0) this.seats[old] = this._blankSeat();
    this._seatUser(seat, user);
    this.broadcastState();
  }

  stand(user) {
    this.requireLobby();
    const old = this.seatOf(user);
    if (old < 0) throw new GwError('BAD_STATE', '앉아 있지 않습니다');
    if (!this.settings.allowSpectators && user.uid !== this.hostUid) throw new GwError('BAD_STATE', '관전이 허용되지 않는 방입니다');
    this.seats[old] = this._blankSeat();
    this._makeSpectator(user);
    this.broadcastState();
  }

  kick(user, uid) {
    this.requireHost(user);
    if (uid === user.uid) throw new GwError('BAD_ARG', '자신은 강퇴할 수 없습니다');
    const t = this.members.get(uid);
    if (!t) throw new GwError('NO_USER', '방에 없는 사용자입니다');
    this.removeUser(t, 'kick');
  }

  transfer(user, uid) {
    this.requireHost(user);
    const t = this.members.get(uid);
    if (!t) throw new GwError('NO_USER', '방에 없는 사용자입니다');
    this.hostUid = uid;
    this.sysChat(`${t.nick} 님이 방장이 되었습니다.`);
    this.broadcastState();
  }

  updateSettings(user, s) {
    this.requireHost(user);
    if (s.name !== undefined) this.settings.name = s.name;
    if (s.password !== undefined) this.settings.password = s.password;
    if (s.turnTimeout !== undefined) this.settings.turnTimeout = s.turnTimeout;
    if (s.allowSpectators !== undefined) this.settings.allowSpectators = s.allowSpectators;
    if (s.allowHint !== undefined) this.settings.allowHint = s.allowHint;
    if (s.spectatorSeesAll !== undefined) this.settings.spectatorSeesAll = s.spectatorSeesAll;
    if (s.startMoney !== undefined) {
      this.requireLobby();
      this.settings.startMoney = s.startMoney;
      for (let i = 0; i < this.n; i++) this._refreshSeatStats(i);
    }
    this.broadcastState();
  }

  chat(user, text) {
    const idx = this.seatOf(user);
    if (this.state === 'playing' && idx >= 0 && this.host) {
      this.host.send({ cmd: 'chat', pid: idx, text });
    } else {
      this.broadcast({ t: 'chat', from: { uid: user.uid, nick: user.nick }, text, ts: Date.now() });
    }
  }

  // ---------- 게임 시작/종료 ----------
  start(user, { fillAi = false } = {}) {
    this.requireHost(user); this.requireLobby();
    if (!this.seats.some((s) => s.kind === 'human')) throw new GwError('NO_HUMAN', '사람이 한 명도 앉아 있지 않습니다');
    if (fillAi) this.seats.forEach((s, i) => { if (s.kind === 'empty') { this.seats[i] = { kind: 'ai', aiName: this.gw.defaultAi(), aiSetting: '', nick: `AI ${i + 1}`, money: 0, record: emptyRecord() }; this._refreshSeatStats(i); } });
    if (this.seats.some((s) => s.kind === 'empty')) throw new GwError('SEATS_NOT_FULL', '빈 좌석이 있습니다');
    if (!this.seats.some((s) => s.kind === 'human')) throw new GwError('NO_HUMAN', '사람이 한 명도 앉아 있지 않습니다');
    let host;
    try { host = new HostProcess(this.gw.cfg.hostBin, `room${this.id}`); }
    catch (e) { throw new GwError('HOST_FAILED', '호스트를 실행하지 못했습니다'); }
    this.host = host;
    this.state = 'playing';
    this.seq = 0; this.lastSeq = 0;
    this.pendingAsks.clear();
    this.sessionHumans.clear();
    this.syncing.clear();
    host.on('msg', (m) => this._onHostMsg(host, m));
    host.on('exit', (info) => this._onHostExit(host, info));
    const seats = this.seats.map((s, i) => {
      if (s.kind === 'human') {
        this.sessionHumans.set(i, this.members.get(s.uid)?.nick ?? s.nick);
        return { pid: i, kind: 'web', name: this.members.get(s.uid)?.nick ?? s.nick, money: s.money, record: s.record };
      }
      return { pid: i, kind: 'ai', name: s.nick, ai: s.aiName, aiSetting: s.aiSetting || '', money: s.money, record: s.record };
    });
    const tt = this.settings.turnTimeout * 1000;
    host.send({
      cmd: 'start', rule: this.ruleStr, seats, ...(this.gw.cfg.pace ? { pace: this.gw.cfg.pace } : {}),
      timeout: { turn: tt, election: tt, privilege: tt ? Math.max(tt, 60000) : 0, other: tt },
    });
    // 이미 끊겨 있는 사람 좌석은 바로 AI 가 대신 둠
    this.seats.forEach((s, i) => {
      if (s.kind === 'human' && !this.members.get(s.uid)?.client) this.replaceSeatWithAi(i);
    });
    this.sysChat('게임을 시작합니다.');
    this.broadcastState();
  }

  replaceSeatWithAi(i) {
    const s = this.seats[i];
    if (this.state !== 'playing' || !this.host || s.kind !== 'human' || s.replaced) return;
    s.replaced = true;
    this.host.send({ cmd: 'replace', pid: i, kind: 'ai', ai: this.gw.defaultAi() });
    this.broadcastState();
  }

  /** 접속 복귀: 교체되었던 좌석이면 rejoin, 그리고 상태 동기화 */
  onReconnect(user) {
    const idx = this.seatOf(user);
    if (this.state === 'playing' && idx >= 0 && this.seats[idx].replaced) {
      this.seats[idx].replaced = false;
      this.host?.send({ cmd: 'rejoin', pid: idx, name: user.nick });
    }
    this.gw.send(user, this.stateFor(user));
    this.broadcastState();
    if (this.state === 'playing') this.sync(user);
  }

  onDisconnect(user) {
    if (this.closed) return;
    this.broadcastState();
  }

  requestSnapshot() {
    return new Promise((resolve) => {
      if (!this.host) return resolve(null);
      const t = setTimeout(() => { const k = this.snapWaiters.indexOf(w); if (k >= 0) this.snapWaiters.splice(k, 1); resolve(null); }, SNAPSHOT_TIMEOUT_MS);
      const w = (v) => { clearTimeout(t); resolve(v); };
      this.snapWaiters.push(w);
      this.host.send({ cmd: 'snapshot' });
    });
  }

  async sync(user) {
    this.syncing.add(user.uid);
    const r = await this.requestSnapshot();
    if (!this.syncing.delete(user.uid)) return; // 그 사이 퇴장
    if (!r) return this.gw.send(user, { t: 'error', code: 'SYNC_FAILED', msg: '상태 동기화에 실패했습니다' });
    const viewer = this._viewer(user);
    const pid = this.pidOf(user);
    const asks = (r.pending || []).filter((a) => a && a.to === pid).map((a) => a.d);
    const msg = { t: 'game.sync', snap: maskSnap(r.snap, viewer), seq: r.seq };
    if (asks.length) { msg.pendingAsk = asks[0]; if (asks.length > 1) msg.pendingAsks = asks; }
    this.gw.send(user, msg);
  }

  _viewer(user) {
    const seat = this.seatOf(user);
    return { pid: this.pidOf(user), spectator: seat < 0, seesAll: !!this.settings.spectatorSeesAll };
  }

  // 클라이언트 → 호스트
  act(user, fields) {
    const pid = this.seatOf(user);
    if (this.state !== 'playing' || !this.host) throw new GwError('BAD_STATE', '게임 중이 아닙니다');
    if (pid < 0) throw new GwError('NOT_PLAYER', '선수가 아닙니다');
    const pend = this.pendingAsks.get(pid);
    if (!pend || !pend.has(fields.kind)) throw new GwError('NO_PENDING_ASK', '지금 받는 입력이 아닙니다');
    this.host.send({ cmd: 'act', pid, ...fields });
  }

  helpOrHint(user, cmd) {
    if (this.state !== 'playing' || !this.host) throw new GwError('BAD_STATE', '게임 중이 아닙니다');
    const pid = this.seatOf(user);
    if (pid < 0) throw new GwError('NOT_PLAYER', '선수가 아닙니다');
    if (cmd.cmd === 'hint' && !this.settings.allowHint) throw new GwError('HINT_DISABLED', '힌트가 꺼져 있는 방입니다');
    this.host.send({ ...cmd, pid });
  }

  // ---------- 호스트 → 클라이언트 ----------
  _onHostMsg(host, m) {
    if (host !== this.host || !m || typeof m !== 'object') return;
    switch (m.ev) {
      case 'ready': case 'started': case 'stopped': return;
      case 'reject': {
        const u = this.userByPid(m.to);
        if (u) this.gw.send(u, { t: 'error', code: 'ACT_REJECTED', msg: `입력이 거부되었습니다: ${m.d?.reason}`, kind: m.d?.kind, reason: m.d?.reason });
        return;
      }
      case 'error':
        console.error(`[room ${this.id}] host error`, m.code, m.msg);
        return;
      case 'snapshot': {
        const w = this.snapWaiters.shift();
        if (w) w({ snap: m.snap, pending: m.pending, seq: Number.isInteger(m.seq) ? Math.max(m.seq, this.lastSeq) : this.lastSeq });
        return;
      }
      default: break;
    }
    if (typeof m.ev !== 'string') return;
    const seq = Number.isInteger(m.seq) ? m.seq : ++this.seq;
    if (seq > this.lastSeq) this.lastSeq = seq;
    let to = m.to;
    if (m.ev === 'ask' && to !== undefined) {
      if (!this.pendingAsks.has(to)) this.pendingAsks.set(to, new Map());
      this.pendingAsks.get(to).set(m.d?.kind, m.d);
    } else if (m.ev === 'ask_done') {
      const pid = m.d?.pid ?? to;
      this.pendingAsks.get(pid)?.delete(m.d?.kind);
      if (to === undefined) to = pid;
    }
    for (const u of this.members.values()) {
      if (this.syncing.has(u.uid) || !u.client) continue;
      const viewer = this._viewer(u);
      if (to !== undefined && viewer.pid !== to) continue;
      const out = { t: 'g', seq, ev: m.ev, d: maskData(m.ev, m.d, m.snap, viewer), snap: maskSnap(m.snap, viewer) };
      if (to !== undefined) out.to = to;
      this.gw.send(u, out);
    }
    if (m.ev === 'end') this._applyReport(m);
    else if (m.ev === 'terminate') this._endSession();
  }

  _applyReport(m) {
    const players = m.snap?.players || [];
    const rep = m.d?.report || {};
    const recs = Array.isArray(rep.records) ? rep.records : [];
    for (const r of recs) {
      const p = players[r.id];
      if (!p) continue;
      const nick = this.sessionHumans.get(p.pid);
      if (!nick) continue;
      const money = Array.isArray(rep.money) && Number.isFinite(rep.money[r.id]) ? rep.money[r.id] : p.money;
      this.gw.store.set(nick, money, r.recordAll || r.record);
    }
    this.seats.forEach((s, i) => { if (s.kind === 'human') this._refreshSeatStats(i); });
    this.broadcastState();
  }

  _endSession() {
    if (this.host) { const h = this.host; this.host = null; h.stop(); }
    this.state = 'lobby';
    this.pendingAsks.clear();
    this.syncing.clear();
    for (const w of this.snapWaiters) w(null);
    this.snapWaiters = [];
    // 게임 중 AI 로 교체되어 있던 접속 끊김 좌석은 그대로 두고 replaced 만 해제
    for (const s of this.seats) if (s.kind === 'human') delete s.replaced;
    this.seats.forEach((s, i) => this._refreshSeatStats(i));
    this.sysChat('게임이 종료되어 대기실로 돌아갑니다.');
    this.broadcastState();
  }

  _onHostExit(host, info) {
    if (host !== this.host) return;
    this.host = null;
    if (info.expected || this.closed) return;
    console.error(`[room ${this.id}] host 프로세스 비정상 종료`, info.code, info.sig, info.err?.message || '');
    this.broadcast({ t: 'chat', from: null, text: '게임 호스트가 비정상 종료되어 방을 닫습니다.', system: true, ts: Date.now() });
    this.close('HOST_CRASHED');
  }

  /** 서버 종료 등에서 호출 */
  destroy() { this.close('SERVER_SHUTDOWN'); }
}
