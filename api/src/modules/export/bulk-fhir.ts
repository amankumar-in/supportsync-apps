// FHIR Bulk Data export for a partner's system: ask, wait, then collect one file for each kind of record (HL7 Bulk Data Access 2.0).
// Only a system an administrator allowed may ask. Each member is checked against consent, as in single reads; one it may not
// have is left out. Files go with the seven-day rule of agency-export.ts.
import { query } from '../../db/client.js';
import { now } from '../../lib/clock.js';
import type { AgencyRow } from '../../lib/context.js';
import { audit } from '../../platform/audit.js';
import { listRecords } from '../../platform/engine.js';
import { dropBuffer, readBlob } from '../documents/storage.js';
import { callerOf, everything, FhirError, type Caller } from '../health-exchange/fhir-api.js';
import type { Resource } from '../health-exchange/fhir.js';
import { RESOURCES, resourcesIn, type AppRow, type TokenRow } from '../health-exchange/smart.js';
import { setBulkReader, type ExportRow } from './agency-export.js';

const first = (v: unknown) => (Array.isArray(v) ? v.join(',') : v === undefined ? null : String(v));
const FORMATS = ['application/fhir+ndjson', 'application/ndjson', 'ndjson'];
export async function startBulk(c: Caller, input: Record<string, unknown>, groupId: string | null, url: string, prefer: string): Promise<string> {
  if (c.app.kind !== 'system' || !(c.app as AppRow & { may_bulk?: boolean }).may_bulk) throw new FhirError(403, 'forbidden', 'This connection may not export records in bulk.');
  if (!/respond-async/i.test(prefer)) throw new FhirError(400, 'invalid', 'Send the header Prefer: respond-async.'); const format = first(input._outputFormat); if (format && !FORMATS.includes(format.replace(/ /g, '+'))) throw new FhirError(400, 'not-supported', 'Only application/fhir+ndjson is available.');
  for (const k of ['_since', '_until', '_typeFilter', '_elements', 'patient']) if (input[k] !== undefined) throw new FhirError(400, 'not-supported', `${k} is not supported. Ask again without it.`);
  const allowed = resourcesIn(c.token.scopes) as string[]; const asked = first(input._type)?.split(',').map((t) => t.trim()).filter(Boolean) ?? null; const wrong = asked?.find((t) => !(RESOURCES as readonly string[]).includes(t)); if (wrong) throw new FhirError(400, 'not-supported', `${wrong} is not available from this server.`); const refused = asked?.find((t) => !allowed.includes(t)); if (refused) throw new FhirError(403, 'forbidden', `This access does not include ${refused}.`);
  if (groupId) { const [g] = await query(`select 1 from o_member_group where agency_id = $1 and id = $2 and shared and coalesce(of_object, 'member') = 'member' and deleted_at is null`, [c.agency.id, groupId]); if (!g) throw new FhirError(404, 'not-found', 'Group not found.'); }
  if ((await query(`select 1 from data_export where app_id = $1 and state in ('queued', 'running')`, [c.app.id])).length) throw new FhirError(429, 'throttled', 'An export for this connection is already running.');
  const [r] = await query<{ id: string }>(`insert into data_export (agency_id, kind, state, group_id, app_id, options, requested_name, requested_at) values ($1,'bulk','queued',$2,$3,$4,$5,$6) returning id`, [c.agency.id, groupId, c.app.id, JSON.stringify({ types: asked ?? allowed, scopes: c.token.scopes, url }), c.app.name, now()]);
  await audit({ agencyId: c.agency.id, userId: null, userName: c.app.name, action: 'export', object: 'data_export', recordId: r!.id, summary: 'Asked for a bulk export of health records' }); return r!.id;
}
const mine = async (c: Caller, id: string): Promise<ExportRow> => { const [r] = /^[0-9a-f-]{36}$/i.test(id) ? await query<ExportRow>(`select * from data_export where id = $1 and agency_id = $2 and app_id = $3`, [id, c.agency.id, c.app.id]) : []; if (!r || ['cancelled', 'expired'].includes(r.state)) throw new FhirError(404, 'not-found', 'Export not found.'); return r; };
export async function bulkStatus(c: Caller, id: string): Promise<{ done: false; progress: string } | { done: true; expires: string; manifest: Record<string, unknown> }> {
  const r = await mine(c, id); if (r.state === 'failed') throw new FhirError(500, 'exception', r.problem ?? 'The export stopped. Ask again.'); if (r.state !== 'ready') return { done: false, progress: (r.progress ?? 'In line').slice(0, 90) };
  return { done: true, expires: new Date(r.expires_at!).toUTCString(), manifest: { transactionTime: new Date(r.started_at ?? r.requested_at).toISOString(), request: String(r.options.url ?? ''), requiresAccessToken: true, output: r.files.map((f) => ({ type: f.type, url: `${c.base}/bulk/${r.id}/${f.name}`, count: f.count })), error: [] } };
}
export async function bulkFile(c: Caller, id: string, name: string): Promise<Buffer> { const r = await mine(c, id); const f = r.files.find((x) => x.name === name); if (r.state !== 'ready' || !f) throw new FhirError(404, 'not-found', 'File not found.'); await audit({ agencyId: c.agency.id, userId: null, userName: c.app.name, action: 'export', object: 'data_export', recordId: r.id, summary: `Collected ${name} (${f.count})` }); return readBlob(c.agency.id, f.sha256); }
export async function cancelBulk(c: Caller, id: string): Promise<void> { const r = await mine(c, id); await query(`update data_export set state = 'cancelled', files = '[]' where id = $1`, [r.id]); for (const f of r.files) await dropBuffer(c.agency.id, f.sha256); }

setBulkReader(async (ctx, row) => {
  const [app] = await query<AppRow>(`select * from fhir_app where id = $1 and agency_id = $2 and status = 'active'`, [row.app_id, row.agency_id]); if (!app) throw new Error('The connection was turned off.');
  // The access token is short; the export keeps the scopes it was asked with and reads as the same system.
  const caller = await callerOf(ctx.agency as AgencyRow, '', { app, token: { scopes: String(row.options.scopes), member_id: null, user_id: null, account_id: null } as unknown as TokenRow }); const members: string[] = [];
  for (let page = 1; ; page++) { const { records } = await listRecords(ctx, 'member', { system: true, filters: row.group_id ? [{ field: 'member_group', op: 'in', value: [row.group_id] }] : [], sort: [{ field: 'created_at', dir: 'asc' }], page, pageSize: 1000 }); members.push(...records.map((r) => r.id)); if (records.length < 1000) break; }
  return { members, only: row.options.types as string[], read: async (id) => { try { return ((await everything(caller, id)).entry as Array<{ resource: Resource }> | undefined ?? []).map((e) => e.resource); } catch (e) { if (e instanceof FhirError && [403, 404].includes(e.status)) return []; throw e; } } };
});
