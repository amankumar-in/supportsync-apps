// The description of the API for this agency, in the OpenAPI 3.1 form that other tools read: every address, the agency's own record types with their fields and choices,
// answers with examples, errors, limits and events. The reference page under Admin shows the same document, so the two never differ. Precedent: Stripe's reference
// (one endpoint, its fields and an example side by side) and Salesforce's describe calls.
import { env } from '../../env.js';
import { agencyPicklists, type ResolvedObject } from '../../platform/engine.js';
import type { FieldDef } from '../../platform/types.js';
import { importType } from '../imports/types.js';
import type { Ctx } from '../../lib/context.js';
import type { Offered } from './catalog.js';
import { CHANGES as RECORD_CHANGES, EVENTS } from './events.js';
import { fieldsOf, writableFields } from './records.js';
import { API_VERSION, LIMITS, POLICY } from './versions.js';

type Json = Record<string, unknown>;
export const apiBase = (): string => `${new URL(env.BETTER_AUTH_URL).origin}/api/${API_VERSION}`;
export const FILTER_WORDS = ['eq', 'ne', 'contains', 'not_contains', 'starts_with', 'in', 'not_in', 'gt', 'gte', 'lt', 'lte', 'between', 'is_empty', 'is_not_empty'] as const;

const ID = '3f0c2b1e-8a4d-4c57-9b7e-2d6f1a905c33'; const OTHER = 'b81d4c06-5e2f-4f3a-a1c9-70d3e6b2f418'; const AT = '2026-12-22T18:04:11.482Z'; const DAY = '2026-12-22';
export type Lists = Map<string, Array<{ value: string; label: string }>>;
export const listsOf = async (agencyId: string): Promise<Lists> => new Map((await agencyPicklists(agencyId)).map((l) => [l.key, l.options.filter((o) => o.active !== false).map((o) => ({ value: o.value, label: o.label }))]));

/** One field as JSON Schema. What the agency calls it is the title; the choices are its own. */
export function fieldSchema(f: FieldDef, lists: Lists): Json {
  const choices = f.picklist ? lists.get(f.picklist) ?? [] : []; const words = f.help ? { description: f.help } : {}; const base = { title: f.label, ...words };
  switch (f.type) {
    case 'number': case 'currency': case 'percent': return { ...base, type: ['number', 'null'], ...(f.min !== undefined ? { minimum: f.min } : {}), ...(f.max !== undefined ? { maximum: f.max } : {}) };
    case 'date': return { ...base, type: ['string', 'null'], format: 'date' }; case 'datetime': return { ...base, type: ['string', 'null'], format: 'date-time' };
    case 'time': return { ...base, type: ['string', 'null'], description: 'HH:MM, 24 hours, in the agency’s time zone' }; case 'boolean': return { ...base, type: ['boolean', 'null'] };
    case 'picklist': return { ...base, type: ['string', 'null'], ...(choices.length ? { enum: [...choices.map((o) => o.value), null], 'x-labels': Object.fromEntries(choices.map((o) => [o.value, o.label])) } : {}) };
    case 'multipicklist': return { ...base, type: ['array', 'null'], items: { type: 'string', ...(choices.length ? { enum: choices.map((o) => o.value), 'x-labels': Object.fromEntries(choices.map((o) => [o.value, o.label])) } : {}) } };
    case 'tags': return { ...base, type: ['array', 'null'], items: { type: 'string' } };
    case 'lookup': return { ...base, type: ['string', 'null'], format: 'uuid', 'x-record-type': f.ref }; case 'user': return { ...base, type: ['string', 'null'], description: 'ID of a staff member' };
    case 'email': return { ...base, type: ['string', 'null'], format: 'email' }; case 'url': return { ...base, type: ['string', 'null'], format: 'uri' }; case 'json': return { ...base };
    default: return { ...base, type: ['string', 'null'], ...(f.maxLength ? { maxLength: f.maxLength } : {}) };
  }
}
const sample = (f: FieldDef, lists: Lists): unknown => {
  const first = f.picklist ? lists.get(f.picklist)?.[0]?.value ?? null : null;
  switch (f.type) {
    case 'number': return 2; case 'currency': return 125; case 'percent': return 40; case 'date': return /birth/.test(f.key) ? '1980-04-12' : DAY; case 'datetime': return AT; case 'time': return '14:30'; case 'boolean': return true;
    case 'picklist': return first; case 'multipicklist': return first ? [first] : []; case 'tags': return ['example']; case 'lookup': return OTHER; case 'user': return 'usr_example'; case 'email': return 'name@example.test'; case 'phone': return '8055550100'; case 'url': return 'https://example.org'; case 'json': return null;
    default: return f.format === 'zip' ? '93401' : f.format === 'state' ? 'CA' : `ZZTEST ${f.label}`;
  }
};
/** The fields worth showing in an example: what must be sent, then the first few others. */
const shown = (list: FieldDef[], n = 8): FieldDef[] => [...list.filter((f) => f.required), ...list.filter((f) => !f.required && f.type !== 'json' && !f.sensitive)].slice(0, n);

