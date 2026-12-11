// 소리 재생. 원본 PlaySound(IDW_*, bStop) 대응: bStop=true 면 재생 중인 소리를 끊고 재생, false 면 재생 중이면 무시(SND_NOSTOP).
const FILES = {
  begin: 'begin', notify: 'notify', score: 'score', mighty: 'mighty', suffle: 'suffle', win: 'win',
  joker: 'joker', jokercall: 'jokercall', killedJoker: 'killed_joker', kiruda: 'kiruda', card: 'card',
  getcard: 'getcard', lose: 'lose', beep: 'beep', goal: 'goal', chulk: 'chulk', giveup: 'giveup',
  cardset: 'cardset', cardsetup: 'cardset',
};

export class Sound {
  constructor(options, base = './assets/sounds/') {
    this.options = options; this.base = base; this.cache = new Map(); this.current = null;
  }
  #audio(name) {
    let a = this.cache.get(name);
    if (!a) { a = new Audio(`${this.base}${FILES[name]}.wav`); a.preload = 'auto'; this.cache.set(name, a); }
    return a;
  }
  preload() { if (typeof Audio === 'undefined') return; for (const k of Object.keys(FILES)) this.#audio(k); }
  play(name, stop = false) {
    if (!this.options.get('useSound') || !FILES[name] || typeof Audio === 'undefined') return;
    if (this.current && !this.current.paused && !this.current.ended) {
      if (!stop) return;               // SND_NOSTOP
      try { this.current.pause(); } catch { /* */ }
    }
    const a = this.#audio(name);
    try { a.currentTime = 0; a.volume = this.options.get('volume'); const p = a.play(); p?.catch?.(() => {}); this.current = a; } catch { /* 자동재생 차단 */ }
  }
  /** 사용자 제스처 후 호출해서 브라우저 오디오 잠금을 푼다 */
  unlock() { this.preload(); }
}
