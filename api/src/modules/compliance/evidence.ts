// The evidence of a privacy incident: the audit trail around it and the affected records as they stood, copied when the incident opens and kept
// read-only with a fingerprint. Precedent: the evidence tab of a case in RLDatix and the preserved timeline of an incident in ServiceNow.
import { withWords } from '../../platform/audit-words.js';
import { readableChanges, readableTitles } from '../../platform/change-gate.js';
import { createHash } from 'node:crypto';
import { query } from '../../db/client.js';
import { addDays, agencyToday } from '../../lib/agency-date.js';
import { now } from '../../lib/clock.js';
import type { Ctx } from '../../lib/context.js';
import { badRequest, forbidden, notFound } from '../../lib/errors.js';
import { apartRows, withoutAddresses } from '../../platform/confidential-address.js';
import { agencyObjects } from '../../platform/engine.js';
import { getObject } from '../../platform/registry.js';
import { csvCell } from '../export/agency-export.js';
import type { RecordRow } from '../../platform/types.js';
import { logRead, manages } from './flow.js';

const csvLine = (cells: unknown[]) => cells.map(csvCell).join(',');
/** A snapshot holds this many audit entries at most, the newest first, and says when there were more. */
const MOST = 5000;
export interface Snapshot { id: string; taken_at: string; taken_by_name: string; why: string; from_at: string | null; to_at: string | null; events: number; versions: number; cut: boolean; sha256: string }
interface Content { events: Array<Record<string, unknown>>; versions: Array<{ object: string; label: string; id: string; record: Record<string, unknown> }> }

export const evidenceOf = (ctx: Ctx, incidentId: string) => query<Snapshot>(
  `select id, taken_at, taken_by_name, why, from_at, to_at, events, versions, cut, sha256 from privacy_evidence where agency_id = $1 and incident_id = $2 order by taken_at`, [ctx.agency.id, incidentId]);

const ids = (v: unknown): string[] => (Array.isArray(v) ? v.map(String) : []);
/** The records an incident names, whose current version is kept. */
async function named(ctx: Ctx, r: RecordRow): Promise<Array<{ object: string; id: string }>> {
  const affected = await query<{ member_id: string }>(`select member_id from privacy_affected where agency_id = $1 and incident_id = $2`, [ctx.agency.id, r.id]);
  return [...affected.map((a) => ({ object: 'member', id: a.member_id })), ...ids(r.disclosure_ids).map((id) => ({ object: 'disclosure', id })), ...ids(r.document_ids).map((id) => ({ object: 'document', id }))];
}
const fingerprint = (content: Content) => createHash('sha256').update(JSON.stringify(content)).digest('hex');

