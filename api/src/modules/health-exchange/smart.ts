// Sign-in for connected apps: SMART App Launch 2 (authorization code with PKCE, launch from the chart, refresh) and SMART
// Backend Services (client credentials with a signed assertion or a secret). Precedents: Epic and MyChart Linked Apps.
// Only hashes of secrets, codes and tokens are kept. Each code works once; each refresh gives a new refresh token.
import { createHash, createPublicKey, randomBytes, timingSafeEqual, verify } from 'node:crypto';
import { query, queryAs } from '../../db/client.js';
import { inAgency } from '../../db/scope.js';
import { now } from '../../lib/clock.js';
import { isUuid, type AgencyRow, type Ctx } from '../../lib/context.js';
import { badRequest, conflict, forbidden, notFound } from '../../lib/errors.js';
import { audit } from '../../platform/audit.js';
import { agencyHas } from '../platform-console/entitlements.js';
import './tables.js';

export const RESOURCES = ['Patient', 'Condition', 'MedicationRequest', 'AllergyIntolerance', 'Immunization', 'Observation', 'DiagnosticReport', 'Goal', 'CarePlan', 'CareTeam', 'Procedure', 'FamilyMemberHistory', 'Encounter', 'Coverage', 'DocumentReference', 'Provenance', 'Organization', 'QuestionnaireResponse'] as const;
export type Served = (typeof RESOURCES)[number];
/** What a member's app may do beside reading the health record (portal/connected.ts). Asked for as member/<service>. */
export const SERVICES = ['forms', 'appointments', 'messages', 'visits', 'documents'] as const;
export type Service = (typeof SERVICES)[number];
export type AppKind = 'member' | 'staff' | 'system';
export interface AppRow { id: string; agency_id: string; name: string; kind: AppKind; client_id: string; secret_hash: string | null; keys: { keys: Array<Record<string, unknown>> } | null; redirect_uris: string[]; scopes: string; launch_url: string | null; organization_id: string | null; purpose: string | null; contact: string | null; may_send: boolean; may_bulk: boolean; status: string; created_at: Date; last_used_at: Date | null }
export interface GrantRow { id: string; agency_id: string; app_id: string; redirect_uri: string; state: string | null; challenge: string; asked: string; launch_member_id: string | null; launch_user_id: string | null; expires_at: Date; code_expires_at: Date | null; used_at: Date | null; scopes: string | null; member_id: string | null; user_id: string | null; account_id: string | null; denied_at: Date | null; code_hash: string | null }
export interface TokenRow { id: string; agency_id: string; app_id: string; grant_id: string | null; scopes: string; member_id: string | null; user_id: string | null; account_id: string | null; access_expires_at: Date; refresh_expires_at: Date | null; revoked_at: Date | null; created_at: Date }

const ACCESS_SECONDS = 3600; const SYSTEM_SECONDS = 300; const CODE_SECONDS = 60; const SIGN_IN_MINUTES = 20;
/** Refresh tokens last three months from their last use, the shortest time the federal certification criterion accepts. */
const REFRESH_DAYS = 92;
export const secret = (bytes = 32) => randomBytes(bytes).toString('base64url');
export const hashOf = (value: string) => createHash('sha256').update(`fhir:${value}`).digest('hex');
const equal = (a: string, b: string) => a.length === b.length && timingSafeEqual(Buffer.from(a), Buffer.from(b));
const later = (seconds: number) => new Date(now().getTime() + seconds * 1000);

/** An OAuth error in the form the standard gives it. */
export class OAuthError extends Error { constructor(readonly code: string, message: string, readonly status = 400) { super(message); } }

// ---------- Scopes ----------

