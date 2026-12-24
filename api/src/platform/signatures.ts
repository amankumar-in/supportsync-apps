// A signature, an approval or a co-signature always says who gave it. The engine fills the name from the person on record and refuses a signature
// without one, whichever screen, job or import writes it. Each entry: when it was given, the name as signed, and the person (when that is staff).
import { query } from '../db/client.js';
import { scopeNow } from '../db/scope.js';
import { now } from '../lib/clock.js';
import { badRequest } from '../lib/errors.js';

type Signature = [at: string, name: string, by: string | null, what: string, /** Where it says as what they signed (author, reviewer, approver), when the agency asks for it. */ as?: string];
export const SIGNATURES: Record<string, Signature[]> = {
  note: [['signed_at', 'signer_name', 'signed_by', 'signer', 'signed_as'], ['cosigned_at', 'cosigner_name', 'cosigner_id', 'co-signer', 'cosigned_as']],
  form_response: [['signed_at', 'signer_name', 'signed_by', 'signer', 'signed_as']],
  care_plan: [['approved_at', 'approver_name', 'approved_by', 'approver', 'approved_as'], ['member_signed_at', 'member_signer_name', null, 'signer']],
  care_plan_set: [['reviewed_on', 'reviewed_by_name', null, 'reviewer']],
  supervision_session: [['signed_at', 'signer_name', 'supervisor_id', 'supervisor who signed', 'signed_as'], ['acknowledged_at', 'acknowledged_name', 'supervisee_id', 'staff member who acknowledged']],
  access_review: [['signed_at', 'signer_name', 'reviewer_id', 'reviewer']],
  prescription: [['approved_at', 'prescriber_name', 'approved_by', 'prescriber']],
  medication_reconciliation: [['completed_at', 'completed_by_name', 'performed_by', 'reviewer']],
};
type Q = <T = Record<string, unknown>>(sql: string, params?: unknown[]) => Promise<T[]>;
export async function nameSignatures(q: Q, object: string, next: Record<string, unknown>, existing: Record<string, unknown> | null | undefined): Promise<void> {
  for (const [at, name, by, what, as] of SIGNATURES[object] ?? []) {
    // Said by the person in the dialog that asked who is signing. A signature that is taken back loses it.
    if (as && at in next) next[as] = next[at] ? scopeNow()?.trace?.meaning ?? null : null;
    if (!next[at] || String(next[name] ?? existing?.[name] ?? '').trim()) continue; const id = by ? next[by] ?? existing?.[by] : null; const [u] = id ? await q<{ name: string }>('select name from "user" where id = $1', [id]) : [];
    if (!u?.name?.trim()) throw badRequest(`The name of the ${what} is missing.`); next[name] = u.name.trim();
  }
}
/** Records written before this rule get the name of the person they already name by id. Nothing else changes, and the record's history says so. */
export async function repairSignatureNames(): Promise<void> {
  for (const [object, list] of Object.entries(SIGNATURES)) for (const [at, name, by, what] of list) if (by) await query(`with r as (update o_${object} t set ${name} = u.name from "user" u where u.id = t.${by} and t.${at} is not null and coalesce(trim(t.${name}), '') = '' returning t.id, t.agency_id, u.name)
    insert into audit_log (agency_id, user_name, at, action, object, record_id, summary, changes, reason) select r.agency_id, 'SupportSync', $1, 'update', $2, r.id::text, $3, jsonb_build_object($4::text, jsonb_build_object('from', null, 'to', r.name)), 'The name was missing. It was filled in from the person recorded with the signature. The time and the content did not change.' from r`, [now(), object, `Name of the ${what} filled in`, name]);
}
