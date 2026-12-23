// What a health plan hears about ECM contacts: the encounters reported per member and month beside the contacts on file (BILL-258), and the monthly
// comparison of each return file with billing, whose differences become tasks (BILL-256). Contacts are compared with contacts, never with units, and neither side is changed.
import { z } from 'zod';
import type { Ctx } from '../../lib/context.js';
import { agencySetup } from '../workflow/store.js';
import { addBusinessDays } from '../workflow/calendar.js';
import { addDays } from '../../lib/agency-date.js';
import { count, usDay } from '../../lib/words.js';
import { query } from '../../db/client.js';
import { openTags } from '../../db/scope.js';
import { registerDdl } from '../../platform/ddl.js';
import { isEcmSql } from '../casework/program-rules.js';
import { closeTask, createTask } from '../clinical/common.js';
import { contactsOf } from '../exchange/contacts.js';
import { ecmCasesFor } from '../exchange/outbound.js';
import { reconcile, type Difference } from '../exchange/reconcile.js';
import { ruleFor, ruleNumber } from '../programs/rules.js';
import { defineAction, fieldError, mine } from './access.js';
import { billingSettings, today } from './store.js';

registerDdl(`create table if not exists billing_file_check (agency_id uuid not null references agency(id) on delete cascade, file_id uuid not null, checked_on date not null, differences int not null, primary key (agency_id, file_id))`);

const lastDay = (month: string) => { const [y, m] = month.split('-').map(Number) as [number, number]; return addDays(m === 12 ? `${y + 1}-01-01` : `${y}-${String(m + 1).padStart(2, '0')}-01`, -1); };
/** On a claim that left for the plan. */
const REPORTED = `c.submitted_at is not null and c.voided_at is null and c.status in ('submitted', 'accepted', 'adjudicated', 'closed')`;

