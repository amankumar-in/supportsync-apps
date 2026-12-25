// Single sign-on: the staff of an agency sign in with the agency's own identity provider (Microsoft Entra ID, Google Workspace, Okta or another), by OpenID Connect or SAML 2.0.
// The provider says who somebody is, and never what they may do: people are added on Staff, and roles stand here. A sign-in made through an agency's provider opens that agency and nothing
// else: not another agency of the same person, not the member website, not the console. When the provider does not say that a second factor was used, our own passkey is asked for.
// Precedent: the single sign-on pages of Google Workspace and Slack, and the enterprise connections of Okta.
//
// The way: start (a question kept for ten minutes, bound to this browser) -> the provider -> callback or acs (the answer is checked, kept under a ticket) -> finish (the browser that asked takes it).
// The answer of a SAML provider comes as a form from another website, where the browser holds its cookies back. That is why it is taken in a step of its own.
import { createHash, randomBytes } from 'node:crypto';
import type { BetterAuthPlugin } from 'better-auth';
import { APIError, createAuthEndpoint, getSessionFromCtx } from 'better-auth/api';
import { setSessionCookie } from 'better-auth/cookies';
import type { FastifyInstance } from 'fastify';
import { z } from 'zod';
import { query, queryAs } from '../db/client.js';
import { inAgency } from '../db/scope.js';
import { env } from '../env.js';
import { now } from '../lib/clock.js';
import { logFailure } from '../lib/errors.js';
import { openText } from '../lib/seal.js';
import { audit } from '../platform/audit.js';
import { holdersOf } from '../platform/by-role.js';
import { registerDdl } from '../platform/ddl.js';
import { abroad, type From, type Sso } from './devices.js';
import { countryOf, placeOf, recordSignIn } from './events.js';
import { policyOf } from './policy.js';
import { oidcReceive, oidcStart, ourMetadata, samlReceive, samlStart, SsoProblem, type Identity, type OidcConfig, type Preset, type Provider, type SamlConfig } from './sso-protocols.js';

registerDdl(
  // One identity provider of an agency. `status`: `draft` until it was tested, `on`, or `off`. The secret is sealed and never shown again.
  `create table if not exists sso_provider (id uuid primary key default gen_random_uuid(), agency_id uuid not null references agency(id) on delete cascade, name text not null, kind text not null, preset text not null, config jsonb not null, secret text, secret_ends_on date,
     status text not null default 'draft', /* The last test after the settings changed: when, by whom, and what the provider said. */ tested jsonb, created_by text, created_at timestamptz not null, updated_at timestamptz not null, deleted_at timestamptz)`,
  `create index if not exists sso_provider_agency on sso_provider (agency_id)`,
  // An email domain of the agency. It counts once the agency has shown, with a line in the domain's own settings, that the domain is its own.
  `create table if not exists sso_domain (id uuid primary key default gen_random_uuid(), agency_id uuid not null references agency(id) on delete cascade, provider_id uuid not null references sso_provider(id) on delete cascade, domain text not null, token text not null, verified_at timestamptz, checked_at timestamptz, created_at timestamptz not null, unique (provider_id, domain))`,
  `create index if not exists sso_domain_name on sso_domain (domain) where verified_at is not null`,
  // Which person an account at the provider is. Found by the verified email once, and by the provider's own ID from then on.
  `create table if not exists sso_link (id uuid primary key default gen_random_uuid(), agency_id uuid not null references agency(id) on delete cascade, provider_id uuid not null references sso_provider(id) on delete cascade, user_id text not null, subject text not null, created_at timestamptz not null, last_used_at timestamptz, unique (provider_id, subject), unique (provider_id, user_id))`,
  `create table if not exists sso_request (id uuid primary key default gen_random_uuid(), agency_id uuid not null references agency(id) on delete cascade, provider_id uuid not null references sso_provider(id) on delete cascade, purpose text not null, state text not null unique, mark text not null, nonce text, verifier text, request_id text,
     user_id text, session_id text, created_at timestamptz not null, answered_at timestamptz, ticket text unique, identity jsonb, problem jsonb, finished_at timestamptz)`,
);

