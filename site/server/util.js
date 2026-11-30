import { createHash, createHmac, randomBytes } from 'node:crypto';

export const now = () => Date.now();

export const sha256 = input => createHash('sha256').update(input).digest('hex');
export const sha256Buf = buf => createHash('sha256').update(buf).digest('hex');
export const sha256Base64url = input => createHash('sha256').update(input).digest('base64url');
export const hmac = (key, input) => createHmac('sha256', key).update(input).digest('hex');

const ALPHABET = '0123456789abcdefghjkmnpqrstvwxyz';
export function randomId(len = 10) {
  const bytes = randomBytes(len);
  let out = '';
  for (let i = 0; i < len; i++) out += ALPHABET[bytes[i] & 31];
  return out;
}

export const randomToken = (bytes = 32) => randomBytes(bytes).toString('base64url');

export function cleanLine(v, max = 120) {
  return String(v ?? '')
    .replace(/[\u0000-\u001f\u007f\u200b-\u200f\u202a-\u202e\u2066-\u2069]/g, ' ')
    .replace(/\s+/g, ' ')
    .trim()
    .slice(0, max);
}

export class HttpError extends Error {
  constructor(status, code, message, extra = {}) {
    super(message);
    this.status = status;
    this.code = code;
    this.extra = extra;
  }
}

export function fail(status, code, message, extra) {
  throw new HttpError(status, code, message, extra);
}

export function createLimiter() {
  const buckets = new Map();
  return {
    hit(key, max, windowMs) {
      const t = now();
      let b = buckets.get(key);
      if (!b || b.resetAt <= t) {
        b = { count: 0, resetAt: t + windowMs };
        buckets.set(key, b);
      }
      b.count++;
      if (b.count > max) fail(429, 'rate-limit', '操作太频繁了，请稍后再试');
      if (buckets.size > 10_000) {
        for (const [k, v] of buckets) if (v.resetAt <= t) buckets.delete(k);
      }
    },
  };
}
