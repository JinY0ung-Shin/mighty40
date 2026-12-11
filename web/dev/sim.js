// 모의 게임 시뮬레이터. 실제 마이티 규칙(C++ 코어)을 대체하지 않는다.
// PROTOCOL §3.3 이벤트 계약(순서·필드·snap §2)을 만족하는 "그럴듯한 한 판"을 만든다.
import { decodeRule } from '../js/rule/codec.js';

export const shapeOf = (c) => (c >= 1 && c <= 52 ? Math.floor((c - 1) / 13) + 1 : 0);
export const numOf = (c) => ((c - 1) % 13) + 1;
export const powOf = (c) => (numOf(c) === 1 ? 14 : numOf(c));
export const isPoint = (c) => c >= 1 && c <= 52 && [1, 10, 11, 12, 13].includes(numOf(c));
const SHAPE_NAME = ['', '스페이드', '다이아몬드', '하트', '클로버'];
const zeroRec = () => ({ wm: 0, lm: 0, wf: 0, lf: 0, wa: 0, la: 0 });
const KIND_TIMEOUT = { election: 'election', elected: 'privilege', kill: 'privilege', select2ma: 'privilege', turn: 'turn', continue: 'turn' };

class Stop extends Error {}

export function cardName(c, kiruda = 0, mighty = 1, jokercall = 42) {
  if (c === 53) return '조커';
  if (c === mighty) return '마이티';
  if (c === jokercall) return '조커콜';
  const n = numOf(c); const t = n === 1 ? 'A' : n === 11 ? 'J' : n === 12 ? 'Q' : n === 13 ? 'K' : String(n);
  return `${shapeOf(c) === kiruda ? '기루다' : SHAPE_NAME[shapeOf(c)]} ${t}`;
}

export class Sim {
  /**
   * @param {object} o {rule:{...}|string, seats:[{pid,kind:'web'|'ai',name,money,record}], pace, timeout, fast, maxGames, onEvent, seed}
   */
  constructor(o) {
    this.rule = typeof o.rule === 'string' ? decodeRule(o.rule) : o.rule;
    this.seats = o.seats.map((s) => ({ ...s }));
    this.pace = { card: 600, turn: 900, deal: 120, think: 400, ...(o.pace ?? {}) };
    this.timeout = { turn: 30000, election: 30000, privilege: 60000, ...(o.timeout ?? {}) };
    this.fast = !!o.fast; this.maxGames = o.maxGames ?? Infinity;
    this.onEvent = o.onEvent ?? (() => {});
    this.seq = 0; this.gameNum = 0; this.stopped = false; this.pending = new Map(); this.replaced = new Set();
    let s = (o.seed ?? Date.now()) >>> 0;
    this.rnd = () => { s = (s + 0x6D2B79F5) >>> 0; let t = s; t = Math.imul(t ^ (t >>> 15), t | 1); t ^= t + Math.imul(t ^ (t >>> 7), t | 61); return ((t ^ (t >>> 14)) >>> 0) / 4294967296; };
    this.P = []; this.phase = 'ready'; this.lastEndInfo = null; this.prevBeginer = 0; this.prevMaster = 0; this.prevFriend = -1;
    this.chatLog = [];
  }

  // ---------- 유틸 ----------
  rint(n) { return Math.floor(this.rnd() * n); }
  shuffle(a) { for (let i = a.length - 1; i > 0; i--) { const j = this.rint(i + 1); [a[i], a[j]] = [a[j], a[i]]; } return a; }
  async sleep(ms) { if (this.stopped) throw new Stop(); const t = this.fast ? Math.min(ms * 0.01, 4) : ms; if (t > 0) await new Promise((r) => setTimeout(r, t)); if (this.stopped) throw new Stop(); }
  get n() { return this.rule.nPlayerNum; }
  get alive() { return this.P.filter((p) => !p.dead); }
  get nTurns() { return this.n === 2 ? 13 : 10; }
  mighty() { const r = this.rule; return this.goal && this.goal.kiruda && this.goal.kiruda === shapeOf(r.nMighty) ? r.nAlterMighty : r.nMighty; }
  jokercall() { const r = this.rule; return this.goal && this.goal.kiruda && this.goal.kiruda === shapeOf(r.nJokercall) ? r.nAlterJokercall : r.nJokercall; }
  get kiruda() { return this.goal?.kiruda ?? 0; }
  pidOf(id) { return this.P[id].pid; }
  idOfPid(pid) { return this.P.findIndex((p) => p.pid === pid); }
  isHumanId(id) { const p = this.P[id]; return !!p && p.kind === 'human' && !this.replaced.has(p.pid); }

