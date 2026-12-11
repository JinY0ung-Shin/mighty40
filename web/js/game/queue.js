// 이벤트 큐 + 빨리감기 정책. 호스트는 애니메이션 완료를 기다리지 않으므로(PROTOCOL §3.3) 큐가 길어지면 속도를 올린다.

/** 대기 이벤트 수에 따른 속도 배율. 0 = 애니메이션 없이 즉시 적용 */
export function speedFactor(pending) {
  if (pending <= 3) return 1;
  if (pending <= 8) return 2;
  if (pending <= 16) return 4;
  return 0;
}

export class EventQueue {
  /**
   * @param {(ev:object, ctx:{factor:number, pending:number})=>Promise<void>|void} handler
   */
  constructor(handler) { this.handler = handler; this.items = []; this.running = false; this.paused = false; this.stopped = false; this.idle = Promise.resolve(); }
  get length() { return this.items.length; }
  push(ev) { this.items.push(ev); this.#kick(); }
  clear() { this.items.length = 0; }
  stop() { this.stopped = true; this.items.length = 0; }
  #kick() {
    if (this.running || this.stopped) return;
    this.running = true;
    this.idle = (async () => {
      await Promise.resolve();          // 같은 틱에 쌓인 이벤트를 모아서 처리(배율 계산 정확도)
      try {
        while (this.items.length && !this.stopped) {
          const pending = this.items.length - 1;
          const ev = this.items.shift();
          try { await this.handler(ev, { factor: speedFactor(pending), pending }); }
          catch (e) { console.error('[queue] 이벤트 처리 오류', ev?.ev, e); }
        }
      } finally { this.running = false; }
    })();
  }
}
