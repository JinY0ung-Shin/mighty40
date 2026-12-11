import { Transport } from './transport.js';

/** 온라인 WebSocket 전송. url 생략 시 현재 호스트의 /ws */
export class WsTransport extends Transport {
  constructor(url) {
    super();
    this.url = url ?? WsTransport.defaultUrl();
    this.ws = null;
  }
  static defaultUrl() {
    const l = globalThis.location;
    const q = new URLSearchParams(l.search).get('ws');
    if (q) return q;
    return `${l.protocol === 'https:' ? 'wss' : 'ws'}://${l.host}/ws`;
  }
  get kind() { return 'ws'; }
  connect() {
    const ws = (this.ws = new WebSocket(this.url));
    ws.onopen = () => this.onopen?.();
    ws.onmessage = (e) => {
      let m; try { m = JSON.parse(e.data); } catch { return; }
      this.onmessage?.(m);
    };
    ws.onclose = (e) => { if (this.ws === ws) this.onclose?.({ code: e.code, reason: e.reason }); };
    ws.onerror = () => {};
  }
  send(msg) {
    if (!this.ws || this.ws.readyState !== 1) throw new Error('not connected');
    this.ws.send(JSON.stringify(msg));
  }
  get isOpen() { return this.ws?.readyState === 1; }
  close() { const w = this.ws; this.ws = null; try { w?.close(); } catch { /* */ } }
}
