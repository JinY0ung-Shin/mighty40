import test from 'node:test';
import assert from 'node:assert/strict';
import { cardName, cardChoices, formatMoney, formatRatio, ruleSummary, ruleDetails, scoreMethod, runMode, sameRule } from '../js/rule/describe.js';
import { defaultRule } from '../js/rule/codec.js';

test('카드 이름', () => {
  assert.equal(cardName(1), '스페이드 A'); assert.equal(cardName(13), '스페이드 K');
  assert.equal(cardName(42), '클로버 3'); assert.equal(cardName(53), '조커');
  assert.equal(cardChoices().length, 52);
});
test('FormatMoney / ratio', () => {
  assert.equal(formatMoney(500, 5, true), '100.0%');
  assert.equal(formatMoney(-130, 5, true), '-26.0%'); // C 정수 나눗셈(0 방향 절삭)
  assert.equal(formatMoney(7, 5, false), '70');
  assert.equal(formatRatio(0, 0), '0/0 (0.0%)'); assert.equal(formatRatio(2, 1), '2/1 (66.6%)');
});
test('룰 요약', () => {
  const r = defaultRule();
  assert.match(ruleSummary(r), /^5마 · 프렌드 · 기본 13/);
  assert.ok(ruleDetails(r).length >= 5);
  assert.ok(scoreMethod(r) >= 0); assert.ok(runMode(r) >= 0);
  assert.ok(sameRule(r, { ...r }));
});
