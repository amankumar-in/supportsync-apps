// What an agency asks of its members beyond the state's form, and what differs by program, health plan and county: which consents are collected,
// whether housing information needs a permission, and on what basis two programs of the same agency share. Precedents: Epic's consent requirements
// by department, and the sharing rules of a homeless management system by county. What nobody has confirmed stays on the careful side.
import { z } from 'zod';
import { query } from '../../db/client.js';
import { openTags } from '../../db/scope.js';
import { now } from '../../lib/clock.js';
import type { Ctx } from '../../lib/context.js';
import { ifRefused } from '../../lib/errors.js';
import { defineAction, fieldError } from '../../platform/actions.js';
import { audit } from '../../platform/audit.js';
import { registerDdl } from '../../platform/ddl.js';
import { getRecord, listRecords, onRecordEvent } from '../../platform/engine.js';
import { programNameSql } from '../../platform/program-name.js';
import { closeTask, createTask, settingsOf, todayOf } from '../clinical/common.js';
import { ageOn, isAscmi } from '../clinical/rules.js';
import { rulesFor } from '../casework/program-rules.js';
import { isMinorAge } from '../documents/minor-rules.js';
import { coverageInUseSql } from '../eligibility/in-use.js';

registerDdl(
  `create table if not exists program_sharing_basis (
     id uuid primary key default gen_random_uuid(), agency_id uuid not null references agency(id) on delete cascade, member_id uuid not null references o_member(id) on delete cascade,
     program_a uuid not null references o_program(id) on delete cascade, program_b uuid not null references o_program(id) on delete cascade, basis text not null, detail text not null,
     recorded_by text not null, recorded_by_name text not null, recorded_at timestamptz not null, check (program_a < program_b))`,
  `create unique index if not exists program_sharing_basis_idx on program_sharing_basis (agency_id, member_id, program_a, program_b)`,
);

/** The consents and notices expected of one member: the agency's list, and what their programs, health plans and county add (CLIN-169). */
export async function expectedConsents(ctx: Ctx, memberId: string): Promise<string[]> {
  const { consentChecklist, consentRules } = settingsOf(ctx); if (!consentRules.length) return consentChecklist;
  const [facts] = await query<{ county: string | null; programs: string[]; payers: string[] }>(
    `select m.county, array(select distinct e.program_id::text from o_episode e where e.agency_id = m.agency_id and e.member_id = m.id and e.deleted_at is null and e.stage <> 'closed' and e.program_id is not null and e.sensitive_tags is null) as programs,
            array(select distinct c.payer_id::text from o_coverage c where c.agency_id = m.agency_id and c.member_id = m.id and c.payer_id is not null and ${coverageInUseSql('c', '$3::date')}) as payers
       from o_member m where m.agency_id = $1 and m.id = $2`, [ctx.agency.id, memberId, todayOf(ctx)]);
  if (!facts) return consentChecklist;
  const fits = consentRules.filter((r) => (!r.program_id || facts.programs.includes(r.program_id)) && (!r.payer_id || facts.payers.includes(r.payer_id)) && (!r.county || r.county === facts.county));
  return [...new Set([...consentChecklist, ...fits.flatMap((r) => r.types)])];
}

/** Whether housing information of this member needs their permission. Only a county somebody checked can say no; without a county the agency's general answer counts (CLIN-189). */
export async function housingNeedsPermission(ctx: Ctx, memberId: string): Promise<boolean> {
  const { housingConsentRequired, housingCounties } = settingsOf(ctx); if (!housingCounties.length) return housingConsentRequired;
  const [m] = await query<{ county: string | null }>(`select county from o_member where agency_id = $1 and id = $2`, [ctx.agency.id, memberId]);
  return housingCounties.find((c) => c.county === m?.county)?.required ?? housingConsentRequired;
}

/** A recipient is outside California when staff say so, and also when the organization on file has its address there, whatever staff said (CLIN-195). */
export async function outsideCalifornia(ctx: Ctx, organizationId: string | null | undefined, said: boolean | undefined): Promise<boolean> {
  if (said || !organizationId) return said === true;
  const [o] = await query<{ state: string | null }>(`select state from o_organization where agency_id = $1 and id = $2`, [ctx.agency.id, organizationId]);
  return Boolean(o?.state?.trim()) && !/^(ca|california)$/i.test(o!.state!.trim());
}

