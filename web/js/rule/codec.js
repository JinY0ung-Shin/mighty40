// 룰 문자열 ↔ JSON 변환 (원본 CRule::Encode/Decode 와 동일한 포맷).
// 정식 변환 경로는 게이트웨이/호스트의 rule_encode/rule_decode 이지만,
// 오프라인(LocalTransport)·모의 서버·단위 테스트에서도 쓸 수 있도록 순수 함수로 둔다.
// (게임 규칙 로직이 아니라 직렬화 포맷일 뿐이다.)

export const BASE_CHAR = 35;
export const STANDARD_RULE_STRING = '(0$1M&))2O%,C5%';

export const INT_FIELDS = ['nPlayerNum', 'nMinScore', 'nMighty', 'nAlterMighty', 'nJokercall', 'nAlterJokercall'];
// Encode 순서 그대로 (Rule.cpp)
export const BOOL_FIELDS = [
  'bHideScore', 'bFriend', 'bJokerFriend', 'bShowFriend', 'bAttScoreThrownPoints', 'bFriendGetsBeginer',
  'bHighScore', 'bBeginerPass', 'bRaise2ForKirudaChange', 'bPassAgain', 'bNoKirudaAdvantage', 'bNoKirudaAlways',
  'bInitMighty', 'bInitMightyEffect', 'bLastMighty', 'bLastMightyEffect', 'bOverrideMighty',
  'bInitJoker', 'bInitJokerEffect', 'bLastJoker', 'bLastJokerEffect', 'bInitKiruda', 'bInitBeginKiruda',
  'bInitJokercallEffect', 'bJokercallJokerEffect',
  'bDM_NoPoint', 'bDM_OnlyOne', 'bDM_AllPoint', 'bDM_JokerIsReversePoint', 'bDM_OnlyMighty', 'bDM_Only10',
  'bDM_OneEyedJack', 'bDM_Duplicate',
  'bS_Use20', 'bS_Use40', 'bS_Call', 'bS_Efe', 'bS_MEfe', 'bS_Base10', 'bS_Base13', 'bS_BaseM',
  'bSS_Efe', 'bSS_Tft',
  'bS_DoubleForRun', 'bS_DoubleForDeclaredRun', 'bS_DoubleForReverseRun', 'bS_DoubleForNoKiruda',
  'bS_DoubleForNoFriend', 'bS_StaticRun', 'bS_AGoalReverse', 'bS_A11Reverse', 'bS_AMReverse', 'bRandomSeat',
];

/** 룰 문자열 -> 룰 객체. 잘못된 문자열이면 Error. */
export function decodeRule(s) {
  if (typeof s !== 'string') throw new Error('rule string required');
  const need = INT_FIELDS.length + Math.ceil(BOOL_FIELDS.length / 6);
  if (s.length < need) throw new Error('rule string too short');
  const rule = {};
  let p = 0;
  for (const f of INT_FIELDS) {
    const v = s.charCodeAt(p++) - BASE_CHAR;
    if (v < 0 || v > 91) throw new Error('bad rule char');
    rule[f] = v;
  }
  let n = 0;
  for (const f of BOOL_FIELDS) {
    const v = s.charCodeAt(p) - BASE_CHAR;
    if (!(v >= 0)) throw new Error('bad rule char');
    rule[f] = !!(v & (1 << n));
    if (++n === 6) { p++; n = 0; }
  }
  return rule;
}

/** 룰 객체 -> 룰 문자열 */
export function encodeRule(rule) {
  let out = '';
  for (const f of INT_FIELDS) {
    const v = rule[f] | 0;
    if (v < 0 || v > 63) throw new Error(`${f} out of range: ${v}`);
    out += String.fromCharCode(v + BASE_CHAR);
  }
  let cur = 0, n = 0;
  for (const f of BOOL_FIELDS) {
    if (rule[f]) cur |= 1 << n;
    if (++n === 6) { out += String.fromCharCode(cur + BASE_CHAR); cur = 0; n = 0; }
  }
  if (n !== 0) out += String.fromCharCode(cur + BASE_CHAR);
  return out;
}

export function defaultRule() { return decodeRule(STANDARD_RULE_STRING); }
