// 카드 번호(PROTOCOL §0.1) 유틸 + 용어/이름 변환 (원본 Card.cpp GetString/GetGoalString). 순수 함수.
export const JOKER = 53;
export const SHAPE_NAMES = ['노기루다', '스페이드', '다이아몬드', '하트', '클로버'];
const SHAPE_FULL = ['', '스페이드 ', '다이아몬드 ', '하트 ', '클로버 '];
const SHAPE_TERM = ['', '삽', '다리', '트', '끌'];
export const KIRUDA_ICONS = ['nokiruda', 'spade', 'diamond', 'heart', 'clover'];

export const shapeOf = (c) => (c >= 1 && c <= 52 ? Math.floor((c - 1) / 13) + 1 : 0);
export const numOf = (c) => (c >= 1 && c <= 52 ? ((c - 1) % 13) + 1 : 0);           // 1=A..13=K, 0=조커
export const cardOf = (shape, num) => ((shape >= 1 && shape <= 4 && num >= 1 && num <= 13) ? (shape - 1) * 13 + num : JOKER);
export const isPoint = (c) => { const n = numOf(c); return n === 1 || (n >= 10 && n <= 13); };
export const isAce = (c) => numOf(c) === 1;
/** 2 3 .. Q K A 조커 -> 1..14 (원본 GetPowerNum) */
export const powerNum = (c) => { const n = numOf(c); return n ? ((n - 2 + 13) % 13) + 1 : 14; };

/**
 * ctx = {mighty, jokercall, kiruda}  (snap.mighty, snap.jokercall, snap.goal.kiruda)
 */
export function cardString(c, ctx, useTerm = false) {
  if (c === ctx.mighty) return '마이티';
  if (c === JOKER) return useTerm ? '쪼카' : '조커';
  if (c === ctx.jokercall) return useTerm ? '쪼콜' : '조커콜';
  const s = shapeOf(c), n = numOf(c), isK = ctx.kiruda > 0 && s === ctx.kiruda;
  let r;
  if (useTerm) {
    r = isK ? '기' : SHAPE_TERM[s];
    r += n === 1 ? '아' : n === 13 ? '카' : n === 12 ? '큐' : n === 11 ? '자' : n === 10 ? '10' : String(n);
  } else {
    r = isK ? '기루다 ' : SHAPE_FULL[s];
    r += n === 1 ? 'A' : n === 13 ? 'K' : n === 12 ? 'Q' : n === 11 ? 'J' : n === 10 ? '10' : String(n);
  }
  return r;
}

const SCORE_TERM = ['독', '둘', '셋', '넷', '닷', '엿', '곱', '덜', '홉', '풀'];
const GOAL_SHAPE_TERM = ['노', '삽', '다리', '트', '끌'];
/** 선거 공약 문자열 (예: "스페이드 13", 용어: "곱트") */
export function goalString(useTerm, kiruda, minScore, nPlayerNum = 5) {
  if (!useTerm) return `${SHAPE_NAMES[kiruda]} ${minScore}`;
  let r = '';
  if (nPlayerNum === 2) {
    if (minScore === 10) r = '열';
    else if (minScore === 11) r = '열한';
    else if (minScore === 13) r = '풀';
    else { if (minScore > 10) r = '열'; r += SCORE_TERM[(minScore + 9) % 10]; }
  } else {
    if (minScore <= 10) r = '초';
    if (minScore > 20) r = '풀';
    r += SCORE_TERM[(minScore + 9) % 10];
  }
  return r + GOAL_SHAPE_TERM[kiruda];
}

/** 프렌드 문구 (PlayerHuman::OnElectionEnd). goalFriend: 0 노, 100 초구, <0 플레이어(-(n+1)), 1..53 카드 */
export function friendText(goalFriend, ctx, useTerm, playerNameByNum) {
  let s;
  if (goalFriend === 0) s = '노';
  else if (goalFriend === 100) s = '초구';
  else if (goalFriend < 0) s = playerNameByNum(-goalFriend - 1);
  else s = cardString(goalFriend, ctx, useTerm);
  return `${s} 프렌드`;
}
