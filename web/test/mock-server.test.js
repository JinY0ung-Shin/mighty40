import test from 'node:test';
import assert from 'node:assert/strict';
import { startServer } from '../dev/mock-server.js';
import { decodeRule, encodeRule } from '../js/rule/codec.js';
import { BUILTIN_PRESETS } from '../js/rule/presets.js';

function client(url) {
  const ws = new WebSocket(url); const msgs = []; const waiters = [];
  ws.onmessage = (e) => { const m = JSON.parse(e.data); msgs.push(m); for (const w of [...waiters]) if (w.pred(m)) { waiters.splice(waiters.indexOf(w), 1); clearTimeout(w.t); w.res(m); } };
  const opened = new Promise((r) => { ws.onopen = r; });
  return {
    ws, msgs, opened,
    send: (m) => ws.send(JSON.stringify(m)),
    wait: (pred, ms = 15000) => new Promise((res, rej) => {
      const hit = msgs.find(pred); if (hit) return res(hit);
      const w = { pred, res, t: setTimeout(() => rej(new Error('timeout waiting; last=' + JSON.stringify(msgs.slice(-3)).slice(0, 400))), ms) }; waiters.push(w);
    }),
    close: () => ws.close(),
  };
}

test('mock: 로비 + 룰 변환 + 에러코드', async () => {
  const s = await startServer({ port: 0, fast: true });
  try {
    const a = client(s.wsUrl); await a.opened; a.send({ t: 'hello', nick: '철수' });
    const w = await a.wait((m) => m.t === 'welcome');
    assert.equal(w.presets.length, 14);
    const b = client(s.wsUrl); await b.opened; b.send({ t: 'hello', nick: '철수' });
    assert.equal((await b.wait((m) => m.t === 'error')).code, 'NICK_TAKEN');
    a.send({ t: 'rule.decode', rule: BUILTIN_PRESETS[0].rule, rid: 1 });
    const d = await a.wait((m) => m.rid === 1); assert.equal(d.rule.nPlayerNum, 5);
    a.send({ t: 'rule.encode', rule: d.rule, rid: 2 });
    assert.equal((await a.wait((m) => m.rid === 2)).rule, BUILTIN_PRESETS[0].rule);
    a.send({ t: 'rule.decode', rule: '', rid: 3 });
    assert.equal((await a.wait((m) => m.rid === 3)).code, 'BAD_RULE');
    a.send({ t: 'ai.list', rid: 4 });
    const ais = await a.wait((m) => m.rid === 4); assert.equal(ais.ais[0].options.length, 3);
    a.send({ t: 'room.create', name: '테스트', rule: BUILTIN_PRESETS[0].rule, rid: 5 });
    const rs = await a.wait((m) => m.rid === 5 && m.t === 'room.state');
    assert.equal(rs.seats.length, 5); assert.equal(rs.you.seat, 0); assert.equal(rs.hostUid, w.uid);
    a.send({ t: 'room.start', rid: 6 });
    assert.equal((await a.wait((m) => m.rid === 6)).code, 'SEATS_NOT_FULL');
    // 규칙 변경으로 좌석 수 자동 조정
    a.send({ t: 'room.setRule', rule: BUILTIN_PRESETS[1].rule, rid: 7 });
    assert.equal((await a.wait((m) => m.rid === 7 && m.t === 'room.state')).seats.length, 4);
    // 다른 사람 입장/방장 위임/나가기
    await b.send({ t: 'hello', nick: '영희' }); await b.wait((m) => m.t === 'welcome');
    const rooms = await (async () => { b.send({ t: 'rooms.list', rid: 8 }); return b.wait((m) => m.rid === 8); })();
    b.send({ t: 'room.join', roomId: rooms.rooms[0].roomId, rid: 9 });
    const js = await b.wait((m) => m.rid === 9 && m.t === 'room.state'); assert.equal(js.you.seat, 1);
    a.send({ t: 'room.transfer', uid: js.you.uid, rid: 10 });
    assert.equal((await a.wait((m) => m.rid === 10 && m.t === 'room.state')).hostUid, js.you.uid);
    a.send({ t: 'room.leave', rid: 11 }); await a.wait((m) => m.rid === 11);
    const after = await b.wait((m) => m.t === 'room.state' && m.seats[0].kind === 'empty');
    assert.equal(after.hostUid, js.you.uid);
    a.close(); b.close();
  } finally { await s.close(); }
});

