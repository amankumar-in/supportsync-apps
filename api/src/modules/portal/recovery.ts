// A new password from an emailed link needs a second proof (PORT-035, 039): a code texted to the number on file, or a one-time code a staff
// member gives after checking who the person is. The link alone changes nothing. Precedent: account recovery in MyChart, which asks
// for a code besides the link. Without either, the person goes to the agency. A staff member proves it with their
// authenticator app or a code of their administrator, who checked who they are (PLAT-066, 090, 091, 093); the same kind of code lets a new person join.
import { securityMail } from './security-mail.js';
import { hello, mailIn } from '../messaging/mail.js';
import { createHash, randomInt } from 'node:crypto';
import { query, queryAs } from '../../db/client.js';
import { inAgency } from '../../db/scope.js';
import { now } from '../../lib/clock.js';
import { badRequest, fieldError, HttpError, logFailure, notFound } from '../../lib/errors.js';
import { audit } from '../../platform/audit.js';
import type { Ctx } from '../../lib/context.js';
import { queueOutbox } from '../scheduling/tables.js';
import { sendToPerson } from '../messaging/send.js';
import { IDENTITY_METHODS, logEvent } from './service.js';

const TEXT_MINUTES = 10; const STAFF_MINUTES = 60; /** A code an administrator gives to staff, in person or by phone. */ export const JOIN_HOURS = 72; const TRIES = 5; const TEXTS_AN_HOUR = 3;
const hash = (code: string) => createHash('sha256').update(code).digest('hex');

interface Account { id: string; agency_id: string; kind: string; member_id: string | null; contact_id: string | null }
/** The sign-ins to the member website of one person, with who to reach for each. */
const accountsOf = (userId: string) => queryAs<Account>('member-website', `select pa.id, pa.agency_id, pa.kind, pa.member_id, (select g.contact_id from portal_grant g where g.account_id = pa.id limit 1) as contact_id
     from portal_account pa where pa.user_id = $1 order by (pa.status = 'active') desc, pa.created_at`, [userId]);
const reach = (a: Account) => (a.kind === 'member' && a.member_id ? { memberId: a.member_id } : a.contact_id ? { helperId: a.contact_id } : null);

/** Whether this person's new password needs the second proof: a member or a helper who does not also work here. */
export async function needsProof(userId: string): Promise<boolean> {
  const [row] = await queryAs<{ ok: boolean }>('member-website', `select exists (select 1 from portal_account where user_id = $1)
    and not exists (select 1 from membership where user_id = $1 and status = 'active') and not exists (select 1 from pc_operator where user_id = $1) as ok`, [userId]);
  return row?.ok === true;
}

/** Who an unexpired reset link belongs to. */
export const userOfToken = async (token: string) => (await queryAs<{ value: string }>('member-website', `select value from verification where identifier = $1 and expires_at > now()`, [`reset-password:${token}`]))[0]?.value ?? null;

export async function newCode(userId: string, agencyId: string, channel: 'text' | 'staff' | 'step' | 'join' | 'admin', by: string | null, method: string | null): Promise<string> {
  const code = String(randomInt(0, 1_000_000)).padStart(6, '0'); const at = now();
  // Only the newest code of its kind works: one for a new password, or one for asking again.
  await queryAs('member-website', `update portal_recovery set used_at = $2 where user_id = $1 and used_at is null and channel = any($3::text[])`, [userId, at, channel === 'text' || channel === 'staff' ? ['text', 'staff'] : [channel]]);
  await queryAs('member-website', `insert into portal_recovery (user_id, agency_id, code_hash, channel, created_by, identity_method, created_at, expires_at) values ($1,$2,$3,$4,$5,$6,$7,$8)`,
    [userId, agencyId, hash(code), channel, by, method, at, new Date(at.getTime() + (channel === 'join' || channel === 'admin' ? JOIN_HOURS * 60 : channel === 'staff' ? STAFF_MINUTES : TEXT_MINUTES) * 60_000)]);
  return code;
}