const SCOPE = /^(patient|user|system)\/(\*|[A-Z][A-Za-z]+)\.(read|\*|c?r?u?d?s?)(?:\?[\w=|:/.%&-]+)?$/; const PLAIN = ['launch', 'launch/patient', 'offline_access', 'online_access'];
const context: Record<AppKind, string> = { member: 'patient', staff: 'user', system: 'system' };
/** Turns what an app asks for into what it may have: reading only, resources we serve, and within what the agency allowed. */
export function scopesFor(kind: AppKind, asked: string, allowed: string | null): string[] {
  const out = new Set<string>(); const permitted = allowed === null ? null : new Set(allowed.split(/\s+/)); const mine = context[kind];
  for (const s of asked.split(/\s+/).filter(Boolean)) {
    if (PLAIN.includes(s)) { if (kind !== 'system') out.add(s); continue; }
    if (kind === 'member' && SERVICES.some((x) => s === `member/${x}`)) { if (!permitted || permitted.has(s)) out.add(s); continue; }
    const m = SCOPE.exec(s); if (!m || !(m[1] === mine || (kind === 'staff' && m[1] === 'patient'))) continue;
    // A search or write letter without reading gives nothing: this server is read-only.
    if (!(m[3] === 'read' || m[3] === '*' || /[rs]/.test(m[3]!))) continue;
    for (const r of m[2] === '*' ? RESOURCES : RESOURCES.filter((x) => x === m[2])) if (!permitted || permitted.has(`${mine}/${r}.rs`)) out.add(`${m[1]}/${r}.rs`);
  }
  return [...out];
}
export const scopeAllows = (scopes: string, resource: string) => scopes.split(' ').some((s) => new RegExp(`^(patient|user|system)/${resource}\\.rs$`).test(s));
export const servicesIn = (scopes: string): Service[] => SERVICES.filter((x) => scopes.split(' ').includes(`member/${x}`));
export const resourcesIn = (scopes: string): Served[] => RESOURCES.filter((r) => scopeAllows(scopes, r));

// ---------- Apps ----------

export const appById = async (agencyId: string, id: string): Promise<AppRow> => { const [a] = isUuid(id) ? await query<AppRow>(`select * from fhir_app where agency_id = $1 and id = $2`, [agencyId, id]) : []; if (!a) throw notFound('Connected app'); return a; };
const appByClient = async (agencyId: string, clientId: unknown): Promise<AppRow | null> => (typeof clientId === 'string' ? (await query<AppRow>(`select * from fhir_app where agency_id = $1 and client_id = $2 and status = 'active'`, [agencyId, clientId]))[0] ?? null : null);

/** A web address an app may be sent back to: https, or this computer or the app's own scheme for installed apps. */
export function redirectProblem(uri: string): string | null {
  let u: URL; try { u = new URL(uri); } catch { return `“${uri}” is not a web address.`; }
  if (u.hash) return 'A redirect address cannot contain #.'; if (['javascript:', 'data:', 'file:', 'blob:', 'vbscript:', 'about:'].includes(u.protocol)) return 'This kind of address is not allowed.';
  if (u.protocol === 'http:' && !['localhost', '127.0.0.1', '[::1]'].includes(u.hostname)) return `“${uri}” must start with https.`;
  return null;
}
export function publicKeysOf(value: unknown): { keys: Array<Record<string, unknown>> } {
  const set = value as { keys?: unknown } | null; const list = Array.isArray(set?.keys) ? set.keys as Array<Record<string, unknown>> : set && typeof set === 'object' && 'kty' in set ? [set as Record<string, unknown>] : []; if (!list.length) throw badRequest('Paste the app’s public keys (JWK Set).');
  return { keys: list.map((k) => { if (['d', 'p', 'q', 'dp', 'dq', 'qi', 'k'].some((x) => x in k)) throw badRequest('This is a private key. Ask the app’s maker for the public keys only.'); try { createPublicKey({ key: k as import('node:crypto').webcrypto.JsonWebKey, format: 'jwk' }); } catch { throw badRequest('One of the keys cannot be read. RSA and EC public keys are supported.'); } return k; }) };
}
export interface AppInput { name: string; kind: AppKind; redirect_uris: string[]; launch_url?: string | null; resources: Served[]; services?: Service[]; organization_id?: string | null; purpose?: string | null; contact?: string | null; may_send?: boolean; may_bulk?: boolean; confidential?: boolean; keys?: unknown }
const mayManage = (ctx: Ctx) => { if (!ctx.can('setup.integrations')) throw forbidden('Only an administrator can manage connected apps.'); };

