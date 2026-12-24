// The last check at every door to the outside. A demo, trial, practice or template agency, and one without a signed BAA on record, reaches nobody: no text, email, call,
// fax, file, claim, question to a payer, registry report or webhook, whatever service is connected and whatever another check decided before. An agency that was
// never given a kind counts as a demo. Each door asks here itself, right before the connection is opened; a test lists the doors (outside.test.ts).
import { query } from '../../db/client.js';
import { HttpError } from '../../lib/errors.js';
import { processorProblem, type Service } from './processors.js';
import { isFictionalOnly, platformInfo } from './tenant-info.js';

export type Door = 'text' | 'email' | 'call' | 'fax' | 'plan_files' | 'claims' | 'eligibility' | 'registry' | 'webhook' | 'prescribing';

/** Read from the database each time: a caller may hold a row from before the agency changed. A question that fails is passed on, and nothing leaves. */
export async function reachesOutside(agencyId: string, door: Door): Promise<boolean> {
  // A development or staging server reaches nobody, whatever its agencies are marked (CONS-253). Set ENVIRONMENT on such a server.
  // This only ever holds back: the list of approved test addresses (MAIL_TEST_RECIPIENTS) is decided in messaging/sender.ts, after this.
  if (process.env.ENVIRONMENT && process.env.ENVIRONMENT !== 'production') return false;
  const [agency] = await query<{ settings: Record<string, unknown> }>(`select settings from agency where id = $1`, [agencyId]); if (!agency) return false;
  if (!isFictionalOnly(agency)) return true;
  // SupportSync's own workspace holds no members. It writes to the people who ask about the product.
  return ['text', 'email'].includes(door) && platformInfo(agency).kind === 'production' && platformInfo(agency).company;
}
/** `vendor`: the outside company that carries it, by service and key. It must be approved in the register (processors.ts); a payer or plan that is asked directly is none. */
export async function beforeLeaving(agencyId: string, door: Door, vendor?: { service: Service; provider: string }): Promise<void> {
  if (!(await reachesOutside(agencyId, door))) throw new HttpError(409, 'fictional', 'This agency holds fictional records only, so nothing was sent.');
  if (vendor) { const why = await vendorProblem(agencyId, vendor.service, vendor.provider); if (why) throw new HttpError(409, 'service_not_approved', `Nothing was sent. ${why}`); }
}
export async function vendorProblem(agencyId: string, service: Service, provider: string): Promise<string | null> {
  const [agency] = await query<{ settings: Record<string, unknown> }>(`select settings from agency where id = $1`, [agencyId]); return agency ? processorProblem(agency, service, provider.trim().toLowerCase()) : 'The agency was not found.';
}

/** The only emails a demo or practice agency really sends: its own staff's way in. Never to a member or helper. */
export async function isStaffSignIn(row: { kind: string | null; user_id: string | null; agency_id: string }): Promise<boolean> {
  if (row.kind === 'staff_invitation' || row.kind === 'invitation') return true;
  return row.kind === 'password_reset' && Boolean(row.user_id) && (await query(`select 1 from membership where user_id = $1 and agency_id = $2`, [row.user_id, row.agency_id])).length > 0;
}
