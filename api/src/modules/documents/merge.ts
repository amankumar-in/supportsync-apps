// What a template can merge in: the agency, today's date, the staff member, a member (with their
// family and helpers and coverage), an episode (with its program and authorizations) and the record
// the document is being made from. Values are read with the person's own access, so a template can
// never show someone a fact their role hides.
import { htmlWords } from '../../lib/safe-html.js';
import { memberReach, SAFETY_HOLD_WHY } from '../members/contact-use.js';
import { ifMissing } from '../../lib/errors.js';
import { query } from '../../db/client.js';
import { now } from '../../lib/clock.js';
import { formatWhen } from '../scheduling/message-language.js';
import { isUuid, type Ctx } from '../../lib/context.js';
import { agencyPicklists, getRecord, listRecords, objectFor, resolveObject, type ResolvedObject } from '../../platform/engine.js';
import { getObject } from '../../platform/registry.js';
import type { FieldDef, RecordRow } from '../../platform/types.js';
import { resolveCoverage } from '../billing/lines.js';
import { todayIn } from './files.js';
import { addressLine, contactOf } from '../setup/brand.js';
import { labelsIn, languageKey } from '../setup/translations.js';

type Lists = Map<string, Map<string, string>>;
/** The words of a letter's language, beside the English ones that its conditions compare with. */
type Said = Map<string, { text: string; source: string }>; const saidIn = new WeakMap<Lists, Said>();

async function picklistLabels(ctx: Ctx, language?: string | null): Promise<Lists> {
  const lists = await agencyPicklists(ctx.agency.id);
  const made: Lists = new Map(lists.map((list) => [list.key, new Map(list.options.map((o) => [o.value, o.label]))])); if (language) saidIn.set(made, await labelsIn(ctx.agency.id, await languageKey(ctx.agency.id, language))); return made;
}

/** A record as a template sees it: names instead of IDs, labels instead of codes (the code stays available as <field>_code). */
function friendly(object: ResolvedObject, record: RecordRow, lists: Lists): Record<string, unknown> {
  const out: Record<string, unknown> = { id: record.id };
  const labels = (record._labels ?? {}) as Record<string, string>;
  const said = saidIn.get(lists); const say = (list: string | undefined, value: string, label: string) => { const t = said?.get(`${list ?? ''}:${value}`); return t && t.source === label ? t.text : label; };
  for (const field of object.fields) {
    const value = record[field.key] ?? (record.custom as Record<string, unknown> | undefined)?.[field.key] ?? null;
    if (field.type === 'json') continue;
    if (field.type === 'boolean' && value === '•••••') { out[field.key] = 'Restricted'; continue; }
    if (field.type === 'lookup' || field.type === 'user') {
      const key = field.key.replace(/_id$/, '');
      out[key] = value ? labels[field.key] ?? '' : '';
      out[field.key] = value;
    } else if (field.type === 'picklist') {
      out[field.key] = value === null ? '' : lists.get(field.picklist ?? '')?.get(String(value)) ?? String(value);
      out[`${field.key}_code`] = value ?? ''; if (said?.size && value !== null) out[`${field.key}__said`] = say(field.picklist, String(value), String(out[field.key]));
    } else if (field.type === 'multipicklist') {
      const values = Array.isArray(value) ? value.map(String) : [];
      out[field.key] = values.map((v) => lists.get(field.picklist ?? '')?.get(v) ?? v);
      out[`${field.key}_codes`] = values; if (said?.size) out[`${field.key}__said`] = values.map((v) => say(field.picklist, v, lists.get(field.picklist ?? '')?.get(v) ?? v));
    } else if (field.type === 'richtext' && field.custom && typeof value === 'string') out[field.key] = htmlWords(value);
    else out[field.key] = value instanceof Date ? value.toISOString() : value;
  }
  out.name = out.name ?? record._name ?? '';
  out.display_name = record._name ?? '';
  return out;
}

