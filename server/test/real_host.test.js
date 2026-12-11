// 실제 mighty_host 통합 테스트. 호스트 바이너리가 없으면 건너뜀.
// 실행: MIGHTY_HOST_BIN=../core/build/mighty_host node --test test/real_host.test.js
import { test } from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { startServer } from '../src/index.js';
import { Client, sleep } from './helpers.js';

const here = path.dirname(fileURLToPath(import.meta.url));
const BIN = path.resolve(process.env.MIGHTY_HOST_BIN || path.join(here, '../../core/build/mighty_host'));
const have = fs.existsSync(BIN);

/** 모든 ask 에 hint(호스트가 유효한 값을 보장)로 응답하는 자동 플레이어 */
function autoplayer(c, { cont = false } = {}) {
  c.ws.on('message', (d) => {
    const m = JSON.parse(d.toString());
    if (m.t !== 'g') return;
    if (m.ev === 'ask') {
      if (m.d.kind === 'continue') c.send({ t: 'act', kind: 'continue', cont });
      else c.send({ t: 'hint' });
    } else if (m.ev === 'hint' && m.d?.ok) {
      const { ok, ...act } = m.d;
      c.send({ t: 'act', ...act });
    }
  });
}

async function run(nHumans, label) {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'mighty-real-'));
  const s = await startServer({
    port: 0, bindHost: '127.0.0.1', hostBin: BIN, webDir: dir, dataFile: path.join(dir, 'p.json'),
    pace: { card: 5, turn: 5, deal: 1, think: 1, collect: 1, aiCard: 5, aiGoal: 5 },
  });
  const url = `ws://127.0.0.1:${s.port}/ws`;
  try {
    const preset = s.gateway.presets.find((p) => p.ruleObj?.nPlayerNum === 5);
    assert.ok(preset, '5마 프리셋 존재');
    const clients = [];
    for (let i = 0; i < nHumans; i++) {
      const c = await new Client(url).connect();
      await c.hello(`${label}${i}`);
      clients.push(c);
    }
    const [a] = clients;
    const st = await a.req({ t: 'room.create', name: label, rule: preset.rule, turnTimeout: 0 });
    assert.equal(st.seats.length, 5);
    for (const c of clients.slice(1)) await c.req({ t: 'room.join', roomId: st.roomId });
    for (let i = nHumans; i < 5; i++) await a.req({ t: 'room.seat', seat: i, kind: 'ai', aiName: s.gateway.defaultAi() });
    clients.forEach((c) => autoplayer(c));
    const sp = await new Client(url).connect();
    await sp.hello(`${label}sp`);
    await sp.req({ t: 'room.join', roomId: st.roomId, spectate: true });
    const r = await a.req({ t: 'room.start' });
    assert.notEqual(r.t, 'error', JSON.stringify(r));
    const end = await a.wait((m) => m.t === 'g' && m.ev === 'end', 90000);
    assert.ok(end.d.report && Array.isArray(end.d.report.money));
    await a.wait((m) => m.t === 'g' && m.ev === 'terminate', 30000);
    const back = await a.wait((m) => m.t === 'room.state' && m.state === 'lobby' && a.of((x) => x.ev === 'terminate').length > 0, 10000);
    assert.equal(back.state, 'lobby');
    // 마스킹 검증: 관전자는 종료 전 손패를 못 봄, 각자는 자기 것만
    const playing = (m) => m.snap?.phase && m.snap.phase !== 'end';
    for (const m of sp.of((x) => x.t === 'g').filter(playing)) m.snap.players.forEach((p) => assert.equal(p.hand, null));
    clients.forEach((c, i) => {
      for (const m of c.of((x) => x.t === 'g').filter(playing)) {
        m.snap.players.forEach((p) => { if (p.pid !== i) assert.equal(p.hand, null, `${label}${i} 가 pid ${p.pid} 손패를 봄`); });
      }
    });
    const errs = clients.flatMap((c) => c.of((m) => m.t === 'error'));
    assert.deepEqual(errs, []);
    // 전적 저장
    const sv = s.gateway.store.get(`${label}0`);
    assert.ok(Object.values(sv.record).reduce((x, y) => x + y, 0) >= 1, JSON.stringify(sv));
    console.log(`[${label}] store:`, JSON.stringify(sv), 'records:', JSON.stringify(end.d.report.records?.slice(0, 2)));
    // 이벤트 종류 수집 (보고용)
    const evs = new Set(a.of((m) => m.t === 'g').map((m) => m.ev));
    console.log(`[${label}] events:`, [...evs].join(','), `msgs=${a.msgs.length}`);
    sp.close(); clients.forEach((c) => c.close());
  } finally { await s.close(); }
}

