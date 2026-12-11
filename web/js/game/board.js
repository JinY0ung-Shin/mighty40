// 게임 보드 컨트롤러 = 원본 CPlayerHuman(이벤트 콜백) + CBoard 의 UI 처리.
// §3.3 의 모든 이벤트를 큐에 쌓아 순서대로 처리(애니메이션/소리/DSB/정보바).
import { h } from '../util/dom.js';
import { Scene } from './scene.js';
import { DsbLayer } from './dsb.js';
import { Inputs, mightyFor, jokercallFor } from './inputs.js';
import { EventQueue } from './queue.js';
import { slotOf } from './layout.js';
import { sortHand } from './sort.js';
import { cardString, goalString, friendText, isPoint, JOKER, KIRUDA_ICONS, shapeOf, SHAPE_NAMES } from './cards.js';
import { buildReport } from './report.js';
import { formatMoney } from '../rule/describe.js';
import { alertBox } from '../ui/modal.js';

const sleep = (ms) => new Promise((r) => setTimeout(r, ms));

export class GameBoard {
  /**
   * ui: {boardEl, dsbEl, panelEl, infobar:{set(partial), onTimer(left)}, log(entry), onSnap(snap), toolsEl?}
   */
  constructor(app, ui) {
    this.app = app; this.ui = ui; this.opt = app.options;
    this.snap = null; this.disp = { trick: [], scores: null }; this.view = null;
    this.selection = null; this.pickable = false; this.playable = null;
    this.thinking = -1; this.turnId = -1; this.dealMiss = new Map(); this.lastTrick = null;
    this.privNew = new Set(); this.report = null; this.pendingContinue = false;
    this.helpCache = new Map(); this.hintHighlight = null; this.helpWanted = null; this.helpDisabled = false;
    this.clockOffset = 0; this.gameNum = 0; this.destroyed = false; this.fastForward = false;
    this.scene = new Scene(ui.boardEl, {
      onCardClick: (card, el) => this.#onCardClick(card, el),
      onCardHover: (card, el) => this.#onHover(card, el), onCardOut: () => this.#onOut(),
    });
    this.scene.cardLabel = (c) => (this.snap ? cardString(c, this.#ctx(), this.opt.get('useTerm')) : String(c));
    this.dsb = new DsbLayer(ui.dsbEl, this.scene);
    this.inputs = new Inputs({
      panelRoot: ui.panelEl, dsb: this.dsb, scene: this.scene, options: this.opt,
      getSnap: () => this.snap, getHand: () => this.#myHandRaw(), myId: () => this.myId,
      send: (act) => this.#sendAct(act), beep: () => app.sound.play('beep'), sound: (n, stop) => app.sound.play(n, stop),
      setSelection: (s) => { this.selection = s; this.#refresh(); }, setPickable: (b) => { this.pickable = b; this.#refresh(); },
      setPlayable: (s) => { this.playable = s; this.#refresh(); },
      boardRect: () => ui.boardEl.getBoundingClientRect(), cardText: (c) => this.scene.cardLabel(c),
      clockOffset: () => this.clockOffset, onTimer: (left) => ui.infobar.onTimer?.(left),
      onTurnPrompt: () => { ui.infobar.set({ text: '내 차례입니다. 낼 카드를 선택하세요' }); },
      initialDrop: () => [...this.privNew],
    });
    this.queue = new EventQueue((ev, ctx) => this.#handle(ev, ctx));
    this.applyOptions();
    this.offOpt = this.opt.on('change', () => { this.applyOptions(); this.#refresh(true); });
    const st = app.net.serverInfo?.serverTime; if (st) this.clockOffset = st - Date.now();
  }

  destroy() { this.destroyed = true; this.queue.stop(); this.inputs.hide(); this.scene.destroy(); this.dsb.clearAll(); this.offOpt?.(); }

  applyOptions() {
    const o = this.opt.v;
    const back = o.backPicture < 0 && o.backPictureData ? o.backPictureData : `./assets/cards/back${Math.max(0, o.backPicture) + 1}.png`;
    const flyMs = 80 + (10 - o.cardSpeed) * 60;
    this.scene.setOptions({ zoom: o.zoomCard, backUrl: back, cardHelp: o.cardHelp, clockwise: o.clockwise, flyMs, steps: Math.round(30 - o.cardMotion * 2.5), smooth: o.slowMachine });
    const el = this.ui.boardEl;
    el.classList.remove('bg-tile', 'bg-center', 'bg-fit');
    if (o.useBackground && o.backgroundData) {
      el.style.backgroundImage = `url("${o.backgroundData}")`;
      el.classList.add(o.tile ? 'bg-tile' : o.expand ? 'bg-fit' : 'bg-center');
    } else el.style.backgroundImage = 'none';
  }

  // ===== 외부 진입점 =====
  /** net 의 g / game.sync 메시지 */
  handle(msg) {
    if (this.destroyed) return;
    if (msg.t === 'game.sync') return this.#sync(msg);
    this.queue.push(msg);
  }
  get myPid() { return this.app.net.room?.you?.seat ?? null; }
  get myId() { const s = this.snap; if (!s || this.myPid == null) return -1; return s.players.find((p) => p.pid === this.myPid)?.id ?? -1; }
  get isSpectator() { return this.myId < 0; }
  get delayTurn() { return this.opt.get('delayOneTurn') * 200; }
  get timing() { const d = this.delayTurn; return { masterDecl: d * 2 + 500, dealMiss: d * 2 + 500, electionEnd: d * 2 + 2000, kill: d * 2 + 500, goalTimeout: d * 2 + 500, jokerDsb: d * 5, friend: 4000, goal: d + 500 }; }

  // ===== 동기화 (재접속) =====
  #sync(msg) {
    this.queue.clear(); this.inputs.hide(); this.dsb.clearAll(); this.report = null; this.ui.panelEl.replaceChildren();
    this.pendingContinue = false; this.earlyContinue = null;
    this.snap = msg.snap; this.gameNum = msg.snap.gameNum;
    this.disp = { trick: (msg.snap.current ?? []).map((c) => ({ player: c.player, card: c.card })), scores: null };
    this.turnId = msg.snap.phase === 'turn' ? msg.snap.currentPlayer : -1; this.thinking = -1; this.lastTrick = msg.snap.lastTrick ?? null;
    this.#render({ instant: true });
    this.#syncInfobar(msg.snap);
    this.ui.onSnap?.(msg.snap);
    if (msg.pendingAsk) this.#onAsk(msg.pendingAsk.d ?? msg.pendingAsk);
  }
  #syncInfobar(s) {
    const ib = {}; const o = this.opt.v; const ctx = this.#ctx(s);
    if (s.master >= 0) {
      ib.kiruda = s.goal.kiruda; ib.min = s.goal.minScore;
      ib.friend = s.phase === 'privilege' ? '-미정-' : friendText(s.goal.friend, ctx, o.useTerm, (n) => this.#nameByNum(n, s));
      ib.goalStr = goalString(o.useTerm, s.goal.kiruda, s.goal.minScore, s.rule.nPlayerNum);
    } else { ib.kiruda = 0; ib.min = 0; ib.friend = ''; ib.goalStr = ''; }
    ib.text = s.phase === 'turn' ? `${s.players[s.currentPlayer]?.name ?? ''} 님 차례입니다` : '';
    this.ui.infobar.set(ib);
  }

  // ===== 보조 =====
  #ctx(s = this.snap) { return { mighty: s.mighty, jokercall: s.jokercall, kiruda: s.goal?.kiruda ?? 0 }; }
  #alive(s = this.snap) { return s.players.filter((p) => !(s.dead ?? []).includes(p.id) && p.num >= 0); }
  #myHandRaw() { return this.snap?.players[this.myId]?.hand ?? []; }
  #sendAct(act) { this.app.net.send('act', act); }
  #nameByNum(n, s = this.snap) { return s.players.find((p) => p.num === n)?.name ?? ''; }
  #nameOf(id) { return this.snap?.players[id]?.name ?? ''; }
  #slot(id, s = this.snap) {
    const alive = this.#alive(s); const p = s.players[id]; if (!p) return -1;
    const me = this.#alive(s).find((q) => q.id === this.myId) ?? alive[0]; if (!me || p.num < 0) return -1;
    return slotOf(p.num, me.num, alive.length, this.opt.get('clockwise'));
  }

  /** snap + 내부 표시 상태 -> Scene view */
  #buildView() {
    const s = this.snap; const o = this.opt.v;
    const alive = this.#alive(s); const n = Math.max(1, alive.length || s.rule.nPlayerNum);
    const meP = alive.find((q) => q.id === this.myId) ?? alive[0];
    const slotOfP = (p) => (meP ? slotOf(p.num, meP.num, n, o.clockwise) : p.num);
    const kiruda = ['privilege', 'turn', 'end'].includes(s.phase) && s.master >= 0 ? s.goal.kiruda : 0;
    const sortOpts = { noSort: o.noSort, leftKiruda: o.leftKiruda, leftAce: o.leftAce };
    const hands = []; const scores = []; const names = [];
    const kind = this.#ctx();
    for (const p of alive) {
      const sl = slotOfP(p);
      if (p.hand && p.hand.length) hands[sl] = { count: p.hand.length, cards: sortHand(p.hand, kiruda, sortOpts) };
      else hands[sl] = { count: p.handCount ?? 0, cards: null };
      const sc = this.disp.scores?.get(p.id) ?? p.score ?? [];
      scores[sl] = { cards: sc.filter((c) => c > 0), count: sc.length, hidden: !!s.rule.bHideScore && s.phase !== 'end' };
      if (scores[sl].hidden) scores[sl].cards = null;
      const def = p.id === s.master || (s.friendRevealed && p.id === s.friend);
      const badges = []; if (p.id === s.master && s.master >= 0) badges.push('주공'); if (s.friendRevealed && p.id === s.friend) badges.push('프렌드');
      if (this.dealMiss.has(p.id)) badges.push('딜 미스');
      if (p.giveup && s.phase === 'election') badges.push('포기');
      const cnt = sc.length;
      names[sl] = { name: p.name, def, turn: this.turnId === p.id, think: this.thinking === p.id, badges, extra: cnt ? `득점 ${cnt}` : '', tip: `${p.name} ${cnt} 장 득점  ·  ${formatMoney(p.money ?? 0, s.rule.nPlayerNum, o.moneyAsSupport)}` };
    }
    const center = this.disp.trick.map((t) => ({ card: t.card, slot: this.#slot(t.player) })).filter((t) => t.slot >= 0);
    const special = {}; if (o.cardHelp) { special[s.mighty] = cardString(s.mighty, kind, o.useTerm); special[s.jokercall] = cardString(s.jokercall, kind, o.useTerm); }
    const deck = ['ready', 'deal2ma', 'election', 'privilege'].includes(s.phase) ? (s.deckCount ?? 0) : 0;
    return { n, hands, scores, names, center, deck, playable: this.playable, selected: this.selection, specialText: special };
  }
  #spawn = (key, o, scene) => {
    const { W, H } = scene.size; const L = scene.L;
    const deckPos = { x: W / 2 - L.cw / 2, y: H / 2 - L.ch / 2, rot: 0, s: 1 };
    if (o.hand) {
      if (o.slot === 0 && o.card && this.snap && !this.fresh?.has(o.card)) return null;
      return deckPos;
    }
    if (o.center) {
      const id = this.disp.trick.find((t) => t.card === o.card)?.player; const sl = id != null ? this.#slot(id) : o.slot;
      if (sl > 0) { const p = scene.lastHandPos(sl); if (p) return { x: p.x, y: p.y, rot: p.rot, s: p.s }; const a = scene.seatAnchor(sl); return { x: a.x, y: a.y, rot: 0, s: 0.6 }; }
      return null;
    }
    return null;
  };
  #render({ instant = false } = {}) {
    if (!this.snap) return;
    this.view = this.#buildView();
    this.scene.setOptions({ instant });
    this.scene.render(this.view, { spawn: this.#spawn, instant });
  }
  #refresh() { if (this.snap) { this.view = this.#buildView(); this.scene.render(this.view, { spawn: this.#spawn, instant: true }); } }

  async #wait(ms, f) { if (f === 0 || ms <= 0) return; await sleep(ms / (f || 1)); }
  get fly() { return 80 + (10 - this.opt.get('cardSpeed')) * 60; }

  // ===== 카드 입력 =====
  #onCardClick(card, el) {
    if (!el.classList.contains('mine')) return;
    this.inputs.clickCard(card, el);
  }
  #onHover(card, el) {
    clearTimeout(this.tipT);
    if (!this.opt.get('cardTip') || this.helpDisabled || this.app.net.room?.settings?.allowHint === false) return;
    if (!this.snap || !['turn'].includes(this.snap.phase)) return;
    this.tipT = setTimeout(() => this.#requestHelp(card, el), 500);
  }
  #onOut() { clearTimeout(this.tipT); this.#hideTip(); this.helpWanted = null; }
  #requestHelp(card, el) {
    const key = `${card}|${this.snap.turn}|${this.snap.current?.length}|${this.snap.currentPlayer}`;
    if (this.helpCache.has(key)) return this.#showTip(el, this.helpCache.get(key));
    this.helpWanted = { card, el, key };
    try { this.app.net.send('help', { card }); } catch { /* */ }
  }
  #showTip(el, text) {
    this.#hideTip();
    const b = this.ui.boardEl.getBoundingClientRect(), r = el.getBoundingClientRect();
    const tip = h('div.card-tip.dsb', { role: 'tooltip' }, text);
    this.ui.boardEl.append(tip);
    const tw = tip.offsetWidth;
    tip.style.left = `${Math.max(4, Math.min(b.width - tw - 4, r.left - b.left + r.width / 2 - tw / 2))}px`;
    tip.style.top = `${Math.max(4, r.top - b.top - tip.offsetHeight - 6)}px`;
    this.tip = tip;
  }
  #hideTip() { this.tip?.remove(); this.tip = null; }

  /** 힌트 요청 (툴바 버튼) */
  requestHint() { try { this.app.net.send('hint', {}); } catch { /* */ } }
  onEnterKey() { this.inputs.onEnter(); }
  get lastTrickData() { return this.lastTrick; }
  getView() { return { snap: this.snap, myId: this.myId, last: this.lastTrick }; }
  cardText(c) { return this.scene.cardLabel(c); }

  // ===== 이벤트 처리 (원본 CPlayerHuman::On*) =====
  async #handle(msg, { factor: f, pending }) {
    if (this.destroyed) return;
    if (msg.snap) { this.snap = msg.snap; this.ui.onSnap?.(msg.snap); }
    const s = this.snap; const d = msg.d ?? {}; const sound = (n, stop = true) => this.app.sound.play(n, stop);
    const ib = (p) => this.ui.infobar.set(p); const T = this.timing;
    const o = this.opt.v;
    this.helpCache.clear(); this.#hideTip();
    switch (msg.ev) {
      case 'init': {                                                    // OnInit
        this.gameNum = d.gameNum ?? this.gameNum;
        this.inputs.hide(); this.dsb.clearAll(); this.report?.remove(); this.report = null; this.dealMiss.clear(); this.privNew.clear();
        this.pendingContinue = false; this.earlyContinue = null;
        this.disp = { trick: [], scores: null }; this.turnId = -1; this.thinking = -1; this.selection = null; this.playable = null; this.ui.panelEl.replaceChildren();
        ib({ kiruda: 0, min: 0, friend: '', text: '', progress: 0, goalStr: '' });
        sound('cardset');
        this.#render({ instant: true });
        this.ui.onSnap?.(s);
        if (o.showDealing && f === 1 && pending === 0) {
          ib({ text: '카드를 섞는 중입니다...' });
          await sleep(Math.min(400, this.delayTurn + 100));
          const t = sound('suffle'); void t;
          await this.scene.shuffle(2, { ms: 100, onProgress: (p) => ib({ progress: p }) });
          ib({ progress: 0, text: '' });
        }
        break;
      }
      case 'begin': {                                                   // OnBegin
        sound('begin');
        this.#render({ instant: f === 0 });
        const title = this.gameNum <= 1 ? '초대 선거' : `제 ${this.gameNum} 대 대선`;
        this.dsb.setElection(this.dsb.shortMessage({ text: title, slot: null, timeout: -1, cls: 'election' }));
        break;
      }
      case 'deal': {                                                    // OnDeal
        const mode = d.mode ?? 1;
        if (mode === 0) { this.turnId = -1; this.#render({ instant: true }); break; }
        if (d.to === this.myId && mode >= 9 && s.master === this.myId && d.card) this.privNew.add(d.card);
        if (mode === 10) sound('getcard');
        this.fresh = new Set(d.to === this.myId && d.card ? [d.card] : []);
        const animate = f !== 0 && (o.showDealing || mode >= 2);
        this.#render({ instant: !animate });
        if (animate) await this.#wait(mode === 10 ? this.fly : this.fly * (mode >= 3 ? 0.45 : 0.3), f);
        this.fresh = null;
        break;
      }
      case 'think': {                                                   // OnBeginThink
        this.turnId = d.player; this.thinking = d.player === this.myId ? -1 : d.player;
        const nm = this.#nameOf(d.player);
        ib({ text: nm + [' 님의 공약 결정 중', ' 님이 당을 재정비하고 있습니다', ' 님 차례입니다'][d.mode ?? 2], thinking: this.thinking >= 0 });
        this.#refresh();
        break;
      }
      case 'select2ma': {                                               // OnSelect2MA
        if (d.cards) ib({ text: '카드를 고르는 중입니다' });
        this.#render({ instant: f === 0 });
        break;
      }
      case 'electing': {                                                // OnElecting
        this.thinking = -1; this.turnId = d.player; this.dsb.setElection(null);
        const slot = this.#slot(d.player);
        if (d.minScore < 0) {                                          // 딜 미스
          sound('cardset'); this.dealMiss.set(d.player, true);
          this.dsb.floatGoal(slot, { kind: 'miss', text: '딜 미스 !', timeout: T.dealMiss });
          this.#render({ instant: true });
          await this.#wait(T.dealMiss, f);
        } else if (d.minScore === 0) {                                 // 출마 포기
          sound('giveup');
          this.dsb.floatGoal(slot, { kind: 'pass', text: ' 출마 포기', icon: 'stop', timeout: T.goalTimeout });
          this.#render({ instant: true });
          if (s.players.filter((p) => !(s.dead ?? []).includes(p.id)).every((p) => p.giveup)) {   // 전체 딜 미스
            sound('cardset');
            this.dsb.setElection(this.dsb.shortMessage({ text: '딜 미스 !', timeout: T.dealMiss }));
            await this.#wait(T.dealMiss, f);
          }
        } else {
          sound('goal');
          this.dsb.floatGoal(slot, { kind: 'bid', text: ` ${goalString(o.useTerm, d.kiruda, d.minScore, s.rule.nPlayerNum)}`, icon: KIRUDA_ICONS[d.kiruda], timeout: -1 });
          this.#render({ instant: true });
          await this.#wait(T.goal * 0.6, f);
        }
        break;
      }
      case 'elected': {                                                 // OnElected(id)
        const nm = this.#nameOf(d.player);
        ib({ text: `${nm} 님이 당선되었습니다`, thinking: false });
        this.dealMiss.clear(); this.turnId = d.player;
        this.#render({ instant: true });
        await this.#wait(T.masterDecl, f);
        sound('notify');
        const human = d.player === this.myId;
        this.dsb.masterDecl({ temp: true, human, title: human ? '당선을 축하드립니다 !!' : '당선자가 확정되었습니다 !!', goalText: goalString(o.useTerm, s.goal.kiruda, s.goal.minScore, s.rule.nPlayerNum), kirudaIcon: KIRUDA_ICONS[s.goal.kiruda],
          lines: s.rule.nPlayerNum >= 6 ? [`${nm} 님은 정권 초기의 보복적인 개혁을 주도합니다 !`, '비리가 밝혀진 후보의 비자금은 전액 국고로 환수됩니다'] : [`${nm} 님은 나머지 카드를 받고`, s.rule.bFriend ? '프렌드와 공동 정권을 구성합니다' : '당을 재정비 합니다', '한편 야당 총재들은 "독재 타도"라는 공통 목표 하에 하나로 야합했습니다'] });
        this.dsb.clearGoals();
        ib({ kiruda: s.goal.kiruda, min: s.goal.minScore, friend: '-미정-', goalStr: goalString(o.useTerm, s.goal.kiruda, s.goal.minScore, s.rule.nPlayerNum) });
        await this.#wait(T.masterDecl, f);
        break;
      }
      case 'kill': {                                                    // OnKillOneFromSix
        sound('jokercall');
        const mn = this.#nameOf(s.master); const lab = cardString(d.card, this.#ctx(), o.useTerm);
        this.dsb.deadDecl({ masterName: mn, cardLabel: lab, failed: false });
        await this.#wait(300, f);
        if (!d.killed) {
          await this.#wait(T.kill, f);
          sound('giveup'); this.dsb.deadDecl({ masterName: mn, cardLabel: lab, failed: true });
          await this.#wait(T.kill, f);
        } else await this.#wait(T.kill, f);
        break;
      }
      case 'suffled': {                                                 // OnSuffledForDead
        sound('suffle'); this.#render({ instant: f === 0 });
        break;
      }
      case 'privilege_end': {                                           // OnPrivilegeEnd
        ib({ kiruda: s.goal.kiruda, min: s.goal.minScore, goalStr: goalString(o.useTerm, s.goal.kiruda, s.goal.minScore, s.rule.nPlayerNum) });
        this.privNew.clear(); this.selection = null;
        if (this.inputs.active === 'elected') this.inputs.hide('elected');
        this.#render({ instant: f === 0 });
        break;
      }
      case 'election_end': {                                            // OnElectionEnd
        sound('notify');
        this.thinking = -1; this.dealMiss.clear();
        const nm = this.#nameOf(s.master);
        const ft = friendText(s.goal.friend, this.#ctx(), o.useTerm, (n) => this.#nameByNum(n));
        this.#render({ instant: f === 0 });
        this.dsb.masterDecl({ temp: false, human: s.master === this.myId, title: '-- 선거 결과 발표 --', goalText: goalString(o.useTerm, s.goal.kiruda, s.goal.minScore, s.rule.nPlayerNum), kirudaIcon: KIRUDA_ICONS[s.goal.kiruda], friendText: `${nm} / ${ft}`, timeout: T.electionEnd });
        ib({ kiruda: s.goal.kiruda, min: s.goal.minScore, friend: ft, text: '', goalStr: goalString(o.useTerm, s.goal.kiruda, s.goal.minScore, s.rule.nPlayerNum), progress: 0 });
        break;
      }
      case 'turn': {                                                    // OnTurn(card)
        this.inputs.hide('turn');
        this.disp.trick.push({ player: d.player, card: d.card });
        this.turnId = d.player; this.thinking = -1;
        this.playable = null;
        this.#render({ instant: f === 0 });
        await this.#wait(this.fly, f);
        this.#playTurnSound(d, sound);
        break;
      }
      case 'friend': {                                                  // OnFriendIsRevealed
        this.#render({ instant: true });
        if (d.player >= 0) this.dsb.shortMessage({ text: '프렌드', slot: this.#slot(d.player), timeout: T.friend });
        else this.dsb.shortMessage({ text: '주공이 초구가 되어서 노프렌드로 진행합니다', slot: this.#slot(s.master), timeout: T.friend });
        ib({ text: '프렌드가 밝혀 졌습니다', friend: friendText(s.goal.friend, this.#ctx(), o.useTerm, (n) => this.#nameByNum(n)) });
        break;
      }
      case 'turn_ending': {                                             // OnTurnEnding
        const w = d.winner; const wn = this.#nameOf(w);
        const empty = (s.players[w]?.handCount ?? 1) === 0;
        this.turnId = empty ? -1 : w;
        ib({ text: empty ? '게임 종료' : `${wn} 님이 이번 턴을 이겼습니다` });
        const t = this.disp.trick.pop();
        if (t) {
          const two = s.rule.nPlayerNum === 2;
          const toScore = !two ? (isPoint(t.card) && s.master !== w && (s.friend !== w || !s.friendRevealed))
            : (w !== s.master && ((s.beginer === s.master && this.disp.trick.length > 0) || (s.beginer !== s.master && this.disp.trick.length === 0)));
          if (!this.disp.scores) this.disp.scores = new Map(s.players.map((p) => [p.id, [...(p.score ?? [])]]));
          const slot = this.#slot(w);
          if (toScore) { const arr = this.disp.scores.get(w) ?? []; if (!arr.includes(t.card)) arr.push(t.card); this.disp.scores.set(w, arr); this.#render({ instant: f === 0 }); await this.#wait(this.fly, f); sound('score'); }
          else { if (f !== 0) this.scene.flyAway(t.card, slot); this.#render({ instant: f === 0 }); await this.#wait(this.fly * 0.8, f); }
        }
        break;
      }
      case 'turn_end': {                                                // OnTurnEnd
        this.lastTrick = s.lastTrick ?? (d.trick ? { cards: d.trick, winner: d.winner } : this.lastTrick);
        this.disp = { trick: [], scores: null };
        this.#render({ instant: f === 0 });
        this.ui.onSnap?.(s);
        await this.#wait(Math.min(this.delayTurn * 0.5, 400), f);
        break;
      }
      case 'end': {                                                     // OnEnd
        this.disp = { trick: [], scores: null }; this.turnId = -1; this.thinking = -1; this.playable = null;
        this.#render({ instant: f === 0 });
        ib({ text: '게임 종료', thinking: false });
        this.ui.onSnap?.(s);
        this.#showReport(d.report ?? {}, s);
        break;
      }
      case 'terminate': {                                               // OnTerminate
        this.inputs.hide(); this.report?.remove(); this.report = null;
        sound('beep');
        if (d.reason) alertBox(d.reason, '게임 종료');
        break;
      }
      case 'chat': {                                                    // OnChat
        const slot = this.#slot(d.player);
        const secs = o.chatDSBTimeOut * 2;
        if (slot >= 0) this.dsb.say(slot, d.nick, d.text, secs);
        this.ui.log?.({ nick: d.nick, text: d.text });
        break;
      }
      case 'help': {
        const w = this.helpWanted;
        if (this.helpCache.size > 200) this.helpCache.clear();
        if (w && w.card === d.card) { this.helpCache.set(w.key, d.text); this.#showTip(w.el, d.text); }
        break;
      }
      case 'reject': {
        const R = { NO_PENDING: '지금은 입력할 수 없습니다', KIND_MISMATCH: '입력 종류가 맞지 않습니다', ILLEGAL_CARD: '낼 수 없는 카드입니다', BAD_CARD: '잘못된 카드입니다', BAD_JOKER_SHAPE: '조커 무늬가 올바르지 않습니다', CANNOT_PASS: '선은 첫 턴에 반드시 출마하여야 합니다', CANNOT_DEALMISS: '딜 미스가 아닙니다.', ILLEGAL_GOAL: '이 공약으로는 출마할 수 없습니다', BAD_GOAL: '목표점수를 더 올려야 합니다', BAD_DROP: '버릴 카드를 다시 선택하세요', BAD_FRIEND: '프렌드를 다시 선택하세요', BAD_SELECTING: '선택이 올바르지 않습니다' };
        this.onReject(d.reason, d.kind, R[d.reason]);
        break;
      }
      case 'hint': this.#showHint(d); break;
      case 'ask': this.#onAsk(d); break;
      case 'ask_done': {
        if (this.lastAsk?.kind === d.kind) this.lastAsk = null;
        if (d.kind === 'continue') { this.pendingContinue = false; this.report?.remove(); this.report = null; }
        else this.inputs.hide(d.kind);
        if (d.by === 'timeout' && Date.now() - (this.lastToast ?? 0) > 6000) { this.lastToast = Date.now(); this.app.toast('제한 시간이 지나 AI 가 대신 두었습니다', 2500); }
        break;
      }
      default:
        // 알 수 없는 이벤트도 상태는 반영
        this.#render({ instant: true });
    }
  }

  #playTurnSound(d, sound) {
    const s = this.snap, c = d.card, o = this.opt.v, T = this.timing;
    const lead = s.beginer === d.player;
    const cur = s.current ?? [];
    const has = (card) => cur.some((x) => x.card === card);
    const effMighty = has(s.mighty);     // 근사: 같은 트릭에 마이티가 있으면 효력 있다고 본다
    if (c === s.mighty) sound('mighty');
    else if (c === s.jokercall && lead) {
      if (s.jokercallEffect) { this.dsb.shortMessage({ text: o.useTerm ? '쪼카컴 !' : '조커 콜 !', slot: this.#slot(d.player), timeout: T.jokerDsb }); sound('jokercall'); }
      else { this.dsb.shortMessage({ text: o.useTerm ? '쪼콜 아님' : '조커콜 아님', slot: this.#slot(d.player), timeout: T.jokerDsb }); sound('card', false); }
    } else if (c === JOKER && s.jokercallEffect) sound('killedJoker', false);
    else if (c === JOKER) {
      if (lead) {
        const terms = [' 삽컴 !', ' 다리컴 !', ' 트컴 !', ' 끌컴 !'], full = [' 스페이드 !', ' 다이아몬드 !', ' 하트 !', ' 클로버 !'];
        const sh = s.jokerShape || d.effect;
        if (sh >= 1 && sh <= 4) this.dsb.shortMessage({ text: (o.useTerm ? terms : full)[sh - 1], icon: KIRUDA_ICONS[sh], slot: this.#slot(d.player), timeout: T.jokerDsb });
      }
      sound(effMighty ? 'card' : 'joker', !effMighty);
    } else if (s.goal.kiruda > 0 && shapeOf(c) === s.goal.kiruda && cur.length > 0 && !(has(JOKER) && false) && !effMighty
      && !(cur[0] && (shapeOf(cur[0].card) === s.goal.kiruda || (cur[0].card === JOKER && s.jokerShape === shapeOf(c))))) sound('kiruda');
    else sound('card', false);
  }

  // ===== ask =====
  /** 서버가 act 를 거부: 입력창 유지(다시 열기) + 사유 토스트 */
  onReject(reason, kind, text) {
    if (Date.now() - (this.lastReject ?? 0) < 300) return; this.lastReject = Date.now();
    this.app.sound.play('beep');
    this.app.toast(text ?? `거부되었습니다 (${reason ?? kind ?? ''})`, 2500);
    if (this.lastAsk && !this.inputs.active) this.inputs.show(this.lastAsk);
  }
  #onAsk(d) {
    if (d.kind !== 'continue') this.lastAsk = d;
    if (d.kind === 'continue') {
      // 질문이 오기 전에 정산 창에서 이미 답했으면 그 답을 바로 보낸다
      if (this.earlyContinue != null) { const cont = this.earlyContinue; this.earlyContinue = null; this.#sendAct({ kind: 'continue', cont }); return; }
      this.pendingContinue = true;
      if (this.report) this.reportApi?.setCan?.(true);
      else if (this.snap && !this.isSpectator) this.#showReport(this.lastReportData ?? {}, this.snap);   // 재접속(game.sync) 등으로 정산 창이 없으면 다시 띄운다
      return;
    }
    if (!this.snap) return;
    this.thinking = -1;
    if (d.kind === 'elected') this.dsb.setElection(null);
    this.inputs.show(d);
    if (d.kind === 'election') this.ui.infobar.set({ text: '공약을 정해 주세요' });
    // 키보드 포커스를 손패로 (턴)
    if (d.kind === 'turn') queueMicrotask(() => this.scene.focusMyHand());
  }
  #showHint(d) {
    const s = this.snap; const o = this.opt.v; let text = '';
    if (d.kind === 'turn') { text = `힌트: ${cardString(d.card, this.#ctx(), o.useTerm)}${d.effect ? ` (${d.card === JOKER ? SHAPE_NAMES[d.effect] : '조커콜'})` : ''}`; this.#flashCard(d.card); }
    else if (d.kind === 'election') text = d.minScore > 0 ? `힌트: ${goalString(o.useTerm, d.kiruda, d.minScore, s.rule.nPlayerNum)}` : '힌트: 출마 포기';
    else if (d.kind === 'elected') text = `힌트: ${goalString(o.useTerm, d.kiruda, d.minScore, s.rule.nPlayerNum)} / ${friendText(d.friend, this.#ctx(), o.useTerm, (n) => this.#nameByNum(n))}`;
    else if (d.kind === 'kill') text = `힌트: ${cardString(d.card, this.#ctx(), o.useTerm)}`;
    else text = '힌트가 도착했습니다';
    this.ui.infobar.set({ text });
    this.dsb.shortMessage({ text, timeout: 3500, slot: 0 });
  }
  #flashCard(card) {
    const el = this.ui.boardEl.querySelector(`.card.mine[data-card="${card}"]`);
    if (!el) return; el.classList.add('bump'); setTimeout(() => el.classList.remove('bump'), 1500);
  }

  // ===== 정산 =====
  #showReport(report, s) {
    const isSpectator = this.isSpectator;
    this.reportApi = null; this.earlyContinue = null; this.lastReportData = report;
    const mount = (canContinue) => {
      this.report?.remove();
      const el = buildReport({
        report, snap: s, myId: this.myId, options: this.opt, canContinue, sound: (n, st) => this.app.sound.play(n, st),
        onAnswer: (cont) => {
          if (this.pendingContinue) { this.pendingContinue = false; this.#sendAct({ kind: 'continue', cont }); } else this.earlyContinue = cont;
          this.report?.remove(); this.report = null;
        },
        onClose: () => { this.report?.remove(); this.report = null; },
      });
      this.report = el; this.ui.panelEl.append(el);
    };
    mount(!isSpectator);
    this.reportApi = { setCan: (c) => { if (this.report && !isSpectator) mount(c); } };
  }
  showLastTrick() {
    const lt = this.lastTrick; if (!lt || !lt.cards?.length) return false;
    this.ui.panelEl.querySelector('.last-trick')?.remove();
    const ctx = this.#ctx(); const o = this.opt.v;
    const el = h('div.last-trick.dsb', { role: 'dialog', 'aria-label': '지난 트릭' }, h('b', '지난 트릭'),
      h('div.lt-cards', lt.cards.map((c) => h(`div.lt-card${c.player === lt.winner ? '.win' : ''}`, h('i', { style: { backgroundImage: `url(./assets/cards/${String(c.card).padStart(2, '0')}.png)` }, title: cardString(c.card, ctx, o.useTerm) }), h('small', this.#nameOf(c.player))))),
      h('div.note', `${this.#nameOf(lt.winner)} 님이 이겼습니다`), h('button.dsb-btn', { type: 'button', onclick: () => el.remove() }, '닫기'));
    this.ui.panelEl.append(el); el.querySelector('button').focus();
    return true;
  }
}
