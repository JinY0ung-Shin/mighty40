import test from 'node:test';
import assert from 'node:assert/strict';
import { decodeRule, encodeRule, defaultRule, STANDARD_RULE_STRING, BOOL_FIELDS } from '../js/rule/codec.js';
import { BUILTIN_PRESETS } from '../js/rule/presets.js';

test('프리셋 14개가 decode→encode 왕복 일치', () => {
  assert.equal(BUILTIN_PRESETS.length, 14);
  for (const p of BUILTIN_PRESETS) {
    const r = decodeRule(p.rule);
    assert.equal(encodeRule(r), p.rule, p.name);
  }
});
test('표준 5마 값', () => {
  const r = defaultRule();
  assert.equal(r.nPlayerNum, 5); assert.equal(r.nMinScore, 13);
  assert.equal(r.nMighty, 1); assert.equal(r.nAlterMighty, 14);
  assert.equal(r.nJokercall, 42); assert.equal(r.nAlterJokercall, 3);
  assert.equal(BOOL_FIELDS.length, 53);
  assert.equal(encodeRule(r), STANDARD_RULE_STRING);
});
test('인원 수 프리셋', () => {
  const n = BUILTIN_PRESETS.map((p) => decodeRule(p.rule).nPlayerNum);
  assert.deepEqual(n, [5, 4, 3, 6, 7, 2, 6, 5, 5, 4, 5, 6, 5, 3]);
});
test('잘못된 문자열은 예외', () => { assert.throws(() => decodeRule('x')); });