const page = (item: Json, more: Json = {}): Json => ({ type: 'object', required: ['data', 'next_cursor'], properties: { data: { type: 'array', items: item }, next_cursor: { type: ['string', 'null'], description: 'Send it as cursor to get the next page. null on the last page.' }, ...more } });
const answer = (description: string, schema: Json, example?: unknown): Json => ({ description, content: { 'application/json': { schema, ...(example !== undefined ? { example } : {}) } } });
const problem = (code: string, message: string, fields?: Json[]): Json => ({ error: { code, message, ...(fields ? { fields } : {}), request_id: '0b9f6c52-6d1e-4c0a-8f55-1f1d9a7b2c10' } });
const ref = (name: string): Json => ({ $ref: `#/components/${name}` });
const errors = (...codes: string[]): Json => Object.fromEntries([...codes, '401', '403', '429'].sort().map((c) => [c, ref(`responses/${c}`)]));
const LIMIT = { name: 'limit', in: 'query', description: `Records on a page, up to ${LIMITS.page}.`, schema: { type: 'integer', minimum: 1, maximum: LIMITS.page, default: 50 } }; const CURSOR = { name: 'cursor', in: 'query', description: 'next_cursor of the page before.', schema: { type: 'string' } };
const FIELDS = { name: 'fields', in: 'query', description: 'Only these fields, separated by commas.', schema: { type: 'string' } }; const IDP = { name: 'id', in: 'path', required: true, description: 'ID of the record.', schema: { type: 'string', format: 'uuid' } };
const ONCE = { name: 'Idempotency-Key', in: 'header', description: 'Your own ID for this request, 8 to 200 characters. Sending the same request again within 24 hours returns the first record instead of adding another.', schema: { type: 'string', minLength: 8, maxLength: 200 } };

