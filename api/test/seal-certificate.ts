// A made-up certificate for the seal, and the check of a sealed PDF by OpenSSL, which knows nothing of our code.
import { execFile } from 'node:child_process';
import { X509Certificate } from 'node:crypto';
import { mkdtemp, readFile, rm, writeFile } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import path from 'node:path';
import { promisify } from 'node:util';

const run = promisify(execFile);
async function inFolder<T>(work: (at: (name: string) => string) => Promise<T>): Promise<T> {
  const dir = await mkdtemp(path.join(tmpdir(), 'zz-seal-')); try { return await work((name) => path.join(dir, name)); } finally { await rm(dir, { recursive: true, force: true }); }
}
export const sealFileFor = (password: string) => inFolder(async (at) => {
  await run('openssl', ['req', '-x509', '-newkey', 'rsa:2048', '-nodes', '-days', '30', '-subj', '/CN=ZZTEST seal', '-keyout', at('key.pem'), '-out', at('cert.pem')]);
  await run('openssl', ['pkcs12', '-export', '-inkey', at('key.pem'), '-in', at('cert.pem'), '-passout', `pass:${password}`, '-keypbe', 'PBE-SHA1-3DES', '-certpbe', 'PBE-SHA1-3DES', '-macalg', 'sha1', '-out', at('seal.p12')]);
  await run('openssl', ['x509', '-in', at('cert.pem'), '-outform', 'DER', '-out', at('cert.der')]);
  return { p12: await readFile(at('seal.p12')), key: await readFile(at('key.pem'), 'utf8'), certificate: await readFile(at('cert.der')) };
});
/** Whether the signature in the PDF covers every byte outside itself and holds. */
export const sealHolds = (pdf: Buffer, certificate?: Buffer) => inFolder(async (at) => {
  const range = /\/ByteRange\s*\[\s*(\d+)\s+(\d+)\s+(\d+)\s+(\d+)\s*\]/.exec(pdf.toString('latin1')); if (!range) return false;
  const [a, b, c, d] = range.slice(1).map(Number) as [number, number, number, number]; if (a !== 0 || c + d !== pdf.length) return false;
  await writeFile(at('content'), Buffer.concat([pdf.subarray(a, a + b), pdf.subarray(c, c + d)]));
  const block = Buffer.from(pdf.subarray(b + 1, c - 1).toString('latin1'), 'hex'); await writeFile(at('cms'), block);
  // With the certificate, OpenSSL also checks the chain and that the signature names it, as PAdES asks.
  const trust = certificate ? ['-CAfile', at('ca.pem'), '-purpose', 'any', '-cades'] : ['-noverify'];
  if (certificate) await writeFile(at('ca.pem'), new X509Certificate(certificate).toString());
  return run('openssl', ['cms', '-verify', '-binary', '-inform', 'DER', '-in', at('cms'), '-content', at('content'), ...trust, '-out', at('out')]).then(() => true, (e: Error) => { console.error(e.message); return false; });
});
