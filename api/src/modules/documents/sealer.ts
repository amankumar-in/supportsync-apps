// The digital seal on a finished copy (FORM-228): a PDF signature (PAdES), named as a seal applied by SupportSync and not as any
// person's signature. The key is either at an outside trust service, reached by the Cloud Signature Consortium's interface (API 1.0
// and 2.0, https://cloudsignatureconsortium.org), which gets the hash and nothing else, or in a certificate file of the server.
// With neither, nothing is added and the copy says nothing about a seal.
import { constants, privateEncrypt } from 'node:crypto';
import { readFileSync } from 'node:fs';
import forge, { type Certificate } from 'node-forge';
import { PDFDocument } from 'pdf-lib';
import { pdflibAddPlaceholder } from '@signpdf/placeholder-pdf-lib';
import { SignPdf } from '@signpdf/signpdf';
import { Signer } from '@signpdf/utils';
import { beforeLeaving, reachesOutside } from '../platform-console/outside.js';
import { cmsFor, type HashSigner } from './seal-cms.js';

export const SEAL_LABEL = 'Seal applied by SupportSync';
/** The seal could not be made now. Nobody has to sign again: the copy is finished as soon as the service answers. */
export class SealProblem extends Error {}

const get = (key: string) => process.env[key]?.trim() || null;
interface Service { name: string; url: string; host: string; token: string; client: string; secret: string; credential: string; pin: string | null; old: boolean }
/** SEAL_SERVICE_URL is the address up to and with the version, such as https://service.example/csc/v2. */
export function sealService(): Service | null {
  const url = get('SEAL_SERVICE_URL')?.replace(/\/$/, ''); const client = get('SEAL_SERVICE_CLIENT_ID'); const secret = get('SEAL_SERVICE_CLIENT_SECRET'); const credential = get('SEAL_SERVICE_CREDENTIAL');
  if (!url || !client || !secret || !credential || !url.startsWith('https://')) return null;
  const host = new URL(url).hostname;
  return { name: get('SEAL_SERVICE_NAME') ?? host, url, host, token: get('SEAL_SERVICE_TOKEN_URL') ?? `${url}/oauth2/token`, client, secret, credential, pin: get('SEAL_SERVICE_PIN'), old: /\/v[01]$/.test(url) };
}
/** SEAL_CERT_P12 is the path of the .p12 file, or its contents in base64; SEAL_CERT_PASSWORD opens it. */
export const sealFile = () => Boolean(get('SEAL_CERT_P12'));

let ask: typeof fetch = (...a) => fetch(...a);
/** Tests answer in place of the outside service. */
export const setSealFetch = (f: typeof fetch | null) => { ask = f ?? ((...a) => fetch(...a)); };

async function call(url: string, token: string | null, body: Record<string, unknown> | URLSearchParams): Promise<Record<string, unknown>> {
  const form = body instanceof URLSearchParams;
  const answer = await ask(url, { method: 'POST', redirect: 'error', signal: AbortSignal.timeout(20_000), headers: { 'content-type': form ? 'application/x-www-form-urlencoded' : 'application/json', ...(token ? { authorization: `Bearer ${token}` } : {}) }, body: form ? body : JSON.stringify(body) }).catch(() => null);
  if (!answer) throw new SealProblem('The seal service could not be reached.');
  const said = (await answer.json().catch(() => null)) as Record<string, unknown> | null;
  if (!answer.ok || !said) throw new SealProblem(`The seal service answered with ${answer.status}.`);
  return said;
}

