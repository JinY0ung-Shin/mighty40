// 닉네임 단위 전적/돈 저장 (메모리 + JSON 파일)
import fs from 'node:fs';
import path from 'node:path';

export const emptyRecord = () => ({ wm: 0, lm: 0, wf: 0, lf: 0, wa: 0, la: 0 });
const RK = ['wm', 'lm', 'wf', 'lf', 'wa', 'la'];

export function sanitizeRecord(r) {
  const o = emptyRecord();
  if (r && typeof r === 'object') for (const k of RK) {
    const v = r[k];
    if (Number.isFinite(v)) o[k] = Math.trunc(v);
  }
  return o;
}

export class Store {
  constructor(file) {
    this.file = file;
    this.map = new Map(); // nick -> {money, record}
    this.dirty = false;
    this.timer = null;
    if (file) this._load();
  }
  _load() {
    try {
      const j = JSON.parse(fs.readFileSync(this.file, 'utf8'));
      for (const [k, v] of Object.entries(j.players || {})) {
        this.map.set(k, { money: Number.isFinite(v.money) ? Math.trunc(v.money) : 0, record: sanitizeRecord(v.record) });
      }
    } catch { /* 없으면 새로 */ }
  }
  /** nick 의 값. 없으면 startMoney 로 새로 만들지 않고 임시값 반환 */
  get(nick, startMoney = 0) {
    const v = this.map.get(nick);
    return v ? { money: v.money, record: { ...v.record } } : { money: startMoney, record: emptyRecord() };
  }
  set(nick, money, record) {
    this.map.set(nick, { money: Math.trunc(money) || 0, record: sanitizeRecord(record) });
    this._schedule();
  }
  _schedule() {
    if (!this.file || this.timer) return;
    this.dirty = true;
    this.timer = setTimeout(() => { this.timer = null; this.flush(); }, 500);
    this.timer.unref();
  }
  flush() {
    if (!this.file || !this.dirty) return;
    this.dirty = false;
    try {
      fs.mkdirSync(path.dirname(this.file), { recursive: true });
      const tmp = this.file + '.tmp';
      fs.writeFileSync(tmp, JSON.stringify({ players: Object.fromEntries(this.map) }));
      fs.renameSync(tmp, this.file);
    } catch (e) { console.error('[store] 저장 실패', e.message); }
  }
}
