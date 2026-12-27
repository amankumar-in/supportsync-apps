// Who signs is checked at the moment of signing: the person enters their password or signing PIN again (CLIN-067, CLIN-072). The server asks for it,
// so no screen can forget to. Precedent: electronic signature in Epic and TherapyNotes. An agency may accept one check for a short while.
import { askAgain } from '../../auth/sso.js';
import { hashPassword, verifyPassword } from 'better-auth/crypto';
import { fromNodeHeaders } from 'better-auth/node';
import type { FastifyInstance, FastifyRequest } from 'fastify';
import { z } from 'zod';
import { auth } from '../../auth/auth.js';
import { policyOf } from '../../auth/policy.js';
import { query, queryAs } from '../../db/client.js';
import { scopeNow } from '../../db/scope.js';
import { now } from '../../lib/clock.js';
import { requireMember, type Ctx } from '../../lib/context.js';
import { HttpError } from '../../lib/errors.js';
import { fieldError } from '../../platform/actions.js';
import { audit } from '../../platform/audit.js';
import { isFictionalOnly } from '../platform-console/tenant-info.js';
import { prove, proofWays } from '../portal/step-up.js';
import { wrongEntries } from './signals.js';
import { onlyAsking } from '../../lib/ask-first.js';
import { registerDdl } from '../../platform/ddl.js';

registerDdl(
  `create table if not exists signing_pin (user_id text primary key, hash text not null, updated_at timestamptz not null)`,
  `create table if not exists signing_try (user_id text primary key, failed int not null default 0, locked_until timestamptz)`,
  `create table if not exists signing_ok (user_id text not null, session_id text not null, at timestamptz not null, primary key (user_id, session_id))`,
  `alter table signing_ok add column if not exists meaning text`,
);

/** Every route that puts a staff member's signature on a record. */
export const SIGNING_ROUTES = new Set(['/api/clinical/notes/:id/sign', '/api/clinical/notes/:id/cosign', '/api/clinical/group-sessions/:id/sign-notes', '/api/clinical/responses/:id/sign', '/api/clinical/responses/:id/review', '/api/clinical/supervision-sessions/:id/sign', '/api/clinical/care-plans/:id/submit', '/api/clinical/care-plans/:id/review', '/api/clinical/review-queue/:id/decide', '/api/clinical/notes/:id/amend', '/api/rx/prescriptions/:id/approve', '/api/workforce/supervision/hours/decide', '/api/workforce/supervision/hours/:id/correct']);
/** Downloads that name the people behind a sensitive matter. The password is asked for here whatever the agency chose for signatures. */
export const RELEASE_ROUTES = new Set(['/api/compliance/privacy/:id/affected/report', '/api/compliance/privacy/:id/evidence/:row', '/api/compliance/reports/grievance-log']);
/** Steps of a compliance item that need the password every time, whatever the agency chose for signatures. */
export const GUARDED_STEPS = new Set(['legal_hold:release', 'retention_rule:approve', 'retention_rule:change', 'retention_rule:term', 'retention_rule:remove_term']);
/** Risky steps that ask who is there when nobody proved it in the last 15 minutes: taking many records out, access and security settings, restricted records and
 *  confidential addresses, holds, and sending claims. Signing in counts as proof. Precedent: "sudo mode" of GitHub. A new export or access route is added here (test/security/step-up.test.ts). */