  // ---------- 이벤트/스냅샷 ----------
  snapshot() {
    const alive = this.alive; const r = this.rule;
    return {
      phase: this.phase, gameNum: this.gameNum, rule: r, nPlayers: alive.length,
      players: this.P.map((p) => ({
        id: p.id, pid: p.pid, num: p.dead ? -1 : alive.indexOf(p), name: p.name, kind: p.kind,
        money: p.money, prevMoney: p.prevMoney, hand: [...p.hand], handCount: p.hand.length,
        score: [...p.score], giveup: p.giveup, record: { ...p.record },
        recordAll: Object.fromEntries(Object.keys(p.record).map((k) => [k, p.record[k] + p.base[k]])),
      })),
      deckCount: this.pile.length, drop: [...this.drop], thrownPoints: this.thrown,
      current: this.current.map((c) => ({ ...c })), turn: this.turn,
      beginer: this.beginer, master: this.master,
      friend: this.friendRevealed ? this.friendId : this.goal?.friend === 100 && this.friendPending ? -2 : -1,
      friendRevealed: this.friendRevealed, goal: { ...(this.goal ?? { kiruda: 0, minScore: 0, friend: 0 }) },
      dead: this.P.filter((p) => p.dead).map((p) => p.id), currentPlayer: this.currentPlayer,
      jokerShape: this.jokerShape, jokercallEffect: this.jokercallEff, jokerUsed: this.jokerUsed,
      mighty: this.mighty(), jokercall: this.jokercall(), usedCards: [...this.used],
      lastTrick: this.lastTrick ? { cards: this.lastTrick.cards.map((c) => ({ ...c })), winner: this.lastTrick.winner } : null,
    };
  }
  emit(ev, d = {}, to) {
    const m = { ev, seq: ++this.seq, d, snap: this.snapshot() };
    if (to !== undefined) m.to = to;
    this.onEvent(m);
  }

  // ---------- 사람 입력 ----------
  askTimeoutMs(kind) { const t = this.timeout[KIND_TIMEOUT[kind]] ?? 30000; return t > 0 && this.fast ? Math.min(t, 120) : t; }
  /** 사람이면 ask 전송 후 응답/타임아웃 대기, 아니면(또는 타임아웃) null */
  async ask(id, kind, data = {}) {
    if (!this.isHumanId(id)) return null;
    const pid = this.pidOf(id); const ms = this.askTimeoutMs(kind);
    const d = { kind, player: id, deadline: ms > 0 ? Date.now() + ms : null, ...data };
    let by = 'human';
    const act = await new Promise((resolve) => {
      const ent = { kind, d, resolve };
      this.pending.set(pid, ent);
      ent.timer = ms > 0 ? setTimeout(() => { by = 'timeout'; resolve(null); }, ms) : null;
      ent.cancel = (why) => { by = why; resolve(null); };
      this.emit('ask', d, pid);
    });
    const ent = this.pending.get(pid); if (ent?.timer) clearTimeout(ent.timer);
    this.pending.delete(pid);
    this.emit('ask_done', { kind, pid, by });
    if (this.stopped) throw new Stop();
    return act;
  }
  /** 게이트웨이가 act 를 전달. 반환 false 면 시점/종류 불일치 */
  act(pid, msg) {
    const e = this.pending.get(pid);
    if (!e || e.kind !== msg.kind) return false;
    e.resolve(msg); return true;
  }
  pendingAsk(pid) { const e = this.pending.get(pid); return e ? { ev: 'ask', d: e.d } : null; }
  replace(pid) {
    this.replaced.add(pid);
    const e = this.pending.get(pid); e?.cancel?.('ai');
  }
  stop() { this.stopped = true; for (const e of this.pending.values()) e.cancel('ai'); }

  // ---------- 도움말/힌트 ----------
  helpText(card) {
    const k = this.kiruda; const mi = this.mighty(); const jc = this.jokercall();
    let s = cardName(card, k, mi, jc);
    if (card === mi) return `${s}: 어떤 카드로도 이길 수 없는 최강의 카드입니다`;
    if (card === 53) return `${s}: 마이티 다음으로 강한 카드입니다 (첫 턴/마지막 턴/조커콜 당했을 때 제외)`;
    if (card === jc) return `${s}: 선이 이 카드를 내며 조커콜을 하면 조커를 가진 사람은 조커를 내야 합니다`;
    const sh = shapeOf(card); const higher = [];
    for (let nn = 2; nn <= 14; nn++) {
      const c = (sh - 1) * 13 + (nn === 14 ? 1 : nn);
      if (powOf(c) > powOf(card) && c !== mi && c !== jc && !(this.used[sh - 1] & (1 << (powOf(c) - 1)))) higher.push(cardName(c, k, mi, jc));
    }
    return higher.length ? `${s}\n더 높은 카드: ${higher.join(', ')}` : `${s}\n이 모양에서 가장 높은 카드입니다`;
  }
  hintFor(pid) {
    const e = this.pending.get(pid);
    if (!e) return { kind: 'none' };
    const id = this.idOfPid(pid);
    if (e.kind === 'turn') { const c = this.aiTurn(id, e.d); return { kind: 'turn', card: c.card, effect: c.effect }; }
    if (e.kind === 'election') { const b = this.aiBid(id, e.d); return { kind: 'election', ...b }; }
    return { kind: e.kind };
  }

