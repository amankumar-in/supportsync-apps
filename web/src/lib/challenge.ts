// The sum a public page works out before it may send (api/src/lib/challenge.ts): proof that a browser is there and not a script that sends by the thousand.
// Written here because the browser's own SHA-256 is missing when an agency's website, which shows our page inside its own, is not on https.
export interface Challenge { salt: string; bits: number; expires: number; seal: string }

/** The round constants and start values: the first 32 bits of the roots of the first primes (FIPS 180-4). */
const { K, H } = (() => {
  const primes: number[] = []; for (let n = 2; primes.length < 64; n++) if (primes.every((p) => n % p)) primes.push(n);
  const part = (x: number) => ((x - Math.floor(x)) * 2 ** 32) | 0;
  return { K: primes.map((p) => part(Math.cbrt(p))), H: primes.slice(0, 8).map((p) => part(Math.sqrt(p))) };
})();
const W = new Int32Array(64);
/** The first 32 bits of SHA-256 of a short text (up to 55 letters, one block). */
export function firstBits(text: string): number {
  W.fill(0); for (let i = 0; i < text.length; i++) W[i >> 2]! |= text.charCodeAt(i) << (24 - (i % 4) * 8);
  W[text.length >> 2]! |= 0x80 << (24 - (text.length % 4) * 8); W[15] = text.length * 8;
  for (let i = 16; i < 64; i++) {
    const a = W[i - 15]!; const b = W[i - 2]!;
    W[i] = (W[i - 16]! + ((a >>> 7 | a << 25) ^ (a >>> 18 | a << 14) ^ a >>> 3) + W[i - 7]! + ((b >>> 17 | b << 15) ^ (b >>> 19 | b << 13) ^ b >>> 10)) | 0;
  }
  let [a, b, c, d, e, f, g, h] = H as [number, number, number, number, number, number, number, number];
  for (let i = 0; i < 64; i++) {
    const t = (h + ((e >>> 6 | e << 26) ^ (e >>> 11 | e << 21) ^ (e >>> 25 | e << 7)) + ((e & f) ^ (~e & g)) + K[i]! + W[i]!) | 0;
    const u = (((a >>> 2 | a << 30) ^ (a >>> 13 | a << 19) ^ (a >>> 22 | a << 10)) + ((a & b) ^ (a & c) ^ (b & c))) | 0;
    h = g; g = f; f = e; e = (d + t) | 0; d = c; c = b; b = a; a = (t + u) | 0;
  }
  return (H[0]! + a) >>> 0;
}

/** Works in short turns, so that the page stays quick while somebody is typing. */
export async function solve(c: Challenge): Promise<Challenge & { answer: number }> {
  for (let n = 0; ; ) {
    const stop = performance.now() + 12;
    while (performance.now() < stop) for (const end = n + 200; n < end; n++) if (firstBits(`${c.salt}.${n}`) >>> (32 - c.bits) === 0) return { ...c, answer: n };
    await new Promise((r) => setTimeout(r, 0));
  }
}
/** Starts at once and is ready by the time somebody has filled in the page. */
export const solving = (c: Challenge | null | undefined): Promise<(Challenge & { answer: number }) | undefined> => (c ? solve(c) : Promise.resolve(undefined));
