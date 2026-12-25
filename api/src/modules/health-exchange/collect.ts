// Collects a member's chart into one summary: what C-CDA, FHIR, the printed copy and the member app all send.
// Only finished work goes in: approved care plans, signed notes (as visits, never their text) and results that were not replaced.
import { memberReach } from '../members/contact-use.js';
import { dayIn } from '../../lib/agency-date.js';
import { now } from '../../lib/clock.js';
import type { Ctx } from '../../lib/context.js';
import { query } from '../../db/client.js';
import { agencyPicklists, getRecord, listRecords } from '../../platform/engine.js';
import type { RecordRow } from '../../platform/types.js';
import { visibleTo } from '../clinical/common.js';
import { toDay } from '../clinical/rules.js';
import type { Sender } from './ccda-write.js';
import type { Entry, Kind, Person, Summary } from './model.js';
import { categoryOf } from './sensitivity.js';

/** The parts of the chart a summary can hold, in the order they are read. */
export const SEND_KINDS: Kind[] = ['problem', 'medication', 'allergy', 'result', 'vital', 'immunization', 'procedure', 'family', 'social', 'goal', 'team', 'visit'];
export interface CollectOptions {
  kinds?: Kind[]; from?: string | null; to?: string | null;
  /** A confidential address stays out of anything that goes to someone other than the member. */
  forMember?: boolean;
  /** The member's own copy holds only results shared with them. */
  sharedResultsOnly?: boolean;
}

export function senderOf(ctx: Ctx): Sender {
  const a = ctx.agency.address ?? {};
  return { id: ctx.agency.id, name: ctx.agency.legal_name || ctx.agency.name, npi: ctx.agency.npi, phone: ctx.agency.phone, address: { line1: a.street ?? a.line1 ?? null, city: a.city ?? null, state: a.state ?? null, zip: a.zip ?? null } };
}
export async function labeller(agencyId: string): Promise<(list: string, value: unknown) => string> {
  const lists = new Map((await agencyPicklists(agencyId)).map((l) => [l.key, new Map(l.options.map((o) => [o.value, o.label]))]));
  return (list, value) => (value === null || value === undefined ? '' : lists.get(list)?.get(String(value)) ?? String(value));
}

export function personOf(ctx: Ctx, m: RecordRow, forMember: boolean): Person {
  const s = (k: string) => (m[k] as string | null) ?? null; const reach = memberReach(m, forMember ? 'screen' : 'print'); const home = reach.address?.from === 'mailing' && !forMember ? null : reach.address;
  return {
    first_name: String(m.first_name), last_name: String(m.last_name), middle_name: s('middle_name'), date_of_birth: toDay(m.date_of_birth), sex: s('sex_at_birth') as Person['sex'],
    ids: [{ value: String(m.number), kind: 'record' }, ...(m.cin ? [{ value: String(m.cin), kind: 'medi_cal' as const }] : [])],
    phone: reach.phone, email: !forMember && (m.safety_hold === true || m.confidential_address === true) ? null : s('email'), address: !home || m.no_fixed_address ? null : { line1: home.street || null, line2: home.unit || null, city: home.city || null, state: home.state.toUpperCase() || null, zip: home.zip || null },
    language: s('spoken_language'), race: (m.race as string[] | null) ?? [], ethnicity: s('ethnicity'),
  };
}

