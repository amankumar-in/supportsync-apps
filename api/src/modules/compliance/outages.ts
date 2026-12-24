// Outages (NFR-161): when the agency worked on paper, and what was entered afterwards. Nobody ticks a box: a record counts as entered after an outage when it took
// place while the system was down and was saved once it was back. The record keeps its own time. Precedent: the downtime log and reconciliation of an EHR (ONC SAFER
// guide "Contingency Planning", practice 2.1 to 2.4), where a supervisor compares the paper log with what is in the chart.
import { mailIn } from '../messaging/mail.js';
import { z } from 'zod';
import { query, queryAs } from '../../db/client.js';
import { now } from '../../lib/clock.js';
import type { Ctx } from '../../lib/context.js';
import { conflict, fieldError, forbidden, notFound } from '../../lib/errors.js';
import { defineAction } from '../../platform/actions.js';
import { audit } from '../../platform/audit.js';
import { registerDdl, tableOf } from '../../platform/ddl.js';
import { openSql } from '../../platform/engine.js';
import { getObject } from '../../platform/registry.js';
import { manages } from './flow.js';

registerDdl(`create table if not exists outage (id uuid primary key default gen_random_uuid(), agency_id uuid not null references agency(id) on delete cascade, started_at timestamptz not null, ended_at timestamptz, cause text not null, place text, note text, checked_at timestamptz, checked_by_name text, made_by text not null, made_by_name text not null, made_at timestamptz not null)`,
  `create index if not exists outage_agency_idx on outage (agency_id, started_at desc)`);

export const CAUSES = { system: 'SupportSync was down', internet: 'No internet', power: 'No power', other: 'Something else' } as const; type Cause = keyof typeof CAUSES;
export interface Outage { id: string; started_at: Date; ended_at: Date | null; cause: Cause; place: string | null; note: string | null; checked_at: Date | null; checked_by_name: string | null; made_by_name: string }

/** What is written on paper meanwhile, and when it took place. A day without a time counts from its first to its last minute. */
export const WHEN: Record<string, { from: (a: string) => string; to: (a: string) => string }> = {
  note: { from: (a) => `agency_moment(${a}.agency_id, ${a}.service_date, coalesce(${a}.start_time, time '00:00'))`, to: (a) => `agency_moment(${a}.agency_id, ${a}.service_date, coalesce(${a}.start_time, time '23:59'))` },
  outreach_attempt: { from: (a) => `${a}.attempted_at`, to: (a) => `${a}.attempted_at` }, med_dose: { from: (a) => `${a}.at`, to: (a) => `${a}.at` }, incident_report: { from: (a) => `${a}.occurred_at`, to: (a) => `${a}.occurred_at` },
};
registerDdl(`create or replace function agency_moment(a uuid, d date, t time) returns timestamptz language sql stable set search_path = public as $$ select (d + t) at time zone coalesce((select timezone from agency where id = a), 'America/Los_Angeles') $$`);

/** The agency's outages of the last 400 days, for marking a record on screen and on paper (`afterOutage` in web/src/lib/outage.ts). Closed ones only: before the end nothing is entered "after". */
export const recentOutages = (agencyId: string) => query<{ from: Date; to: Date }>(`select started_at as from, ended_at as to from outage where agency_id = $1 and ended_at is not null and ended_at > $2 order by started_at desc limit 50`, [agencyId, new Date(now().getTime() - 400 * 86_400_000)]);
/** The outage one record was entered after, or null. */
export async function outageOf(agencyId: string, object: string, id: string): Promise<{ from: Date; to: Date } | null> {
  const w = WHEN[object]; if (!w) return null;
  const [r] = await query<{ from: Date; to: Date }>(`select o.started_at as from, o.ended_at as to from ${tableOf(getObject(object)!)} x join outage o on o.agency_id = x.agency_id and o.ended_at is not null and ${w.to('x')} >= o.started_at and ${w.from('x')} <= o.ended_at and x.created_at >= o.ended_at where x.agency_id = $1 and x.id = $2 order by o.started_at limit 1`, [agencyId, id]); return r ?? null;
}

