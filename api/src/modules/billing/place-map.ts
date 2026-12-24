// Which payers and which staff may be used at a site or in a county (CUST-014). A charge outside of it waits, with the reason in words, until somebody corrects the charge or the list.
// A site without a line of its own follows its county; a county without one is not limited. An empty list means everybody.
import { z } from 'zod';
import { query } from '../../db/client.js';
import { now } from '../../lib/clock.js';
import type { Ctx } from '../../lib/context.js';
import { conflict, notFound } from '../../lib/errors.js';
import { registerDdl } from '../../platform/ddl.js';
import { picklistOptions } from '../../platform/engine.js';
import { recordSetupChange, registerSetupItem } from '../../platform/setup-history.js';
import { defineAction, fieldError } from './access.js';
import { RULE_OWNERS, type ExtraFinding } from './check-extras.js';
import { rows, type Row } from './store.js';

registerSetupItem({ kind: 'place_limit', label: 'Payers and staff of a site', permission: 'setup.agency' });

registerDdl(`create table if not exists place_limit (id uuid primary key default gen_random_uuid(), agency_id uuid not null references agency(id) on delete cascade, site_id uuid, county text, payer_ids jsonb not null default '[]', user_ids jsonb not null default '[]', updated_at timestamptz not null, check ((site_id is null) <> (county is null)))`,
  `create unique index if not exists place_limit_one on place_limit (agency_id, coalesce(site_id::text, county))`);

export interface PlaceLimit { id: string; site_id: string | null; county: string | null; payer_ids: string[]; user_ids: string[] }
const limits = (ctx: Ctx) => query<PlaceLimit>(`select id, site_id, county, payer_ids, user_ids from place_limit where agency_id = $1`, [ctx.agency.id]);

/** The line that counts for a place: the site's own, else its county's. Pure. */
export const limitFor = (all: PlaceLimit[], site: { id: string; county: string | null } | null, county: string | null): PlaceLimit | null => (site && all.find((l) => l.site_id === site.id)) || all.find((l) => l.county !== null && l.county === (site ? site.county : county)) || null;
/** What stops a charge at a place. Pure, so that it can be tested by itself. */
export function placeFindings(limit: PlaceLimit | null, place: string, charge: { payer_id: string | null; user_id: string | null; payer: string; staff: string }): ExtraFinding[] {
  if (!limit) return []; const out: ExtraFinding[] = []; const say = (code: string, message: string) => out.push({ code, level: 'hold', reason: 'setup_incomplete', owner: RULE_OWNERS.billing, message });
  if (charge.payer_id && limit.payer_ids.length && !limit.payer_ids.includes(charge.payer_id)) say('payer_not_at_place', `${charge.payer} is not one of the payers for ${place}. Correct the payer or the site, or add the payer in Billing setup, under Sites, payers and staff.`);
  if (charge.user_id && limit.user_ids.length && !limit.user_ids.includes(charge.user_id)) say('staff_not_at_place', `${charge.staff} is not one of the staff for ${place}. Correct the provider or the site, or add the person in Billing setup, under Sites, payers and staff.`);
  return out;
}

const countyName = async (ctx: Ctx, key: string) => (await picklistOptions(ctx.agency.id, 'county_ca')).find((o) => o.value === key)?.label ?? key;
export async function placeCheck(ctx: Ctx, line: Row, member: Row | undefined, payerName: string | null): Promise<ExtraFinding[]> {
  const all = await limits(ctx); if (!all.length) return [];
  const [site] = line.site_id ? await rows(ctx, 'site', 't.id = $2', [line.site_id], 'limit 1') : []; const limit = limitFor(all, site ? { id: String(site.id), county: (site.county as string | null) ?? null } : null, (member?.county as string | null) ?? null); if (!limit) return [];
  const [who] = line.rendering_user_id ? await query<{ name: string }>(`select name from "user" where id = $1`, [line.rendering_user_id]) : [];
  return placeFindings(limit, limit.site_id ? String(site!.name) : `${await countyName(ctx, limit.county!)} County`, { payer_id: (line.payer_id as string | null) ?? null, user_id: (line.rendering_user_id as string | null) ?? null, payer: payerName ?? 'This payer', staff: who?.name ?? 'This person' });
}
/** Charges that were not billed yet follow the list as it is now. */
async function again(ctx: Ctx): Promise<number> { const { recheckWhere } = await import('./lines.js'); return (await recheckWhere(ctx, `t.claim_id is null and t.status in ('ready', 'held', 'encounter_only')`, [])).checked; }

