// More ways for a signer to show who they are (FORM-202): a code the sender tells them, a code read out by phone, their own sign-in at
// a company or government account, and a check of their government ID. Precedent: recipient authentication of DocuSign.
//
// Sign-in and ID checks are done by an outside service over OpenID Connect, the standard that Login.gov, ID.me, Google and Microsoft
// speak. Which one is set on the server (SIGN_SSO_… and SIGN_ID_…). Without it the choice reads "Not connected" and cannot be sent.
// The service hears a client number and nothing about the document; back come a name, an email address and a date of birth, which are
// compared here and not kept.
import { createHash, randomBytes, timingSafeEqual } from 'node:crypto';
import { createRemoteJWKSet, customFetch, jwtVerify } from 'jose';
import { query } from '../../db/client.js';
import { env } from '../../env.js';
import { now } from '../../lib/clock.js';
import type { AgencyRow, Ctx } from '../../lib/context.js';
import { badRequest, conflict } from '../../lib/errors.js';
import { registerDdl } from '../../platform/ddl.js';
import { beforeLeaving, reachesOutside, vendorProblem } from '../platform-console/outside.js';
import { CALL_FIELDS, numberToCall } from '../visits/call.js';
import { dialable, lineMode, sayByPhone } from '../visits/phone-line.js';
import { visitSettings } from '../visits/settings.js';
import type { SignerRow } from './esign.js';
import { hashCode } from './signing.js';

registerDdl(`alter table sig_signer add column if not exists id_try jsonb`);

export const IDENTITY_CHECKS = ['none', 'dob_phone', 'code', 'access_code', 'phone_code', 'sso', 'id_check'] as const;
export type IdentityCheck = (typeof IDENTITY_CHECKS)[number];

// ---------- A code the sender tells the signer ----------

const plain = (code: string) => code.replace(/[\s-]/g, '').toUpperCase();
export async function setAccessCode(signerId: string, name: string, code: string): Promise<void> {
  const value = plain(code);
  if (!/^[A-Z0-9]{6,20}$/.test(value)) throw badRequest(`${name}: the access code needs 6 to 20 letters or numbers.`);
  if (/^(.)\1+$/.test(value) || '0123456789012345'.includes(value)) throw badRequest(`${name}: choose an access code that is harder to guess.`);
  await query(`update sig_signer set access_hash = $2 where id = $1`, [signerId, hashCode(signerId, `access:${value}`)]);
}
export function checkAccessCode(signer: Pick<SignerRow, 'id' | 'access_hash'>, code: string): boolean {
  if (!signer.access_hash) return false;
  const a = Buffer.from(signer.access_hash, 'hex'); const b = Buffer.from(hashCode(signer.id, `access:${plain(code)}`), 'hex');
  return a.length === b.length && timingSafeEqual(a, b);
}

// ---------- A code by phone call ----------

async function phoneOf(agency: AgencyRow, signer: SignerRow): Promise<{ phone: string | null; why: string }> {
  if (signer.kind !== 'member' || !signer.member_id) return { phone: signer.phone, why: `${signer.name} has no phone number.` };
  // A member is called only on a number that may be called and that no safety check found unsafe.
  const [member] = await query<Record<string, unknown>>(`select id, ${CALL_FIELDS} from o_member where id = $1 and agency_id = $2 and deleted_at is null`, [signer.member_id, agency.id]);
  if (!member) return { phone: null, why: 'The member’s record cannot be opened.' };
  const found = await numberToCall({ agency } as Ctx, member);
  return { phone: found.phone, why: found.why ?? '' };
}
/** Rings the signer and reads the code out twice. The call names nobody and says nothing about a document. */
export async function callWithCode(agency: AgencyRow, signer: SignerRow, code: string): Promise<{ to: string; simulated: boolean }> {
  const es = signer.language === 'es';
  const line = visitSettings(agency).phoneLine; const mode = lineMode(line); const from = line && dialable(line);
  const { phone } = await phoneOf(agency, signer); const to = phone && dialable(phone);
  if (mode === 'off' || !from || !to) throw badRequest(es ? 'No podemos llamarle ahora. Llame a la persona que le envió este enlace.' : 'We can’t call you now. Call the person who sent you this link.');
  if (mode === 'live') {
    const digits = code.split('').join(', ');
    const words = es ? `Su código es ${digits}. Otra vez: ${digits}. No lo comparta con nadie.` : `Your code is ${digits}. Again: ${digits}. Do not share it with anyone.`;
    await sayByPhone(agency.id, from, to, words, es ? 'es-MX' : 'en-US');
  }
  return { to: `•••${to.slice(-2)}`, simulated: mode === 'simulated' };
}