  // ---------- 규칙 보조 ----------
  buildDeck() {
    const r = this.rule; const keep = new Set([r.nMighty, r.nAlterMighty, r.nJokercall, r.nAlterJokercall]);
    let deck = Array.from({ length: 53 }, (_, i) => i + 1);
    if (this.n === 3) deck = deck.filter((c) => c === 53 || keep.has(c) || ![2, 4, 5, 6, 7].includes(numOf(c)));
    else if (this.n === 4) {
      deck = deck.filter((c) => c === 53 || ![2, 4].includes(numOf(c)) || keep.has(c));
      let rm = 0; deck = deck.filter((c) => { if (c !== 53 && numOf(c) === 3 && !keep.has(c) && rm < 2) { rm++; return false; } return true; });
    }
    return deck;
  }
  handSize() { return { 2: 13, 3: 10, 4: 10, 5: 10, 6: 8, 7: 7 }[this.n]; }
  isDealMiss(hand) {
    const r = this.rule; const mi = this.rule.nMighty;
    let pts = hand.filter((c) => isPoint(c) && !(r.bDM_OnlyMighty && c === mi));
    let n = pts.length; if (r.bDM_JokerIsReversePoint && hand.includes(53)) n = Math.max(0, n - 1);
    if (r.bDM_NoPoint && n <= 0) return true;
    if (r.bDM_OnlyOne && n <= 1) return true;
    if (r.bDM_AllPoint && hand.length && hand.every((c) => isPoint(c))) return true;
    if (r.bDM_Only10 && pts.length === 1 && numOf(pts[0]) === 10) return true;
    if (r.bDM_OneEyedJack && pts.length === 1 && numOf(pts[0]) === 11 && [1, 3].includes(shapeOf(pts[0]))) return true;
    return false;
  }
  maxGoal() { return this.rule.bHighScore ? 25 : 20; }
  /** 기루다별 호출 가능 최소 목표 (last: 현재까지의 최고 공약) */
  minFor(k, last) {
    const r = this.rule; const adj = k === 0 && r.bNoKirudaAlways ? 1 : 0;
    if (!last) return r.nMinScore - (k === 0 && (r.bNoKirudaAdvantage || r.bNoKirudaAlways) ? 1 : 0);
    const eq = last.minScore + (last.kiruda === 0 && r.bNoKirudaAlways ? 1 : 0);
    return eq + 1 - adj;
  }
  validGoals(last) {
    return [0, 1, 2, 3, 4].map((k) => ({ kiruda: k, min: this.minFor(k, last), max: this.maxGoal() }));
  }

  // ---------- AI ----------
  strength(hand, k) {
    let pts = hand.filter(isPoint).length; const mi = this.rule.nMighty;
    if (hand.includes(mi)) pts += 1; if (hand.includes(53)) pts += 1;
    const kc = hand.filter((c) => shapeOf(c) === k).length;
    return pts + (kc >= 5 ? 2 : kc >= 4 ? 1 : 0) + 2;
  }
  aiBid(id, d) {
    const hand = this.P[id].hand; let best = null;
    for (let k = 0; k <= 4; k++) {
      const v = this.validGoals(this.lastBid)[k]; if (v.min > v.max) continue;
      const s = k === 0 ? this.strength(hand, 0) - 1 : this.strength(hand, k);
      if (s >= v.min && (!best || s - v.min > best.margin)) best = { kiruda: k, minScore: v.min, margin: s - v.min };
    }
    if (best && (best.margin >= 1 || this.rnd() < 0.8 || !d.canPass)) return { kiruda: best.kiruda, minScore: best.minScore };
    if (!d.canPass) { const v = this.validGoals(this.lastBid).find((x) => x.min <= x.max); return { kiruda: v.kiruda, minScore: v.min }; }
    return { kiruda: 0, minScore: 0 };
  }
  pickFriendCard(master, hand) {
    const r = this.rule; const mine = new Set(hand);
    const cand = [this.mighty(), r.bJokerFriend ? 53 : 0, this.kiruda ? (this.kiruda - 1) * 13 + 1 : 0, this.kiruda ? (this.kiruda - 1) * 13 + 13 : 0, 1, 14, 27, 40].filter(Boolean);
    return cand.find((c) => !mine.has(c)) ?? 100;
  }
  aiDrop(hand, cnt) {
    const k = this.kiruda; const mi = this.mighty();
    const sc = (c) => (c === 53 || c === mi ? 1000 : (isPoint(c) ? 100 : 0) + (shapeOf(c) === k ? 50 : 0) + powOf(c));
    return [...hand].sort((a, b) => sc(a) - sc(b)).slice(0, cnt);
  }
  aiTurn(id, d) {
    const hand = this.P[id].hand; const pl = d.playable?.length ? d.playable : hand;
    const lead = this.current.length === 0; let card;
    if (lead) {
      const jc = this.jokercall();
      if (d.jokercallAvailable && pl.includes(jc) && this.rnd() < 0.4) return { card: jc, effect: 1 };
      const sorted = [...pl].sort((a, b) => powOf(b) - powOf(a));
      card = this.rnd() < 0.5 ? sorted[0] : sorted[this.rint(sorted.length)];
    } else {
      const asc = [...pl].sort((a, b) => (isPoint(a) - isPoint(b)) || powOf(a) - powOf(b));
      card = asc.find((c) => this.winnerOf([...this.current, { player: id, card: c, effect: 0 }]) === id) ?? asc[0];
    }
    let effect = 0;
    if (card === 53 && lead) effect = this.kiruda || 1 + this.rint(4);
    return { card, effect };
  }