const recordExample = (o: ResolvedObject, lists: Lists): Json => {
  const own = shown(fieldsOf(o)); const names = Object.fromEntries(own.filter((f) => f.type === 'lookup' || f.type === 'user').map((f) => [f.key, `ZZTEST ${f.label}`]));
  return { id: ID, record_type: o.key, name: `ZZTEST ${o.label}`, version: AT, created_at: AT, updated_at: AT, owner_id: null, fields: Object.fromEntries(own.map((f) => [f.key, sample(f, lists)])), names, withheld: [] };
};
function pathsOf(x: Offered, lists: Lists, matches: string[]): { paths: Json; schemas: Json } {
  const o = x.object; const many = o.plural.toLowerCase(); const label = o.label.toLowerCase(); const an = `${/^[aeiou]/i.test(label) ? 'an' : 'a'} ${label}`; const tags = [o.plural]; const example = recordExample(o, lists); const all = fieldsOf(o); const may = writableFields(o); const schema = ref(`schemas/${o.key}`); const at = `/records/${o.key}`;
  const list = answer(`A page of ${many}, the longest unchanged first`, page(schema), { data: [example], next_cursor: null }); const sent = { type: 'object', required: ['fields'], properties: { fields: ref(`schemas/${o.key}_fields_to_send`) } };
  const some = shown(may, 5).filter((f) => !f.readOnly); const body = (values: FieldDef[]): Json => ({ required: true, content: { 'application/json': { schema: sent, example: { fields: Object.fromEntries(values.map((f) => [f.key, sample(f, lists)])) } } } });
  const paths: Json = {
    [at]: {
      get: { tags, operationId: `list_${o.key}`, summary: `List ${many}`, description: 'The record that was changed longest ago comes first, so that reading on from the last page brings what changed meanwhile.', parameters: [LIMIT, CURSOR, { name: 'updated_since', in: 'query', description: 'Only records added or changed at or after this moment.', schema: { type: 'string', format: 'date-time' } }, FIELDS], responses: { 200: list, ...errors('400') } },
      ...(x.write ? { post: { tags, operationId: `add_${o.key}`, summary: `Add ${an}`, parameters: [ONCE], requestBody: body(some), responses: { 201: answer('The new record', schema, example), 200: answer('The same request was sent before: the record that it added', schema), ...errors('400', '409') } } } : {}),
    },
    [`${at}/search`]: { post: { tags, operationId: `search_${o.key}`, summary: `Search ${many}`, description: 'Filters on any field. updated_since, limit, cursor and fields work as in the list.', requestBody: { required: true, content: { 'application/json': { schema: ref('schemas/Search'), example: { filters: all[0] ? [{ field: all[0].key, op: 'is_not_empty' }] : [], limit: 50 } } } }, responses: { 200: list, ...errors('400') } } },
    [`${at}/deleted`]: { get: { tags, operationId: `deleted_${o.key}`, summary: `List deleted ${many}`, description: 'IDs only, so that you can remove your copies.', parameters: [{ name: 'since', in: 'query', required: true, description: 'Deleted at or after this moment.', schema: { type: 'string', format: 'date-time' } }, LIMIT, CURSOR], responses: { 200: answer('A page of deleted IDs', page({ type: 'object', properties: { id: { type: 'string', format: 'uuid' }, deleted_at: { type: 'string', format: 'date-time' } } }), { data: [{ id: ID, deleted_at: AT }], next_cursor: null }), ...errors('400') } } },
    [`${at}/{id}`]: {
      get: { tags, operationId: `get_${o.key}`, summary: `Get ${an}`, parameters: [IDP], responses: { 200: answer('The record', schema, example), ...errors('404') } },
      ...(x.write ? { patch: { tags, operationId: `change_${o.key}`, summary: `Change ${an}`, description: 'Send only the fields that change. With version, the change is refused when somebody changed the record since you read it.', parameters: [IDP], requestBody: { required: true, content: { 'application/json': { schema: { ...sent, properties: { ...(sent.properties as Json), version: { type: 'string', description: 'version of the record as you read it.' } } }, example: { fields: Object.fromEntries(some.slice(0, 1).map((f) => [f.key, sample(f, lists)])), version: AT } } } }, responses: { 200: answer('The changed record', schema, example), ...errors('400', '404', '409') } } } : {}),
    },
  };
  const schemas: Json = {
    [o.key]: { allOf: [ref('schemas/Record')], title: o.label, properties: { record_type: { const: o.key }, fields: { type: 'object', properties: Object.fromEntries(all.map((f) => [f.key, { ...fieldSchema(f, lists), ...(f.readOnly || !may.includes(f) ? { readOnly: true } : {}), ...(f.custom ? { 'x-custom': true } : {}), ...(f.sensitive ? { 'x-sensitive': true } : {}) }])) } }, 'x-record-type': { key: o.key, label: o.label, plural: o.plural, write: x.write, why_read_only: x.why, about_members: x.member, match_fields: matches } },
    ...(x.write ? { [`${o.key}_fields_to_send`]: { type: 'object', title: `${o.label}, fields to send`, required: may.filter((f) => f.required && f.default === undefined).map((f) => f.key), properties: Object.fromEntries(may.map((f) => [f.key, fieldSchema(f, lists)])) } } : {}),
  };
  return { paths, schemas };
}

