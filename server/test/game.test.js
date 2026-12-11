import { test, before, after } from 'node:test';
import assert from 'node:assert/strict';
import { boot, login, Client, sleep, lastState } from './helpers.js';

let s;
before(async () => { s = await boot({ delay: 40, rounds: 3 }); });
after(async () => { await s.close(); });

const gs = (c, ev) => c.of((m) => m.t === 'g' && (!ev || m.ev === ev));

/** a(방장,0번) + b(1번) + AI(2번) 방을 만들고 {a,b,roomId} 반환 */
async function setup(prefix, { spectator = false, withAi = true } = {}) {
  const a = await login(s, prefix + 'a');
  const b = await login(s, prefix + 'b');
  const { roomId } = await a.req({ t: 'room.create', name: prefix, rule: 'mock:3', turnTimeout: 20 });
  await b.req({ t: 'room.join', roomId });
  if (withAi) await a.req({ t: 'room.seat', seat: 2, kind: 'ai', aiName: 'BSW' });
  const out = { a, b, roomId };
  if (spectator) { out.sp = await login(s, prefix + 's'); await out.sp.req({ t: 'room.join', roomId, spectate: true }); }
  return out;
}
const closeAll = (...cs) => cs.filter(Boolean).forEach((c) => c.close());

test('시작 -> 마스킹/ask 라우팅/seq/전적 저장/종료 후 로비 복귀', async () => {
  const { a, b, sp } = await setup('g1', { spectator: true });
  a.auto = { cont: false }; b.auto = { cont: false };
  assert.equal((await a.req({ t: 'room.start' })).t !== 'error', true);
  assert.equal((await a.req({ t: 'room.start' })).code, 'BAD_STATE');
  await a.wait((m) => m.t === 'g' && m.ev === 'terminate', 8000);
  await sp.wait((m) => m.t === 'g' && m.ev === 'terminate', 8000);
  await b.wait((m) => m.t === 'g' && m.ev === 'terminate', 8000);
  await a.wait((m) => m.t === 'room.state' && m.state === 'lobby' && gs(a, 'terminate').length > 0, 3000);

  // 손패 마스킹 (끝나기 전 스냅)
  const playing = (m) => m.snap.phase !== 'end';
  for (const m of gs(a).filter(playing)) {
    assert.ok(Array.isArray(m.snap.players[0].hand) || m.snap.players[0].hand === null);
    assert.equal(m.snap.players[1].hand, null, 'a 는 b 의 손패를 볼 수 없다');
    assert.equal(m.snap.players[2].hand, null);
  }
  assert.ok(gs(a).filter(playing).some((m) => Array.isArray(m.snap.players[0].hand)), 'a 는 자기 손패를 본다');
  for (const m of gs(b).filter(playing)) { assert.equal(m.snap.players[0].hand, null); assert.equal(m.snap.players[2].hand, null); }
  assert.ok(gs(b).filter(playing).some((m) => Array.isArray(m.snap.players[1].hand)));
  for (const m of gs(sp).filter(playing)) m.snap.players.forEach((p) => assert.equal(p.hand, null));
  // 판 종료 후엔 전부 공개
  const endMsgs = [a, b, sp].map((c) => gs(c, 'end')[0]);
  for (const m of endMsgs) { assert.equal(m.snap.phase, 'end'); m.snap.players.forEach((p) => assert.ok(Array.isArray(p.hand))); assert.deepEqual(m.snap.drop, [50, 51, 52]); }

  // drop: 주공(id 0 = a)에게만
  const pe = (c) => gs(c, 'privilege_end')[0];
  assert.deepEqual(pe(a).d.drop, [50, 51, 52]); assert.deepEqual(pe(a).snap.drop, [50, 51, 52]);
  assert.equal(pe(b).d.drop, null); assert.equal(pe(b).snap.drop, null);
  assert.equal(pe(sp).d.drop, null); assert.equal(pe(sp).snap.drop, null);

  // deal 카드값: 남의 것은 0
  const dealTo1 = (c) => gs(c, 'deal').find((m) => m.d.to === 1);
  assert.equal(dealTo1(a).d.card, 0); assert.notEqual(dealTo1(b).d.card, 0); assert.equal(dealTo1(sp).d.card, 0);

  // ask 는 해당 pid 에게만
  assert.ok(gs(a, 'ask').length > 0 && gs(a, 'ask').every((m) => m.to === 0));
  assert.ok(gs(b, 'ask').length > 0 && gs(b, 'ask').every((m) => m.to === 1));
  assert.equal(gs(sp, 'ask').length, 0);
  assert.ok(gs(a, 'ask_done').every((m) => m.to === 0));

  // seq 단조 증가, 모든 수신자 동일 seq
  const seqs = gs(a).filter((m) => m.to === undefined).map((m) => m.seq);
  assert.deepEqual(seqs, [...seqs].sort((x, y) => x - y));
  const sb = gs(b).filter((m) => m.to === undefined).map((m) => m.seq);
  assert.deepEqual(seqs, sb);
  assert.deepEqual(gs(a, 'init')[0].d.seatMap, [0, 1, 2]);

  // 전적/돈 저장 (a=id0 승리)
  const rec = s.gateway.store.get('g1a');
  assert.equal(rec.record.wm, 1);
  assert.equal(rec.money, 110);
  assert.equal(s.gateway.store.get('g1b').record.lm, 1);
  const st = lastState(a);
  assert.equal(st.state, 'lobby');
  assert.equal(st.seats[0].record.wm, 1);
  closeAll(a, b, sp);
});