/** The authorizations of a child's psychotropic medications stand beside the other consents, for whoever may read the orders (CLIN-172). */
export async function medicationConsents(ctx: Ctx, memberId: string) {
  if (!ctx.can('med_order.view')) return []; const today = todayOf(ctx);
  const { records } = await listRecords(ctx, 'med_order', { filters: [{ field: 'member_id', op: 'eq', value: memberId }, { field: 'med_class', op: 'eq', value: 'psychotropic' }, { field: 'authorization', op: 'is_not_empty' }], sort: [{ field: 'authorization_on', dir: 'desc' }], pageSize: 100 }).catch(ifRefused({ records: [] as Array<Record<string, unknown>> }));
  if (!records.length) return [];
  const documents = [...new Set(records.map((r) => r.authorization_document_id).filter(Boolean))];
  const seen = new Set(documents.length ? (await listRecords(ctx, 'document', { filters: [{ field: 'id', op: 'in', value: documents as string[] }], pageSize: 100 }).catch(ifRefused({ records: [] as Array<Record<string, unknown>> }))).records.map((d) => String(d.id)) : []);
  return records.map((r) => {
    const ends = r.authorization_expires ? String(r.authorization_expires).slice(0, 10) : null; const stopped = Boolean(r.stopped_at);
    return { id: String(r.id), medication: [r.name, r.strength].filter(Boolean).join(' '), authorization: String(r.authorization), on: r.authorization_on ? String(r.authorization_on).slice(0, 10) : null, expires: ends, order_status: String(r.status), state: stopped ? 'stopped' : ends && ends < today ? 'expired' : 'active', document_id: seen.has(String(r.authorization_document_id)) ? String(r.authorization_document_id) : null };
  });
}

// ----- Two programs of one agency (CLIN-196) -----
export const SHARING_BASES = { member_consent: 'The member’s signed consent', care: 'Treatment and care coordination', member_request: 'The member asked for it', law: 'A law or court order', other: 'Another basis' } as const;
interface Pair { a: { id: string; name: string }; b: { id: string; name: string }; basis: keyof typeof SHARING_BASES | null; detail: string | null; by: string | null; at: Date | null }
/** Every two programs with an open case of the member. A restricted case is not among them: nobody reads it from another program anyway. */
export async function programPairs(ctx: Ctx, memberId: string): Promise<Pair[]> {
  const rows = await query<{ a: string; a_name: string; b: string; b_name: string; basis: Pair['basis']; detail: string | null; by: string | null; at: Date | null }>(
    `with mine as (select distinct p.id, ${programNameSql('p', 'e.member_id')} as name from o_episode e join o_program p on p.id = e.program_id and p.agency_id = e.agency_id
                    where e.agency_id = $1 and e.member_id = $2 and e.deleted_at is null and e.stage <> 'closed' and e.sensitive_tags is null and p.record_tag is null)
     select a.id as a, a.name as a_name, b.id as b, b.name as b_name, s.basis, s.detail, s.recorded_by_name as by, s.recorded_at as at from mine a join mine b on a.id < b.id
       left join program_sharing_basis s on s.agency_id = $1 and s.member_id = $2 and s.program_a = a.id and s.program_b = b.id order by a.name, b.name`, [ctx.agency.id, memberId]);
  return rows.map((r) => ({ a: { id: r.a, name: r.a_name }, b: { id: r.b, name: r.b_name }, basis: r.basis, detail: r.detail, by: r.by, at: r.at }));
}
defineAction({
  name: 'record_program_sharing', title: 'Record why two programs share', effect: 'change', permission: ['consent.create'], description: 'Records the basis on which two programs of the agency share one member’s information. Which bases are acceptable is for the agency’s lawyer; the record keeps what staff gave.',
  input: z.object({
    member_id: z.uuid('Member is required.').describe('The member.'), program_a: z.uuid('Program is required.').describe('One program.'), program_b: z.uuid('Program is required.').describe('The other program.'),
    basis: z.enum(Object.keys(SHARING_BASES) as [keyof typeof SHARING_BASES], 'Basis is required.').describe('The basis.'), detail: z.string().trim().min(3, 'Say what it rests on.').max(500).describe('The document, date or decision it rests on.'),
  }),
  run: async (ctx, i) => {
    const member = await getRecord(ctx, 'member', i.member_id); const [a, b] = [i.program_a, i.program_b].sort() as [string, string];
    if (!(await programPairs(ctx, member.id)).some((p) => p.a.id === a && p.b.id === b)) throw fieldError('program_b', 'The member has no open case in both programs.');
    await query(`insert into program_sharing_basis (agency_id, member_id, program_a, program_b, basis, detail, recorded_by, recorded_by_name, recorded_at) values ($1,$2,$3,$4,$5,$6,$7,$8,$9)
       on conflict (agency_id, member_id, program_a, program_b) do update set basis = excluded.basis, detail = excluded.detail, recorded_by = excluded.recorded_by, recorded_by_name = excluded.recorded_by_name, recorded_at = excluded.recorded_at`, [ctx.agency.id, member.id, a, b, i.basis, i.detail, ctx.user.id, ctx.user.name, now()]);
    await audit({ agencyId: ctx.agency.id, userId: ctx.user.id, userName: ctx.user.name, action: 'update', object: 'member', recordId: member.id, recordLabel: String(member._name ?? ''), summary: `Basis for sharing between two programs: ${SHARING_BASES[i.basis]}`, reason: i.detail, ip: ctx.ip, userAgent: ctx.userAgent });
    if ((await programPairs(ctx, member.id)).every((p) => p.basis)) await closeTask(ctx, `program_sharing:${member.id}`);
    return { pairs: await programPairs(ctx, member.id) };
  },
});

