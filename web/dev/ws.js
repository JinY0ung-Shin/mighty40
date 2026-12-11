// RFC6455 최소 구현 (서버측): 핸드셰이크, 텍스트 프레임, ping/pong/close. 의존성 0.
import { createHash } from 'node:crypto';
import { EventEmitter } from 'node:events';

const GUID = '258EAFA5-E914-47DA-95CA-C5AB0DC85B11';

export class WsConn extends EventEmitter {
  constructor(socket) {
    super();
    this.socket = socket; this.buf = Buffer.alloc(0); this.frag = null; this.closed = false;
    socket.on('data', (d) => { this.buf = Buffer.concat([this.buf, d]); this.#parse(); });
    socket.on('close', () => this.#fin(1006));
    socket.on('error', () => this.#fin(1006));
  }
  #fin(code) { if (this.closed) return; this.closed = true; this.emit('close', code); }
  #parse() {
    for (;;) {
      const b = this.buf; if (b.length < 2) return;
      const fin = !!(b[0] & 0x80), op = b[0] & 0x0f, masked = !!(b[1] & 0x80);
      let len = b[1] & 0x7f, off = 2;
      if (len === 126) { if (b.length < 4) return; len = b.readUInt16BE(2); off = 4; }
      else if (len === 127) { if (b.length < 10) return; len = Number(b.readBigUInt64BE(2)); off = 10; }
      const need = off + (masked ? 4 : 0) + len;
      if (b.length < need) return;
      let payload = b.subarray(off + (masked ? 4 : 0), need);
      if (masked) { const m = b.subarray(off, off + 4); payload = Buffer.from(payload.map((x, i) => x ^ m[i & 3])); }
      this.buf = b.subarray(need);
      if (op === 0x8) { this.close(1000); this.#fin(1000); return; }
      if (op === 0x9) { this.#frame(0xA, payload); continue; }
      if (op === 0xA) continue;
      if (op === 0x1 || op === 0x2) this.frag = { op, parts: [payload] };
      else if (op === 0x0 && this.frag) this.frag.parts.push(payload);
      if (fin && this.frag) {
        const data = Buffer.concat(this.frag.parts); const o = this.frag.op; this.frag = null;
        if (o === 0x1) this.emit('message', data.toString('utf8'));
      }
    }
  }
  #frame(op, payload) {
    if (this.closed && op !== 0x8) return;
    const n = payload.length; let head;
    if (n < 126) head = Buffer.from([0x80 | op, n]);
    else if (n < 65536) { head = Buffer.alloc(4); head[0] = 0x80 | op; head[1] = 126; head.writeUInt16BE(n, 2); }
    else { head = Buffer.alloc(10); head[0] = 0x80 | op; head[1] = 127; head.writeBigUInt64BE(BigInt(n), 2); }
    try { this.socket.write(Buffer.concat([head, payload])); } catch { /* */ }
  }
  send(text) { this.#frame(0x1, Buffer.from(text, 'utf8')); }
  close(code = 1000) {
    if (this.closed) return;
    const p = Buffer.alloc(2); p.writeUInt16BE(code); this.#frame(0x8, p);
    setTimeout(() => this.socket.end(), 20);
  }
}

/** http 'upgrade' 핸들러에서 호출. 성공하면 WsConn 반환 */
export function acceptUpgrade(req, socket) {
  const key = req.headers['sec-websocket-key'];
  if (!key || (req.headers.upgrade || '').toLowerCase() !== 'websocket') { socket.destroy(); return null; }
  const acc = createHash('sha1').update(key + GUID).digest('base64');
  socket.write(`HTTP/1.1 101 Switching Protocols\r\nUpgrade: websocket\r\nConnection: Upgrade\r\nSec-WebSocket-Accept: ${acc}\r\n\r\n`);
  return new WsConn(socket);
}