async function load(ctx: Ctx, object: string, id: string, lists: Lists): Promise<Record<string, unknown> | null> {
  if (!isUuid(id) || !getObject(object) || !ctx.can(`${object}.view`)) return null;
  const record = await getRecord(ctx, object, id).catch(ifMissing(null));
  return record ? friendly(await objectFor(ctx, object), record, lists) : null;
}

async function loadList(ctx: Ctx, object: string, field: string, id: string, lists: Lists, sort?: { field: string; dir: 'asc' | 'desc' }): Promise<Array<Record<string, unknown>>> {
  if (!getObject(object) || !ctx.can(`${object}.view`)) return [];
  const resolved = await objectFor(ctx, object);
  const { records } = await listRecords(ctx, object, { filters: [{ field, op: 'eq', value: id }], pageSize: 50, sort: sort ? [sort] : undefined }).catch(ifMissing({ records: [] as RecordRow[] }));
  return records.map((record) => friendly(resolved, record, lists));
}

const SAID: Record<string, (r: Record<string, unknown>) => string> = {
  problems: (r) => [r.description, r.code ? `(${r.code})` : ''].filter(Boolean).join(' '),
  medications: (r) => [r.name, r.dose, r.route, r.frequency].filter(Boolean).join(', '),
  allergies: (r) => (r.no_known_allergies ? 'No known allergies' : [r.allergen, r.reaction].filter(Boolean).join(': ')),
  goals: (r) => String(r.goal ?? ''),
  results: (r) => [[r.test_name, [r.value, r.unit].filter(Boolean).join(' ')].filter(Boolean).join(': '), r.collected_on ? `(${usDay(String(r.collected_on))})` : ''].filter(Boolean).join(' '),
};
const usDay = (iso: string) => new Date(`${iso.slice(0, 10)}T12:00:00Z`).toLocaleDateString('en-US', { month: 'short', day: 'numeric', year: 'numeric', timeZone: 'UTC' });
const RESTRICTED_LEFT_OUT = 'Restricted entries are never printed from here. Check the list before sending.';
/** What the chart holds today, for letters to other providers, schools and housing (CLIN-014): active problems, medications, allergies, the goals of the approved plan and the last ten results. Restricted entries stay out, and the letter says so before it is made. */
async function chartFor(ctx: Ctx, memberId: string, lists: Lists): Promise<{ parts: Record<string, unknown>; held: Record<string, string> }> {
  const parts: Record<string, unknown> = {}; const held: Record<string, string> = {}; const own = { field: 'member_id', op: 'eq' as const, value: memberId };
  const read = async (key: string, object: string, filters: Array<{ field: string; op: 'eq' | 'in'; value: unknown }>, sort: { field: string; dir: 'asc' | 'desc' }, size = 100) => {
    if (!ctx.can(`${object}.view`)) { parts[key] = []; parts[LIST_KEY[key]!] = ''; held[`member.${key}`] = held[`member.${LIST_KEY[key]}`] = 'Your role does not open this part of the chart.'; return; }
    const resolved = await objectFor(ctx, object); const { records } = await listRecords(ctx, object, { filters: [own, ...filters], pageSize: size, sort: [sort] }).catch(ifMissing({ records: [] as RecordRow[] }));
    const open = records.filter((r) => r.sensitive !== true && !r.replaced_by_id && !(Array.isArray(r.sensitive_tags) && r.sensitive_tags.length)); const rows = open.map((r) => friendly(resolved, r, lists));
    parts[key] = rows; parts[LIST_KEY[key]!] = rows.map((r) => SAID[key]!(r)).filter(Boolean).join('\n');
    // Counted in the table: a role that may not see restricted entries is told as well.
    if (!resolved.fields.some((f) => f.key === 'sensitive')) return;
    const [n] = await query<{ n: number }>(`select count(*)::int as n from o_${object} where agency_id = $1 and member_id = $2 and deleted_at is null and sensitive is true`, [ctx.agency.id, memberId]);
    if (n!.n) held[`member.${key}`] = held[`member.${LIST_KEY[key]}`] = RESTRICTED_LEFT_OUT;
  };
  const active = [{ field: 'status', op: 'eq' as const, value: 'active' }];
  await read('problems', 'diagnosis', active, { field: 'onset_date', dir: 'desc' }); await read('medications', 'medication', active, { field: 'name', dir: 'asc' }); await read('allergies', 'allergy', active, { field: 'allergen', dir: 'asc' });
  await read('results', 'lab_result', [], { field: 'collected_on', dir: 'desc' }, 10);
  const plans = ctx.can('care_plan.view') ? (await listRecords(ctx, 'care_plan', { filters: [own, ...active], pageSize: 20 }).catch(ifMissing({ records: [] as RecordRow[] }))).records.map((r) => r.id) : [];
  if (plans.length) await read('goals', 'care_plan_goal', [{ field: 'care_plan_id', op: 'in', value: plans }, { field: 'status', op: 'in', value: ['not_started', 'in_progress', 'on_hold', 'partly_met'] }], { field: 'position', dir: 'asc' }); else { parts.goals = []; parts.goal_list = ''; }
  return { parts, held };
}
const LIST_KEY: Record<string, string> = { problems: 'problem_list', medications: 'medication_list', allergies: 'allergy_list', goals: 'goal_list', results: 'result_list' };

