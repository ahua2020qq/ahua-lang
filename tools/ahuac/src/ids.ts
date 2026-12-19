// ULID minting (Crockford base32, 26 characters, uppercase). Only tools mint ids; LLMs use
// temporary labels. Ids within one process are strictly increasing, including within a millisecond.

import { randomBytes } from 'node:crypto';

export const ULID_PATTERN = /^[0-9A-HJKMNP-TV-Z]{26}$/;

const ALPHABET = '0123456789ABCDEFGHJKMNPQRSTVWXYZ';

let lastTime = -1;
let lastRandom = randomBytes(10);

export function isUlid(value: unknown): value is string {
  return typeof value === 'string' && ULID_PATTERN.test(value);
}

export function mintUlid(now: number = Date.now()): string {
  if (now < 0 || !Number.isSafeInteger(now)) throw new RangeError('timestamp must be a non-negative safe integer of milliseconds');
  if (now === lastTime) {
    // Carry-propagated increment of the 80-bit random part.
    for (let i = lastRandom.length - 1; i >= 0; i--) {
      const byte = lastRandom[i] ?? 0;
      if (byte === 0xff) {
        lastRandom[i] = 0;
      } else {
        lastRandom[i] = byte + 1;
        break;
      }
    }
  } else {
    lastRandom = randomBytes(10);
  }
  lastTime = now;

  // 48-bit timestamp as 10 base32 digits, then 80 random bits as 16 digits.
  let time = now;
  let timePart = '';
  for (let i = 9; i >= 0; i--) {
    timePart = ALPHABET.charAt(time % 32) + timePart;
    time = Math.floor(time / 32);
  }
  let random = BigInt(`0x${lastRandom.toString('hex')}`);
  let randomPart = '';
  for (let i = 15; i >= 0; i--) {
    randomPart = ALPHABET.charAt(Number(random & 31n)) + randomPart;
    random >>= 5n;
  }
  return timePart + randomPart;
}
