// What left the agency and what became of it, on one list (PLAT-221). A status is only what somebody or the receiver's answer recorded; nothing is concluded from time passing or from
// the next step. "Accepted" says that the receiver took the transmission: whether a claim is payable stands on the claim. Precedent: the interface message list of Epic Bridges.
import { z } from 'zod';
import type { Ctx } from '../../lib/context.js';
import { query } from '../../db/client.js';
import { defineAction } from '../../platform/actions.js';
import { listRecords } from '../../platform/engine.js';
import { getPicklist } from '../../platform/registry.js';
import type { RecordRow } from '../../platform/types.js';

export const SENT_STATUS = { drafted: 'Drafted', signed: 'Signed', transmitted: 'Transmitted', received: 'Received', accepted: 'Accepted', rejected: 'Rejected', failed: 'Failed', cancelled: 'Canceled' } as const;
export type SentStatus = keyof typeof SENT_STATUS;
export interface SentItem { id: string; number: string; kind: string; receiver: string; way: string; status: SentStatus; status_label: string; at: string | null; link: string }
const word = (list: string, v: unknown) => getPicklist(list)?.options.find((o) => o.value === v)?.label ?? String(v ?? '');
interface Source { object: string; kind: string; date: string; status: Record<string, SentStatus>; receiver: (r: RecordRow, payers: Map<string, string>) => string; way: (r: RecordRow) => string; link: (r: RecordRow) => string; only?: { field: string; value: string } }
const payer = (r: RecordRow, payers: Map<string, string>) => payers.get(String(r.payer_id ?? '')) ?? 'Payer not recorded';
const SOURCES: Source[] = [
  { object: 'document_send', kind: 'Document', date: 'sent_at', status: { sent: 'transmitted', acknowledged: 'received', accepted: 'accepted', rejected: 'rejected', failed: 'failed' }, receiver: (r) => String(r.destination ?? ''), way: (r) => word('send_route', r.route), link: (r) => `/documents?doc=${r.document_id}` },
  { object: 'claim_submission', kind: 'Claim', date: 'created_at', status: { drafted: 'drafted', transmitted: 'transmitted', received: 'received', accepted: 'accepted', rejected: 'rejected', test: 'drafted', simulated: 'drafted', withdrawn: 'cancelled', cancelled: 'cancelled' }, receiver: payer, way: (r) => word('claim_route', r.route), link: (r) => `/o/claim/${r.claim_id}` },
  { object: 'exchange_file', kind: 'Plan file', date: 'created_at', only: { field: 'direction', value: 'outbound' }, status: { draft: 'drafted', awaiting_approval: 'drafted', approved: 'drafted', generated: 'drafted', simulated: 'drafted', recorded: 'transmitted', sent: 'transmitted', acknowledged: 'received', accepted: 'accepted', rejected: 'rejected', cancelled: 'cancelled' }, receiver: payer, way: () => 'File', link: (r) => `/exchange/files/${r.id}` },
  { object: 'prescription', kind: 'Prescription', date: 'created_at', status: { draft: 'drafted', pending: 'drafted', signed: 'signed', sent: 'transmitted', faxed: 'transmitted', printed: 'signed', verified: 'received', error: 'failed', cancelled: 'cancelled' }, receiver: (r) => String(r.sent_to ?? 'Pharmacy not chosen'), way: (r) => word('rx_route_chosen', r.route_chosen), link: (r) => `/o/prescription/${r.id}` },
];
/** The newest of each kind, read like any list: a record this person may not open is not on it. */
export const NEWEST = 200;
export async function sentItems(ctx: Ctx, f: { kind?: string | null; status?: SentStatus | null } = {}): Promise<SentItem[]> {
  const payers = new Map((await query<{ id: string; name: string }>(`select id, coalesce(short_name, name) as name from o_payer where agency_id = $1`, [ctx.agency.id])).map((p) => [p.id, p.name])); const out: SentItem[] = [];
  for (const s of SOURCES) {
    if (!ctx.can(`${s.object}.view`) || (f.kind && f.kind !== s.object)) continue;
    const values = f.status ? Object.keys(s.status).filter((k) => s.status[k] === f.status) : null; if (values && !values.length) continue;
    const { records: rows } = await listRecords(ctx, s.object, { filters: [...(s.only ? [{ field: s.only.field, op: 'eq' as const, value: s.only.value }] : []), ...(values ? [{ field: 'status', op: 'in' as const, value: values }] : [])], sort: [{ field: s.date, dir: 'desc' }], pageSize: NEWEST });
    for (const r of rows) { const status = s.status[String(r.status ?? '')]; if (!status) continue; const at = r.sent_at ?? r[s.date] ?? r.created_at; out.push({ id: `${s.object}:${r.id}`, number: String(r.number ?? ''), kind: s.kind, receiver: s.receiver(r, payers), way: s.way(r), status, status_label: SENT_STATUS[status], at: at ? new Date(at as string).toISOString() : null, link: s.link(r) }); }
  }
  return out.sort((a, b) => ((a.at ?? '') < (b.at ?? '') ? 1 : -1));
}
defineAction({
  name: 'list_sent_items', title: 'List what was sent outside', effect: 'read', permission: ['setup.integrations'], description: 'Documents, claims, plan files and prescriptions that were prepared or sent, with the receiver and the recorded status from drafted to accepted or rejected. An accepted transmission is not an accepted or paid claim.',
  input: z.object({ kind: z.enum(['document_send', 'claim_submission', 'exchange_file', 'prescription']).nullish().describe('Only this kind.'), status: z.enum(['drafted', 'signed', 'transmitted', 'received', 'accepted', 'rejected', 'failed', 'cancelled']).nullish().describe('Only this status.') }),
  run: async (ctx, i) => ({ items: await sentItems(ctx, i), newest: NEWEST }),
});