const allowed = (ctx: Ctx) => { if (!manages(ctx)) throw forbidden('Your role cannot change the downtime plan.'); };
const COLUMNS = 'id, started_at, ended_at, cause, place, note, checked_at, checked_by_name, made_by_name';
/** Times in which SupportSync itself did not answer, measured each minute (platform-console/service.ts, markMinute): offered, never written down by themselves. */
async function measuredGaps(on: Outage[]): Promise<Array<{ from: Date; to: Date }>> {
  const gaps = await queryAs<{ from: Date; to: Date }>('controls', `with m as (select minute, lead(minute) over (order by minute) as next from pc_minute where minute > $1)
    select minute + interval '1 minute' as from, next as to from m where next - minute > interval '10 minutes' order by minute desc limit 20`, [new Date(now().getTime() - 30 * 86_400_000)]);
  return gaps.filter((g) => !on.some((o) => new Date(o.started_at) < new Date(g.to) && (!o.ended_at || new Date(o.ended_at) > new Date(g.from)))).slice(0, 5);
}

defineAction({
  name: 'list_outages', title: 'Outages', effect: 'read', permission: ['compliance.manage'], description: 'When this agency worked without the system, how much was entered afterwards, and times in which SupportSync did not answer that are not recorded yet.', input: z.object({}),
  run: async (ctx) => {
    allowed(ctx); const rows = await query<Outage>(`select ${COLUMNS} from outage where agency_id = $1 order by started_at desc limit 100`, [ctx.agency.id]);
    return { outages: await Promise.all(rows.map(async (o) => ({ ...o, entered: o.ended_at ? (await entered(ctx, o)).reduce((n, g) => n + g.count, 0) : null }))), causes: CAUSES, measured: await measuredGaps(rows) };
  },
});
/** What was entered after one outage. Counts are of everything; the lines are only what this person may open. */
async function entered(ctx: Ctx, o: Pick<Outage, 'started_at' | 'ended_at'>, lines = false) {
  const out: Array<{ object: string; plural: string; count: number; rows: Array<{ id: string; number: string | null; took_place: Date; /** False: only the day is on file. */ timed: boolean; entered_at: Date; member: string | null }> }> = [];
  for (const [key, w] of Object.entries(WHEN)) {
    const def = getObject(key); if (!def) continue; const where = `x.agency_id = $1 and x.deleted_at is null and ${w.to('x')} >= $2 and ${w.from('x')} <= $3 and x.created_at >= $3`; const p: unknown[] = [ctx.agency.id, o.started_at, o.ended_at];
    const [n] = await query<{ n: number }>(`select count(*)::int as n from ${tableOf(def)} x where ${where}`, p); if (!n!.n) continue; let rows: Array<{ id: string; number: string | null; took_place: Date; /** False: only the day is on file. */ timed: boolean; entered_at: Date; member: string | null }> = [];
    if (lines && ctx.can(`${key}.view`)) rows = await query(`select x.id, ${def.numberPrefix ? 'x.number' : 'null'} as number, ${w.from('x')} as took_place, ${key === 'note' ? 'x.start_time is not null' : 'true'} as timed, x.created_at as entered_at, m.last_name || ', ' || m.first_name as member from ${tableOf(def)} x left join o_member m on m.id = x.member_id where ${where} and ${openSql(ctx, key, 'x.id', (v) => `$${p.push(v)}`)} order by 3 limit 200`, p);
    out.push({ object: key, plural: def.plural, count: n!.n, rows });
  }
  return out;
}
defineAction({
  name: 'show_outage', title: 'Outage', effect: 'read', permission: ['compliance.manage'], description: 'One outage and what was entered after it, to compare with the paper log.', input: z.object({ id: z.uuid().describe('The outage.') }),
  run: async (ctx, i) => { allowed(ctx); const [o] = await query<Outage>(`select ${COLUMNS} from outage where agency_id = $1 and id = $2`, [ctx.agency.id, i.id]); if (!o) throw notFound('Outage'); return { outage: o, cause: CAUSES[o.cause], entered: o.ended_at ? await entered(ctx, o, true) : [] }; },
});
defineAction({
  name: 'save_outage', title: 'Record an outage', effect: 'change', permission: ['compliance.manage'], description: 'Records from when until when staff worked without the system. What took place then and was entered afterwards is marked by itself.',
  input: z.object({ id: z.uuid().nullish().describe('Only to correct an outage on file.'), started_at: z.iso.datetime({ offset: true }).describe('When it began.'), ended_at: z.iso.datetime({ offset: true }).nullish().describe('When staff could work again. Empty while it lasts.'), cause: z.enum(Object.keys(CAUSES) as [Cause, ...Cause[]]).describe('Why staff could not use the system.'), place: z.string().trim().max(120).nullish().describe('The site, when only one was affected.'), note: z.string().trim().max(1000).nullish().describe('What happened. No member names.') }),
  run: async (ctx, i) => {
    allowed(ctx); const from = new Date(i.started_at); const to = i.ended_at ? new Date(i.ended_at) : null; const at = now(); if (from > at) throw fieldError('started_at', 'Start is in the future.'); if (to && to > at) throw fieldError('ended_at', 'End is in the future.'); if (to && to <= from) throw fieldError('ended_at', 'End must be after the start.');
    const [twice] = await query(`select 1 from outage where agency_id = $1 and id is distinct from $2 and coalesce(place, '') = coalesce($5, '') and started_at < coalesce($4, 'infinity'::timestamptz) and coalesce(ended_at, 'infinity') > $3`, [ctx.agency.id, i.id ?? null, from, to, i.place || null]); if (twice) throw conflict('An outage at this time is on file. Correct that one.');
    const v = [ctx.agency.id, from, to, i.cause, i.place || null, i.note || null]; const [o] = i.id ? await query<{ id: string }>(`update outage set started_at = $2, ended_at = $3, cause = $4, place = $5, note = $6, checked_at = null, checked_by_name = null where agency_id = $1 and id = $7 returning id`, [...v, i.id]) : await query<{ id: string }>(`insert into outage (agency_id, started_at, ended_at, cause, place, note, made_by, made_by_name, made_at) values ($1,$2,$3,$4,$5,$6,$7,$8,$9) returning id`, [...v, ctx.user.id, ctx.user.name, at]);
    if (!o) throw notFound('Outage'); await audit({ agencyId: ctx.agency.id, userId: ctx.user.id, userName: ctx.user.name, action: i.id ? 'update' : 'create', object: 'agency', recordId: ctx.agency.id, summary: `${i.id ? 'Corrected' : 'Recorded'} an outage: ${CAUSES[i.cause]}`, ip: ctx.ip, userAgent: ctx.userAgent }); return { id: o.id };
  },
});
defineAction({
  name: 'finish_outage', title: 'Mark the paper log as compared', effect: 'change', permission: ['compliance.manage'], description: 'Says that everything on the paper log of an outage is in the system. It names who compared it and when.', input: z.object({ id: z.uuid().describe('The outage.') }),
  run: async (ctx, i) => { allowed(ctx); const [o] = await query<{ ended_at: Date | null }>(`select ended_at from outage where agency_id = $1 and id = $2`, [ctx.agency.id, i.id]); if (!o) throw notFound('Outage'); if (!o.ended_at) throw conflict('Enter when the outage ended first.'); await query(`update outage set checked_at = $3, checked_by_name = $4 where agency_id = $1 and id = $2`, [ctx.agency.id, i.id, now(), ctx.user.name]); await audit({ agencyId: ctx.agency.id, userId: ctx.user.id, userName: ctx.user.name, action: 'update', object: 'agency', recordId: ctx.agency.id, summary: 'Compared the paper log of an outage with the system', ip: ctx.ip, userAgent: ctx.userAgent }); return { done: true }; },
});
/** Once the system is back: an email to the people the agency named, who may not be able to open the app at that moment. It names no person and no record. */
export async function tellContacts(agencyId: string, subject: string, body: string): Promise<number> {
  const { settingsFor } = await import('./settings.js'); const { queueOutbox } = await import('../scheduling/tables.js'); const to = [...new Set((await settingsFor(agencyId)).incident_contacts.map((c) => c.email?.trim().toLowerCase()).filter((e): e is string => Boolean(e)))];
  const title = subject.replace(/^SupportSync: /, '');
  for (const address of to) await queueOutbox({ agencyId, channel: 'email', to: address, kind: 'service_notice', meta: { staff: true, product: true }, at: now(), subject, body: mailIn('en', title.charAt(0).toUpperCase() + title.slice(1), ...body.split(/\n{2,}/)) }); return to.length;
}