/** Copies the audit trail of the person, the address or the records named, for the period of the incident. Nothing to look for keeps nothing. */
export async function preserve(ctx: Ctx, r: RecordRow, why: string, period?: { from: string; to: string }): Promise<Snapshot | null> {
  const today = agencyToday(ctx); const seen = String(r.occurred_on ?? r.discovered_on ?? today).slice(0, 10);
  const from = period?.from ?? addDays(seen, -1); const to = period?.to ?? today;
  const records = await named(ctx, r); const who = r.subject_user_id ? String(r.subject_user_id) : null; const ip = (r.rule_facts as { ip?: string } | null)?.ip ?? null;
  if (!records.length && !who && !ip) return null;
  // A confidential address stays out of the copy: whoever needs it opens it on the member's page, with a reason.
  const types = new Map((await agencyObjects(ctx.agency.id)).map((o) => [o.key, o]));
  const events = await withWords(ctx.agency.id, await withoutAddresses(ctx.agency.id, types, await query<Record<string, unknown> & { changes: Record<string, unknown> | null }>(
    `select id, at, user_id, user_name, action, object, record_id, record_label, summary, changes, reason, ip, user_agent from audit_log
      where agency_id = $1 and agency_day($1, at) between $2::date and $3::date and (user_id = $4 or ip = $5 or exists (select 1 from jsonb_to_recordset($6::jsonb) as n(object text, id text) where n.object = audit_log.object and n.id = audit_log.record_id))
      order by at desc, id desc limit ${MOST + 1}`, [ctx.agency.id, from, to, who, ip, JSON.stringify(records)]), (e) => ({ object: e.object as string | null, id: e.record_id as string | null })));
  const versions: Content['versions'] = [];
  for (const x of records) {
    const [row] = await query<{ record: Record<string, unknown> }>(`select to_jsonb(t) as record from o_${x.object} t where t.agency_id = $1 and t.id = $2`, [ctx.agency.id, x.id]);
    for (const f of getObject(x.object)?.fields ?? []) if (row && f.format === 'ssn' && row.record[f.key]) row.record[f.key] = 'On the record';
    const type = types.get(x.object); if (row && type && (await apartRows(ctx.agency.id, type, [row.record])).size) for (const f of type.fields) if (f.apart && row.record[f.key]) row.record[f.key] = 'Confidential';
    if (row) versions.push({ object: x.object, label: getObject(x.object)?.label ?? x.object, id: x.id, record: row.record });
  }
  const cut = events.length > MOST; const content: Content = { events: events.slice(0, MOST), versions };
  const stored = JSON.parse(JSON.stringify(content)) as Content;
  const [made] = await query<Snapshot>(
    `insert into privacy_evidence (agency_id, incident_id, taken_at, taken_by_name, why, from_at, to_at, events, versions, cut, sha256, content)
     values ($1,$2,$3,$4,$5, ($6::date)::timestamp at time zone $12, ($7::date + 1)::timestamp at time zone $12, $8,$9,$10,$11,$13) returning id, taken_at, taken_by_name, why, from_at, to_at, events, versions, cut, sha256`,
    [ctx.agency.id, r.id, now(), ctx.user.name, why, from, to, stored.events.length, versions.length, cut, fingerprint(await reordered(stored)), ctx.agency.timezone, JSON.stringify(stored)]);
  return made!;
}
/** The database keeps the keys of a document in its own order; the fingerprint is made of that order, so it can be checked again later. */
const reordered = async (content: Content): Promise<Content> => (await query<{ c: Content }>(`select $1::jsonb as c`, [JSON.stringify(content)]))[0]!.c;

/** The whole snapshot as a spreadsheet file, checked against its fingerprint first. */
export async function evidenceFile(ctx: Ctx, r: RecordRow, id: string): Promise<{ name: string; csv: string }> {
  if (!manages(ctx)) throw forbidden('Your role cannot open the evidence.');
  const [e] = await query<Snapshot & { content: Content }>(`select * from privacy_evidence where agency_id = $1 and incident_id = $2 and id = $3`, [ctx.agency.id, r.id, id]); if (!e) throw notFound('Evidence');
  if (fingerprint(e.content) !== e.sha256) throw badRequest('This evidence has changed since it was saved. Contact SupportSync before you use it.');
  await logRead(ctx, 'privacy_incident', r, `Downloaded evidence taken ${new Date(e.taken_at).toISOString().slice(0, 10)} (${e.events} audit entries, ${e.versions} records)`);
  // The copy is kept whole; who reads it sees of each record and change what they may see on the record itself.
  const events = await readableChanges(ctx, await readableTitles(ctx, e.content.events as Array<Record<string, unknown> & { changes: unknown }>), (x) => ({ object: x.object as string | null, id: x.record_id as string | null }));
  const versions = (await readableChanges(ctx, e.content.versions.map((x) => ({ ...x, changes: x.record })), (x) => ({ object: x.object, id: x.id }))).map((x) => ({ ...x, record: x.changes }));
  const lines = [
    csvLine(['Incident', r.number]), csvLine(['Taken', new Date(e.taken_at).toISOString(), e.taken_by_name]), csvLine(['Fingerprint (SHA-256)', e.sha256]), ...(e.cut ? [csvLine([`Only the newest ${MOST} audit entries were kept.`])] : []), '',
    csvLine(['Time (UTC)', 'Person', 'Action', 'Record type', 'Record', 'What', 'Reason', 'Changes', 'Network address', 'Browser']),
    ...events.map((x) => csvLine([x.at, x.user_name, x.action, x.object, x.record_label ?? x.record_id, x.summary, x.reason, x.changes, x.ip, x.user_agent])), '',
    csvLine(['Record type', 'Record', 'As it was']), ...versions.map((x) => csvLine([x.label, x.id, x.record])),
  ];
  return { name: `Evidence ${String(r.number)} ${new Date(e.taken_at).toISOString().slice(0, 10)}.csv`, csv: lines.join('\r\n') };
}
