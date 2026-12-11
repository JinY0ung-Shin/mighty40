import { test, before, after } from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import WebSocket from 'ws';
import { boot, login, Client, sleep, lastState } from './helpers.js';

let s;
before(async () => { s = await boot(); });
after(async () => { await s.close(); });

const waitState = (c, pred, ms) => c.waitNew((m) => m.t === 'room.state' && pred(m), ms);

test('hello/welcome, 프리셋, 핑', async () => {
  const c = await login(s, '철수');
  const w = c.welcome;
  assert.equal(w.nick, '철수');
  assert.ok(w.token.length >= 32);
  assert.ok(w.presets.length >= 2 && typeof w.presets[0].rule === 'string');
  assert.deepEqual(w.rooms, []);
  const p = await c.req({ t: 'ping' });
  assert.equal(p.t, 'pong');
  const ai = await c.req({ t: 'ai.list' });
  assert.equal(ai.ais[0].name, 'BSW');
  c.close();
});

test('닉네임 검증: 중복/길이/공백/제어문자', async () => {
  const a = await login(s, 'dupnick');
  const b = await new Client(s.url).connect();
  assert.equal((await b.hello('DupNick')).code, 'NICK_TAKEN'); // 대소문자 무시
  const c = await new Client(s.url).connect();
  assert.equal((await c.hello('x'.repeat(17))).code, 'BAD_NICK');
  const d = await new Client(s.url).connect();
  assert.equal((await d.hello('   ')).code, 'BAD_NICK');
  const e = await new Client(s.url).connect();
  const w = await e.hello('a\u0000b‮ ');
  assert.equal(w.nick, 'ab');
  [a, b, c, d, e].forEach((x) => x.close());
});

test('hello 전 메시지는 거부, 잘못된 JSON/타입', async () => {
  const c = await new Client(s.url).connect();
  c.send({ t: 'room.create', name: 'x', rule: 'mock:3' });
  assert.equal((await c.wait((m) => m.t === 'error')).code, 'NOT_HELLO');
  c.raw('not json');
  assert.equal((await c.waitNew((m) => m.t === 'error')).code, 'BAD_JSON');
  c.send({ t: 'nope' });
  assert.equal((await c.waitNew((m) => m.code === 'UNKNOWN_TYPE')).code, 'UNKNOWN_TYPE');
  c.send({ t: 'hello', nick: 123 });
  assert.equal((await c.waitNew((m) => m.code === 'BAD_ARG')).code, 'BAD_ARG');
  c.close();
});

test('방 생성/입장/비밀번호/퇴장/방 목록 푸시', async () => {
  const a = await login(s, 'ra');
  const b = await login(s, 'rb');
  const created = await a.req({ t: 'room.create', name: '테스트방', rule: 'mock:3', password: 'pw' });
  assert.equal(created.t, 'room.state');
  assert.equal(created.roomId, 1);
  const st = lastState(a);
  assert.equal(st.hostUid, a.welcome.uid);
  assert.equal(st.seats.length, 3);
  assert.equal(st.seats[0].kind, 'human');
  assert.equal(st.you.seat, 0);
  assert.equal(st.settings.password, undefined);
  assert.equal(st.settings.hasPassword, true);
  // 목록 푸시
  const rooms = await b.waitNew((m) => m.t === 'rooms' && m.rooms.length > 0);
  assert.equal(rooms.rooms[0].hasPassword, true);
  assert.equal(rooms.rooms[0].hostNick, 'ra');
  // 잘못된 비번
  const bad = await b.req({ t: 'room.join', roomId: created.roomId, password: 'no' });
  assert.equal(bad.code, 'BAD_PASSWORD');
  const nr = await b.req({ t: 'room.join', roomId: 9999 });
  assert.equal(nr.code, 'NO_ROOM');
  const ok = await b.req({ t: 'room.join', roomId: created.roomId, password: 'pw' });
  assert.equal(ok.t, 'room.state');
  assert.equal(lastState(b).you.seat, 1);
  await a.wait((m) => m.t === 'room.state' && m.seats[1].nick === 'rb');
  // 중복 입장 불가
  assert.equal((await b.req({ t: 'room.join', roomId: created.roomId, password: 'pw' })).code, 'ALREADY_IN_ROOM');
  // 퇴장
  a.mark(); b.mark();
  b.send({ t: 'room.leave' });
  await b.wait((m) => m.t === 'room.closed');
  await a.wait((m) => m.t === 'room.state' && m.seats[1].kind === 'empty');
  // 방장 퇴장 -> 방 삭제
  b.mark();
  a.send({ t: 'room.leave' });
  await a.wait((m) => m.t === 'room.closed');
  await b.wait((m) => m.t === 'rooms' && m.rooms.length === 0);
  a.close(); b.close();
});