test('mock: 사람1+AI4 한 판 전체 (이벤트 순서, snap 불변식, 마스킹, 타임아웃 대행, 재접속)', async () => {
  const s = await startServer({ port: 0, fast: true });
  try {
    const a = client(s.wsUrl); await a.opened; a.send({ t: 'hello', nick: '철수' });
    const w = await a.wait((m) => m.t === 'welcome');
    a.send({ t: 'room.create', name: 'g', rule: BUILTIN_PRESETS[0].rule, turnTimeout: 1, rid: 1 });
    await a.wait((m) => m.rid === 1);
    for (let i = 1; i < 5; i++) a.send({ t: 'room.seat', seat: i, kind: 'ai', rid: 10 + i });
    await a.wait((m) => m.rid === 14);
    a.send({ t: 'room.start', rid: 20 });
    // 재접속: 게임 중간
    await a.wait((m) => m.t === 'g' && m.ev === 'election_end');
    const b = client(s.wsUrl); await b.opened; b.send({ t: 'hello', nick: '철수', token: w.token });
    const w2 = await b.wait((m) => m.t === 'welcome'); assert.equal(w2.uid, w.uid);
    const rs = await b.wait((m) => m.t === 'room.state'); assert.equal(rs.state, 'playing');
    const sync = await b.wait((m) => m.t === 'game.sync');
    assert.ok(sync.snap && sync.seq > 0); assert.ok(Array.isArray(sync.snap.players[sync.snap.players.findIndex((p) => p.pid === 0)].hand));
    // 같은 token 으로 재접속하면 이전 연결은 끊기고 b 가 이어 받는다
    const end = await b.wait((m) => m.t === 'g' && m.ev === 'end', 20000);
    const seen = new Set(); const g = [...a.msgs, ...b.msgs].filter((m) => m.t === 'g' && !seen.has(m.seq) && seen.add(m.seq)).sort((x, y) => x.seq - y.seq);
    const evs = g.map((m) => m.ev);
    // 순서
    assert.equal(evs[0], 'init'); assert.ok(evs.indexOf('begin') > evs.indexOf('init'));
    for (const e of ['electing', 'elected', 'privilege_end', 'election_end', 'turn', 'turn_ending', 'turn_end']) assert.ok(evs.includes(e), e);
    assert.ok(evs.indexOf('elected') < evs.indexOf('privilege_end') && evs.indexOf('privilege_end') < evs.indexOf('election_end') && evs.indexOf('election_end') < evs.indexOf('turn'));
    assert.equal(evs.filter((e) => e === 'turn_end').length, 10);
    assert.equal(evs.filter((e) => e === 'turn').length, 50);
    const seqs = g.map((m) => m.seq); assert.deepEqual(seqs, [...seqs].sort((x, y) => x - y)); assert.equal(new Set(seqs).size, seqs.length);
    // 모든 카드는 서로 다름
    const played = g.filter((m) => m.ev === 'turn').map((m) => m.d.card); assert.equal(new Set(played).size, 50);
    // deal 이후 카드 총합 (손패 + 바닥 = 53)
    const begin = g.find((m) => m.ev === 'begin');
    assert.equal(begin.snap.players.reduce((n, p) => n + p.handCount, 0) + begin.snap.deckCount, 53);
    // 마스킹: 내 pid(0) 외 hand 는 null, phase!=end
    for (const m of g) {
      if (m.snap.phase === 'end') continue;
      for (const p of m.snap.players) { if (p.pid === 0) assert.ok(Array.isArray(p.hand)); else assert.equal(p.hand, null); assert.equal(typeof p.handCount, 'number'); }
      const masterPid = m.snap.master >= 0 ? m.snap.players[m.snap.master].pid : -1;
      if (masterPid !== 0) assert.equal(m.snap.drop, null);
    }
    // §2 필드 완비
    for (const k of ['phase', 'gameNum', 'rule', 'nPlayers', 'players', 'deckCount', 'drop', 'thrownPoints', 'current', 'turn', 'beginer', 'master', 'friend', 'friendRevealed', 'goal', 'dead', 'currentPlayer', 'jokerShape', 'jokercallEffect', 'jokerUsed', 'mighty', 'jokercall', 'usedCards', 'lastTrick']) assert.ok(k in end.snap, k);
    // end: 모든 손패 공개(빈 배열), 드롭 공개, report 필드
    const rep = end.d.report;
    for (const k of ['defWin', 'defPointed', 'contrib', 'calcMethod', 'expr', 'money', 'moneyBefore', 'history', 'master', 'friend', 'goal', 'nThrownPoints', 'records']) assert.ok(k in rep, k);
    assert.equal(rep.money.reduce((x, y) => x + y, 0), 0, '점수 변화는 합이 0');
    assert.ok(Array.isArray(end.snap.drop) && end.snap.drop.length === 3);
    // 사람 ask 가 타임아웃으로 대행되었는지
    const asks = g.filter((m) => m.ev === 'ask'); assert.ok(asks.length > 0); assert.ok(asks.every((m) => m.to === 0 && m.d.deadline > 0));
    const dones = g.filter((m) => m.ev === 'ask_done'); assert.ok(dones.some((m) => m.d.by === 'timeout'));
    const t = asks.find((m) => m.d.kind === 'turn'); if (t) assert.ok(t.d.playable.length > 0);
    // 다음 판 확인에 "끝내기" -> terminate -> 방은 대기실로
    await b.wait((m) => m.t === 'g' && m.ev === 'ask' && m.d.kind === 'continue');
    b.send({ t: 'act', kind: 'continue', cont: false });
    await b.wait((m) => m.t === 'g' && m.ev === 'terminate');
    const lobby = await b.wait((m) => m.t === 'room.state' && m.state === 'lobby' && m.seats[0].record.wm + m.seats[0].record.lm + m.seats[0].record.wf + m.seats[0].record.lf + m.seats[0].record.wa + m.seats[0].record.la === 1);
    assert.ok(lobby);
    a.close(); b.close();
  } finally { await s.close(); }
});