// ---------- Signing in somewhere else, and a government ID ----------

export interface Provider { name: string; issuer: string; client: string; secret: string; acr: string | null }
const setting = (prefix: string): Provider | null => {
  const get = (key: string) => process.env[`${prefix}_${key}`]?.trim() || null;
  const issuer = get('ISSUER'); const client = get('CLIENT_ID'); const secret = get('CLIENT_SECRET');
  return issuer && client && secret ? { name: get('NAME') ?? new URL(issuer).hostname, issuer: issuer.replace(/\/$/, ''), client, secret, acr: get('ACR') } : null;
};
export const providerFor = (check: string): Provider | null => (check === 'sso' ? setting('SIGN_SSO') : check === 'id_check' ? setting('SIGN_ID') : null);
/** What the sender can choose, and who does it. */
export async function identityWays(agency: AgencyRow): Promise<{ phone_code: boolean; sso: string | null; id_check: string | null }> {
  const open = async (check: string) => ((await outsideProblem(agency.id, check)) ? null : providerFor(check)!.name);
  return { phone_code: lineMode(visitSettings(agency).phoneLine) !== 'off', sso: await open('sso'), id_check: await open('id_check') };
}
/** An agency with practice records, or a service that is not approved, never gets as far as the signer. */
async function outsideProblem(agencyId: string, check: string): Promise<string | null> {
  const what = check === 'sso' ? 'Sign-in with an outside account' : 'A government ID check'; const p = providerFor(check);
  if (!p) return `${what} is not connected. Choose another identity check.`;
  if (!(await reachesOutside(agencyId, 'identity'))) return `${what} works only for an agency with real records. Choose another identity check.`;
  return vendorProblem(agencyId, 'identity', new URL(p.issuer).hostname);
}

/** Why this check cannot be used for this person, or null. Asked before anything is sent. */
export async function identityProblem(ctx: Pick<Ctx, 'agency'>, signer: SignerRow, check: string, _member: unknown): Promise<string | null> {
  if (check === 'access_code') return signer.access_hash ? null : `Add an access code for ${signer.name}, or choose another identity check.`;
  if (check === 'phone_code') {
    if (lineMode(visitSettings(ctx.agency).phoneLine) === 'off') return 'A code by phone call needs the agency phone line, which is not connected. Choose another identity check.';
    const { phone, why } = await phoneOf(ctx.agency, signer);
    return phone && dialable(phone) ? null : `${signer.name} can’t be called with a code. ${why}`.trim();
  }
  if (check === 'sso' || check === 'id_check') {
    const why = await outsideProblem(ctx.agency.id, check); if (why) return why;
    if (check === 'sso' && !signer.email) return `${signer.name} needs an email address, because it must be the one they sign in with.`;
  }
  return null;
}

interface Discovery { authorization_endpoint: string; token_endpoint: string; jwks_uri: string; issuer: string }
let ask: typeof fetch = (...a) => fetch(...a);
/** Tests answer in place of the outside service. */
export const setIdentityFetch = (f: typeof fetch | null) => { ask = f ?? ((...a) => fetch(...a)); found.clear(); };
const found = new Map<string, { at: number; value: Discovery }>();
async function discover(p: Provider): Promise<Discovery> {
  const have = found.get(p.issuer);
  if (have && now().getTime() - have.at < 3600_000) return have.value;
  const answer = await ask(`${p.issuer}/.well-known/openid-configuration`, { signal: AbortSignal.timeout(10_000) }).catch(() => null);
  const value = answer?.ok ? ((await answer.json()) as Discovery) : null;
  if (!value || value.issuer.replace(/\/$/, '') !== p.issuer || ![value.authorization_endpoint, value.token_endpoint, value.jwks_uri].every((u) => typeof u === 'string' && u.startsWith('https://'))) throw conflict(`${p.name} could not be reached. Try again in a few minutes.`);
  found.set(p.issuer, { at: now().getTime(), value });
  return value;
}
const door = (agencyId: string, p: Provider) => beforeLeaving(agencyId, 'identity', { service: 'identity', provider: new URL(p.issuer).hostname });
const back = () => `${env.WEB_ORIGINS[0] ?? ''}/sign/identity`;
const hash = (v: string) => createHash('sha256').update(v).digest('base64url');

