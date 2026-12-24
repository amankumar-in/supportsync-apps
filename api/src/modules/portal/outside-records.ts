// Records from other organizations on the member's Health page, each with its source (PORT-182). Precedent: MyChart's records from linked organizations.
// Shown only where a system of another organization is connected, only after staff confirmed whose record it is and finished the review, and never what was left out.
// A test result shows only once it is shared with the member, like every other result.
import { query } from '../../db/client.js';
import { labeller } from '../health-exchange/collect.js';
import { KIND_LABELS, KINDS, OBJECT_OF, type Entry, type Kind } from '../health-exchange/model.js';
import { detailOf } from '../health-exchange/send.js';
import { agencyHas } from '../platform-console/entitlements.js';
import { allowed, assertAllowed, type View } from './service.js';

/** A connected system that may hand in records. Until there is one the section is not there. */
export const connectedSource = async (agencyId: string) => (await query(`select 1 from fhir_app where agency_id = $1 and kind = 'system' and may_send and status = 'active' limit 1`, [agencyId])).length > 0;

interface Row { id: string; title: string; sender: string | null; day: string | null; received: string; kind: Kind; entry: Entry; restricted: boolean; state: string; closed: boolean; shared: boolean }
export async function outsideRecords(view: View) {
  if (!agencyHas(view.agency, 'clinical') || !(await connectedSource(view.agency.id))) return { connected: false as const, records: [] };
  await assertAllowed(view, { scope: 'health' }, 'health');
  // A filed copy that this person may not see (its tags are closed) closes the whole record.
  const rows = await query<Row>(`select r.id, r.title, r.sender, r.document_date::text as day, agency_day(r.agency_id, r.received_at)::text as received, i.kind, i.entry, i.restricted, i.state,
      (r.document_id is not null and d.id is null) or coalesce(d.sensitive, false) as closed,
      i.kind <> 'result' or exists (select 1 from o_lab_result l where l.agency_id = r.agency_id and l.id = i.target_id and l.member_id = r.member_id and l.released_at is not null and l.deleted_at is null) as shared
    from o_outside_record r join outside_item i on i.agency_id = r.agency_id and i.record_id = r.id left join o_document d on d.agency_id = r.agency_id and d.id = r.document_id and d.deleted_at is null
   where r.agency_id = $1 and r.member_id = $2 and r.deleted_at is null and r.via = 'connection' and r.status = 'done' order by coalesce(r.document_date, agency_day(r.agency_id, r.received_at)) desc, r.id, i.position limit 2000`, [view.agency.id, view.member.id]);
  const label = await labeller(view.agency.id); const out = new Map<string, { id: string; title: string; from: string | null; date: string; groups: Map<Kind, Array<{ name: string; detail: string; date: string | null }>> }>();
  for (const r of rows) {
    const reviewed = OBJECT_OF[r.kind] ? ['added', 'updated', 'in_chart'].includes(r.state) : r.state !== 'left_out';
    if (!reviewed || !r.shared || !allowed(view, { scope: 'health', sensitive: r.restricted || r.closed }).allow) continue;
    const one = out.get(r.id) ?? { id: r.id, title: r.title, from: r.sender, date: r.day ?? r.received, groups: new Map() }; out.set(r.id, one);
    one.groups.set(r.kind, [...(one.groups.get(r.kind) ?? []), { name: r.entry.name, detail: detailOf(r.entry, label), date: r.entry.date?.slice(0, 10) ?? null }]);
  }
  return { connected: true as const, records: [...out.values()].map((r) => ({ ...r, groups: KINDS.filter((k) => r.groups.has(k)).map((k) => ({ kind: k, label: KIND_LABELS[k], items: r.groups.get(k)! })) })) };
}
