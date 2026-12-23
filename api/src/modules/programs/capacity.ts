// Places in a program and at a site, and who carries how many cases (PROG-028). DHCS sets no staffing ratio for ECM, so every limit here is the agency's own:
// the program's member capacity and reserved places, the site's capacity, and each person's caseload. Going over one warns; it never stops an enrollment.
import { programWordSql } from '../../platform/program-name.js';
import { isEcmType } from '../casework/program-rules.js';
import { z } from 'zod';
import { query } from '../../db/client.js';
import type { Ctx } from '../../lib/context.js';
import { defineAction } from '../../platform/actions.js';
import { getRecord } from '../../platform/engine.js';
import type { HookContext } from '../../platform/types.js';
import { isActive, loadStaff } from '../workforce/service.js';
import { caseCounts } from '../workforce/caseloads.js';

type Q = HookContext['query'];
/** A member holds a place from enrollment until the case is closed. Referral and outreach are on their way in. */
const ACTIVE = `coalesce(e.stage, 'referral') in ('enrolled', 'closing')`; const PENDING = `coalesce(e.stage, 'referral') in ('referral', 'outreach')`;
const num = (v: unknown): number | null => (v === null || v === undefined || v === '' ? null : Number(v));

export interface Places { active: number; pending: number; reserved: number; capacity: number | null; /** Below zero when the program is over its capacity. Null without a capacity. */ open: number | null }
export const placesOf = (n: { active: number; pending: number; reserved?: number | null; capacity: number | null }): Places => { const reserved = n.reserved ?? 0; return { active: n.active, pending: n.pending, reserved, capacity: n.capacity, open: n.capacity === null ? null : n.capacity - n.active - reserved }; };

async function programPlaces(q: Q, agencyId: string, programId: string): Promise<{ name: string; places: Places } | null> {
  const [p] = await q<{ name: string; capacity: string | null; reserved: string | null; active: number; pending: number }>(
    `select ${programWordSql('p', 'This program')} as name, p.capacity, p.reserved_slots as reserved, count(e.id) filter (where ${ACTIVE})::int as active, count(e.id) filter (where ${PENDING})::int as pending
       from o_program p left join o_episode e on e.program_id = p.id and e.agency_id = p.agency_id and e.deleted_at is null where p.agency_id = $1 and p.id = $2 group by p.id`, [agencyId, programId]);
  return p ? { name: p.name, places: placesOf({ active: p.active, pending: p.pending, reserved: num(p.reserved), capacity: num(p.capacity) }) } : null;
}
async function sitePlaces(q: Q, agencyId: string, siteId: string): Promise<{ name: string; places: Places } | null> {
  const [s] = await q<{ name: string; capacity: string | null; active: number; pending: number }>(
    `select s.name, s.member_capacity as capacity, count(e.id) filter (where ${ACTIVE})::int as active, count(e.id) filter (where ${PENDING})::int as pending
       from o_site s left join o_episode e on e.site_id = s.id and e.agency_id = s.agency_id and e.deleted_at is null where s.agency_id = $1 and s.id = $2 group by s.id`, [agencyId, siteId]);
  return s ? { name: s.name, places: placesOf({ active: s.active, pending: s.pending, capacity: num(s.capacity) }) } : null;
}

const full = (name: string, p: Places): string | null => (p.open === null || p.open >= 1 ? null
  : `${name} has no open place: ${p.active} active${p.reserved ? ` and ${p.reserved} reserved` : ''}, with a capacity of ${p.capacity}.`);
/** What to say before one more member is enrolled in this case's program and site. Empty when there is room, or no limit is set. */
export async function capacityWarnings(q: Q, agencyId: string, episode: Record<string, unknown>): Promise<string[]> {
  const [program, site] = await Promise.all([episode.program_id ? programPlaces(q, agencyId, String(episode.program_id)) : null, episode.site_id ? sitePlaces(q, agencyId, String(episode.site_id)) : null]);
  return [program, site].flatMap((x) => (x ? [full(x.name, x.places)] : [])).filter((x): x is string => x !== null);
}