/** unlock: opens a locked screen. again: proves who is there before a signature or a sensitive step. */
export type Purpose = 'sign_in' | 'unlock' | 'again' | 'test';
const QUESTION_MINUTES = 10; const TICKET_MINUTES = 3; const COOKIE = 'ss_sso';
const mark = (value: string) => createHash('sha256').update(value).digest('hex'); const random = () => randomBytes(32).toString('base64url');
const minutesAgo = (n: number) => new Date(now().getTime() - n * 60_000);
interface Row { id: string; agency_id: string; agency: string; name: string; kind: 'oidc' | 'saml'; preset: Preset; config: OidcConfig | SamlConfig; secret: string | null; status: 'draft' | 'on' | 'off'; updated_at: Date; domains: string[]; settings: Record<string, unknown>; tested: { fresh?: boolean } | null }

const PROVIDER = `select p.id, p.agency_id, a.name as agency, p.name, p.kind, p.preset, p.config, p.secret, p.status, p.updated_at, p.tested, a.settings, coalesce((select array_agg(d.domain) from sso_domain d where d.provider_id = p.id and d.verified_at is not null), '{}') as domains
  from sso_provider p join agency a on a.id = p.agency_id where p.deleted_at is null and a.status not in ('closed', 'suspended')`;
async function providerOf(id: string): Promise<Row | null> { return (await queryAs<Row>('sign-in', `${PROVIDER} and p.id = $1`, [id]))[0] ?? null; }
const forProtocol = (r: Row): Provider => ({ id: r.id, agency_id: r.agency_id, kind: r.kind, preset: r.preset, config: r.config, secret: r.secret ? openText('sso-secret', r.id, r.secret) : null, domains: r.domains, stamp: new Date(r.updated_at).toISOString() });
const domainOf = (email: string) => email.trim().toLowerCase().split('@')[1] ?? '';

/** The providers that serve an email address. It says that an organization uses single sign-on, never whether the person has an account. */
export async function providersFor(email: string): Promise<Array<{ id: string; name: string; agency: string }>> {
  const domain = domainOf(email); if (!domain) return [];
  return (await queryAs<Row>('sign-in', `${PROVIDER} and p.status = 'on' and exists (select 1 from sso_domain d where d.provider_id = p.id and d.domain = $1 and d.verified_at is not null) order by a.name, p.name`, [domain])).map((r) => ({ id: r.id, name: r.name, agency: r.agency }));
}

async function begin(provider: Row, purpose: Purpose, browser: string, who: { userId?: string; sessionId?: string; email?: string | null }): Promise<string> {
  const state = random(); const nonce = random(); const verifier = random(); const again = purpose !== 'sign_in';
  const p = forProtocol(provider); let url: string; let requestId: string | null = null;
  if (p.kind === 'oidc') url = await oidcStart(p, { state, nonce, verifier, again, email: who.email ?? null });
  else { const s = await samlStart(p, { state, again }); url = s.url; requestId = s.requestId; }
  await queryAs('sign-in', `delete from sso_request where created_at < $1`, [minutesAgo(24 * 60)]);
  await queryAs('sign-in', `insert into sso_request (agency_id, provider_id, purpose, state, mark, nonce, verifier, request_id, user_id, session_id, created_at) values ($1,$2,$3,$4,$5,$6,$7,$8,$9,$10,$11)`, [provider.agency_id, provider.id, purpose, state, mark(browser), nonce, verifier, requestId, who.userId ?? null, who.sessionId ?? null, now()]);
  return url;
}