/** `date` is the day the document is dated, when that is not today (a form finished after it was drafted). */
export interface MergeSubject { memberId?: string | null; episodeId?: string | null; object?: string | null; recordId?: string | null; date?: string; /** The language the text is written in, as its template names it. */ language?: string | null }

const ADDRESS_KEYS = ['street', 'unit', 'city', 'state', 'zip', 'location_notes'];
/** A referral keeps its own copy of the person's contact details, and a visit's location may be their home. */
const COPIES: Record<string, Array<[string, 'phone' | 'address' | 'email']>> = { referral: [['person_phone', 'phone'], ['person_email', 'email'], ['person_address', 'address']], calendar_event: [['location', 'address']] };

/**
 * Takes the member's held-back contact details out of the merge data and notes why under `_held`, by merge path.
 * The flags are read from the table: a role that cannot see a flag must not print what the flag holds back.
 */
async function withhold(ctx: Ctx, data: Record<string, unknown>, memberId: string, object: string | null | undefined): Promise<void> {
  const [flags] = await query<Record<string, unknown>>(
    `select safety_hold, confidential_address, confidential_phone, no_fixed_address, ok_email, email, phone, phone_alt, street, unit, city, state, zip, mailing_street, mailing_unit, mailing_city, mailing_state, mailing_zip from o_member where agency_id = $1 and id = $2`, [ctx.agency.id, memberId]);
  if (!flags) return;
  // The one rule for every paper that leaves the desk. A confidential home address is replaced by the mailing address where there is one.
  const reach = memberReach(flags, 'print'); const hold = flags.safety_hold === true; const held: { phone?: string; address?: string; email?: string } = {};
  if (reach.phoneWhy) held.phone = reach.phoneWhy;
  if (hold || (flags.confidential_address === true && !reach.address)) held.address = reach.addressWhy ?? SAFETY_HOLD_WHY;
  if (hold) held.email = SAFETY_HOLD_WHY; else if (flags.email && flags.ok_email !== true) held.email = 'The member has not agreed to contact by email, so the email address is not printed.';
  if (reach.address?.from === 'mailing') { const a = reach.address; for (const at of [data.member, ...(object === 'member' ? [data.record] : [])] as Array<Record<string, unknown> | undefined>) if (at) Object.assign(at, { street: a.street, unit: a.unit, city: a.city, state: a.state, zip: a.zip, location_notes: '' }); }
  const why = (data._held ?? {}) as Record<string, string>;
  const take = (prefix: string, key: string, reason: string) => {
    const at = data[prefix] as Record<string, unknown> | undefined;
    if (at) at[key] = '';
    why[`${prefix}.${key}`] = reason;
  };
  // By field type, so phone and email fields the agency added are held too.
  const fields = (await resolveObject(ctx.agency.id, 'member')).fields;
  const keys: Array<[string, 'phone' | 'address' | 'email']> = fields.flatMap((f): Array<[string, 'phone' | 'address' | 'email']> => {
    if (f.type === 'phone') return [[f.key, 'phone']];
    if (f.type === 'email') return [[f.key, 'email']];
    return ADDRESS_KEYS.includes(f.key) || ADDRESS_KEYS.some((k) => f.key === `mailing_${k}`) ? [[f.key, 'address']] : [];
  });
  for (const [key, kind] of keys) if (held[kind]) { take('member', key, held[kind]!); if (object === 'member') take('record', key, held[kind]!); }
  for (const [key, kind] of COPIES[object ?? ''] ?? []) if (held[kind]) { take(object!, key, held[kind]!); take('record', key, held[kind]!); }
  if (Object.keys(why).length) data._held = why;
}


