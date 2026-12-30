// HTTP routes shared by every record type.
import { plainHistory } from '../modules/tasks/history-words.js';
import { isSalesWorkspace } from '../modules/platform-console/outside.js';
import { emailArrives } from '../modules/messaging/channel.js';
import { releasedFor } from '../modules/platform-console/switches.js';
import { recentOutages } from '../modules/compliance/outages.js';
import { isTrainee } from './staff-roles.js';
import { agencyClearance, clearanceRules } from '../modules/workforce/clearance.js';
import { workforceSettings } from '../modules/workforce/settings.js';
import { objectsOff } from './features.js';
import { logFailure, fieldError } from '../lib/errors.js';

/** Pages whose whole content is closed to somebody who only reads (an outside auditor, a support access): they would open to a refusal, so they are not offered. */
const CLOSED_TO_READERS = ['/exchange', '/billing/files', 'signature_request'];

/** Pages of a feature that is off for this person, by their address: they leave the menu like the record types above. A side step: when it cannot be asked, the page stays. */
const pagesOff = async (ctx: Ctx): Promise<string[]> => { if (!ctx.can('note.create')) return []; const { dictationOff } = await import('../modules/visits/scribe-more.js'); return (await dictationOff(ctx).catch((e: unknown) => { logFailure('Dictation switch could not be read')(e); return false; })) ? ['/dictations'] : []; };
import { assertExport } from './record-rights.js';
import { withOwnWords } from '../lib/nouns.js';
import { beyondHint, findBeyond, PURPOSE_KEYS, purposeFor } from './lookup-purposes.js';
import { importsOf } from '../modules/imports/types.js';
import { hideRestricted, mayHoldCodes } from '../modules/billing/restricted.js';
import { MODULE_CATALOG } from '../modules/platform-console/entitlements.js';
import { holding, isCompanyAgency, NO_SALES_MODULE } from '../modules/platform-console/holdings.js';
import { onlySales } from '../modules/platform-console/sales/door.js';
import { agencyToday } from '../lib/agency-date.js';
import { count } from '../lib/words.js';
import type { FastifyInstance } from 'fastify';
import { z } from 'zod';
import { query, queryAs } from '../db/client.js';
import { now, isAhead } from '../lib/clock.js';
import { assertCan, isUuid, requireMember, mayStill } from '../lib/context.js';
import { badRequest, forbidden, notFound } from '../lib/errors.js';
import { afterEntry, checkEntry, CRM_OBJECTS } from '../modules/crm/contact-log.js';
import { audit } from './audit.js';
import { keepDraft, noteDraft, noteMarks, readNote, tellMentioned, withFiles } from './notes.js';
import { keepVersion, parentOf, tellReplied, withReplies } from './comments.js';
import { changeLines, structureWords } from './readable.js';
import { htmlWords } from '../lib/safe-html.js';
import { markHidden } from './hidden-options.js';
import {
  fieldProblem, aggregate, agencyPicklists, heldFromExport, listIds, objectFor, objectsFor, createRecord, deleteRecord, getRecord, listRecords, lookupNamed, lookupSearch,
  recordHistory, restoreRecord, refuseLocked, updateRecord, visibleNames, type ListOptions,
  agencyWords,
} from './engine.js';
import { changeView, createView, deleteView, listViews, viewInput } from './saved-views.js';
import { formatsOf } from '../modules/setup/formats.js';
import { assertAllKept } from './dropped-values.js';
import { shownValueRoutes } from './shown-values.js';
import { permissionCatalog } from './permissions.js';
import { isFictionalOnly } from '../modules/platform-console/tenant-info.js';
import { getObject } from './registry.js';
import type { Ctx } from '../lib/context.js';
import type { RecordRow } from './types.js';
import { createFromOutside, updateFromOutside } from './front-doors.js';

