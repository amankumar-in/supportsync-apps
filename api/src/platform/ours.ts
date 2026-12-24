// Settings and lists that hold IDs of people and records: each ID is one of this agency. The database never shows another agency's rows, so a strange ID would open nothing;
// it is refused all the same, because a rule or a file that waits for somebody who does not work here waits forever (PLAT-003).
// A record field of the kind "lookup" or "person" is checked by the engine; lists of them there and everything that is saved without the engine ask here.
import { query } from '../db/client.js';
import { fieldError } from '../lib/errors.js';

/** Where each kind stands, and which column is meant. */
const KINDS = {
  user: ['membership', 'user_id', 'staff member'], team: ['team', 'id', 'team'], role: ['role', 'id', 'role'], report: ['report', 'id', 'report'], dashboard_image: ['dashboard_image', 'id', 'picture'],
  program: ['o_program', 'id', 'program'], site: ['o_site', 'id', 'site'], payer: ['o_payer', 'id', 'health plan'], document_folder: ['o_document_folder', 'id', 'folder'], message_queue: ['o_message_queue', 'id', 'queue'], message_template: ['o_message_template', 'id', 'template'],
  schedule_resource: ['o_schedule_resource', 'id', 'room or equipment'], appointment_type: ['o_appointment_type', 'id', 'appointment type'], need_category: ['o_need_category', 'id', 'need'], resource: ['o_resource', 'id', 'resource'], form_definition: ['o_form_definition', 'id', 'form'], member: ['o_member', 'id', 'member'],
} as const;
export type OurKind = keyof typeof KINDS;
export const isOurKind = (kind: string): kind is OurKind => kind in KINDS;

/** The IDs that are not of this agency. A record that was deleted here is still one of ours. */
export async function strangers(agencyId: string, kind: OurKind, ids: ReadonlyArray<unknown>, q: typeof query = query): Promise<string[]> {
  const asked = [...new Set(ids.filter((x): x is string => typeof x === 'string' && x !== ''))]; if (!asked.length) return []; const [table, column] = KINDS[kind];
  const known = new Set((await q<{ id: string }>(`select ${column}::text as id from ${table} where agency_id = $1 and ${column}::text = any($2::text[])`, [agencyId, asked])).map((r) => r.id)); return asked.filter((x) => !known.has(x));
}
export async function assertOurs(agencyId: string, field: string, kind: OurKind, ids: unknown): Promise<void> {
  const list = Array.isArray(ids) ? ids : [ids]; if ((await strangers(agencyId, kind, list)).length) throw fieldError(field, `Choose a ${KINDS[kind][2]} from the list.`);
}
