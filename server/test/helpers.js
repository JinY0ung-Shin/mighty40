import os from 'node:os';
import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import WebSocket from 'ws';
import { startServer } from '../src/index.js';

const here = path.dirname(fileURLToPath(import.meta.url));
export const MOCK = path.join(here, 'mock_host.js');

export async function boot(opts = {}) {
  process.env.MOCK_DELAY = String(opts.delay ?? 5);
  if (opts.rounds) process.env.MOCK_ROUNDS = String(opts.rounds);
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'mighty-gw-'));
  const web = path.join(dir, 'web');
  fs.mkdirSync(web);
  fs.writeFileSync(path.join(web, 'index.html'), '<!doctype html><title>spa</title>');
  fs.writeFileSync(path.join(web, 'app.js'), 'console.log(1)');
  fs.writeFileSync(path.join(dir, 'secret.txt'), 'secret');
  const s = await startServer({
    port: 0, bindHost: '127.0.0.1', hostBin: MOCK, webDir: web, dataFile: path.join(dir, 'players.json'),
    disconnectAiMs: 150, sessionTtlMs: 5000, idleTtlMs: 300, ...opts.cfg,
  });
  s.url = `ws://127.0.0.1:${s.port}/ws`;
  s.http = `http://127.0.0.1:${s.port}`;
  s.dir = dir;
  return s;
}

export class Client {
  constructor(url) {
    this.url = url;
    this.msgs = [];
    this.waiters = [];
    this.auto = null; // {cont:true}
    this.closed = false;
    this.rid = 1;
  }
  connect() {
    return new Promise((resolve, reject) => {
      this.ws = new WebSocket(this.url);
      this.ws.on('open', () => resolve(this));
      this.ws.on('error', reject);
      this.ws.on('close', (code) => { this.closed = true; this.closeCode = code; this._check(); });
      this.ws.on('message', (d) => {
        const m = JSON.parse(d.toString());
        this.msgs.push(m);
        if (this.auto && m.t === 'g' && m.ev === 'ask') this._autoAct(m.d);
        this._check();
      });
    });
  }
  _autoAct(d) {
    if (d.kind === 'turn') this.send({ t: 'act', kind: 'turn', card: d.playable[0], effect: 0 });
    else if (d.kind === 'election') this.send({ t: 'act', kind: 'election', kiruda: 0, minScore: 0 });
    else if (d.kind === 'continue') this.send({ t: 'act', kind: 'continue', cont: !!this.auto.cont });
  }
  send(m) { this.ws.send(JSON.stringify(m)); }
  raw(s) { this.ws.send(s); }
  async hello(nick, token) {
    this.send({ t: 'hello', nick, token });
    return this.wait((m) => m.t === 'welcome' || m.t === 'error');
  }
  _check() {
    for (const w of [...this.waiters]) {
      const hit = this.msgs.findIndex((m, i) => i >= w.from && w.pred(m));
      if (hit >= 0) { this.waiters.splice(this.waiters.indexOf(w), 1); clearTimeout(w.t); w.resolve(this.msgs[hit]); }
      else if (this.closed && w.closeOk) { this.waiters.splice(this.waiters.indexOf(w), 1); clearTimeout(w.t); w.resolve(null); }
    }
  }
  /** 지금까지 받은 메시지 + 앞으로 올 메시지 중 pred 만족하는 첫 것 */
  wait(pred, ms = 4000, { fromNow = false, closeOk = false } = {}) {
    return new Promise((resolve, reject) => {
      const w = { pred, resolve, from: fromNow ? this.msgs.length : 0, closeOk };
      w.t = setTimeout(() => {
        this.waiters.splice(this.waiters.indexOf(w), 1);
        reject(new Error('timeout waiting; last msgs: ' + JSON.stringify(this.msgs.slice(-4)).slice(0, 600)));
      }, ms);
      this.waiters.push(w);
      this._check();
    });
  }
  waitNew(pred, ms) { return this.wait(pred, ms, { fromNow: true }); }
  /** 요청-응답 (rid) */
  async req(m, ms) {
    const rid = this.rid++;
    this.send({ ...m, rid });
    return this.wait((x) => x.rid === rid, ms, { fromNow: true });
  }
  mark() { this.msgs.length = 0; }
  of(pred) { return this.msgs.filter(pred); }
  close() { try { this.ws.close(); } catch {} }
  waitClosed(ms = 3000) { return this.wait(() => false, ms, { closeOk: true }); }
}

export async function login(s, nick) {
  const c = await new Client(s.url).connect();
  const w = await c.hello(nick);
  if (w.t !== 'welcome') throw new Error('login failed ' + JSON.stringify(w));
  c.welcome = w;
  return c;
}

export const sleep = (ms) => new Promise((r) => setTimeout(r, ms));
export const roomState = (c) => c.wait((m) => m.t === 'room.state');
export const lastState = (c) => [...c.msgs].reverse().find((m) => m.t === 'room.state');