/** The address of the outside service's page. The browser keeps `state` and brings it back with the answer. */
export async function startOutside(agency: AgencyRow, signer: SignerRow): Promise<{ url: string; state: string }> {
  const p = providerFor(signer.identity_check); if (!p) throw badRequest('This check is not connected.');
  await door(agency.id, p);
  const d = await discover(p);
  const [state, nonce, verifier] = [0, 0, 0].map(() => randomBytes(32).toString('base64url')) as [string, string, string];
  await query(`update sig_signer set id_try = $2 where id = $1`, [signer.id, JSON.stringify({ state: hash(state), nonce, verifier, until: new Date(now().getTime() + 30 * 60_000).toISOString() })]);
  const url = new URL(d.authorization_endpoint);
  for (const [k, v] of Object.entries({ response_type: 'code', client_id: p.client, redirect_uri: back(), scope: signer.identity_check === 'sso' ? 'openid email' : 'openid email profile', state, nonce, code_challenge: hash(verifier), code_challenge_method: 'S256', ui_locales: signer.language, prompt: signer.identity_check === 'sso' ? 'select_account' : '', acr_values: p.acr ?? '' })) if (v) url.searchParams.set(k, v);
  return { url: url.toString(), state };
}

const words = (v: unknown) => String(v ?? '').normalize('NFD').replace(/[\u0300-\u036f]/g, '').toLowerCase().replace(/[^a-z]+/g, ' ').trim();
/** Compares the answer with the person who was asked. Every try can be used once. */
export async function finishOutside(agency: AgencyRow, signer: SignerRow & { id_try?: { state: string; nonce: string; verifier: string; until: string } | null }, given: { state?: string; code?: string }): Promise<{ ok: boolean; words: string | null }> {
  const p = providerFor(signer.identity_check);
  const [row] = await query<{ id_try: NonNullable<typeof signer.id_try> | null }>(`with had as (select id, id_try from sig_signer where id = $1 for update) update sig_signer s set id_try = null from had where s.id = had.id returning had.id_try`, [signer.id]);
  const t = row?.id_try;
  if (!p || !t || !given.state || !given.code || t.state !== hash(given.state) || new Date(t.until) <= now()) return { ok: false, words: null };
  await door(agency.id, p);
  const d = await discover(p);
  const answer = await ask(d.token_endpoint, {
    method: 'POST', headers: { 'content-type': 'application/x-www-form-urlencoded', accept: 'application/json', authorization: `Basic ${Buffer.from(`${encodeURIComponent(p.client)}:${encodeURIComponent(p.secret)}`).toString('base64')}` },
    body: new URLSearchParams({ grant_type: 'authorization_code', code: given.code, redirect_uri: back(), code_verifier: t.verifier }).toString(), signal: AbortSignal.timeout(15_000),
  }).catch(() => null);
  const token = answer?.ok ? ((await answer.json().catch(() => ({}))) as { id_token?: string }).id_token : null;
  if (!token) throw conflict(`${p.name} did not confirm the sign-in. Try again.`);
  const keys = createRemoteJWKSet(new URL(d.jwks_uri), { [customFetch]: ask as never });
  const claims = await jwtVerify(token, keys, { issuer: d.issuer, audience: p.client, currentDate: now(), clockTolerance: 60, requiredClaims: ['exp', 'nonce'] }).then((r) => r.payload, () => null);
  if (!claims || claims.nonce !== t.nonce) return { ok: false, words: null };
  if (p.acr && claims.acr !== undefined && !p.acr.split(' ').includes(String(claims.acr))) return { ok: false, words: null };
  if (signer.identity_check === 'sso') {
    const email = String(claims.email ?? '').toLowerCase();
    return { ok: Boolean(email) && claims.email_verified !== false && email === String(signer.email ?? '').toLowerCase(), words: `Signed in with ${p.name}` };
  }
  // The ID must be this person's: both names, and for a member the date of birth on the record.
  const first = words(claims.given_name).split(' ')[0]; const last = words(claims.family_name); const name = words(signer.name);
  let same = Boolean(first && last) && name.split(' ').includes(first!) && ` ${name} `.includes(` ${last} `);
  if (same && signer.member_id && signer.kind === 'member') {
    const [m] = await query<{ born: string | null }>(`select to_char(date_of_birth, 'YYYY-MM-DD') as born from o_member where id = $1 and agency_id = $2`, [signer.member_id, agency.id]);
    same = Boolean(m?.born) && m!.born === String(claims.birthdate ?? '');
  }
  return { ok: same, words: `Government ID checked by ${p.name}` };
}