export const STEP_UP_ROUTES = new Set([
  'POST /api/o/:object/export', 'POST /api/o/:object/bulk', 'POST /api/reports/export', 'POST /api/reports/:id/export', 'POST /api/reports/ecm-summary/export', 'POST /api/calendar/booked-time/export', 'GET /api/reports/runs/:id/file', 'GET /api/reports/releases/:id/file', 'POST /api/dashboards/:id/export',
  'POST /api/audit/export', 'POST /api/billing/lists/:list/file', 'POST /api/billing/months/:period/file', 'POST /api/billing/statements/mail-file', 'GET /api/billing/batches/:id/file', 'GET /api/billing/submissions/:id/file', 'GET /api/billing/payer-files/:source/:id',
  'GET /api/forms/:id/export', 'GET /api/esign/report.csv', 'POST /api/exchange/jobs/export', 'GET /api/exchange/files/:id/download', 'POST /api/documents/zip', 'POST /api/data-exports/:id/files/:name', 'POST /api/migrations/:id/files/:file/download',
  'GET /api/migrations/:id/runs/:run/rows', 'POST /api/foster/homes/:id/licensing-file', 'GET /api/time/files/:id', 'GET /api/workforce/training/compliance.csv', 'GET /api/workforce/supervision/hours/:userId/file',
  'POST /api/setup/roles', 'PATCH /api/setup/roles/:id', 'DELETE /api/setup/roles/:id', 'PATCH /api/setup/users/:id', 'POST /api/setup/users/:id/reset-password', 'POST /api/setup/invitations', 'POST /api/workforce/staff/:userId/invitation', 'POST /api/workforce/staff/:userId/enrollment-code', 'POST /api/admin/users/:id/reset-two-step', 'POST /api/admin/users/:id/sign-out', 'PUT /api/admin/security', 'POST /api/admin/users/:id/devices/:device/remove', 'POST /api/setup/roles/:id/restore',
  'GET /api/readiness/export', 'POST /api/automation/rules/:id/enable', 'POST /api/workflow/definitions/:id/publish', 'POST /api/foster/settings/on', 'POST /api/foster/settings/off', 'PUT /api/meds/settings', 'PATCH /api/time/settings', 'POST /api/approvals/processes', 'PUT /api/approvals/processes/:id', 'POST /api/automation/rules/:id/restore', 'POST /api/health-exchange/apps/:id/secret', 'POST /api/compliance/holds', 'POST /api/billing/batches/:id/transmit', 'POST /api/members/:id/portal/grants/:grant/approve',
]);
/** The same for named actions. Opening a record in an emergency is never slowed down; its review is asked for. */
export const STEP_UP_ACTIONS = new Set(['set_program_access', 'create_api_key', 'change_api_key', 'decide_api_key', 'renew_api_key', 'create_webhook', 'change_webhook', 'renew_webhook_secret', 'open_restricted_records', 'export_staff_list', 'decide_restricted_opening', 'set_restricted_emergency', 'review_emergency_access', 'unlock_user', 'request_data_export', 'decide_data_export', 'export_member_record', 'confirm_final_export', 'instruct_agreement_end', 'export_calendar', 'export_quality_results', 'export_setup_history', 'grant_controlled_access', 'remove_offline_device', 'add_staff_role', 'remove_staff_role', 'copy_staff_access', 'move_role_holders', 'set_document_category_access', 'set_access_end', 'set_access_limits', 'show_confidential_address', 'change_confidential_address', 'decide_tag_approval', 'grant_trainee_access', 'set_trainee_hold_access', 'decide_support_access', 'save_rule_access', 'save_rule_destination', 'set_feature', 'restore_setup_change', 'reset_setup_item', 'install_starter_package', 'take_back_package', 'save_identity_provider', 'set_identity_provider_on', 'remove_identity_provider', 'remove_sign_on_domain', 'require_single_sign_on']);
/** Steps about one record or one person that came later than the others. In a demo, where every person is made up, these ask only when the sign-in itself is older than a working day. */
const ABOUT_ONE_RECORD = new Set(['show_confidential_address', 'change_confidential_address', 'decide_tag_approval', 'grant_trainee_access', 'set_trainee_hold_access', 'set_access_limits']);
const DEMO_MINUTES = 12 * 60;
const STEP_UP_MINUTES = 15;
const risky = (request: FastifyRequest) => { const url = request.routeOptions.url ?? ''; return url === '/api/actions/:name' ? STEP_UP_ACTIONS.has((request.params as { name?: string }).name ?? '') : STEP_UP_ROUTES.has(`${request.method} ${url}`); };
/** For a step that is risky only sometimes, such as opening a document marked sensitive: the page asks for the password and sends the request again. */
export async function assertProvenLately(request: FastifyRequest): Promise<void> { if (!(await provenLately(request)) && !(await enoughInDemo(request))) throw new HttpError(403, 'identity_needed', 'Enter your password or signing PIN to go on.'); }
async function provenLately(request: FastifyRequest, minutes = STEP_UP_MINUTES): Promise<boolean> { const s = (await auth.api.getSession({ headers: fromNodeHeaders(request.headers) }))?.session; return s ? provenIn(s.userId, s, minutes) : false; }
const enoughInDemo = async (request: FastifyRequest): Promise<boolean> => isFictionalOnly((await requireMember(request)).agency) && provenLately(request, DEMO_MINUTES);
/** Whether the person proved who they are in this sign-in in the last 15 minutes. Signing in counts. */
export async function provenIn(userId: string, session: { id: string; createdAt: Date | string }, minutes = STEP_UP_MINUTES): Promise<boolean> {
  const from = new Date(now().getTime() - minutes * 60_000);
  // An identity provider may let somebody in from an earlier sign-in of its own: that proves nothing about who sits here now.
  const [quiet] = await queryAs('sign-in', `select 1 from session_fact where session_id = $1 and method = 'sso' and fresh is not true`, [session.id]);
  return (!quiet && new Date(session.createdAt) >= from) || (await queryAs('sign-in', `select 1 from signing_ok where user_id = $1 and session_id = $2 and at >= $3`, [userId, session.id, from])).length > 0;
}
export const provedNow = (userId: string, sessionId: string) => queryAs('sign-in', `insert into signing_ok (user_id, session_id, at) values ($1, $2, $3) on conflict (user_id, session_id) do update set at = excluded.at, meaning = null`, [userId, sessionId, now()]);

