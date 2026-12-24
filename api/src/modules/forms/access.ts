// Private links to one form or one list of forms. A link carries nothing but its token; a sensitive one also asks for the date of birth or a
// code, and locks after five wrong tries. Precedent: the signer's private link in e-signature, and Phreesia's intake link.
import { createHash, randomBytes, randomInt, timingSafeEqual } from 'node:crypto';
import { query } from '../../db/client.js';
import { enterAgency, enterTagsBy } from '../../db/scope.js';
import { dayIn } from '../../lib/agency-date.js';
import { now } from '../../lib/clock.js';
import type { Ctx } from '../../lib/context.js';
import { badRequest, HttpError, notFound, needs } from '../../lib/errors.js';
import './tables.js';

export const sha = (text: string) => createHash('sha256').update(text).digest('hex');
export const MAX_TRIES = 5;

export async function openLink(ctx: Ctx, input: { token: string; kind: 'response' | 'assignment'; targetId: string; check: 'none' | 'dob' | 'code'; memberId: string; expires: Date; kiosk?: boolean; /** Leaves the link that the member already has. */ beside?: boolean }): Promise<string | null> {
  if (input.check === 'dob') {
    const [m] = await query<{ date_of_birth: string | null }>(`select date_of_birth from o_member where id = $1 and agency_id = $2`, [input.memberId, ctx.agency.id]);
    if (!m?.date_of_birth) throw needs('This form asks for the date of birth. Add it to the member’s record first.', { to: `/o/member/${input.memberId}?edit=1&field=date_of_birth`, label: 'Add date of birth', may: 'member.edit' });
  }
  const code = input.check === 'code' ? String(randomInt(0, 1_000_000)).padStart(6, '0') : null;
  // A new link replaces the last one.
  if (!input.beside) await query(`delete from form_link where agency_id = $1 and kind = $2 and target_id = $3`, [ctx.agency.id, input.kind, input.targetId]);
  await query(`insert into form_link (token_hash, agency_id, kind, target_id, identity_check, code_hash, expires_at, created_by, created_at, kiosk) values ($1,$2,$3,$4,$5,$6,$7,$8,$9,$10)`,
    [sha(input.token), ctx.agency.id, input.kind, input.targetId, input.check, code ? sha(`${input.token}:${code}`) : null, input.expires, ctx.user.id, now(), Boolean(input.kiosk)]);
  return code;
}

interface LinkRow { token_hash: string; agency_id: string; kind: string; target_id: string; identity_check: string; code_hash: string | null; session_hash: string | null; attempts: number; expires_at: Date; kiosk: boolean; created_by: string }
/** A token may name one item of a list as "<token>.<number>". */
export const splitToken = (given: string): { token: string; item: number | null } => { const [token = '', item] = given.split('.'); return { token, item: item === undefined ? null : Number(item) }; };
export async function linkRow(token: string): Promise<LinkRow | null> {
  if (!/^[A-Za-z0-9_-]{30,60}$/.test(token)) throw notFound('Form');
  const [row] = await query<LinkRow>(`select * from form_link where token_hash = $1`, [sha(token)]);
  if (row) { enterAgency(row.agency_id); enterTagsBy('own link'); }
  return row ?? null;
}

/** Refuses a link that asks for a check nobody has passed. */
export async function gate(given: string, proof: string | undefined): Promise<void> {
  const link = await linkRow(splitToken(given).token);
  if (!link || link.identity_check === 'none') return;
  if (link.attempts >= MAX_TRIES) throw new HttpError(410, 'link_locked', 'This link is locked after too many tries. Ask your care team for a new one.');
  // Said before anyone is asked who they are.
  if (link.expires_at.getTime() < now().getTime()) throw new HttpError(410, 'link_expired', 'This link has expired. Ask your care team for a new one.');
  if (proof && link.session_hash && timingSafeEqual(Buffer.from(sha(proof)), Buffer.from(link.session_hash))) return;
  throw new HttpError(403, link.identity_check === 'dob' ? 'needs_birth_date' : 'needs_code', link.identity_check === 'dob' ? 'Enter your date of birth to open this form.' : 'Enter the code your care team gave you.');
}

export async function proveIdentity(given: string, input: { date_of_birth?: string; code?: string }): Promise<{ proof: string }> {
  const { token } = splitToken(given);
  const link = await linkRow(token);
  if (!link) throw notFound('Form');
  if (link.attempts >= MAX_TRIES) throw new HttpError(410, 'link_locked', 'This link is locked after too many tries. Ask your care team for a new one.');
  if (link.expires_at.getTime() < now().getTime()) throw new HttpError(410, 'link_expired', 'This link has expired. Ask your care team for a new one.');
  // The try is counted before the answer is known: many guesses sent at the same moment are many tries.
  const [tried] = await query<{ attempts: number }>(`update form_link set attempts = attempts + 1 where token_hash = $1 and attempts < $2 returning attempts`, [link.token_hash, MAX_TRIES]);
  if (!tried) throw new HttpError(410, 'link_locked', 'This link is locked after too many tries. Ask your care team for a new one.');
  let ok = false;
  if (link.identity_check === 'code') ok = link.code_hash === sha(`${token}:${String(input.code ?? '').replace(/\D/g, '')}`);
  else {
    const [row] = link.kind === 'response'
      ? await query<{ dob: string | null; timezone: string }>(`select m.date_of_birth::text as dob, a.timezone from o_form_response r join o_member m on m.id = r.member_id join agency a on a.id = r.agency_id where r.id = $1 and r.agency_id = $2`, [link.target_id, link.agency_id])
      : await query<{ dob: string | null; timezone: string }>(`select m.date_of_birth::text as dob, a.timezone from o_form_assignment r join o_member m on m.id = r.member_id join agency a on a.id = r.agency_id where r.id = $1 and r.agency_id = $2`, [link.target_id, link.agency_id]);
    ok = Boolean(row?.dob) && String(input.date_of_birth ?? '').slice(0, 10) === (row!.dob!.length > 10 ? dayIn(row!.timezone, new Date(row!.dob!)) : row!.dob);
  }
  if (!ok) {
    const left = MAX_TRIES - tried.attempts;
    if (left <= 0) throw new HttpError(410, 'link_locked', 'This link is locked after too many tries. Ask your care team for a new one.');
    throw badRequest(`That does not match our records. You have ${left} ${left === 1 ? 'try' : 'tries'} left.`);
  }
  const proof = randomBytes(24).toString('base64url');
  await query(`update form_link set session_hash = $2, attempts = 0 where token_hash = $1`, [link.token_hash, sha(proof)]);
  return { proof };
}
