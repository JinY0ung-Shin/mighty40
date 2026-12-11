// 내 손패 정렬 (원본 CCardList::SortComp / Sort). 반환 >0 이면 c1 이 c2 의 왼쪽.
import { shapeOf, numOf, JOKER } from './cards.js';

export function sortComp(c1, c2, kiruda, leftKiruda, leftAce) {
  if (c1 === JOKER) return 1;
  if (c2 === JOKER) return -1;
  const k1 = kiruda > 0 && shapeOf(c1) === kiruda, k2 = kiruda > 0 && shapeOf(c2) === kiruda;
  if (k1 && !k2) return leftKiruda ? 1 : -1;
  if (!k1 && k2) return leftKiruda ? -1 : 1;
  if (shapeOf(c1) > shapeOf(c2)) return -1;
  if (shapeOf(c1) < shapeOf(c2)) return 1;
  const a1 = numOf(c1) === 1, a2 = numOf(c2) === 1;
  if (a1 && !a2) return leftAce ? 1 : -1;
  if (!a1 && a2) return leftAce ? -1 : 1;
  if (numOf(c1) > numOf(c2)) return -1;
  if (numOf(c1) < numOf(c2)) return 1;
  return 0;
}

/** opts: {noSort, leftKiruda, leftAce}; kiruda: 0(없음)~4. 새 배열을 반환(원본 불변). */
export function sortHand(hand, kiruda, { noSort, leftKiruda, leftAce }) {
  if (noSort) return hand.slice();
  const out = [];
  for (const c of hand) {      // 원본과 같은 삽입 정렬
    let i = 0;
    for (; i < out.length; i++) if (sortComp(c, out[i], kiruda, leftKiruda, leftAce) > 0) break;
    out.splice(i, 0, c);
  }
  return out;
}