const PERMISSION = ['setup.agency', 'payer_contract.edit'];
defineAction({
  name: 'list_place_limits', title: 'Payers and staff by site', effect: 'read', permission: ['setup.agency', 'payer_contract.view', 'claim.view'], description: 'Which payers and staff may be used at each site and county. A site or county that is not listed is not limited.', input: z.object({}),
  run: async (ctx) => {
    const all = await limits(ctx); const sites = await query<{ id: string; name: string }>(`select id, name from o_site where agency_id = $1 and id = any($2::uuid[])`, [ctx.agency.id, all.flatMap((l) => l.site_id ?? [])]); const payers = await query<{ id: string; name: string }>(`select id, name from o_payer where agency_id = $1 and id = any($2::uuid[])`, [ctx.agency.id, [...new Set(all.flatMap((l) => l.payer_ids))]]);
    const people = await query<{ id: string; name: string }>(`select u.id, u.name from membership m join "user" u on u.id = m.user_id where m.agency_id = $1 and u.id = any($2::text[])`, [ctx.agency.id, [...new Set(all.flatMap((l) => l.user_ids))]]);
    const named = (ids: string[], of: Array<{ id: string; name: string }>) => ids.map((id) => of.find((x) => x.id === id)).filter((x) => x !== undefined);
    return { limits: (await Promise.all(all.map(async (l) => ({ id: l.id, site_id: l.site_id, county: l.county, place: l.site_id ? sites.find((s) => s.id === l.site_id)?.name ?? 'Deleted site' : `${await countyName(ctx, l.county!)} County`, payers: named(l.payer_ids, payers), staff: named(l.user_ids, people) })))).sort((a, b) => a.place.localeCompare(b.place)), can_change: PERMISSION.some((p) => ctx.can(p)) };
  },
});
defineAction({
  name: 'save_place_limit', title: 'Save the payers and staff of a site', effect: 'change', permission: PERMISSION, description: 'Says which payers and staff may be used at one site or county. Charges that are not billed yet are checked again.',
  input: z.object({ limit_id: z.uuid().nullish().describe('The line to change; empty for a new one.'), site_id: z.uuid().nullish().describe('The site. Give a site or a county.'), county: z.string().max(60).nullish().describe('The county, as its key.'), payer_ids: z.array(z.uuid()).max(200).describe('The payers that may be used; empty for all.'), user_ids: z.array(z.string().max(80)).max(1000).describe('The staff who may be used; empty for all.') }),
  run: async (ctx, i) => {
    if (Boolean(i.site_id) === Boolean(i.county)) throw fieldError('site_id', 'Choose a site or a county.'); if (!i.payer_ids.length && !i.user_ids.length) throw fieldError('payer_ids', 'Choose the payers, the staff, or both.');
    if (i.site_id) { if (!(await rows(ctx, 'site', 't.id = $2', [i.site_id])).length) throw fieldError('site_id', 'Choose a site of this agency.'); } else if (!(await picklistOptions(ctx.agency.id, 'county_ca')).some((o) => o.value === i.county)) throw fieldError('county', 'Choose a county.');
    const payers = [...new Set(i.payer_ids)]; if ((await rows(ctx, 'payer', 't.id = any($2::uuid[])', [payers])).length !== payers.length) throw fieldError('payer_ids', 'Choose payers of this agency.');
    const people = [...new Set(i.user_ids)]; if ((await query(`select 1 from membership where agency_id = $1 and user_id = any($2::text[])`, [ctx.agency.id, people])).length !== people.length) throw fieldError('user_ids', 'Choose staff of this agency.');
    const all = await limits(ctx); const was = i.limit_id ? all.find((l) => l.id === i.limit_id) : undefined; if (i.limit_id && !was) throw notFound('Limit');
    if (all.some((l) => l.id !== was?.id && (i.site_id ? l.site_id === i.site_id : l.county === i.county))) throw conflict('This site or county is already in the list. Change that line.');
    const values = [i.site_id ?? null, i.site_id ? null : i.county, JSON.stringify(payers), JSON.stringify(people), now()];
    const [saved] = was ? await query<{ id: string }>(`update place_limit set site_id = $3, county = $4, payer_ids = $5, user_ids = $6, updated_at = $7 where agency_id = $1 and id = $2 returning id`, [ctx.agency.id, was.id, ...values]) : await query<{ id: string }>(`insert into place_limit (agency_id, site_id, county, payer_ids, user_ids, updated_at) values ($1,$2,$3,$4,$5,$6) returning id`, [ctx.agency.id, ...values]);
    await note(ctx, saved!.id, was ?? null, { site_id: i.site_id ?? null, county: i.site_id ? null : i.county ?? null, payer_ids: payers, user_ids: people }); return { id: saved!.id, checked: await again(ctx) };
  },
});
defineAction({
  name: 'remove_place_limit', title: 'Remove the limits of a site', effect: 'change', permission: PERMISSION, description: 'Every payer and all staff may be used at this site or county again. Charges that waited for it are checked again.', input: z.object({ limit_id: z.uuid().describe('The line to remove.') }),
  run: async (ctx, i) => { const [was] = await query<PlaceLimit>(`delete from place_limit where agency_id = $1 and id = $2 returning id, site_id, county, payer_ids, user_ids`, [ctx.agency.id, i.limit_id]); if (!was) throw notFound('Limit'); await note(ctx, was.id, was, null); return { checked: await again(ctx) }; },
});
async function note(ctx: Ctx, id: string, before: Omit<PlaceLimit, 'id'> | null, after: Omit<PlaceLimit, 'id'> | null): Promise<void> {
  const l = (after ?? before)!; const [site] = l.site_id ? await rows(ctx, 'site', 't.id = $2', [l.site_id]) : []; const state = (x: Omit<PlaceLimit, 'id'> | null) => x && { site_id: x.site_id, county: x.county, payer_ids: x.payer_ids, user_ids: x.user_ids };
  await recordSetupChange(ctx, { kind: 'place_limit', item: id, label: `Payers and staff: ${site ? String(site.name) : l.county ? `${await countyName(ctx, l.county)} County` : 'deleted site'}`, before: state(before), after: state(after) });
}
