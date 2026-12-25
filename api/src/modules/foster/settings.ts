// Foster care settings, kept with the other agency settings. Foster care stays off until a person records the agency's own
// foster family agency license and confirms it (PROG-236).
import { ableTo } from '../../platform/by-role.js';
import { query } from '../../db/client.js';
import type { Ctx } from '../../lib/context.js';
import { now } from '../../lib/clock.js';
import { agencyToday } from '../../lib/agency-date.js';
import { badRequest, forbidden } from '../../lib/errors.js';
import { usDay } from '../../lib/words.js';
import { audit } from '../../platform/audit.js';
import { createRecord } from '../../platform/engine.js';
import { DEFAULTS, settingsProblem, type FosterSettings } from './rules.js';
import { openTags } from '../../db/scope.js';

export const resolveFoster = (settings: unknown): FosterSettings => ({ ...DEFAULTS, ...(((settings as { foster?: Partial<FosterSettings> } | null)?.foster) ?? {}) });
export async function fosterSettings(agencyId: string): Promise<FosterSettings> {
  const [row] = await query<{ settings: unknown }>(`select settings from agency where id = $1`, [agencyId]);
  return resolveFoster(row?.settings);
}
const write = (agencyId: string, s: FosterSettings) => query(`update agency set settings = jsonb_set(coalesce(settings, '{}'::jsonb), '{foster}', $2::jsonb) where id = $1`, [agencyId, JSON.stringify(s)]);
const log = (ctx: Ctx, summary: string, changes?: Record<string, { from: unknown; to: unknown }>) => audit({ agencyId: ctx.agency.id, userId: ctx.user.id, userName: ctx.user.name, action: 'update', object: 'agency', recordId: ctx.agency.id, summary, changes, ip: ctx.ip, userAgent: ctx.userAgent });
const admin = (ctx: Ctx) => { if (!ctx.can('setup.agency')) throw forbidden('Only an administrator can change foster care settings.'); };

/** Foster care works under a license that is in effect today. */
const started = (ctx: Ctx, from: string | null | undefined) => { if (from && from > agencyToday(ctx)) throw badRequest(`This license is not in effect until ${usDay(from)}.`); };

export async function saveFoster(ctx: Ctx, patch: Partial<FosterSettings>): Promise<FosterSettings> {
  admin(ctx);
  const before = await fosterSettings(ctx.agency.id); const next = { ...before, ...patch };
  const problem = settingsProblem(next); if (problem) throw badRequest(problem);
  if (next.supervisor_id && !(await query(`select 1 from membership m join role r on r.id = m.role_id where m.agency_id = $1 and m.user_id = $2 and m.status = 'active' and 'foster.manage' = any(held_permissions(m.agency_id, m.user_id))`, [ctx.agency.id, next.supervisor_id])).length) throw badRequest('Choose a supervisor whose role can supervise foster care.');
  if (next.on && !next.license_from) throw badRequest('License effective date is required.'); started(ctx, next.license_from);
  await write(ctx.agency.id, next);
  await log(ctx, 'Foster care settings changed', Object.fromEntries((Object.keys(next) as Array<keyof FosterSettings>).filter((k) => next[k] !== before[k]).map((k) => [k, { from: before[k], to: next[k] }])));
  return next;
}

export async function turnOn(ctx: Ctx, input: { license_number: string; license_name: string; license_from: string; licensing_office: string | null; confirmed: boolean }): Promise<FosterSettings> {
  admin(ctx);
  if (!input.confirmed) throw badRequest('Confirm that the agency holds this license.'); started(ctx, input.license_from);
  const before = await fosterSettings(ctx.agency.id);
  // The child's case is an episode of a foster care program, as every other service is.
  const [program] = await query<{ id: string }>(`select id from o_program where agency_id = $1 and deleted_at is null and type = 'foster' order by created_at limit 1`, [ctx.agency.id]);
  const program_id = program?.id ?? (await createRecord(ctx, 'program', { name: 'Foster care', code: 'FC', type: 'foster', status: 'active' }, { system: true })).id;
  const { confirmed: _confirmed, ...license } = input;
  const next: FosterSettings = { ...before, ...license, program_id, on: true, confirmed_by: ctx.user.id, confirmed_by_name: ctx.user.name, confirmed_at: now().toISOString() };
  await write(ctx.agency.id, next);
  await log(ctx, `Foster care turned on. License ${input.license_number} confirmed.`);
  return next;
}
export async function turnOff(ctx: Ctx): Promise<FosterSettings> {
  admin(ctx);
  const [open] = await openTags('capacity', () => query<{ n: number }>(`select count(*)::int as n from o_foster_placement where agency_id = $1 and deleted_at is null and status in ('planned','placed')`, [ctx.agency.id]));
  if (open!.n) throw badRequest('End every placement before you turn foster care off.');
  const next = { ...(await fosterSettings(ctx.agency.id)), on: false };
  await write(ctx.agency.id, next); await log(ctx, 'Foster care turned off'); return next;
}

/** Who supervises foster care: the person named in settings, else the first person whose role can, never the person excluded. */
export async function supervisorFor(agencyId: string, not?: unknown): Promise<string | null> {
  const s = await fosterSettings(agencyId);
  return (await ableTo(agencyId, 'foster.manage', { prefer: s.supervisor_id, first: ['supervisor'], not: not as string }))[0] ?? null;
}