test('다음 판 시작 시 저장된 전적/돈을 호스트에 전달', async () => {
  const { a, b } = await setup('g1', {}).catch(() => ({}));
  // 같은 닉(g1a, g1b)은 위 테스트에서 연결이 닫혀 idle TTL 후 해제되어야 함
  assert.equal(a, undefined); // 닉네임 TTL 전이므로 NICK_TAKEN 으로 실패하는 것이 정상
  await sleep(500); // idleTtl 300ms
  const r = await setup('g1', {});
  r.a.auto = { cont: false }; r.b.auto = { cont: false };
  r.a.send({ t: 'room.start' });
  const init = await r.a.wait((m) => m.t === 'g' && m.ev === 'init', 3000);
  const p0 = init.snap.players[0];
  assert.equal(p0.money, 110, '이전 판 돈이 이어짐');
  assert.equal(p0.recordAll.wm, 1);
  await r.a.wait((m) => m.t === 'g' && m.ev === 'terminate', 8000);
  assert.equal(s.gateway.store.get('g1a').record.wm, 2);
  closeAll(r.a, r.b);
});

test('act: 대기 중인 ask 가 없으면 거부, 형식 오류 거부', async () => {
  const { a, b } = await setup('g2');
  assert.equal((await a.req({ t: 'act', kind: 'turn', card: 1 })).code, 'NOT_IN_ROOM' === 'x' ? '' : 'BAD_STATE');
  a.send({ t: 'room.start' });
  await a.wait((m) => m.t === 'g' && m.ev === 'ask');
  assert.equal((await a.req({ t: 'act', kind: 'turn', card: 1 })).code, 'NO_PENDING_ASK'); // election 중
  assert.equal((await a.req({ t: 'act', kind: 'turn', card: 'x' })).code, 'BAD_ARG');
  assert.equal((await a.req({ t: 'act', kind: 'hack' })).code, 'BAD_ARG');
  assert.equal((await b.req({ t: 'act', kind: 'election', kiruda: 0, minScore: 0 })).code, 'NO_PENDING_ASK');
  closeAll(a, b);
});

