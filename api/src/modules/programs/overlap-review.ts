// One member, two programs, the same time: the services of a month that fully overlap, partly overlap or run back to back, for a clinician and a biller to look at
// (PROG-235). Nothing is denied or changed here: each says whether the two were separate, and a correction becomes a task. Precedent: the duplicate and overlap
// work lists of claim scrubbers, where a person clears each pair once with a reason.
import { z } from 'zod';
import { query } from '../../db/client.js';
import { inAgency } from '../../db/scope.js';
import { agencyToday, dayIn } from '../../lib/agency-date.js';
import { now } from '../../lib/clock.js';
import type { Ctx } from '../../lib/context.js';
import { conflict, fieldError, forbidden, notFound } from '../../lib/errors.js';
import { usDay } from '../../lib/words.js';
import { defineAction } from '../../platform/actions.js';
import { audit } from '../../platform/audit.js';
import { registerDdl } from '../../platform/ddl.js';
import { openSql } from '../../platform/engine.js';
import { createTask } from '../clinical/common.js';
import { systemCtx } from '../workflow/store.js';

registerDdl(
  `create table if not exists program_overlap_review (id uuid primary key default gen_random_uuid(), agency_id uuid not null references agency(id) on delete cascade, first_line uuid not null, second_line uuid not null, side text not null check (side in ('clinical', 'billing')),
     answer text not null check (answer in ('separate', 'correct')), note text, by_user text not null, by_name text not null, at timestamptz not null, times text not null, unique (agency_id, first_line, second_line, side))`);

export type OverlapKind = 'full' | 'partial' | 'back_to_back';
interface Line { id: string; number: string; program: string; code: string | null; on: string; from: string; to: string; staff: string | null; note_id: string | null }
export interface Overlap { first: Line; second: Line; member_id: string; member: string; kind: OverlapKind; same_staff: boolean; clinical: Answer | null; billing: Answer | null }
export interface Answer { answer: 'separate' | 'correct'; note: string | null; by: string; at: string }

/** Full: one lies within the other. Partial: they share some minutes. Back to back: one ends when the other starts. */
export function overlapKind(a: { from: string; to: string }, b: { from: string; to: string }): OverlapKind | null {
  if (a.to === b.from || b.to === a.from) return 'back_to_back';
  if (!(a.from < b.to && b.from < a.to)) return null;
  return (a.from <= b.from && a.to >= b.to) || (b.from <= a.from && b.to >= a.to) ? 'full' : 'partial';
}
const timesOf = (a: Line, b: Line) => [a, b].map((l) => `${l.on} ${l.from}-${l.to} ${l.code ?? ''}`).join('|');

const LINE = (p: string) => `json_build_object('id', ${p}.id, 'number', ${p}.number, 'program', ${p}p.name, 'code', ${p}.service_code, 'on', to_char(${p}.service_date, 'YYYY-MM-DD'), 'from', to_char(${p}.start_time::time, 'HH24:MI'), 'to', to_char(${p}.end_time::time, 'HH24:MI'), 'staff', (select u.name from "user" u where u.id = ${p}.rendering_user_id), 'note_id', ${p}.note_id)`;
const PAIRS = `from o_service_line a join o_service_line b on b.agency_id = a.agency_id and b.member_id = a.member_id and b.service_date = a.service_date and b.program_id <> a.program_id and (a.start_time::time, a.id) < (b.start_time::time, b.id)
    and a.start_time::time <= b.end_time::time and b.start_time::time <= a.end_time::time
  join o_program ap on ap.id = a.program_id join o_program bp on bp.id = b.program_id join o_member m on m.id = a.member_id and m.deleted_at is null
  where a.agency_id = $1 and a.deleted_at is null and b.deleted_at is null and a.voided_at is null and b.voided_at is null and a.start_time is not null and a.end_time is not null and b.start_time is not null and b.end_time is not null`;

