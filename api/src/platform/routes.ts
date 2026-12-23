// HTTP routes shared by every record type.
import { beyondHint, findBeyond, PURPOSE_KEYS, purposeFor } from './lookup-purposes.js';
import { hideRestricted, mayHoldCodes } from '../modules/billing/restricted.js';
import { MODULE_CATALOG } from '../modules/platform-console/entitlements.js';
import { holding } from '../modules/platform-console/holdings.js';
import { agencyToday } from '../lib/agency-date.js';
import { count } from '../lib/words.js';
import type { FastifyInstance } from 'fastify';
import { z } from 'zod';
import { query, queryAs } from '../db/client.js';
import { now } from '../lib/clock.js';
import { assertCan, isUuid, requireMember, mayStill } from '../lib/context.js';
import { badRequest, forbidden, notFound } from '../lib/errors.js';
import { afterEntry, checkEntry, CRM_OBJECTS } from '../modules/crm/contact-log.js';
import { audit } from './audit.js';
import { changeLines, structureWords } from './readable.js';
import {
  readsStaffPrivate, aggregate, agencyPicklists, objectFor, objectsFor, createRecord, deleteRecord, getRecord, listRecords, lookupNamed, lookupSearch,
  recordHistory, resolveObject, restoreRecord, updateRecord, type ListOptions,
} from './engine.js';
import { permissionCatalog } from './permissions.js';
import { getObject } from './registry.js';
import type { Ctx } from '../lib/context.js';
import type { RecordRow } from './types.js';

const filterSchema = z.object({ field: z.string(), op: z.string(), value: z.unknown().optional() });
const listSchema = z.object({
  q: z.string().max(200).optional(),
  filters: z.array(filterSchema).max(30).optional(),
  match: z.enum(['and', 'or']).optional(),
  sort: z.array(z.object({ field: z.string(), dir: z.enum(['asc', 'desc']) })).max(5).optional(),
  page: z.coerce.number().int().min(1).optional(),
  pageSize: z.coerce.number().int().min(1).max(500).optional(),
  deleted: z.boolean().optional(),
  current: z.boolean().optional(),
});

