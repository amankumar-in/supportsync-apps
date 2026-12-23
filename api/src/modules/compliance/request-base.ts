// What every kind of records request shares: who works on it, when it is open, and how it ends.
import { now } from '../../lib/clock.js';
import type { Ctx } from '../../lib/context.js';
import { getRecord } from '../../platform/engine.js';
import type { RecordRow } from '../../platform/types.js';
import { displayName } from '../portal/service.js';
import { endAllTasks, manages } from './flow.js';

export const O = 'records_request';
export const works = (r: RecordRow, ctx: Ctx) => manages(ctx) || r.assigned_to === ctx.user.id;
export const open = (r: RecordRow) => !['completed', 'denied', 'withdrawn'].includes(String(r.status));
export const isRecords = (r: RecordRow) => ['copies', 'inspect'].includes(String(r.kind));
export const outsider = (r: RecordRow) => ['third_party', 'court'].includes(String(r.requester));
export const memberOf = (ctx: Ctx, r: RecordRow) => getRecord(ctx, 'member', String(r.member_id), { system: true });
export const nameOf = (m: RecordRow) => displayName(m as unknown as Parameters<typeof displayName>[0]);
export const who = async (ctx: Ctx, r: RecordRow) => (r.requester === 'member' ? nameOf(await memberOf(ctx, r)) : String(r.requester_name || 'Requester'));

export async function finish(ctx: Ctx, r: RecordRow, on: string, extra: Record<string, unknown>): Promise<Record<string, unknown>> {
  await endAllTasks(ctx, O, r.id);
  return { status: 'completed', completed_on: on, late: Boolean(r.due_on && on > String(r.due_on).slice(0, 10)), released_by: ctx.user.id, released_at: now().toISOString(), ...extra };
}
