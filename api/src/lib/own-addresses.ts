// The addresses of agencies' own at which their member website answers (modules/messaging/own-domain.ts), kept in memory because every request asks. An address in here was proven: its records are right and an administrator turned it on.
import type { IncomingHttpHeaders } from 'node:http';

export interface OwnAddress { host: string; slug: string; /** Whether links we send may show it: not for an agency that sends under a neutral name. */ links: boolean }
let byHost = new Map<string, OwnAddress>(); let bySlug = new Map<string, OwnAddress>();
export const setOwnAddresses = (all: OwnAddress[]) => { byHost = new Map(all.map((a) => [a.host, a])); bySlug = new Map(all.map((a) => [a.slug, a])); };
export const ownAddresses = { at: (host: string) => byHost.get(host) ?? null, all: () => [...byHost.values()], of: (slug: string) => { const a = bySlug.get(slug); return a?.links ? `https://${a.host}` : null; } };

const nameOf = (host: string | undefined) => host?.trim().toLowerCase().replace(/:443$/, '') ?? '';
/** The own address a request was sent to. */
export const askedAt = (headers: IncomingHttpHeaders): OwnAddress | null => byHost.get(nameOf(headers.host)) ?? null;
/** A page at an own address may speak only for itself: the request goes to the same address, never to ours or another agency's. */
export const isOwnPage = (origin: string, headers: IncomingHttpHeaders): boolean => { const a = askedAt(headers); return a !== null && origin === `https://${a.host}`; };

/** What answers at an own address: the member website and the pages behind a private link. Work of staff and the console exist only at ours. */
export const MEMBER_ROUTES = /^\/api\/(portal|auth|public|connect|status|visits)(\/|\?|$)/;