export interface MemberMonth { member_id: string; member: string; episode_id: string; payer_id: string; payer: string; care_manager_id: string | null; care_manager: string | null; contacts: number; charges: number; reported: number; target: number | null; below: boolean }
/** Each member enrolled in ECM in a month: contacts on file, charges made and encounters the plan was told, beside the number of contacts the program watches for. */
export async function encountersByMember(ctx: Ctx, i: { month: string; payer_id?: string; payer_category?: string; program_id?: string }) {
  const from = `${i.month}-01`; const to = lastDay(i.month); const day = today(ctx); if (from > day) throw fieldError('month', 'This month has not started.');
  const params: unknown[] = [ctx.agency.id, from, to]; const only = (sql: string, v: unknown) => (v ? ` and ${sql.replace('?', `$${params.push(v)}`)}` : '');
  const cases = await openTags('billing', () => query<{ id: string; member_id: string; member: string; payer_id: string; payer: string; program_id: string; care_manager_id: string | null; care_manager: string | null }>(
    `select e.id, e.member_id, concat_ws(', ', m.last_name, m.first_name) as member, e.payer_id, p.name as payer, e.program_id, e.care_manager_id, u.name as care_manager
       from o_episode e join o_member m on m.id = e.member_id and m.deleted_at is null join o_program g on g.id = e.program_id join o_payer p on p.id = e.payer_id left join "user" u on u.id = e.care_manager_id
      where e.agency_id = $1 and e.deleted_at is null and ${isEcmSql('g')} and e.enrolled_on <= $3::date and (e.closed_on is null or e.closed_on >= $2::date)${only('e.payer_id = ?', i.payer_id)}${only('p.category = ?', i.payer_category)}${only('e.program_id = ?', i.program_id)}
        and ${mine(ctx, 'episode', 'e.id', params)} order by m.last_name, m.first_name, e.closed_on nulls first, e.enrolled_on desc`, params));
  const own = new Map<string, typeof cases[number]>(); for (const c of cases) if (!own.has(`${c.member_id}:${c.payer_id}`)) own.set(`${c.member_id}:${c.payer_id}`, c);
  const contacts = new Map<string, number>(); const zone = ctx.agency.timezone || 'America/Los_Angeles';
  for (const payerId of new Set(cases.map((c) => c.payer_id))) for (const c of await contactsOf(ctx.agency.id, zone, await ecmCasesFor(ctx.agency.id, payerId, from, to), from, to)) if (c.kind === 'note' && !c.why) contacts.set(`${c.member_id}:${payerId}`, (contacts.get(`${c.member_id}:${payerId}`) ?? 0) + 1);
  // Outreach before enrollment is no care management contact, so it is in neither column.
  const lines = await query<{ member_id: string; payer_id: string; charges: number; reported: number }>(
    `select l.member_id, l.payer_id, count(*)::int as charges, count(*) filter (where ${REPORTED})::int as reported from o_service_line l join o_program g on g.id = l.program_id left join o_claim c on c.id = l.claim_id and c.deleted_at is null
      where l.agency_id = $1 and l.deleted_at is null and l.voided_at is null and l.status <> 'non_billable' and not coalesce(l.is_outreach, false) and ${isEcmSql('g')} and l.service_date between $2::date and $3::date and l.member_id = any($4::uuid[]) group by 1, 2`, [ctx.agency.id, from, to, cases.map((c) => c.member_id)]);
  const billed = new Map(lines.map((l) => [`${l.member_id}:${l.payer_id}`, l])); const targets = new Map<string, number | null>();
  for (const c of own.values()) { const key = `${c.program_id}:${c.payer_id}`; if (!targets.has(key)) targets.set(key, ruleNumber(await ruleFor(query, ctx.agency.id, c, 'monthly_contacts', to))); }
  const ended = to < day;
  const members = [...own].map(([key, c]): MemberMonth => {
    const target = targets.get(`${c.program_id}:${c.payer_id}`) ?? null; const reported = billed.get(key)?.reported ?? 0;
    return { member_id: c.member_id, member: c.member, episode_id: c.id, payer_id: c.payer_id, payer: c.payer, care_manager_id: c.care_manager_id, care_manager: c.care_manager, contacts: contacts.get(key) ?? 0, charges: billed.get(key)?.charges ?? 0, reported, target, below: target !== null && reported < target };
  });
  return { month: i.month, from, to, ended, members };
}
defineAction({
  name: 'list_ecm_encounters', title: 'List ECM encounters per member', effect: 'read', permission: ['service_line.view'],
  description: 'For one month, each member enrolled in ECM with the contacts on file, the charges and the encounters reported to the health plan, and whether the reported ones are below the number the program watches for. That number is an indicator, not a billing rule.',
  input: z.object({ month: z.string().regex(/^\d{4}-(0[1-9]|1[0-2])$/, 'Enter a month.').describe('YYYY-MM.'), payer_id: z.uuid().optional().describe('Only this health plan.'), payer_category: z.string().max(60).optional().describe('Only payers of this category.'), program_id: z.uuid().optional().describe('Only this program.') }),
  run: encountersByMember,
});

// ---------- Return files compared with billing, every month ----------

/** What a care manager fixes: the contact itself. The rest is billing's. */
const CARE: Partial<Record<Difference['code'], [string, string]>> = { not_signed: ['note not signed', 'notes not signed'], no_charge: ['contact without a charge', 'contacts without a charge'], billed_not_reported: ['charge without a contact in the file', 'charges without a contact in the file'], billed_member_not_in_file: ['charge while the member is not in the file', 'charges while the member is not in the file'] };
const DAYS_AFTER = 60;
const careKey = (file: string, member: string) => `file_compare:${file}:care:${member}`; const billingKey = (file: string) => `file_compare:${file}:billing`;

/**
 * Once a day, each return file of a period that ended is compared with billing, from the day by which its charges should be on a claim until 60 days after the period.
 * One task per member goes to the care manager, one per file to billing. A task is asked for once; it closes by itself when nothing differs any more.
 */