/** What a signature can mean. The agency can require staff to say it with every clinical signature (FORM-232); the setting is the one of signature requests. */
export const MEANINGS = ['author', 'reviewer', 'approver'] as const;
const meaningAsked = (agency: { settings?: Record<string, unknown> | null }, url: string) => SIGNING_ROUTES.has(url) && ((agency.settings ?? {}) as { documents?: { require_meaning?: boolean } }).documents?.require_meaning === true;

const guarded = (request: FastifyRequest) => { const p = request.params as { object?: string; step?: string }; return request.routeOptions.url === '/api/compliance/case/:object/:id/:step' && GUARDED_STEPS.has(`${p.object}:${p.step}`); };
/** Deleting a draft asks who is there too (CLIN-081). */
const checked = (request: FastifyRequest) => { const url = request.routeOptions.url ?? ''; return SIGNING_ROUTES.has(url) || RELEASE_ROUTES.has(url) || guarded(request) || (url === '/api/actions/:name' && (request.params as { name?: string }).name === 'delete_draft_note'); };
const TRIES = 5; const LOCK_MINUTES = 15; /** How long a check waits for its signature when each signature is checked. */ const ONE_SIGNATURE_MINUTES = 2;

const sessionOf = async (request: FastifyRequest) => (await auth.api.getSession({ headers: fromNodeHeaders(request.headers) }))?.session.id ?? null;
const passwordOf = async (userId: string) => (await queryAs<{ password: string | null }>('sign-in', `select password from account where user_id = $1 and password is not null limit 1`, [userId]))[0]?.password ?? null;

const identityNoted = (ctx: Ctx, right: boolean) => audit({ agencyId: ctx.agency.id, userId: ctx.user.id, userName: ctx.user.name, action: 'identity_check', object: 'security', recordId: ctx.user.id, outcome: right ? 'allowed' : 'refused', summary: right ? 'Identity confirmed' : 'Wrong password or signing PIN', ip: ctx.ip, userAgent: ctx.userAgent });

/** Compares what was typed with the password or the PIN. Wrong entries are counted; too many lock signing, not the account. */
export async function checkIdentity(ctx: Ctx, secret: string, sessionId: string, allowPin = true): Promise<void> {
  // The try is counted before the answer is known, in one step: many guesses sent at the same moment are many tries.
  const [t] = await queryAs<{ failed: number; locked_until: Date | null }>('sign-in', 
    `insert into signing_try as s (user_id, failed) values ($1, 1) on conflict (user_id) do update set failed = case when s.locked_until <= $2 then 1 else s.failed + 1 end, locked_until = case when s.locked_until <= $2 then null else s.locked_until end returning failed, locked_until`, [ctx.user.id, now()]);
  const locked = (until: Date) => new HttpError(429, 'signing_locked', `Too many wrong entries. Try again in ${Math.max(1, Math.ceil((new Date(until).getTime() - now().getTime()) / 60_000))} minutes.`);
  if (t!.locked_until) throw locked(t!.locked_until);
  if (t!.failed > TRIES) throw locked(new Date(now().getTime() + LOCK_MINUTES * 60_000));
  const [pin] = allowPin ? await queryAs<{ hash: string }>('sign-in', `select hash from signing_pin where user_id = $1`, [ctx.user.id]) : []; const password = await passwordOf(ctx.user.id);
  const right = (pin && /^\d{4,12}$/.test(secret) && (await verifyPassword({ hash: pin.hash, password: secret }))) || (password !== null && (await verifyPassword({ hash: password, password: secret })));
  if (!right) {
    const lock = t!.failed >= TRIES;
    if (lock) await queryAs('sign-in', `update signing_try set locked_until = $2 where user_id = $1`, [ctx.user.id, new Date(now().getTime() + LOCK_MINUTES * 60_000)]);
    if (lock) await audit({ agencyId: ctx.agency.id, userId: ctx.user.id, userName: ctx.user.name, action: 'update', object: 'security', recordId: ctx.user.id, summary: `Signing locked for ${LOCK_MINUTES} minutes after ${TRIES} wrong entries`, ip: ctx.ip, userAgent: ctx.userAgent });
    if (lock) await wrongEntries(ctx.agency.id, ctx.user.id, TRIES);
    await identityNoted(ctx, false); throw fieldError('secret', allowPin && pin ? 'That is not your password or signing PIN.' : 'Incorrect password.');
  }
  await identityNoted(ctx, true); await queryAs('sign-in', `delete from signing_try where user_id = $1`, [ctx.user.id]); await queryAs('sign-in', `insert into signing_ok (user_id, session_id, at) values ($1, $2, $3) on conflict (user_id, session_id) do update set at = excluded.at, meaning = null`, [ctx.user.id, sessionId, now()]);
}