/** A member with a safety hold gets back in only through staff, in person: whoever holds the phone may be the person the hold is about (PLAT-092). */
const heldBySafety = async (a: Account | undefined): Promise<boolean> => Boolean(a?.member_id && (await inAgency(a.agency_id, () => query(`select 1 from o_member where id = $1 and safety_hold is true`, [a.member_id]))).length);

const words = (code: string) => ({ en: `Your code is ${code}. It works for ${TEXT_MINUTES} minutes. If you did not ask for it, call us.`, es: `Su código es ${code}. Sirve por ${TEXT_MINUTES} minutos. Si no lo pidió, llámenos.` });
const askText = async (a: Account, code: string, dry: boolean) => {
  const to = reach(a); if (!to) return false;
  const answer = await inAgency(a.agency_id, () => sendToPerson({ agencyId: a.agency_id, userId: null, to, channel: 'sms', use: 'sign_in_code', words: words(code), urgent: 'The person asked for a password code a moment ago.', ask: dry })).catch(logFailure('Recovery code'));
  return answer?.sent === true || Boolean(dry && answer && 'checks' in answer && !answer.reasons.length);
};

/** Texts a code to this person's sign-in, under the sending rules. */
export async function textNow(userId: string, code: string): Promise<boolean> {
  const [account] = await accountsOf(userId);
  return account ? askText(account, code, false) : false;
}

/** Whether this is somebody who works at an agency or for SupportSync. */
export const isStaff = async (userId: string): Promise<boolean> => (await queryAs('sign-in', `select 1 from membership where user_id = $1 and status = 'active' union all select 1 from pc_operator where user_id = $1`, [userId])).length > 0;
const usesApp = async (userId: string): Promise<boolean> => (await queryAs('sign-in', `select 1 from two_factor t join "user" u on u.id = t.user_id where t.user_id = $1 and u.two_factor_enabled`, [userId])).length > 0;
/** A staff member's proof for a new password: the code of the administrator, or one of the authenticator app. Tries on a link are counted; after five it is dead. */
const linkTries = new Map<string, number>();
export async function staffProof(userId: string, token: string, code: unknown, app: (code: string) => Promise<boolean>): Promise<{ id: string; channel: string } | null> {
  if (typeof code !== 'string' || !code.trim()) return null; const tries = (linkTries.get(token) ?? 0) + 1; if (linkTries.size > 5000) linkTries.clear(); linkTries.set(token, tries);
  if (tries > TRIES) { await queryAs('sign-in', `delete from verification where identifier = $1`, [`reset-password:${token}`]); return null; }
  const digits = code.replace(/\D/g, ''); if (digits.length === 6 && (await usesApp(userId)) && (await app(digits))) return { id: '', channel: 'app' };
  return checkCode(userId, digits, ['admin']);
}

/** What the new-password page must ask for. A dead link asks for nothing: saving then says the link is dead. */
export async function recoveryStart(token: string) {
  const userId = await userOfToken(token);
  if (userId && (await isStaff(userId))) return { code_needed: true, can_text: false, app: await usesApp(userId) };
  if (!userId || !(await needsProof(userId))) return { code_needed: false, can_text: false };
  return { code_needed: true, can_text: await textCodeFor(userId, { dry: true }) };
}

export async function textCode(token: string) {
  const userId = await userOfToken(token);
  if (!userId || !(await needsProof(userId))) throw badRequest('This link no longer works.');
  return { sent: await textCodeFor(userId, { dry: false }) };
}

/** A code by text to this person: for a reset or for asking again. Dry only asks whether a text may go to them. */
export async function textCodeFor(userId: string, { dry, channel = 'text' }: { dry: boolean; channel?: 'text' | 'step' }): Promise<boolean> {
  const [account] = await accountsOf(userId);
  if (!account || (channel === 'text' && await heldBySafety(account))) return false;
  if (dry) return askText(account, '000000', true);
  const [recent] = await queryAs<{ n: number }>('member-website', `select count(*)::int as n from portal_recovery where user_id = $1 and channel in ('text', 'step') and created_at > $2::timestamptz - interval '1 hour'`, [userId, now()]);
  if ((recent?.n ?? 0) >= TEXTS_AN_HOUR) throw new HttpError(429, 'too_many', 'Too many codes. Wait an hour, or call your care team.');
  return askText(account, await newCode(userId, account.agency_id, channel, null, null), false);
}

