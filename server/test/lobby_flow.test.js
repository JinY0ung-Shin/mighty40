// 웹 멀티플레이 편의 흐름: 컴퓨터 자리 양보, 빈자리 자동 채우고 시작, 컴퓨터 이름
import { test, before, after } from 'node:test';
import assert from 'node:assert/strict';
import { boot, login, sleep, lastState, Client } from './helpers.js';

let s;
before(async () => { s = await boot(); });
after(async () => { await s.close(); });

test('컴퓨터로 가득 찬 대기실에 들어오면 컴퓨터 자리를 차지한다', async () => {
  const a = await login(s, 'fa'); const b = await login(s, 'fb');
  const st0 = await a.req({ t: 'room.create', name: '가득', rule: 'mock:3' });
  for (const seat of [1, 2]) await a.req({ t: 'room.seat', seat, kind: 'ai', name: `봇${seat}` });
  const full = lastState(a);
  assert.deepEqual(full.seats.map((x) => x.kind), ['human', 'ai', 'ai']);
  assert.equal(full.seats[1].nick, '봇1');                     // 이름이 반영된다
  const rooms = await b.req({ t: 'rooms.list' });
  const r = rooms.rooms.find((x) => x.roomId === st0.roomId);
  assert.equal(r.humans, 1); assert.equal(r.ais, 2);
  const joined = await b.req({ t: 'room.join', roomId: st0.roomId });
  assert.equal(joined.you.seat, 1);                            // 첫 컴퓨터 자리
  assert.deepEqual(joined.seats.map((x) => x.kind), ['human', 'human', 'ai']);
  a.close(); b.close(); await sleep(50);
});

test('컴퓨터 자리로 옮겨 앉을 수 있고, 사람 자리는 안 된다', async () => {
  const a = await login(s, 'sa'); const b = await login(s, 'sb');
  const st0 = await a.req({ t: 'room.create', name: '옮기기', rule: 'mock:3' });
  await a.req({ t: 'room.seat', seat: 2, kind: 'ai' });
  await b.req({ t: 'room.join', roomId: st0.roomId });          // 1번 빈자리
  const moved = await b.req({ t: 'room.sit', seat: 2 });
  assert.equal(moved.t, 'ok');
  assert.deepEqual(lastState(b).seats.map((x) => x.kind), ['human', 'empty', 'human']);
  const bad = await b.req({ t: 'room.sit', seat: 0 });
  assert.equal(bad.code, 'SEAT_TAKEN');
  a.close(); b.close(); await sleep(50);
});

test('fillAi 로 시작하면 빈자리를 컴퓨터로 채우고, 없으면 SEATS_NOT_FULL', async () => {
  const a = await login(s, 'ia');
  await a.req({ t: 'room.create', name: '채우기', rule: 'mock:3' });
  assert.equal((await a.req({ t: 'room.start' })).code, 'SEATS_NOT_FULL');
  const ok = await a.req({ t: 'room.start', fillAi: true });
  assert.equal(ok.t, 'ok');
  const st = lastState(a);
  assert.equal(st.state, 'playing');
  assert.deepEqual(st.seats.map((x) => x.kind), ['human', 'ai', 'ai']);
  a.close(); await sleep(50);
});

test('사람 없이 fillAi 시작은 거부되고 좌석도 바뀌지 않는다', async () => {
  const a = await login(s, 'na');
  await a.req({ t: 'room.create', name: '관전방장', rule: 'mock:3' });
  await a.req({ t: 'room.stand' });
  assert.equal((await a.req({ t: 'room.start', fillAi: true })).code, 'NO_HUMAN');
  assert.ok(lastState(a).seats.every((x) => x.kind === 'empty'));
  a.close(); await sleep(50);
});

test('혼자 하는 방은 목록에 안 보이고 남이 들어올 수 없다', async () => {
  const a = await login(s, 'oa'); const b = await login(s, 'ob');
  const st = await a.req({ t: 'room.create', name: '혼자', rule: 'mock:3', solo: true });
  await a.req({ t: 'room.seat', seat: 1, kind: 'ai' });
  const list = await b.req({ t: 'rooms.list' });
  assert.ok(!list.rooms.some((r) => r.roomId === st.roomId));
  assert.equal((await b.req({ t: 'room.join', roomId: st.roomId })).code, 'NO_ROOM');
  assert.equal((await b.req({ t: 'room.join', roomId: st.roomId, spectate: true })).code, 'NO_ROOM');
  a.close(); b.close(); await sleep(50);
});

test('bye 는 세션을 끝내 이름을 바로 다시 쓸 수 있고, 재접속 welcome 에 방 번호가 온다', async () => {
  const a = await login(s, 'ya');
  const st = await a.req({ t: 'room.create', name: '복귀', rule: 'mock:3' });
  const tok = a.welcome.token;
  a.close(); await sleep(50);
  const a2 = await new Client(s.url).connect();
  const w = await a2.hello('ya', tok);
  assert.equal(w.t, 'welcome'); assert.equal(w.roomId, st.roomId);
  assert.equal((await a2.req({ t: 'bye' })).t, 'ok');
  a2.close(); await sleep(50);
  const a3 = await login(s, 'ya');                         // 같은 이름 즉시 재사용
  assert.equal(a3.welcome.roomId, null);
  const a4 = await new Client(s.url).connect();
  const w4 = await a4.hello('yb', tok);                    // 끝난 토큰은 새 세션
  assert.notEqual(w4.uid, w.uid);
  a3.close(); a4.close(); await sleep(50);
});