async function outside(agencyId: string, s: Service): Promise<{ chain: Buffer[]; sign: HashSigner }> {
  await beforeLeaving(agencyId, 'seal', { service: 'seal', provider: s.host });
  const token = String((await call(s.token, null, new URLSearchParams({ grant_type: 'client_credentials', client_id: s.client, client_secret: s.secret }))).access_token ?? '');
  if (!token) throw new SealProblem('The seal service gave no access.');
  const info = await call(`${s.url}/credentials/info`, token, { credentialID: s.credential, certificates: 'chain' });
  const chain = ((info.cert as { certificates?: string[] } | undefined)?.certificates ?? []).map((c) => Buffer.from(c, 'base64'));
  if (!chain.length) throw new SealProblem('The seal service gave no certificate.');
  return {
    chain,
    sign: async (digest) => {
      const hashes = { [s.old ? 'hash' : 'hashes']: [digest.toString('base64')] }; const algorithm = { [s.old ? 'hashAlgo' : 'hashAlgorithmOID']: '2.16.840.1.101.3.4.2.1' };
      const allowed = await call(`${s.url}/credentials/authorize`, token, { credentialID: s.credential, numSignatures: 1, ...hashes, ...(s.old ? {} : algorithm), ...(s.pin ? (s.old ? { PIN: s.pin } : { authData: [{ id: 'PIN', value: s.pin }] }) : {}) });
      const made = await call(`${s.url}/signatures/signHash`, token, { credentialID: s.credential, SAD: allowed.SAD, ...hashes, ...algorithm, signAlgo: '1.2.840.113549.1.1.1' });
      return Buffer.from(String((made.signatures as string[] | undefined)?.[0] ?? ''), 'base64');
    },
  };
}
function fromFile(): { chain: Buffer[]; sign: HashSigner } {
  const at = get('SEAL_CERT_P12')!; const bytes = at.length > 500 ? Buffer.from(at, 'base64') : readFileSync(at);
  const p12 = forge.pkcs12.pkcs12FromAsn1(forge.asn1.fromDer(bytes.toString('binary')), false, process.env.SEAL_CERT_PASSWORD ?? '');
  const bags = (type: string) => p12.getBags({ bagType: type })[type] ?? [];
  const key = [...bags(forge.pki.oids.pkcs8ShroudedKeyBag), ...bags(forge.pki.oids.keyBag)][0]?.key;
  if (!key) throw new SealProblem('The seal certificate has no key.');
  const certs = bags(forge.pki.oids.certBag).flatMap((b) => (b.cert ? [b.cert] : []));
  const mine = (c: Certificate) => c.publicKey.n.equals(key.n);
  const chain = [...certs.filter(mine), ...certs.filter((c) => !mine(c))].map((c) => Buffer.from(forge.asn1.toDer(forge.pki.certificateToAsn1(c)).getBytes(), 'binary'));
  const pem = forge.pki.privateKeyToPem(key);
  // A hash is signed as it is: the prefix that names SHA-256 goes in front, as RSA signatures ask (RFC 8017, 9.2).
  const prefix = Buffer.from('3031300d060960864801650304020105000420', 'hex');
  return { chain, sign: async (digest) => privateEncrypt({ key: pem, padding: constants.RSA_PKCS1_PADDING }, Buffer.concat([prefix, digest])) };
}

/** Whether a copy of this agency gets a seal, and by whom. An agency with practice records never reaches an outside service. */
export async function sealBy(agencyId: string): Promise<'service' | 'file' | null> {
  if (sealService() && (await reachesOutside(agencyId, 'seal'))) return 'service';
  return sealFile() ? 'file' : null;
}
/** The sealed bytes, or the same bytes when there is no seal. A seal that cannot be made stops here: a copy is never passed off as sealed. */
export async function seal(pdf: Uint8Array, agencyId: string): Promise<Uint8Array> {
  const by = await sealBy(agencyId); if (!by) return pdf;
  try {
    const { chain, sign } = by === 'service' ? await outside(agencyId, sealService()!) : fromFile();
    const doc = await PDFDocument.load(pdf);
    pdflibAddPlaceholder({ pdfDoc: doc, reason: SEAL_LABEL, name: 'SupportSync', location: 'SupportSync', contactInfo: '', signatureLength: 16_000, subFilter: 'ETSI.CAdES.detached' });
    class ByHash extends Signer { override async sign(content: Buffer): Promise<Buffer> { return cmsFor(content, chain, sign); } }
    return await new SignPdf().sign(Buffer.from(await doc.save({ useObjectStreams: false })), new ByHash());
  } catch (error) { throw error instanceof SealProblem ? error : new SealProblem(error instanceof Error ? error.message : 'The seal could not be made.'); }
}