/** What a program with a sensitive tag is called never stands on a letter (MEMB-225): paper is read by whoever opens the envelope. Every field that names a program is left out and told as not printed. */
async function withholdProgram(ctx: Ctx, data: Record<string, unknown>, object: string | null | undefined): Promise<void> {
  const why = (data._held ?? {}) as Record<string, string>; const places: Array<[string, string]> = [['episode', 'episode'], ...(object ? [[object, object], ['record', object]] as Array<[string, string]> : [])];
  for (const [place, kind] of places) {
    const at = data[place] as Record<string, unknown> | undefined; if (!at?.sensitive_tags || !(at.sensitive_tags as unknown[]).length) continue;
    for (const f of (await resolveObject(ctx.agency.id, kind)).fields.filter((x) => x.type === 'lookup' && x.ref === 'program')) for (const key of [f.key, f.key.replace(/_id$/, '')]) { at[key] = ''; why[`${place}.${key}`] = 'This program is sensitive, so its name is not printed.'; }
    at.sensitive_tags = '';
  }
  if (Object.keys(why).length) data._held = why;
}

/** An address on one line, without the commas of the parts that are missing. */
const oneLine = (a: Record<string, unknown>): string => { const t = (k: string) => String(a[k] ?? '').trim(); return [[t('street'), t('unit')].filter(Boolean).join(' '), t('city'), [t('state'), t('zip')].filter(Boolean).join(' ')].filter(Boolean).join(', '); };

/** Who looks after the member: of this case, else of their open one, else as written on the member. Empty when nobody does. */
async function careManagerFor(ctx: Ctx, memberId: string | null, episodeId: string | null): Promise<Record<string, string>> {
  if (!memberId && !episodeId) return {};
  const [who] = await query<{ name: string; phone: string | null }>(
    `select u.name, s.phone from (select coalesce(
        (select care_manager_id from o_episode where agency_id = $1 and id = $3::uuid),
        (select care_manager_id from o_episode where agency_id = $1 and member_id = $2::uuid and deleted_at is null and closed_on is null and care_manager_id is not null order by created_at desc limit 1),
        (select care_manager_id from o_member where agency_id = $1 and id = $2::uuid)) as id) c
     join "user" u on u.id = c.id left join membership m on m.user_id = c.id and m.agency_id = $1 left join staff_account s on s.id = m.id`, [ctx.agency.id, memberId, episodeId]);
  return who ? { name: who.name, phone: who.phone ?? '' } : {};
}

/** When the member is next seen, and when the appointment a letter is about is, each as it is said in the letter's language. */
async function appointmentsFor(ctx: Ctx, subject: MergeSubject, memberId: string | null): Promise<Record<string, string>> {
  const lang = /^(es|spanish)/i.test(subject.language ?? '') ? 'es' as const : 'en' as const;
  const find = async (where: string, params: unknown[]) => {
    const [e] = await query<{ start_at: Date; time_zone: string | null; all_day: boolean | null }>(`select start_at, time_zone, all_day from o_calendar_event where agency_id = $1 and deleted_at is null and ${where} order by start_at limit 1`, [ctx.agency.id, ...params]);
    return e ? formatWhen(new Date(e.start_at), e.time_zone || ctx.agency.timezone, Boolean(e.all_day), lang).text : '';
  };
  return {
    next: memberId ? await find(`member_id = $2 and kind = 'appointment' and start_at > $3 and coalesce(status, 'scheduled') in ('scheduled', 'confirmed')`, [memberId, now()]) : '',
    this: subject.object === 'calendar_event' && subject.recordId ? await find('id = $2::uuid', [subject.recordId]) : '',
  };
}