  // ---------- 턴 규칙 ----------
  leadShape() {
    const f = this.current[0]; if (!f) return 0;
    return f.card === 53 ? this.jokerShape : shapeOf(f.card);
  }
  playable(id) {
    const r = this.rule; const hand = this.P[id].hand; const first = this.turn === 0; const last = this.turn === this.nTurns - 1;
    const lead = this.current.length === 0; const mi = this.mighty();
    if (!lead && this.jokercallEff && hand.includes(53)) { const o = [53]; if (r.bOverrideMighty && hand.includes(mi)) o.push(mi); return o; }
    const banned = (c) => (c === mi && ((first && !r.bInitMighty) || (last && !r.bLastMighty))) || (c === 53 && ((first && !r.bInitJoker) || (last && !r.bLastJoker)));
    let allowed = hand.filter((c) => !banned(c)); if (!allowed.length) allowed = [...hand];
    if (lead) {
      if (first && !r.bInitBeginKiruda && this.kiruda) { const nk = allowed.filter((c) => shapeOf(c) !== this.kiruda); if (nk.length) allowed = nk; }
      return allowed;
    }
    const ls = this.leadShape(); const special = (c) => c === mi || c === 53;
    let follow = allowed.filter((c) => shapeOf(c) === ls && !special(c));
    if (follow.length) return [...follow, ...allowed.filter(special)];
    if (first && !r.bInitKiruda && this.kiruda) { const nk = allowed.filter((c) => shapeOf(c) !== this.kiruda || special(c)); if (nk.length) allowed = nk; }
    return allowed;
  }
  winnerOf(trick) {
    const r = this.rule; const first = this.turn === 0; const last = this.turn === this.nTurns - 1; const mi = this.mighty();
    const ls = trick[0].card === 53 ? (trick[0].effect || this.jokerShape || shapeOf(mi)) : shapeOf(trick[0].card);
    const jcEff = trick[0].card === this.jokercall() && trick[0].effect === 1 && (this.turn > 0 || r.bInitJokercallEffect);
    const val = (c) => {
      if (c === mi && !((first && !r.bInitMightyEffect) || (last && !r.bLastMightyEffect))) return 1000;
      if (c === 53) return (first && !r.bInitJokerEffect) || (last && !r.bLastJokerEffect) || (jcEff && !r.bJokercallJokerEffect) ? -1 : 900;
      if (shapeOf(c) === this.kiruda) return 200 + powOf(c);
      if (shapeOf(c) === ls) return 100 + powOf(c);
      return 0;
    };
    let best = trick[0], bv = val(trick[0].card);
    for (const t of trick.slice(1)) { const v = val(t.card); if (v > bv) { best = t; bv = v; } }
    return best.player;
  }

  // ---------- 판 진행 ----------
  async run() {
    try {
      for (;;) {
        await this.playGame();
        // 다음 판 확인
        let cont = true; const who = [];
        for (const p of this.P) {
          if (!this.isHumanId(p.id)) continue;
          const a = await this.ask(p.id, 'continue', {});
          if (a && a.cont === false) { cont = false; who.push(p.name); }
        }
        if (!cont || this.gameNum >= this.maxGames || this.stopped) { this.emit('terminate', { reason: who.length ? `${who.join(', ')} 님이 게임을 끝냈습니다` : '게임이 끝났습니다' }); break; }
      }
    } catch (e) { if (!(e instanceof Stop)) throw e; }
    this.onEvent({ ev: '__finished', d: {}, snap: null });
  }

  setupPlayers() {
    const ids = this.seats.map((s) => s.pid);
    const order = this.rule.bRandomSeat && this.gameNum > 1 ? this.shuffle([...ids]) : ids;
    if (!this.P.length) this.bases = new Map(this.seats.map((s) => [s.pid, { ...zeroRec(), ...(s.record ?? {}) }]));
    const old = new Map(this.P.map((p) => [p.pid, p]));
    this.P = order.map((pid, id) => {
      const s = this.seats.find((x) => x.pid === pid); const o = old.get(pid);
      return {
        id, pid, name: s.name, kind: s.kind === 'ai' ? 'ai' : 'human', money: o?.money ?? s.money ?? 0, prevMoney: o?.money ?? s.money ?? 0,
        hand: [], score: [], giveup: false, dead: false, record: o?.record ?? zeroRec(), base: this.bases.get(pid),
      };
    });
  }

  resetGameState() {
    this.pile = []; this.drop = []; this.thrown = 0; this.current = []; this.turn = 0; this.beginer = 0; this.master = -1;
    this.friendId = -1; this.friendRevealed = false; this.friendPending = false; this.goal = null; this.currentPlayer = 0;
    this.jokerShape = 0; this.jokercallEff = false; this.jokerUsed = false; this.used = [0, 0, 0, 0]; this.lastTrick = null;
    this.lastBid = null; this.hidden = []; this.trickHist = []; this.history = null;
    for (const p of this.P) { p.hand = []; p.score = []; p.giveup = false; p.dead = false; p.prevMoney = p.money; }
  }

