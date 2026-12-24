// Reading the audit trail: the list with its filters, a file of it, and who opened one record. Precedents: Salesforce Setup Audit Trail (list, download) and
// the access report of Epic ("who opened this chart"). The privacy officer reads it as their work; everybody else gives a reason first, which is kept.
import { hasRole } from '../../platform/by-role.js';
import type { FastifyInstance } from 'fastify';
import { z } from 'zod';
import { query } from '../../db/client.js';
import { now } from '../../lib/clock.js';
import { assertCan, requireMember, type Ctx } from '../../lib/context.js';
import { HttpError, notFound } from '../../lib/errors.js';
import { defineAction, fieldError } from '../../platform/actions.js';
import { audit } from '../../platform/audit.js';
import { verifyAuditChain } from '../../platform/audit-chain.js';
import { registerDdl, tableOf } from '../../platform/ddl.js';
import { agencyObjects, getRecord } from '../../platform/engine.js';
import { withoutAddresses } from '../../platform/confidential-address.js';
import { changesFor } from '../../platform/fields.js';
import { changeLines } from '../../platform/readable.js';
import { getObject } from '../../platform/registry.js';
import { settingsFor } from '../compliance/settings.js';
import { toCsv } from '../workforce/service.js';

registerDdl(`create table if not exists audit_reading (id uuid primary key default gen_random_uuid(), agency_id uuid not null references agency(id) on delete cascade, user_id text not null, reason text not null, at timestamptz not null)`,
  `create index if not exists audit_reading_idx on audit_reading (agency_id, user_id, at desc)`);

/** A reason holds for one sitting. */
const MINUTES = 60;
const isOfficer = async (ctx: Ctx): Promise<boolean> => { if (hasRole(ctx, 'privacy_officer')) return true; const s = await settingsFor(ctx.agency.id); return [s.privacy_officer_id, s.backup_officer_id].includes(ctx.user.id); };
/** Every way of reading the trail asks here: the page, the file, the assistant and the reports. */
export async function assertAuditOpen(ctx: Ctx): Promise<void> {
  assertCan(ctx, 'audit.view'); if (await isOfficer(ctx)) return;
  const [open] = await query(`select 1 from audit_reading where agency_id = $1 and user_id = $2 and at > $3 limit 1`, [ctx.agency.id, ctx.user.id, new Date(now().getTime() - MINUTES * 60_000)]);
  if (!open) throw new HttpError(403, 'reason_required', 'Give a reason to open the audit log.');
}
defineAction({
  name: 'open_audit_log', title: 'Give the reason for opening the audit log', effect: 'change', permission: ['audit.view'],
  description: 'Keeps why this person reads the audit log and opens it to them for an hour. The privacy officer needs no reason.',
  input: z.object({ reason: z.string({ error: 'Reason is required.' }).trim().min(5, 'Reason is required.').max(500).describe('Why the audit log is opened, in the person’s own words.') }),
  run: async (ctx, i) => {
    await query(`insert into audit_reading (agency_id, user_id, reason, at) values ($1,$2,$3,$4)`, [ctx.agency.id, ctx.user.id, i.reason, now()]);
    await audit({ agencyId: ctx.agency.id, userId: ctx.user.id, userName: ctx.user.name, action: 'view', object: 'audit_log', summary: 'Opened the audit log', reason: i.reason, ip: ctx.ip, userAgent: ctx.userAgent }); return { ok: true };
  },
});

