import test from 'node:test';
import assert from 'node:assert/strict';
import { defaultSetting, parseSetting, clampSetting, stringifySetting } from '../js/rule/ai-setting.js';
import { diffRoomMessages } from '../js/screens/lobby.js';
import { pickBoss } from '../js/ui/bosskey.js';

const ai = { name: 'BSW', options: [{ key: 'sim', type: 'bool', default: false }, { key: 'factor', type: 'int', min: 0, max: 10, default: 5 }] };
test('AI 설정', () => {
  assert.deepEqual(defaultSetting(ai), { sim: false, factor: 5 });
  assert.deepEqual(parseSetting(ai, '{"factor":9}'), { sim: false, factor: 9 });
  assert.deepEqual(parseSetting(ai, 'garbage'), { sim: false, factor: 5 });
  assert.equal(clampSetting(ai, { factor: 99, sim: 1 }).factor, 10);
  assert.equal(stringifySetting({ a: 1 }), '{"a":1}');
});
test('입장/퇴장 메시지', () => {
  const a = { seats: [{ kind: 'human', uid: 1, nick: '가', record: { wm: 1, lm: 1, wf: 0, lf: 0, wa: 2, la: 0 } }], spectators: [] };
  const b = { seats: [...a.seats, { kind: 'human', uid: 2, nick: '나', record: { wm: 1, lm: 0, wf: 0, lf: 0, wa: 0, la: 0 } }], spectators: [{ uid: 3, nick: '다' }] };
  const m = diffRoomMessages(a, b);
  assert.equal(m[0], '나 님이 입장하였습니다 - 주공:1승0패 프렌드:0승0패 야당:0승0패 승률:100%');
  assert.equal(m[1], '다 님이 관전자로 입장하였습니다');
  assert.deepEqual(diffRoomMessages(b, a).sort(), ['나 님이 퇴장하였습니다', '다 님이 퇴장하였습니다'].sort());
  assert.equal(diffRoomMessages(null, a).length, 0);
});
test('보스키 종류', () => { assert.equal(pickBoss(3), 2); assert.equal(pickBoss(0, () => 0.99), 3); assert.equal(pickBoss(1), 0); });