/** Takes the provider's answer and keeps it for the browser that asked. Gives the address to go on to. Each question is answered once. */
async function answered(providerId: string, state: string | null, read: (p: Provider, q: { state: string; nonce: string; verifier: string; request_id: string; created_at: Date }) => Promise<Identity>): Promise<string> {
  const page = `${env.WEB_ORIGINS[0]}/sign-in/sso`;
  const [q] = state ? await queryAs<{ id: string; state: string; nonce: string; verifier: string; request_id: string; created_at: Date }>('sign-in', `update sso_request set answered_at = $3 where state = $1 and provider_id = $2 and answered_at is null and created_at > $4 returning *`, [state, providerId, now(), minutesAgo(QUESTION_MINUTES)]) : [];
  if (!q) return `${page}?problem=expired`;
  const provider = await providerOf(providerId); let identity: Identity | null = null; let problem: { code: string; message: string } | null = null;
  try { if (!provider) throw new SsoProblem('off', 'This single sign-on is no longer used.'); identity = await read(forProtocol(provider), q); }
  catch (e) { if (!(e instanceof SsoProblem)) logFailure('An answer of an identity provider could not be read')(e); problem = e instanceof SsoProblem ? { code: e.code, message: e.message } : { code: 'not_valid', message: 'The answer of the identity provider could not be checked. Your administrator can test the connection.' }; }
  const ticket = random(); await queryAs('sign-in', `update sso_request set ticket = $2, identity = $3, problem = $4, nonce = null, verifier = null where id = $1`, [q.id, mark(ticket), identity ? JSON.stringify(identity) : null, problem ? JSON.stringify(problem) : null]);
  return `${page}?ticket=${ticket}`;
}

/** The two addresses a provider answers to, and what we are to it. */
export function ssoRoutes(app: FastifyInstance): void {
  app.get<{ Params: { id: string } }>('/api/auth/sso/callback/:id', async (request, reply) => { const search = request.url.split('?')[1] ?? ''; return reply.redirect(await answered(id(request.params.id), new URLSearchParams(search).get('state'), (p, q) => oidcReceive(p, search, q)), 303); });
  app.register(async (scope) => {
    scope.addContentTypeParser('application/x-www-form-urlencoded', { parseAs: 'string', bodyLimit: 1024 * 1024 }, (_request, body, done) => done(null, new URLSearchParams(body as string)));
    scope.post<{ Params: { id: string } }>('/api/auth/sso/acs/:id', async (request, reply) => {
      const form = request.body instanceof URLSearchParams ? request.body : new URLSearchParams(); const answer = form.get('SAMLResponse'); const provider = id(request.params.id);
      // Started from the provider's own list of applications: nobody asked, so the answer proves nothing. The sign-in starts here instead and the provider answers again without a click.
      const [asked] = await queryAs('sign-in', `select 1 from sso_request where state = $1`, [form.get('RelayState') ?? '']);
      if (!asked && answer) return reply.redirect(`${env.WEB_ORIGINS[0]}/sign-in/sso?provider=${provider}`, 303);
      return reply.redirect(await answered(provider, form.get('RelayState'), (p, q) => samlReceive(p, answer ?? '', { requestId: q.request_id, at: new Date(q.created_at) })), 303);
    });
  });
  app.get<{ Params: { id: string } }>('/api/auth/sso/metadata/:id', async (request, reply) => reply.header('content-type', 'application/samlmetadata+xml; charset=utf-8').header('content-disposition', 'attachment; filename="supportsync-metadata.xml"').send(ourMetadata(id(request.params.id))));
}
const id = (v: string) => (z.string().uuid().safeParse(v).success ? v : '00000000-0000-0000-0000-000000000000');