const cellText = (value: unknown): string => (value === null || value === undefined ? '' : value instanceof Date ? value.toISOString() : Array.isArray(value) ? value.join('; ') : typeof value === 'object' ? JSON.stringify(value) : String(value));
function csvCell(value: unknown): string {
  const text = cellText(value);
  // Cells that start with = + - @ are prefixed so spreadsheets never run them as formulas.
  const safe = /^[=+\-@\t\r]/.test(text) ? `'${text}` : text;
  return /[",\n\r]/.test(safe) ? `"${safe.replace(/"/g, '""')}"` : safe;
}

type ActivityListener = (agencyId: string, object: string, recordId: string, type: string, occurredAt: Date | string) => Promise<void>;
const activityListeners: ActivityListener[] = [];
/** Modules react to timeline entries (for example to keep "last contact" current). */
export const onActivityLogged = (listener: ActivityListener) => { activityListeners.push(listener); };

const ownScreenFields = (ctx: Ctx, key: string) => (getObject(key)?.fields ?? []).filter((f) => (f.ownScreen && !ctx.can('phi.sensitive')) || (f.wholeFile && ctx.role.record_access !== 'all')).map((f) => f.key);
const privateFields = (ctx: Ctx, key: string) => (readsStaffPrivate(ctx) ? [] : (getObject(key)?.fields ?? []).filter((f) => f.privateOf).map((f) => f.key));
/** Leaves out the fields whose restricted parts only the record's own screen can hide (the answers of a form). */
function withoutOwnScreen(ctx: Ctx, key: string, rows: RecordRow[]): RecordRow[] {
  const hidden = ownScreenFields(ctx, key); if (!hidden.length) return rows;
  return rows.map((r) => ({ ...r, ...Object.fromEntries(hidden.map((k) => [k, null])), _masked: [...((r._masked as string[] | undefined) ?? []), ...hidden] }) as RecordRow);
}

export async function platformRoutes(app: FastifyInstance) {
  /** Everything the web app needs to draw itself for this person in this agency. */
  app.get('/api/meta', async (request) => {
    const ctx = await requireMember(request);
    const [objects, picklists, people, teams, agencies] = await Promise.all([
      objectsFor(ctx),
      agencyPicklists(ctx.agency.id),
      query(
        `select u.id, u.name, u.email, u.image, m.title, m.credentials, m.status, m.team_id, r.name as role, r.key as role_key, r.system as role_system from staff_account m join "user" u on u.id = m.user_id join role r on r.id = m.role_id where m.agency_id = $1 order by u.name`,
        [ctx.agency.id],
      ),
      query(`select id, name, lead_user_id from team where agency_id = $1 order by name`, [ctx.agency.id]),
      queryAs('sign-in', `select a.id, a.name, a.slug from membership m join agency a on a.id = m.agency_id where m.user_id = $1 and m.status = 'active' order by a.name`, [ctx.user.id]),
    ]);
    return {
      user: ctx.user,
      agency: ctx.agency,
      agencies,
      membership: ctx.membership,
      role: ctx.role,
      permissions: [...ctx.permissions, ...MODULE_CATALOG.filter((m) => holding(ctx.agency, m.key) !== 'absent').map((m) => `module.${m.key}`), ...(mayStill(ctx, 'reports.view') ? ['duty.required_reports'] : [])],
      objects: objects.map(({ base: _base, fieldMap: _fieldMap, ...o }) => { const purpose = purposeFor(ctx, o.key); return purpose ? { ...o, fields: o.fields.map((f) => (f.type === 'lookup' && f.ref === 'member' ? { ...f, purpose } : f)) } : o; }),
      picklists,
      people,
      teams,
      /** SupportSync staff also get a way into the console. */
      platformOperator: (await queryAs('sign-in', `select 1 from platform_admin where user_id = $1`, [ctx.user.id])).length > 0,
      serverTime: now().toISOString(),
    };
  });

  app.get('/api/permissions/catalog', async (request) => {
    await requireMember(request);
    return permissionCatalog();
  });

  app.post<{ Params: { object: string } }>('/api/o/:object/query', async (request) => {
    const ctx = await requireMember(request);
    const body = listSchema.parse(request.body ?? {});
    const found = await listRecords(ctx, request.params.object, body as ListOptions); return { ...found, records: withoutOwnScreen(ctx, request.params.object, found.records) };
  });

  // Pickers. The words can be a member's name, so the web app sends them in the body, never in the address (which servers log).
  const lookupSchema = z.object({ q: z.string().max(200).default(''), limit: z.coerce.number().int().min(1).max(50).default(20), filters: z.array(filterSchema).default([]), ids: z.array(z.string()).max(100).optional(), purpose: z.enum(PURPOSE_KEYS).optional() });
  const lookup = async (ctx: Ctx, object: string, i: z.infer<typeof lookupSchema>) => {
    if (i.ids) return { options: await lookupNamed(ctx, object, i.ids) };
    const options = await lookupSearch(ctx, object, i.q, i.limit, i.filters as ListOptions['filters']);
    const more = object === 'member' && i.purpose && options.length < i.limit ? await findBeyond(ctx, i.purpose, i.q, new Set(options.map((o) => o.id))) : [];
    return { options: [...options, ...more], ...(object === 'member' && i.purpose ? { hint: beyondHint(ctx, i.purpose) } : {}) };
  };
  app.get<{ Params: { object: string }; Querystring: { q?: string; limit?: string; filters?: string; ids?: string; purpose?: string } }>('/api/o/:object/lookup', async (request) => {
    const { filters, ids, ...rest } = request.query;
    return lookup(await requireMember(request), request.params.object, lookupSchema.parse({ ...rest, ...(filters ? { filters: JSON.parse(filters) } : {}), ...(ids ? { ids: ids.split(',') } : {}) }));
  });
  app.post<{ Params: { object: string } }>('/api/o/:object/lookup', async (request) => lookup(await requireMember(request), request.params.object, lookupSchema.parse(request.body ?? {})));

  app.post<{ Params: { object: string } }>('/api/o/:object/aggregate', async (request) => {
    const ctx = await requireMember(request);
    const body = listSchema.extend({ groupBy: z.array(z.string()).max(2).optional(), metric: z.string().optional(), dateGrain: z.enum(['day', 'week', 'month', 'quarter', 'year']).optional() }).parse(request.body ?? {});
    return aggregate(ctx, request.params.object, body as Parameters<typeof aggregate>[2]);
  });

  app.post<{ Params: { object: string } }>('/api/o/:object/export', async (request, reply) => {
    const ctx = await requireMember(request);
    assertCan(ctx, 'data.export');
    const body = listSchema.extend({ columns: z.array(z.string()).optional(), format: z.enum(['csv', 'xlsx']).optional() }).parse(request.body ?? {});
    const object = await objectFor(ctx, request.params.object);
    const { records: all } = await listRecords(ctx, object.key, { ...(body as ListOptions), page: 1, pageSize: 10000 }); const records = mayHoldCodes(request.url) ? await hideRestricted(async () => ctx, request.url, withoutOwnScreen(ctx, object.key, all)) : withoutOwnScreen(ctx, object.key, all);
    const columns = (body.columns?.length ? body.columns : object.fields.map((f) => f.key)).filter((k) => object.fieldMap.has(k) || ['owner_id', 'created_at', 'updated_at'].includes(k));
    // The record ID is the last column, so that an edited file can be imported again and finds its records.
    columns.push('id');
    const header = columns.map((k) => (k === 'id' ? 'Record ID' : object.fieldMap.get(k)?.label ?? (k === 'owner_id' ? 'Owner' : k === 'created_at' ? 'Created' : 'Last changed')));
    const picklists = new Map((await agencyPicklists(ctx.agency.id)).map((p) => [p.key, p.options]));
    const rows = records.map((r) =>
      columns.map((k): unknown => {
        const field = object.fieldMap.get(k);
        const labels = r._labels as Record<string, string>;
        if (labels?.[k]) return labels[k];
        if (field?.type === 'picklist') return picklists.get(field.picklist!)?.find((o) => o.value === r[k])?.label ?? r[k];
        if (field?.type === 'multipicklist') return ((r[k] as string[]) ?? []).map((v) => picklists.get(field.picklist!)?.find((o) => o.value === v)?.label ?? v);
        if (field?.type === 'boolean') return r[k] === null ? '' : r[k] ? 'Yes' : 'No';
        return field?.type === 'json' ? structureWords(r[k], ctx.agency.timezone, 1000) ?? '' : r[k];
      }),
    );
    await audit({ agencyId: ctx.agency.id, userId: ctx.user.id, userName: ctx.user.name, action: 'export', object: object.key, summary: `Exported ${records.length} ${object.plural.toLowerCase()}`, ip: ctx.ip, userAgent: ctx.userAgent });
    const name = `${object.key}-${agencyToday(ctx)}`;
    if (body.format === 'xlsx') {
      const { writeXlsx } = await import('../modules/exchange/table.js');
      const file = await writeXlsx([{ name: object.plural, rows: [header, ...rows.map((r) => r.map(cellText))] }]);
      return reply.header('content-type', 'application/vnd.openxmlformats-officedocument.spreadsheetml.sheet').header('content-disposition', `attachment; filename="${name}.xlsx"`).send(file);
    }
    reply.header('content-type', 'text/csv; charset=utf-8').header('content-disposition', `attachment; filename="${name}.csv"`);
    return `\uFEFF${header.map(csvCell).join(',')}\n${rows.map((r) => r.map(csvCell).join(',')).join('\n')}\n`;
  });

  /** Rows sent by another program, each a set of field values. Checked and saved by the same service as the import wizard, so they are in the import history and can be undone. */
  app.post<{ Params: { object: string } }>('/api/o/:object/import', async (request) => {
    const ctx = await requireMember(request);
    assertCan(ctx, 'data.import');
    const body = z.object({ rows: z.array(z.record(z.string(), z.unknown())).min(1).max(2000), dryRun: z.boolean().optional(), matchField: z.string().optional() }).parse(request.body);
    const { importRowsNow } = await import('../modules/imports/api.js');
    return importRowsNow(ctx, request.params.object, body);
  });

  app.post<{ Params: { object: string } }>('/api/o/:object/bulk', async (request) => {
    const ctx = await requireMember(request);
    assertCan(ctx, 'data.bulk_edit');
    const body = z.object({ ids: z.array(z.string().uuid()).min(1).max(500), action: z.enum(['update', 'delete']), patch: z.record(z.string(), z.unknown()).optional() }).parse(request.body);
    const results: Array<{ id: string; ok: boolean; message?: string }> = [];
    for (const id of body.ids) {
      try {
        if (body.action === 'delete') await deleteRecord(ctx, request.params.object, id);
        else await updateRecord(ctx, request.params.object, id, body.patch ?? {});
        results.push({ id, ok: true });
      } catch (error) {
        results.push({ id, ok: false, message: (error as Error).message });
      }
    }
    return { results };
  });

  app.post<{ Params: { object: string } }>('/api/o/:object', async (request, reply) => {
    const ctx = await requireMember(request);
    const body = z.record(z.string(), z.unknown()).parse(request.body ?? {});
    reply.code(201);
    return createRecord(ctx, request.params.object, body);
  });

  app.get<{ Params: { object: string; id: string } }>('/api/o/:object/:id', async (request) => {
    const ctx = await requireMember(request);
    return withoutOwnScreen(ctx, request.params.object, [await getRecord(ctx, request.params.object, request.params.id, { audit: true })])[0];
  });

  app.patch<{ Params: { object: string; id: string } }>('/api/o/:object/:id', async (request) => {
    const ctx = await requireMember(request);
    const { _version, _reason, ...patch } = z.record(z.string(), z.unknown()).parse(request.body ?? {});
    return updateRecord(ctx, request.params.object, request.params.id, patch, { version: typeof _version === 'string' ? _version : undefined, reason: typeof _reason === 'string' ? _reason : undefined });
  });

  app.delete<{ Params: { object: string; id: string } }>('/api/o/:object/:id', async (request, reply) => {
    const ctx = await requireMember(request);
    await deleteRecord(ctx, request.params.object, request.params.id);
    return reply.code(204).send();
  });

  app.post<{ Params: { object: string; id: string } }>('/api/o/:object/:id/restore', async (request) => {
    const ctx = await requireMember(request);
    return restoreRecord(ctx, request.params.object, request.params.id);
  });

  app.get<{ Params: { object: string; id: string } }>('/api/o/:object/:id/history', async (request) => {
    const ctx = await requireMember(request);
    const hidden = new Set([...ownScreenFields(ctx, request.params.object), ...privateFields(ctx, request.params.object)]);
    const entries = (await recordHistory(ctx, request.params.object, request.params.id)).map((e) => (hidden.size && e.changes ? { ...e, changes: Object.fromEntries(Object.entries(e.changes).filter(([k]) => !hidden.has(k))) } : e));
    const lines = await changeLines(ctx, entries.map((e) => ({ object: request.params.object, changes: e.changes })));
    return { entries: entries.map(({ changes: _, ...e }, i) => ({ ...e, lines: lines[i]! })) };
  });

  /** Counts of related records, for the tabs on a record page. */
  app.get<{ Params: { object: string; id: string } }>('/api/o/:object/:id/related-counts', async (request) => {
    const ctx = await requireMember(request);
    const object = await objectFor(ctx, request.params.object);
    await getRecord(ctx, object.key, request.params.id);
    const counts: Record<string, number> = {};
    for (const rel of object.related ?? []) {
      if (!ctx.can(`${rel.object}.view`)) continue;
      const result = await listRecords(ctx, rel.object, { filters: [{ field: rel.field, op: 'eq', value: request.params.id }], pageSize: 1 });
      counts[`${rel.object}.${rel.field}`] = result.total;
    }
    return { counts };
  });

  // ----- Timeline (notes, calls, emails, meetings) on any record -----

  const activitySchema = z.object({
    type: z.enum(['note', 'call', 'email', 'sms', 'meeting', 'letter', 'fax', 'visit', 'presentation']),
    subject: z.string().max(300).optional().nullable(),
    body: z.string().max(50_000).optional().nullable(),
    occurredAt: z.string().datetime().optional(),
    meta: z.record(z.string(), z.unknown()).optional(),
    pinned: z.boolean().optional(),
    /** Other records the entry belongs to, the date of the next step, and "let the privacy officer decide" for a note that may hold member details. */
    also: z.array(z.object({ object: z.string().max(40), id: z.string().uuid() })).max(20).optional(),
    next_on: z.string().regex(/^\d{4}-\d{2}-\d{2}$/).optional().nullable(),
    hold: z.boolean().optional(),
  });

  const byTime = (a: Record<string, unknown>, b: Record<string, unknown>) => Number(Boolean(b.pinned)) - Number(Boolean(a.pinned)) || new Date(String(b.occurred_at)).getTime() - new Date(String(a.occurred_at)).getTime();
  app.get<{ Params: { object: string; id: string } }>('/api/o/:object/:id/activity', async (request) => {
    const ctx = await requireMember(request);
    await getRecord(ctx, request.params.object, request.params.id);
    if (CRM_OBJECTS.includes(request.params.object)) return (await import('../modules/crm/timeline.js')).crmTimeline(ctx, request.params.object, request.params.id);
    const entries = await query(
      `select a.id, a.type, a.subject, a.body, a.meta, a.pinned, a.occurred_at, a.user_id, u.name as user_name, a.created_at, a.updated_at
         from activity a left join "user" u on u.id = a.user_id
        where a.agency_id = $1 and a.object = $2 and a.record_id = $3 and a.deleted_at is null order by a.pinned desc, a.occurred_at desc limit 500`,
      [ctx.agency.id, request.params.object, request.params.id],
    );
    // A member's contact attempts are part of the same log: a call logged anywhere shows here once.
    if (request.params.object === 'member' && ctx.can('outreach_attempt.view')) {
      const TYPE: Record<string, string> = { phone: 'call', text: 'sms', email: 'email', in_person: 'meeting', video: 'meeting', street: 'meeting', mail: 'email', collateral: 'call' };
      const attempts = await query<{ id: string; method: string; outcome: string; comment: string | null; duration_minutes: number | null; contact_used: string | null; next_attempt_on: string | null; attempted_at: Date; staff_id: string | null; user_name: string | null; created_at: Date }>(
        `select t.id, t.method, t.outcome, t.comment, t.duration_minutes, t.contact_used, to_char(t.next_attempt_on, 'YYYY-MM-DD') as next_attempt_on, t.attempted_at, t.staff_id, u.name as user_name, t.created_at
           from o_outreach_attempt t left join "user" u on u.id = t.staff_id where t.agency_id = $1 and t.member_id = $2 and t.deleted_at is null order by t.attempted_at desc limit 300`, [ctx.agency.id, request.params.id]);
      const merged = [...(entries as Array<Record<string, unknown>>), ...attempts.map((t) => ({
        id: `attempt:${t.id}`, type: TYPE[t.method] ?? 'call', subject: null, body: t.comment, pinned: false, occurred_at: t.attempted_at, user_id: t.staff_id, user_name: t.user_name, created_at: t.created_at, updated_at: t.created_at,
        meta: { attempt: true, attempt_id: t.id, method: t.method, outcome: t.outcome, minutes: t.duration_minutes, contact_used: t.contact_used, next_attempt_on: t.next_attempt_on },
      }))];
      const { relatedActivity } = await import('../modules/casework/activity.js');
      merged.push(...(await relatedActivity(ctx, 'member', request.params.id)) as unknown as Array<Record<string, unknown>>);
      merged.sort(byTime);
      return { entries: merged.slice(0, 600) };
    }
    if (request.params.object === 'member' || request.params.object === 'episode') {
      const { relatedActivity } = await import('../modules/casework/activity.js');
      const merged = [...(entries as Array<Record<string, unknown>>), ...(await relatedActivity(ctx, request.params.object, request.params.id)) as unknown as Array<Record<string, unknown>>];
      merged.sort(byTime);
      return { entries: merged.slice(0, 600) };
    }
    return { entries };
  });

  app.post<{ Params: { object: string; id: string } }>('/api/o/:object/:id/activity', async (request, reply) => {
    const ctx = await requireMember(request);
    const record = await getRecord(ctx, request.params.object, request.params.id);
    if (!ctx.can(`${request.params.object}.edit`)) throw forbidden();
    const body = activitySchema.parse(request.body);
    if (!body.subject?.trim() && !body.body?.trim() && !body.meta?.outcome) throw badRequest('Write something first.');
    const at = now(); const meta = await checkEntry(ctx, request.params.object, record, body);
    const rows = await query<{ id: string }>(
      `insert into activity (agency_id, object, record_id, type, subject, body, meta, pinned, occurred_at, user_id, created_at, updated_at) values ($1,$2,$3,$4,$5,$6,$7,$8,$9,$10,$11,$11) returning id`,
      [ctx.agency.id, request.params.object, record.id, body.type, body.subject ?? null, body.body ?? null, JSON.stringify(meta), body.pinned ?? false, body.occurredAt ?? at, ctx.user.id, at],
    );
    await audit({ agencyId: ctx.agency.id, userId: ctx.user.id, userName: ctx.user.name, action: 'activity', object: request.params.object, recordId: record.id, recordLabel: String(record._name ?? ''), summary: `Logged a ${body.type}`, ip: ctx.ip, userAgent: ctx.userAgent });
    for (const on of [{ object: request.params.object, id: record.id }, ...(CRM_OBJECTS.includes(request.params.object) ? body.also ?? [] : [])]) for (const listener of activityListeners) await listener(ctx.agency.id, on.object, on.id, body.type, body.occurredAt ?? at);
    await afterEntry(ctx, request.params.object, record, rows[0]!.id, body, meta);
    reply.code(201);
    return rows[0];
  });

  app.patch<{ Params: { id: string } }>('/api/activity/:id', async (request) => {
    const ctx = await requireMember(request);
    if (!isUuid(request.params.id)) throw notFound('Entry');
    const body = activitySchema.partial().parse(request.body);
    const rows = await query<{ user_id: string; object: string; record_id: string }>(`select user_id, object, record_id from activity where id = $1 and agency_id = $2 and deleted_at is null`, [request.params.id, ctx.agency.id]);
    if (!rows[0]) throw notFound('Entry');
    const about = await getRecord(ctx, rows[0].object, rows[0].record_id, { deleted: true }); // Only for people who may open the record.
    if (body.subject || body.body) await checkEntry(ctx, rows[0].object, about, { ...body, type: body.type ?? 'note', hold: false });
    const onlyPin = Object.keys(body).every((k) => k === 'pinned');
    if (!onlyPin && rows[0].user_id !== ctx.user.id) throw forbidden('Only the person who wrote this can change it.');
    await query(
      `update activity set subject = coalesce($3, subject), body = coalesce($4, body), pinned = coalesce($5, pinned), occurred_at = coalesce($6, occurred_at), updated_at = $7 where id = $1 and agency_id = $2`,
      [request.params.id, ctx.agency.id, body.subject ?? null, body.body ?? null, body.pinned ?? null, body.occurredAt ?? null, now()],
    );
    return { ok: true };
  });

  app.delete<{ Params: { id: string } }>('/api/activity/:id', async (request, reply) => {
    const ctx = await requireMember(request);
    if (!isUuid(request.params.id)) throw notFound('Entry');
    const rows = await query<{ user_id: string; object: string; record_id: string }>(`select user_id, object, record_id from activity where id = $1 and agency_id = $2 and deleted_at is null`, [request.params.id, ctx.agency.id]);
    if (!rows[0]) throw notFound('Entry');
    await getRecord(ctx, rows[0].object, rows[0].record_id, { deleted: true }); // Only for people who may open the record.
    if (rows[0].user_id !== ctx.user.id && !ctx.can('setup.users')) throw forbidden('Only the person who wrote this can delete it.');
    await query(`update activity set deleted_at = $3 where id = $1 and agency_id = $2`, [request.params.id, ctx.agency.id, now()]);
    return reply.code(204).send();
  });

  // ----- Saved views -----

  const viewSchema = z.object({ name: z.string().min(1).max(80), config: z.record(z.string(), z.unknown()), shared: z.boolean().optional(), position: z.number().int().optional() });

  app.get<{ Params: { object: string } }>('/api/o/:object/views', async (request) => {
    const ctx = await requireMember(request);
    const views = await query(
      `select id, name, config, position, user_id is null as shared, user_id from saved_view where agency_id = $1 and object = $2 and (user_id is null or user_id = $3) order by position, created_at`,
      [ctx.agency.id, request.params.object, ctx.user.id],
    );
    return { views };
  });

  app.post<{ Params: { object: string } }>('/api/o/:object/views', async (request, reply) => {
    const ctx = await requireMember(request);
    const body = viewSchema.parse(request.body);
    if (body.shared) assertCan(ctx, 'setup.customize');
    const rows = await query(
      `insert into saved_view (agency_id, user_id, object, name, config, position, created_at, updated_at) values ($1,$2,$3,$4,$5,$6,$7,$7) returning id, name, config, position, user_id is null as shared`,
      [ctx.agency.id, body.shared ? null : ctx.user.id, request.params.object, body.name, JSON.stringify(body.config), body.position ?? 0, now()],
    );
    reply.code(201);
    return rows[0];
  });

  app.patch<{ Params: { id: string } }>('/api/views/:id', async (request) => {
    const ctx = await requireMember(request);
    const body = viewSchema.partial().parse(request.body);
    const rows = await query<{ user_id: string | null }>(`select user_id from saved_view where id = $1 and agency_id = $2`, [request.params.id, ctx.agency.id]);
    if (!rows[0]) throw notFound('View');
    if (rows[0].user_id === null) assertCan(ctx, 'setup.customize');
    else if (rows[0].user_id !== ctx.user.id) throw forbidden();
    await query(`update saved_view set name = coalesce($3, name), config = coalesce($4, config), position = coalesce($5, position), updated_at = $6 where id = $1 and agency_id = $2`, [
      request.params.id, ctx.agency.id, body.name ?? null, body.config ? JSON.stringify(body.config) : null, body.position ?? null, now(),
    ]);
    return { ok: true };
  });

  app.delete<{ Params: { id: string } }>('/api/views/:id', async (request, reply) => {
    const ctx = await requireMember(request);
    const rows = await query<{ user_id: string | null }>(`select user_id from saved_view where id = $1 and agency_id = $2`, [request.params.id, ctx.agency.id]);
    if (!rows[0]) throw notFound('View');
    if (rows[0].user_id === null) assertCan(ctx, 'setup.customize');
    else if (rows[0].user_id !== ctx.user.id) throw forbidden();
    await query(`delete from saved_view where id = $1 and agency_id = $2`, [request.params.id, ctx.agency.id]);
    return reply.code(204).send();
  });
}