const JOB_ID = { name: 'id', in: 'path', required: true, description: 'ID of the job.', schema: { type: 'string', format: 'uuid' } };
const LOAD = { id: ID, kind: 'load', record_type: 'organization', mode: 'upsert', match_field: 'npi', state: 'queued', records: 2, finished: 0, failed: 0, problem: null, created_at: AT, started_at: null, finished_at: null };
const EXTRACT = { id: ID, kind: 'extract', record_types: ['member', 'episode'], updated_since: null, state: 'waiting_for_approval', progress: null, problem: null, created_at: AT, finished_at: null, expires_at: null, files: [] };
const EVENT = { id: ID, event: 'member.updated', record_type: 'member', record_id: OTHER, at: AT };
const GENERAL = (types: string[]): Json => ({
  '/me': { get: { tags: ['Your key'], operationId: 'get_key', summary: 'Show your key', description: 'What this key may do, until when, and the limits that hold for it.', responses: { 200: answer('The key', { type: 'object' }, { name: 'ZZTEST data warehouse', agency: { name: 'ZZTEST Agency', time_zone: 'America/Los_Angeles' }, records: { member: 'read' }, load: false, extract: false, amounts: false, expires_on: null, limits: { calls_per_minute: LIMITS.keyMinute, records_per_page: LIMITS.page } }), ...errors() } } },
  '/record-types': { get: { tags: ['Record types'], operationId: 'list_record_types', summary: 'List record types', description: 'The record types of the agency that this key can use.', responses: { 200: answer('Record types', { type: 'object' }, { data: [{ record_type: 'member', label: 'Member', plural: 'Members', access: 'read', write: false }] }), ...errors() } } },
  '/record-types/{record_type}': { get: { tags: ['Record types'], operationId: 'get_record_type', summary: 'Show the fields of a record type', description: 'Every field with its type, its choices and whether it can be sent. Fields that the agency added are among them.', parameters: [{ name: 'record_type', in: 'path', required: true, schema: { type: 'string', enum: types } }], responses: { 200: answer('The fields', { type: 'object' }, { record_type: 'member', label: 'Member', fields: [{ key: 'first_name', label: 'First name', type: 'text', required: true, send: true }] }), ...errors('404') } } },
  '/jobs/load': { post: { tags: ['Jobs'], operationId: 'start_load', summary: 'Load many records', description: `Adds or updates up to ${LIMITS.loadRows.toLocaleString('en-US')} records of one type in the background. Each record passes the same checks as one that is added alone. With mode upsert, a record whose match_field is already on file is updated. The agency can undo a load under Admin, Import.`, requestBody: { required: true, content: { 'application/json': { schema: { type: 'object', required: ['record_type', 'records'], properties: { record_type: { type: 'string' }, mode: { type: 'string', enum: ['create', 'upsert'], default: 'create' }, match_field: { type: ['string', 'null'] }, records: { type: 'array', maxItems: LIMITS.loadRows, items: { type: 'object' } } } }, example: { record_type: 'organization', mode: 'upsert', match_field: 'npi', records: [{ name: 'ZZTEST Clinic', npi: '1234567893' }] } } } }, responses: { 202: answer('The job', ref('schemas/Job'), LOAD), ...errors('400') } } },
  '/jobs/extract': { post: { tags: ['Jobs'], operationId: 'start_extract', summary: 'Extract many records', description: 'Asks for all records of the chosen types as files with one JSON record on each line. The privacy officer of the agency approves each extract. The files stay for seven days.', requestBody: { required: true, content: { 'application/json': { schema: { type: 'object', required: ['reason'], properties: { record_types: { type: 'array', items: { type: 'string' }, description: 'Leave out for every type of the key.' }, updated_since: { type: ['string', 'null'], format: 'date-time' }, reason: { type: 'string', description: 'What it is for. The privacy officer reads it.' } } }, example: { record_types: ['member', 'episode'], reason: 'Monthly load of the data warehouse' } } } }, responses: { 202: answer('The job', ref('schemas/Job'), EXTRACT), ...errors('400') } } },
  '/jobs/{id}': { get: { tags: ['Jobs'], operationId: 'get_job', summary: 'Show a job', parameters: [JOB_ID], responses: { 200: answer('The job', ref('schemas/Job'), { ...LOAD, state: 'done', finished: 2, started_at: AT, finished_at: AT }), ...errors('404') } } },
  '/jobs/{id}/results': { get: { tags: ['Jobs'], operationId: 'job_results', summary: 'Show the result of each record of a load', parameters: [JOB_ID, CURSOR, LIMIT], responses: { 200: answer('One line for each record that was sent, in the same order', page({ type: 'object' }), { data: [{ row: 1, status: 'created', id: OTHER }, { row: 2, status: 'error', message: 'Name is required.' }], next_cursor: null }), ...errors('404') } } },
  '/jobs/{id}/files/{name}': { get: { tags: ['Jobs'], operationId: 'extract_file', summary: 'Download a file of an extract', parameters: [JOB_ID, { name: 'name', in: 'path', required: true, description: 'Name of the file, as the job lists it.', schema: { type: 'string' } }], responses: { 200: { description: 'One JSON record on each line', content: { 'application/x-ndjson': { schema: { type: 'string' } } } }, ...errors('404') } } },
  '/jobs/{id}/stop': { post: { tags: ['Jobs'], operationId: 'stop_job', summary: 'Stop a job', description: 'Records that a load has already saved stay. The files of an extract are deleted.', parameters: [JOB_ID], responses: { 200: answer('The job', ref('schemas/Job'), { ...LOAD, state: 'stopped' }), ...errors('404', '409') } } },
  '/events': { get: { tags: ['Events'], operationId: 'list_events', summary: 'List events', description: `What happened in the last ${LIMITS.eventDays} days, oldest first, for the record types of this key. Use it when you cannot receive webhooks, or to fill a gap after an outage.`, parameters: [{ name: 'since', in: 'query', description: 'Events at or after this moment.', schema: { type: 'string', format: 'date-time' } }, { name: 'event', in: 'query', description: 'Only these events, separated by commas.', schema: { type: 'string' } }, LIMIT, CURSOR], responses: { 200: answer('A page of events', page(ref('schemas/Event'), { more: { type: 'boolean', description: 'Whether another page is there now. next_cursor stays valid: ask again with it later for what is new.' } }), { data: [EVENT], next_cursor: '48213', more: false }), ...errors('400') } } },
  '/event-types': { get: { tags: ['Events'], operationId: 'list_event_types', summary: 'List the kinds of events', responses: { 200: answer('Events', { type: 'object' }, { data: [{ event: EVENTS[0]!.event, label: EVENTS[0]!.label, record_types: EVENTS[0]!.objects }] }), ...errors() } } },
  '/changelog': { get: { tags: ['Versions'], operationId: 'changelog', summary: 'List changes of the API', responses: { 200: answer('Changes and versions', { type: 'object' }), ...errors() } } },
  '/openapi.json': { get: { tags: ['Versions'], operationId: 'openapi', summary: 'Download this description', description: 'With the record types of your key.', responses: { 200: answer('This description', { type: 'object' }), ...errors() } } },
});
export const ERROR_WORDS: Array<[status: string, code: string, words: string]> = [
  ['400', 'invalid_input', 'A field is missing or wrong. fields names each one.'], ['401', 'unauthenticated', 'The key is missing, wrong or has ended.'], ['403', 'not_in_scope', 'The key does not include this record type or step.'], ['404', 'not_found', 'There is no such record, or the key cannot see it.'],
  ['409', 'conflict', 'The record was changed since you read it, or the step is no longer possible.'], ['429', 'too_many_calls', 'The limit for this minute is used up. Retry-After says when to go on.'], ['500', 'server_error', 'The fault is on our side. Send the request again, with the same Idempotency-Key.'],
];
const GUIDE = [
  `Send the key in the Authorization header: Bearer ssk_…. Each key belongs to one agency and reaches only the record types it was given. Records are JSON. Times are UTC, dates are days in the agency’s time zone.`,
  `Limits: ${LIMITS.keyMinute} calls a minute for a key and ${LIMITS.agencyMinute.toLocaleString('en-US')} for all keys of an agency. RateLimit-Limit, RateLimit-Remaining and RateLimit-Reset stand on every answer.`,
  'Fields that the key may not see are null, and withheld names them. Restricted records are not returned.', ...POLICY,
].join('\n\n');
const HOOKED: Json = { event: { post: { tags: ['Events'], operationId: 'webhook', summary: 'Receive events', description: 'Sent to the web address of each webhook. Answer with a status from 200 to 299 within 10 seconds. Anything else is tried again for about three days. The SupportSync-Signature header holds t, the time in seconds, and v1, the HMAC-SHA256 in hex of t, a dot and the body, made with the signing secret of the webhook. Compare it, and refuse a time that is more than five minutes old. The same event can arrive twice: its id stays the same.',
  parameters: [{ name: 'SupportSync-Event', in: 'header', schema: { type: 'string' } }, { name: 'SupportSync-Delivery', in: 'header', schema: { type: 'string', format: 'uuid' } }, { name: 'SupportSync-Signature', in: 'header', schema: { type: 'string' }, example: 't=1798826651,v1=5257a869e7…' }], requestBody: { content: { 'application/json': { schema: ref('schemas/Event'), example: EVENT } } }, responses: { 200: { description: 'Received' } } } } };

