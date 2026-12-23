// What a template can merge in: the agency, today's date, the staff member, a member (with their
// family and helpers and coverage), an episode (with its program and authorizations) and the record
// the document is being made from. Values are read with the person's own access, so a template can
// never show someone a fact their role hides.
import { memberReach } from '../members/contact-use.js';
import { ifMissing } from '../../lib/errors.js';
import { query } from '../../db/client.js';
import { isUuid, type Ctx } from '../../lib/context.js';
import { agencyPicklists, getRecord, listRecords, resolveObject, type ResolvedObject } from '../../platform/engine.js';
import { getObject } from '../../platform/registry.js';
import type { FieldDef, RecordRow } from '../../platform/types.js';
import { todayIn } from './files.js';

type Lists = Map<string, Map<string, string>>;

async function picklistLabels(ctx: Ctx): Promise<Lists> {
  const lists = await agencyPicklists(ctx.agency.id);
  return new Map(lists.map((list) => [list.key, new Map(list.options.map((o) => [o.value, o.label]))]));
}

/** A record as a template sees it: names instead of IDs, labels instead of codes (the code stays available as <field>_code). */
function friendly(object: ResolvedObject, record: RecordRow, lists: Lists): Record<string, unknown> {
  const out: Record<string, unknown> = { id: record.id };
  const labels = (record._labels ?? {}) as Record<string, string>;
  for (const field of object.fields) {
    const value = record[field.key] ?? (record.custom as Record<string, unknown> | undefined)?.[field.key] ?? null;
    if (field.type === 'json') continue;
    if (field.type === 'lookup' || field.type === 'user') {
      const key = field.key.replace(/_id$/, '');
      out[key] = value ? labels[field.key] ?? '' : '';
      out[field.key] = value;
    } else if (field.type === 'picklist') {
      out[field.key] = value === null ? '' : lists.get(field.picklist ?? '')?.get(String(value)) ?? String(value);
      out[`${field.key}_code`] = value ?? '';
    } else if (field.type === 'multipicklist') {
      const values = Array.isArray(value) ? value.map(String) : [];
      out[field.key] = values.map((v) => lists.get(field.picklist ?? '')?.get(v) ?? v);
      out[`${field.key}_codes`] = values;
    } else out[field.key] = value instanceof Date ? value.toISOString() : value;
  }
  out.name = out.name ?? record._name ?? '';
  out.display_name = record._name ?? '';
  return out;
}

async function load(ctx: Ctx, object: string, id: string, lists: Lists): Promise<Record<string, unknown> | null> {
  if (!isUuid(id) || !getObject(object) || !ctx.can(`${object}.view`)) return null;
  const record = await getRecord(ctx, object, id).catch(ifMissing(null));
  return record ? friendly(await resolveObject(ctx.agency.id, object), record, lists) : null;
}

async function loadList(ctx: Ctx, object: string, field: string, id: string, lists: Lists, sort?: { field: string; dir: 'asc' | 'desc' }): Promise<Array<Record<string, unknown>>> {
  if (!getObject(object) || !ctx.can(`${object}.view`)) return [];
  const resolved = await resolveObject(ctx.agency.id, object);
  const { records } = await listRecords(ctx, object, { filters: [{ field, op: 'eq', value: id }], pageSize: 50, sort: sort ? [sort] : undefined }).catch(ifMissing({ records: [] as RecordRow[] }));
  return records.map((record) => friendly(resolved, record, lists));
}

export interface MergeSubject { memberId?: string | null; episodeId?: string | null; object?: string | null; recordId?: string | null }

/** A letter or form leaves the desk: a confidential address or phone number, or a safety hold, blanks what may not be printed. */
function keepPrivate(member: Record<string, unknown>): void {
  const reach = memberReach(member, 'print'); const a = reach.address;
  Object.assign(member, { street: a?.street ?? '', unit: a?.unit ?? '', city: a?.city ?? '', state: a?.state ?? '', zip: a?.zip ?? '', phone: reach.phone ?? '', phone_alt: reach.phoneAlt ?? '' });
  if (member.safety_hold === true) Object.assign(member, { email: '', mailing_street: '', mailing_unit: '', mailing_city: '', mailing_state: '', mailing_zip: '' });
}

