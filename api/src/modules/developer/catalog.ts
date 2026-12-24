// What the agency's API offers: which record types can be read and which can be added or changed by another system. Every record type of the agency is there with its own
// fields. What a person has to decide, confirm or sign is read-only, and what is kept to a few people is not offered. Precedent: Salesforce's REST API over every object,
// with field and object rules of the integration user; Stripe's reference and restricted keys.
import type { AgencyRow } from '../../lib/context.js';
import { agencyObjects, type ResolvedObject } from '../../platform/engine.js';
import { isAboutMember } from '../messaging/wording.js';
import { closedInCompany, holding, isCompanyAgency, moduleOfObject } from '../platform-console/holdings.js';

/** Added and changed by another system the way a person does on the plain form. Everything else is changed in SupportSync, where its own steps and checks apply. */
const WRITTEN = new Set(['member', 'member_contact', 'member_address', 'referral', 'organization', 'contact', 'lead', 'opportunity', 'campaign', 'crm_request', 'task', 'grant_expense', 'grant_measure', 'staff_credential', 'training_completion']);
/** Not offered at all, whatever the key: files and messages open on their own pages, the rest belongs to one person. */
const APART: Record<string, string> = {
  document: 'Files are opened on the Documents page', conversation: 'Messages are read in the Inbox', signature_request: 'Signatures are handled in SupportSync', payment_method: 'Payment details stay in SupportSync', sticky_note: 'A note between colleagues', report_release: 'Reports are released to named people',
};
const WHY: Record<string, string> = {
  clinical: 'Written, reviewed and signed by staff in SupportSync. Records from other organizations arrive through the health record connection', billing: 'Made by the billing steps in SupportSync, some with a second person’s approval', scheduling: 'Booked on the calendar, which checks for conflicts and sends reminders', setup: 'Set up under Admin',
};
const OWN_WHY: Record<string, string> = {
  coverage: 'Confirmed by a person after an eligibility check', authorization: 'Confirmed by a person from the plan’s decision', episode: 'Opened, enrolled and closed in SupportSync with its own checks', eligibility_check: 'Evidence of a check, never edited', outreach_attempt: 'Recorded by the person who made the attempt',
};
export interface Offered { object: ResolvedObject; member: boolean; write: boolean; why: string | null }

/** Why a record type is not in the API, or null when it is. */
export function notOffered(o: ResolvedObject): string | null {
  if (APART[o.key]) return APART[o.key]!;
  return o.base.ownAccessRule && !o.base.everyoneViews ? 'Kept to the people who work on these records' : null;
}
const writable = (o: ResolvedObject): boolean => WRITTEN.has(o.key) && !o.base.writePermission && !o.base.kept && !o.base.addOnly;
/** The record types that a key of this agency can reach, by name. */
export async function offered(agency: AgencyRow): Promise<Map<string, Offered>> {
  const out = new Map<string, Offered>(); const company = isCompanyAgency(agency);
  for (const o of (await agencyObjects(agency.id)).sort((a, b) => a.plural.localeCompare(b.plural))) {
    if (notOffered(o) || (company && closedInCompany(o.key)) || holding(agency, moduleOfObject(o.key)) === 'absent') continue; const write = writable(o);
    out.set(o.key, { object: o, member: isAboutMember(o.key), write, why: write ? null : OWN_WHY[o.key] ?? WHY[o.group] ?? 'Changed in SupportSync, where its own checks apply' });
  }
  return out;
}

// ---------- What a key may do ----------
export type Reach = 'read' | 'write';
export interface Scopes { records: Record<string, Reach>; /** Load many records in one job. */ load: boolean; /** Ask for a complete extract, which the privacy officer approves each time. */ extract: boolean; /** Show rates and billed amounts. */ amounts: boolean }
export const NO_SCOPES: Scopes = { records: {}, load: false, extract: false, amounts: false };
/** Only what exists, only as far as it goes. Records about members cannot be read without the member they belong to, so that comes with them. */
export function cleanScopes(asked: Scopes, all: Map<string, Offered>): Scopes {
  const records: Scopes['records'] = {}; for (const [k, r] of Object.entries(asked.records)) { const o = all.get(k); if (o) records[k] = r === 'write' && o.write ? 'write' : 'read'; }
  if (Object.keys(records).some((k) => all.get(k)!.object.fieldMap.get('member_id')?.ref === 'member') && !records.member && all.has('member')) records.member = 'read';
  return { records, load: asked.load && Object.values(records).includes('write'), extract: asked.extract && Object.keys(records).length > 0, amounts: asked.amounts };
}
export const aboutMembers = (s: Scopes): boolean => Object.keys(s.records).some(isAboutMember);
/** Whether the second one reaches further than the first, about members: only that needs a new approval. */
export const reachesFurther = (from: Scopes, to: Scopes): boolean => Object.entries(to.records).some(([k, r]) => isAboutMember(k) && (!from.records[k] || (r === 'write' && from.records[k] === 'read'))) || (aboutMembers(to) && ((to.extract && !from.extract) || (to.load && !from.load)));
/** The permissions of a person who could do the same. Seeing restricted records, amounts of staff and every other special permission are never among them. */
export function permissionsOf(s: Scopes): string[] {
  const out: string[] = []; for (const [k, r] of Object.entries(s.records)) { out.push(`${k}.view`); if (r === 'write') { out.push(`${k}.create`, `${k}.edit`); if (s.load) out.push(`${k}.import`); } }
  if (s.load) out.push('data.import'); if (s.amounts) out.push('rate.view'); return out;
}