export async function buildMergeData(ctx: Ctx, subject: MergeSubject): Promise<Record<string, unknown>> {
  const lists = await picklistLabels(ctx, subject.language);
  const today = subject.date ?? todayIn(ctx.agency.timezone);
  const address = ctx.agency.address ?? {};
  // The system has no membership: a document it starts for a member carries no staff phone number.
  const [staff] = ctx.membership.id ? await query<{ phone: string | null }>(`select phone from staff_account where id = $1`, [ctx.membership.id]) : [];
  const data: Record<string, unknown> = {
    today,
    agency: { name: ctx.agency.name, legal_name: ctx.agency.legal_name ?? ctx.agency.name, npi: ctx.agency.npi ?? '', tax_id: ctx.agency.tax_id ?? '', phone: ctx.agency.phone ?? '', fax: contactOf(ctx.agency).fax ?? '', website: contactOf(ctx.agency).website ?? '', mailing_address: addressLine(contactOf(ctx.agency).mailing) || oneLine(address as Record<string, unknown>), street: address.street ?? '', unit: address.unit ?? '', city: address.city ?? '', state: address.state ?? '', zip: address.zip ?? '', address: oneLine(address as Record<string, unknown>) },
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
  await withholdProgram(ctx, data, subject.object);
  if (memberId) {
    const member = await load(ctx, 'member', memberId, lists);
    if (member) {
      member.full_name = [member.first_name, member.middle_name, member.last_name, member.suffix].filter(Boolean).join(' ');
      member.contacts = await loadList(ctx, 'member_contact', 'member_id', memberId, lists);
      member.coverages = await loadList(ctx, 'coverage', 'member_id', memberId, lists, { field: 'rank', dir: 'asc' });
      // The plan in force on the document's date, not simply the first in billing order.
      const current = ctx.can('coverage.view') ? await resolveCoverage(ctx, memberId, today) : null;
      member.coverage = (current ? await load(ctx, 'coverage', String(current.id), lists) : null) ?? {};
      const chart = await chartFor(ctx, memberId, lists); Object.assign(member, chart.parts); if (Object.keys(chart.held).length) data._held = { ...(data._held as Record<string, string> | undefined), ...chart.held };
      data.member = member;
    }
    await withhold(ctx, data, memberId, subject.object);
    // After what may not be printed is taken out, so the whole address never says more than its parts.
    if (member) { member.address = oneLine(member); const held = data._held as Record<string, string> | undefined; if (held?.['member.street']) held['member.address'] = held['member.street']; }
  }
  data.care_manager = await careManagerFor(ctx, memberId, episodeId);
  data.appointment = await appointmentsFor(ctx, subject, memberId);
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
    { key: 'agency', label: 'Your agency', fields: [['name', 'Name'], ['legal_name', 'Legal name'], ['phone | phone', 'Phone'], ['address', 'Full address'], ['street', 'Street'], ['unit', 'Suite'], ['city', 'City'], ['state', 'State'], ['zip', 'ZIP code'], ['mailing_address', 'Mailing address'], ['fax | phone', 'Fax'], ['website', 'Website'], ['npi', 'NPI']].map(([p, label]) => ({ path: `agency.${p}`, label: label!, type: 'text' })) },
    { key: 'care_manager', label: 'Care manager', fields: [{ path: 'care_manager.name', label: 'Name', type: 'text' }, { path: 'care_manager.phone | phone', label: 'Phone', type: 'text' }] },
    { key: 'appointment', label: 'Appointment', fields: [{ path: 'appointment.next', label: 'The next one', type: 'text' }, { path: 'appointment.this', label: 'The one the letter is about', type: 'text' }] },
    { key: 'staff', label: 'The person making the document', fields: [['name', 'Name'], ['title', 'Job title'], ['credentials', 'Credentials'], ['email', 'Email'], ['phone | phone', 'Phone']].map(([p, label]) => ({ path: `staff.${p}`, label: label!, type: 'text' })) },
  ];
  const add = async (key: string, objectKey: string, label: string, prefix: string, list = false, extra: MergeField[] = []) => {
    if (!getObject(objectKey) || !ctx.can(`${objectKey}.view`)) return;
    const resolved = await objectFor(ctx, objectKey);
    groups.push({ key, label, list, fields: [...extra, ...pathsFor(prefix, resolved.fields.filter((f) => !f.sensitive))] });
  };
  await add('member', 'member', 'Member', 'member.', false, [{ path: 'member.full_name', label: 'Full name', type: 'text' }, { path: 'member.address', label: 'Full address', type: 'text' }, { path: 'member.date_of_birth | age', label: 'Age', type: 'number' }]);
  if (ctx.can('member.view')) groups.push({ key: 'member.chart', label: 'Member’s chart', fields: ([['diagnosis', 'problem_list', 'Active problems'], ['medication', 'medication_list', 'Medications'], ['allergy', 'allergy_list', 'Allergies'], ['care_plan_goal', 'goal_list', 'Care plan goals'], ['lab_result', 'result_list', 'Last 10 results']] as const).filter(([o]) => ctx.can(`${o}.view`)).map(([, key, label]) => ({ path: `member.${key}`, label, type: 'textarea' })) });
  await add('member.contacts', 'member_contact', 'Member’s family and helpers (a list)', '', true);
  await add('member.coverage', 'coverage', 'Member’s main coverage', 'member.coverage.');
  await add('member.coverages', 'coverage', 'All of the member’s coverage (a list)', '', true);
  await add('member.problems', 'diagnosis', 'Active problems (a list)', '', true);
  await add('member.medications', 'medication', 'Medications (a list)', '', true);
  await add('member.allergies', 'allergy', 'Allergies (a list)', '', true);
  await add('member.goals', 'care_plan_goal', 'Care plan goals (a list)', '', true);
  await add('member.results', 'lab_result', 'Last 10 results (a list)', '', true);
  await add('episode', 'episode', 'Episode', 'episode.');
  await add('episode.authorizations', 'authorization', 'Episode’s authorizations (a list)', '', true);
  if (object && !['member', 'episode'].includes(object) && getObject(object)) await add(object, object, `This ${getObject(object)!.label.toLowerCase()}`, `${object}.`);
  return groups;
}

/** The names people know merge fields by, for messages about what is not on file or not printed. */
export async function fieldNames(ctx: Ctx, paths: string[]): Promise<string[]> {
  if (!paths.length) return []; const bare = (path: string) => path.split('|')[0]!.trim();
  const names = new Map((await mergeCatalog(ctx)).filter((g) => !g.list).flatMap((g) => g.fields.map((f): [string, string] => [bare(f.path), g.key === 'general' ? f.label : `${g.key === 'agency' ? 'Agency' : g.key === 'staff' ? 'Staff' : g.label}: ${f.label.charAt(0).toLowerCase()}${f.label.slice(1)}`])));
  // A field the list does not offer still says whose it is, as the others do.
  const unlisted = (path: string) => { const [whose, ...rest] = path.split('.'); const words = (rest.at(-1) ?? whose!).replaceAll('_', ' '); return rest.length ? `${whose!.charAt(0).toUpperCase()}${whose!.slice(1).replaceAll('_', ' ')}: ${path === 'member.pronouns' ? 'preferred pronouns' : words}` : words; };
  return [...new Set(paths.map((p) => names.get(bare(p)) ?? unlisted(bare(p))))];
}
