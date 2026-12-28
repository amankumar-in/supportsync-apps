// The made-up record a template is tried with (CUST-147): nobody's data is opened to see how a letter looks. Every field a template can use holds something of its kind.
// Precedent: "Preview with sample data" of the leading document builders.
import type { Ctx } from '../../lib/context.js';
import { agencyPicklists, objectFor } from '../../platform/engine.js';
import { getObject } from '../../platform/registry.js';
import type { FieldDef } from '../../platform/types.js';
import { buildMergeData } from './merge.js';

const KNOWN: Record<string, unknown> = {
  first_name: 'ZZTEST Rosa', middle_name: '', last_name: 'Sample', suffix: '', preferred_name: 'Rosa', full_name: 'ZZTEST Rosa Sample', name: 'ZZTEST Sample', display_name: 'ZZTEST Rosa Sample', date_of_birth: '1980-02-02', cin: '90000000A', member_number: 'ZZTEST-1', medi_cal_id: '90000000A',
  street: '100 Example Street', unit: 'Apt 2', city: 'Santa Maria', state: 'CA', zip: '93454', mailing_street: '100 Example Street', mailing_unit: 'Apt 2', mailing_city: 'Santa Maria', mailing_state: 'CA', mailing_zip: '93454', address: '100 Example Street Apt 2, Santa Maria, CA 93454',
  code: 'Z00.00', description: 'Sample entry', dose: '10 mg', route: 'by mouth', frequency: 'once a day', allergen: 'Penicillin', reaction: 'Rash', goal: 'Find a primary care provider', test_name: 'Sample test', value: '5.4', number: 'ZZTEST-1',
};
/** Something of the field's kind. A choice shows the first word of its list, as a letter would. */
function example(f: FieldDef, today: string, lists: Map<string, Array<{ value: string; label: string }>>): Array<[string, unknown]> {
  const key = f.type === 'lookup' || f.type === 'user' ? f.key.replace(/_id$/, '') : f.key; const first = lists.get(f.picklist ?? '')?.[0]; const one = (v: unknown): Array<[string, unknown]> => [[key, KNOWN[key] ?? v]];
  switch (f.type) {
    case 'json': return [];
    case 'date': return one(today); case 'datetime': return one(`${today}T18:00:00.000Z`);
    case 'number': case 'currency': case 'percent': case 'autonumber' as FieldDef['type']: return one(1);
    case 'boolean': return one(true); case 'phone': return one('8055550100'); case 'email': return one('zztest@example.test'); case 'url': return one('https://www.example.test');
    case 'user': return one('ZZTEST Staff'); case 'lookup': return one(`ZZTEST ${f.label}`);
    case 'picklist': return [[key, first?.label ?? ''], [`${key}_code`, first?.value ?? '']]; case 'multipicklist': return [[key, first ? [first.label] : []], [`${key}_codes`, first ? [first.value] : []]];
    default: return one(f.type === 'tags' ? ['Sample'] : `Sample ${f.label.charAt(0).toLowerCase()}${f.label.slice(1)}`);
  }
}

export async function sampleMergeData(ctx: Ctx): Promise<Record<string, unknown>> {
  const data = await buildMergeData(ctx, {}); const today = String(data.today);
  const lists = new Map((await agencyPicklists(ctx.agency.id)).map((l) => [l.key, l.options.filter((o) => o.active !== false).map((o) => ({ value: o.value, label: o.label }))]));
  const row = async (object: string): Promise<Record<string, unknown>> => (getObject(object) ? { name: KNOWN.name, display_name: KNOWN.display_name, ...Object.fromEntries((await objectFor(ctx, object)).fields.flatMap((f) => example(f, today, lists))) } : {});
  const rows = async (object: string) => [await row(object), await row(object)];
  const [diagnosis, medication, allergy, goal, result] = await Promise.all(['diagnosis', 'medication', 'allergy', 'care_plan_goal', 'lab_result'].map(rows));
  const member = { ...(await row('member')), full_name: KNOWN.full_name, address: KNOWN.address, contacts: await rows('member_contact'), coverages: await rows('coverage'), coverage: await row('coverage'), problems: diagnosis, medications: medication, allergies: allergy, goals: goal, results: result,
    problem_list: 'Sample condition (Z00.00)', medication_list: 'Sample medication, 10 mg, by mouth, once a day', allergy_list: 'Penicillin: Rash', goal_list: 'Find a primary care provider', result_list: 'Sample test: 5.4' };
  const episode = { ...(await row('episode')), authorizations: await rows('authorization') };
  return { ...data, member, episode, record: member, care_manager: { name: 'Sample Care Manager', phone: '8055550100' }, appointment: { next: 'Monday, January 4, 2027 at 10:00 AM', this: 'Monday, January 4, 2027 at 10:00 AM' } };
}