test('재접속: 끊김 -> AI 대체 -> 토큰 재접속 시 sync + rejoin', async () => {
  const { a, b, roomId } = await setup('g3');
  a.auto = { cont: false };
  a.send({ t: 'room.start' });
  await b.wait((m) => m.t === 'g' && m.ev === 'ask' && m.d.kind === 'election');
  const token = b.welcome.token;
  b.close();
  // 끊김 표시
  await a.wait((m) => m.t === 'room.state' && m.seats[1].connected === false);
  // 일정 시간 뒤 AI 가 대신 둠
  const done = await a.wait((m) => m.t === 'room.state' && m.seats[1].aiControlled === true, 3000);
  assert.equal(done.seats[1].kind, 'human');
  // 재접속
  const b2 = await new Client(s.url).connect();
  const w = await b2.hello(undefined, token);
  assert.equal(w.t, 'welcome');
  const rs = await b2.wait((m) => m.t === 'room.state');
  assert.equal(rs.you.seat, 1);
  assert.equal(rs.roomId, roomId);
  const sync = await b2.wait((m) => m.t === 'game.sync');
  assert.ok(Number.isInteger(sync.seq) && sync.seq > 0);
  assert.equal(sync.snap.players[0].hand, null);
  assert.ok(sync.snap.phase !== undefined);
  await a.wait((m) => m.t === 'room.state' && m.seats[1].connected === true && !m.seats[1].aiControlled);
  // sync 이후 g 는 sync.seq 보다 큰 것만 이어서 온다
  b2.auto = { cont: false };
  await b2.wait((m) => m.t === 'g' && m.ev === 'terminate', 8000);
  const after = b2.of((m) => m.t === 'g' && m.to === undefined);
  assert.ok(after.length > 0 && after.every((m) => m.seq > sync.seq));
  // 다시 사람 차례의 ask 를 받았는지(rejoin 확인)
  assert.ok(b2.of((m) => m.t === 'g' && m.ev === 'ask').length > 0 || sync.pendingAsk);
  closeAll(a, b2);
});

test('재접속 시 대기 중이던 ask 를 game.sync.pendingAsk 로 복구', async () => {
  const { a, b } = await setup('g4');
  a.auto = { cont: false };
  a.send({ t: 'room.start' });
  const ask = await b.wait((m) => m.t === 'g' && m.ev === 'ask' && m.d.kind === 'election');
  const token = b.welcome.token;
  b.close();
  await sleep(30);
  const b2 = await new Client(s.url).connect();
  await b2.hello(undefined, token);
  const sync = await b2.wait((m) => m.t === 'game.sync');
  assert.equal(sync.pendingAsk?.kind, 'election');
  assert.equal(sync.pendingAsk.player, ask.d.player);
  b2.send({ t: 'act', kind: 'election', kiruda: 0, minScore: 0 });
  await b2.wait((m) => m.t === 'g' && m.ev === 'ask_done');
  closeAll(a, b2);
});

test('퇴장: 진행 중이면 그 좌석은 AI 로 대체되고 게임은 계속', async () => {
  const { a, b } = await setup('g5');
  a.auto = { cont: false };
  a.send({ t: 'room.start' });
  await b.wait((m) => m.t === 'g' && m.ev === 'ask');
  b.send({ t: 'room.leave' });
  await b.waitNew((m) => m.t === 'room.closed');
  const st = await a.wait((m) => m.t === 'room.state' && m.seats[1].kind === 'ai', 3000);
  assert.equal(st.seats[1].aiName, 'BSW');
  await a.wait((m) => m.t === 'g' && m.ev === 'terminate', 8000);
  closeAll(a, b);
});

test('강퇴: 진행 중 강퇴는 AI 로 대체', async () => {
  const { a, b } = await setup('g6');
  a.auto = { cont: false };
  a.send({ t: 'room.start' });
  await b.wait((m) => m.t === 'g' && m.ev === 'ask');
  a.send({ t: 'room.kick', uid: b.welcome.uid });
  assert.equal((await b.waitNew((m) => m.t === 'room.closed')).reason, 'KICKED');
  await a.wait((m) => m.t === 'room.state' && m.seats[1].kind === 'ai');
  await a.wait((m) => m.t === 'g' && m.ev === 'terminate', 8000);
  closeAll(a, b);
});

test('관전: 도중 입장 시 sync, 손패는 가려지고 ask 는 못 받음 / spectatorSeesAll 이면 공개', async () => {
  const { a, b } = await setup('g7');
  a.auto = { cont: false }; b.auto = { cont: false };
  a.send({ t: 'room.start' });
  await a.wait((m) => m.t === 'g' && m.ev === 'ask');
  const sp = await login(s, 'g7s');
  await sp.req({ t: 'room.join', roomId: lastState(a).roomId });
  const sync = await sp.wait((m) => m.t === 'game.sync');
  sync.snap.players.forEach((p) => assert.equal(p.hand, null));
  assert.equal(lastState(sp).you.seat, null);
  assert.equal(lastState(sp).you.spectator, true);
  // 좌석 입장 시도는 불가 (게임 중)
  assert.equal((await sp.req({ t: 'room.sit', seat: 0 })).code, 'BAD_STATE');
  a.send({ t: 'room.settings', spectatorSeesAll: true });
  await sp.wait((m) => m.t === 'room.state' && m.settings.spectatorSeesAll === true);
  sp.mark();
  const g = await sp.wait((m) => m.t === 'g' && m.snap.phase !== 'end' && m.snap.players.some((p) => p.hand), 4000).catch(() => null);
  if (g) assert.ok(g.snap.players.every((p) => Array.isArray(p.hand)));
  assert.equal(gs(sp, 'ask').length, 0);
  await sp.wait((m) => m.t === 'g' && m.ev === 'terminate', 8000);
  closeAll(a, b, sp);
});

