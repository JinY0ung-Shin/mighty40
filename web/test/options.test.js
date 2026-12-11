import test from 'node:test';
import assert from 'node:assert/strict';
import { Options, DEFAULT_OPTIONS } from '../js/store/options.js';

const mem = () => { const m = new Map(); return { getItem: (k) => m.get(k) ?? null, setItem: (k, v) => m.set(k, v), removeItem: (k) => m.delete(k) }; };

test('기본값은 원본 COption::Load 와 같다', () => {
  const o = new Options(mem());
  assert.equal(o.get('clockwise'), true); assert.equal(o.get('leftKiruda'), true); assert.equal(o.get('useTerm'), false);
  assert.equal(o.get('backColor'), '#008000'); assert.equal(o.get('defColor'), '#00ffff'); assert.equal(o.get('dsbShadeMode'), 2);
  assert.equal(o.get('cardSpeed'), 5); assert.equal(o.get('chatDSBTimeOut'), 5); assert.equal(o.get('chatBufferSize'), 16);
  assert.equal(o.get('useHintInNetwork'), false); assert.deepEqual(o.get('aiNames'), ['무현', '대중', '영삼', '태우', '두환', '정희']);
});
test('저장/복원 + change 이벤트', () => {
  const s = mem(); const o = new Options(s); let ev = null; o.on('change', (k) => { ev = k; });
  o.set({ clockwise: false, cardSpeed: 9 }); assert.deepEqual(ev, ['clockwise', 'cardSpeed']);
  const o2 = new Options(s); assert.equal(o2.get('clockwise'), false); assert.equal(o2.get('cardSpeed'), 9);
  ev = null; o.set('cardSpeed', 9); assert.equal(ev, null);               // 같은 값은 이벤트 없음
});
test('정렬 모드 5가지 왕복', () => {
  const o = new Options(mem());
  for (let m = 0; m < 5; m++) { o.sortMode = m; assert.equal(o.sortMode, m); }
  o.sortMode = 4; assert.equal(o.get('leftKiruda'), false); assert.equal(o.get('leftAce'), false);
  o.sortMode = 2; assert.equal(o.get('leftKiruda'), true); assert.equal(o.get('leftAce'), false);
});
test('스냅샷 롤백(옵션 대화상자 취소)', () => {
  const o = new Options(mem()); const snap = structuredClone(o.v);
  o.set({ backColor: '#123456', dsbOpaque: true }); o.set(snap);
  assert.equal(o.get('backColor'), DEFAULT_OPTIONS.backColor); assert.equal(o.get('dsbOpaque'), false);
});