export async function saveApp(ctx: Ctx, id: string | null, input: AppInput): Promise<{ app: AppRow; secret: string | null }> {
  mayManage(ctx); const before = id ? await appById(ctx.agency.id, id) : null; if (before && before.kind !== input.kind) throw badRequest('The app type can’t be changed. Add a new app.');
  const system = input.kind === 'system'; if (!system && !input.redirect_uris.length) throw badRequest('Enter at least one redirect address.');
  for (const u of [...input.redirect_uris, ...(input.launch_url ? [input.launch_url] : [])]) { const problem = redirectProblem(u); if (problem) throw badRequest(problem); }
  if (system && !input.organization_id) throw badRequest('Choose the organization that runs this system. It’s required for sharing checks.'); if (system && !input.purpose) throw badRequest('Choose the purpose.');
  if (input.organization_id && !(await query(`select 1 from o_organization where agency_id = $1 and id = $2 and deleted_at is null`, [ctx.agency.id, input.organization_id])).length) throw badRequest('Choose an organization on file.');
  const services = input.kind === 'member' ? input.services ?? [] : []; if (services.length && !agencyHas(ctx.agency, 'portal.interfaces')) throw badRequest('Member website interfaces are not part of your agency’s package.');
  if (!input.resources.length && !services.length) throw badRequest('Choose what this app may read.'); const keys = input.keys ? publicKeysOf(input.keys) : before?.keys ?? null;
  const scopes = [...input.resources.map((r) => `${context[input.kind]}/${r}.rs`), ...services.map((x) => `member/${x}`)].join(' '); const wantsSecret = !before && !keys && (system || input.confidential === true); const plain = wantsSecret ? secret() : null; const at = now();
  const values = [input.name.trim(), JSON.stringify(input.redirect_uris), scopes, input.launch_url ?? null, input.organization_id ?? null, input.purpose ?? null, input.contact ?? null, system && input.may_send === true, keys ? JSON.stringify(keys) : null, system && input.may_bulk === true];
  const [app] = before ? await query<AppRow>(`update fhir_app set name = $3, redirect_uris = $4, scopes = $5, launch_url = $6, organization_id = $7, purpose = $8, contact = $9, may_send = $10, keys = $11, may_bulk = $12 where agency_id = $1 and id = $2 returning *`, [ctx.agency.id, before.id, ...values])
    : await query<AppRow>(`insert into fhir_app (agency_id, client_id, name, redirect_uris, scopes, launch_url, organization_id, purpose, contact, may_send, keys, may_bulk, kind, secret_hash, created_by, created_at) values ($1,$2,$3,$4,$5,$6,$7,$8,$9,$10,$11,$12,$13,$14,$15,$16) returning *`, [ctx.agency.id, secret(18), ...values, input.kind, plain ? hashOf(plain) : null, ctx.user.id, at]);
  // Taking a resource away applies to people already connected.
  if (before) for (const t of await query<TokenRow>(`select * from fhir_token where agency_id = $1 and app_id = $2 and revoked_at is null`, [ctx.agency.id, before.id])) await query(`update fhir_token set scopes = $3 where agency_id = $1 and id = $2`, [ctx.agency.id, t.id, scopesFor(app!.kind, t.scopes, app!.scopes).join(' ')]);
  await audit({ agencyId: ctx.agency.id, userId: ctx.user.id, userName: ctx.user.name, action: before ? 'update' : 'create', object: 'connected_app', recordId: app!.id, recordLabel: app!.name, summary: before ? 'Connected app changed' : 'Connected app added' });
  return { app: app!, secret: plain };
}
export async function newSecret(ctx: Ctx, id: string): Promise<string> {
  mayManage(ctx); const app = await appById(ctx.agency.id, id); if (!app.secret_hash) throw badRequest('This app does not use a client secret.'); const plain = secret();
  await query(`update fhir_app set secret_hash = $3 where agency_id = $1 and id = $2`, [ctx.agency.id, id, hashOf(plain)]); await audit({ agencyId: ctx.agency.id, userId: ctx.user.id, userName: ctx.user.name, action: 'update', object: 'connected_app', recordId: id, recordLabel: app.name, summary: 'New client secret created. The old one no longer works.' }); return plain;
}
export async function setAppStatus(ctx: Ctx, id: string, on: boolean): Promise<void> {
  mayManage(ctx); const app = await appById(ctx.agency.id, id); await query(`update fhir_app set status = $3, disabled_at = $4 where agency_id = $1 and id = $2`, [ctx.agency.id, id, on ? 'active' : 'off', on ? null : now()]);
  if (!on) await query(`update fhir_token set revoked_at = $3, revoked_reason = 'app_off' where agency_id = $1 and app_id = $2 and revoked_at is null`, [ctx.agency.id, id, now()]);
  await audit({ agencyId: ctx.agency.id, userId: ctx.user.id, userName: ctx.user.name, action: 'update', object: 'connected_app', recordId: id, recordLabel: app.name, summary: on ? 'Connected app turned on' : 'Connected app turned off; everyone was disconnected' });
}