/** Who at this agency the account at the provider is. Throws the sentence for the person. */
async function personFor(p: Row, who: Identity): Promise<{ id: string; name: string; email: string }> {
  const gone = () => new SsoProblem('not_staff', `This account is not on the staff list of ${p.agency}. Ask your administrator to add you with this email.`);
  const active = async (userId: string) => (await queryAs<{ id: string; name: string; email: string; status: string }>('sign-in', `select u.id, u.name, u.email, m.status from membership m join "user" u on u.id = m.user_id where m.agency_id = $1 and m.user_id = $2`, [p.agency_id, userId]))[0];
  const [link] = await queryAs<{ user_id: string }>('sign-in', `update sso_link set last_used_at = $3 where provider_id = $1 and subject = $2 returning user_id`, [p.id, who.subject, now()]);
  if (link) { const u = await active(link.user_id); if (u?.status !== 'active') throw gone(); return u; }
  if (!who.email) throw new SsoProblem('no_email', 'The identity provider did not send your email. Your administrator can add it to what the provider sends.');
  if (!p.domains.includes(domainOf(who.email))) throw new SsoProblem('other_domain', `Sign in with your ${p.agency} email.`);
  const [found] = await queryAs<{ id: string }>('sign-in', `select id from "user" where lower(email) = $1`, [who.email]); let u = found ? await active(found.id) : undefined; if (!u) throw gone();
  // An address that somebody else had before is another account at the provider. It is not let in as the first person.
  if ((await queryAs('sign-in', `select 1 from sso_link where provider_id = $1 and user_id = $2`, [p.id, u.id])).length) throw new SsoProblem('other_account', 'This email belongs to another account here. Ask your administrator to reset your sign-in.');
  // Somebody who was added and has not joined yet joins with this: the agency's own provider says who they are, as the enrollment code would.
  if (u.status === 'invited') { const { joinWithSso } = await import('../modules/workforce/access.js'); if (await inAgency(p.agency_id, () => joinWithSso(p.agency_id, u!.id, u!.email))) u = await active(u.id); }
  if (u?.status !== 'active') throw gone();
  await queryAs('sign-in', `insert into sso_link (agency_id, provider_id, user_id, subject, created_at, last_used_at) values ($1,$2,$3,$4,$5,$5)`, [p.agency_id, p.id, u.id, who.subject, now()]);
  await inAgency(p.agency_id, () => audit({ agencyId: p.agency_id, userId: u!.id, userName: u!.name, action: 'update', object: 'security', recordId: u!.id, summary: `Signed in through ${p.name} for the first time` }));
  return u;
}

const stop = (code: string, message: string): never => { throw new APIError('FORBIDDEN', { code: code.toUpperCase(), message }); };
const visitor = (h: Headers | undefined): From => ({ ip: h?.get('cf-connecting-ip') ?? h?.get('x-forwarded-for')?.split(',')[0]?.trim() ?? null, userAgent: h?.get('user-agent') ?? null, country: countryOf(h?.get('cf-ipcountry')), place: placeOf(h) });
/** What a finished sign-in brings to `sessionOpened`, by the new session. */
export const opened = new Map<string, Sso>();