export async function overlapsOf(ctx: Ctx, month: string, pair?: [string, string]): Promise<Overlap[]> {
  const params: unknown[] = [ctx.agency.id, `${month}-01`]; const p = (v: unknown) => `$${params.push(v)}`;
  const own = `${openSql(ctx, 'service_line', 'a.id', p)} and ${openSql(ctx, 'service_line', 'b.id', p)}`; const only = pair ? ` and a.id = ${p(pair[0])}::uuid and b.id = ${p(pair[1])}::uuid` : '';
  const rows = await query<{ a: Line; b: Line; member_id: string; member: string; same: boolean }>(`select ${LINE('a')} as a, ${LINE('b')} as b, a.member_id, trim(concat_ws(' ', m.first_name, m.last_name)) as member, a.rendering_user_id is not null and a.rendering_user_id = b.rendering_user_id as same
    ${PAIRS} and a.service_date >= $2::date and a.service_date < $2::date + interval '1 month' and ${own}${only} order by m.last_name, m.first_name, a.service_date, a.start_time limit 1000`, params);
  const said = await query<{ first_line: string; second_line: string; side: 'clinical' | 'billing'; answer: Answer['answer']; note: string | null; by_name: string; at: Date; times: string }>(`select * from program_overlap_review where agency_id = $1 and first_line = any($2::uuid[])`, [ctx.agency.id, rows.map((r) => r.a.id)]);
  return rows.flatMap((r) => {
    const kind = overlapKind(r.a, r.b); if (!kind) return [];
    // An answer is about the times it was given for: a changed service is asked again.
    const of = (side: string) => { const x = said.find((s) => s.first_line === r.a.id && s.second_line === r.b.id && s.side === side && s.times === timesOf(r.a, r.b)); return x ? { answer: x.answer, note: x.note, by: x.by_name, at: x.at.toISOString() } : null; };
    return [{ first: r.a, second: r.b, member_id: r.member_id, member: r.member, kind, same_staff: r.same, clinical: of('clinical'), billing: of('billing') }];
  });
}
const sides = (ctx: Ctx): Array<'clinical' | 'billing'> => [...(ctx.can('notes.cosign') ? ['clinical' as const] : []), ...(ctx.can('service_line.edit') ? ['billing' as const] : [])];

defineAction({
  name: 'list_program_overlaps', title: 'List services in two programs at the same time', effect: 'read', permission: ['service_line.view'],
  description: 'The services of one month that one member had in two programs at the same time: fully overlapping, partly overlapping, or back to back, with what the clinician and the biller decided.',
  input: z.object({ month: z.string().regex(/^\d{4}-(0[1-9]|1[0-2])$/, 'Month is required.').nullish().describe('The month as YYYY-MM. Empty is last month.') }),
  run: async (ctx, i) => { const month = i.month ?? lastMonth(agencyToday(ctx)); return { month, may: sides(ctx), overlaps: await overlapsOf(ctx, month) }; },
});
export const lastMonth = (today: string): string => { const d = new Date(`${today.slice(0, 7)}-01T00:00:00Z`); d.setUTCMonth(d.getUTCMonth() - 1); return d.toISOString().slice(0, 7); };

