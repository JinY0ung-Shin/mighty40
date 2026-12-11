// 보드 레이아웃 계산 (원본 Board_Layout.cpp CalcRect 의 aanLocInfo 를 이식). 순수 함수 — DOM 비의존.
//
// 자리 번호: abs 0 = 아래(나), 이후 시계방향(시계 방향 옵션 on)으로 0..n-1. 옵션이 꺼지면 좌우를 뒤집는다.
// loc 비트: 하위 5비트 가로(1 왼쪽 2 왼쪽-가운데 4 가운데 8 오른쪽-가운데 16 오른쪽),
//           상위 비트 세로(32 위 64 위-세로가운데 128 세로가운데 256 아래-세로가운데 512 아래)

export const LOC_INFO = [
  [],
  [4 + 512],
  [4 + 512, 4 + 32],
  [4 + 512, 1 + 64, 16 + 64],
  [4 + 512, 1 + 128, 4 + 32, 16 + 128],
  [4 + 512, 1 + 256, 2 + 32, 8 + 32, 16 + 256],
  [8 + 512, 2 + 512, 1 + 128, 2 + 32, 8 + 32, 16 + 128],
  [4 + 512, 1 + 512, 1 + 64, 2 + 32, 8 + 32, 16 + 64, 16 + 512],
];

/** 논리 번호(num; 내가 0) -> 화면 자리 인덱스 (옵션: 시계 방향) */
export function slotOf(num, myNum, n, clockwise = true) {
  const rel = ((num - myNum) % n + n) % n;
  return clockwise ? rel : (rel === 0 ? 0 : n - rel);
}
export const locOf = (n, slot) => LOC_INFO[n]?.[slot] ?? 4 + 512;

/** 카드 크기 결정 (원본 GetCardZoom 대응). 화면이 작으면 축소, 크면 확대(최대 1.25배). */
export function cardSize(W, H, n, zoom = true) {
  const BW = 71, BH = 96;
  if (!zoom) return { cw: BW, ch: BH };
  const byW = W / (n >= 6 ? 11 : 10), byH = H / 5.2;
  const cw = Math.max(34, Math.min(BW * 1.25, byW, byH * BW / BH));
  return { cw, ch: cw * BH / BW };
}

/** 상대 카드 크기 비율 */
function oppScale(W) { return W < 520 ? 0.58 : W < 900 ? 0.72 : 0.8; }

export function layoutBoard({ W, H, n, clockwise = true, cw, ch }) {
  const pad = 6, gap = 4;
  const so = oppScale(W);
  const ocw = cw * so, och = ch * so;
  const locs = Array.from({ length: n }, (_, a) => locOf(n, clockwise ? a : (a === 0 ? 0 : n - a)));
  const anyVert = locs.some((l) => (l & 31) === 1 || (l & 31) === 16);
  const anyTop = locs.some((l) => (l & 992) === 32);
  const sideW = anyVert ? och + pad * 2 + (anyVert ? och * 0.9 + gap : 0) : pad;   // 세로 열 + 득점 영역 폭
  const topH = anyTop ? och + pad : pad;
  const botH = ch + pad;
  const yc = H / 2, xc = W / 2;

  const center = { x: xc - (cw * 3 - cw / 5) / 2, y: yc - (ch * 2 + 8) / 2, w: cw * 3 - cw / 5, h: ch * 2 + 8 };
  const seats = [];
  for (let a = 0; a < n; a++) {
    const loc = locs[a], hx = loc & 31, vy = loc & 992, vert = hx === 1 || hx === 16;
    const me = a === 0, s = me ? 1 : so, w = cw * s, hh = ch * s;
    const sc = s * 0.85, sw = cw * sc, sh = ch * sc;           // 득점 카드 크기
    const seat = { slot: a, loc, vert, scale: s, cardW: w, cardH: hh, scoreW: sw, scoreH: sh };

    // 중앙에 내는 카드 위치 (CR_CENTER)
    const c = center; let px, py;
    if (hx === 1) px = c.x + 2; else if (hx === 2) px = c.x + (xc - c.x) / 3; else if (hx === 4) px = xc - cw / 2;
    else if (hx === 8) px = c.x + c.w - (c.x + c.w - xc) / 3 - cw; else px = c.x + c.w - cw - 2;
    if (vy === 32 || vy === 64) py = c.y + 2; else if (vy === 128) py = yc - ch / 2;
    else if (vy === 256) py = yc + ch / 7 - ch / 2; else py = c.y + c.h - ch - 2;
    seat.play = { x: px, y: py };

    // 손/득점 영역
    let r;   // 줄 방향 범위 [a0,a1], 고정 좌표
    if (!vert) {
      const x0 = hx === 8 ? xc : sideW, x1 = hx === 2 ? xc : W - sideW;
      const y = vy === 32 ? pad : H - pad - hh;
      r = { a0: x0, a1: x1, fixed: y, dim: hh };
      seat.hand = { axis: 'x', a0: x0, a1: x1, fixed: y, rot: 0 };
      const sy = vy === 32 ? y + hh + gap : y - gap - sh;
      seat.score = { axis: 'x', a0: x0, a1: x1, fixed: sy, rot: 0 };
      seat.name = { x: x0 + 2, y: vy === 32 ? sy + sh + 2 : sy - 22, align: 'left' };
    } else {
      // 세로 열: 가로로 눕혀 그린 카드(회전)이므로 줄 방향 길이 = 카드 폭
      const y0 = vy === 64 ? topH + pad : vy === 128 ? topH + pad : vy === 256 ? H * 0.28 : H * 0.5;
      const y1 = vy === 64 ? H * 0.5 : vy === 128 ? H - botH - pad : vy === 256 ? H - botH - pad : H - pad;
      const x = hx === 1 ? pad : W - pad - hh;
      r = { a0: y0, a1: y1, fixed: x, dim: hh };
      seat.hand = { axis: 'y', a0: y0, a1: y1, fixed: x, rot: 90 };
      const sx = hx === 1 ? x + hh + gap : W - pad - hh - gap - sh;
      seat.score = { axis: 'y', a0: y0, a1: y1, fixed: sx, rot: 90 };
      seat.name = hx === 1 ? { x: pad, y: Math.max(2, y0 - 24), align: 'left' } : { x: W - pad, y: Math.max(2, y0 - 24), align: 'right' };
    }
    seats.push(seat);
  }
  return { W, H, n, cw, ch, so, center, seats };
}

/** 줄(hand/score) 위 i 번째 카드 위치(좌상단 기준, 회전 전). 줄은 범위 중앙 정렬. */
export function linePos(line, i, count, cardW, maxStep) {
  const len = line.a1 - line.a0;
  const span = cardW;
  const step = count <= 1 ? 0 : Math.max(2, Math.min(maxStep, (len - span) / (count - 1)));
  const total = span + step * Math.max(0, count - 1);
  const start = line.a0 + (len - total) / 2;
  const t = start + step * i;
  return line.axis === 'x' ? { x: t, y: line.fixed, rot: line.rot, step } : { x: line.fixed, y: t, rot: line.rot, step };
}
