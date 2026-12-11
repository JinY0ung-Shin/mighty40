#!/usr/bin/env node
// 모의 게이트웨이 + 정적 서버. 사용: node web/dev/mock-server.js [--port 8080] [--fast]
// 실제 게이트웨이(server/)와 달리 룰 로직은 dev/sim.js 의 단순 시뮬레이터가 대신한다.
import http from 'node:http';
import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { randomBytes } from 'node:crypto';
import { acceptUpgrade } from './ws.js';
import { Sim } from './sim.js';
import { decodeRule, encodeRule } from '../js/rule/codec.js';
import { BUILTIN_PRESETS } from '../js/rule/presets.js';

const WEB_ROOT = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..');
const MIME = { '.html': 'text/html; charset=utf-8', '.js': 'text/javascript; charset=utf-8', '.css': 'text/css; charset=utf-8', '.png': 'image/png', '.wav': 'audio/wav', '.json': 'application/json; charset=utf-8', '.ico': 'image/x-icon', '.svg': 'image/svg+xml', '.jpg': 'image/jpeg' };
const AI_NAMES = ['무현', '대중', '영삼', '태우', '두환', '정희', '재인'];
const zeroRec = () => ({ wm: 0, lm: 0, wf: 0, lf: 0, wa: 0, la: 0 });

const AIS = [{
  name: 'Black Sheep Wall',
  explain: "미리 정의된 '벌점 테이블'을 바탕으로, 가능한 모든 경우에 대한 벌점을 계산하여 이 중 가장 적은 벌점을 가지는 해를 구한다 : 일종의 'Greedy' 알고리즘으로, 이론적으로는 최적 해를 구하지만 지나친 지레 짐작이 늘 좋은 것만은 아니라는 사실을 새삼 까닫게 된다 : 주의: 이 알고리즘은 다른 사람의 패를 모두 읽을 수 있다 !",
  options: [
    { key: 'useSimulation', label: '확장 알고리즘 사용', type: 'bool', default: false, help: '주의: 확장 알고리즘을 사용하면 게임 진행이 다소 느려질 수 있습니다' },
    { key: 'goalMode', label: '목표를 1 씩 올림', type: 'bool', default: false },
    { key: 'factor', label: '주공이 되려는 경향성', type: 'int', min: 0, max: 10, default: 0 },
  ],
}];

