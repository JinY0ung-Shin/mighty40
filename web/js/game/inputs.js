// 사람 입력 UI (원본 PlayerHuman 의 DGoal / DFriend / DKill / DSelect2MA / DSelect, 카드 클릭).
// ask 이벤트(kind: election | elected | kill | turn | select2ma | continue)를 받아 패널을 열고, 완료 시 send(act) 한다.
import { h } from '../util/dom.js';
import { cardString, goalString, shapeOf, numOf, JOKER, KIRUDA_ICONS, SHAPE_NAMES, cardOf } from './cards.js';

const SHAPE_ORDER = [1, 2, 3, 4, 0];    // 원본 DGoal 배치: 스페이드 다이아 하트 클로버 노기루다
const TERM_SHAPE = ['노', '삽', '다리', '트', '끌'];

export const mightyFor = (rule, kiruda) => (kiruda > 0 && kiruda === shapeOf(rule.nMighty) ? rule.nAlterMighty : rule.nMighty);
export const jokercallFor = (rule, kiruda) => (kiruda > 0 && kiruda === shapeOf(rule.nJokercall) ? rule.nAlterJokercall : rule.nJokercall);

/** 추천 프렌드 (PlayerHuman::GetRecommendedFriend) */
export function recommendFriend({ rule, kiruda, held, excluded, jokerOk }) {
  const has = (c) => held.has(c) || excluded.has(c);
  const m = mightyFor(rule, kiruda);
  if (!has(m)) return m;
  if (jokerOk && !has(JOKER)) return JOKER;
  if (kiruda > 0) { const a = cardOf(kiruda, 1); if (!has(a)) return a; const k = cardOf(kiruda, 13); if (!has(k)) return k; }
  for (let s = 1; s <= 4; s++) { const a = cardOf(s, 1); if (!has(a)) return a; }
  if (kiruda > 0) { const q = cardOf(kiruda, 12); if (!has(q)) return q; }
  return 100;     // 초구 (원본은 1 = 첫 번째 옵션)
}
/** 죽일 카드 추천 (GetRecommendedKillCard): 손에 없는 최고 기루다 */
export function recommendKill({ kiruda, hand, failed }) {
  const have = new Set([...hand, ...failed]);
  const shapes = kiruda ? [kiruda] : [1, 2, 3, 4];
  for (const pass of [shapes, [1, 2, 3, 4]]) {
    for (const s of pass) {
      if (!have.has(cardOf(s, 1))) return cardOf(s, 1);
      for (let n = 13; n >= 2; n--) if (!have.has(cardOf(s, n))) return cardOf(s, n);
    }
  }
  return cardOf(kiruda || 1, 2);
}

