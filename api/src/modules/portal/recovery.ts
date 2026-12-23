// A new password from an emailed link needs a second proof (PORT-035, 039): a code texted to the number on file, or a one-time code a staff
// member gives after checking who the person is. The link alone changes nothing. Precedent: account recovery in MyChart, which asks
// for a code besides the link. Without either, the person goes to the agency. Staff accounts keep their own reset.
import { createHash, randomInt } from 'node:crypto';
import { query } from '../../db/client.js';
import { now } from '../../lib/clock.js';
import { badRequest, HttpError, logFailure, notFound } from '../../lib/errors.js';
import { audit } from '../../platform/audit.js';
import type { Ctx } from '../../lib/context.js';
import { sendToPerson } from '../messaging/send.js';
import { IDENTITY_METHODS, logEvent } from './service.js';

const TEXT_MINUTES = 10; const STAFF_MINUTES = 60; const TRIES = 5; const TEXTS_AN_HOUR = 3;
const hash = (code: string) => createHash('sha256').update(code).digest('hex');

interface Account { id: string; agency_id: string; kind: string; member_id: string | null; contact_id: string | null }
/** The sign-ins to the member website of one person, with who to reach for each. */
const accountsOf = (userId: string) => query<Account>(
  `select pa.id, pa.agency_id, pa.kind, pa.member_id, (select g.contact_id from portal_grant g where g.account_id = pa.id limit 1) as contact_id
     from portal_account pa where pa.user_id = $1 order by (pa.status = 'active') desc, pa.created_at`, [userId]);
const reach = (a: Account) => (a.kind === 'member' && a.member_id ? { memberId: a.member_id } : a.contact_id ? { helperId: a.contact_id } : null);

/** Whether this person's new password needs the second proof: a member or a helper who does not also work here. */
export async function needsProof(userId: string): Promise<boolean> {
  const [row] = await query<{ ok: boolean }>(`select exists (select 1 from portal_account where user_id = $1)
    and not exists (select 1 from membership where user_id = $1) and not exists (select 1 from pc_operator where user_id = $1) as ok`, [userId]);
  return row?.ok === true;
}

/** Who an unexpired reset link belongs to. */
export const userOfToken = async (token: string) => (await query<{ value: string }>(`select value from verification where identifier = $1 and expires_at > now()`, [`reset-password:${token}`]))[0]?.value ?? null;

async function newCode(userId: string, agencyId: string, channel: 'text' | 'staff', by: string | null, method: string | null): Promise<string> {
  const code = String(randomInt(0, 1_000_000)).padStart(6, '0'); const at = now();
  await query(`insert into portal_recovery (user_id, agency_id, code_hash, channel, created_by, identity_method, created_at, expires_at) values ($1,$2,$3,$4,$5,$6,$7,$8)`,
    [userId, agencyId, hash(code), channel, by, method, at, new Date(at.getTime() + (channel === 'text' ? TEXT_MINUTES : STAFF_MINUTES) * 60_000)]);
  return code;
}

const words = (code: string) => ({ en: `Your code is ${code}. It works for ${TEXT_MINUTES} minutes. If you did not ask for it, call us.`, es: `Su código es ${code}. Sirve por ${TEXT_MINUTES} minutos. Si no lo pidió, llámenos.` });
const askText = async (a: Account, code: string, dry: boolean) => {
  const to = reach(a); if (!to) return false;
  const answer = await sendToPerson({ agencyId: a.agency_id, userId: null, to, channel: 'sms', use: 'sign_in_code', words: words(code), urgent: 'The person asked for a password code a moment ago.', ask: dry }).catch(logFailure('Recovery code'));
  return answer?.sent === true || Boolean(dry && answer && 'checks' in answer && !answer.reasons.length);
};

/** What the new-password page must ask for. A dead link asks for nothing: saving then says the link is dead. */
export async function recoveryStart(token: string) {
  const userId = await userOfToken(token);
  if (!userId || !(await needsProof(userId))) return { code_needed: false, can_text: false };
  const [account] = await accountsOf(userId);
  return { code_needed: true, can_text: account ? await askText(account, '000000', true) : false };
}

