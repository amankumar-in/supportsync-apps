// The sales forecast: what is won, committed, likely and open per person in a month or quarter, next to the quota. A manager can put a figure of
// their own over a colleague's forecast; every quota and every such figure stays on file with who set it and why (precedent: Salesforce, HubSpot).
import { reachOf } from '../../platform/staff-roles.js';
import { z } from 'zod';
import { query } from '../../db/client.js';
import { agencyToday } from '../../lib/agency-date.js';
import { now } from '../../lib/clock.js';
import type { Ctx } from '../../lib/context.js';
import { forbidden, notFound } from '../../lib/errors.js';
import { defineAction, fieldError } from '../../platform/actions.js';
import { audit } from '../../platform/audit.js';
import { registerDdl } from '../../platform/ddl.js';
import { visibleIds } from '../../platform/engine.js';
import { platformInfo } from '../platform-console/tenant-info.js';

/** The forecast belongs to SupportSync's own sales workspace. An agency's opportunities are partnerships, which nobody forecasts by quarter. */
const salesOnly = (ctx: Ctx): void => { if (!platformInfo(ctx.agency).company) throw notFound('Forecast'); };

registerDdl(
  // One line per decision, never changed: the newest of a kind counts. A null amount takes the figure back.
  `create table if not exists crm_forecast_entry (
     id uuid primary key default gen_random_uuid(), agency_id uuid not null references agency(id) on delete cascade, user_id text not null, period text not null, kind text not null check (kind in ('quota', 'adjustment')),
     amount numeric(14,2), note text, created_by text, created_at timestamptz not null)`,
  `create index if not exists crm_forecast_entry_idx on crm_forecast_entry (agency_id, period, user_id, created_at)`,
);

const PERIOD = z.string().regex(/^\d{4}-(Q[1-4]|0[1-9]|1[0-2])$/, 'Choose a month or a quarter.').describe('A quarter such as 2027-Q1, or a month such as 2027-03');
const QUARTER = z.string().regex(/^\d{4}-Q[1-4]$/, 'Quotas and adjustments are set per quarter.').describe('The quarter, such as 2027-Q1');
/** First and last day of a period. */
export function daysOf(period: string): { start: string; end: string } {
  const year = Number(period.slice(0, 4)); const q = period[5] === 'Q'; const first = q ? (Number(period[6]) - 1) * 3 : Number(period.slice(5)) - 1; const iso = (d: Date) => d.toISOString().slice(0, 10);
  return { start: iso(new Date(Date.UTC(year, first, 1))), end: iso(new Date(Date.UTC(year, first + (q ? 3 : 1), 0))) };
}
export const quarterOf = (day: string) => `${day.slice(0, 4)}-Q${Math.floor((Number(day.slice(5, 7)) - 1) / 3) + 1}`;

interface Deal { id: string; name: string; owner_id: string | null; organization: string | null; stage: string; forecast: string | null; result: string; amount: number | null; close_date: string | null }
/** Opportunities that count in the period and that this person may open. */
async function dealsIn(ctx: Ctx, period: string, userId?: string): Promise<Deal[]> {
  const { start, end } = daysOf(period);
  const rows = await query<Deal>(
    `select o.id, o.name, o.owner_id, g.name as organization, o.stage, case when o.result = 'open' then coalesce(o.forecast, 'pipeline') end as forecast, o.result, o.amount::float as amount, to_char(o.close_date, 'YYYY-MM-DD') as close_date
       from o_opportunity o left join o_organization g on g.id = o.organization_id and g.agency_id = o.agency_id and g.deleted_at is null
      where o.agency_id = $1 and o.deleted_at is null and o.result in ('open', 'won') and o.close_date between $2 and $3 ${userId ? 'and o.owner_id = $4' : ''} order by o.close_date, o.name`, [ctx.agency.id, start, end, ...(userId ? [userId] : [])]);
  const seen = await visibleIds(ctx, 'opportunity', rows.map((r) => r.id)); return rows.filter((r) => seen.has(r.id));
}

interface Colleague { id: string; name: string; team_id: string | null; lead: string | null }
const staff = (ctx: Ctx) => query<Colleague>(`select m.user_id as id, u.name, m.team_id, t.lead_user_id as lead from membership m join "user" u on u.id = m.user_id left join team t on t.id = m.team_id where m.agency_id = $1 and m.status = 'active' order by u.name`, [ctx.agency.id]);
/** Who sets a quota or adjusts a forecast: an administrator for everyone, a team lead for the team, never for themselves. */
const manages = (ctx: Ctx, who: Colleague) => ctx.can('setup.customize') || (who.id !== ctx.user.id && who.lead === ctx.user.id);

interface Entry { user_id: string; kind: 'quota' | 'adjustment'; amount: number | null; note: string | null; by: string | null; at: Date }
const entriesOf = (ctx: Ctx, period: string, userId?: string) => query<Entry>(
  `select e.user_id, e.kind, e.amount::float as amount, e.note, u.name as by, e.created_at as at from crm_forecast_entry e left join "user" u on u.id = e.created_by where e.agency_id = $1 and e.period = $2 ${userId ? 'and e.user_id = $3' : ''} order by e.created_at desc, e.id`, [ctx.agency.id, period, ...(userId ? [userId] : [])]);

const sum = (rows: Deal[], fits: (d: Deal) => boolean) => rows.filter(fits).reduce((s, d) => s + (d.amount ?? 0), 0);