export function startServer({ port = 8080, fast = false, root = WEB_ROOT, graceMs } = {}) {
  const users = new Map();      // uid -> user
  const tokens = new Map();     // token -> uid
  const rooms = new Map();      // roomId -> room
  let uidSeq = 1, roomSeq = 1;
  const grace = graceMs ?? (fast ? 1500 : 60000);

  // ---------- HTTP ----------
  const server = http.createServer((req, res) => {
    try {
      let p = decodeURIComponent(new URL(req.url, 'http://x').pathname);
      if (p.endsWith('/')) p += 'index.html';
      const file = path.resolve(root, '.' + p);
      if (file !== root && !file.startsWith(root + path.sep)) { res.writeHead(403).end('forbidden'); return; }
      fs.stat(file, (err, st) => {
        if (err || !st.isFile()) { res.writeHead(404).end('not found'); return; }
        res.writeHead(200, { 'Content-Type': MIME[path.extname(file).toLowerCase()] ?? 'application/octet-stream', 'Cache-Control': 'no-cache', 'Content-Length': st.size });
        fs.createReadStream(file).pipe(res);
      });
    } catch { res.writeHead(400).end('bad request'); }
  });
  server.on('upgrade', (req, socket) => {
    if (new URL(req.url, 'http://x').pathname !== '/ws') { socket.destroy(); return; }
    const conn = acceptUpgrade(req, socket); if (conn) onConnection(conn);
  });

  // ---------- 전송 헬퍼 ----------
  const sendTo = (u, msg) => { if (u?.conn && !u.conn.closed) u.conn.send(JSON.stringify(msg)); };
  const err = (u, code, msg, rid) => sendTo(u, { t: 'error', code, msg, ...(rid !== undefined ? { rid } : {}) });
  const roomUsers = (room) => [...room.seats.filter((s) => s.kind === 'human').map((s) => users.get(s.uid)), ...room.spectators.map((uid) => users.get(uid))].filter(Boolean);
  const summary = (room) => ({
    roomId: room.id, name: room.name, hostNick: users.get(room.hostUid)?.nick ?? '', players: room.seats.filter((s) => s.kind !== 'empty').length,
    maxPlayers: room.seats.length, spectators: room.spectators.length, rule: room.rule, ruleSummary: ruleSummary(room.ruleObj),
    hasPassword: !!room.settings.password, state: room.state,
  });
  const ruleSummary = (r) => `${r.nPlayerNum}마 · 최소 ${r.nMinScore}${r.bFriend ? '' : ' · 노프렌드'}`;
  const allSummaries = () => [...rooms.values()].map(summary);
  const pushRooms = () => { for (const u of users.values()) if (u.conn && !u.conn.closed) sendTo(u, { t: 'rooms', rooms: allSummaries() }); };

  function roomStateFor(room, u) {
    const seatIdx = room.seats.findIndex((s) => s.uid === u.uid);
    const { password, ...settings } = room.settings;
    return {
      t: 'room.state', roomId: room.id, name: room.name, hostUid: room.hostUid, rule: room.rule, settings: { ...settings, hasPassword: !!password },
      state: room.state,
      seats: room.seats.map((s, i) => ({ seat: i, kind: s.kind, ...(s.kind === 'human' ? { uid: s.uid, nick: users.get(s.uid)?.nick, connected: !!users.get(s.uid)?.conn && !users.get(s.uid).conn.closed } : {}), ...(s.kind === 'ai' ? { aiName: s.aiName, aiSetting: s.aiSetting } : {}), money: s.money ?? 0, record: s.record ?? zeroRec() })),
      spectators: room.spectators.map((id) => ({ uid: id, nick: users.get(id)?.nick })),
      you: { uid: u.uid, seat: seatIdx >= 0 ? seatIdx : null, spectator: seatIdx < 0 },
    };
  }
  function pushRoom(room, rid, only) {
    for (const u of roomUsers(room)) { const m = roomStateFor(room, u); if (only === u && rid !== undefined) m.rid = rid; sendTo(u, m); }
    pushRooms();
  }
  const sysChat = (room, text) => { const m = { t: 'chat', from: null, text, system: true, ts: Date.now() }; for (const u of roomUsers(room)) sendTo(u, m); };

  // ---------- 접속 ----------
  function onConnection(conn) {
    let user = null;
    conn.on('message', (txt) => {
      let m; try { m = JSON.parse(txt); } catch { return; }
      if (!m || typeof m.t !== 'string') return;
      try {
        if (m.t === 'hello') { user = hello(conn, m) ?? user; return; }
        if (!user) { conn.send(JSON.stringify({ t: 'error', code: 'NO_HELLO', msg: '먼저 hello 가 필요합니다', rid: m.rid })); return; }
        handle(user, m);
      } catch (e) { console.error(e); err(user, 'INTERNAL', String(e.message), m.rid); }
    });
    conn.on('close', () => { if (user && user.conn === conn) onDisconnect(user); });
  }
  function hello(conn, m) {
    const nick = String(m.nick ?? '').trim();
    let u = m.token ? users.get(tokens.get(m.token)) : null;
    if (u) {                                    // 재접속
      if (u.conn && u.conn !== conn) { const old = u.conn; u.conn = null; old.close(1000); }
      clearTimeout(u.graceTimer); u.conn = conn;
    } else {
      if (nick.length < 1 || nick.length > 16) { conn.send(JSON.stringify({ t: 'error', code: 'BAD_NICK', msg: '닉네임은 1~16자여야 합니다' })); return null; }
      for (const o of users.values()) if (o.nick === nick && o.conn && !o.conn.closed) { conn.send(JSON.stringify({ t: 'error', code: 'NICK_TAKEN', msg: '같은 이름이 존재합니다' })); return null; }
      u = { uid: uidSeq++, nick, token: randomBytes(12).toString('hex'), conn, roomId: null, recordAll: zeroRec() };
      users.set(u.uid, u); tokens.set(u.token, u.uid);
    }
    sendTo(u, { t: 'welcome', uid: u.uid, nick: u.nick, token: u.token, serverTime: Date.now(), version: 'mock-1.0', rooms: allSummaries(), presets: BUILTIN_PRESETS.map((p) => ({ name: p.name, rule: p.rule })) });
    const room = u.roomId ? rooms.get(u.roomId) : null;
    if (room) {
      pushRoom(room);
      if (room.sim) sendGameSync(room, u);
    }
    return u;
  }
  function onDisconnect(u) {
    u.conn = null;
    const room = u.roomId ? rooms.get(u.roomId) : null;
    if (room) pushRoom(room);
    u.graceTimer = setTimeout(() => { if (!u.conn) { leaveRoom(u, '접속 끊김'); users.delete(u.uid); tokens.delete(u.token); } }, grace);
    u.graceTimer.unref?.();
  }
  function sendGameSync(room, u) {
    const pid = room.seats.findIndex((s) => s.uid === u.uid);
    const sim = room.sim; const snap = maskSnap(room, sim.snapshot(), pid);
    const m = { t: 'game.sync', snap, seq: sim.seq };
    const pa = pid >= 0 ? sim.pendingAsk(pid) : null; if (pa) m.pendingAsk = pa;
    sendTo(u, m);
  }

  // ---------- 마스킹 (§3.4) ----------
  function maskSnap(room, snap, viewerPid) {
    if (!snap) return snap;
    const s = structuredClone(snap); const end = s.phase === 'end'; const all = room.settings.spectatorSeesAll && viewerPid < 0;
    for (const p of s.players) if (!(end || all || p.pid === viewerPid)) p.hand = null;
    const masterPid = s.master >= 0 ? s.players[s.master].pid : -99;
    if (!(end || viewerPid === masterPid)) s.drop = null;
    return s;
  }
  function deliverGameEvent(room, m) {
    if (m.ev === '__finished') return finishGame(room);
    for (const u of roomUsers(room)) {
      const pid = room.seats.findIndex((s) => s.uid === u.uid);
      if (m.to !== undefined && m.to !== pid) continue;
      const d = structuredClone(m.d); const snap = maskSnap(room, m.snap, pid);
      if (m.ev === 'privilege_end' && snap.drop === null) d.drop = null;
      if (m.ev === 'deal' && m.d.mode !== 10 && snap.players[m.d.to] && snap.players[m.d.to].pid !== pid && m.d.to >= 0) d.card = 0;
      sendTo(u, { t: 'g', seq: m.seq, ev: m.ev, d, snap, ...(m.to !== undefined ? { to: m.to } : {}) });
    }
  }
  function finishGame(room) {
    room.sim = null; room.state = 'lobby';
    sysChat(room, '게임이 종료되어 대기실로 돌아갑니다');
    pushRoom(room);
  }

  // ---------- 방 로직 ----------
  const emptySeat = () => ({ kind: 'empty', money: 0, record: zeroRec() });
  function makeSeats(n, old = []) { return Array.from({ length: n }, (_, i) => old[i] ?? emptySeat()); }
  function seatOf(room, u) { return room.seats.findIndex((s) => s.uid === u.uid); }
  function removeFromRoom(room, u) {
    const i = seatOf(room, u);
    if (i >= 0) {
      if (room.sim) { room.sim.replace(i); room.seats[i] = { kind: 'ai', aiName: AI_NAMES[i % AI_NAMES.length], aiSetting: '', money: room.seats[i].money, record: room.seats[i].record, replacedFrom: u.nick }; }
      else room.seats[i] = emptySeat();
    }
    room.spectators = room.spectators.filter((x) => x !== u.uid);
    u.roomId = null;
  }
  function leaveRoom(u, reason = '') {
    const room = u.roomId ? rooms.get(u.roomId) : null; if (!room) return;
    removeFromRoom(room, u);
    sysChat(room, `${u.nick} 님이 퇴장하였습니다${reason ? ` (${reason})` : ''}`);
    afterMembership(room);
  }
  function afterMembership(room) {
    const humans = roomUsers(room);
    if (!humans.length) { room.sim?.stop(); rooms.delete(room.id); pushRooms(); return; }
    if (!users.get(room.hostUid) || !humans.some((x) => x.uid === room.hostUid)) {
      const nh = humans.find((x) => seatOf(room, x) >= 0) ?? humans[0]; room.hostUid = nh.uid; sysChat(room, `${nh.nick} 님이 방장이 되었습니다`);
    }
    pushRoom(room);
  }
  const needRoom = (u, rid) => { const r = u.roomId ? rooms.get(u.roomId) : null; if (!r) err(u, 'NOT_IN_ROOM', '방에 있지 않습니다', rid); return r; };
  const needHost = (u, room, rid) => { if (room.hostUid !== u.uid) { err(u, 'NOT_HOST', '방장만 할 수 있습니다', rid); return false; } return true; };
  const needLobby = (room, u, rid) => { if (room.state !== 'lobby') { err(u, 'BAD_STATE', '게임 진행 중에는 할 수 없습니다', rid); return false; } return true; };

  function handle(u, m) {
    const rid = m.rid; let replied = false;
    const ok = () => { if (!replied && rid !== undefined) sendTo(u, { t: 'ok', rid }); };
    switch (m.t) {
      case 'ping': sendTo(u, { t: 'pong', ...(rid !== undefined ? { rid } : {}) }); return;
      case 'rooms.list': sendTo(u, { t: 'rooms', rooms: allSummaries(), ...(rid !== undefined ? { rid } : {}) }); return;
      case 'ai.list': sendTo(u, { t: 'ai.list', ais: AIS, ...(rid !== undefined ? { rid } : {}) }); return;
      case 'rule.encode': try { sendTo(u, { t: 'rule.encoded', rule: encodeRule(m.rule), rid }); } catch (e) { err(u, 'BAD_RULE', e.message, rid); } return;
      case 'rule.decode': try { sendTo(u, { t: 'rule.decoded', rule: decodeRule(m.rule), rid }); } catch (e) { err(u, 'BAD_RULE', e.message, rid); } return;
      case 'room.create': {
        if (u.roomId) return err(u, 'ALREADY_IN_ROOM', '이미 방에 있습니다', rid);
        let ruleObj; try { ruleObj = decodeRule(m.rule ?? BUILTIN_PRESETS[0].rule); } catch (e) { return err(u, 'BAD_RULE', e.message, rid); }
        const name = String(m.name ?? '').trim() || `${u.nick} 의 방`;
        const room = { id: String(roomSeq++), name: name.slice(0, 30), hostUid: u.uid, rule: encodeRule(ruleObj), ruleObj, state: 'lobby', spectators: [], sim: null,
          settings: { password: m.password || '', turnTimeout: m.turnTimeout ?? 30, allowSpectators: m.allowSpectators ?? true, startMoney: 0, allowHint: true, spectatorSeesAll: false },
          seats: makeSeats(ruleObj.nPlayerNum) };
        room.seats[0] = { kind: 'human', uid: u.uid, money: 0, record: zeroRec() };
        rooms.set(room.id, room); u.roomId = room.id;
        pushRoom(room, rid, u); replied = true; return;
      }
      case 'room.join': {
        if (u.roomId) return err(u, 'ALREADY_IN_ROOM', '이미 방에 있습니다', rid);
        const room = rooms.get(String(m.roomId)); if (!room) return err(u, 'ROOM_NOT_FOUND', '방을 찾을 수 없습니다', rid);
        if (room.settings.password && room.settings.password !== m.password) return err(u, 'BAD_PASSWORD', '접근이 거부되었습니다 (비밀번호)', rid);
        const free = room.seats.findIndex((s) => s.kind === 'empty');
        let spectate = !!m.spectate || room.state === 'playing' || free < 0;
        if (spectate && !room.settings.allowSpectators) return err(u, free < 0 && room.state === 'lobby' ? 'ROOM_FULL' : 'SPECTATE_DISABLED', free < 0 && room.state === 'lobby' ? '이미 인원이 다 찼습니다' : '관전자를 허용하지 않습니다', rid);
        if (spectate) room.spectators.push(u.uid); else room.seats[free] = { kind: 'human', uid: u.uid, money: 0, record: zeroRec() };
        u.roomId = room.id;
        const r = u.recordAll;
        sysChat(room, spectate ? `${u.nick} 님이 관전자로 입장하였습니다` : `${u.nick} 님이 입장하였습니다 - 주공:${r.wm}승${r.lm}패 프렌드:${r.wf}승${r.lf}패 야당:${r.wa}승${r.la}패`);
        pushRoom(room, rid, u); replied = true;
        if (room.sim) sendGameSync(room, u);
        return;
      }
      case 'room.leave': { leaveRoom(u); sendTo(u, { t: 'room.left', ...(rid !== undefined ? { rid } : {}) }); return; }
      case 'room.setRule': {
        const room = needRoom(u, rid); if (!room || !needHost(u, room, rid) || !needLobby(room, u, rid)) return;
        let ro; try { ro = decodeRule(m.rule); } catch (e) { return err(u, 'BAD_RULE', e.message, rid); }
        const n = ro.nPlayerNum; const old = room.seats;
        for (let i = n; i < old.length; i++) if (old[i].kind === 'human') room.spectators.push(old[i].uid);
        room.seats = makeSeats(n, old.slice(0, n)); room.rule = encodeRule(ro); room.ruleObj = ro;
        pushRoom(room, rid, u); replied = true; return;
      }
      case 'room.seat': {
        const room = needRoom(u, rid); if (!room || !needHost(u, room, rid) || !needLobby(room, u, rid)) return;
        const i = m.seat | 0; if (i < 0 || i >= room.seats.length) return err(u, 'BAD_SEAT', '잘못된 좌석입니다', rid);
        const cur = room.seats[i];
        if (cur.kind === 'human') { if (cur.uid === u.uid) return err(u, 'BAD_SEAT', '방장 좌석은 바꿀 수 없습니다', rid); room.spectators.push(cur.uid); }
        if (m.kind === 'ai') room.seats[i] = { kind: 'ai', aiName: m.aiName || AI_NAMES[i % AI_NAMES.length], aiSetting: m.aiSetting ?? '', money: 0, record: zeroRec() };
        else if (m.kind === 'empty') room.seats[i] = emptySeat(); else return err(u, 'BAD_CMD', 'kind 는 empty|ai', rid);
        pushRoom(room, rid, u); replied = true; return;
      }
      case 'room.sit': {
        const room = needRoom(u, rid); if (!room || !needLobby(room, u, rid)) return;
        const i = m.seat | 0; if (!room.seats[i] || room.seats[i].kind !== 'empty') return err(u, 'SEAT_TAKEN', '빈 좌석이 아닙니다', rid);
        const cur = seatOf(room, u); if (cur >= 0) room.seats[cur] = emptySeat();
        room.spectators = room.spectators.filter((x) => x !== u.uid);
        room.seats[i] = { kind: 'human', uid: u.uid, money: 0, record: zeroRec() };
        pushRoom(room, rid, u); replied = true; return;
      }
      case 'room.stand': {
        const room = needRoom(u, rid); if (!room || !needLobby(room, u, rid)) return;
        const cur = seatOf(room, u); if (cur < 0) return err(u, 'BAD_STATE', '앉아 있지 않습니다', rid);
        room.seats[cur] = emptySeat(); room.spectators.push(u.uid);
        if (room.hostUid === u.uid) { const nh = room.seats.find((s) => s.kind === 'human'); if (nh) room.hostUid = nh.uid; }
        pushRoom(room, rid, u); replied = true; return;
      }
      case 'room.kick': {
        const room = needRoom(u, rid); if (!room || !needHost(u, room, rid)) return;
        const t = users.get(m.uid); if (!t || t.roomId !== room.id || t === u) return err(u, 'BAD_USER', '대상이 없습니다', rid);
        removeFromRoom(room, t); sendTo(t, { t: 'room.closed', reason: '게임에서 추방당했습니다 !!' });
        sysChat(room, `${t.nick} 님이 게임에서 추방당했습니다 !!`); afterMembership(room); ok(); return;
      }
      case 'room.transfer': {
        const room = needRoom(u, rid); if (!room || !needHost(u, room, rid)) return;
        const t = users.get(m.uid); if (!t || t.roomId !== room.id) return err(u, 'BAD_USER', '대상이 없습니다', rid);
        room.hostUid = t.uid; sysChat(room, `${t.nick} 님이 방장이 되었습니다`); pushRoom(room, rid, u); replied = true; return;
      }
      case 'room.settings': {
        const room = needRoom(u, rid); if (!room || !needHost(u, room, rid)) return;
        if (m.name !== undefined) room.name = String(m.name).slice(0, 30) || room.name;
        for (const k of ['password', 'turnTimeout', 'allowSpectators', 'startMoney', 'allowHint', 'spectatorSeesAll']) if (m[k] !== undefined) room.settings[k] = m[k];
        pushRoom(room, rid, u); replied = true; return;
      }
      case 'room.start': {
        const room = needRoom(u, rid); if (!room || !needHost(u, room, rid) || !needLobby(room, u, rid)) return;
        if (room.seats.some((s) => s.kind === 'empty')) return err(u, 'SEATS_NOT_FULL', '빈 좌석이 있습니다', rid);
        startGame(room); pushRoom(room, rid, u); replied = true; return;
      }
      case 'room.chat': case 'chat': {
        const room = needRoom(u, rid); if (!room) return;
        const text = String(m.text ?? '').slice(0, 200).trim(); if (!text) return;
        const msg = { t: 'chat', from: { uid: u.uid, nick: u.nick }, text, ts: Date.now() };
        for (const x of roomUsers(room)) sendTo(x, msg);
        if (room.sim) { const id = room.sim.idOfPid(seatOf(room, u)); room.sim.emit('chat', { player: id, nick: u.nick, text, source: true }); }
        ok(); return;
      }
      case 'act': {
        const room = needRoom(u, rid); if (!room) return;
        const pid = seatOf(room, u);
        if (!room.sim || pid < 0 || !room.sim.act(pid, m)) return err(u, 'BAD_STATE', '지금은 해당 입력을 받지 않습니다', rid);
        ok(); return;
      }
      case 'help': {
        const room = needRoom(u, rid); if (!room?.sim) return; const pid = seatOf(room, u); if (pid < 0) return;
        room.sim.emit('help', { card: m.card, text: room.sim.helpText(m.card | 0) }, pid); return;
      }
      case 'hint': {
        const room = needRoom(u, rid); if (!room?.sim) return; const pid = seatOf(room, u); if (pid < 0) return;
        if (room.settings.allowHint === false) return err(u, 'HINT_DISABLED', '힌트를 사용할 수 없습니다', rid);
        room.sim.emit('hint', room.sim.hintFor(pid), pid); return;
      }
      default: err(u, 'BAD_CMD', `알 수 없는 메시지: ${m.t}`, rid);
    }
    ok();
  }

  function startGame(room) {
    const seats = room.seats.map((s, i) => s.kind === 'human'
      ? { pid: i, kind: 'web', name: users.get(s.uid).nick, money: s.money, record: users.get(s.uid).recordAll }
      : { pid: i, kind: 'ai', name: s.aiName || AI_NAMES[i % AI_NAMES.length], money: s.money, record: zeroRec() });
    const ms = (room.settings.turnTimeout ?? 30) * 1000;
    const sim = new Sim({ rule: room.ruleObj, seats, fast, timeout: { turn: ms, election: ms, privilege: ms * 2 }, onEvent: (m) => {
      if (m.ev === 'end') for (const r of m.d.report.records) { const pid = m.snap.players[r.id].pid; const s = room.seats[pid]; if (s) { s.record = r.record; s.money = m.snap.players[r.id].money; const uu = users.get(s.uid); if (uu) uu.recordAll = r.recordAll; } }
      deliverGameEvent(room, m);
    } });
    room.sim = sim; room.state = 'playing';
    setImmediate(() => sim.run().catch((e) => { console.error('sim error', e); finishGame(room); }));
  }

  return new Promise((resolve) => server.listen(port, () => {
    const p = server.address().port;
    resolve({ server, port: p, url: `http://localhost:${p}`, wsUrl: `ws://localhost:${p}/ws`, rooms, users,
      close: () => new Promise((r) => { for (const room of rooms.values()) room.sim?.stop(); for (const u of users.values()) { clearTimeout(u.graceTimer); u.conn?.close(); } server.closeAllConnections?.(); server.close(() => r()); }) });
  }));
}

if (process.argv[1] && path.resolve(process.argv[1]) === fileURLToPath(import.meta.url)) {
  const a = process.argv.slice(2); const pi = a.indexOf('--port');
  const port = pi >= 0 ? Number(a[pi + 1]) : 8080; const fast = a.includes('--fast');
  startServer({ port, fast }).then((s) => console.log(`모의 서버: ${s.url}  (ws: ${s.wsUrl})${fast ? ' [fast]' : ''}`));
}