// ----- Tasks that ask for what is missing. None of them holds up a case. -----
const signedOrDeclined = async (ctx: Ctx, memberId: string) => (await openTags('consent check', () => query(`select 1 from o_consent where agency_id = $1 and member_id = $2 and deleted_at is null and type in ('ascmi_ab133', 'ascmi_non_ab133') limit 1`, [ctx.agency.id, memberId]))).length > 0;
/** One task to offer the state's sharing form, for an enrolled member without one. Somebody who declined is not asked again by the system (CLIN-167). */
async function offerSharingForm(ctx: Ctx, memberId: string, careManager: string | null, programId: unknown): Promise<boolean> {
  // Only a program whose rules ask for the form (casework/program-rules.ts): a foster care or housing case alone does not.
  if (!(await rulesFor(query, ctx.agency.id, programId)).ascmi) return false;
  if (await signedOrDeclined(ctx, memberId)) return false; const key = `consent_offer:${memberId}`;
  if ((await query(`select 1 from o_task where agency_id = $1 and source_key = $2 limit 1`, [ctx.agency.id, key])).length || (await query(`select 1 from o_signature_request where agency_id = $1 and member_id = $2 and deleted_at is null and keys->>'kind' = 'consent_form' and keys->>'form_key' like 'ascmi%' limit 1`, [ctx.agency.id, memberId])).length) return false;
  const [m] = await query<{ dob: string | null }>(`select date_of_birth::text as dob from o_member where agency_id = $1 and id = $2`, [ctx.agency.id, memberId]); const minor = Boolean(m?.dob) && isMinorAge(ageOn(m!.dob!, todayOf(ctx)));
  await createTask(ctx, { subject: 'Offer the member the state’s sharing form (ASCMI)', member_id: memberId, assignee_id: careManager, type: 'signature_needed', source: 'Consent', source_key: key, description: `None is on file. Care goes on without it; the form decides what may be shared.${minor ? ' The member is under 18: whoever may sign for them decides and signs.' : ''}` });
  return true;
}
export async function offerSharingForms(ctx: Ctx): Promise<number> {
  const rows = await query<{ member_id: string; care_manager_id: string | null; program_id: string | null }>(
    `select distinct on (e.member_id, e.program_id) e.member_id, e.care_manager_id, e.program_id from o_episode e join o_member m on m.id = e.member_id and m.deleted_at is null and coalesce(m.status, '') <> 'deceased'
      where e.agency_id = $1 and e.deleted_at is null and e.stage = 'enrolled' and not exists (select 1 from o_task t where t.agency_id = e.agency_id and t.source_key = 'consent_offer:' || e.member_id::text)
        and not exists (select 1 from o_consent c where c.agency_id = e.agency_id and c.member_id = e.member_id and c.deleted_at is null and c.type in ('ascmi_ab133', 'ascmi_non_ab133'))
      order by e.member_id, e.program_id, e.care_manager_id nulls last limit 500`, [ctx.agency.id]);
  let made = 0; for (const r of rows) if (await offerSharingForm(ctx, r.member_id, r.care_manager_id, r.program_id)) made++;
  return made;
}
onRecordEvent(async ({ ctx, object, record, changes, type }) => {
  if (object === 'consent' && isAscmi(record.type) && record.member_id) { await closeTask(ctx, `consent_offer:${record.member_id}`); return; }
  if (object !== 'episode' || !record.member_id || type === 'deleted' || record.stage === 'closed') return; const memberId = String(record.member_id);
  if (record.stage === 'enrolled' && (type === 'created' || changes.stage)) await offerSharingForm(ctx, memberId, (record.care_manager_id as string | null) ?? null, record.program_id);
  if ((type === 'created' || changes.program_id) && !(record.sensitive_tags as string[] | null)?.length && (await programPairs(ctx, memberId)).some((p) => !p.basis))
    await createTask(ctx, { subject: 'Record why the member’s programs may share information', member_id: memberId, assignee_id: (record.care_manager_id as string | null) ?? null, source: 'Consent', source_key: `program_sharing:${memberId}`, description: 'The member has open cases in more than one program. Record the basis on the member’s Consents page.' });
});