  async playGame() {
    this.gameNum++; this.redeals = 0;
    this.setupPlayers(); this.resetGameState();
    this.phase = 'ready';
    const first = this.gameNum === 1;
    this.beginer = first ? 0 : (this.rule.bFriendGetsBeginer ? (this.prevFriend >= 0 ? this.prevFriend : this.prevMaster) : this.prevBeginer);
    // prev* 는 pid 로 보관 -> id 로 변환
    if (!first) this.beginer = Math.max(0, this.idOfPid(this.beginerPid));
    for (;;) {
      this.resetGameState(); this.P.forEach((p) => { p.prevMoney = p.money; });
      this.beginer = first ? 0 : Math.max(0, this.idOfPid(this.beginerPid ?? this.P[0].pid));
      this.phase = 'ready';
      this.emit('init', { gameNum: this.gameNum, seatMap: this.P.map((p) => p.pid) });
      await this.sleep(this.pace.think);
      if (this.n === 2) await this.deal2ma(); else await this.dealAll();
      this.phase = 'election';
      this.emit('begin', {});
      await this.sleep(this.pace.think);
      const ok = await this.election();
      if (ok) break;
      this.redeals++;
    }
    await this.privilege();
    await this.playTricks();
    await this.finish();
  }

  async dealAll() {
    const deck = this.shuffle(this.buildDeck()); this.pile = deck;
    const hs = this.handSize(); const n = this.n;
    for (let i = 0; i < hs; i++) for (const p of this.P) { const c = this.pile.pop(); p.hand.push(c); this.emit('deal', { from: -1, to: p.id, mode: 1, card: c }); await this.sleep(this.pace.deal); }
    this.P.forEach((p) => p.hand.sort((a, b) => a - b));
    this.emit('deal', { from: -1, to: -1, mode: 0, card: 0 });
  }
  async deal2ma() {
    this.phase = 'deal2ma'; this.pile = this.shuffle(this.buildDeck());
    for (let r = 0; r < 13; r++) {
      const a = this.pile.pop(), b = this.pile.pop(); const picker = r % 2; const other = 1 - picker;
      let sel = 0;
      const act = await this.ask(picker, 'select2ma', { cards: [a, b] });
      if (act && (act.selecting === 0 || act.selecting === 1)) sel = act.selecting; else sel = this.rint(2);
      this.emit('select2ma', { cards: [a, b], selecting: -1 }, this.pidOf(picker));
      this.emit('select2ma', { cards: null, selecting: sel });
      const mine = sel === 0 ? a : b, rest = sel === 0 ? b : a;
      this.P[picker].hand.push(mine); this.emit('deal', { from: -1, to: picker, mode: 9, card: mine });
      this.P[other].hand.push(rest); this.emit('deal', { from: -1, to: other, mode: 9, card: rest });
      await this.sleep(this.pace.deal);
    }
    this.P.forEach((p) => p.hand.sort((a, b) => a - b));
    this.emit('deal', { from: -1, to: -1, mode: 0, card: 0 });
  }

  async election() {
    const r = this.rule; const P = this.P; const nAll = P.length;
    this.lastBid = null; this.goal = { kiruda: 0, minScore: 0, friend: 0 };
    let p = this.beginer, lastBidder = -1, passes = 0, steps = 0;
    for (;;) {
      const actives = P.filter((x) => !x.dead && (r.bPassAgain || !x.giveup));
      if (lastBidder >= 0 && (actives.length === 1 || (r.bPassAgain ? passes >= P.length - 1 : actives.every((x) => x.id === lastBidder)))) break;
      if (lastBidder < 0 && actives.length === 0) break;
      const pl = P[p];
      if (!pl.dead && (r.bPassAgain || !pl.giveup)) {
        this.currentPlayer = p;
        this.emit('think', { player: p, mode: 0 }); await this.sleep(this.pace.think);
        const lastForced = lastBidder < 0 && this.redeals >= 1 && actives.filter((x) => x.id !== p).every((x) => x.giveup);
        const canPass = !(p === this.beginer && lastBidder < 0 && !r.bBeginerPass) && !lastForced;
        const canDealMiss = this.isDealMiss(pl.hand);
        const info = { canPass, canDealMiss, goal: { ...this.goal }, validGoals: this.validGoals(this.lastBid) };
        let res = null;
        const act = await this.ask(p, 'election', info);
        if (act) res = this.fixBid(act, info);
        else {
          if (canDealMiss && this.rnd() < 0.8) res = { kiruda: 0, minScore: -1 };
          else res = this.aiBid(p, info);
        }
        steps++;
        if (res.minScore === -1) {
          this.emit('electing', { player: p, kiruda: 0, minScore: -1 }); await this.sleep(this.pace.turn);
          return false;
        }
        if (res.minScore === 0) { pl.giveup = true; passes++; this.emit('electing', { player: p, kiruda: 0, minScore: 0 }); }
        else {
          this.lastBid = { kiruda: res.kiruda, minScore: res.minScore }; this.goal = { kiruda: res.kiruda, minScore: res.minScore, friend: 0 };
          lastBidder = p; passes = 0; P.forEach((x) => { if (x.giveup && r.bPassAgain) x.giveup = false; });
          this.emit('electing', { player: p, kiruda: res.kiruda, minScore: res.minScore });
        }
        await this.sleep(this.pace.card);
      }
      p = (p + 1) % nAll;
      if (steps > 400) break;
    }
    if (lastBidder < 0) { this.emit('electing', { player: this.beginer, kiruda: 0, minScore: -1 }); await this.sleep(this.pace.turn); return false; }
    this.master = lastBidder; this.beginer = lastBidder; this.currentPlayer = lastBidder;
    this.emit('elected', { player: lastBidder });
    await this.sleep(this.pace.turn);
    // 6/7마: 죽이기
    if (this.n >= 6) await this.killPhase();
    return true;
  }
  fixBid(act, info) {
    const m = act.minScore;
    if (m === -1) return info.canDealMiss ? { kiruda: 0, minScore: -1 } : { kiruda: 0, minScore: info.canPass ? 0 : info.validGoals.find((v) => v.min <= v.max).min };
    if (m === 0) { if (info.canPass) return { kiruda: 0, minScore: 0 }; }
    const k = [0, 1, 2, 3, 4].includes(act.kiruda) ? act.kiruda : 0; const v = info.validGoals[k];
    if (m >= v.min && m <= v.max && m > 0) return { kiruda: k, minScore: m };
    const any = info.validGoals.find((x) => x.min <= x.max);
    if (info.canPass && m === 0) return { kiruda: 0, minScore: 0 };
    return v.min <= v.max ? { kiruda: k, minScore: v.min } : { kiruda: any.kiruda, minScore: any.min };
  }