test('방 검증: 이름/룰/타임아웃', async () => {
  const a = await login(s, 'val');
  assert.equal((await a.req({ t: 'room.create', name: '', rule: 'mock:3' })).code, 'BAD_ARG');
  assert.equal((await a.req({ t: 'room.create', name: 'x', rule: 'garbage' })).code, 'BAD_RULE');
  assert.equal((await a.req({ t: 'room.create', name: 'x', rule: 'mock:3', turnTimeout: -1 })).code, 'BAD_ARG');
  assert.equal((await a.req({ t: 'room.create', name: 'x', rule: 'mock:3', turnTimeout: 'a' })).code, 'BAD_ARG');
  a.close();
});

test('로비 조작: setRule 좌석 수, AI 좌석, sit/stand, transfer, kick, settings, 권한', async () => {
  const a = await login(s, 'ha');
  const b = await login(s, 'hb');
  const c = await login(s, 'hc');
  const { roomId } = await a.req({ t: 'room.create', name: 'L', rule: 'mock:5' });
  assert.equal(lastState(a).seats.length, 5);
  await b.req({ t: 'room.join', roomId });
  await c.req({ t: 'room.join', roomId });
  // 비방장 권한
  assert.equal((await b.req({ t: 'room.setRule', rule: 'mock:3' })).code, 'NOT_HOST');
  assert.equal((await b.req({ t: 'room.kick', uid: c.welcome.uid })).code, 'NOT_HOST');
  assert.equal((await b.req({ t: 'room.seat', seat: 4, kind: 'ai' })).code, 'NOT_HOST');
  assert.equal((await b.req({ t: 'room.start' })).code, 'NOT_HOST');
  // 룰 변경: 5 -> 3 마. 좌석 2,3,4 중 c 가 있던 2번은 유지
  assert.equal((await a.req({ t: 'room.setRule', rule: 'garbage' })).code, 'BAD_RULE');
  a.send({ t: 'room.setRule', rule: 'mock:3' });
  await waitState(a, (m) => m.seats.length === 3);
  assert.equal(lastState(a).rule, 'mock:3');
  // 6마로 늘림
  a.send({ t: 'room.setRule', rule: 'mock:6' });
  await waitState(a, (m) => m.seats.length === 6);
  // AI 지정
  assert.equal((await a.req({ t: 'room.seat', seat: 3, kind: 'ai', aiName: 'NOPE' })).code, 'BAD_ARG');
  a.send({ t: 'room.seat', seat: 3, kind: 'ai', aiName: 'BSW', aiSetting: 'level=2' });
  const st = await waitState(a, (m) => m.seats[3].kind === 'ai');
  assert.equal(st.seats[3].aiName, 'BSW');
  assert.equal(st.seats[3].aiSetting, 'level=2');
  // 시작 불가: 빈 좌석
  assert.equal((await a.req({ t: 'room.start' })).code, 'SEATS_NOT_FULL');
  // stand / sit
  b.send({ t: 'room.stand' });
  await waitState(a, (m) => m.seats[1].kind === 'empty' && m.spectators.some((x) => x.nick === 'hb'));
  assert.equal((await b.req({ t: 'room.sit', seat: 0 })).code, 'SEAT_TAKEN');
  b.send({ t: 'room.sit', seat: 5 });
  await waitState(a, (m) => m.seats[5].nick === 'hb');
  // 설정
  a.send({ t: 'room.settings', name: '새이름', turnTimeout: 10, allowSpectators: false, startMoney: 500 });
  const ss = await waitState(b, (m) => m.name === '새이름');
  assert.equal(ss.settings.turnTimeout, 10);
  assert.equal(ss.settings.allowSpectators, false);
  assert.equal(ss.seats[3].money, 500);
  // 위임
  assert.equal((await a.req({ t: 'room.transfer', uid: 9999 })).code, 'NO_USER');
  a.send({ t: 'room.transfer', uid: b.welcome.uid });
  await waitState(a, (m) => m.hostUid === b.welcome.uid);
  assert.equal((await a.req({ t: 'room.kick', uid: c.welcome.uid })).code, 'NOT_HOST');
  // 강퇴
  b.send({ t: 'room.kick', uid: c.welcome.uid });
  const closed = await c.waitNew((m) => m.t === 'room.closed');
  assert.equal(closed.reason, 'KICKED');
  // 강퇴자 재입장 불가
  assert.equal((await c.req({ t: 'room.join', roomId })).code, 'KICKED');
  // 방장이 나가면 자동 위임 (a 가 방장이 아니므로 b 퇴장)
  b.send({ t: 'room.leave' });
  const st2 = await waitState(a, (m) => m.hostUid === a.welcome.uid);
  assert.equal(st2.hostUid, a.welcome.uid);
  [a, b, c].forEach((x) => x.close());
});