const Filter = z.object({ userId: z.string().optional(), action: z.string().optional(), object: z.string().optional(), recordId: z.string().optional(), memberId: z.uuid().optional(), outcome: z.enum(['allowed', 'refused']).optional(), from: z.string().optional(), to: z.string().optional(), q: z.string().max(100).optional() });
function whereOf(ctx: Ctx, f: z.infer<typeof Filter>): { where: string; params: unknown[] } {
  const where = ['agency_id = $1']; const params: unknown[] = [ctx.agency.id]; const add = (sql: string, value: unknown) => { params.push(value); where.push(sql.replaceAll('?', `$${params.length}`)); };
  if (f.userId) add('user_id = ?', f.userId); if (f.action) add('action = ?', f.action); if (f.object) add('object = ?', f.object); if (f.recordId) add('record_id = ?', f.recordId);
  // Entries from before the member was kept with each of them are found by the member's own record.
  if (f.memberId) add(`(member_id = ?::uuid or (object = 'member' and record_id = ?::text))`, f.memberId);
  if (f.outcome === 'refused') where.push(`outcome = 'refused'`); if (f.outcome === 'allowed') where.push(`outcome is distinct from 'refused'`);
  if (f.from) add('at >= ?::timestamptz', f.from); if (f.to) add('at <= ?::timestamptz', f.to);
  if (f.q) add(`(coalesce(summary,'') || ' ' || coalesce(record_label,'') || ' ' || coalesce(user_name,'')) ilike ?`, `%${f.q}%`);
  return { where: where.join(' and '), params };
}
interface Entry { id: number; at: Date; user_id: string | null; user_name: string | null; role_name: string | null; action: string; object: string | null; record_id: string | null; record_label: string | null; summary: string | null; changes: Record<string, unknown> | null; reason: string | null; ip: string | null; outcome: string | null; session_id: string | null; device_id: string | null; device_at: Date | null; grant_id: string | null }
const COLUMNS = 'id, at, user_id, user_name, role_name, action, object, record_id, record_label, summary, changes, reason, ip, outcome, session_id, device_id, device_at, grant_id';
/** More than this does not open in a spreadsheet; the dates make it smaller. */
const MOST = 100_000;

export async function auditLogRoutes(app: FastifyInstance): Promise<void> {
  app.post('/api/audit/query', async (request) => {
    const ctx = await requireMember(request); await assertAuditOpen(ctx);
    const body = Filter.extend({ page: z.number().int().min(1).optional(), pageSize: z.number().int().min(1).max(200).optional() }).parse(request.body ?? {});
    const { where, params } = whereOf(ctx, body); const pageSize = body.pageSize ?? 50; const page = body.page ?? 1;
    const [found, count, check] = await Promise.all([
      query<Entry>(`select ${COLUMNS} from audit_log where ${where} order by at desc, id desc limit ${pageSize} offset ${(page - 1) * pageSize}`, params),
      query<{ count: number }>(`select count(*)::int as count from audit_log where ${where}`, params),
      query<{ at: Date; intact: boolean }>(`select at, intact from audit_check where agency_id = $1 order by at desc limit 1`, [ctx.agency.id]),
    ]);
    const types = new Map((await agencyObjects(ctx.agency.id)).map((o) => [o.key, o]));
    const entries = await withoutAddresses(ctx.agency.id, types, found, (e) => ({ object: e.object, id: e.record_id }));
    const lines = await changeLines(ctx, entries.map((e) => ({ object: e.object, changes: changesFor(ctx, types.get(e.object ?? ''), e.changes) })));
    return { entries: entries.map(({ changes: _, ...e }, i) => ({ ...e, lines: lines[i]! })), total: count[0]?.count ?? 0, page, pageSize, check: check[0] ?? null };
  });

  app.post('/api/audit/export', async (request, reply) => {
    const ctx = await requireMember(request); await assertAuditOpen(ctx); assertCan(ctx, 'data.export'); const f = Filter.parse(request.body ?? {}); const { where, params } = whereOf(ctx, f);
    const rows = await query<Entry>(`select ${COLUMNS} from audit_log where ${where} order by at desc, id desc limit ${MOST + 1}`, params);
    if (rows.length > MOST) throw new HttpError(400, 'too_many', `This is more than ${MOST.toLocaleString('en-US')} entries. Choose a shorter period.`);
    const when = new Intl.DateTimeFormat('en-US', { timeZone: ctx.agency.timezone, dateStyle: 'short', timeStyle: 'medium' }); const label = (k: string | null) => (k ? getObject(k)?.label ?? '' : '');
    const csv = toCsv([['Date and time', 'User', 'Role', 'Action', 'Outcome', 'Record type', 'Record', 'Details', 'Reason', 'IP address', 'Sign-in', 'Device', 'Device clock', 'Emergency access', 'Entry'],
      ...rows.map((r) => [when.format(new Date(r.at)), r.user_name ?? 'System', r.role_name, r.action.replace(/_/g, ' '), r.outcome ?? 'allowed', label(r.object), r.record_label, r.summary, r.reason, r.ip, r.session_id, r.device_id, r.device_at ? when.format(new Date(r.device_at)) : '', r.grant_id ? 'Yes' : '', r.id])]);
    await audit({ agencyId: ctx.agency.id, userId: ctx.user.id, userName: ctx.user.name, action: 'export', object: 'audit_log', rows: rows.length, summary: `Exported ${rows.length} audit log ${rows.length === 1 ? 'entry' : 'entries'}`, ip: ctx.ip, userAgent: ctx.userAgent });
    return reply.header('content-type', 'text/csv; charset=utf-8').header('content-disposition', `attachment; filename="audit-log-PHI.csv"`).send(`\ufeff${csv}`);
  });
}