  async killPhase() {
    const kills = this.n - 5; const m = this.master; this.phase = 'election';
    for (let k = 0; k < kills; k++) {
      const failed = [];
      for (let tries = 0; tries < 60; tries++) {
        this.emit('think', { player: m, mode: 1 });
        let card = null;
        const act = await this.ask(m, 'kill', { failed: [...failed] });
        const mine = new Set(this.P[m].hand);
        if (act && act.card >= 1 && act.card <= 53 && !mine.has(act.card) && !failed.includes(act.card)) card = act.card;
        if (!card) { const cs = []; for (let c = 1; c <= 53; c++) if (!mine.has(c) && !failed.includes(c)) cs.push(c); card = cs[this.rint(cs.length)]; }
        const holder = this.P.find((x) => !x.dead && x.id !== m && x.hand.includes(card));
        if (holder) { holder.dead = true; this.emit('kill', { card, killed: true, deadId: holder.id }); await this.sleep(this.pace.turn); break; }
        failed.push(card); this.emit('kill', { card, killed: false }); await this.sleep(this.pace.turn);
      }
    }
    // 죽은 사람 카드 회수 후 섞어서 재분배
    for (const p of this.P) if (p.dead) { this.pile.push(...p.hand); p.hand = []; }
    this.shuffle(this.pile); this.emit('suffled', {}); await this.sleep(this.pace.turn);
    for (const p of this.alive) while (p.hand.length < 10) { const c = this.pile.pop(); p.hand.push(c); this.emit('deal', { from: -1, to: p.id, mode: 3, card: c }); await this.sleep(this.pace.deal); }
    this.alive.forEach((p) => p.hand.sort((a, b) => a - b));
    this.emit('deal', { from: -1, to: -1, mode: 0, card: 0 });
  }

  async privilege() {
    const r = this.rule; const m = this.master; const M = this.P[m]; this.phase = 'privilege';
    this.emit('think', { player: m, mode: 1 }); await this.sleep(this.pace.think);
    const got = this.n === 2 ? 1 : 3;
    for (let i = 0; i < got; i++) { const c = this.pile.pop(); M.hand.push(c); this.emit('deal', { from: -1, to: m, mode: 10, card: c }); await this.sleep(this.pace.deal * 2); }
    M.hand.sort((a, b) => a - b);
    this.emit('deal', { from: -1, to: -1, mode: 0, card: 0 });
    const cur = { ...this.goal };
    const canFriend = r.bFriend && this.n !== 2;
    const chg = (k) => (k === cur.kiruda ? 0 : (r.bRaise2ForKirudaChange ? 2 : 1) - (k === 0 && r.bNoKirudaAdvantage && !r.bNoKirudaAlways ? 1 : 0));
    const validGoals = [0, 1, 2, 3, 4].map((k) => ({ kiruda: k, min: Math.max(1, cur.minScore + chg(k)), max: this.maxGoal() }));
    const fo = { allowed: canFriend, joker: r.bJokerFriend, firstTrick: true, noFriend: true, excludedCards: [...M.hand], players: this.alive.filter((x) => x.id !== m).map((x) => ({ num: this.alive.indexOf(x), id: x.id, name: x.name })), recommended: 0 };
    const dropCount = got === 1 ? 1 : 3;
    const act = await this.ask(m, 'elected', { hand: [...M.hand], validGoals, friendOptions: fo, dropCount, goal: cur });
    let kiruda = cur.kiruda, minScore = cur.minScore, friend = 0, drop;
    if (act) {
      const k = [0, 1, 2, 3, 4].includes(act.kiruda) ? act.kiruda : cur.kiruda; const v = validGoals[k];
      if (act.minScore >= v.min && act.minScore <= v.max) { kiruda = k; minScore = act.minScore; }
      friend = act.friend ?? 0;
      drop = Array.isArray(act.drop) ? [...new Set(act.drop)].filter((c) => M.hand.includes(c)) : [];
      if (drop.length !== dropCount) drop = this.aiDrop(M.hand, dropCount);
    } else {
      drop = this.aiDrop(M.hand, dropCount);
    }
    this.goal = { kiruda, minScore, friend: 0 };
    if (!act) friend = canFriend ? this.pickFriendCard(m, M.hand.filter((c) => !drop.includes(c))) : 0;
    // 친구 검증
    if (!canFriend) friend = 0;
    else if (friend > 0 && friend <= 53) {
      const holder = this.P.find((x) => !x.dead && x.id !== m && x.hand.includes(friend));
      if (M.hand.includes(friend) || (friend === 53 && !r.bJokerFriend)) friend = 100;
      else if (!holder) friend = 100;
    } else if (friend < 0) { const id = this.alive[-friend - 1]?.id ?? -1; if (id === m || !this.P[id] || this.P[id].dead) friend = 100; }
    else if (friend !== 0 && friend !== 100) friend = 100;
    this.goal.friend = friend;
    M.hand = M.hand.filter((c) => !drop.includes(c)); this.drop = drop;
    this.thrown = drop.filter(isPoint).length;
    // 프렌드 결정
    if (friend > 0 && friend <= 53) { this.friendId = this.P.find((x) => !x.dead && x.hand.includes(friend)).id; }
    else if (friend < 0) { this.friendId = this.alive[-friend - 1].id; this.friendRevealed = true; }
    else if (friend === 100) { this.friendPending = true; this.friendId = -1; }
    this.emit('privilege_end', { goal: { ...this.goal }, drop: [...drop] });
    await this.sleep(this.pace.turn);
    this.phase = 'turn';
    this.emit('election_end', {});
    await this.sleep(this.pace.turn);
  }