// ---------- Sign-in ----------

export async function startSignIn(agency: AgencyRow, base: string, q: Record<string, unknown>): Promise<{ grantId: string } | { redirect: string }> {
  const text = (k: string) => (typeof q[k] === 'string' ? (q[k] as string) : ''); const app = await appByClient(agency.id, q.client_id);
  // Without a known app and address nothing is sent anywhere: the person sees the problem here.
  if (!app || app.kind === 'system') throw new OAuthError('invalid_client', 'This app is not connected to this agency.', 401); const back = text('redirect_uri'); if (!app.redirect_uris.includes(back)) throw new OAuthError('invalid_request', 'The app gave a return address that is not registered.');
  const fail = (error: string, description: string) => { const u = new URL(back); u.searchParams.set('error', error); u.searchParams.set('error_description', description); if (text('state')) u.searchParams.set('state', text('state')); return { redirect: u.toString() }; };
  if (text('response_type') !== 'code') return fail('unsupported_response_type', 'Only the code response type is supported.'); if (text('code_challenge_method') !== 'S256' || !/^[A-Za-z0-9_-]{43}$/.test(text('code_challenge'))) return fail('invalid_request', 'PKCE with S256 is required.');
  if (text('aud').replace(/\/$/, '') !== base) return fail('invalid_request', 'The aud parameter does not name this server.'); const scopes = scopesFor(app.kind, text('scope'), app.scopes); if (!scopes.some((s) => s.includes('/') && !s.startsWith('launch'))) return fail('invalid_scope', 'None of the requested access is available.');
  let launch: { member_id: string | null; user_id: string } | undefined;
  if (text('launch')) { [launch] = await query<{ member_id: string | null; user_id: string }>(`update fhir_launch set used_at = $4 where hash = $1 and agency_id = $2 and app_id = $3 and used_at is null and expires_at > $4 returning member_id, user_id`, [hashOf(text('launch')), agency.id, app.id, now()]); if (!launch) return fail('invalid_request', 'The launch has expired. Open the app from the chart again.'); }
  const [g] = await query<{ id: string }>(`insert into fhir_grant (agency_id, app_id, redirect_uri, state, challenge, asked, launch_member_id, launch_user_id, created_at, expires_at) values ($1,$2,$3,$4,$5,$6,$7,$8,$9,$10) returning id`, [agency.id, app.id, back, text('state').slice(0, 2000) || null, text('code_challenge'), scopes.join(' '), launch?.member_id ?? null, launch?.user_id ?? null, now(), later(SIGN_IN_MINUTES * 60)]);
  return { grantId: g!.id };
}
export async function openGrant(id: string): Promise<{ grant: GrantRow; app: AppRow }> {
  const [g] = isUuid(id) ? await queryAs<GrantRow>('connected-app', `select * from fhir_grant where id = $1`, [id]) : []; if (!g) throw notFound('Sign-in request');
  if (g.code_hash || g.denied_at) throw conflict('This request was already answered. Start again from the app.'); if (new Date(g.expires_at) < now()) throw conflict('This request has expired. Start again from the app.');
  const app = await inAgency(g.agency_id, () => appById(g.agency_id, g.app_id)); if (app.status !== 'active') throw conflict('This app is turned off.'); return { grant: g, app };
}
const backTo = (g: GrantRow, values: Record<string, string>) => { const u = new URL(g.redirect_uri); for (const [k, v] of Object.entries(values)) u.searchParams.set(k, v); if (g.state) u.searchParams.set('state', g.state); return u.toString(); };
export async function approve(g: GrantRow, by: { userId: string; accountId: string | null; memberId: string | null; scopes: string[] }): Promise<string> {
  const code = secret(); const done = await query(`update fhir_grant set code_hash = $2, code_expires_at = $3, scopes = $4, member_id = $5, user_id = $6, account_id = $7 where id = $1 and code_hash is null and denied_at is null returning id`, [g.id, hashOf(code), later(CODE_SECONDS), by.scopes.join(' '), by.memberId, by.userId, by.accountId]);
  if (!done.length) throw conflict('This request was already answered. Start again from the app.'); return backTo(g, { code });
}
export async function deny(g: GrantRow): Promise<string> { await query(`update fhir_grant set denied_at = $2 where id = $1 and code_hash is null`, [g.id, now()]); return backTo(g, { error: 'access_denied', error_description: 'The person did not allow access.' }); }