test('관전 허용 안 하면 가득 찬 방 입장 거부, 채팅/길이/레이트', async () => {
  const a = await login(s, 'ca');
  const b = await login(s, 'cb');
  const { roomId } = await a.req({ t: 'room.create', name: 'C', rule: 'mock:2', allowSpectators: false });
  await b.req({ t: 'room.join', roomId });
  const x = await login(s, 'cx');
  assert.equal((await x.req({ t: 'room.join', roomId })).code, 'ROOM_FULL');
  // 채팅
  a.send({ t: 'room.chat', text: '  안녕\u0007하세요  ' });
  const ch = await b.waitNew((m) => m.t === 'chat' && !m.system);
  assert.equal(ch.text, '안녕하세요');
  assert.deepEqual(ch.from, { uid: a.welcome.uid, nick: 'ca' });
  assert.equal((await a.req({ t: 'room.chat', text: 'a'.repeat(201) })).code, 'BAD_ARG');
  assert.equal((await a.req({ t: 'room.chat', text: '   ' })).code, 'BAD_ARG');
  // 채팅 레이트 리밋: 버킷 5개 + 초당 1개
  let limited = 0;
  for (let i = 0; i < 12; i++) a.send({ t: 'chat', text: 'spam' + i });
  await sleep(300);
  limited = a.of((m) => m.code === 'CHAT_RATE').length;
  assert.ok(limited >= 4, `CHAT_RATE ${limited}`);
  [a, b, x].forEach((q) => q.close());
});

test('전체 메시지 레이트 리밋', async () => {
  const a = await login(s, 'flood');
  for (let i = 0; i < 200; i++) a.send({ t: 'ping' });
  await sleep(300);
  assert.ok(a.of((m) => m.code === 'RATE_LIMITED').length > 50);
  a.close();
});

test('메시지 크기 제한 (16KB 초과 시 연결 종료)', async () => {
  const a = await login(s, 'big');
  a.send({ t: 'chat', text: 'x'.repeat(20000) });
  await a.waitClosed();
  assert.equal(a.closeCode, 1009);
});

test('hello 안 하면 끊김 / 토큰 재접속으로 이전 연결 교체', async () => {
  const a = await login(s, 'tokuser');
  const a2 = await new Client(s.url).connect();
  const w = await a2.hello(undefined, a.welcome.token);
  assert.equal(w.t, 'welcome');
  assert.equal(w.uid, a.welcome.uid);
  await a.waitClosed();
  assert.equal(a.closeCode, 4000);
  a2.close();
});

test('HTTP: /healthz, 정적 파일, SPA 폴백, 경로 탈출 방지', async () => {
  const h = await fetch(s.http + '/healthz');
  assert.equal((await h.json()).ok, true);
  const idx = await fetch(s.http + '/');
  assert.match(await idx.text(), /spa/);
  const js = await fetch(s.http + '/app.js');
  assert.match(js.headers.get('content-type'), /javascript/);
  const spa = await fetch(s.http + '/lobby/room/3');
  assert.match(await spa.text(), /spa/);
  const nf = await fetch(s.http + '/missing.png');
  assert.equal(nf.status, 404);
  const trav = await fetch(s.http + '/..%2fsecret.txt');
  assert.ok([403, 404].includes(trav.status));
  assert.doesNotMatch(await trav.text(), /^secret$/);
  // ws 경로가 아닌 업그레이드는 거부
  await assert.rejects(new Promise((res, rej) => { const w = new WebSocket(`ws://127.0.0.1:${s.port}/other`); w.on('open', res); w.on('error', rej); }));
});
