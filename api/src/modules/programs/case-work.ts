// The work of one case that belongs to its program: a transfer with the plan, times in custody, what was delivered, and approved remediation. One answer for the member's Case tab and
// for the episode's own page. Each list is read with the person's own access.
import { z } from 'zod';
import { query } from '../../db/client.js';
import { agencyToday } from '../../lib/agency-date.js';
import { ifMissing } from '../../lib/errors.js';
import type { Ctx } from '../../lib/context.js';
import { defineAction } from '../../platform/actions.js';
import { getRecord, listRecords, onRecordEvent, updateRecord } from '../../platform/engine.js';
import type { RecordRow } from '../../platform/types.js';
import { isEcmType } from '../casework/program-rules.js';
import { amendmentsOf } from '../casework/amendments.js';
import { caseProgram } from './case.js';

const SYS = { system: true } as const;
const about = (field: string, value: unknown) => [{ field, op: 'eq' as const, value }];
async function rows(ctx: Ctx, object: string, field: string, value: unknown, sort: string): Promise<RecordRow[] | null> {
  if (!ctx.can(`${object}.view`)) return null; return (await listRecords(ctx, object, { filters: about(field, value), sort: [{ field: sort, dir: 'desc' }], pageSize: 100 })).records;
}

defineAction({
  name: 'show_case_program', title: 'View program work of a case', effect: 'read', permission: ['episode.view'], description: 'What the program and the health plan ask of one case: where its dates come from, contacts by month, papers, a transfer with the plan, times in custody, services delivered and approved remediation.',
  input: z.object({ episode_id: z.uuid('Episode is required.').describe('The case.') }),
  run: async (ctx, i) => {
    const e = await getRecord(ctx, 'episode', i.episode_id); const program = await caseProgram(ctx, e); const type = program?.type ?? null;
    const [transfers, stays, deliveries, remediation] = await Promise.all([rows(ctx, 'care_transfer', 'from_episode_id', e.id, 'created_at'), rows(ctx, 'custody_stay', 'member_id', e.member_id, 'created_at'), type === 'cs' ? rows(ctx, 'service_delivery', 'episode_id', e.id, 'delivered_on') : null, type === 'asthma' || e.service_key === 'asthma_remediation' ? rows(ctx, 'remediation_item', 'member_id', e.member_id, 'created_at') : null]);
    const target = isEcmType(type) ? ['ccm'] : type === 'ccm' ? ['ecm'] : null; const to = target ? await query<{ id: string; name: string }>(`select id, name from o_program where agency_id = $1 and type = any($2::text[]) and deleted_at is null order by name`, [ctx.agency.id, target]) : [];
    // The state's published list about the facility, with its own date: a target date that has passed says nothing about today (PROG-180).
    const places = [...new Set((stays ?? []).map((s) => s.facility_id).filter(Boolean))]; const facilities = places.length ? await query<{ id: string; status: string; status_date: string | null; target_on: string | null; source: string; retrieved_on: string | null }>(`select id, status, to_char(status_date, 'YYYY-MM-DD') as status_date, to_char(target_on, 'YYYY-MM-DD') as target_on, source, to_char(retrieved_on, 'YYYY-MM-DD') as retrieved_on from o_facility_readiness where agency_id = $1 and id = any($2::uuid[])`, [ctx.agency.id, places]) : [];
    const member = await getRecord(ctx, 'member', String(e.member_id)).catch(ifMissing(null));
    return { episode: { id: e.id, number: e.number, stage: e.stage, member_id: e.member_id, service_key: e.service_key ?? null, care_manager_id: e.care_manager_id ?? null }, member_name: member?._name ?? null, program, transfer_to: to, transfers, stays, facilities, deliveries, remediation, amendments: e.stage === 'closed' ? await amendmentsOf(ctx.agency.id, String(e.id)) : [], today: agencyToday(ctx) };
  },
});

/** The same procedure code with U6 is a home modification, which has its own limit. */
const MODIFICATION = 'U6'; const modifiersOf = (l: RecordRow) => [l.modifier_1, l.modifier_2, l.modifier_3, l.modifier_4];
// Approved work leaves the reservation when its charge exists, so that the lifetime limit counts it once: by the charge (PROG-169).
onRecordEvent(async ({ type, ctx, object, record }) => {
  // The charge may stand before the delivery is recorded here.
  if (object === 'remediation_item' && type !== 'deleted' && record.status === 'delivered' && !record.charge_id && record.delivered_on) {
    const [line] = await query<{ id: string; number: string }>(`select id, number from o_service_line where agency_id = $1 and member_id = $2 and service_code = 'S5165' and service_date = $3::date and voided_at is null and status <> 'non_billable' and deleted_at is null and $4 <> all(array[coalesce(modifier_1, ''), coalesce(modifier_2, ''), coalesce(modifier_3, ''), coalesce(modifier_4, '')]) order by created_at limit 1`, [ctx.agency.id, record.member_id, record.delivered_on, MODIFICATION]);
    if (line) await updateRecord(ctx, 'remediation_item', String(record.id), { charge_id: line.id }, { ...SYS, reason: `On charge ${line.number}` }); return;
  }
  if (object !== 'service_line' || record.service_code !== 'S5165') return; const gone = type === 'deleted' || Boolean(record.voided_at) || record.status === 'non_billable' || modifiersOf(record).includes(MODIFICATION);
  if (gone) { for (const r of await query<{ id: string }>(`select id from o_remediation_item where agency_id = $1 and charge_id = $2 and deleted_at is null`, [ctx.agency.id, record.id])) await updateRecord(ctx, 'remediation_item', r.id, { charge_id: null }, { ...SYS, reason: `Charge ${String(record.number)} no longer exists` }); return; }
  const on = record.service_date instanceof Date ? record.service_date.toISOString().slice(0, 10) : String(record.service_date ?? '').slice(0, 10); if (!on) return;
  const [taken] = await query(`select 1 from o_remediation_item where agency_id = $1 and charge_id = $2 and deleted_at is null limit 1`, [ctx.agency.id, record.id]); if (taken) return;
  for (const r of await query<{ id: string }>(`select id from o_remediation_item where agency_id = $1 and member_id = $2 and deleted_at is null and charge_id is null and status = 'delivered' and delivered_on = $3::date`, [ctx.agency.id, record.member_id, on])) await updateRecord(ctx, 'remediation_item', r.id, { charge_id: record.id }, { ...SYS, reason: `On charge ${String(record.number)}` });
});