export async function startLaunch(ctx: Ctx, appId: string, memberId: string | null, base: string): Promise<string> {
  const app = await appById(ctx.agency.id, appId); if (app.kind !== 'staff' || !app.launch_url || app.status !== 'active') throw badRequest('This app cannot be opened from the chart.'); const token = secret();
  await query(`insert into fhir_launch (hash, agency_id, app_id, member_id, user_id, expires_at) values ($1,$2,$3,$4,$5,$6)`, [hashOf(token), ctx.agency.id, app.id, memberId, ctx.user.id, later(300)]); const u = new URL(app.launch_url); u.searchParams.set('iss', base); u.searchParams.set('launch', token); return u.toString();
}

// ---------- Tokens ----------

function readAssertion(app: AppRow, assertion: string, audience: string): { jti: string; exp: number } {
  const bad = (m: string) => new OAuthError('invalid_client', m, 401); const parts = assertion.split('.'); if (parts.length !== 3) throw bad('The client assertion is not a signed token.');
  let head: Record<string, unknown>; let body: Record<string, unknown>; try { head = JSON.parse(Buffer.from(parts[0]!, 'base64url').toString()); body = JSON.parse(Buffer.from(parts[1]!, 'base64url').toString()); } catch { throw bad('The client assertion cannot be read.'); }
  const alg = String(head.alg); const kinds: Record<string, { hash: string; dsa?: 'ieee-p1363'; kty: string }> = { RS384: { hash: 'sha384', kty: 'RSA' }, ES384: { hash: 'sha384', dsa: 'ieee-p1363', kty: 'EC' } }; const how = kinds[alg]; if (!how) throw bad('Sign the assertion with RS384 or ES384.');
  const keys = (app.keys?.keys ?? []).filter((k) => k.kty === how.kty && (!head.kid || !k.kid || k.kid === head.kid)); const signed = Buffer.from(`${parts[0]}.${parts[1]}`); const signature = Buffer.from(parts[2]!, 'base64url');
  if (!keys.some((k) => { try { return verify(how.hash, signed, { key: createPublicKey({ key: k as import('node:crypto').webcrypto.JsonWebKey, format: 'jwk' }), ...(how.dsa ? { dsaEncoding: how.dsa } : {}) }, signature); } catch { return false; } })) throw bad('The signature does not match a registered key.');
  const seconds = Math.floor(now().getTime() / 1000); const exp = Number(body.exp); if (body.iss !== app.client_id || body.sub !== app.client_id) throw bad('iss and sub must both be the client ID.'); if (![body.aud].flat().includes(audience)) throw bad('aud must be the token address.');
  if (!Number.isFinite(exp) || exp <= seconds || exp > seconds + 330) throw bad('exp must be within five minutes.'); if (typeof body.jti !== 'string' || !body.jti || body.jti.length > 200) throw bad('jti is required.'); return { jti: body.jti, exp };
}

