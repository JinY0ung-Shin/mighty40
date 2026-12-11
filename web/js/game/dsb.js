// DSB(음영 상자) 계열: 짧은 알림(DShortMessage), 공약 말풍선, 당선/선거 결과 공지(DMasterDecl),
// 죽이기 선언(DDeadDecl), 채팅 말풍선(DSay), 팝업 선택 메뉴(DSelect).
import { h } from '../util/dom.js';
import { KIRUDA_ICONS } from './cards.js';

export class DsbLayer {
  constructor(el, scene) {
    this.el = el; this.scene = scene;
    this.goalBySlot = new Map(); this.sayBySlot = new Map(); this.election = null; this.masterGoal = null;
    this.timers = new Set();
  }
  #later(fn, ms) { const t = setTimeout(() => { this.timers.delete(t); fn(); }, ms); this.timers.add(t); return t; }
  clearAll() { for (const t of this.timers) clearTimeout(t); this.timers.clear(); this.el.replaceChildren(); this.goalBySlot.clear(); this.sayBySlot.clear(); this.election = null; this.masterGoal = null; }

  /** 슬롯 위치 근처의 점 (보드 좌표) */
  anchor(slot) {
    const { W, H } = this.scene.size; if (slot == null || slot < 0) return { x: W / 2, y: H / 2 };
    const C = this.scene.seatAnchor(slot); const O = { x: W / 2, y: H / 2 };
    const k = slot === 0 ? 0.72 : 0.66;
    return { x: O.x + (C.x - O.x) * k, y: O.y + (C.y - O.y) * k };
  }
  #place(el, slot, dy = 0) {
    const p = this.anchor(slot);
    el.style.left = `${p.x}px`; el.style.top = `${p.y + dy}px`; el.style.transform = 'translate(-50%,-50%)';
  }
  #remove(el, fade = true) {
    if (!el || !el.isConnected) return;
    if (!fade) return el.remove();
    el.classList.add('fading'); this.#later(() => el.remove(), 420);
  }

  /** DShortMessage. icon: 'spade'… 또는 'stop' (assets/ui), timeout<0 이면 유지 */
  shortMessage({ text, icon, slot = null, timeout = 1800, cls = '' }) {
    const el = h('div.dsb.msg' + (cls ? '.' + cls : ''), icon ? h('img', { src: `./assets/ui/${icon}.png`, alt: '' }) : null, h('span', text));
    el.setAttribute('role', 'status');
    this.#place(el, slot); this.el.append(el);
    if (timeout >= 0) this.#later(() => this.#remove(el), timeout);
    return el;
  }
  /** 선거 DSB(하나만 유지: SetElectionDSB) */
  setElection(el, { timeout = -1 } = {}) {
    if (this.election && this.election !== el) this.#remove(this.election, false);
    this.election = el;
    if (el) { if (!el.isConnected) this.el.append(el); if (timeout >= 0) this.#later(() => { if (this.election === el) { this.#remove(el); this.election = null; } }, timeout); }
  }
  /** 출마/포기/딜 미스 말풍선 (FloatGoalDSB) */
  floatGoal(slot, { kind, text, icon, timeout = -1 }) {
    this.goalBySlot.get(slot)?.remove();
    const el = this.shortMessage({ text, icon, slot, timeout, cls: 'goal' });
    this.goalBySlot.set(slot, el);
    if (kind === 'bid') {
      if (this.masterGoal && this.masterGoal !== el) this.#fadeOutGoal(this.masterGoal, 1500);
      this.masterGoal = el;
    }
    return el;
  }
  #fadeOutGoal(el, ms) { this.#later(() => this.#remove(el), ms); }
  clearGoals() { for (const el of this.goalBySlot.values()) el.remove(); this.goalBySlot.clear(); this.masterGoal = null; }

  /** 채팅 말풍선 (DSay): 시간은 옵션 chatDSBTimeOut*2 초 */
  say(slot, name, text, seconds) {
    this.sayBySlot.get(slot)?.remove();
    const el = h('div.dsb.say', h('b', `${name}: `), h('span', text));
    const p = this.anchor(slot); el.style.left = `${p.x}px`; el.style.top = `${p.y - 28}px`; el.style.transform = 'translate(-50%,-100%)';
    this.el.append(el); this.sayBySlot.set(slot, el);
    this.#later(() => { this.#remove(el); if (this.sayBySlot.get(slot) === el) this.sayBySlot.delete(slot); }, seconds * 1000);
  }

  /** DMasterDecl */
  masterDecl({ temp, human, title, goalText, kirudaIcon, lines = [], friendText, timeout = -1 }) {
    const el = h('div.dsb.master', { role: 'status' },
      h('h3', title),
      goalText ? h('div.goal', kirudaIcon ? h('img', { src: `./assets/ui/${kirudaIcon}.png`, alt: '' }) : null, h('span', goalText)) : null,
      friendText ? h('p.strong1', friendText) : null,
      ...lines.map((l) => h('p', l)));
    el.style.left = '50%'; el.style.top = '38%'; el.style.transform = 'translate(-50%,-50%)';
    this.setElection(el, { timeout });
    return el;
  }
  /** DDeadDecl: 6·7마 죽이기 선언 / 실패 */
  deadDecl({ masterName, cardLabel, failed, timeout = -1 }) {
    const el = h('div.dsb.master', { role: 'status' },
      h('h3', `${masterName} 님의 선언`),
      h('p', failed ? ['그러나 해당 카드를 가진', h('br'), '플레이어가 없습니다', h('br'), '다시 카드를 선택합니다'] : ['다음의 카드를 가진', h('br'), '플레이어를 탈락시킵니다 !!']),
      h('div.goal', cardLabel));
    el.style.left = '50%'; el.style.top = '38%'; el.style.transform = 'translate(-50%,-50%)';
    this.setElection(el, { timeout });
    return el;
  }

  /** 팝업 선택(DSelect): 항목 배열 -> Promise<index|-1> */
  popMenu(labels, x, y, title) {
    return new Promise((resolve) => {
      const { W, H } = this.scene.size;
      const done = (i) => { el.remove(); document.removeEventListener('keydown', onKey, true); document.removeEventListener('pointerdown', onOut, true); resolve(i); };
      const el = h('div.dsb.pop-menu', { role: 'menu', 'aria-label': title ?? '선택' },
        title ? h('b', title) : null,
        labels.map((l, i) => h('button.dsb-btn', { type: 'button', role: 'menuitem', onclick: () => done(i) }, l)));
      this.el.append(el);
      const r = el.getBoundingClientRect();
      el.style.left = `${Math.max(4, Math.min(W - r.width - 4, x))}px`; el.style.top = `${Math.max(4, Math.min(H - r.height - 4, y))}px`;
      const onKey = (e) => { if (e.key === 'Escape') { e.stopPropagation(); done(-1); } };
      const onOut = (e) => { if (!el.contains(e.target)) done(-1); };
      document.addEventListener('keydown', onKey, true); setTimeout(() => document.addEventListener('pointerdown', onOut, true), 0);
      el.querySelector('button')?.focus();
    });
  }

  iconOfKiruda(k) { return KIRUDA_ICONS[k] ?? 'nokiruda'; }
}