test('실제 호스트: 5마, 사람 1 + AI 4 한 판 완주', { skip: !have && 'mighty_host 없음', timeout: 150000 }, () => run(1, 'rh1'));
test('실제 호스트: 5마, 사람 3 + AI 2 한 판 완주', { skip: !have && 'mighty_host 없음', timeout: 150000 }, () => run(3, 'rh3'));
test('실제 호스트: 5마, 사람 5명 한 판 완주', { skip: !have && 'mighty_host 없음', timeout: 150000 }, () => run(5, 'rh5'));

test('실제 호스트: 잘못된 act 는 ACT_REJECTED, 재접속 시 game.sync + pendingAsk', { skip: !have && 'mighty_host 없음', timeout: 150000 }, async () => {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'mighty-real-'));
  const s = await startServer({
    port: 0, bindHost: '127.0.0.1', hostBin: BIN, webDir: dir, dataFile: path.join(dir, 'p.json'),
    pace: { card: 5, turn: 5, deal: 1, think: 1, collect: 1, aiCard: 5, aiGoal: 5 }, disconnectAiMs: 60000,
  });
  const url = `ws://127.0.0.1:${s.port}/ws`;
  try {
    const preset = s.gateway.presets.find((p) => p.ruleObj?.nPlayerNum === 5);
    const a = await new Client(url).connect();
    const w = await a.hello('rj');
    await a.req({ t: 'room.create', name: 'rj', rule: preset.rule, turnTimeout: 0 });
    for (let i = 1; i < 5; i++) await a.req({ t: 'room.seat', seat: i, kind: 'ai' });
    a.send({ t: 'room.start' });
    const ask = await a.wait((m) => m.t === 'g' && m.ev === 'ask', 20000);
    a.send({ t: 'act', kind: ask.d.kind, kiruda: 9, minScore: 999, card: 99 });
    const e = await a.wait((m) => m.t === 'error' && m.code === 'BAD_ARG', 5000).catch(() => null);
    // 범위를 벗어난 값은 게이트웨이가 BAD_ARG 로 먼저 거른다. 범위 안이지만 불법인 값은 호스트가 reject.
    assert.equal(e?.code, 'BAD_ARG');
    if (ask.d.kind === 'election') a.send({ t: 'act', kind: 'election', kiruda: 1, minScore: 1 });
    else a.send({ t: 'act', kind: ask.d.kind, card: 53, effect: 0 });
    const rej = await a.wait((m) => m.t === 'error' && m.code === 'ACT_REJECTED', 5000);
    assert.ok(rej.reason);
    a.close();
    await sleep(100);
    const b = await new Client(url).connect();
    assert.equal((await b.hello(undefined, w.token)).t, 'welcome');
    const sync = await b.wait((m) => m.t === 'game.sync', 5000);
    assert.ok(sync.pendingAsk, 'ask 대기 복구');
    assert.equal(sync.pendingAsk.kind, ask.d.kind);
    assert.ok(sync.snap.players.every((p, i) => (p.pid === 0 ? Array.isArray(p.hand) : p.hand === null)));
    autoplayer(b);
    b.send({ t: 'hint' });
    await b.wait((m) => m.t === 'g' && m.ev === 'end', 90000);
    b.close();
  } finally { await s.close(); }
});