export async function buildMergeData(ctx: Ctx, subject: MergeSubject): Promise<Record<string, unknown>> {
  const lists = await picklistLabels(ctx);
  const today = todayIn(ctx.agency.timezone);
  const address = ctx.agency.address ?? {};
  // The system has no membership: a document it starts for a member carries no staff phone number.
  const [staff] = ctx.membership.id ? await query<{ phone: string | null }>(`select phone from staff_account where id = $1`, [ctx.membership.id]) : [];
  const data: Record<string, unknown> = {
    today,
    agency: { name: ctx.agency.name, legal_name: ctx.agency.legal_name ?? ctx.agency.name, npi: ctx.agency.npi ?? '', tax_id: ctx.agency.tax_id ?? '', phone: ctx.agency.phone ?? '', street: address.street ?? '', unit: address.unit ?? '', city: address.city ?? '', state: address.state ?? '', zip: address.zip ?? '' },
    staff: { name: ctx.user.name, email: ctx.user.email, title: ctx.membership.title ?? '', credentials: ctx.membership.credentials ?? '', phone: staff?.phone ?? '' },
  };
  let memberId = subject.memberId ?? null;
  let episodeId = subject.episodeId ?? null;
  if (subject.object && subject.recordId) {
    const record = await load(ctx, subject.object, subject.recordId, lists);
    if (record) {
      data.record = record;
      data[subject.object] = record;
      if (subject.object === 'member') memberId ??= subject.recordId;
      if (subject.object === 'episode') episodeId ??= subject.recordId;
      if (typeof record.member_id === 'string') memberId ??= record.member_id;
      if (typeof record.episode_id === 'string') episodeId ??= record.episode_id;
    }
  }
  if (episodeId) {
    const episode = await load(ctx, 'episode', episodeId, lists);
    if (episode) {
      episode.authorizations = await loadList(ctx, 'authorization', 'episode_id', episodeId, lists, { field: 'start_date', dir: 'desc' });
      data.episode = episode;
      if (typeof episode.member_id === 'string') memberId ??= episode.member_id;
    }
  }
  if (memberId) {
    const member = await load(ctx, 'member', memberId, lists);
    if (member) {
      member.full_name = [member.first_name, member.middle_name, member.last_name, member.suffix].filter(Boolean).join(' ');
      keepPrivate(member);
      member.contacts = await loadList(ctx, 'member_contact', 'member_id', memberId, lists);
      member.coverages = await loadList(ctx, 'coverage', 'member_id', memberId, lists, { field: 'rank', dir: 'asc' });
      member.coverage = (member.coverages as Array<Record<string, unknown>>)[0] ?? {};
      data.member = member;
    }
  }
  return data;
}

// ---------- The merge-field picker ----------

export interface MergeField { path: string; label: string; type: string; example?: string }
export interface MergeGroup { key: string; label: string; list?: boolean; fields: MergeField[] }

const pathsFor = (prefix: string, fields: FieldDef[]): MergeField[] => fields.filter((f) => f.type !== 'json').flatMap((f) => {
  const key = f.type === 'lookup' || f.type === 'user' ? f.key.replace(/_id$/, '') : f.key;
  const filter = f.type === 'date' || f.type === 'datetime' ? ' | date' : f.type === 'phone' ? ' | phone' : f.type === 'currency' ? ' | money' : f.type === 'boolean' ? ' | yesno' : f.type === 'multipicklist' || f.type === 'tags' ? ' | join' : '';
  return [{ path: `${prefix}${key}${filter}`, label: f.label, type: f.type }];
});

/** Everything that can be merged, named the way the agency named its fields (including fields it added). */
export async function mergeCatalog(ctx: Ctx, object?: string | null): Promise<MergeGroup[]> {
  const groups: MergeGroup[] = [
    { key: 'general', label: 'General', fields: [{ path: 'today | longdate', label: 'Today’s date (January 5, 2027)', type: 'date' }, { path: 'today | date', label: 'Today’s date (01/05/2027)', type: 'date' }] },
    { key: 'agency', label: 'Your agency', fields: [['name', 'Name'], ['legal_name', 'Legal name'], ['phone | phone', 'Phone'], ['street', 'Street'], ['unit', 'Suite'], ['city', 'City'], ['state', 'State'], ['zip', 'ZIP code'], ['npi', 'NPI']].map(([p, label]) => ({ path: `agency.${p}`, label: label!, type: 'text' })) },
    { key: 'staff', label: 'The person making the document', fields: [['name', 'Name'], ['title', 'Job title'], ['credentials', 'Credentials'], ['email', 'Email'], ['phone | phone', 'Phone']].map(([p, label]) => ({ path: `staff.${p}`, label: label!, type: 'text' })) },
  ];
  const add = async (key: string, objectKey: string, label: string, prefix: string, list = false, extra: MergeField[] = []) => {
    if (!getObject(objectKey) || !ctx.can(`${objectKey}.view`)) return;
    const resolved = await resolveObject(ctx.agency.id, objectKey);
    groups.push({ key, label, list, fields: [...extra, ...pathsFor(prefix, resolved.fields.filter((f) => !f.sensitive))] });
  };
  await add('member', 'member', 'Member', 'member.', false, [{ path: 'member.full_name', label: 'Full name', type: 'text' }, { path: 'member.date_of_birth | age', label: 'Age', type: 'number' }]);
  await add('member.contacts', 'member_contact', 'Member’s family and helpers (a list)', '', true);
  await add('member.coverage', 'coverage', 'Member’s main coverage', 'member.coverage.');
  await add('member.coverages', 'coverage', 'All of the member’s coverage (a list)', '', true);
  await add('episode', 'episode', 'Episode', 'episode.');
  await add('episode.authorizations', 'authorization', 'Episode’s authorizations (a list)', '', true);
  if (object && !['member', 'episode'].includes(object) && getObject(object)) await add(object, object, `This ${getObject(object)!.label.toLowerCase()}`, `${object}.`);
  return groups;
}