export const ssoPlugin = () => ({
  id: 'agency-sso',
  endpoints: {
    ssoFind: createAuthEndpoint('/sso/find', { method: 'POST', body: z.object({ email: z.string().max(254) }) }, async (ctx) => ctx.json({ providers: await providersFor(ctx.body.email) })),
    ssoStart: createAuthEndpoint('/sso/start', { method: 'POST', body: z.object({ provider_id: z.uuid(), purpose: z.enum(['sign_in', 'unlock', 'again', 'test']).default('sign_in'), email: z.string().max(254).nullish() }) }, async (ctx) => {
      const { purpose } = ctx.body; const provider = await providerOf(ctx.body.provider_id); if (!provider || (purpose !== 'test' && provider.status !== 'on')) return stop('sso_off', 'This single sign-on is not turned on.');
      const found = purpose === 'sign_in' ? null : await getSessionFromCtx(ctx).catch(() => null); if (purpose !== 'sign_in' && !found) throw new APIError('UNAUTHORIZED', { code: 'UNAUTHENTICATED', message: 'Sign in to continue.' });
      if (purpose === 'test' && !(await queryAs('sign-in', `select 1 from membership m where m.agency_id = $1 and m.user_id = $2 and m.status = 'active' and 'setup.customize' = any(held_permissions(m.agency_id, m.user_id))`, [provider!.agency_id, found!.user.id])).length) return stop('not_allowed', 'Only an administrator of the agency can test this.');
      const known = await ctx.getSignedCookie(COOKIE, ctx.context.secret); const browser = known || random();
      if (!known) await ctx.setSignedCookie(COOKIE, browser, ctx.context.secret, { path: '/', maxAge: 3600, httpOnly: true, sameSite: 'lax', secure: env.BETTER_AUTH_URL.startsWith('https:') });
      try { return ctx.json({ url: await begin(provider!, purpose, browser, { userId: found?.user.id, sessionId: found?.session.id, email: ctx.body.email ?? found?.user.email }) }); }
      catch (e) { if (e instanceof SsoProblem) return stop(e.code, e.message); throw e; }
    }),
    ssoFinish: createAuthEndpoint('/sso/finish', { method: 'POST', body: z.object({ ticket: z.string().max(100) }) }, async (ctx) => {
      const browser = await ctx.getSignedCookie(COOKIE, ctx.context.secret); const from = visitor(ctx.headers);
      const [q] = browser ? await queryAs<{ provider_id: string; purpose: Purpose; user_id: string | null; session_id: string | null; identity: Identity | null; problem: { code: string; message: string } | null }>('sign-in', `update sso_request set finished_at = $3 where ticket = $1 and mark = $2 and finished_at is null and answered_at > $4 returning *`, [mark(ctx.body.ticket), mark(browser), now(), minutesAgo(TICKET_MINUTES)]) : [];
      if (!q) return stop('sso_expired', 'That took too long. Start again.');
      const p = (await providerOf(q.provider_id))!; const who = q.identity; let user: { id: string; name: string; email: string } | null = null;
      const failed = async (code: string, message: string) => { await recordSignIn({ email: who?.email ?? null, userId: user?.id ?? q.user_id, ...from, outcome: 'failed', method: 'sso', detail: message, agencyId: q.provider_id && p ? p.agency_id : null }).catch(logFailure('A sign-in could not be recorded')); return stop(code, message); };
      if (!p) return stop('sso_off', 'This single sign-on is no longer used.');
      if (q.purpose === 'test') {
        const tested = { at: now().toISOString(), by: q.user_id, ok: Boolean(who), problem: q.problem?.message ?? null, email: who?.email ?? null, name: who?.name ?? null, mfa: who?.mfa ?? null, fresh: who?.fresh ?? null, person: who ? await namedBy(p, who) : null };
        await queryAs('sign-in', `update sso_provider set tested = $2 where id = $1`, [p.id, JSON.stringify(tested)]); return ctx.json({ purpose: q.purpose, ok: tested.ok, message: tested.problem });
      }
      if (q.problem || !who) return failed(q.problem?.code ?? 'not_valid', q.problem?.message ?? 'Try again.');
      if (p.status !== 'on') return failed('sso_off', 'This single sign-on is not turned on.');
      try { user = await personFor(p, who); } catch (e) { if (e instanceof SsoProblem) return failed(e.code, e.message); throw e; }
      if (await abroad(user.id, from)) return failed('outside_us', 'Your agency allows sign-in only from the United States.');
      if (q.purpose !== 'sign_in') {
        const here = await getSessionFromCtx(ctx).catch(() => null);
        if (!here || here.session.id !== q.session_id || user.id !== q.user_id) return failed('other_person', 'That is another account. Sign in as the person who is signed in here.');
        if (!who.fresh) return failed('not_fresh', `${p.name} did not ask you to sign in again, so this does not prove that it is you. Use your passkey or password.`);
        const { unlockSession } = await import('./sessions.js'); const { provedNow } = await import('../modules/security/signing.js'); if (q.purpose === 'unlock') await unlockSession(here.session.id); else await provedNow(user.id, here.session.id);
        await inAgency(p.agency_id, () => audit({ agencyId: p.agency_id, userId: user!.id, userName: user!.name, action: 'identity_check', object: 'security', recordId: user!.id, outcome: 'allowed', summary: `Identity confirmed with ${p.name}`, ip: from.ip, userAgent: from.userAgent }));
        return ctx.json({ purpose: q.purpose, ok: true, message: null });
      }
      const full = await ctx.context.internalAdapter.findUserById(user.id); const session = await ctx.context.internalAdapter.createSession(user.id, true); opened.set(session.id, { provider: p.id, second: who.mfa ? 'provider' : null, fresh: who.fresh });
      await setSessionCookie(ctx, { session, user: full! }, true);
      await recordSignIn({ email: user.email, userId: user.id, ...from, outcome: 'success', method: 'sso', agencyId: p.agency_id }).catch(logFailure('A sign-in could not be recorded'));
      return ctx.json({ purpose: q.purpose, ok: true, message: null, agency_id: p.agency_id });
    }),
  },
}) satisfies BetterAuthPlugin;