export class Inputs {
  /**
   * ctx: {panelRoot, dsb, scene, getSnap(), options, send(act), beep(), setSelection(Set|null), setPickable(bool), getHand(), cardText(card), clockOffset()}
   */
  constructor(ctx) {
    this.c = ctx; this.cur = null; this.timer = null; this.ask = null;
  }
  get active() { return this.cur?.kind ?? null; }
  hide(kind) {
    if (kind && this.cur && this.cur.kind !== kind) return;
    clearInterval(this.timer); this.timer = null;
    this.cur?.panel?.remove();
    this.c.setSelection(null); this.c.setPickable(false); this.c.setPlayable(null);
    this.cur = null; this.ask = null; this.c.onTimer?.(null);
  }
  show(d) {
    this.hide(); this.ask = d; this.cur = { kind: d.kind };
    this.#startTimer(d.deadline);
    switch (d.kind) {
      case 'election': return this.#election(d);
      case 'elected': return this.#privilege(d);
      case 'kill': return this.#kill(d);
      case 'select2ma': return this.#select2ma(d);
      case 'turn': return this.#turn(d);
      case 'continue': return null;        // 정산 화면에서 처리
      default: console.warn('알 수 없는 ask', d.kind);
    }
    return null;
  }
  #startTimer(deadline) {
    if (!deadline) return;
    const tick = () => { const left = Math.max(0, Math.ceil((deadline - (Date.now() + (this.c.clockOffset?.() ?? 0))) / 1000)); this.cur && (this.cur.left = left); this.c.onTimer?.(left); if (this.cur?.timerEl) { this.cur.timerEl.textContent = `남은 시간 ${left}초`; this.cur.timerEl.classList.toggle('warn', left <= 5); } };
    tick(); this.timer = setInterval(tick, 500);
  }
  #panel(title, ...kids) {
    const timerEl = h('div.timer', this.ask?.deadline ? '' : null);
    const note = h('div.note', { role: 'alert' });
    const panel = h('div.ask-panel.dsb', { role: 'dialog', 'aria-label': title }, h('h3', title), ...kids, note, this.ask?.deadline ? timerEl : null);
    this.c.panelRoot.append(panel);
    Object.assign(this.cur, { panel, note, timerEl });
    return panel;
  }
  #say(msg, sound = true) {
    if (sound) this.c.beep();
    if (this.cur?.note) { this.cur.note.textContent = msg; clearTimeout(this.cur.noteT); this.cur.noteT = setTimeout(() => { if (this.cur?.note) this.cur.note.textContent = ''; }, 2500); }
  }
  #done(act) { this.c.send(act); this.hide(); }

  // ---- 공약 입력 (DGoal, 선거 모드) ----
  #election(d) {
    const useTerm = this.c.options.get('useTerm'); const nPlayerNum = this.c.getSnap().rule?.nPlayerNum ?? 5;
    const vg = (k) => d.validGoals?.find((v) => v.kiruda === k) ?? { min: 0, max: -1 };
    const valid = (k) => { const v = vg(k); return v.max >= v.min && v.max > 0; };
    let kiruda = d.goal?.kiruda ?? 0, min = d.goal?.minScore ?? 0;
    if (!valid(kiruda)) kiruda = SHAPE_ORDER.find(valid) ?? 0;
    const clamp = () => { const v = vg(kiruda); if (v.max >= v.min) min = Math.min(Math.max(min, v.min), v.max); };
    clamp();
    const kBtns = SHAPE_ORDER.map((k) => h('button.dsb-btn', { type: 'button', 'aria-label': SHAPE_NAMES[k], title: SHAPE_NAMES[k], onclick: () => { this.c.sound('beep'); kiruda = k; if (min < vg(k).min) min = vg(k).min; clamp(); refresh(); } }, h('img', { src: `./assets/ui/${KIRUDA_ICONS[k]}.png`, alt: '' }), useTerm ? TERM_SHAPE[k] : SHAPE_NAMES[k]));
    const val = h('div.val', { 'aria-live': 'polite' });
    const up = h('button.dsb-btn', { type: 'button', 'aria-label': '목표 점수 올리기', onclick: () => { this.c.sound('beep'); min++; clamp(); refresh(); } }, '△');
    const dn = h('button.dsb-btn', { type: 'button', 'aria-label': '목표 점수 내리기', onclick: () => { this.c.sound('beep'); min--; clamp(); refresh(); } }, '▽');
    const refresh = () => {
      const v = vg(kiruda);
      val.textContent = useTerm ? goalString(true, kiruda, min, nPlayerNum) : String(min);
      kBtns.forEach((b, i) => { b.classList.toggle('on', SHAPE_ORDER[i] === kiruda); b.classList.toggle('inval', !valid(SHAPE_ORDER[i])); });
      up.disabled = !(v.max >= v.min && min + 1 <= v.max); dn.disabled = !(v.max >= v.min && min - 1 >= v.min);
    };
    const pass = h('button.dsb-btn', { type: 'button', onclick: () => {
      if (d.canPass === false) return this.#say('선은 첫 턴에 반드시 출마하여야 합니다');
      this.#done({ kind: 'election', kiruda, minScore: 0 });
    } }, '포기');
    const go = h('button.dsb-btn.go', { type: 'button', onclick: () => {
      if (!valid(kiruda) || min < vg(kiruda).min || min > vg(kiruda).max) return this.#say('이 공약으로는 출마할 수 없습니다');
      this.#done({ kind: 'election', kiruda, minScore: min });
    } }, '출마 !!');
    const miss = d.canDealMiss ? h('button.dsb-btn', { type: 'button', style: { color: 'var(--dsb-strong2)' }, onclick: () => this.#done({ kind: 'election', kiruda, minScore: -1 }) }, '딜미스 !!') : null;
    const cur = d.goal && d.goal.minScore > 0 ? h('div.note', `현재 공약: ${goalString(useTerm, d.goal.kiruda, d.goal.minScore, nPlayerNum)}`) : null;
    this.#panel('공약을 정해 주세요', cur, h('div.row', kBtns), h('div.row', h('div.stepper', dn, val, up)), h('div.row', pass, miss, go));
    this.cur.panel.classList.add('bottom');
    refresh(); go.focus();
    this.cur.onEnter = () => go.click();
  }

  // ---- 당선 특권: 목표/기루다 수정 + 버릴 카드 선택 + 프렌드 선택 ----
  #privilege(d) {
    const snap = this.c.getSnap(); const rule = snap.rule; const useTerm = this.c.options.get('useTerm');
    const vg = (k) => d.validGoals?.find((v) => v.kiruda === k) ?? { min: 0, max: -1 };
    const valid = (k) => { const v = vg(k); return v.max >= v.min && v.max > 0; };
    let kiruda = snap.goal?.kiruda ?? 0, min = snap.goal?.minScore ?? rule.nMinScore;
    const dropCount = d.dropCount ?? (rule.nPlayerNum === 2 ? 1 : 3);
    const hand = d.hand ?? this.c.getHand();
    const sel = new Set(this.c.initialDrop?.().filter((x) => hand.includes(x)) ?? []);
    const clamp = () => { const v = vg(kiruda); if (v.max >= v.min) min = Math.min(Math.max(min, v.min), v.max); };
    clamp();
    const syncSel = () => { this.c.setSelection(new Set(sel)); this.#refreshCount?.(); };
    this.c.setPickable(true);
    this.c.onPick = (card) => { if (this.cur?.kind !== 'elected' || this.cur.step !== 1) return; if (sel.has(card)) sel.delete(card); else sel.add(card); this.c.sound('beep'); syncSel(); refresh(); };
    const kBtns = SHAPE_ORDER.map((k) => h('button.dsb-btn', { type: 'button', title: SHAPE_NAMES[k], onclick: () => {
      this.c.sound('beep');
      let m = snap.goal?.minScore ?? min; const v = vg(k);
      if (!(v.max >= v.min)) return;
      kiruda = k; min = Math.min(Math.max(m, v.min), v.max); refresh();
    } }, h('img', { src: `./assets/ui/${KIRUDA_ICONS[k]}.png`, alt: '' }), useTerm ? TERM_SHAPE[k] : SHAPE_NAMES[k]));
    const val = h('div.val');
    const up = h('button.dsb-btn', { type: 'button', onclick: () => { this.c.sound('beep'); min++; clamp(); refresh(); } }, '△');
    const dn = h('button.dsb-btn', { type: 'button', onclick: () => { this.c.sound('beep'); min--; clamp(); refresh(); } }, '▽');
    const cnt = h('span.strong2');
    const refresh = () => {
      const v = vg(kiruda);
      val.textContent = useTerm ? goalString(true, kiruda, min, rule.nPlayerNum) : String(min);
      kBtns.forEach((b, i) => { b.classList.toggle('on', SHAPE_ORDER[i] === kiruda); b.disabled = !valid(SHAPE_ORDER[i]); });
      up.disabled = !(min + 1 <= v.max); dn.disabled = !(min - 1 >= v.min);
      cnt.textContent = `선택한 카드 ${sel.size}/${dropCount}`;
    };
    this.#refreshCount = refresh;
    const confirm = h('button.dsb-btn.go', { type: 'button', onclick: () => {
      const v = vg(kiruda);
      if (!(min >= v.min && min <= v.max)) return this.#say('목표점수를 더 올려야 합니다');
      if (sel.size !== dropCount) return this.#say(dropCount === 1 ? '먼저, 버릴 카드 한 장을 선택하세요' : `먼저, 버릴 카드 ${['', '한', '두', '세'][dropCount] ?? dropCount} 장을 선택하세요`);
      if (!rule.bFriend || d.friendOptions?.allowed === false) return this.#done({ kind: 'elected', kiruda, minScore: min, friend: 0, drop: [...sel] });
      this.#friendStep(d, { kiruda, min, drop: [...sel], hand });
    } }, '확정');
    const pass = h('button.dsb-btn', { type: 'button', onclick: () => this.#say("'확정'을 누르세요") }, '포기');
    const intro = h('div.note', ['당선을 축하드립니다 !!', h('br'), `버리고 싶은 카드 ${dropCount === 1 ? '한' : '세'} 장을 선택한 다음, 아래쪽에 있는 '확정'을 클릭하세요`, h('br'), '지금 기루다와 목표 점수를 바꿀 수 있습니다']);
    this.#panel('당선 — 공약 확정', intro, h('div.row', kBtns), h('div.row', h('div.stepper', dn, val, up)), h('div.row', cnt), h('div.row', pass, confirm));
    this.cur.step = 1; this.cur.panel.classList.add('bottom');
    this.cur.onEnter = () => confirm.click();
    syncSel(); refresh(); confirm.focus();
  }
  #refreshCount = null;

  // ---- 프렌드 선택 (DFriend) ----
  #friendStep(d, { kiruda, min, drop, hand }) {
    const snap = this.c.getSnap(); const rule = snap.rule; const useTerm = this.c.options.get('useTerm');
    const fo = d.friendOptions ?? {};
    const held = new Set(hand); const excl = new Set([...(fo.excludedCards ?? []), ...hand, ...drop]);
    const ctx = { mighty: mightyFor(rule, kiruda), jokercall: jokercallFor(rule, kiruda), kiruda };
    const label = (c) => cardString(c, ctx, useTerm);
    this.cur.panel.remove(); this.c.setPickable(false); this.c.setSelection(new Set(drop)); this.cur.step = 2;
    const opts = [];
    const add = (id, text, friend, ok, why) => opts.push({ id, text, friend, ok, why });
    add('mighty', `${label(ctx.mighty)} 프렌드`, ctx.mighty, !excl.has(ctx.mighty), '이미 가지고 있거나 버린 카드입니다');
    if (rule.bJokerFriend && fo.joker !== false) add('joker', `${label(JOKER)} 프렌드`, JOKER, !excl.has(JOKER), '이미 가지고 있거나 버린 카드입니다');
    else add('joker', `${label(JOKER)} 프렌드`, JOKER, false, '프렌드로 부를수 없는 카드입니다');
    if (kiruda > 0) {
      add('ka', useTerm ? '기아 프렌드' : '기루다 A 프렌드', cardOf(kiruda, 1), !excl.has(cardOf(kiruda, 1)), '이미 가지고 있거나 버린 카드입니다');
      add('kk', useTerm ? '기카 프렌드' : '기루다 K 프렌드', cardOf(kiruda, 13), !excl.has(cardOf(kiruda, 13)), '이미 가지고 있거나 버린 카드입니다');
    }
    add('first', '초구 프렌드', 100, fo.firstTrick !== false, '프렌드로 부를수 없습니다');
    add('none', '노 프렌드', 0, fo.noFriend !== false, '프렌드로 부를수 없습니다');
    const rec = recommendFriend({ rule, kiruda, held, excluded: new Set(excl), jokerOk: rule.bJokerFriend && fo.joker !== false });
    const srvRec = typeof fo.recommended === 'number' ? fo.recommended : null;
    let chosen = opts.find((o) => o.friend === (srvRec ?? rec) && o.ok) ?? opts.find((o) => o.ok) ?? opts[0];
    let custom = null;       // 다른 카드
    const players = fo.players ?? snap.players.filter((p) => p.num >= 0 && p.id !== snap.master).map((p) => ({ num: p.num, id: p.id, name: p.name }));
    const btns = new Map();
    const choose = (o) => { this.c.sound('beep'); chosen = o; custom = null; refresh(); };
    const grid = h('div.friend-grid', opts.map((o) => { const b = h('button.dsb-btn', { type: 'button', title: o.ok ? '' : o.why, onclick: () => { if (!o.ok) return this.#say(o.why); choose(o); } }, o.text); btns.set(o.id, b); return b; }));
    const pls = h('div.friend-grid', players.map((p) => { const o = { id: `p${p.num}`, friend: -(p.num + 1), ok: true, text: `${p.name} 프렌드` }; const b = h('button.dsb-btn', { type: 'button', onclick: () => choose(o) }, o.text); btns.set(o.id, b); return b; }));
    // 다른 카드
    let tabShape = 1;
    const cardsBox = h('div.mini-cards');
    const tabs = h('div.shape-tabs', [1, 2, 3, 4].map((s) => h('button.dsb-btn', { type: 'button', dataset: { s }, onclick: () => { tabShape = s; drawCards(); } }, h('img', { src: `./assets/ui/${KIRUDA_ICONS[s]}.png`, alt: SHAPE_NAMES[s] }))));
    const drawCards = () => {
      tabs.querySelectorAll('button').forEach((b) => b.classList.toggle('on', +b.dataset.s === tabShape));
      cardsBox.replaceChildren(...Array.from({ length: 13 }, (_, i) => {
        const c = cardOf(tabShape, i + 1); const bad = excl.has(c);
        return h('button.mini-card', { type: 'button', disabled: false, class: `${bad ? 'bad' : ''} ${custom === c ? 'on' : ''}`, style: { backgroundImage: `url(./assets/cards/${String(c).padStart(2, '0')}.png)`, filter: bad ? 'brightness(.45)' : '' }, 'aria-label': label(c), title: bad ? '이미 가지고 있거나 버린 카드입니다' : label(c), onclick: () => { if (bad) return this.#say('이미 가지고 있거나 버린 카드입니다'); if (c === JOKER && !(rule.bJokerFriend && fo.joker !== false)) return this.#say('프렌드로 부를수 없는 카드입니다'); this.c.sound('beep'); custom = c; chosen = { id: 'card', friend: c, ok: true, text: `${label(c)} 프렌드` }; refresh(); } });
      }));
    };
    const summary = h('div.row.strong2');
    const refresh = () => {
      for (const [id, b] of btns) b.classList.toggle('on', chosen?.id === id);
      summary.textContent = `선택: ${chosen?.text ?? ''}`; drawCards();
    };
    const back = h('button.dsb-btn', { type: 'button', onclick: () => { this.cur.panel.remove(); this.#privilege(d); } }, '이전');
    const ok = h('button.dsb-btn.go', { type: 'button', onclick: () => { if (!chosen?.ok) return this.#say(chosen?.why ?? '프렌드를 선택하세요'); this.#done({ kind: 'elected', kiruda, minScore: min, friend: chosen.friend, drop }); } }, '확정');
    this.#panel('프렌드를 선택합니다', h('div.note', "원하는 '프렌드 카드'나 플레이어를 선택하고 여기를 클릭하세요"), grid, h('div.row', '다른 카드:'), tabs, cardsBox, players.length ? [h('div.row', '플레이어:'), pls] : null, summary, h('div.row', back, ok));
    refresh(); ok.focus();
    this.cur.onEnter = () => ok.click();
  }

  // ---- 6·7마 죽이기 (DKill) ----
  #kill(d) {
    const snap = this.c.getSnap(); const useTerm = this.c.options.get('useTerm');
    const hand = this.c.getHand(); const failed = new Set(d.failed ?? []); const hs = new Set(hand);
    const ctx = { mighty: snap.mighty, jokercall: snap.jokercall, kiruda: snap.goal?.kiruda ?? 0 };
    let pick = d.recommended || recommendKill({ kiruda: ctx.kiruda, hand, failed: [...failed] });
    let shape = shapeOf(pick) || 1;
    const big = h('div.row.strong2');
    const cardsBox = h('div.mini-cards');
    const tabs = h('div.shape-tabs', [1, 2, 3, 4].map((s) => h('button.dsb-btn', { type: 'button', dataset: { s }, onclick: () => { shape = s; draw(); } }, h('img', { src: `./assets/ui/${KIRUDA_ICONS[s]}.png`, alt: SHAPE_NAMES[s] }))));
    const draw = () => {
      tabs.querySelectorAll('button').forEach((b) => b.classList.toggle('on', +b.dataset.s === shape));
      big.textContent = `표적 카드: ${cardString(pick, ctx, useTerm)}`;
      cardsBox.replaceChildren(...Array.from({ length: 13 }, (_, i) => {
        const c = cardOf(shape, i + 1); const bad = hs.has(c) || failed.has(c);
        return h('button.mini-card', { type: 'button', class: `${c === pick ? 'on' : ''}${c === pick ? ' rec' : ''}`, style: { backgroundImage: `url(./assets/cards/${String(c).padStart(2, '0')}.png)`, filter: bad ? 'brightness(.45)' : '' }, 'aria-label': cardString(c, ctx, useTerm), title: hs.has(c) ? '내가 가진 카드입니다' : failed.has(c) ? '이미 실패한 카드입니다' : cardString(c, ctx, useTerm), onclick: () => { if (bad) return this.#say(hs.has(c) ? '내가 가진 카드입니다' : '이미 실패한 카드입니다'); this.c.sound('beep'); pick = c; draw(); } });
      }));
    };
    const ok = h('button.dsb-btn.go', { type: 'button', onclick: () => this.#done({ kind: 'kill', card: pick }) }, '탈락 시키기');
    const failList = failed.size ? h('div.note', `이미 실패한 카드: ${[...failed].map((c) => cardString(c, ctx, useTerm)).join(', ')}`) : null;
    this.#panel('한 후보를 탈락 시킵니다', h('div.note', ['원하는 표적 카드를 아래에서 선택하고', h('br'), '확정 버튼을 클릭하세요']), failList, tabs, cardsBox, big, h('div.row', ok));
    draw(); ok.focus(); this.cur.onEnter = () => ok.click();
  }

  // ---- 2마 카드 선택 (DSelect2MA) ----
  #select2ma(d) {
    const [shown, hidden] = d.cards ?? [0, 0];
    const mk = (c, sel, label) => h('button.pick', { type: 'button', 'aria-label': label, onclick: () => this.#done({ kind: 'select2ma', selecting: sel }) }, h('span.pc', { style: { backgroundImage: `url(./assets/cards/${c ? String(c).padStart(2, '0') : 'back' + (((this.c.options.get('backPicture') ?? 0) < 0 ? 0 : this.c.options.get('backPicture')) + 1)}.png)` } }));
    this.#panel('카드 고르기', h('div.note', ['보이는 카드와', h('br'), '숨겨진 카드중 하나를 선택하세요']), h('div.sel2', mk(shown, 0, `보이는 카드 ${this.c.cardText(shown)}`), mk(0, 1, '숨겨진 카드')));
    this.cur.panel.classList.add('bottom'); this.cur.panel.querySelector('button')?.focus();
  }

  // ---- 낼 카드 ----
  #turn(d) {
    this.c.setPlayable(new Set(d.playable ?? []));
    this.cur.playable = new Set(d.playable ?? []);
    this.c.onTurnPrompt?.(d);
  }
  /** 카드 클릭 처리. 반환: true 면 처리됨 */
  async clickCard(card, el) {
    if (this.cur?.kind === 'elected' && this.cur.step === 1) { this.c.onPick?.(card); return true; }
    if (this.cur?.kind !== 'turn' || this.cur.busy) return false;
    const d = this.ask; const snap = this.c.getSnap();
    if (!this.cur.playable.has(card)) { this.c.beep(); return true; }
    const useTerm = this.c.options.get('useTerm');
    const myId = this.c.myId();
    const isLead = snap.currentPlayer === myId && (snap.current?.length ?? 0) === 0;
    let effect = 0;
    const r = el?.getBoundingClientRect(), b = this.c.boardRect();
    const px = r ? r.left - b.left + r.width / 2 : b.width / 2, py = r ? r.top - b.top - 6 : b.height / 2;
    if (card === JOKER && isLead) {
      this.cur.busy = true;
      const labels = useTerm ? ['기루다컴 !', '삽컴 !', '다리컴 !', '트컴 !', '끌컴 !', '취소'] : ['기루다', '스페이드', '다이아몬드', '하트', '클로버', '취소'];
      const sel = await this.c.dsb.popMenu(labels, px, py - 190, '조커 무늬');
      if (this.cur) this.cur.busy = false; else return true;
      if (sel < 0 || sel === 5) return true;
      let shape = sel; if (sel === 0) { shape = snap.goal?.kiruda ?? 0; if (shape === 0) return true; }   // 노기루다는 취소
      effect = shape;
    } else if (card === snap.jokercall && isLead) {
      const can = d.jokercallAvailable ?? d.jokerCanCall ?? (!snap.jokerUsed && !(snap.turn === 0 && !snap.rule.bInitJokercallEffect));
      if (can) {
        this.cur.busy = true;
        const labels = useTerm ? ['쪼카컴 !', '쪼콜아님', '취소'] : ['조커 콜 !', '조커 콜 아님', '취소'];
        const sel = await this.c.dsb.popMenu(labels, px, py - 120, '조커콜');
        if (this.cur) this.cur.busy = false; else return true;
        if (sel < 0 || sel === 2) return true;
        effect = sel === 0 ? 1 : 0;
      }
    }
    this.#done({ kind: 'turn', card, effect });
    return true;
  }
  onEnter() { this.cur?.onEnter?.(); }
}
