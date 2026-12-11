// mighty_host 자식 프로세스 래퍼 (stdin/stdout JSON-lines)
import { spawn } from 'node:child_process';
import { createInterface } from 'node:readline';
import { EventEmitter } from 'node:events';

export class HostProcess extends EventEmitter {
  /** @param {string} bin 실행 파일(또는 node 스크립트면 .js) */
  constructor(bin, label = 'host') {
    super();
    this.label = label;
    this.nextId = 1;
    this.waiters = new Map(); // id -> {resolve, reject, timer}
    this.exited = false;
    this.stopping = false;
    const isJs = bin.endsWith('.js') || bin.endsWith('.mjs');
    const cmd = isJs ? process.execPath : bin;
    const args = isJs ? [bin] : [];
    this.proc = spawn(cmd, args, { stdio: ['pipe', 'pipe', 'pipe'] });
    this.proc.on('error', (e) => this._onExit(null, null, e));
    this.proc.on('exit', (code, sig) => this._onExit(code, sig));
    this.proc.stdin.on('error', () => {});
    createInterface({ input: this.proc.stdout }).on('line', (line) => this._onLine(line));
    createInterface({ input: this.proc.stderr }).on('line', (l) => {
      if (process.env.MIGHTY_HOST_LOG) console.error(`[${this.label}] ${l}`);
    });
  }

  _onLine(line) {
    line = line.trim();
    if (!line) return;
    let msg;
    try { msg = JSON.parse(line); } catch { return; }
    if (msg && msg.re !== undefined) {
      const w = this.waiters.get(msg.re);
      if (w) {
        this.waiters.delete(msg.re);
        clearTimeout(w.timer);
        if (msg.ok === false) w.reject(new Error(msg.error || 'host error'));
        else w.resolve(msg);
      }
      return;
    }
    this.emit('msg', msg);
  }

  _onExit(code, sig, err) {
    if (this.exited) return;
    this.exited = true;
    for (const [, w] of this.waiters) { clearTimeout(w.timer); w.reject(new Error('host exited')); }
    this.waiters.clear();
    this.emit('exit', { code, sig, err, expected: this.stopping });
  }

  send(cmd) {
    if (this.exited) return false;
    try { this.proc.stdin.write(JSON.stringify(cmd) + '\n'); return true; } catch { return false; }
  }

  /** id 를 달아 응답을 기다리는 정적 명령 */
  request(cmd, timeoutMs = 5000) {
    return new Promise((resolve, reject) => {
      if (this.exited) return reject(new Error('host exited'));
      const id = this.nextId++;
      const timer = setTimeout(() => { this.waiters.delete(id); reject(new Error('host timeout')); }, timeoutMs);
      this.waiters.set(id, { resolve, reject, timer });
      if (!this.send({ ...cmd, id })) { clearTimeout(timer); this.waiters.delete(id); reject(new Error('host write failed')); }
    });
  }

  /** 정상 종료 요청 후 일정 시간 안에 안 죽으면 강제 종료 */
  stop(graceMs = 1500) {
    if (this.exited) return;
    this.stopping = true;
    this.send({ cmd: 'stop' });
    try { this.proc.stdin.end(); } catch {}
    const t = setTimeout(() => { try { this.proc.kill('SIGKILL'); } catch {} }, graceMs);
    t.unref();
  }

  kill() {
    this.stopping = true;
    try { this.proc.kill('SIGKILL'); } catch {}
  }
}