export interface TokenCall { body: Record<string, unknown>; basic: { id: string; secret: string } | null; tokenUrl: string }
/** Which app is calling, proven the way it was registered. An app without a secret or keys proves itself with PKCE only. */
async function clientOf(agency: AgencyRow, call: TokenCall): Promise<AppRow> {
  const b = call.body; let id = call.basic?.id ?? (typeof b.client_id === 'string' ? b.client_id : null); const assertion = typeof b.client_assertion === 'string' ? b.client_assertion : null;
  if (assertion && !id) { try { id = String((JSON.parse(Buffer.from(assertion.split('.')[1] ?? '', 'base64url').toString()) as { iss?: unknown }).iss); } catch { id = null; } }
  const app = await appByClient(agency.id, id); const bad = () => new OAuthError('invalid_client', 'The app could not be identified.', 401); if (!app) throw bad();
  if (app.keys) { if (!assertion || b.client_assertion_type !== 'urn:ietf:params:oauth:client-assertion-type:jwt-bearer') throw bad(); const a = readAssertion(app, assertion, call.tokenUrl); await query(`delete from fhir_assertion where expires_at < $1`, [now()]); const fresh = await query(`insert into fhir_assertion (agency_id, jti, expires_at) values ($1,$2,to_timestamp($3)) on conflict do nothing returning jti`, [agency.id, `${app.id}:${a.jti}`, a.exp]); if (!fresh.length) throw new OAuthError('invalid_client', 'This assertion was already used.', 401); }
  else if (app.secret_hash) { const given = call.basic?.secret ?? (typeof b.client_secret === 'string' ? b.client_secret : ''); if (!given || !equal(hashOf(given), app.secret_hash)) throw bad(); }
  return app;
}
export async function issueToken(agency: AgencyRow, call: TokenCall): Promise<Record<string, unknown>> {
  const app = await clientOf(agency, call); const b = call.body; const text = (k: string) => (typeof b[k] === 'string' ? (b[k] as string) : ''); const at = now(); await query(`update fhir_app set last_used_at = $2 where id = $1`, [app.id, at]);
  if (b.grant_type === 'client_credentials') {
    if (app.kind !== 'system') throw new OAuthError('unauthorized_client', 'This app signs people in; it cannot use client credentials.'); const scopes = scopesFor('system', text('scope') || app.scopes, app.scopes); if (!scopes.length) throw new OAuthError('invalid_scope', 'None of the requested access is available.');
    const access = secret(); await query(`insert into fhir_token (agency_id, app_id, access_hash, access_expires_at, scopes, created_at) values ($1,$2,$3,$4,$5,$6)`, [agency.id, app.id, hashOf(access), later(SYSTEM_SECONDS), scopes.join(' '), at]); return { access_token: access, token_type: 'bearer', expires_in: SYSTEM_SECONDS, scope: scopes.join(' ') };
  }
  if (b.grant_type === 'authorization_code') {
    const [g] = await query<GrantRow>(`select * from fhir_grant where agency_id = $1 and app_id = $2 and code_hash = $3`, [agency.id, app.id, hashOf(text('code'))]); const bad = (m = 'The code is not valid.') => new OAuthError('invalid_grant', m); if (!g) throw bad();
    // A code used twice may be stolen: everything it gave stops.
    const first = await query(`update fhir_grant set used_at = $2 where id = $1 and used_at is null returning id`, [g.id, at]); if (!first.length) { await query(`update fhir_token set revoked_at = $2, revoked_reason = 'code_reused' where grant_id = $1 and revoked_at is null`, [g.id, at]); throw bad(); }
    if (new Date(g.code_expires_at!) < at) throw bad('The code has expired.'); if (g.redirect_uri !== text('redirect_uri')) throw bad('The return address is different.'); if (!equal(createHash('sha256').update(text('code_verifier')).digest('base64url'), g.challenge)) throw bad('The code verifier does not match.');
    const access = secret(); const refresh = /\b(offline|online)_access\b/.test(g.scopes ?? '') ? secret() : null;
    await query(`insert into fhir_token (agency_id, app_id, grant_id, access_hash, access_expires_at, refresh_hash, refresh_expires_at, scopes, member_id, user_id, account_id, created_at) values ($1,$2,$3,$4,$5,$6,$7,$8,$9,$10,$11,$12)`, [agency.id, app.id, g.id, hashOf(access), later(ACCESS_SECONDS), refresh ? hashOf(refresh) : null, refresh ? later(REFRESH_DAYS * 86_400) : null, g.scopes, g.member_id, g.user_id, g.account_id, at]);
    return { access_token: access, token_type: 'bearer', expires_in: ACCESS_SECONDS, scope: g.scopes, ...(g.member_id ? { patient: g.member_id } : {}), ...(refresh ? { refresh_token: refresh } : {}) };
  }
  if (b.grant_type === 'refresh_token') {
    const h = hashOf(text('refresh_token')); const bad = () => new OAuthError('invalid_grant', 'The connection has ended. Sign in again.'); const access = secret(); const refresh = secret();
    const [t] = await query<TokenRow>(`update fhir_token set access_hash = $4, access_expires_at = $5, last_refresh_hash = refresh_hash, refresh_hash = $6, refresh_expires_at = $7, last_used_at = $8 where agency_id = $1 and app_id = $2 and refresh_hash = $3 and revoked_at is null and refresh_expires_at > $8 returning *`, [agency.id, app.id, h, hashOf(access), later(ACCESS_SECONDS), hashOf(refresh), later(REFRESH_DAYS * 86_400), at]);
    if (!t) { await query(`update fhir_token set revoked_at = $3, revoked_reason = 'refresh_reused' where agency_id = $1 and last_refresh_hash = $2 and revoked_at is null`, [agency.id, h, at]); throw bad(); }
    return { access_token: access, token_type: 'bearer', expires_in: ACCESS_SECONDS, scope: t.scopes, ...(t.member_id ? { patient: t.member_id } : {}), refresh_token: refresh };
  }
  throw new OAuthError('unsupported_grant_type', 'Use authorization_code, refresh_token or client_credentials.');
}
export async function revokeToken(agency: AgencyRow, call: TokenCall): Promise<void> { const app = await clientOf(agency, call); const h = hashOf(String(call.body.token ?? '')); await query(`update fhir_token set revoked_at = $4, revoked_reason = 'app' where agency_id = $1 and app_id = $2 and (access_hash = $3 or refresh_hash = $3) and revoked_at is null`, [agency.id, app.id, h, now()]); }
export async function introspect(agency: AgencyRow, call: TokenCall): Promise<Record<string, unknown>> {
  const app = await clientOf(agency, call); if (!app.keys && !app.secret_hash) throw new OAuthError('unauthorized_client', 'Only an app with a secret or keys may do this.', 401);
  const [t] = await query<TokenRow>(`select * from fhir_token where agency_id = $1 and app_id = $2 and access_hash = $3 and revoked_at is null and access_expires_at > $4`, [agency.id, app.id, hashOf(String(call.body.token ?? '')), now()]);
  return t ? { active: true, scope: t.scopes, client_id: app.client_id, exp: Math.floor(new Date(t.access_expires_at).getTime() / 1000), ...(t.member_id ? { patient: t.member_id } : {}) } : { active: false };
}
export async function bearer(agency: AgencyRow, header: unknown): Promise<{ token: TokenRow; app: AppRow } | null> {
  const m = /^Bearer ([A-Za-z0-9_-]{20,})$/i.exec(String(header ?? '')); if (!m) return null;
  const [t] = await query<TokenRow>(`update fhir_token set last_used_at = $3 where agency_id = $1 and access_hash = $2 and revoked_at is null and access_expires_at > $3 returning *`, [agency.id, hashOf(m[1]!), now()]); if (!t) return null;
  const [app] = await query<AppRow>(`select * from fhir_app where id = $1 and status = 'active'`, [t.app_id]); return app ? { token: t, app } : null;
}

