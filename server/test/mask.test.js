import test from 'node:test';
import assert from 'node:assert/strict';
import { maskSnap, maskData } from '../src/mask.js';

const players = [0, 1, 2, 3, 4].map((i) => ({ id: i, pid: i, hand: [i + 1] }));
const base = { phase: 'play', master: 0, friend: 3, friendRevealed: false, goal: { friend: 20 }, players, drop: [9] };

test('프렌드 공개 전에는 프렌드 본인만 프렌드 정체를 안다', () => {
  assert.equal(maskSnap(base, { pid: 3 }).friend, 3);       // 프렌드 본인
  assert.equal(maskSnap(base, { pid: 0 }).friend, -1);      // 주공도 모름
  assert.equal(maskSnap(base, { pid: 1 }).friend, -1);
  assert.equal(maskSnap(base, { spectator: true, seesAll: false }).friend, -1);
  assert.equal(maskSnap(base, { spectator: true, seesAll: true }).friend, 3);
});
test('프렌드 공개 후/종료 후/플레이어 지정 프렌드는 그대로', () => {
  assert.equal(maskSnap({ ...base, friendRevealed: true }, { pid: 1 }).friend, 3);
  assert.equal(maskSnap({ ...base, phase: 'end' }, { pid: 1 }).friend, 3);
  assert.equal(maskSnap({ ...base, goal: { friend: -2 } }, { pid: 1 }).friend, 3);
});
test('6·7마 죽은 사람이 내놓는 카드(to=-1)는 본인에게만 보인다', () => {
  const d = { from: 2, to: -1, mode: 3, card: 17 };
  assert.equal(maskData('deal', d, base, { pid: 1 }).card, 0);
  assert.equal(maskData('deal', d, base, { pid: 2 }).card, 17);
});
