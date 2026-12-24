// Where the server may open a connection that an agency typed in: a public https address, never this server's own network. The name is looked up when the connection
// opens and the answer is checked there, so an address that points inside after it was saved is refused too.
import { lookup } from 'node:dns';
import { BlockList, isIP, type LookupFunction } from 'node:net';
import { badRequest } from './errors.js';

const inside = new BlockList();
for (const [at, bits] of [['0.0.0.0', 8], ['10.0.0.0', 8], ['100.64.0.0', 10], ['127.0.0.0', 8], ['169.254.0.0', 16], ['172.16.0.0', 12], ['192.0.0.0', 24], ['192.0.2.0', 24], ['192.168.0.0', 16], ['198.18.0.0', 15], ['198.51.100.0', 24], ['203.0.113.0', 24], ['224.0.0.0', 4], ['240.0.0.0', 4]] as const) inside.addSubnet(at, bits, 'ipv4');
for (const [at, bits] of [['::', 128], ['::1', 128], ['64:ff9b::', 96], ['100::', 64], ['2001:db8::', 32], ['fc00::', 7], ['fe80::', 10], ['ff00::', 8]] as const) inside.addSubnet(at, bits, 'ipv6');

/** Whether an IP address is one of the public internet. */
export function isPublicIp(ip: string): boolean {
  const mapped = /^::ffff:(\d+\.\d+\.\d+\.\d+)$/i.exec(ip)?.[1]; const at = mapped ?? ip; const v = isIP(at);
  // An IPv4 address written as IPv6 in another way is refused, whatever it points at.
  return v === 4 ? !inside.check(at, 'ipv4') : v === 6 && !/^::ffff:/i.test(at) && !inside.check(at, 'ipv6');
}
/** The address as it is kept, or null when it is no public https address. */
export function publicHttps(raw: string): string | null {
  let url: URL; try { url = new URL(raw.trim()); } catch { return null; } const host = url.hostname.toLowerCase().replace(/^\[|\]$/g, '').replace(/\.$/, '');
  if (url.protocol !== 'https:' || url.username || url.password || url.hash) return null;
  if (isIP(host) ? !isPublicIp(host) : !host.includes('.') || /(^|\.)(localhost|local|internal|intranet|lan|home|corp)$/.test(host)) return null; return url.toString();
}
/** For `https.request`: looks the name up and refuses it when any of its addresses is not public. */
export const publicLookup: LookupFunction = (host, options, done) => {
  lookup(host, { ...options, all: true }, (error, found) => {
    if (error) return done(error, '', 0); const list = found as unknown as Array<{ address: string; family: number }>;
    if (!list.length || list.some((a) => !isPublicIp(a.address))) return done(Object.assign(new Error('The address is not public'), { code: 'EPRIVATE' }), '', 0);
    if ((options as { all?: boolean }).all) return (done as unknown as (e: null, a: typeof list) => void)(null, list); done(null, list[0]!.address, list[0]!.family);
  });
};
/** For `fetch`, which looks the name up by itself: whether every address of the host is public now. */
export const resolvesPublicly = (host: string): Promise<boolean> => new Promise((done) => { lookup(host.replace(/^\[|\]$/g, ''), { all: true }, (error, found) => done(!error && found.length > 0 && found.every((a) => isPublicIp(a.address)))); });
/** Refuses an address that somebody typed when the server must not connect to it. `of` names in the refusal whose address it is, such as "the outside calendar". */
export async function assertPublicAddress(url: string, of = 'the outside calendar'): Promise<void> {
  let parsed: URL; try { parsed = new URL(url); } catch { throw badRequest('Enter an address that starts with https://'); }
  if (parsed.protocol !== 'https:') throw badRequest(`The address of ${of} must start with https://`);
  if (!publicHttps(url) || !(await resolvesPublicly(parsed.hostname))) throw badRequest(`The address of ${of} cannot be reached.`);
}