/** A staff member who checked who the person is reads them this code. It is shown once. */
export async function staffCode(ctx: Ctx, memberId: string, input: { account_id: string; identity_method: string; no_notice?: string | null }) {
  if (!(IDENTITY_METHODS as readonly string[]).includes(input.identity_method)) throw badRequest('Record how you checked this person’s identity.');
  const [account] = await query<{ id: string; user_id: string; kind: string }>(`select pa.id, pa.user_id, pa.kind from portal_account pa where pa.agency_id = $1 and pa.id = $2 and pa.status = 'active'
       and (pa.member_id = $3 or exists (select 1 from portal_grant g where g.account_id = pa.id and g.member_id = $3 and g.revoked_at is null))`, [ctx.agency.id, input.account_id, memberId]);
  if (!account) throw notFound('Member website account');
  const own = (await accountsOf(account.user_id)).find((a) => a.id === account.id); if (input.identity_method !== 'photo_id' && await heldBySafety(own)) throw fieldError('identity_method', 'This member has a safety hold. Check a photo ID in person.');
  const quiet = input.no_notice?.trim() || null; const code = await newCode(account.user_id, ctx.agency.id, 'staff', ctx.user.name, input.identity_method);
  if (quiet) await queryAs('member-website', `update portal_recovery set no_notice = $2 where user_id = $1 and used_at is null and channel = 'staff'`, [account.user_id, quiet.slice(0, 500)]);
  await audit({ agencyId: ctx.agency.id, userId: ctx.user.id, userName: ctx.user.name, action: 'update', object: 'member', recordId: memberId, summary: `Gave a one-time sign-in code for the member website after checking identity${quiet ? '. No notice is sent, because it could put the person in danger' : ''}`, ...(quiet ? { reason: quiet.slice(0, 500) } : {}) });
  await logEvent({ agencyId: ctx.agency.id, memberId, accountId: account.id, actorKind: 'staff', actorName: ctx.user.name, action: 'recovery_code_given', detail: { identity_method: input.identity_method } });
  if (!quiet) await tell(own, { en: 'A sign-in code was given', es: 'Se entregó un código de acceso' },
    { en: 'Our staff gave a one-time code for your account. If you did not ask for help signing in, please call us.', es: 'Nuestro personal generó un código de un solo uso para su cuenta. Si no pidió ayuda para iniciar sesión, llámenos.' },
    { en: 'Our staff gave you a one-time code to sign in to your account.', es: 'Nuestro personal le dio un código de un solo uso para entrar a su cuenta.' });
  return { code, minutes: STAFF_MINUTES };
}

/** The code against this person's live ones. A wrong one counts against them all; after five they are dead. */
export async function checkCode(userId: string, code: unknown, channels: string[] = ['text', 'staff']): Promise<{ id: string; channel: string } | null> {
  if (typeof code !== 'string' || !code) return null;
  // The try is taken in the same statement that reads, so requests arriving together cannot get more than the five.
  const live = await queryAs<{ id: string; code_hash: string; channel: string }>('member-website', `update portal_recovery set attempts = attempts + 1 where user_id = $1 and used_at is null and expires_at > $2 and attempts < $3 and channel = any($4::text[]) returning id, code_hash, channel`, [userId, now(), TRIES, channels]);
  return live.find((r) => r.code_hash === hash(code.replace(/\D/g, ''))) ?? null;
}