/** The whole description, with the record types that are asked for. */
export async function openapi(ctx: Ctx, all: Map<string, Offered>, types?: string[]): Promise<Json> {
  const lists = await listsOf(ctx.agency.id); const chosen = types ? types.filter((t) => all.has(t)) : [...all.keys()]; const paths = GENERAL([...all.keys()]); const schemas: Json = {};
  for (const t of chosen) { const x = all.get(t)!; const p = pathsOf(x, lists, x.write ? await matchFields(ctx, t) : []); Object.assign(paths, p.paths); Object.assign(schemas, p.schemas); }
  return {
    openapi: '3.1.0', info: { title: `SupportSync API, ${ctx.agency.name}`, version: API_VERSION, description: GUIDE }, servers: [{ url: apiBase() }], security: [{ key: [] }], paths, webhooks: HOOKED,
    components: {
      securitySchemes: { key: { type: 'http', scheme: 'bearer', description: 'An API key from Admin, API.' } },
      schemas: {
        ...schemas,
        Record: { type: 'object', required: ['id', 'record_type', 'version', 'fields'], properties: { id: { type: 'string', format: 'uuid' }, record_type: { type: 'string' }, name: { type: ['string', 'null'], description: 'How the record is called in lists.' }, version: { type: 'string', description: 'Changes with every save.' }, created_at: { type: 'string', format: 'date-time' }, updated_at: { type: 'string', format: 'date-time' }, owner_id: { type: ['string', 'null'] }, fields: { type: 'object' }, names: { type: 'object', description: 'Names of the linked records and people, by field.' }, withheld: { type: 'array', items: { type: 'string' }, description: 'Fields that this key may not see.' } } },
        Search: { type: 'object', properties: { q: { type: 'string', description: 'Words to look for.' }, filters: { type: 'array', maxItems: 30, items: { type: 'object', required: ['field', 'op'], properties: { field: { type: 'string' }, op: { type: 'string', enum: FILTER_WORDS }, value: {} } } }, match: { type: 'string', enum: ['and', 'or'], default: 'and' }, updated_since: { type: 'string', format: 'date-time' }, fields: { type: 'array', items: { type: 'string' } }, limit: { type: 'integer', minimum: 1, maximum: LIMITS.page, default: 50 }, cursor: { type: 'string' } } },
        Event: { type: 'object', properties: { id: { type: 'string', format: 'uuid' }, event: { type: 'string', description: `Such as eligibility.recorded, or a record type with ${Object.keys(RECORD_CHANGES).join(', ')}.` }, record_type: { type: 'string' }, record_id: { type: ['string', 'null'], format: 'uuid' }, at: { type: 'string', format: 'date-time' } } },
        Job: { type: 'object', properties: { id: { type: 'string', format: 'uuid' }, kind: { type: 'string', enum: ['load', 'extract'] }, state: { type: 'string', enum: ['waiting_for_approval', 'queued', 'running', 'done', 'failed', 'stopped', 'declined', 'cancelled', 'expired'] }, problem: { type: ['string', 'null'] } } },
        Error: { type: 'object', properties: { error: { type: 'object', required: ['code', 'message', 'request_id'], properties: { code: { type: 'string' }, message: { type: 'string' }, fields: { type: 'array', items: { type: 'object', properties: { path: { type: 'string' }, message: { type: 'string' } } } }, request_id: { type: 'string', description: 'Tell it to support. The same number stands in the list of calls under Admin, API.' } } } } },
      },
      responses: Object.fromEntries(ERROR_WORDS.map(([status, code, words]) => [status, answer(words, ref('schemas/Error'), problem(code, words, status === '400' ? [{ path: 'fields.first_name', message: 'First name is required.' }] : undefined))])),
    },
  };
}
/** The fields by which a load finds a record that is already on file. */
export const matchFields = async (ctx: Ctx, type: string): Promise<string[]> => { try { return (await importType(ctx, type)).matchFields.map((m) => m.key); } catch { return []; } };
export async function recordType(ctx: Ctx, x: Offered, access: 'read' | 'write'): Promise<Json> {
  const o = x.object; const lists = await listsOf(ctx.agency.id); const may = new Set(writableFields(o).map((f) => f.key));
  return { record_type: o.key, label: o.label, plural: o.plural, access, write: x.write, why_read_only: x.why, match_fields: x.write ? await matchFields(ctx, o.key) : [], fields: fieldsOf(o).map((f) => ({ key: f.key, label: f.label, type: f.type, required: Boolean(f.required), send: x.write && may.has(f.key), custom: Boolean(f.custom), sensitive: Boolean(f.sensitive), ...(f.ref ? { record_type: f.ref } : {}), ...(f.picklist ? { choices: lists.get(f.picklist) ?? [] } : {}), ...(f.maxLength ? { max_length: f.maxLength } : {}) })) };
}