export async function compareReturnFiles(ctx: Ctx, day = today(ctx)): Promise<{ files: number; differences: number }> {
  const s = billingSettings(ctx); const out = { files: 0, differences: 0 };
  const files = await query<{ id: string; status: string; payer_id: string; payer: string; from: string; to: string }>(
    `select f.id, f.status, f.payer_id, p.name as payer, f.period_start::text as from, f.period_end::text as to from o_exchange_file f join o_payer p on p.id = f.payer_id left join billing_file_check k on k.agency_id = f.agency_id and k.file_id = f.id
      where f.agency_id = $1 and f.deleted_at is null and f.direction = 'outbound' and f.kind in ('ECM_RTF', 'CS_RTF') and not coalesce(f.practice, false) and f.period_end + $3::int < $2::date and f.period_end + $4::int >= $2::date and (k.checked_on is null or k.checked_on < $2::date)
        and (f.status in ('generated', 'sent', 'acknowledged', 'accepted') or (f.status in ('replaced', 'cancelled') and k.file_id is not null and k.differences > 0))`, [ctx.agency.id, day, s.claimTargetDays, DAYS_AFTER]);
  if (!files.length) return out;
  const due = addBusinessDays(day, 5, (await agencySetup(ctx.agency.id)).calendar);
  const [biller] = s.followUpOwnerId ? [{ user_id: s.followUpOwnerId }] : await query<{ user_id: string }>(`select m.user_id from membership m join role r on r.id = m.role_id where m.agency_id = $1 and m.status = 'active' and r.key = 'billing_specialist' order by m.created_at limit 1`, [ctx.agency.id]);
  for (const f of files) {
    // A corrected file is compared in its own right, so the tasks of the one it replaced close.
    const r = ['replaced', 'cancelled'].includes(f.status) ? null : await reconcile(ctx, f.id); const members = r?.members ?? []; const period = `${usDay(f.from)} to ${usDay(f.to)}`; const wanted = new Set<string>();
    const asked = new Map((await query<{ source_key: string; status: string }>(`select source_key, status from o_task where agency_id = $1 and deleted_at is null and source_key like $2`, [ctx.agency.id, `file_compare:${f.id}:%`])).map((t) => [t.source_key, t.status]));
    for (const m of members) {
      const why = (Object.keys(CARE) as Array<Difference['code']>).map((k) => [CARE[k]!, m.differences.filter((d) => d.code === k).length] as const).filter(([, n]) => n); if (!why.length) continue; const key = careKey(f.id, m.memberId); wanted.add(key); if (asked.has(key)) continue;
      const [c] = await openTags('billing', () => query<{ id: string; care_manager_id: string | null }>(`select id, care_manager_id from o_episode where agency_id = $1 and member_id = $2 and payer_id = $3 and deleted_at is null and care_manager_id is not null order by closed_on desc nulls first, created_at desc limit 1`, [ctx.agency.id, m.memberId, f.payer_id]));
      await createTask(ctx, { subject: `Check contacts reported to ${f.payer}`, member_id: m.memberId, episode_id: c?.id ?? null, assignee_id: c?.care_manager_id ?? biller?.user_id ?? null, due_date: due, source: 'Billing', source_key: key,
        description: `The return file and the charges for ${period} differ: ${why.map(([w, n]) => count(n, ...w)).join(', ')}. The file counts ${count(m.reported, 'contact')}. ${m.billedAndSent} of them ${m.billedAndSent === 1 ? 'is' : 'are'} on a sent claim.` });
    }
    const total = r?.totals.differences ?? 0;
    if (total) { const key = billingKey(f.id); wanted.add(key); if (!asked.has(key)) await createTask(ctx, { subject: `Compare the ${f.payer} return file with billing`, assignee_id: biller?.user_id ?? null, due_date: due, source: 'Billing', source_key: key, description: `${count(total, 'difference')} for ${count(r!.totals.membersWithDifferences, 'member')}, ${period}. The list is under Compare with billing on the file.` }); }
    for (const [key, status] of asked) if (!wanted.has(key) && !['done', 'cancelled'].includes(status)) await closeTask(ctx, key);
    await query(`insert into billing_file_check (agency_id, file_id, checked_on, differences) values ($1,$2,$3,$4) on conflict (agency_id, file_id) do update set checked_on = excluded.checked_on, differences = excluded.differences`, [ctx.agency.id, f.id, day, total]);
    out.files += 1; out.differences += total;
  }
  return out;
}