/** After the password is changed: the codes are spent, the recovery is recorded, and the person is told. */
export async function recovered(userId: string, proof: { id: string; channel: string }): Promise<void> {
  await queryAs('member-website', `update portal_recovery set used_at = $2 where user_id = $1 and used_at is null`, [userId, now()]);
  if (proof.channel === 'app' || proof.channel === 'admin') return staffRecovered(userId, proof.channel);
  // Whoever had the account may have added their own way in: every passkey ends with the old password.
  const ended = await queryAs('member-website', `delete from passkey where user_id = $1 returning id`, [userId]);
  const accounts = await accountsOf(userId); const [quiet] = proof.id ? await queryAs('member-website', `select 1 from portal_recovery where id = $1 and no_notice is not null`, [proof.id]) : [];
  for (const a of accounts) await inAgency(a.agency_id, () => logEvent({ agencyId: a.agency_id, memberId: a.member_id, accountId: a.id, actorKind: a.kind === 'member' ? 'member' : 'helper', actorName: a.kind === 'member' ? 'Member' : 'Helper', action: 'password_recovered', detail: { proof: proof.channel } }));
  if (quiet) return;
  if (ended.length) await tell(accounts[0], { en: 'Your password was changed', es: 'Se cambió su contraseña' },
    { en: 'Your password was changed, and face or fingerprint sign-in was turned off. Set it up again after you sign in. If this was not you, please call us.', es: 'Se cambió su contraseña y se desactivó el inicio con rostro o huella. Actívelo otra vez después de iniciar sesión. Si no fue usted, llámenos.' },
    { en: 'Your account has a new password. We also turned off face and fingerprint sign-in. You can set it up again after you sign in.', es: 'Su cuenta tiene una contraseña nueva. También desactivamos el inicio de sesión con rostro o huella. Puede activarlo otra vez después de iniciar sesión.' });
  else await tell(accounts[0], { en: 'Your password was changed', es: 'Se cambió su contraseña' }, { en: 'Your password was changed. If this was not you, please call us.', es: 'Se cambió su contraseña. Si no fue usted, llámenos.' },
    { en: 'Your account has a new password.', es: 'Su cuenta tiene una contraseña nueva.' });
}

async function staffRecovered(userId: string, channel: 'app' | 'admin'): Promise<void> {
  // Whoever needed an administrator lost what they signed in with: it stops working, and they set up a new one at the next sign-in.
  // With the authenticator app in hand, only the passkeys end: one of them may be on the device that is gone.
  if (channel === 'admin') await (await import('../../auth/sessions.js')).resetTwoStep(userId); else await queryAs('sign-in', `delete from passkey where user_id = $1`, [userId]);
  const [user] = await queryAs<{ email: string; name: string }>('sign-in', `select email, name from "user" where id = $1`, [userId]); let told = false;
  for (const m of await queryAs<{ agency_id: string }>('sign-in', `select agency_id from membership where user_id = $1 and status = 'active' order by created_at`, [userId])) await inAgency(m.agency_id, async () => {
    await audit({ agencyId: m.agency_id, userId, userName: user!.name, action: 'identity_check', object: 'user', recordId: userId, summary: channel === 'admin' ? 'New password set with a code from an administrator. Two-step verification was reset.' : 'New password set with the authenticator app' });
    if (!told) await staffNotice(m.agency_id, user!, 'Your password was changed'); told = true;
  });
}
const NEXT: Array<[RegExp, string[]]> = [[/access has ended/, ['You can no longer sign in to SupportSync. If you have questions, please contact your administrator.']], [/stopped working/, ['To protect your account, we turned it off.', 'Please ask your administrator to help you sign in again. If the wrong tries weren’t yours, let them know as well.']]];
/** Told to the person by email: something about how they sign in changed. It never says what or by whom. */
export const staffNotice = (agencyId: string, user: { email: string; name: string }, subject: string) => queueOutbox({ agencyId, channel: 'email', to: user.email, kind: 'staff_security', meta: { staff: true }, at: now(), subject, body: mailIn('en', subject, hello(user.name.split(' ')[0]), ...(NEXT.find(([about]) => about.test(subject))?.[1] ?? ['We’re letting you know to help keep your account safe.', 'If this was you, there is nothing you need to do.', 'If it wasn’t, please contact your administrator right away.'])) });

/** A security notice to the person behind an account, by the messaging rules (safe contact, discreet notifications). */
export async function tell(account: Account | undefined, subject: { en: string; es: string }, words: { en: string; es: string }, said = words): Promise<void> {
  const to = account && reach(account);
  if (to) await inAgency(account!.agency_id, () => sendToPerson({ agencyId: account!.agency_id, userId: null, to, channel: 'either', use: 'security_notice', subject, words, mail: securityMail(subject, said) })).catch(logFailure('Security notice'));
}