/** For the page after a test: whose staff record this account would open, or null. Nothing is linked by a test. */
async function namedBy(p: Row, who: Identity): Promise<string | null> {
  const [r] = await queryAs<{ name: string }>('sign-in', `select u.name from membership m join "user" u on u.id = m.user_id where m.agency_id = $1 and m.status in ('active', 'invited') and (m.user_id = (select user_id from sso_link where provider_id = $2 and subject = $3) or lower(u.email) = $4) limit 1`, [p.agency_id, p.id, who.subject, who.email]); return r?.name ?? null;
}

/** The provider of a sign-in, for unlocking the screen and proving again who is there. Null when it cannot ask the person anew. */
export async function askAgain(sessionId: string): Promise<{ id: string; name: string } | null> {
  const [r] = await queryAs<{ id: string; name: string }>('sign-in', `select p.id, p.name from session_fact f join sso_provider p on p.id = f.sso_provider where f.session_id = $1 and p.status = 'on' and p.deleted_at is null and (p.tested->>'fresh')::boolean`, [sessionId]); return r ?? null;
}

/** An agency that requires single sign-on keeps named administrators who can sign in with their own passkey when the provider is down. The privacy officer hears of each use. */
export async function localAdminUsed(userId: string, method: string, from: From): Promise<void> {
  if (method === 'sso') return;
  const rows = await queryAs<{ agency_id: string; name: string; settings: Record<string, unknown> }>('sign-in', `select m.agency_id, u.name, a.settings from membership m join agency a on a.id = m.agency_id join "user" u on u.id = m.user_id where m.user_id = $1 and m.status = 'active' and (a.settings->'security'->>'ssoRequired')::boolean`, [userId]);
  for (const r of rows) if (method === 'passkey' && policyOf(r).ssoLocalAdmins.includes(userId)) await inAgency(r.agency_id, async () => {
    await audit({ agencyId: r.agency_id, userId, userName: r.name, action: 'identity_check', object: 'security', recordId: userId, outcome: 'allowed', summary: 'Signed in with the passkey of a local administrator, past single sign-on', ip: from.ip, userAgent: from.userAgent });
    const officers = (await holdersOf(r.agency_id, ['privacy_officer'])).map((o) => o.user_id); const told = officers.length ? officers : (await query<{ user_id: string }>(`select user_id from membership m where agency_id = $1 and status = 'active' and 'setup.users' = any(held_permissions(m.agency_id, m.user_id))`, [r.agency_id])).map((x) => x.user_id);
    await (await import('../modules/scheduling/notify.js')).notifyUsers(r.agency_id, told, { kind: 'info', title: `${r.name} signed in without single sign-on`, body: 'They are one of the administrators who may do this when the identity provider is down. Ask them why it was needed.', link: '/admin/security?tab=history' });
  });
}
