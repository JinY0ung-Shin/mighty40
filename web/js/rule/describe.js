// 룰 요약 문자열 등 표시용 순수 함수 (DOM 비의존 → node --test 가능).

export const SHAPE_NAMES = ['', '스페이드', '다이아몬드', '하트', '클로버'];
const NUM_NAMES = ['A', '2', '3', '4', '5', '6', '7', '8', '9', '10', 'J', 'Q', 'K'];

/** 카드 번호(1..53) -> '스페이드 A' / '조커' */
export function cardName(n) {
  if (n === 53) return '조커';
  if (!(n >= 1 && n <= 52)) return '없음';
  return `${SHAPE_NAMES[Math.floor((n - 1) / 13) + 1]} ${NUM_NAMES[(n - 1) % 13]}`;
}
/** 룰 카드 콤보용 52개 목록 [{value,label}] (원본 IDD_RULE_CARD DLGINIT: 스페이드A,2..K,다이아몬드… 순) */
export function cardChoices() {
  return Array.from({ length: 52 }, (_, i) => ({ value: i + 1, label: cardName(i + 1) }));
}

/** 원본 FormatMoney (Mighty.h): 지지율(%) 또는 비자금. BASE_MONEY=100, MONEY_UNIT=10 */
export function formatMoney(money, nPlayers, asSupport = true) {
  if (asSupport) {
    const n = Math.max(1, nPlayers | 0);
    const a = Math.abs(money);
    return `${money < 0 ? '-' : ''}${Math.trunc(a / n)}.${Math.trunc(a * 10 / n) % 10}%`;
  }
  return String(money * 10);
}

/** 전적 w/l (승률%) — DScoreBoard format_ratio */
export function formatRatio(w, l) {
  const rat = !(w + l) ? 0 : Math.trunc(w * 1000 / (w + l));
  return `${w}/${l} (${Math.trunc(rat / 10)}.${rat % 10}%)`;
}

export const SCORE_FIELDS = ['bS_Use20', 'bS_Use40', 'bS_Call', 'bS_Efe', 'bS_MEfe', 'bS_Base10', 'bS_Base13', 'bS_BaseM'];
export const SCORE_NAMES = ['위험 보상 (2.0)', '위험 보상 (4.0)', '부르는게 값', '눈에는 눈', '눈에는 눈 (변형)', '10 기준', '13 기준', '기본 기준'];
export const SCORE_EXPR = ['(공약-기본)x2 + (득점-공약)', '(공약-기본)x1.5 + (득점-공약)', '(공약-기본+1)x2', '(득점-공약)', '(득점-공약) + 1', '(득점-10)', '(득점-13)', '(득점-기본)'];
export const ATT_SCORE_NAMES = ['눈에는 눈', '이에는 이'];
export const ATT_SCORE_EXPR = ['(공약-여당득점)', '(기본 이하의 점수에 대해 2배)'];
export const RUN_NAMES = ['보상 없음', '2 배 줌', '미리 런을 선언했을 경우만 2배 줌', '고정액 줌 (20단위)'];
export const REVERSE_NAMES = ['야당이 여당의 공약 이상을 땄을 때', '야당이 11장 이상을 땄을 때', '야당이 기본 이상을 땄을 때'];
export const PLAYER_NUM_NAMES = { 2: '2 마 (특수 룰)', 3: '3 마 (프렌드 없음)', 4: '4 마', 5: '5 마 (표준)', 6: '6 마 (1명 탈락제)', 7: '7 마 (2명 탈락제)' };

const firstTrue = (rule, fields) => fields.findIndex((f) => rule[f]);

export function scoreMethod(rule) { return firstTrue(rule, SCORE_FIELDS); }
export function runMode(rule) { return rule.bS_StaticRun ? 3 : rule.bS_DoubleForDeclaredRun ? 2 : rule.bS_DoubleForRun ? 1 : 0; }
export function reverseMode(rule) { return rule.bS_AGoalReverse ? 0 : rule.bS_A11Reverse ? 1 : rule.bS_AMReverse ? 2 : 0; }
export function noKirudaMode(rule) { return rule.bNoKirudaAlways ? 2 : rule.bNoKirudaAdvantage ? 1 : 0; }

/** 한 줄 요약 (방 목록용): "5마 · 프렌드 · 기본 13 · 위험 보상 (2.0)" */
export function ruleSummary(rule) {
  const parts = [`${rule.nPlayerNum}마`];
  parts.push(rule.bFriend ? '프렌드' : '노프렌드 제도');
  parts.push(`기본 ${rule.nMinScore}`);
  const sm = scoreMethod(rule); if (sm >= 0) parts.push(SCORE_NAMES[sm]);
  if (rule.bRandomSeat) parts.push('자리 섞기');
  return parts.join(' · ');
}

/** 상세 설명(여러 줄). 켜진 주요 항목을 열거 */
export function ruleDetails(rule) {
  const L = [];
  L.push(`인원: ${PLAYER_NUM_NAMES[rule.nPlayerNum] ?? rule.nPlayerNum + '마'}`);
  L.push(`프렌드 제도: ${rule.bFriend ? '있음' : '없음'}${rule.bFriend && rule.bJokerFriend ? ' (조커 프렌드 가능)' : ''}`);
  L.push(`최소 기본 점수 ${rule.nMinScore}${rule.bHighScore ? ', 20 초과 호출 가능' : ''}`);
  L.push(`마이티 ${cardName(rule.nMighty)} (보조 ${cardName(rule.nAlterMighty)}), 조커콜 ${cardName(rule.nJokercall)} (보조 ${cardName(rule.nAlterJokercall)})`);
  const sm = scoreMethod(rule); if (sm >= 0) L.push(`여당 점수: ${SCORE_NAMES[sm]} = ${SCORE_EXPR[sm]}`);
  const am = rule.bSS_Tft ? 1 : rule.bSS_Efe ? 0 : -1; if (am >= 0) L.push(`야당 점수: ${ATT_SCORE_NAMES[am]} = ${ATT_SCORE_EXPR[am]}`);
  const rm = runMode(rule); if (rm) L.push(`런 보상: ${RUN_NAMES[rm]}`);
  if (rule.bS_DoubleForReverseRun) L.push(`백런 2배 (${REVERSE_NAMES[reverseMode(rule)]})`);
  if (rule.bS_DoubleForNoFriend) L.push('노프렌드 승리 시 2배');
  if (rule.bS_DoubleForNoKiruda) L.push('노기루다 승리 시 2배');
  return L;
}

/** 룰 객체 동치 비교 */
export function sameRule(a, b) { return JSON.stringify(Object.entries(a).sort()) === JSON.stringify(Object.entries(b).sort()); }
