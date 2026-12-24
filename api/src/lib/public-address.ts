// An address that somebody typed is only ever a public https address: a request made by the server must not reach our own network.
import { lookup } from 'node:dns/promises';
import { isIP } from 'node:net';
import { badRequest } from './errors.js';

const PRIVATE_V4 = [/^10\./, /^127\./, /^169\.254\./, /^172\.(1[6-9]|2\d|3[01])\./, /^192\.168\./, /^0\./, /^100\.(6[4-9]|[7-9]\d|1[01]\d|12[0-7])\./, /^22[4-9]\./, /^2[3-5]\d\./];
const isPrivateAddress = (address: string) => (isIP(address) === 4 ? PRIVATE_V4.some((p) => p.test(address)) : /^(::1|::|fc|fd|fe80|::ffff:)/i.test(address));

/** `of` names in the refusal whose address it is, such as "the outside calendar". */
export async function assertPublicAddress(url: string, of = 'the outside calendar'): Promise<void> {
  let parsed: URL;
  try { parsed = new URL(url); } catch { throw badRequest('Enter an address that starts with https://'); }
  if (parsed.protocol !== 'https:') throw badRequest(`The address of ${of} must start with https://`);
  const addresses = isIP(parsed.hostname) ? [{ address: parsed.hostname }] : await lookup(parsed.hostname, { all: true }).catch(() => []);
  if (!addresses.length || addresses.some((a) => isPrivateAddress(a.address))) throw badRequest(`The address of ${of} cannot be reached.`);
}