/** The check each running signature used up. */
const used = new WeakMap<FastifyRequest, { userId: string; session: string; at: Date; meaning: string | null }>();

/** Whether a password or a signing PIN is there to type. Whoever only signs in through an identity provider has neither. */
const hasSecret = async (userId: string) => (await passwordOf(userId)) !== null || (await queryAs('sign-in', `select 1 from signing_pin where user_id = $1`, [userId])).length > 0;

export function registerSigning(app: FastifyInstance): void {
  app.addHook('preHandler', async (request) => {
    if (onlyAsking()) return; // the password is asked when the step is done
    const step = guarded(request); const release = step || RELEASE_ROUTES.has(request.routeOptions.url ?? ''); if (request.method !== 'POST' || !checked(request)) return;
    const ctx = await requireMember(request); const { signingCheck, signingMinutes } = policyOf(ctx.agency); const meaning = meaningAsked(ctx.agency, request.routeOptions.url ?? ''); if (signingCheck === 'off' && !release && !meaning) return;
    // Returning work to its author signs nothing.
    if ((request.body as { decision?: string } | null)?.decision === 'returned' || (request.body as { approve?: boolean } | null)?.approve === false) return;
    const session = await sessionOf(request); const each = signingCheck === 'each' || release || meaning; const minutes = each ? ONE_SIGNATURE_MINUTES : signingMinutes;
    // The check is used up before the signature, in one step, so that two signatures sent at the same moment can't share it. A file that names people always uses up its own.
    const from = new Date(now().getTime() - minutes * 60_000);
    const [ok] = await queryAs<{ at: Date; meaning: string | null }>('sign-in', each ? `delete from signing_ok where user_id = $1 and session_id = $2 and at >= $3${meaning ? ' and meaning is not null' : ''} returning at, meaning` : `select at, meaning from signing_ok where user_id = $1 and session_id = $2 and at >= $3`, [ctx.user.id, session, from]);
    if (ok && each) used.set(request, { userId: ctx.user.id, session: session!, at: ok.at, meaning: ok.meaning });
    const trace = scopeNow()?.trace; if (meaning && ok && trace) trace.meaning = ok.meaning!;
    if (!ok && meaning) throw Object.assign(new HttpError(403, 'identity_needed', 'Choose what your signature means, and enter your password or signing PIN to sign.'), { fields: [{ path: 'meaning', message: 'Choose what your signature means.' }] });
    if (!ok) throw new HttpError(403, 'identity_needed', step ? 'Enter your password or signing PIN to continue.' : release ? 'Enter your password or signing PIN to download this file.' : 'Enter your password or signing PIN to sign.');
  });
  app.addHook('preHandler', async (request) => {
    if (onlyAsking()) return; // the password is asked when the step is done
    if (!risky(request) || (await provenLately(request))) return; await requireMember(request);
    if (ABOUT_ONE_RECORD.has((request.params as { name?: string } | undefined)?.name ?? '') && (await enoughInDemo(request))) return;
    throw new HttpError(403, 'identity_needed', 'Enter your password or signing PIN to go on.');
  });
  // A signature that was refused gives the check back, so the person fixes the note and does not type twice. Its time stays the same, and a newer check wins.
  app.addHook('onResponse', async (request, reply) => {
    const u = used.get(request); if (!u || reply.statusCode < 400) return; used.delete(request);
    await queryAs('sign-in', `insert into signing_ok (user_id, session_id, at, meaning) values ($1, $2, $3, $4) on conflict (user_id, session_id) do nothing`, [u.userId, u.session, u.at, u.meaning]);
  });
  const secret = z.object({ secret: z.string().min(1, 'Password is required.').max(200) });
  // A passkey proves the same in one touch. The challenge is made for this sign-in and the person's own passkeys only.
  app.get('/api/security/signing/passkey', async (request) => { const ctx = await requireMember(request); const session = (await sessionOf(request))!;
    return { passkey: (await proofWays(request)).passkey, sso: await askAgain(session), secret: await hasSecret(ctx.user.id) }; });
  app.post('/api/security/signing/check', async (request) => { 
    const ctx = await requireMember(request); const session = (await sessionOf(request))!; const key = (request.body as { passkey?: unknown } | null)?.passkey;
    const { meaning } = z.object({ meaning: z.enum(MEANINGS).optional() }).parse({ meaning: (request.body as { meaning?: unknown } | null)?.meaning });
    const said = async () => { if (meaning) { await queryAs('sign-in', `update signing_ok set meaning = $3 where user_id = $1 and session_id = $2`, [ctx.user.id, session, meaning]); await audit({ agencyId: ctx.agency.id, userId: ctx.user.id, userName: ctx.user.name, action: 'identity_check', object: 'security', recordId: ctx.user.id, summary: `Signs as ${meaning}`, ip: ctx.ip, userAgent: ctx.userAgent }); } return { ok: true }; };
    if (key) { try { await prove(request, { passkey: key }); } catch (e) { await identityNoted(ctx, false); throw e; } await identityNoted(ctx, true); await provedNow(ctx.user.id, session); return said(); }
    // Whoever just confirmed with the agency's identity provider says here what the signature means. Only a proof of this sign-in, minutes old and not yet used, is enough.
    if (meaning && (request.body as { secret?: unknown }).secret === undefined) {
      const [fresh] = await queryAs('sign-in', `select 1 from signing_ok where user_id = $1 and session_id = $2 and at >= $3 and meaning is null`, [ctx.user.id, session, new Date(now().getTime() - ONE_SIGNATURE_MINUTES * 60_000)]);
      if (!fresh) throw fieldError('meaning', 'Confirm that it is you first.'); return said();
    }
    await checkIdentity(ctx, secret.parse(request.body).secret, session); return said();
  });
  app.get('/api/security/signing', async (request) => { const ctx = await requireMember(request); return { pin: (await queryAs('sign-in', `select 1 from signing_pin where user_id = $1`, [ctx.user.id])).length > 0 }; });
  app.post('/api/security/signing/pin', async (request) => {
    const ctx = await requireMember(request); const b = z.object({ password: z.string().min(1, 'Password is required.').max(200), pin: z.string().regex(/^\d{4,12}$/, 'Use 4 to 12 digits.').nullable() }).parse(request.body);
    await checkIdentity(ctx, b.password, (await sessionOf(request))!, false).catch((e) => { if (e instanceof HttpError && e.statusCode === 400) throw fieldError('password', 'Incorrect password.'); throw e; });
    if (b.pin && (/^(\d)\1+$/.test(b.pin) || '01234567890'.includes(b.pin) || '09876543210'.includes(b.pin))) throw fieldError('pin', 'Choose digits that are harder to guess.');
    if (b.pin) await queryAs('sign-in', `insert into signing_pin (user_id, hash, updated_at) values ($1, $2, $3) on conflict (user_id) do update set hash = excluded.hash, updated_at = excluded.updated_at`, [ctx.user.id, await hashPassword(b.pin), now()]); else await queryAs('sign-in', `delete from signing_pin where user_id = $1`, [ctx.user.id]);
    await audit({ agencyId: ctx.agency.id, userId: ctx.user.id, userName: ctx.user.name, action: 'update', object: 'security', recordId: ctx.user.id, summary: b.pin ? 'Signing PIN set' : 'Signing PIN removed', ip: ctx.ip, userAgent: ctx.userAgent }); return { pin: Boolean(b.pin) };
  });
}