export const filterSchema = z.object({ field: z.string(), op: z.string(), value: z.unknown().optional() });
/** Filters in brackets, up to three deep. */
export const setSchema = (deep: number): z.ZodType => z.object({ filters: z.array(filterSchema).max(30), match: z.enum(['and', 'or']).optional(), ...(deep ? { within: z.array(setSchema(deep - 1)).max(10).optional() } : {}) });
const listSchema = z.object({
  q: z.string().max(200).optional(),
  filters: z.array(filterSchema).max(30).optional(),
  match: z.enum(['and', 'or']).optional(),
  within: z.array(setSchema(2)).max(10).optional(),
  sort: z.array(z.object({ field: z.string(), dir: z.enum(['asc', 'desc']) })).max(5).optional(),
  page: z.coerce.number().int().min(1).optional(),
  pageSize: z.coerce.number().int().min(1).max(500).optional(),
  deleted: z.boolean().optional(),
  inError: z.boolean().optional(),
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
/** For entries the product writes itself, such as logged mail: last-contact dates and follow-ups count them too. */
export const activityLogged: ActivityListener = async (...entry) => { for (const listener of activityListeners) await listener(...entry); };

const ownScreenFields = (ctx: Ctx, key: string) => (getObject(key)?.fields ?? []).filter((f) => (f.ownScreen && !ctx.can('phi.sensitive')) || (f.wholeFile && ctx.role.record_access !== 'all')).map((f) => f.key);
/** Leaves out the fields whose restricted parts only the record's own screen can hide (the answers of a form). */
function withoutOwnScreen(ctx: Ctx, key: string, rows: RecordRow[]): RecordRow[] {
  const hidden = ownScreenFields(ctx, key); if (!hidden.length) return rows;
  return rows.map((r) => ({ ...r, ...Object.fromEntries(hidden.map((k) => [k, null])), _masked: [...((r._masked as string[] | undefined) ?? []), ...hidden] }) as RecordRow);
}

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
  /** A formatted note: its words with simple marks. The plain text is made from it. With it, files of the record and the colleagues it names. */
  rich: z.string().max(200_000).optional().nullable(),
  files: z.array(z.string().uuid()).max(20).optional(),
  mentions: z.array(z.string().max(64)).max(20).optional(),
  /** The note this answers. */
  parent_id: z.uuid().optional(),
});

/** An entry on a record's timeline, written on a screen or kept by a phone without a connection (modules/crm/offline.ts). */
export async function addActivity(ctx: Ctx, object: string, id: string, input: unknown) {
  const record = await getRecord(ctx, object, id);
  if (!ctx.can(`${object}.edit`)) throw forbidden();
  const body = activitySchema.parse(input);
  // A contact with a member is an attempt to reach them: one log, read by the outreach count, the clocks and billing.
  if (object === 'member' && ['call', 'email', 'sms', 'meeting', 'visit'].includes(body.type)) throw fieldError('type', 'A call, text, email or visit with a member is recorded with Log contact on the member, so that it counts.');
  const note = body.rich ? readNote(body.rich) : null; if (note) body.body = note.text; if (body.meta) { const { rich: _r, files: _f, mentions: _m, ...meta } = body.meta; body.meta = meta; }
  if (!body.subject?.trim() && !body.body?.trim() && !body.meta?.outcome && !body.files?.length) throw badRequest('Write something first.');
  if (body.occurredAt && isAhead(body.occurredAt)) throw fieldError('occurredAt', 'Date and time cannot be in the future.');
  const parent = body.parent_id ? await parentOf(ctx, body.parent_id, object, record.id) : null;
  const at = now(); const { not_told, ...marks } = await noteMarks(ctx, object, record.id, body.body ?? '', note?.html ?? null, body); const meta = { ...await checkEntry(ctx, object, record, body), ...marks };
  const rows = await query<{ id: string }>(
    `insert into activity (agency_id, object, record_id, type, subject, body, meta, pinned, occurred_at, user_id, created_at, updated_at, parent_id) values ($1,$2,$3,$4,$5,$6,$7,$8,$9,$10,$11,$11,$12) returning id`,
    [ctx.agency.id, object, record.id, body.type, body.subject ?? null, body.body ?? null, JSON.stringify(meta), body.pinned ?? false, body.occurredAt ?? at, ctx.user.id, at, parent],
  );
  await audit({ agencyId: ctx.agency.id, userId: ctx.user.id, userName: ctx.user.name, action: 'activity', object: object, recordId: record.id, recordLabel: String(record._name ?? ''), summary: `Logged a ${body.type}`, ip: ctx.ip, userAgent: ctx.userAgent });
  for (const on of [{ object: object, id: record.id }, ...(CRM_OBJECTS.includes(object) ? body.also ?? [] : [])]) for (const listener of activityListeners) await listener(ctx.agency.id, on.object, on.id, body.type, body.occurredAt ?? at);
  await afterEntry(ctx, object, record, rows[0]!.id, body, meta);
  if (note && !parent) await keepDraft(ctx, object, record.id, '');
  const label = (await objectFor(ctx, object)).label; await tellMentioned(ctx, object, label, record, meta.mentions);
  if (parent) await tellReplied(ctx, parent, label, record, object, Array.isArray(meta.mentions) ? meta.mentions as string[] : []);
  return { ...rows[0], not_told: not_told ?? [] };
}