export async function collect(ctx: Ctx, memberId: string, options: CollectOptions = {}): Promise<Summary> {
  const member = await getRecord(ctx, 'member', memberId);
  const wanted = new Set(options.kinds ?? SEND_KINDS);
  const list = async (kind: Kind, object: string, filters: Array<{ field: string; op: 'eq' | 'in' | 'ne'; value: unknown }> = []): Promise<RecordRow[]> => {
    if (!wanted.has(kind) || !ctx.can(`${object}.view`)) return [];
    const got = await listRecords(ctx, object, { filters: [{ field: 'member_id', op: 'eq', value: memberId }, ...filters], sort: [{ field: 'created_at', dir: 'asc' }], pageSize: 5000 });
    return visibleTo(ctx, got.records);
  };
  const within = (d: string | null) => (!options.from || !d || d >= options.from) && (!options.to || !d || d <= options.to);
  const s = (r: RecordRow, k: string) => (r[k] === null || r[k] === undefined || r[k] === '' ? null : r[k]); const take = (r: RecordRow, keys: string[]) => Object.fromEntries(keys.map((k) => [k, s(r, k)]));
  const entries: Entry[] = [];
  const add = (e: Omit<Entry, 'category'>) => { entries.push({ ...e, category: categoryOf(e) }); };
  // What a person has now goes in whatever the dates chosen; the dates narrow what happened on a day.
  for (const r of await list('problem', 'diagnosis', [{ field: 'status', op: 'in', value: ['active', 'resolved'] }])) add({ kind: 'problem', id: r.id, name: String(r.description), code: s(r, 'code') as string | null, system: r.code ? 'icd10' : null, date: toDay(r.onset_date ?? r.diagnosed_on), sensitive: r.sensitive === true, data: { ...take(r, ['status', 'kind']), description: r.description, onset_date: toDay(r.onset_date ?? r.diagnosed_on), resolved_date: toDay(r.resolved_date) } });
  // The same medication entered twice, alike in every word but its capitals, stands once.
  const told = new Set<string>(); const twice = (r: RecordRow) => { const key = ['name', 'dose', 'route', 'frequency', 'as_needed', 'status', 'sensitive'].map((k) => String(s(r, k) ?? '').trim().toLowerCase()).join('|'); if (told.has(key)) return true; told.add(key); return false; };
  for (const r of await list('medication', 'medication', [{ field: 'status', op: 'in', value: ['active', 'on_hold', 'stopped'] }])) if ((r.status !== 'stopped' || within(toDay(r.stop_date))) && !twice(r)) add({ kind: 'medication', id: r.id, name: String(r.name), code: s(r, 'rxnorm_code') as string | null, system: r.rxnorm_code ? 'rxnorm' : null, date: toDay(r.start_date), sensitive: r.sensitive === true, data: { ...take(r, ['name', 'dose', 'route', 'frequency', 'as_needed', 'indication', 'prescriber', 'status', 'source']), start_date: toDay(r.start_date), stop_date: toDay(r.stop_date) } });
  for (const r of await list('allergy', 'allergy', [{ field: 'status', op: 'in', value: ['active', 'inactive'] }])) add({ kind: 'allergy', id: r.id, name: r.no_known_allergies ? 'No known allergies' : String(r.allergen), date: toDay(r.onset_date), sensitive: false, data: { ...take(r, ['allergen', 'type', 'reaction', 'severity', 'status', 'no_known_allergies']), onset_date: toDay(r.onset_date) } });
  for (const r of await list('result', 'lab_result')) {
    const day = toDay(r.collected_on ?? r.resulted_on);
    if (r.replaced_by_id || !within(day) || (options.sharedResultsOnly && !r.released_at)) continue;
    add({ kind: 'result', id: r.id, name: String(r.test_name), code: s(r, 'loinc_code') as string | null, system: r.loinc_code ? 'loinc' : null, date: day, sensitive: r.sensitive === true, data: { ...take(r, ['test_name', 'value', 'unit', 'reference_range', 'flag', 'lab_name', 'ordering_provider', 'result_status']), collected_on: toDay(r.collected_on), resulted_on: toDay(r.resulted_on) } });
  }
  for (const r of await list('vital', 'vital_sign')) {
    const at = new Date(r.taken_at as string); const day = dayIn(ctx.agency.timezone, at); if (!within(day)) continue;
    // An entry with a time and no reading tells the reader nothing and looks like a second set for that day.
    const readings = take(r, ['height_in', 'weight_lb', 'bmi', 'systolic', 'diastolic', 'pulse', 'respirations', 'temperature_f', 'oxygen_saturation', 'pain']); if (!Object.values(readings).some((v) => v !== null)) continue;
    add({ kind: 'vital', id: r.id, name: 'Vital signs', date: day, sensitive: false, data: { taken_at: at.toISOString(), ...readings } });
  }
  for (const r of await list('immunization', 'immunization', [{ field: 'status', op: 'in', value: ['given', 'reported', 'declined'] }])) add({ kind: 'immunization', id: r.id, name: String(r.vaccine), code: s(r, 'cvx_code') as string | null, system: r.cvx_code ? 'cvx' : null, date: toDay(r.given_on), sensitive: false, data: { ...take(r, ['vaccine', 'status', 'dose_number', 'lot_number', 'site', 'administered_by']), given_on: toDay(r.given_on) } });
  for (const kind of ['procedure', 'family', 'social'] as const) for (const r of await list(kind, 'health_history', [{ field: 'kind', op: 'eq', value: kind }])) {
    const day = toDay(r.happened_on); if (kind === 'procedure' && !within(day)) continue;
    add({ kind, id: r.id, name: String(r.name), code: s(r, 'code') as string | null, system: r.code ? 'cpt' : null, date: day, sensitive: r.sensitive === true, data: { ...take(r, ['name', 'relationship', 'age_at_onset', 'deceased', 'happened_text', 'provider', 'facility', 'topic', 'status', 'detail']), happened_on: day } });
  }
  if (wanted.has('goal') && ctx.can('care_plan_goal.view')) {
    const plans = await query<{ id: string }>(`select id from o_care_plan where agency_id = $1 and member_id = $2 and deleted_at is null and status = 'active'`, [ctx.agency.id, memberId]);
    if (plans.length) for (const r of await list('goal', 'care_plan_goal', [{ field: 'care_plan_id', op: 'in', value: plans.map((x) => x.id) }])) add({ kind: 'goal', id: r.id, name: String(r.goal), date: toDay(r.start_date), sensitive: false, data: { ...take(r, ['goal', 'problem', 'status', 'domain']), target_date: toDay(r.target_date) } });
  }
  for (const r of await list('team', 'care_team_member', [{ field: 'active', op: 'eq', value: true }])) add({ kind: 'team', id: r.id, name: String(r.name), date: toDay(r.start_date), sensitive: false, data: { ...take(r, ['name', 'role', 'organization_name', 'phone', 'npi']) } });
  const label = await labeller(ctx.agency.id);
  for (const r of await list('visit', 'note', [{ field: 'status', op: 'in', value: ['signed', 'amended'] }])) {
    const day = toDay(r.service_date); if (!within(day)) continue;
    add({ kind: 'visit', id: r.id, name: label('note_type', r.type) || 'Visit', date: day, sensitive: r.sensitive === true, data: { provider: (r._labels as Record<string, string> | undefined)?.author_id ?? null, note_type: r.type ?? null, start_time: r.start_time ?? null, contact_method: r.contact_method ?? null } });
  }
  return { title: 'Health summary', date: dayIn(ctx.agency.timezone, now()), sender: ctx.agency.name, author: null, outside_id: null, person: personOf(ctx, member, options.forMember === true), entries, warnings: [] };
}