  async playTricks() {
    const r = this.rule; this.history = this.P.map(() => ({ score: 0, assist: 0, loss: 0 }));
    this.contrib = this.P.map(() => 0); this.defPoints = 0;
    this.beginer = this.master;
    for (this.turn = 0; this.turn < this.nTurns; this.turn++) {
      this.current = []; this.jokerShape = 0; this.jokercallEff = false;
      const order = []; { let p = this.beginer; while (order.length < this.alive.length) { if (!this.P[p].dead) order.push(p); p = (p + 1) % this.P.length; } }
      for (const id of order) {
        this.currentPlayer = id; const P = this.P[id];
        this.emit('think', { player: id, mode: 2 }); await this.sleep(this.pace.think);
        const lead = this.current.length === 0;
        const playable = this.playable(id);
        const jc = this.jokercall();
        const info = { playable, jokercallAvailable: lead && !this.jokerUsed && P.hand.includes(jc) && (this.turn > 0 || r.bInitJokercallEffect), isFirstTrick: this.turn === 0, leadShape: this.leadShape() };
        let card, effect = 0;
        const act = await this.ask(id, 'turn', info);
        if (act && playable.includes(act.card)) { card = act.card; effect = act.effect | 0; } else { const a = this.aiTurn(id, info); card = a.card; effect = a.effect; }
        if (card === 53 && lead) { if (![1, 2, 3, 4].includes(effect)) effect = this.kiruda || 1; }
        else if (card === jc && lead && info.jokercallAvailable) effect = effect ? 1 : 0;
        else effect = 0;
        if (card === 53 && !lead) effect = 0;
        const handIndex = P.hand.indexOf(card); P.hand.splice(handIndex, 1);
        if (card === 53 && lead) this.jokerShape = effect;
        if (card === jc && lead && effect === 1) this.jokercallEff = true;
        if (card === 53) this.jokerUsed = true;
        if (card !== 53) this.used[shapeOf(card) - 1] |= 1 << (powOf(card) - 1);
        this.current.push({ player: id, card, effect });
        this.emit('turn', { player: id, card, effect, handIndex });
        if (this.goal.friend > 0 && this.goal.friend <= 53 && card === this.goal.friend && id === this.friendId && !this.friendRevealed) {
          this.friendRevealed = true; this.emit('friend', { player: id });
        }
        await this.sleep(this.pace.card);
      }
      const winner = this.winnerOf(this.current);
      const trick = this.current.map((c) => ({ player: c.player, card: c.card }));
      // 첫 트릭 프렌드(초구)
      if (this.turn === 0 && this.friendPending) {
        this.friendPending = false;
        if (winner === this.master) { this.friendId = -1; this.friendRevealed = false; this.goal.friend = 0; this.emit('friend', { player: -1 }); }
        else { this.friendId = winner; this.friendRevealed = true; this.emit('friend', { player: winner }); }
      }
      const pts = trick.filter((t) => isPoint(t.card));
      const ally = (id) => id === this.master || id === this.friendId;
      // 득점 기록 (득점/도움/실점)
      for (const t of pts) {
        if (ally(winner) && ally(t.player)) { this.history[winner].score++; if (t.player !== winner) this.history[t.player].assist++; }
        else if (!ally(winner) && !ally(t.player)) { this.history[winner].score++; if (t.player !== winner) this.history[t.player].assist++; }
        else this.history[t.player].loss++;
      }
      if (ally(winner)) this.defPoints += pts.length;
      this.contrib[winner] += pts.length;
      if (!ally(winner) || (!this.friendRevealed && winner === this.friendId)) { /* 야당/미공개 프렌드의 득점은 공개 영역 */ }
      if (r.bShowFriend && this.friendId >= 0 && !this.friendRevealed && winner === this.friendId && pts.length) { this.friendRevealed = true; this.emit('friend', { player: winner }); }
      // 트릭 회수 한 장씩
      for (const t of [...trick].reverse()) {
        const publicScore = isPoint(t.card) && winner !== this.master && !(winner === this.friendId && this.friendRevealed);
        if (publicScore) this.P[winner].score.push(t.card);
        this.emit('turn_ending', { winner });
        await this.sleep(this.pace.deal * 2);
      }
      this.lastTrick = { cards: trick, winner };
      this.emit('turn_end', { winner, trick });
      await this.sleep(this.pace.turn);
      this.beginer = winner;
    }
    this.turn = this.nTurns - 1; this.current = [];
  }

