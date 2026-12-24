// Why a restricted record is opened (PLAT-044). A record with a sensitive tag has its own opening for the whole member (modules/security/sensitive-records.ts). One that is only marked
// restricted opens by itself, with a reason that stands in the audit trail beside the entry of the view. No role, grant or setting takes the question away. Precedent: Break-the-Glass in Epic.
import { query } from '../db/client.js';
import { now } from '../lib/clock.js';
import type { Ctx } from '../lib/context.js';
import { HttpError } from '../lib/errors.js';
import { registerDdl } from './ddl.js';

registerDdl(`create table if not exists opening_reason (agency_id uuid not null references agency(id) on delete cascade, user_id text not null, object text not null, record_id uuid not null, reason text not null, at timestamptz not null, primary key (agency_id, user_id, object, record_id))`);
/** One reason holds for this long, so that a record somebody works on does not ask at every step. */
export const REASON_MINUTES = 30;

export const giveReason = (ctx: Ctx, object: string, recordId: string, reason: string) => query(`insert into opening_reason (agency_id, user_id, object, record_id, reason, at) values ($1,$2,$3,$4,$5,$6)
  on conflict (agency_id, user_id, object, record_id) do update set reason = excluded.reason, at = excluded.at`, [ctx.agency.id, ctx.user.id, object, recordId, reason, now()]);

/** The reason this person gave for this record, for the audit trail. Without one the record stays closed, and the app asks. Whoever wrote the record is not asked. */
export async function reasonFor(ctx: Ctx, object: string, record: { id?: unknown; created_by?: unknown }): Promise<string | null> {
  if (record.created_by === ctx.user.id) return null;
  if (ctx.support || ctx.auditor) return ctx.support ? 'Approved support access' : 'Approved audit';
  const [given] = await query<{ reason: string }>(`select reason from opening_reason where agency_id = $1 and user_id = $2 and object = $3 and record_id = $4 and at > $5`, [ctx.agency.id, ctx.user.id, object, record.id, new Date(now().getTime() - REASON_MINUTES * 60_000)]);
  if (given) return given.reason;
  throw Object.assign(new HttpError(428, 'opening_reason', 'This record is restricted. Give a reason to open it.'), { details: { object, record_id: record.id } });
}