// ---------- Connections people see ----------

export interface Connection { id: string; app: string; app_id: string; member_id: string | null; user_name: string | null; connected_at: Date; last_used_at: Date | null; resources: Array<Served | Service>; by_account: string | null }
export async function connectionsOf(agencyId: string, where: { memberId?: string; appId?: string }): Promise<Connection[]> {
  const rows = await query<TokenRow & { app_name: string; user_name: string | null; last_used_at: Date | null }>(`select t.*, a.name as app_name, u.name as user_name from fhir_token t join fhir_app a on a.id = t.app_id left join "user" u on u.id = t.user_id where t.agency_id = $1 and t.revoked_at is null and a.kind <> 'system' and ($2::uuid is null or t.member_id = $2) and ($3::uuid is null or t.app_id = $3) and (t.access_expires_at > $4 or t.refresh_expires_at > $4) order by t.created_at desc`, [agencyId, where.memberId ?? null, where.appId ?? null, now()]);
  return rows.map((r) => ({ id: r.id, app: r.app_name, app_id: r.app_id, member_id: r.member_id, user_name: r.user_name, connected_at: r.created_at, last_used_at: r.last_used_at, resources: [...resourcesIn(r.scopes), ...servicesIn(r.scopes)], by_account: r.account_id }));
}
export const disconnect = async (agencyId: string, id: string, reason: string) => (await query(`update fhir_token set revoked_at = $3, revoked_reason = $4 where agency_id = $1 and id = $2 and revoked_at is null returning id`, [agencyId, id, now(), reason])).length > 0;
