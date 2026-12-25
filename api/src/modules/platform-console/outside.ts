// The last check at every door to the outside. A demo, trial, practice or template agency, and one without a signed BAA on record, reaches nobody: no text, email, call,
// fax, file, claim, question to a payer, registry report or webhook, whatever service is connected and whatever another check decided before. An agency that was
// never given a kind counts as a demo. Each door asks here itself, right before the connection is opened; a test lists the doors (outside.test.ts).
import { query } from '../../db/client.js';
import { HttpError } from '../../lib/errors.js';
import { processorProblem, type Service } from './processors.js';
import { assertNotOff, type SwitchKey } from './switches.js';
import { endsAsking } from '../../lib/ask-first.js';
import { isFictionalOnly, platformInfo } from './tenant-info.js';

export type Door = 'text' | 'email' | 'call' | 'fax' | 'plan_files' | 'claims' | 'eligibility' | 'registry' | 'webhook' | 'prescribing' | 'identity' | 'seal';

/** The off switch at each door. It is asked here, so that no way of sending can forget it. */
export const SWITCH_AT: Record<Door, SwitchKey> = { text: 'texting', email: 'email', call: 'calls', fax: 'fax', plan_files: 'plan_files', claims: 'claims', eligibility: 'eligibility', registry: 'immunizations', webhook: 'webhooks', prescribing: 'prescribing', identity: 'identity', seal: 'seal' };

/** Read from the database each time: a caller may hold a row from before the agency changed. A question that fails is passed on, and nothing leaves. */
export async function reachesOutside(agencyId: string, door: Door): Promise<boolean> {
  endsAsking();
  // A development or staging server reaches nobody, whatever its agencies are marked (CONS-253). Set ENVIRONMENT on such a server.
  // This only ever holds back: the list of approved test addresses (MAIL_TEST_RECIPIENTS) is decided in messaging/sender.ts, after this.
  // One exception, only where the server says SALES_EMAIL=on: the email of SupportSync's own workspace to people who asked about the product.
  const held = Boolean(process.env.ENVIRONMENT && process.env.ENVIRONMENT !== 'production');
  if (held && !(door === 'email' && process.env.SALES_EMAIL === 'on')) return false;
  const [agency] = await query<{ settings: Record<string, unknown> }>(`select settings from agency where id = $1`, [agencyId]); if (!agency) return false;
  if (held) return ownWorkspace(agency);
  if (!isFictionalOnly(agency)) return true;
  // SupportSync's own workspace holds no members. It writes to the people who ask about the product.
  return ['text', 'email'].includes(door) && ownWorkspace(agency);
}
const ownWorkspace = (agency: { settings: Record<string, unknown> }): boolean => platformInfo(agency).kind === 'production' && platformInfo(agency).company;
/** SupportSync's own sales workspace. It holds no members, so no agreement about members' information stands between it and the email service. */
export async function isSalesWorkspace(agencyId: string): Promise<boolean> {
  const [agency] = await query<{ settings: Record<string, unknown> }>(`select settings from agency where id = $1`, [agencyId]); return Boolean(agency) && ownWorkspace(agency!);
}
/** `vendor`: the outside company that carries it, by service and key. It must be approved in the register (processors.ts); a payer or plan that is asked directly is none. */
export async function beforeLeaving(agencyId: string, door: Door, vendor?: { service: Service; provider: string }): Promise<void> {
  if (!(await reachesOutside(agencyId, door))) throw new HttpError(409, 'fictional', 'This agency holds fictional records only, so nothing was sent.');
  await assertNotOff(SWITCH_AT[door], agencyId); await assertNotOff('read_only', agencyId);
  if (vendor) { const why = await vendorProblem(agencyId, vendor.service, vendor.provider); if (why) throw new HttpError(409, 'service_not_approved', `Nothing was sent. ${why}`); }
}
export async function vendorProblem(agencyId: string, service: Service, provider: string): Promise<string | null> {
  const [agency] = await query<{ settings: Record<string, unknown> }>(`select settings from agency where id = $1`, [agencyId]); return agency ? processorProblem(agency, service, provider.trim().toLowerCase()) : 'The agency was not found.';
}