defineAction({
  name: 'check_audit_log', title: 'Check that the audit log is complete', effect: 'read', permission: ['audit.view'],
  description: 'Recomputes the chain of the audit log from its first entry and says whether any entry was changed or removed. The product does this every night too.', input: z.object({}),
  run: async (ctx) => { await assertAuditOpen(ctx); const r = await verifyAuditChain(ctx.agency.id); return { intact: r.intact, entries: r.entries, at: now().toISOString() }; },
});

defineAction({
  name: 'list_record_openings', title: 'List who opened a record', effect: 'read', permission: ['audit.view'],
  description: 'Everybody who opened a record, or anything of a member, with their role, the time and the reason they gave. Restricted records of the member are not listed.',
  input: z.object({ object: z.string().describe('Record type, such as member.'), id: z.uuid().describe('The record.'), user_id: z.string().max(80).nullish().describe('Only this staff member.'), from: z.iso.date().nullish().describe('First day.'), to: z.iso.date().nullish().describe('Last day.'), page: z.number().int().min(1).default(1).describe('Page of 50 entries.') }),
  run: async (ctx, i) => {
    await assertAuditOpen(ctx); if (i.from && i.to && i.from > i.to) throw fieldError('to', 'Choose a last day on or after the first day.'); const def = getObject(i.object); if (!def || !tableOf(def)) throw notFound('Record'); await getRecord(ctx, i.object, i.id, { audit: false });
    const of = i.object === 'member' ? `(member_id = $2::uuid or (object = 'member' and record_id = $2::text)) and restricted is not true` : `object = '${def.key}' and record_id = $2::text`;
    const params: unknown[] = [ctx.agency.id, i.id]; const where = `agency_id = $1 and ${of} and (action in ('view', 'export', 'print', 'download', 'disclose', 'disclosure', 'refused') or action ~ '(opened|downloaded)$')${i.user_id ? ` and user_id = $${params.push(i.user_id)}` : ''}${i.from ? ` and agency_day($1, at) >= $${params.push(i.from)}::date` : ''}${i.to ? ` and agency_day($1, at) <= $${params.push(i.to)}::date` : ''}`;
    // The people to choose from: everybody on the list, also while one of them is chosen.
    const staff = i.page > 1 ? [] : await query<{ id: string; name: string }>(`select user_id as id, max(user_name) as name from audit_log where agency_id = $1 and ${of} and (action in ('view', 'export', 'print', 'download', 'disclose', 'disclosure', 'refused') or action ~ '(opened|downloaded)$') and user_id is not null group by user_id order by 2`, [ctx.agency.id, i.id]);
    const [rows, [n], [people]] = await Promise.all([
      query<Entry>(`select ${COLUMNS} from audit_log where ${where} order by at desc, id desc limit 50 offset ${(i.page - 1) * 50}`, params), query<{ n: number }>(`select count(*)::int as n from audit_log where ${where}`, params),
      query<{ n: number }>(`select count(distinct user_id)::int as n from audit_log where ${where} and outcome is distinct from 'refused'`, params)]);
    // A reason typed when tagged records were opened stands on an entry of its own.
    return { total: n!.n, people: people!.n, staff, openings: rows.map((r) => ({ id: r.id, at: r.at, user_name: r.user_name ?? 'System', role: r.role_name, what: r.object === i.object ? def.label : (r.object ? getObject(r.object)?.label ?? null : null), record: r.record_label, action: r.action, refused: r.outcome === 'refused', emergency: Boolean(r.grant_id), reason: r.reason })) };
  },
});
