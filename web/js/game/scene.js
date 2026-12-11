// 보드 DOM 렌더러. view(순수 데이터)를 받아 키가 있는 카드 요소들을 CSS transform 전환으로 움직인다.
// 카드 요소 키: 알려진 카드 'c<번호>' (손→중앙→득점으로 이동해도 같은 요소), 알 수 없는 뒷면 'b<slot>:<k>',
//              숨겨진 득점 'h<slot>:<k>', 덱 'deck'.
import { h } from '../util/dom.js';
import { cardSize, layoutBoard, linePos } from './layout.js';

const BACK_DEFAULT = (i) => `./assets/cards/back${i + 1}.png`;
const faceUrl = (c) => `./assets/cards/${String(c).padStart(2, '0')}.png`;

export class Scene {
  constructor(root, { onCardClick, onCardHover, onCardOut, onNameClick } = {}) {
    this.root = root;                                   // .board
    this.cb = { onCardClick, onCardHover, onCardOut, onNameClick };
    this.cards = new Map();                             // key -> {el, face, x,y,rot,s, card}
    this.plates = new Map();                            // slot -> element
    this.L = null; this.view = null; this.prevHandPos = new Map();
    this.opts = { zoom: true, backUrl: BACK_DEFAULT(0), cardHelp: true, clockwise: true, flyMs: 380, steps: 0, smooth: true };
    this.layer = h('div.card-layer'); this.fx = h('div.fx-layer');
    root.append(this.layer, this.fx);
    this.layer.addEventListener('click', (e) => { const el = e.target.closest('.card'); if (el?.dataset.card) this.cb.onCardClick?.(+el.dataset.card, el); });
    this.layer.addEventListener('pointerover', (e) => { const el = e.target.closest('.card'); if (el?.dataset.card) this.cb.onCardHover?.(+el.dataset.card, el, e); });
    this.layer.addEventListener('pointerout', (e) => { const el = e.target.closest('.card'); if (el?.dataset.card) this.cb.onCardOut?.(+el.dataset.card, el); });
    this.layer.addEventListener('keydown', (e) => this.#onKey(e));
    this.size = { W: 0, H: 0 };
    this.ro = new ResizeObserver(() => { if (this.#measure()) this.relayout(); });
    this.ro.observe(root);
    this.#measure();
  }
  destroy() { this.ro.disconnect(); }

  #measure() {
    const r = this.root.getBoundingClientRect(); const W = Math.round(r.width), H = Math.round(r.height);
    if (W === this.size.W && H === this.size.H) return false;
    this.size = { W, H }; return W > 0 && H > 0;
  }

  /** 옵션 갱신. 변경 사항은 다음 render/relayout 에 반영 */
  setOptions(o) {
    Object.assign(this.opts, o);
    const st = this.root.style;
    st.setProperty('--fly', `${this.opts.instant ? 0 : this.opts.flyMs}ms`);
    this.root.classList.toggle('stepped', !this.opts.smooth);
    st.setProperty('--steps', String(this.opts.steps || 8));
    for (const c of this.cards.values()) if (c.isBack) this.#applyFace(c, 0);
  }

  relayout() { if (this.view) this.render(this.view, { instant: true }); }

  /** view -> DOM */
  render(view, { spawn = null, instant = false } = {}) {
    const { W, H } = this.size; if (!W || !H) { this.view = view; return; }
    this.view = view;
    const n = Math.max(1, view.n);
    const { cw, ch } = cardSize(W, H, n, this.opts.zoom);
    this.root.style.setProperty('--cw', `${cw}px`); this.root.style.setProperty('--ch', `${ch}px`);
    const L = (this.L = layoutBoard({ W, H, n, clockwise: this.opts.clockwise, cw, ch }));
    const want = new Map();
    const put = (key, o) => want.set(key, o);

    // 덱 (섞기/분배 전후 중앙)
    if (view.deck > 0) put('deck', { x: W / 2 - cw / 2, y: H / 2 - ch / 2, rot: 0, s: 1, z: 5, card: 0, deck: view.deck });
    // 손
    for (let sl = 0; sl < n; sl++) {
      const seat = L.seats[sl]; const hd = view.hands[sl]; if (!hd) continue;
      const cnt = hd.cards ? hd.cards.length : hd.count;
      const maxStep = sl === 0 ? cw * 0.62 : seat.cardW * 0.34;
      for (let i = 0; i < cnt; i++) {
        const p = linePos(seat.hand, i, cnt, seat.cardW, maxStep);
        const card = hd.cards ? hd.cards[i] : 0;
        const key = card ? `c${card}` : `b${sl}:${i}`;
        const sel = card && view.selected?.has(card);
        put(key, { x: p.x, y: p.y, rot: p.rot, s: seat.scale, z: 20 + i, card, mine: sl === 0, sel, dim: sl === 0 && view.playable && !view.playable.has(card), hand: true, slot: sl, idx: i, count: cnt, step: p.step });
      }
    }
    // 중앙
    view.center.forEach((c, i) => {
      const seat = L.seats[c.slot]; if (!seat) return;
      put(`c${c.card}`, { x: seat.play.x, y: seat.play.y, rot: 0, s: 1, z: 100 + i, card: c.card, center: true, slot: c.slot });
    });
    // 득점 카드
    for (let sl = 0; sl < n; sl++) {
      const seat = L.seats[sl]; const sc = view.scores[sl]; if (!sc) continue;
      const cnt = sc.cards ? sc.cards.length : sc.count;
      for (let i = 0; i < cnt; i++) {
        const p = linePos(seat.score, i, cnt, seat.scoreW, seat.scoreW * 0.3);
        const card = sc.cards && !sc.hidden ? sc.cards[i] : 0;
        const key = card ? `c${card}` : `h${sl}:${i}`;
        put(key, { x: p.x, y: p.y, rot: p.rot, s: seat.scoreW / cw, z: 10 + i, card, score: true, slot: sl });
      }
    }
    this.#reconcile(want, spawn, instant, view);
    this.#plates(view, L);
  }

  #target(o) {
    const { cw, ch } = this.L;
    // 회전(세로 열)은 원점 기준 회전이므로 보정: 90도면 x 를 카드 높이만큼 오른쪽으로
    const tx = o.x + (o.rot === 90 ? ch * o.s : 0);
    return `translate(${tx.toFixed(1)}px,${o.y.toFixed(1)}px) rotate(${o.rot}deg) scale(${o.s.toFixed(3)})`;
  }

  #applyFace(c, card, view) {
    const back = !card;
    c.isBack = back; c.card = card;
    c.face.style.backgroundImage = `url("${back ? this.opts.backUrl : faceUrl(card)}")`;
    c.el.dataset.card = card || '';
  }

  #reconcile(want, spawn, instant, view) {
    const nowHandPos = new Map();
    // 제거
    for (const [key, c] of [...this.cards]) {
      if (want.has(key)) continue;
      this.cards.delete(key);
      c.el.classList.add('leaving');
      if (instant) c.el.remove(); else setTimeout(() => c.el.remove(), Math.max(260, (this.opts.flyMs || 0) + 60));
    }
    // 생성/갱신
    for (const [key, o] of want) {
      let c = this.cards.get(key);
      let created = false;
      if (!c) {
        created = true;
        const face = h('div.face'); const txt = h('span.ctext');
        const el = h('div.card', { role: 'img' }, face, txt);
        c = { el, face, txt, card: -1, isBack: false };
        this.cards.set(key, c);
        this.layer.append(el);
      }
      if (c.card !== o.card || created) this.#applyFace(c, o.card);
      const cls = c.el.classList;
      cls.toggle('mine', !!o.mine); cls.toggle('sel', !!o.sel); cls.toggle('dim', !!o.dim); cls.toggle('center', !!o.center);
      cls.toggle('playable', !!o.mine && !o.dim && !!view.playable);
      cls.toggle('deck', !!o.deck); cls.toggle('leaving', false);
      c.el.style.zIndex = o.z;
      if (o.mine) { c.el.tabIndex = o.idx === (this.focusIdx ?? 0) ? 0 : -1; c.el.setAttribute('role', 'button'); c.el.dataset.idx = o.idx; c.el.setAttribute('aria-label', this.cardLabel?.(o.card) ?? String(o.card)); c.el.setAttribute('aria-disabled', o.dim ? 'true' : 'false'); }
      else { c.el.removeAttribute('tabindex'); c.el.setAttribute('role', 'img'); c.el.setAttribute('aria-label', o.card ? (this.cardLabel?.(o.card) ?? '') : '카드 뒷면'); delete c.el.dataset.idx; }
      // 마이티/조커콜 카드 이름 쓰기 (카드 도움말 옵션)
      const special = this.opts.cardHelp && o.card && view.specialText?.[o.card];
      c.txt.textContent = special || ''; c.txt.style.display = special ? '' : 'none';
      if (o.deck) { c.el.dataset.deck = o.deck; }
      const target = this.#target(o);
      if (created && !instant) {
        const from = spawn?.(key, o, this) ?? null;
        c.el.style.transition = 'none';
        c.el.style.transform = from ? this.#target(from) : target;
        void c.el.offsetWidth;
        c.el.style.transition = '';
      }
      c.el.style.transform = target;
      if (instant) { c.el.style.transition = 'none'; void c.el.offsetWidth; c.el.style.transition = ''; }
      c.pos = o;
      if (o.hand) nowHandPos.set(`${o.slot}:${o.idx}`, o);
    }
    this.prevHandPos = nowHandPos;
  }