/** The capacity page of a program: its places, the same by site, and the people who lead its cases. Numbers only, no member is named. */
export async function programCapacity(ctx: Ctx, programId: string) {
  const program = await getRecord(ctx, 'program', programId); const a = ctx.agency.id;
  const [total, sites, led, staff, loads, alone] = await Promise.all([
    programPlaces(query, a, programId),
    query<{ id: string | null; name: string | null; capacity: string | null; active: number; pending: number; site_active: number; site_pending: number }>(
      `with c as (select e.site_id, count(*) filter (where ${ACTIVE} and e.program_id = $2)::int as active, count(*) filter (where ${PENDING} and e.program_id = $2)::int as pending, count(*) filter (where ${ACTIVE})::int as site_active, count(*) filter (where ${PENDING})::int as site_pending
                    from o_episode e where e.agency_id = $1 and e.deleted_at is null and coalesce(e.stage, 'referral') <> 'closed' group by e.site_id)
       select s.id, s.name, s.member_capacity as capacity, coalesce(c.active, 0) as active, coalesce(c.pending, 0) as pending, coalesce(c.site_active, 0) as site_active, coalesce(c.site_pending, 0) as site_pending
         from o_site s left join c on c.site_id = s.id where s.agency_id = $1 and s.deleted_at is null and coalesce(s.status, 'active') = 'active'
       union all select null, null, null, c.active, c.pending, c.site_active, c.site_pending from c where c.site_id is null and c.active + c.pending > 0
       order by 2 nulls last`, [a, programId]),
    query<{ user_id: string | null; n: number }>(`select e.care_manager_id as user_id, count(*)::int as n from o_episode e where e.agency_id = $1 and e.program_id = $2 and e.deleted_at is null and coalesce(e.stage, 'referral') <> 'closed' group by 1`, [a, programId]),
    loadStaff(a), caseCounts(a),
    query<{ id: string }>(`select e.id from o_episode e where e.agency_id = $1 and e.program_id = $2 and e.deleted_at is null and coalesce(e.stage, 'referral') <> 'closed' and e.care_manager_id is null order by e.created_at limit 500`, [a, programId]),
  ]);
  const named = Array.isArray(program.staff_ids) ? (program.staff_ids as string[]) : []; const target = num(program.caseload_target); const leads = new Map(led.map((l) => [l.user_id, l.n]));
  const people = staff.filter((s) => leads.has(s.user_id) || (isActive(s) && (named.includes(s.user_id) || s.program_ids.includes(programId)))).map((s) => {
    // A person's own limit comes first, then the program's target.
    const limit = s.caseload_capacity ?? target; const all = loads.get(s.user_id)?.led ?? 0;
    return { user_id: s.user_id, name: s.name, title: s.job_title ?? null, active: isActive(s), here: leads.get(s.user_id) ?? 0, all, limit, own_limit: s.caseload_capacity !== null, open: limit === null ? null : limit - all };
  }).sort((x, y) => (x.open ?? Infinity) - (y.open ?? Infinity) || x.name.localeCompare(y.name));
  return {
    can_edit: ctx.can('program.edit'), can_edit_site: ctx.can('site.edit'), ecm: isEcmType(String(program.type)), warn: { places: num(program.capacity_warn_percent), caseload: num(program.caseload_warn_percent) }, places: total!.places, caseload_target: target, unassigned: alone.map((e) => e.id), people,
    sites: sites.map((s) => ({ id: s.id, name: s.name, active: s.active, pending: s.pending, whole: placesOf({ active: s.site_active, pending: s.site_pending, capacity: num(s.capacity) }) })),
  };
}

defineAction({
  name: 'show_program_capacity', title: 'View program capacity', effect: 'read', permission: ['program.view', 'episode.view'], description: 'The places of a program: members active, on their way in and reserved, the places still open, the same for each site, and the caseload of each person who works in it.',
  input: z.object({ program_id: z.uuid('Program is required.').describe('The program.') }), run: (ctx, i) => programCapacity(ctx, i.program_id),
});