defineAction({
  name: 'get_forecast', title: 'Get forecast', effect: 'read', permission: ['opportunity.view'], description: 'Won, commit, best case and open pipeline per person for a month or quarter, with quotas and manager adjustments.', input: z.object({ period: PERIOD.optional().describe('A quarter such as 2027-Q1, or a month such as 2027-03. Empty is this quarter.') }),
  run: async (ctx, i) => {
    salesOnly(ctx);
    const period = i.period ?? quarterOf(agencyToday(ctx)); const quarter = period.includes('Q'); const [deals, people, entries] = await Promise.all([dealsIn(ctx, period), staff(ctx), quarter ? entriesOf(ctx, period) : []]);
    const latest = (id: string, kind: Entry['kind']) => entries.find((e) => e.user_id === id && e.kind === kind);
    // Someone sees the figures of colleagues whose opportunities they may open, or whom they lead.
    const all = reachOf(ctx, 'opportunity') === 'all'; const shown = new Set(deals.map((d) => d.owner_id ?? ''));
    for (const p of people) if (p.id === ctx.user.id ? latest(p.id, 'quota') : (all || manages(ctx, p)) && latest(p.id, 'quota')?.amount != null) shown.add(p.id);
    const rows = [...shown].map((id) => {
      const who = people.find((p) => p.id === id); const own = deals.filter((d) => (d.owner_id ?? '') === id); const adjusted = latest(id, 'adjustment');
      const closed = sum(own, (d) => d.result === 'won'); const by = (f: string) => sum(own, (d) => d.result === 'open' && d.forecast === f); const commit = by('commit');
      return {
        user_id: id || null, name: who?.name ?? null, team_id: who?.team_id ?? null, opportunities: own.length, closed, commit, best_case: by('best_case'), pipeline: by('pipeline'), quota: latest(id, 'quota')?.amount ?? null,
        forecast: adjusted?.amount ?? closed + commit, adjusted: adjusted && adjusted.amount !== null ? { amount: adjusted.amount, note: adjusted.note, by: adjusted.by, at: adjusted.at } : null, may_manage: Boolean(who && quarter && manages(ctx, who)),
      };
    }).sort((a, b) => b.forecast - a.forecast || String(a.name).localeCompare(String(b.name)));
    const stale = await query<{ id: string }>(`select id from o_opportunity where agency_id = $1 and deleted_at is null and result = 'open' and close_date < $2`, [ctx.agency.id, agencyToday(ctx)]);
    const undated = await query<{ id: string }>(`select id from o_opportunity where agency_id = $1 and deleted_at is null and result = 'open' and close_date is null`, [ctx.agency.id]);
    return {
      period, ...daysOf(period), current: quarterOf(agencyToday(ctx)), rows, past_close_date: (await visibleIds(ctx, 'opportunity', stale.map((s) => s.id))).size, no_close_date: (await visibleIds(ctx, 'opportunity', undated.map((s) => s.id))).size,
      may_add: quarter ? people.filter((p) => !shown.has(p.id) && manages(ctx, p)).map((p) => ({ id: p.id, name: p.name })) : [],
    };
  },
});

defineAction({
  name: 'get_forecast_of', title: 'Get forecast of a person', effect: 'read', permission: ['opportunity.view'], description: 'The opportunities behind one person’s forecast, and every quota and adjustment set for the period.', input: z.object({ period: PERIOD, user_id: z.string().max(80).describe('The person') }),
  run: async (ctx, i) => {
    salesOnly(ctx);
    const who = (await staff(ctx)).find((p) => p.id === i.user_id); const deals = await dealsIn(ctx, i.period, i.user_id);
    const may = i.user_id === ctx.user.id || reachOf(ctx, 'opportunity') === 'all' || Boolean(who && manages(ctx, who)); if (!may && !deals.length) throw forbidden();
    return { opportunities: deals, entries: may ? await entriesOf(ctx, i.period, i.user_id) : [] };
  },
});

defineAction({
  name: 'save_forecast_entry', title: 'Set quota or adjust forecast', effect: 'change', permission: ['opportunity.view'], description: 'Sets a colleague’s quota for a quarter, or puts a manager’s figure over their forecast with the reason. An empty amount takes it back. Earlier figures stay on file.',
  input: z.object({
    period: QUARTER, user_id: z.string().max(80).describe('The person it is for'), kind: z.enum(['quota', 'adjustment']).describe('What is set'), amount: z.number().min(0).max(999_999_999).nullable().describe('The figure. Empty takes it back.'),
    note: z.string().trim().max(500).nullable().optional().describe('Why. Required for an adjustment.'),
  }),
  run: async (ctx, i) => {
    salesOnly(ctx);
    const who = (await staff(ctx)).find((p) => p.id === i.user_id); if (!who || !manages(ctx, who)) throw forbidden();
    if (i.kind === 'adjustment' && i.amount !== null && !i.note) throw fieldError('note', 'Reason is required.');
    const before = (await entriesOf(ctx, i.period, i.user_id)).find((e) => e.kind === i.kind); if ((before?.amount ?? null) === i.amount && (before?.note ?? null) === (i.note || null)) return { saved: false };
    await query(`insert into crm_forecast_entry (agency_id, user_id, period, kind, amount, note, created_by, created_at) values ($1,$2,$3,$4,$5,$6,$7,$8)`, [ctx.agency.id, i.user_id, i.period, i.kind, i.amount, i.note || null, ctx.user.id, now()]);
    await audit({ agencyId: ctx.agency.id, userId: ctx.user.id, userName: ctx.user.name, action: 'update', object: 'opportunity', summary: `${i.amount === null ? 'Removed' : 'Set'} the ${i.kind === 'quota' ? 'quota' : 'forecast adjustment'} of ${who.name} for ${i.period}`, ip: ctx.ip });
    return { saved: true };
  },
});
