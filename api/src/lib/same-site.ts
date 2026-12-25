// Where a request that changes something came from. The browser sends the sign-in cookie along from every page of the same registrable domain, also from the public website and from pages that are
// not ours. So the cookie counts only when the request came from the app itself (WEB_ORIGINS) or from a page of this server. One check for every route: whoever reads the session finds none.
// An agency's own address for its member website counts for requests to that same address only (own-addresses.ts).
// Public forms, webhooks and signed links work without the cookie and stay as they are.
// Signing in, signing out and a new password are refused from elsewhere altogether, with or without a cookie, before Better Auth asks the same.
import type { FastifyRequest } from 'fastify';
import { env } from '../env.js';
import { HttpError } from './errors.js';
import { isLearningRequest } from './learning-origin.js';
import { isOwnPage } from './own-addresses.js';

const own = new Set([...env.WEB_ORIGINS, env.BETTER_AUTH_URL].map((a) => new URL(a).origin));
const foreign = new WeakSet<object>();
const first = (v: string | string[] | undefined) => (Array.isArray(v) ? v[0] : v)?.trim().toLowerCase() || null;

/** A program that is no browser sends neither header; it also has no cookie that a page could borrow. "null" is a page that hides where it is. */
export function fromElsewhere(headers: FastifyRequest['headers']): boolean {
  const origin = first(headers.origin); if (origin) return !own.has(origin) && !isOwnPage(origin, headers);
  const site = first(headers['sec-fetch-site']); return site !== null && site !== 'same-origin' && site !== 'none';
}

/** Asked before anything else. A live connection starts as a GET, and no rule of the browser keeps another page from opening it, so it counts as a change. */
export function dropForeignCookie(request: FastifyRequest): void {
  const signIn = request.url.startsWith('/api/auth/'); if (!request.headers.cookie && !signIn) return;
  // The answer of a SAML provider is a form that its own page sends. It reads no cookie, and the browser that asked finishes the sign-in (auth/sso.ts).
  if (request.method === 'POST' && /^\/api\/auth\/sso\/acs\/[0-9a-f-]{36}$/.test(request.url)) { delete request.headers.cookie; return; }
  const changes = !['GET', 'HEAD', 'OPTIONS'].includes(request.method) || first(request.headers.upgrade) === 'websocket';
  if (!changes || !fromElsewhere(request.headers) || isLearningRequest(request.url, first(request.headers.origin) ?? '')) return;
  if (signIn) throw otherSite();
  delete request.headers.cookie; foreign.add(request);
}
export const otherSite = () => new HttpError(403, 'other_site', 'This request came from another website, so nothing was changed.');
/** Its cookie was left out, so the answer is not "sign in again". */
export const cameFromElsewhere = (request: FastifyRequest): boolean => foreign.has(request);