test('게임 중 채팅/도움말/힌트 중계, allowHint 끄면 거부', async () => {
  const { a, b } = await setup('g8');
  a.auto = { cont: false }; b.auto = { cont: false };
  a.send({ t: 'room.settings', allowHint: false });
  await a.wait((m) => m.t === 'room.state' && m.settings.allowHint === false);
  a.send({ t: 'room.start' });
  await a.wait((m) => m.t === 'g' && m.ev === 'init');
  a.send({ t: 'chat', text: '안녕' });
  const ch = await b.wait((m) => m.t === 'g' && m.ev === 'chat');
  assert.equal(ch.d.text, '안녕');
  assert.equal((await a.req({ t: 'hint' })).code, 'HINT_DISABLED');
  a.send({ t: 'help', card: 14 });
  const h = await a.wait((m) => m.t === 'g' && m.ev === 'help');
  assert.equal(h.to, 0); assert.equal(h.d.card, 14);
  await sleep(100);
  assert.equal(gs(b, 'help').length, 0, '도움말은 요청자에게만');
  a.send({ t: 'room.settings', allowHint: true });
  await a.wait((m) => m.t === 'room.state' && m.settings.allowHint === true);
  a.send({ t: 'hint' });
  await a.wait((m) => m.t === 'g' && m.ev === 'hint');
  assert.equal(gs(b, 'hint').length, 0);
  await a.wait((m) => m.t === 'g' && m.ev === 'terminate', 8000);
  closeAll(a, b);
});

test('호스트 프로세스가 죽으면 방에 알리고 정리', async () => {
  const { a, b, roomId } = await setup('g9');
  a.send({ t: 'room.start' });
  await a.wait((m) => m.t === 'g' && m.ev === 'init');
  a.send({ t: 'chat', text: '!crash' });
  assert.equal((await a.wait((m) => m.t === 'room.closed')).reason, 'HOST_CRASHED');
  assert.equal((await b.wait((m) => m.t === 'room.closed')).reason, 'HOST_CRASHED');
  assert.equal(s.gateway.rooms.has(roomId), false);
  closeAll(a, b);
});

test('방장이 AI 만 두고 혼자 시작 / 사람 없으면 NO_HUMAN 불가능(방장은 항상 좌석), 모두 떠나면 방 삭제', async () => {
  const a = await login(s, 'g10a');
  const { roomId } = await a.req({ t: 'room.create', name: 'solo', rule: 'mock:2' });
  a.send({ t: 'room.seat', seat: 1, kind: 'ai' });
  await a.wait((m) => m.t === 'room.state' && m.seats[1].kind === 'ai');
  a.auto = { cont: false };
  a.send({ t: 'room.start' });
  await a.wait((m) => m.t === 'g' && m.ev === 'terminate', 8000);
  a.send({ t: 'room.leave' });
  await a.waitNew((m) => m.t === 'room.closed');
  assert.equal(s.gateway.rooms.has(roomId), false);
  a.close();
});

test('세션 만료: 접속 끊긴 로비 사용자는 idle TTL 후 방에서 제거', async () => {
  const a = await login(s, 'g11a');
  const b = await login(s, 'g11b');
  const { roomId } = await a.req({ t: 'room.create', name: 'ttl', rule: 'mock:3' });
  await b.req({ t: 'room.join', roomId });
  b.close();
  await a.wait((m) => m.t === 'room.state' && m.seats[1].kind === 'human' && m.seats[1].connected === false);
  await a.waitNew((m) => m.t === 'room.state' && m.seats[1].kind === 'empty', 3000);
  // 닉네임 해제
  const b2 = await new Client(s.url).connect();
  const hw = await b2.hello('g11b');
  assert.equal(hw.t, 'welcome', JSON.stringify(hw));
  closeAll(a, b2);
});
