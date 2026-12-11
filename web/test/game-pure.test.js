import test from 'node:test';
import assert from 'node:assert/strict';
import { cardString, goalString, shapeOf, numOf, isPoint, powerNum, friendText } from '../js/game/cards.js';
import { sortHand } from '../js/game/sort.js';
import { layoutBoard, cardSize, slotOf, LOC_INFO, linePos } from '../js/game/layout.js';
import { speedFactor, EventQueue } from '../js/game/queue.js';

const ctx = { mighty: 1, jokercall: 41, kiruda: 3 };

test('카드 기본 함수', () => {
  assert.equal(shapeOf(1), 1); assert.equal(shapeOf(13), 1); assert.equal(shapeOf(14), 2); assert.equal(shapeOf(52), 4); assert.equal(shapeOf(53), 0);
  assert.equal(numOf(1), 1); assert.equal(numOf(13), 13); assert.equal(numOf(53), 0);
  assert.ok(isPoint(10) && isPoint(1) && isPoint(13) && !isPoint(9) && !isPoint(53));
  assert.equal(powerNum(1), 13); // A = 13
  assert.equal(powerNum(2), 1); assert.equal(powerNum(53), 14);
});

test('카드 이름: 일반/용어', () => {
  assert.equal(cardString(1, ctx), '마이티'); assert.equal(cardString(53, ctx), '조커'); assert.equal(cardString(41, ctx), '조커콜');
  assert.equal(cardString(27, ctx), '기루다 A'); assert.equal(cardString(27, ctx, true), '기아');
  assert.equal(cardString(39, ctx, true), '기카'); assert.equal(cardString(25, ctx), '다이아몬드 Q'); assert.equal(cardString(25, ctx, true), '다리큐');
  assert.equal(cardString(10, ctx, true), '삽10'); assert.equal(cardString(53, ctx, true), '쪼카'); assert.equal(cardString(41, ctx, true), '쪼콜');
});

test('공약 문자열', () => {
  assert.equal(goalString(false, 1, 13), '스페이드 13'); assert.equal(goalString(false, 0, 14), '노기루다 14');
  assert.equal(goalString(true, 3, 13), '셋트'); // 13: (13+9)%10=2 -> 셋
  assert.equal(goalString(true, 3, 15), '닷트'); // 15 -> 닷
  assert.equal(goalString(true, 4, 16), '엿끌'); assert.equal(goalString(true, 0, 10), '초풀노'); // 10 -> 초 + 풀
  assert.equal(goalString(true, 3, 17), '곱트'); // 곱트(하트 17)
  assert.equal(goalString(true, 2, 21), '풀독다리');
  assert.equal(goalString(true, 1, 13, 2), '풀삽');
});

test('프렌드 문구', () => {
  const nm = (i) => ['가', '나', '다'][i];
  assert.equal(friendText(0, ctx, false, nm), '노 프렌드'); assert.equal(friendText(100, ctx, false, nm), '초구 프렌드');
  assert.equal(friendText(-2, ctx, false, nm), '나 프렌드'); assert.equal(friendText(1, ctx, false, nm), '마이티 프렌드');
});

test('손패 정렬: 조커 맨 왼쪽, 기루다 왼쪽, A 왼쪽', () => {
  const hand = [14, 2, 27, 39, 53, 41, 1, 40];   // ◆A ♠2 ♥A ♥K 조커 ♣3 ♠A ♣A
  const opt = { noSort: false, leftKiruda: true, leftAce: true };
  assert.deepEqual(sortHand(hand, 3, opt), [53, 27, 39, 1, 2, 14, 40, 41].map((x) => x));
  // 기루다 오른쪽, A 오른쪽
  const r = sortHand(hand, 3, { noSort: false, leftKiruda: false, leftAce: false });
  assert.equal(r[0], 53); assert.deepEqual(r.slice(-2), [39, 27]);
  assert.deepEqual(sortHand(hand, 3, { noSort: true }), hand);
  // 불변
  assert.equal(hand[0], 14);
});

test('속도 배율', () => {
  assert.equal(speedFactor(0), 1); assert.equal(speedFactor(3), 1); assert.equal(speedFactor(4), 2);
  assert.equal(speedFactor(9), 4); assert.equal(speedFactor(17), 0);
});

test('이벤트 큐: 순서 보장/오류 격리/배율', async () => {
  const seen = [];
  const q = new EventQueue(async (ev, { factor }) => { if (ev.n === 2) throw new Error('boom'); await new Promise((r) => setTimeout(r, 1)); seen.push([ev.n, factor]); });
  const origErr = console.error; console.error = () => {};
  for (let i = 1; i <= 20; i++) q.push({ n: i });
  await q.idle; await new Promise((r) => setTimeout(r, 60)); await q.idle;
  console.error = origErr;
  assert.deepEqual(seen.map((s) => s[0]), Array.from({ length: 20 }, (_, i) => i + 1).filter((x) => x !== 2));
  assert.equal(seen[0][1], 0, '처음엔 대기가 많아 즉시 처리');
  assert.equal(seen.at(-1)[1], 1);
});

test('레이아웃: 모든 n/방향/해상도에서 손 영역이 화면 안, 서로 겹치지 않음', () => {
  for (const [W, H] of [[375, 560], [800, 560], [1280, 640]]) {
    for (let n = 2; n <= 7; n++) for (const cwise of [true, false]) {
      const { cw, ch } = cardSize(W, H, n, true);
      const L = layoutBoard({ W, H, n, clockwise: cwise, cw, ch });
      assert.equal(L.seats.length, n);
      const boxes = L.seats.map((s) => {
        const hd = s.hand; const len = hd.a1 - hd.a0; assert.ok(len > 0, `len>0 n=${n} W=${W}`);
        const p0 = linePos(hd, 0, 10, s.cardW, s.cardW * 0.5), p1 = linePos(hd, 9, 10, s.cardW, s.cardW * 0.5);
        const wdt = s.vert ? s.cardH : s.cardW, hgt = s.vert ? s.cardW : s.cardH;
        const x0 = Math.min(p0.x, p1.x), y0 = Math.min(p0.y, p1.y), x1 = Math.max(p0.x, p1.x) + wdt, y1 = Math.max(p0.y, p1.y) + hgt;
        assert.ok(x0 >= -0.5 && y0 >= -0.5 && x1 <= W + 0.5 && y1 <= H + 0.5, `손 영역 화면 안: n=${n} slot=${s.slot} W=${W} (${x0},${y0},${x1},${y1})`);
        return { x0, y0, x1, y1, slot: s.slot };
      });
      for (let i = 0; i < boxes.length; i++) for (let j = i + 1; j < boxes.length; j++) {
        const a = boxes[i], b = boxes[j];
        const ov = a.x0 < b.x1 - 1 && b.x0 < a.x1 - 1 && a.y0 < b.y1 - 1 && b.y0 < a.y1 - 1;
        assert.ok(!ov, `겹침 n=${n} cw=${cwise} W=${W}: ${i} vs ${j}`);
      }
    }
  }
});

test('slotOf: 시계/반시계', () => {
  assert.equal(slotOf(2, 2, 5), 0); assert.equal(slotOf(3, 2, 5), 1); assert.equal(slotOf(1, 2, 5), 4);
  assert.equal(slotOf(3, 2, 5, false), 4); assert.equal(slotOf(1, 2, 5, false), 1);
  assert.equal(LOC_INFO[5].length, 5); assert.equal(LOC_INFO[7].length, 7);
});
