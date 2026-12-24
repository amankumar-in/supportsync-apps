// A zip file that opens only with a password: AES-256 in the form that WinZip, 7-Zip, Keka and The Unarchiver read (WinZip AE-2, https://www.winzip.com/en/support/aes-encryption/).
// The password is not kept: whoever loses it downloads the file again.
import { createCipheriv, createHmac, pbkdf2Sync, randomBytes, timingSafeEqual } from 'node:crypto';
import { badRequest } from '../../lib/errors.js';

const SALT = 16; const KEY = 32; const ROUNDS = 1000; const EXTRA = Buffer.from([0x01, 0x99, 0x07, 0x00, 0x02, 0x00, 0x41, 0x45, 0x03, 0x00, 0x00]); // AE-2, AES-256, stored
function keysOf(password: string, salt: Buffer) { const all = pbkdf2Sync(Buffer.from(password, 'utf8'), salt, ROUNDS, KEY * 2 + 2, 'sha1'); return { cipher: all.subarray(0, KEY), mac: all.subarray(KEY, KEY * 2), check: all.subarray(KEY * 2) }; }
/** AES in counter mode, with the counter in little-endian order from 1, as the format asks. Node counts in the other order, so the key stream is made block by block. */
function stream(key: Buffer, data: Buffer): Buffer {
  const out = Buffer.allocUnsafe(data.length); const STEP = 1 << 20; let block = 1;
  for (let at = 0; at < data.length; at += STEP) {
    const part = data.subarray(at, at + STEP); const counters = Buffer.alloc(Math.ceil(part.length / 16) * 16); for (let i = 0; i < counters.length; i += 16) counters.writeUInt32LE(block++, i);
    const ecb = createCipheriv('aes-256-ecb', key, null).setAutoPadding(false); const pad = Buffer.concat([ecb.update(counters), ecb.final()]); for (let i = 0; i < part.length; i += 1) out[at + i] = part[i]! ^ pad[i]!;
  }
  return out;
}

/** One file inside a zip that asks for the password. */
export function lockedZip(entry: { name: string; data: Buffer }, password: string, at: Date): Buffer {
  const salt = randomBytes(SALT); const keys = keysOf(password, salt); const sealed = stream(keys.cipher, entry.data); const mac = createHmac('sha1', keys.mac).update(sealed).digest().subarray(0, 10);
  const body = Buffer.concat([salt, keys.check, sealed, mac]); const name = Buffer.from(entry.name, 'utf8');
  const time = (at.getHours() << 11) | (at.getMinutes() << 5) | (at.getSeconds() >> 1); const day = ((Math.max(1980, at.getFullYear()) - 1980) << 9) | ((at.getMonth() + 1) << 5) | at.getDate();
  const facts = (b: Buffer, i: number) => { b.writeUInt16LE(51, i); b.writeUInt16LE(0x0801, i + 2); b.writeUInt16LE(99, i + 4); b.writeUInt16LE(time, i + 6); b.writeUInt16LE(day, i + 8); b.writeUInt32LE(0, i + 10); b.writeUInt32LE(body.length, i + 14); b.writeUInt32LE(entry.data.length, i + 18); b.writeUInt16LE(name.length, i + 22); b.writeUInt16LE(EXTRA.length, i + 24); };
  const local = Buffer.alloc(30); local.writeUInt32LE(0x04034b50, 0); facts(local, 4);
  const head = Buffer.alloc(46); head.writeUInt32LE(0x02014b50, 0); head.writeUInt16LE(51, 4); facts(head, 6); const start = local.length + name.length + EXTRA.length + body.length;
  const end = Buffer.alloc(22); end.writeUInt32LE(0x06054b50, 0); end.writeUInt16LE(1, 8); end.writeUInt16LE(1, 10); end.writeUInt32LE(head.length + name.length + EXTRA.length, 12); end.writeUInt32LE(start, 16);
  return Buffer.concat([local, name, EXTRA, body, head, name, EXTRA, end]);
}
/** Opens what lockedZip made. */
export function openLockedZip(zip: Buffer, password: string): { name: string; data: Buffer } {
  const n = zip.readUInt16LE(26); const start = 30 + n + zip.readUInt16LE(28); const body = zip.subarray(start, start + zip.readUInt32LE(18)); const keys = keysOf(password, body.subarray(0, SALT));
  if (!timingSafeEqual(keys.check, body.subarray(SALT, SALT + 2))) throw badRequest('This password does not open the file.');
  const sealed = body.subarray(SALT + 2, body.length - 10); if (!timingSafeEqual(createHmac('sha1', keys.mac).update(sealed).digest().subarray(0, 10), body.subarray(body.length - 10))) throw badRequest('The file is damaged, or the password is wrong.');
  return { name: zip.subarray(30, 30 + n).toString('utf8'), data: stream(keys.cipher, sealed) };
}
