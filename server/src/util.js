import crypto from 'node:crypto';

/** 토큰 버킷 */
export class Bucket {
  constructor(capacity, perSec) { this.cap = capacity; this.rate = perSec; this.tokens = capacity; this.last = Date.now(); }
  take(n = 1) {
    const now = Date.now();
    this.tokens = Math.min(this.cap, this.tokens + ((now - this.last) / 1000) * this.rate);
    this.last = now;
    if (this.tokens >= n) { this.tokens -= n; return true; }
    return false;
  }
}

export class GwError extends Error {
  constructor(code, msg) { super(msg || code); this.code = code; }
}

export const newToken = () => crypto.randomBytes(24).toString('hex');
const sha = (s) => crypto.createHash('sha256').update(String(s)).digest();
export const passEq = (a, b) => crypto.timingSafeEqual(sha(a), sha(b));

// eslint-disable-next-line no-control-regex
const CTRL = /[\u0000-\u001f\u007f-\u009f\u2028\u2029\u200b-\u200f\u202a-\u202e\u2066-\u2069]/g;
/** 제어문자/방향 제어문자를 제거하고 앞뒤 공백 정리 */
export const cleanText = (s) => String(s).replace(CTRL, '').trim();

/** 간이 스키마: {필드: {type:'str'|'int'|'num'|'bool'|'obj'|'arr', min,max, opt, oneOf}} */
export function validate(msg, schema) {
  for (const [k, sp] of Object.entries(schema)) {
    const v = msg[k];
    if (v === undefined || v === null) {
      if (sp.opt) continue;
      throw new GwError('BAD_ARG', `필수 필드 누락: ${k}`);
    }
    switch (sp.type) {
      case 'str':
        if (typeof v !== 'string') throw new GwError('BAD_ARG', `${k}: 문자열이어야 합니다`);
        if (sp.max !== undefined && v.length > sp.max) throw new GwError('BAD_ARG', `${k}: 너무 깁니다`);
        if (sp.min !== undefined && v.length < sp.min) throw new GwError('BAD_ARG', `${k}: 너무 짧습니다`);
        break;
      case 'int':
        if (!Number.isInteger(v)) throw new GwError('BAD_ARG', `${k}: 정수여야 합니다`);
        if ((sp.min !== undefined && v < sp.min) || (sp.max !== undefined && v > sp.max)) throw new GwError('BAD_ARG', `${k}: 범위 초과`);
        break;
      case 'bool':
        if (typeof v !== 'boolean') throw new GwError('BAD_ARG', `${k}: boolean 이어야 합니다`);
        break;
      case 'obj':
        if (typeof v !== 'object' || Array.isArray(v)) throw new GwError('BAD_ARG', `${k}: 객체여야 합니다`);
        break;
      case 'arr':
        if (!Array.isArray(v) || (sp.max !== undefined && v.length > sp.max)) throw new GwError('BAD_ARG', `${k}: 배열이어야 합니다`);
        break;
    }
    if (sp.oneOf && !sp.oneOf.includes(v)) throw new GwError('BAD_ARG', `${k}: 허용되지 않는 값`);
  }
}