export async function platformRoutes(app: FastifyInstance) {
  await shownValueRoutes(app);
  /** Everything the web app needs to draw itself for this person in this agency. */
  app.get('/api/meta', async (request) => {
    const ctx = await requireMember(request);
    const [objects, picklists, people, teams, roles, agencies] = await Promise.all([
      objectsFor(ctx),
      agencyPicklists(ctx.agency.id).then((lists) => markHidden(ctx.agency.id, lists)),
      query(
        `select u.id, u.name, u.email, u.image, m.title, m.credentials, m.status, m.team_id, r.name as role, r.key as role_key, r.system as role_system, 'notes.cosign' = any(r.permissions) as cosigns, coalesce(r.based_on, r.key) = 'auditor' as outside_auditor from staff_account m join "user" u on u.id = m.user_id join role r on r.id = m.role_id where m.agency_id = $1 order by u.name`,
        [ctx.agency.id],
      ),
      query(`select id, name, lead_user_id from team where agency_id = $1 order by name`, [ctx.agency.id]),
      query(`select id, name from role where agency_id = $1 and retired_at is null order by name`, [ctx.agency.id]),
      queryAs('sign-in', `select a.id, a.name, a.slug from membership m join agency a on a.id = m.agency_id where m.user_id = $1 and m.status = 'active' and a.settings->'platform'->>'company' is distinct from 'true' order by a.name`, [ctx.user.id]),
    ]);
    // Who cannot be given members yet, so that a picker says it before a person is chosen. Only the fact, never what is missing.
    const enforced = clearanceRules(workforceSettings(ctx.agency)).on;
    // An auditor without an approval has no records, no record types and no names.
    const waiting = ctx.auditor?.id === 'not-approved';
    const stopped = new Set(enforced ? (await agencyClearance(ctx.agency.id)).blocked.map((b) => b.user_id) : []);
    return {
      user: ctx.user,
      agency: ctx.agency,
      /** Every record here is made up: a demo, a practice agency, or one whose privacy agreement is not on record. */
      fictional: isFictionalOnly(ctx.agency),
      words: await agencyWords(ctx.agency.id),
      agencies: ctx.support ? [{ id: ctx.agency.id, name: ctx.agency.name, slug: ctx.agency.slug }, ...agencies] : agencies,
      membership: ctx.membership,
      emailArrives: await emailArrives(ctx.agency.id),
      /** SupportSync’s own sales agency: it has prospects and no members, so no care team. */
      salesWorkspace: await isSalesWorkspace(ctx.agency.id),
      role: { ...ctx.role, trainee: isTrainee(ctx) },
      ...(ctx.support ? { support: { name: ctx.support.name, id: ctx.support.id, ends: ctx.support.ends, setup: ctx.support.setup === true } } : {}),
      notCleared: ctx.notCleared ?? null,
      /** Times in which staff worked on paper: what took place then and was saved later says so. */
      outages: await recentOutages(ctx.agency.id),
      ...(ctx.auditor ? { auditor: true } : {}),
      ...(waiting ? { auditorWaiting: true } : {}),
      /** An outside auditor or our own support only reads: no screen offers them a step that changes. */
      ...(ctx.auditor || ctx.support ? { readsOnly: true } : {}),
      permissions: waiting ? [] : [...ctx.permissions, ...(await releasedFor({ agencyId: ctx.agency.id, userId: ctx.user.id, role: ctx.role.key })), ...(isTrainee(ctx) || ctx.support || ctx.auditor ? [] : ['feature.print']), ...(ctx.auditor ? [] : ['feature.chat', 'feature.agency_pages']), ...MODULE_CATALOG.filter((m) => holding(ctx.agency, m.key) !== 'absent' && !(isCompanyAgency(ctx.agency) && NO_SALES_MODULE.has(m.key))).map((m) => `module.${m.key}`), ...(mayStill(ctx, 'reports.view') ? ['duty.required_reports'] : [])],
      objects: (waiting ? [] : objects).map(({ base: _base, fieldMap: _fieldMap, ...o }) => { const purpose = purposeFor(ctx, o.key); const imports = importsOf({ ...o, kept: _base.kept, addOnly: _base.addOnly }); return { ...o, imports, ...(purpose ? { fields: o.fields.map((f) => (f.type === 'lookup' && f.ref === 'member' ? { ...f, purpose } : f)) } : {}) }; }),
      picklists,
      /** Record types of features that the agency turned off: they leave the menu, their records stay. */
      off: [...objectsOff(ctx.agency), ...(await pagesOff(ctx)), ...(ctx.auditor || ctx.support ? CLOSED_TO_READERS : [])], formats: formatsOf(ctx),
      // An outside auditor gets the names that stand in the records, and no way to reach anybody.
      people: waiting ? [] : isCompanyAgency(ctx.agency) ? await onlySales(people as Array<{ id: string }>) : ctx.auditor ? (people as Array<Record<string, unknown>>).map(({ id, name, title, credentials, status, role }) => ({ id, name, title, credentials, status, role })) : enforced ? (people as Array<{ id: string }>).map((p) => (stopped.has(p.id) ? { ...p, not_cleared: true } : p)) : people,
      teams,
      /** For naming everybody of a role in a note. */
      roles: isCompanyAgency(ctx.agency) ? [] : roles,
      /** SupportSync staff also get a way into the console. */
      platformOperator: (await queryAs('sign-in', `select 1 from platform_admin where user_id = $1`, [ctx.user.id])).length > 0,
      serverTime: now().toISOString(),
    };
  });

  app.get('/api/permissions/catalog', async (request) => {
    const words = await agencyWords((await requireMember(request)).agency.id); const own = <T extends { label: string }>(list: T[]) => list.map((x) => ({ ...x, label: withOwnWords(words, x.label) })); const c = permissionCatalog();
    return { ...c, objects: own(c.objects), special: own(c.special), recordAccess: own(c.recordAccess) };
  });

  app.post<{ Params: { object: string } }>('/api/o/:object/query', async (request) => {
    const ctx = await requireMember(request);
    const body = listSchema.parse(request.body ?? {});
    const found = await listRecords(ctx, request.params.object, body as ListOptions); return { ...found, records: withoutOwnScreen(ctx, request.params.object, found.records) };
  });

  /** All records of a list, to choose every one of them. */
  app.post<{ Params: { object: string } }>('/api/o/:object/ids', async (request) => {
    const ctx = await requireMember(request);
    return listIds(ctx, request.params.object, listSchema.parse(request.body ?? {}) as ListOptions);
  });

  // Pickers. The words can be a member's name, so the web app sends them in the body, never in the address (which servers log).
  const lookupSchema = z.object({ q: z.string().max(200).default(''), limit: z.coerce.number().int().min(1).max(100).default(20), filters: z.array(filterSchema).default([]), ids: z.array(z.string()).max(100).optional(), purpose: z.enum(PURPOSE_KEYS).optional() });
  const lookup = async (ctx: Ctx, object: string, i: z.infer<typeof lookupSchema>) => {
    if (i.ids) return { options: await lookupNamed(ctx, object, i.ids) };
    const options = await lookupSearch(ctx, object, i.q, i.limit, i.filters as ListOptions['filters']);
    const more = object === 'member' && i.purpose && options.length < i.limit ? await findBeyond(ctx, i.purpose, i.q, new Set(options.map((o) => o.id))) : [];
    // Nobody by the words as typed, or almost nobody: people by nickname or a name that sounds the same follow.
    const alike = i.q && options.length < 5 ? await lookupSearch(ctx, object, i.q, 5, i.filters as ListOptions['filters'], false, undefined, { how: 'alike', without: options.map((o) => o.id) }) : [];
    return { options: [...options, ...alike, ...more], ...(object === 'member' && i.purpose ? { hint: beyondHint(ctx, i.purpose) } : {}) };
  };
  app.get<{ Params: { object: string }; Querystring: { q?: string; limit?: string; filters?: string; ids?: string; purpose?: string } }>('/api/o/:object/lookup', async (request) => {
    const { filters, ids, ...rest } = request.query;
    return lookup(await requireMember(request), request.params.object, lookupSchema.parse({ ...rest, ...(filters ? { filters: JSON.parse(filters) } : {}), ...(ids ? { ids: ids.split(',') } : {}) }));
  });
  app.post<{ Params: { object: string } }>('/api/o/:object/lookup', async (request) => lookup(await requireMember(request), request.params.object, lookupSchema.parse(request.body ?? {})));

  app.post<{ Params: { object: string } }>('/api/o/:object/aggregate', async (request) => {
    const ctx = await requireMember(request);
    const body = listSchema.extend({ groupBy: z.array(z.string()).max(2).optional(), metric: z.string().optional(), sums: z.array(z.string().max(80)).max(12).optional(), inOrder: z.enum(['asc', 'desc']).optional(), dateGrain: z.enum(['day', 'week', 'month', 'quarter', 'year']).optional() }).parse(request.body ?? {});
    return aggregate(ctx, request.params.object, body as Parameters<typeof aggregate>[2]);
  });

  app.post<{ Params: { object: string } }>('/api/o/:object/export', async (request, reply) => {
    const ctx = await requireMember(request);
    assertExport(ctx, request.params.object);
    const body = listSchema.extend({ columns: z.array(z.string()).optional(), format: z.enum(['csv', 'xlsx', 'pdf']).optional(), print: z.boolean().optional() }).parse(request.body ?? {});
    const object = await objectFor(ctx, request.params.object);
    if (await heldFromExport(ctx, object.key, body as ListOptions)) throw forbidden(object.base.exportNeeds!.message);
    const { records: all, total } = await listRecords(ctx, object.key, { ...(body as ListOptions), page: 1, pageSize: 10000 }); if (total > all.length) throw badRequest(`This list has ${count(total, object.label.toLowerCase(), object.plural.toLowerCase())}. An export can include up to 10,000. Filter the list first.`); const records = mayHoldCodes(request.url) ? await hideRestricted(async () => ctx, request.url, withoutOwnScreen(ctx, object.key, all)) : withoutOwnScreen(ctx, object.key, all);
    const columns = (body.columns?.length ? body.columns : object.fields.map((f) => f.key)).filter((k) => object.fieldMap.has(k) || ['owner_id', 'created_at', 'updated_at'].includes(k));
    // The record ID is the last column, so that an edited file can be imported again and finds its records.
    if (body.format !== 'pdf') columns.push('id');
    const header = columns.map((k) => (k === 'id' ? 'Record ID' : object.fieldMap.get(k)?.label ?? (k === 'owner_id' ? 'Owner' : k === 'created_at' ? 'Created' : 'Last changed')));
    const picklists = new Map((await agencyPicklists(ctx.agency.id)).map((p) => [p.key, p.options]));
    const rows = records.map((r) =>
      columns.map((k): unknown => {
        const field = object.fieldMap.get(k);
        const labels = r._labels as Record<string, string>;
        if (labels?.[k]) return labels[k];
        // A value hidden from this person says so: its dots are neither a Yes nor an entry of a list.
        if (r[k] === '•••••') return 'Restricted';
        if (field?.type === 'picklist') return picklists.get(field.picklist!)?.find((o) => o.value === r[k])?.label ?? r[k];
        if (field?.type === 'multipicklist') return ((r[k] as string[]) ?? []).map((v) => picklists.get(field.picklist!)?.find((o) => o.value === v)?.label ?? v);
        if (field?.type === 'boolean') return r[k] === null ? '' : r[k] ? 'Yes' : 'No';
        if (field?.type === 'richtext' && typeof r[k] === 'string') return htmlWords(r[k]);
        return field?.type === 'json' ? structureWords(r[k], ctx.agency.timezone, 1000) ?? '' : r[k];
      }),
    );
    await audit({ agencyId: ctx.agency.id, userId: ctx.user.id, userName: ctx.user.name, action: body.print ? 'print' : 'export', rows: records.length, object: object.key, summary: `${body.print ? 'Printed' : 'Exported'} ${records.length} ${object.plural.toLowerCase()}`, ip: ctx.ip, userAgent: ctx.userAgent });
    // A file with health information about members says so in its name.
    const name = `${object.key}${object.base.phi && records.length ? '-PHI' : ''}-${agencyToday(ctx)}`;
    if (body.format === 'pdf') {
      const { listAs } = await import('../modules/reports/export.js');
      const file = await listAs({ title: object.plural, header, types: columns.map((k) => object.fieldMap.get(k)?.type ?? (k.endsWith('_at') ? 'datetime' : 'text')), rows, phi: Boolean(object.base.phi && records.length), agencyName: ctx.agency.name, preparedBy: ctx.user.name, timezone: ctx.agency.timezone }, 'pdf');
      return reply.header('content-type', 'application/pdf').header('content-disposition', `attachment; filename="${name}.pdf"`).send(file);
    }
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
        else { await refuseLocked(ctx, request.params.object, body.patch ?? {}, id); await updateFromOutside(ctx, request.params.object, id, body.patch ?? {}); }
        results.push({ id, ok: true });
      } catch (error) {
        results.push({ id, ok: false, message: (error as Error).message });
      }
    }
    const names = await visibleNames(ctx, request.params.object, results.filter((r) => !r.ok).map((r) => r.id));
    return { results: results.map((r) => (r.ok ? r : { ...r, name: names.get(r.id) || undefined })) };
  });

  app.post<{ Params: { object: string } }>('/api/o/:object', async (request, reply) => {
    const ctx = await requireMember(request);
    const body = z.record(z.string(), z.unknown()).parse(request.body ?? {});
    await refuseLocked(ctx, request.params.object, body); await assertAllKept(ctx, request.params.object, body); reply.code(201);
    return createFromOutside(ctx, request.params.object, body);
  });

  app.get<{ Params: { object: string; id: string } }>('/api/o/:object/:id', async (request) => {
    const ctx = await requireMember(request);
    const record = await getRecord(ctx, request.params.object, request.params.id, { audit: true }).catch(async (e: unknown) => {
      // A task that is there but closed to this person says so. The refusal is kept by itself, like every other one (audit-requests.ts, TASK-015).
      if (request.params.object === 'task' && isUuid(request.params.id) && ctx.can('task.view')) {
        const [there] = await query(`select 1 from o_task where id = $1 and agency_id = $2 and deleted_at is null`, [request.params.id, ctx.agency.id]);
        if (there) {
          throw forbidden('You cannot open this task. It is assigned to someone else, or is about a record you may not see.');
        }
      }
      throw e;
    });
    return withoutOwnScreen(ctx, request.params.object, [record])[0];
  });

  app.patch<{ Params: { object: string; id: string } }>('/api/o/:object/:id', async (request) => {
    const ctx = await requireMember(request);
    const { _version, _reason, _was, ...patch } = z.record(z.string(), z.unknown()).parse(request.body ?? {});
    await refuseLocked(ctx, request.params.object, patch, request.params.id); await assertAllKept(ctx, request.params.object, patch, request.params.id);
    return updateFromOutside(ctx, request.params.object, request.params.id, patch, { version: typeof _version === 'string' ? _version : undefined, reason: typeof _reason === 'string' ? _reason : undefined, was: _was && typeof _was === 'object' ? _was as Record<string, unknown> : undefined });
  });

  /** What is wrong with the one field that was just left, by the same rules as the save. Nothing is saved, and nothing is said about the others. */
  app.post<{ Params: { object: string } }>('/api/o/:object/check', async (request, reply) => {
    const ctx = await requireMember(request); const { id, field, value } = z.object({ id: z.uuid().nullish(), field: z.string().max(80), value: z.unknown() }).parse(request.body); const object = await objectFor(ctx, request.params.object);
    assertCan(ctx, `${object.key}.${id ? 'edit' : 'create'}`); if (id) await getRecord(ctx, object.key, id); return reply.header('x-unchanged', '1').send({ problem: await fieldProblem(ctx, object.key, field, value, id ?? null) });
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
    const hidden = new Set(ownScreenFields(ctx, request.params.object));
    const entries = (await recordHistory(ctx, request.params.object, request.params.id)).map((e) => (hidden.size && e.changes ? { ...e, changes: Object.fromEntries(Object.entries(e.changes).filter(([k]) => !hidden.has(k))) } : e));
    const lines = await changeLines(ctx, entries.map((e) => ({ object: request.params.object, record_id: request.params.id, changes: e.changes })));
    const shown = entries.map(({ changes: _, ...e }, i) => ({ ...e, lines: lines[i]! }));
    return { entries: request.params.object === 'task' ? shown.map((e) => plainHistory(e as typeof e & { summary?: string; user_name?: string })) : shown };
  });

  /** Counts of related records, for the tabs on a record page. */
  app.get<{ Params: { object: string; id: string } }>('/api/o/:object/:id/related-counts', async (request) => {
    const ctx = await requireMember(request);
    const object = await objectFor(ctx, request.params.object);
    await getRecord(ctx, object.key, request.params.id);
    const counts: Record<string, number> = {};
    for (const rel of object.related ?? []) {
      if (!ctx.can(`${rel.object}.view`)) continue;
      // A record's files are shown without the restricted ones to whoever may not read them, so the count beside the tab leaves them out too.
      const seen = rel.object === 'document' && !ctx.can('phi.sensitive') ? [{ field: 'sensitive', op: 'ne' as const, value: true }] : [];
      const result = await listRecords(ctx, rel.object, { filters: [{ field: rel.field, op: 'eq', value: request.params.id }, ...seen], pageSize: 1 });
      counts[`${rel.object}.${rel.field}`] = result.total;
    }
    return { counts };
  });

  // ----- Timeline (notes, calls, emails, meetings) on any record -----


  const byTime = (a: Record<string, unknown>, b: Record<string, unknown>) => Number(Boolean(b.pinned)) - Number(Boolean(a.pinned)) || new Date(String(b.occurred_at)).getTime() - new Date(String(a.occurred_at)).getTime();
  /** Newest first. A busy record hands over the newest part; the whole list is asked for when somebody searches in it. */
  const PART = 500; const WHOLE = 20_000;
  const timeline = async (ctx: Ctx, request: { params: { object: string; id: string } }, most: number): Promise<{ entries: unknown[]; upcoming?: unknown[] }> => {
    if (CRM_OBJECTS.includes(request.params.object)) return (await import('../modules/crm/timeline.js')).crmTimeline(ctx, request.params.object, request.params.id, most);
    const entries = await query(
      `select a.id, a.type, a.subject, a.body, a.meta, a.pinned, a.occurred_at, a.user_id, u.name as user_name, a.created_at, a.updated_at
         from activity a left join "user" u on u.id = a.user_id
        where a.agency_id = $1 and a.object = $2 and a.record_id = $3 and a.deleted_at is null and a.parent_id is null order by a.pinned desc, a.occurred_at desc limit $4`,
      [ctx.agency.id, request.params.object, request.params.id, most],
    );
    // A member's contact attempts are part of the same log: a call logged anywhere shows here once.
    if (request.params.object === 'member' && ctx.can('outreach_attempt.view')) {
      const TYPE: Record<string, string> = { phone: 'call', text: 'sms', email: 'email', in_person: 'meeting', video: 'meeting', street: 'meeting', mail: 'email', collateral: 'call' };
      const attempts = await query<{ id: string; method: string; outcome: string; comment: string | null; duration_minutes: number | null; contact_used: string | null; next_attempt_on: string | null; attempted_at: Date; staff_id: string | null; user_name: string | null; created_at: Date }>(
        `select t.id, t.method, t.outcome, t.comment, t.duration_minutes, t.contact_used, to_char(t.next_attempt_on, 'YYYY-MM-DD') as next_attempt_on, t.attempted_at, t.staff_id, u.name as user_name, t.created_at
           from o_outreach_attempt t left join "user" u on u.id = t.staff_id where t.agency_id = $1 and t.member_id = $2 and t.deleted_at is null order by t.attempted_at desc limit $3`, [ctx.agency.id, request.params.id, most]);
      const merged = [...(entries as Array<Record<string, unknown>>), ...attempts.map((t) => ({
        id: `attempt:${t.id}`, type: TYPE[t.method] ?? 'call', subject: null, body: t.comment, pinned: false, occurred_at: t.attempted_at, user_id: t.staff_id, user_name: t.user_name, created_at: t.created_at, updated_at: t.created_at,
        meta: { attempt: true, attempt_id: t.id, method: t.method, outcome: t.outcome, minutes: t.duration_minutes, contact_used: t.contact_used, next_attempt_on: t.next_attempt_on },
      }))];
      const { relatedActivity } = await import('../modules/casework/activity.js');
      merged.push(...(await relatedActivity(ctx, 'member', request.params.id)) as unknown as Array<Record<string, unknown>>);
      merged.sort(byTime);
      return { entries: merged };
    }
    if (request.params.object === 'member' || request.params.object === 'episode') {
      const { relatedActivity } = await import('../modules/casework/activity.js');
      const merged = [...(entries as Array<Record<string, unknown>>), ...(await relatedActivity(ctx, request.params.object, request.params.id)) as unknown as Array<Record<string, unknown>>];
      merged.sort(byTime);
      return { entries: merged };
    }
    return { entries };
  };
  app.get<{ Params: { object: string; id: string }; Querystring: { all?: string } }>('/api/o/:object/:id/activity', async (request) => {
    const ctx = await requireMember(request); const { object, id } = request.params; await getRecord(ctx, object, id);
    const most = request.query.all ? WHOLE : PART; const { entries, ...rest } = await timeline(ctx, request, most);
    const said = await withReplies(ctx, entries.slice(0, most) as Array<{ id?: string; meta?: unknown; replies?: Array<{ meta?: unknown }> }>);
    const files = await withFiles(ctx, said); for (const e of files) if (e.replies) e.replies = await withFiles(ctx, e.replies);
    return { ...rest, entries: files, more: entries.length >= most, draft: ctx.can(`${object}.edit`) ? await noteDraft(ctx, object, id) : null };
  });
  /** Keeps what a person is writing, so that it is still there when they come back. */
  app.put<{ Params: { object: string; id: string } }>('/api/o/:object/:id/activity/draft', async (request) => {
    const ctx = await requireMember(request); const { object, id } = request.params; await getRecord(ctx, object, id); if (!ctx.can(`${object}.edit`)) throw forbidden();
    await keepDraft(ctx, object, id, z.object({ rich: z.string().max(200_000) }).parse(request.body).rich); return { ok: true };
  });

  app.post<{ Params: { object: string; id: string } }>('/api/o/:object/:id/activity', async (request, reply) => {
    const ctx = await requireMember(request);
    const saved = await addActivity(ctx, request.params.object, request.params.id, request.body);
    reply.code(201);
    return saved;
  });

  app.patch<{ Params: { id: string } }>('/api/activity/:id', async (request) => {
    const ctx = await requireMember(request);
    if (!isUuid(request.params.id)) throw notFound('Entry');
    const body = activitySchema.partial().parse(request.body);
    const note = body.rich ? readNote(body.rich) : null; if (note) { body.body = note.text; if (!note.text) throw badRequest('Write something first.'); }
    const rows = await query<{ id: string; user_id: string; object: string; record_id: string; subject: string | null; body: string | null; meta: Record<string, unknown> | null }>(`select id, user_id, object, record_id, subject, body, meta from activity where id = $1 and agency_id = $2 and deleted_at is null`, [request.params.id, ctx.agency.id]);
    if (!rows[0]) throw notFound('Entry');
    const about = await getRecord(ctx, rows[0].object, rows[0].record_id, { deleted: true }); // Only for people who may open the record.
    if (body.subject || body.body) await checkEntry(ctx, rows[0].object, about, { ...body, type: body.type ?? 'note', hold: false });
    const onlyPin = Object.keys(body).every((k) => k === 'pinned');
    if (!onlyPin && rows[0].user_id !== ctx.user.id) throw forbidden('Only the person who wrote this can change it.');
    const { not_told, ...found } = note ? await noteMarks(ctx, rows[0].object, rows[0].record_id, note.text, note.html, { mentions: body.mentions }) : { not_told: [] }; const marks = note ? found : null;
    const reworded = (typeof body.body === 'string' && body.body !== rows[0].body) || (typeof body.subject === 'string' && body.subject !== rows[0].subject); if (reworded) await keepVersion(ctx, rows[0]);
    await query(
      `update activity set subject = coalesce($3, subject), body = coalesce($4, body), pinned = coalesce($5, pinned), occurred_at = coalesce($6, occurred_at), updated_at = $7, edited_at = case when $9 then $7::timestamptz else edited_at end,
         meta = case when $8::jsonb is null then meta else (coalesce(meta, '{}'::jsonb) - 'rich' - 'mentions' - 'mention_groups') || $8::jsonb end where id = $1 and agency_id = $2`,
      [request.params.id, ctx.agency.id, body.subject ?? null, body.body ?? null, body.pinned ?? null, body.occurredAt ?? null, now(), marks && JSON.stringify(marks), reworded],
    );
    if (marks) await tellMentioned(ctx, rows[0].object, (await objectFor(ctx, rows[0].object)).label, about, marks.mentions, rows[0].meta?.mentions);
    return { ok: true, not_told };
  });

  app.delete<{ Params: { id: string } }>('/api/activity/:id', async (request, reply) => {
    const ctx = await requireMember(request);
    if (!isUuid(request.params.id)) throw notFound('Entry');
    const rows = await query<{ user_id: string; object: string; record_id: string }>(`select user_id, object, record_id from activity where id = $1 and agency_id = $2 and deleted_at is null`, [request.params.id, ctx.agency.id]);
    if (!rows[0]) throw notFound('Entry');
    await getRecord(ctx, rows[0].object, rows[0].record_id, { deleted: true }); // Only for people who may open the record.
    // A task comment by somebody else goes only where the agency allows it (TASK-101).
    const others = rows[0].object === 'task' && ctx.can('task.delete') && (ctx.agency.settings?.todo as { deleteOthers?: boolean } | undefined)?.deleteOthers === true;
    if (rows[0].user_id !== ctx.user.id && !ctx.can('setup.users') && !others) throw forbidden('Only the person who wrote this can delete it.');
    await query(`update activity set deleted_at = $3 where id = $1 and agency_id = $2`, [request.params.id, ctx.agency.id, now()]);
    return reply.code(204).send();
  });

  // ----- Saved views -----

  app.get<{ Params: { object: string } }>('/api/o/:object/views', async (request) => ({ views: await listViews(await requireMember(request), request.params.object) }));

  app.post<{ Params: { object: string } }>('/api/o/:object/views', async (request, reply) => {
    const ctx = await requireMember(request);
    const body = viewInput.parse(request.body);
    reply.code(201);
    return createView(ctx, request.params.object, body);
  });

  app.patch<{ Params: { id: string } }>('/api/views/:id', async (request) => {
    const ctx = await requireMember(request);
    const body = viewInput.partial().parse(request.body);
    if (!isUuid(request.params.id)) throw notFound('View');
    await changeView(ctx, request.params.id, body);
    return { ok: true };
  });

  app.delete<{ Params: { id: string } }>('/api/views/:id', async (request, reply) => {
    const ctx = await requireMember(request);
    if (!isUuid(request.params.id)) throw notFound('View');
    await deleteView(ctx, request.params.id);
    return reply.code(204).send();
  });
}
