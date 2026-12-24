// Checks made when an absence or a visit is saved, whichever screen or import saves it.
import { dayOfValue, zoneOf } from '../../lib/agency-date.js';
import { now } from '../../lib/clock.js';
import { badRequest } from '../../lib/errors.js';
import type { HookContext, RecordRow } from '../../platform/types.js';
import { LAW } from './rules.js';
import { openTags } from '../../db/scope.js';

type Row = Record<string, unknown>;
const val = (next: Row, existing: RecordRow | null, key: string) => (next[key] === undefined ? existing?.[key] ?? null : next[key]);
const iso = (v: unknown) => (v instanceof Date ? v.toISOString() : String(v));

async function placementOf(ctx: HookContext, id: unknown): Promise<{ member_id: string; home_id: string; start_on: string | null; end_on: string | null; status: string } | null> {
  if (!id) return null;
  const [row] = await openTags('capacity', () => ctx.query<{ member_id: string; home_id: string; start_on: string | null; end_on: string | null; status: string }>(`select member_id, home_id, start_on::text as start_on, end_on::text as end_on, status from o_foster_placement where id = $1 and agency_id = $2 and deleted_at is null`, [id, ctx.agencyId]));
  return row ?? null;
}

export async function checkAbsence(ctx: HookContext, next: Row, existing: RecordRow | null): Promise<void> {
  const placement = await placementOf(ctx, val(next, existing, 'placement_id'));
  if (!placement || placement.status === 'planned' || placement.status === 'cancelled') throw badRequest('Choose a placement that has started.');
  if (placement.member_id !== val(next, existing, 'member_id')) throw badRequest('Choose the placement of this member.');
  const from = val(next, existing, 'from_at'); const to = val(next, existing, 'to_at');
  if (to && new Date(iso(to)) <= new Date(iso(from))) throw badRequest('Returned must be after left.');
  const zone = await zoneOf(ctx.query, ctx.agencyId);
  next.from_on = dayOfValue(zone, from); next.to_on = to ? dayOfValue(zone, to) : null;
  if (placement.start_on && String(next.from_on) < placement.start_on) throw badRequest('The absence starts before the placement.');
  if (placement.end_on && String(next.from_on) > placement.end_on) throw badRequest('The absence starts after the placement ended.');
  const [clash] = await ctx.query(`select 1 from o_foster_absence where agency_id = $1 and placement_id = $2 and deleted_at is null and id is distinct from $3 and from_at < coalesce($5::timestamptz, 'infinity') and coalesce(to_at, 'infinity') > $4::timestamptz limit 1`, [ctx.agencyId, val(next, existing, 'placement_id'), existing?.id ?? null, iso(from), to ? iso(to) : null]);
  if (clash) throw badRequest('This overlaps another absence.');
  if (val(next, existing, 'type') === 'alternative_care' && to && new Date(iso(to)).getTime() - new Date(iso(from)).getTime() > LAW.alternative_care_hours * 3_600_000 && !val(next, existing, 'approved_by')) throw badRequest('Alternative care longer than 72 hours needs an approver.');
  if (val(next, existing, 'paid') !== 'undecided' && !val(next, existing, 'paid_basis')) throw badRequest('Payment source is required.');
}

export async function checkVisit(ctx: HookContext, next: Row, existing: RecordRow | null): Promise<void> {
  const placement = await placementOf(ctx, val(next, existing, 'placement_id'));
  if (placement) { if (!val(next, existing, 'member_id') && val(next, existing, 'type') !== 'home') next.member_id = placement.member_id; if (!val(next, existing, 'home_id')) next.home_id = placement.home_id; }
  const type = val(next, existing, 'type');
  // A home visit is in the home's file, which never names a child.
  if (type === 'home') { if (!val(next, existing, 'home_id')) throw badRequest('Home is required.'); next.member_id = null; next.placement_id = null; }
  else if (!val(next, existing, 'member_id')) throw badRequest('Member is required.');
  const start = new Date(iso(val(next, existing, 'start_at'))); const end = val(next, existing, 'end_at');
  if (end && new Date(iso(end)) <= start) throw badRequest('End must be after start.');
  const status = val(next, existing, 'status');
  if (status === 'held') {
    if (start > now()) throw badRequest('A visit in the future cannot be marked held.');
    for (const [key, label] of [['present', 'People present'], ['summary', 'Summary']] as const) if (!String(val(next, existing, key) ?? '').trim()) throw badRequest(`${label} is required.`);
    if (String(val(next, existing, 'concerns') ?? '').trim() && !String(val(next, existing, 'resolution') ?? '').trim()) throw badRequest('How concerns were resolved is required.');
  }
  if ((status === 'missed' || status === 'cancelled') && !val(next, existing, 'missed_reason')) throw badRequest('Reason is required.');
}