defineAction({
  name: 'review_program_overlap', title: 'Review services in two programs', effect: 'change', permission: ['service_line.view'],
  description: 'Records the clinical or the billing answer on two services that overlap: separate services, or one to correct. A correction gives a task to the biller. No charge changes by itself.',
  input: z.object({ first_line: z.uuid().describe('The charge that started first.'), second_line: z.uuid().describe('The other charge.'), side: z.enum(['clinical', 'billing'], { error: 'Review is required.' }).describe('The clinical or the billing review.'), answer: z.enum(['separate', 'correct'], { error: 'Decision is required.' }).describe('Separate services, or one needs a correction.'), note: z.string().trim().max(1000).nullish().describe('Why.') }),
  run: async (ctx, i) => {
    if (!sides(ctx).includes(i.side)) throw forbidden(i.side === 'clinical' ? 'The clinical review is done by a supervisor or clinician who co-signs notes.' : 'The billing review is done by someone who works on charges.');
    if (!i.note) throw fieldError('note', 'Reason is required.');
    const [line] = await query<{ month: string }>(`select to_char(service_date, 'YYYY-MM') as month from o_service_line where id = $1 and agency_id = $2`, [i.first_line, ctx.agency.id]); if (!line) throw notFound('Charge');
    const [pair] = await overlapsOf(ctx, line.month, [i.first_line, i.second_line]); if (!pair) throw conflict('These two services no longer overlap.');
    await query(`insert into program_overlap_review (agency_id, first_line, second_line, side, answer, note, by_user, by_name, at, times) values ($1,$2,$3,$4,$5,$6,$7,$8,$9,$10)
      on conflict (agency_id, first_line, second_line, side) do update set answer = excluded.answer, note = excluded.note, by_user = excluded.by_user, by_name = excluded.by_name, at = excluded.at, times = excluded.times`, [ctx.agency.id, i.first_line, i.second_line, i.side, i.answer, i.note, ctx.user.id, ctx.user.name, now(), timesOf(pair.first, pair.second)]);
    await audit({ agencyId: ctx.agency.id, userId: ctx.user.id, userName: ctx.user.name, action: 'activity', object: 'service_line', recordId: i.first_line, recordLabel: pair.first.number, summary: `${i.side === 'clinical' ? 'Clinical' : 'Billing'} review of the overlap with ${pair.second.number}: ${i.answer === 'separate' ? 'separate services' : 'needs a correction'}. ${i.note}`, ip: ctx.ip, userAgent: ctx.userAgent });
    if (i.answer === 'correct') await createTask(ctx, { subject: `Correct charge ${pair.first.number} or ${pair.second.number}`, assignee_id: i.side === 'billing' ? ctx.user.id : await (await import('../billing/visit-link.js')).billingOwner(ctx), member_id: pair.member_id, source: 'Billing', source_key: `overlap:${i.first_line}:${i.second_line}`, description: `Two programs recorded a service at the same time on ${usDay(pair.first.on)}. ${i.note}` });
    return { reviewed: true };
  },
});

/** Once a month, when last month has overlaps nobody looked at: one task for a supervisor and one for the biller. */
export async function askForOverlapReview(agencyId?: string): Promise<number> {
  const rows = await query<{ agency_id: string; month: string }>(`select distinct a.agency_id, to_char(a.service_date, 'YYYY-MM') as month ${PAIRS.replace('a.agency_id = $1 and ', '')} and a.service_date >= date_trunc('month', agency_day(a.agency_id, $1::timestamptz)) - interval '1 month' and a.service_date < date_trunc('month', agency_day(a.agency_id, $1::timestamptz))
    and not exists (select 1 from program_overlap_review r where r.agency_id = a.agency_id and r.first_line = a.id and r.second_line = b.id) ${agencyId ? 'and a.agency_id = $2' : ''}`, agencyId ? [now(), agencyId] : [now()]);
  let n = 0;
  for (const r of rows) await inAgency(r.agency_id, async () => {
    const ctx = await systemCtx(r.agency_id); const { billingOwner } = await import('../billing/visit-link.js'); const today = dayIn(ctx.agency.timezone, now());
    const [boss] = await query<{ user_id: string }>(`select m.user_id from membership m join role ro on ro.id = m.role_id where m.agency_id = $1 and m.status = 'active' and ro.key = 'supervisor' order by m.created_at limit 1`, [r.agency_id]);
    for (const [side, who] of [['clinical', boss?.user_id ?? null], ['billing', await billingOwner(ctx)]] as const) {
      const key = `overlaps:${r.month}:${side}`; if ((await query(`select 1 from o_task where agency_id = $1 and source_key = $2 and deleted_at is null`, [r.agency_id, key])).length) continue;
      await createTask(ctx, { subject: `Review services in two programs for ${new Date(`${r.month}-02T00:00:00Z`).toLocaleDateString('en-US', { month: 'long', year: 'numeric', timeZone: 'UTC' })}`, assignee_id: who, due_date: today, source: 'Billing', source_key: key, description: `Some members had services in two programs at the same time or back to back. Open Billing, Program overlaps, and record the ${side} answer for each.` }); n += 1;
    }
  });
  return n;
}
