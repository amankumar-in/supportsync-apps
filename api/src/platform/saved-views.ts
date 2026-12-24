// Saved list views: a person's own, one shared with chosen teams, or one for everyone at the agency (precedent: Salesforce list views, "Who sees this list view?").
// A view is only a way to look: whoever opens it sees the records their own role lets them see.
import { z } from 'zod';
import { query } from '../db/client.js';
import { now } from '../lib/clock.js';
import type { Ctx } from '../lib/context.js';
import { fieldError, forbidden, notFound } from '../lib/errors.js';
import { registerDdl } from './ddl.js';
import { getObject } from './registry.js';

registerDdl(`alter table saved_view add column if not exists team_ids uuid[]`);

export const viewInput = z.object({
  name: z.string().trim().min(1, 'View name is required.').max(80), config: z.record(z.string(), z.unknown()), position: z.number().int().optional(),
  /** Everyone at the agency sees it. */
  shared: z.boolean().optional(),
  /** These teams see it, beside the person who made it. */
  team_ids: z.array(z.uuid()).max(50).nullable().optional(),
});
interface Row { id: string; object: string; user_id: string | null; team_ids: string[] | null }
const COLUMNS = 'v.id, v.name, v.config, v.position, v.user_id is null as shared, v.team_ids, coalesce(v.user_id = $2, false) as mine';

/** The views of one record type that this person sees. */
export const listViews = (ctx: Ctx, object: string) => query(
  `select ${COLUMNS}, u.name as by_name from saved_view v left join "user" u on u.id = v.user_id where v.agency_id = $1 and v.object = $3 and (v.user_id is null or v.user_id = $2 or $4::uuid = any(v.team_ids)) order by v.position, v.created_at`,
  [ctx.agency.id, ctx.user.id, object, ctx.membership.team_id]);

/** The view a list opens with for everyone who has not chosen their own: one per record type, set by whoever customizes the product. */
async function oneForEveryone(ctx: Ctx, id: string, config: Record<string, unknown>, everyone: boolean): Promise<void> {
  if (!config.forEveryone) return;
  if (!ctx.can('setup.customize') || !everyone) throw forbidden('Only an administrator sets the view everyone starts with, and only on a view for everyone.');
  await query(`update saved_view set config = config - 'forEveryone' where agency_id = $1 and id <> $2 and object = (select object from saved_view where id = $2 and agency_id = $1)`, [ctx.agency.id, id]);
}

/** Who shares a list with everybody: whoever customizes the product, and for the registers of compliance whoever runs compliance. A register shows each reader only the rows open to them. */
const sharesWithAll = (ctx: Ctx, object: string): boolean => ctx.can('setup.customize') || (getObject(object)?.group === 'compliance' && ctx.can('compliance.manage'));

/** Everyone shares with their own team. Another team, or the whole agency, is for whoever customizes the product. */
async function assertAudience(ctx: Ctx, object: string, teams: string[], everyone: boolean): Promise<void> {
  if (sharesWithAll(ctx, object) || (!everyone && teams.every((t) => t === ctx.membership.team_id))) { if (teams.length && (await query(`select 1 from team where agency_id = $1 and id = any($2::uuid[])`, [ctx.agency.id, teams])).length !== new Set(teams).size) throw fieldError('team_ids', 'Choose a team of this agency.'); return; }
  throw forbidden(everyone ? 'Your role may not share a view with everyone.' : 'You can share a view with your own team.');
}

export async function createView(ctx: Ctx, object: string, body: z.infer<typeof viewInput>) {
  const teams = body.shared ? [] : body.team_ids ?? []; await assertAudience(ctx, object, teams, Boolean(body.shared));
  if (body.config.forEveryone && !(body.shared && ctx.can('setup.customize'))) throw forbidden('Only an administrator sets the view everyone starts with, and only on a view for everyone.');
  const [made] = await query<{ id: string }>(`insert into saved_view (agency_id, user_id, object, name, config, position, team_ids, created_at, updated_at) values ($1,$2,$3,$4,$5,$6,$7,$8,$8) returning id`,
    [ctx.agency.id, body.shared ? null : ctx.user.id, object, body.name, JSON.stringify(body.config), body.position ?? 0, teams.length ? teams : null, now()]);
  await oneForEveryone(ctx, made!.id, body.config, Boolean(body.shared));
  return (await query(`select ${COLUMNS} from saved_view v where v.agency_id = $1 and v.id = $3`, [ctx.agency.id, ctx.user.id, made!.id]))[0];
}

/** Its own person changes a private or team view; a view for everyone is for whoever customizes the product. */
async function mayChange(ctx: Ctx, id: string): Promise<Row> {
  const [row] = await query<Row>(`select id, object, user_id, team_ids from saved_view where id = $1 and agency_id = $2`, [id, ctx.agency.id]); if (!row) throw notFound('View');
  if (row.user_id === null ? !sharesWithAll(ctx, row.object) : row.user_id !== ctx.user.id) throw forbidden('Only the person who made this view can change it.');
  return row;
}

export async function changeView(ctx: Ctx, id: string, body: Partial<z.infer<typeof viewInput>>): Promise<void> {
  const row = await mayChange(ctx, id); const asked = body.shared !== undefined || body.team_ids !== undefined; const everyone = asked ? Boolean(body.shared) : row.user_id === null; const teams = everyone ? [] : asked ? body.team_ids ?? [] : row.team_ids ?? [];
  if (asked) await assertAudience(ctx, row.object, teams, everyone);
  if (body.config) await oneForEveryone(ctx, id, body.config, everyone);
  await query(`update saved_view set name = coalesce($3, name), config = coalesce($4, config), position = coalesce($5, position), user_id = $6, team_ids = $7, updated_at = $8 where id = $1 and agency_id = $2`,
    [id, ctx.agency.id, body.name ?? null, body.config ? JSON.stringify(body.config) : null, body.position ?? null, everyone ? null : row.user_id ?? ctx.user.id, teams.length ? teams : null, now()]);
}

export async function deleteView(ctx: Ctx, id: string): Promise<void> { await mayChange(ctx, id); await query(`delete from saved_view where id = $1 and agency_id = $2`, [id, ctx.agency.id]); }
