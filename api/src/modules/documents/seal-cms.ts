// The signature inside a sealed PDF (PAdES, ETSI EN 319 142): a CMS block whose signed part holds the hash of the document and the
// fingerprint of the certificate. Only the hash of that part is ever given to whoever holds the key, so the key can lie at an
// outside service that never sees the document. The time stands in the PDF itself, as PAdES asks.
import { createHash, verify, X509Certificate } from 'node:crypto';

// DER: a tag, a length and the bytes.
const tlv = (tag: number, ...parts: Buffer[]) => {
  const body = Buffer.concat(parts); const size: number[] = [];
  if (body.length < 128) size.push(body.length); else { for (let n = body.length; n > 0; n >>>= 8) size.unshift(n & 255); size.unshift(128 | size.length); }
  return Buffer.concat([Buffer.from([tag, ...size]), body]);
};
const oid = (v: string) => {
  const [a, b, ...rest] = v.split('.').map(Number) as [number, number, ...number[]]; const out = [a * 40 + b];
  for (const n of rest) { const bytes = [n % 128]; for (let m = Math.floor(n / 128); m > 0; m = Math.floor(m / 128)) bytes.unshift(128 | (m % 128)); out.push(...bytes); }
  return tlv(6, Buffer.from(out));
};
const seq = (...v: Buffer[]) => tlv(0x30, ...v);
const octets = (v: Buffer) => tlv(4, v);
const one = tlv(2, Buffer.from([1]));
const none = tlv(5);
/** A set in DER stands in the order of its bytes. */
const setOf = (tag: number, v: Buffer[]) => tlv(tag, ...[...v].sort((a, b) => Buffer.compare(a, b)));
const attribute = (type: string, value: Buffer) => seq(oid(type), tlv(0x31, value));
/** The parts inside a DER element, each with its own tag and length. */
function inside(v: Buffer): Buffer[] {
  const head = (at: number) => { const l = v[at + 1]!; if (l < 128) return { from: at + 2, size: l }; const n = l & 127; return { from: at + 2 + n, size: v.readUIntBE(at + 2, n) }; };
  const outer = head(0); const out: Buffer[] = [];
  for (let at = outer.from; at < outer.from + outer.size;) { const h = head(at); out.push(v.subarray(at, h.from + h.size)); at = h.from + h.size; }
  return out;
}
export const sha256 = (v: Uint8Array) => createHash('sha256').update(v).digest();

const OID = { data: '1.2.840.113549.1.7.1', signed: '1.2.840.113549.1.7.2', type: '1.2.840.113549.1.9.3', digest: '1.2.840.113549.1.9.4', certificate: '1.2.840.113549.1.9.16.2.47', sha256: '2.16.840.1.101.3.4.2.1', rsa: '1.2.840.113549.1.1.1' };

/** Signs a hash (SHA-256, RSA PKCS #1 v1.5) with a key we may not have. */
export type HashSigner = (hash: Buffer) => Promise<Buffer>;

export async function cmsFor(content: Uint8Array, chain: Buffer[], sign: HashSigner): Promise<Buffer> {
  const own = chain[0]; if (!own) throw new Error('The seal has no certificate.');
  const cert = new X509Certificate(own);
  if (cert.publicKey.asymmetricKeyType !== 'rsa') throw new Error('The seal needs a certificate with an RSA key.');
  const attributes = [attribute(OID.type, oid(OID.data)), attribute(OID.digest, octets(sha256(content))), attribute(OID.certificate, seq(seq(seq(octets(sha256(own))))))];
  const toSign = setOf(0x31, attributes); const signature = await sign(sha256(toSign));
  if (!verify('RSA-SHA256', toSign, cert.publicKey, signature)) throw new Error('The answer of the seal service does not belong to its certificate.');
  // The certificate's own number and issuer say which key it was. The version in front of them is optional.
  const fields = inside(inside(own)[0]!); const at = fields[0]![0] === 0xa0 ? 1 : 0;
  const algorithm = seq(oid(OID.sha256), none);
  const signer = seq(one, seq(fields[at + 2]!, fields[at]!), algorithm, setOf(0xa0, attributes), seq(oid(OID.rsa), none), octets(signature));
  return seq(oid(OID.signed), tlv(0xa0, seq(one, tlv(0x31, algorithm), seq(oid(OID.data)), setOf(0xa0, chain), tlv(0x31, signer))));
}