  /** 이전 렌더에서 slot 의 마지막(또는 i번째) 손 카드 위치 -> spawn 에서 사용 */
  lastHandPos(slot, idx = -1) {
    let best = null;
    for (const [k, o] of this.prevHandPos) { const [s, i] = k.split(':').map(Number); if (s !== slot) continue; if (idx >= 0 ? i === idx : (!best || i > best.idx)) best = { ...o, idx: i }; }
    return best;
  }
  posOf(key) { return this.cards.get(key)?.pos ?? null; }
  /** 슬롯별 손 영역의 대략적 위치(없으면 중앙) */
  seatAnchor(slot) { const s = this.L?.seats[slot]; return s ? { x: s.hand.axis === 'x' ? (s.hand.a0 + s.hand.a1) / 2 : s.hand.fixed, y: s.hand.axis === 'y' ? (s.hand.a0 + s.hand.a1) / 2 : s.hand.fixed } : { x: this.size.W / 2, y: this.size.H / 2 }; }

  #plates(view, L) {
    const seen = new Set();
    for (let sl = 0; sl < view.n; sl++) {
      const info = view.names[sl]; const seat = L.seats[sl]; if (!info || !seat) continue;
      seen.add(sl);
      let el = this.plates.get(sl);
      if (!el) {
        el = h('div.nameplate', { tabindex: 0, role: 'group' });
        el.addEventListener('click', () => this.cb.onNameClick?.(sl));
        this.root.append(el); this.plates.set(sl, el);
      }
      el.className = `nameplate ${info.def ? 'def' : 'att'}${info.turn ? ' turn' : ''}${info.think ? ' think' : ''}${seat.vert ? ' vert' : ''}`;
      el.title = info.tip || '';
      el.setAttribute('aria-label', `${info.name}${info.badges?.length ? ' ' + info.badges.join(' ') : ''} ${info.tip || ''}`);
      el.replaceChildren(...[h('span.nm', info.name), ...(info.badges ?? []).map((b) => h('span.badge', b)), info.extra ? h('span.extra', info.extra) : null].filter(Boolean));
      const nm = seat.name;
      el.style.left = nm.align === 'right' ? 'auto' : `${nm.x}px`;
      el.style.right = nm.align === 'right' ? `${this.size.W - nm.x}px` : 'auto';
      el.style.top = `${nm.y}px`;
    }
    for (const [sl, el] of [...this.plates]) if (!seen.has(sl)) { el.remove(); this.plates.delete(sl); }
  }

  /** 카드 섞기 애니메이션 (원본 SuffleCards: 덱이 좌우로 갈라졌다 합쳐지는 것을 count+1 번) */
  async shuffle(count, { ms = 140, onProgress } = {}) {
    if (!this.size.W) return;
    const { cw, ch } = this.L ?? cardSize(this.size.W, this.size.H, 5, true);
    const cx = this.size.W / 2 - cw / 2, cy = this.size.H / 2 - ch / 2;
    const mk = () => { const f = h('div.face'); f.style.backgroundImage = `url("${this.opts.backUrl}")`; const e = h('div.card.fx', f); e.style.zIndex = 300; e.style.transform = `translate(${cx}px,${cy}px)`; this.fx.append(e); return e; };
    const a = mk(), b = mk();
    const total = (count + 1) * 4;
    for (let step = 0; step < total; step++) {
      const phase = step % 4;       // 0 합침 1 분리중 2 분리됨 3 합치는 중
      const dx = [0, cw * 0.35, cw * 0.7, cw * 0.35][phase];
      a.style.transition = b.style.transition = `transform ${ms}ms ease`;
      a.style.transform = `translate(${cx - dx}px,${cy}px) rotate(${-dx / 6}deg)`;
      b.style.transform = `translate(${cx + dx}px,${cy}px) rotate(${dx / 6}deg)`;
      onProgress?.(Math.round(step * 100 / (total - 1)), phase);
      await new Promise((r) => setTimeout(r, ms));
    }
    a.remove(); b.remove();
  }

  // ---- 키보드: 내 손패 방향키 이동 ----
  #onKey(e) {
    const el = e.target.closest?.('.card.mine'); if (!el) return;
    const mine = [...this.layer.querySelectorAll('.card.mine')].sort((p, q) => +p.dataset.idx - +q.dataset.idx);
    const i = mine.indexOf(el);
    let j = -1;
    if (e.key === 'ArrowRight') j = Math.min(mine.length - 1, i + 1);
    else if (e.key === 'ArrowLeft') j = Math.max(0, i - 1);
    else if (e.key === 'Home') j = 0; else if (e.key === 'End') j = mine.length - 1;
    else if (e.key === 'Enter' || e.key === ' ') { e.preventDefault(); this.cb.onCardClick?.(+el.dataset.card, el); return; }
    if (j >= 0) { e.preventDefault(); this.focusIdx = j; mine.forEach((m, k) => { m.tabIndex = k === j ? 0 : -1; }); mine[j].focus(); }
  }
  focusMyHand() { const el = this.layer.querySelector('.card.mine[tabindex="0"]') ?? this.layer.querySelector('.card.mine'); el?.focus(); }

  /** 카드를 해당 자리의 손 쪽으로 날려 보낸다(곧 render 에서 제거됨). 득점 영역이 아닌 '딴 곳'으로 회수되는 카드용 */
  flyAway(card, slot) {
    const c = this.cards.get(`c${card}`); if (!c || !this.L) return;
    const a = this.seatAnchor(slot);
    c.el.style.zIndex = 150;
    c.el.style.transform = `translate(${(a.x - this.L.cw * 0.2).toFixed(1)}px,${(a.y - this.L.ch * 0.2).toFixed(1)}px) rotate(0deg) scale(.4)`;
  }
  /** 카드 요소의 화면 사각형(보드 기준) */
  rectOfCard(card) { const c = this.cards.get(`c${card}`); if (!c) return null; const r = c.el.getBoundingClientRect(), b = this.root.getBoundingClientRect(); return { x: r.left - b.left, y: r.top - b.top, w: r.width, h: r.height }; }
}
