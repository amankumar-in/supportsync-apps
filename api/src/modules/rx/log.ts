// What happened to prescriptions, for the audit and incident reports a prescriber reads (CLIN-236, 21 CFR 1311.150).
import { query } from '../../db/client.js';
import { now } from '../../lib/clock.js';
import type { Ctx } from '../../lib/context.js';
import { personId } from '../../lib/context.js';
import { registerDdl } from '../../platform/ddl.js';

registerDdl(
  `create table if not exists rx_event (id uuid primary key default gen_random_uuid(), agency_id uuid not null references agency(id) on delete cascade, at timestamptz not null, user_id text, user_name text not null, prescriber_id text, prescription_id uuid, member_id uuid, kind text not null, detail text not null, controlled boolean not null default false, incident boolean not null default false)`,
  `create index if not exists rx_event_idx on rx_event (agency_id, at)`,
);

export const EVENT_LABELS: Record<string, string> = {
  prepared: 'Prepared', changed: 'Changed', returned: 'Returned to the preparer', signed: 'Approved and signed', sent: 'Sent', verified: 'Verified by the network', send_failed: 'Sending failed', printed: 'Printed', faxed: 'Faxed', on_chart: 'Added without sending', cancelled: 'Canceled',
  pdmp: 'Monitoring database checked', sign_refused: 'Signing refused', second_factor_failed: 'Second factor failed', access_set_up: 'Controlled access set up', access_granted: 'Controlled access granted', access_revoked: 'Controlled access revoked',
};
export interface RxEvent { kind: keyof typeof EVENT_LABELS; detail: string; prescriber_id?: string | null; prescription_id?: string | null; member_id?: string | null; controlled?: boolean; incident?: boolean }
export async function logRx(ctx: Ctx, e: RxEvent): Promise<void> {
  await query(`insert into rx_event (agency_id, at, user_id, user_name, prescriber_id, prescription_id, member_id, kind, detail, controlled, incident) values ($1,$2,$3,$4,$5,$6,$7,$8,$9,$10,$11)`,
    [ctx.agency.id, now(), personId(ctx), ctx.user.name, e.prescriber_id ?? null, e.prescription_id ?? null, e.member_id ?? null, e.kind, e.detail, e.controlled === true, e.incident === true]);
}