  async finish() {
    const r = this.rule; const m = this.master; const g = this.goal;
    const att = this.alive.filter((p) => p.id !== m && p.id !== this.friendId);
    let pts = this.defPoints + (r.bAttScoreThrownPoints ? 0 : this.thrown);
    const total = this.n === 2 ? 20 : 20;
    const defWin = pts >= g.minScore;
    const b = r.nMinScore;
    const fWin = () => {
      if (r.bS_Use20) return (g.minScore - b) * 2 + (pts - g.minScore);
      if (r.bS_Use40) return Math.floor((g.minScore - b) * 1.5) + (pts - g.minScore);
      if (r.bS_Call) return (g.minScore - b + 1) * 2;
      if (r.bS_Efe) return pts - g.minScore;
      if (r.bS_MEfe) return pts - g.minScore + 1;
      if (r.bS_Base10) return pts - 10;
      if (r.bS_Base13) return pts - 13;
      return pts - b;
    };
    const fLose = () => (r.bSS_Tft ? (pts >= b ? g.minScore - pts : (g.minScore - b) + 2 * (b - pts)) : g.minScore - pts);
    let unit = defWin ? fWin() : fLose(); unit = Math.max(unit, defWin ? 1 : 1);
    const run = defWin && pts >= total;
    const backRun = !defWin && ((r.bS_AGoalReverse && total - pts >= g.minScore) || (r.bS_A11Reverse && total - pts >= 11) || (r.bS_AMReverse && total - pts >= b));
    let mult = 1; const calc = [];
    if (run) { if (r.bS_StaticRun) { unit = 20; calc.push('런 고정액'); } else if (r.bS_DoubleForRun || (r.bS_DoubleForDeclaredRun && g.minScore >= 20)) { mult *= 2; calc.push('런 2배'); } }
    if (backRun && r.bS_DoubleForReverseRun) { mult *= 2; calc.push('백런 2배'); }
    if (g.kiruda === 0 && r.bS_DoubleForNoKiruda) { mult *= 2; calc.push('노기루다 2배'); }
    const noFriend = this.friendId < 0;
    if (noFriend && defWin && r.bS_DoubleForNoFriend) { mult *= 2; calc.push('노프렌드 2배'); }
    unit *= mult;
    const delta = this.P.map(() => 0);
    const sign = defWin ? 1 : -1;
    if (this.friendId >= 0) { delta[this.friendId] = sign * unit; for (const a of att) delta[a.id] = -sign * unit; delta[m] = sign * unit * (att.length) - delta[this.friendId]; }
    else { for (const a of att) delta[a.id] = -sign * unit; delta[m] = sign * unit * att.length; }
    this.P.forEach((p) => { p.prevMoney = p.money; p.money += delta[p.id]; });
    const rec = (p, win) => {
      if (p.id === m) win ? p.record.wm++ : p.record.lm++;
      else if (p.id === this.friendId) win ? p.record.wf++ : p.record.lf++;
      else win ? p.record.wa++ : p.record.la++;
    };
    this.alive.forEach((p) => rec(p, (p.id === m || p.id === this.friendId) ? defWin : !defWin));
    this.phase = 'end'; this.currentPlayer = m;
    const nm = (id) => this.P[id].name;
    const report = {
      defWin, defPointed: pts,
      contrib: this.alive.map((p) => this.contrib[p.id]),
      calcMethod: [
        `${[['위험 보상 (2.0)', r.bS_Use20], ['위험 보상 (4.0)', r.bS_Use40], ['부르는게 값', r.bS_Call], ['눈에는 눈', r.bS_Efe], ['눈에는 눈 (변형)', r.bS_MEfe], ['10 기준', r.bS_Base10], ['13 기준', r.bS_Base13]].find((x) => x[1])?.[0] ?? '기본 기준'}`,
        r.bSS_Tft ? '이에는 이' : '눈에는 눈',
      ],
      expr: this.alive.map((p) => `${delta[p.id] >= 0 ? '+' : ''}${delta[p.id]}${calc.length ? ` (${calc.join(', ')})` : ''}`),
      money: this.P.map((p) => p.money), moneyBefore: this.P.map((p) => p.prevMoney),
      history: this.history.map((h, i) => [h.score, h.assist, h.loss]),
      master: m, friend: this.friendId, goal: { ...g }, nThrownPoints: this.thrown,
      records: this.P.map((p) => ({ id: p.id, record: { ...p.record }, recordAll: Object.fromEntries(Object.keys(p.record).map((k) => [k, p.record[k] + p.base[k]])) })),
    };
    this.prevMaster = m; this.prevFriend = this.friendId; this.prevBeginer = this.beginer;
    // 다음 판 딜러(선거 시작): 원본 bFriendGetsBeginer
    const nextId = r.bFriendGetsBeginer ? (this.friendId >= 0 ? this.friendId : m) : this.beginer;
    this.beginerPid = this.P[nextId].pid;
    this.emit('end', { report });
    await this.sleep(this.pace.turn);
  }
}