export async function textCode(token: string) {
  const userId = await userOfToken(token);
  if (!userId || !(await needsProof(userId))) throw badRequest('This link no longer works.');
  const [account] = await accountsOf(userId);
  if (!account) return { sent: false };
  const [recent] = await query<{ n: number }>(`select count(*)::int as n from portal_recovery where user_id = $1 and channel = 'text' and created_at > $2::timestamptz - interval '1 hour'`, [userId, now()]);
  if ((recent?.n ?? 0) >= TEXTS_AN_HOUR) throw new HttpError(429, 'too_many', 'Too many codes. Wait an hour, or call your care team.');
  return { sent: await askText(account, await newCode(userId, account.agency_id, 'text', null, null), false) };
}

/** A staff member who checked who the person is reads them this code. It is shown once. */
export async function staffCode(ctx: Ctx, memberId: string, input: { account_id: string; identity_method: string }) {
  if (!(IDENTITY_METHODS as readonly string[]).includes(input.identity_method)) throw badRequest('Record how you checked this person’s identity.');
  const [account] = await query<{ id: string; user_id: string; kind: string }>(
    `select pa.id, pa.user_id, pa.kind from portal_account pa where pa.agency_id = $1 and pa.id = $2 and pa.status = 'active'
       and (pa.member_id = $3 or exists (select 1 from portal_grant g where g.account_id = pa.id and g.member_id = $3 and g.revoked_at is null))`, [ctx.agency.id, input.account_id, memberId]);
  if (!account) throw notFound('Member website account');
  const code = await newCode(account.user_id, ctx.agency.id, 'staff', ctx.user.name, input.identity_method);
  await audit({ agencyId: ctx.agency.id, userId: ctx.user.id, userName: ctx.user.name, action: 'update', object: 'member', recordId: memberId, summary: 'Gave a one-time sign-in code for the member website after checking identity' });
  await logEvent({ agencyId: ctx.agency.id, memberId, accountId: account.id, actorKind: 'staff', actorName: ctx.user.name, action: 'recovery_code_given', detail: { identity_method: input.identity_method } });
  return { code, minutes: STAFF_MINUTES };
}

/** The code against this person's live ones. A wrong one counts against them all; after five they are dead. */
export async function checkCode(userId: string, code: unknown): Promise<{ id: string; channel: string } | null> {
  const live = await query<{ id: string; code_hash: string; channel: string }>(`select id, code_hash, channel from portal_recovery where user_id = $1 and used_at is null and expires_at > $2 and attempts < $3`, [userId, now(), TRIES]);
  const found = typeof code === 'string' ? live.find((r) => r.code_hash === hash(code.replace(/\D/g, ''))) : undefined;
  if (found) return found;
  if (live.length && typeof code === 'string' && code) await query(`update portal_recovery set attempts = attempts + 1 where id = any($1::uuid[])`, [live.map((r) => r.id)]);
  return null;
}

/** After the password is changed: the codes are spent, the recovery is recorded, and the person is told. */
export async function recovered(userId: string, proof: { id: string; channel: string }): Promise<void> {
  await query(`update portal_recovery set used_at = $2 where user_id = $1 and used_at is null`, [userId, now()]);
  const accounts = await accountsOf(userId);
  for (const a of accounts) await logEvent({ agencyId: a.agency_id, memberId: a.member_id, accountId: a.id, actorKind: a.kind === 'member' ? 'member' : 'helper', actorName: a.kind === 'member' ? 'Member' : 'Helper', action: 'password_recovered', detail: { proof: proof.channel } });
  const to = accounts[0] && reach(accounts[0]);
  if (!to) return;
  await sendToPerson({ agencyId: accounts[0]!.agency_id, userId: null, to, channel: 'either', use: 'security_notice', subject: { en: 'Your password was changed', es: 'Se cambió su contraseña' },
    words: { en: 'Your password was changed. If this was not you, call us.', es: 'Se cambió su contraseña. Si no fue usted, llámenos.' } }).catch(logFailure('Recovery notice'));
}