test('mock: 4마/3마/6마/2마 룰 분기도 한 판 끝까지', async () => {
  const s = await startServer({ port: 0, fast: true });
  try {
    for (const idx of [1, 2, 3, 5]) {
      const rule = BUILTIN_PRESETS[idx].rule; const n = decodeRule(rule).nPlayerNum;
      const a = client(s.wsUrl); await a.opened; a.send({ t: 'hello', nick: `p${idx}` }); await a.wait((m) => m.t === 'welcome');
      a.send({ t: 'room.create', name: 'x', rule, turnTimeout: 1, rid: 1 }); await a.wait((m) => m.rid === 1);
      for (let i = 1; i < n; i++) a.send({ t: 'room.seat', seat: i, kind: 'ai', rid: 10 + i });
      await a.wait((m) => m.rid === 10 + n - 1);
      a.send({ t: 'room.start', rid: 2 });
      // 2마는 select2ma ask 가 타임아웃되므로 느림 -> 여유
      const end = await a.wait((m) => m.t === 'g' && m.ev === 'end', 30000);
      const turns = a.msgs.filter((m) => m.t === 'g' && m.ev === 'turn').length;
      const alive = n >= 6 ? 5 : n; const per = n === 2 ? 13 : 10;
      assert.equal(turns, alive * per, `${n}마 턴 수`);
      if (n === 6) assert.ok(a.msgs.some((m) => m.ev === 'suffled') && end.snap.dead.length === 1);
      if (n === 2) assert.ok(a.msgs.some((m) => m.ev === 'select2ma'));
      assert.equal(end.d.report.money.reduce((x, y) => x + y, 0), 0);
      a.send({ t: 'room.leave' }); a.close();
    }
  } finally { await s.close(); }
});

test('mock: 정적 서빙(경로 탈출 차단)', async () => {
  const s = await startServer({ port: 0, fast: true });
  try {
    const ok = await fetch(`${s.url}/index.html`); assert.equal(ok.status, 200);
    const css = await fetch(`${s.url}/assets/cards/01.png`); assert.equal(css.headers.get('content-type'), 'image/png');
    const bad = await fetch(`${s.url}/..%2f..%2fetc/passwd`); assert.ok([403, 404].includes(bad.status));
  } finally { await s.close(); }
});
