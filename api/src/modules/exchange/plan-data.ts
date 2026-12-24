// What a plan's Member Information File says about a member beyond who they are: languages, sex, guardian and
// emergency contact, chronic conditions, emergency and inpatient use, recent medications and the assigned primary
// care provider. Each fact becomes an ordinary record on the member, marked as coming from the health plan, so it
// shows on the member's Problems, Medications, Transitions and Family tabs. Each is added once: applying the same
// or a later file never adds a second copy. Codes the layout does not define for us (race or ethnicity) are kept
// as the plan sent them and never guessed.
import { sealValue } from '../../db/tags.js';
import { query } from '../../db/client.js';
import { now } from '../../lib/clock.js';
import type { Ctx } from '../../lib/context.js';
import { createRecord, normalizePhone } from '../../platform/engine.js';
import type { RecordRow } from '../../platform/types.js';
import { statewideToIso } from './packaging.js';
import { codeMeaning, col, columnsOf } from './schema.js';

const M = (label: string) => col('MIF', label);

/** ISO 639-2 language codes (X12 834 "code834") for the languages on the agency's list. Anything else is reported, not guessed. */
export const LANGUAGE_BY_CODE: Record<string, string> = {
  ENG: 'english', SPA: 'spanish', VIE: 'vietnamese', ARM: 'armenian', HYE: 'armenian', RUS: 'russian', PER: 'farsi', FAS: 'farsi', KOR: 'korean', ARA: 'arabic',
  TGL: 'tagalog', HMN: 'hmong', KHM: 'khmer', PAN: 'punjabi', ASE: 'american_sign_language', SGN: 'american_sign_language',
};
/** The relation codes of the layout's relation10 list, on the agency's relationship list. */
const RELATION_BY_CODE: Record<string, string> = { '1': 'spouse_or_partner', '2': 'spouse_or_partner', '3': 'parent', '4': 'sibling', '5': 'legal_guardian', '6': 'other_relative', '7': 'child', '8': 'other_relative', '9': 'friend', '10': 'other' };

const CONDITION_PREFIX = 'Clinical chronic condition indicator: ';
/** Words a plan puts in a free-text cell to say there is nothing: never turned into a record. */
const NOTHING = /^(none|none on file|none reported|no data|not available|not applicable|n\/?a|na|unknown|unk|nothing on file|no medications?|0|-|\.)$/i;
export const isNothing = (value: string) => !value.trim() || NOTHING.test(value.trim());

export interface PlanFacts { language: { spoken: string | null; written: string | null; unknown: string[] }; sex: string | null; raceCode: string | null }

/** Demographic values for the member record, and codes that could not be placed. */
export function planDemographics(v: (id: string) => string): PlanFacts {
  const unknown: string[] = [];
  const lang = (label: string) => {
    const code = v(M(label)).toUpperCase();
    if (!code) return null;
    const value = LANGUAGE_BY_CODE[code];
    if (!value) unknown.push(`${label}: ${code}`);
    return value ?? null;
  };
  const sexCode = v(M('Member Gender Code')).toUpperCase();
  return {
    language: { spoken: lang('Member Preferred Language (Spoken)'), written: lang('Member Preferred Language (Written)'), unknown },
    sex: ['F', 'M', 'U'].includes(sexCode) ? sexCode : null,
    raceCode: v(M('Member Race or Ethnicity Code')) || null,
  };
}

export interface PlanApply { ctx: Ctx; reason: string; fileNo: string; linkFor: (key: string) => Promise<unknown>; setLink: (key: string, object: string, id: string) => Promise<void> }

/** Adds the plan's clinical facts as records once each. Returns how many records were added. */
export async function applyPlanClinical(a: PlanApply, member: RecordRow, v: (id: string) => string): Promise<{ added: number; notes: string[] }> {
  const notes: string[] = [];
  let added = 0;
  const once = async (key: string, object: string, data: Record<string, unknown>) => {
    const full = `MIF-${object}:${member.id}:${key}`.slice(0, 400);
    if (await a.linkFor(full)) return;
    const created = await createRecord(a.ctx, object, data, { system: true, reason: a.reason });
    await a.setLink(full, object, created.id);
    added += 1;
  };
  const from = `From the health plan’s member file ${a.fileNo}. Confirm with the member or their doctor.`;

  // Chronic conditions the plan flags (1 = yes) and its free-text conditions of concern.
  const conditionColumns = columnsOf('MIF').map((c) => c.label).filter((l) => l.startsWith(CONDITION_PREFIX) && v(M(l)) === '1');
  for (const label of conditionColumns) {
    const name = label.slice(CONDITION_PREFIX.length);
    await once(`condition:${name}`, 'diagnosis', { member_id: member.id, kind: 'problem', description: name, status: 'active', source: 'plan', notes: from });
  }
  const other = v(M('Other clinical chronic conditions or conditions of concern'));
  if (other && !isNothing(other)) await once(`other:${other.toLowerCase()}`, 'diagnosis', { member_id: member.id, kind: 'problem', description: other.slice(0, 250), status: 'active', source: 'plan', notes: from });

  // Emergency and inpatient use in the six months before the file.
  const erCount = v(M('Emergency Room admissions in previous six (6) months, count'));
  // Only a real visit: a count above zero and a date. Placeholder text in any of the cells means there is none.
  const count = (text: string) => (/^\d+$/.test(text.trim()) ? Number(text) : 0);
  const erFacility = v(M('Emergency Room admission, facility name'));
  const erDate = count(erCount) > 0 && !isNothing(erFacility || 'x') ? statewideToIso(v(M('Emergency Room admission, last date (MM/DD/YYYY)'))) : null;
  if (erDate) await once(`ed:${erDate}`, 'transition_event', {
    member_id: member.id, type: 'ed_visit', facility: isNothing(erFacility) ? null : erFacility, admit_date: erDate, source: 'plan', owner_user_id: member.care_manager_id ?? null,
    notes: `${from} The plan counts ${erCount || 'an unknown number of'} emergency visits in the six months before the file; this is the most recent.`,
  });
  const ipDays = v(M('Inpatient days in previous six (6) months, count'));
  const ipFacility = v(M('Inpatient admission, facility name'));
  const ipDate = count(ipDays) > 0 && !isNothing(ipFacility || 'x') ? statewideToIso(v(M('Inpatient admission, last date (MM/DD/YYYY)'))) : null;
  if (ipDate) await once(`ip:${ipDate}`, 'transition_event', {
    member_id: member.id, type: 'hospital_admission', facility: isNothing(ipFacility) ? null : ipFacility, admit_date: ipDate, source: 'plan', owner_user_id: member.care_manager_id ?? null,
    notes: `${from} The plan counts ${ipDays || 'an unknown number of'} inpatient days in the six months before the file; this is the most recent admission.`,
  });

  // Medications filled in the prior 90 days: one record per item, as listed.
  const prescriberText = v(M('Prescribing provider (most recent)'));
  const prescriber = isNothing(prescriberText) ? null : prescriberText;
  for (const item of v(M('Pharmacy/drug listing from the prior 90 days')).split(/[;\n|]+/).map((s) => s.trim()).filter((s) => s && !isNothing(s)).slice(0, 40)) {
    const m = /^(.*?)\s+(\d[\d.,]*\s*(?:mg|mcg|g|ml|units?|iu|%)\b.*)$/i.exec(item);
    await once(`med:${item.toLowerCase()}`, 'medication', { member_id: member.id, name: (m ? m[1]! : item).slice(0, 200), dose: m ? m[2]!.slice(0, 100) : null, prescriber, status: 'active', source: 'plan', notes: `${from} Listed by the plan as filled in the 90 days before the file.` });
  }

  // The skilled nursing facility named for a nursing-facility transition: outreach happens there, so it is kept as an
  // outside member of the care team with its phone.
  const snf = v(M('Name of Skilled Nursing Facility'));
  if (snf && !isNothing(snf)) {
    const snfPhone = v(M('Skilled Nursing Facility Phone Number'));
    await once(`snf:${snf.toLowerCase()}`, 'care_team_member', {
      member_id: member.id, kind: 'outside', name: snf.slice(0, 200), role: 'other', organization_name: snf.slice(0, 200), phone: /^0+$/.test(snfPhone) ? null : normalizePhone(snfPhone) || null, sharing_basis: 'none', active: true,
      notes: `${from} The plan names this skilled nursing facility for the member's transition.`,
    });
  }
  // Guardian or conservator, and the emergency or alternate contact.
  const gFirst = v(M('Member Guardian or Conservator First Name (if applicable)'));
  const gLast = v(M('Member Guardian or Conservator Last Name (if applicable)'));
  const gPhone = normalizePhone(v(M('Member Guardian or Conservator Phone Number (if applicable)'))) || null;
  if (gFirst && gLast) await once(`guardian:${gLast.toLowerCase()}:${gFirst.toLowerCase()}`, 'member_contact', {
    member_id: member.id, first_name: gFirst, last_name: gLast, relationship: 'legal_guardian', phone: gPhone, is_guardian: true,
    notes: `${from} The plan lists this person as guardian or conservator. Check their legal authority before they sign anything.`,
  });
  const eName = v(M('Emergency/Alternate Contact Name'));
  if (eName) {
    // The layout writes names last, first (and an optional title).
    const [last, first] = eName.split(',').map((s) => s.trim());
    const relation = v(M('Emergency/Alternate Contact Relation'));
    const sameAsGuardian = gLast && last?.toLowerCase() === gLast.toLowerCase() && first?.toLowerCase() === gFirst.toLowerCase();
    if (last && first && !sameAsGuardian) await once(`contact:${last.toLowerCase()}:${first.toLowerCase()}`, 'member_contact', {
      member_id: member.id, first_name: first, last_name: last, relationship: RELATION_BY_CODE[relation] ?? null, phone: normalizePhone(v(M('Emergency/Alternate Contact Phone Number'))) || null, is_emergency: true,
      notes: `${from}${relation ? ` Relation as sent: ${codeMeaning('relation10', relation)}.` : ''}`,
    });
    else if (sameAsGuardian) notes.push('The emergency contact is the same person as the guardian.');
  }
  return { added, notes };
}

/** The last value a plan file gave for each member field. */
export async function planValues(agencyId: string, memberId: string): Promise<Map<string, string>> {
  const rows = await query<{ field: string; value: string }>(`select field, value from exchange_plan_value where agency_id = $1 and member_id = $2`, [agencyId, memberId]);
  return new Map(rows.map((r) => [r.field, r.value]));
}
/** The day the plan says the member last saw their primary care provider: kept as the plan's word, with its row. It is no visit on our calendar. */
export const LAST_PCP_VISIT = 'pcp_last_visit';
/** Keeps which row of which file a value on the member stands for. */
export async function rememberPlanValues(agencyId: string, memberId: string, from: { fileId: string; rowId: string | null; row: number }, values: Record<string, unknown>): Promise<void> {
  for (const [field, value] of Object.entries(values)) {
    if (value === null || value === undefined || value === '') continue;
    await query(`insert into exchange_plan_value (agency_id, member_id, field, value, file_id, row_id, row_index, updated_at) values ($1,$2,$3,$4,$5,$6,$7,$8)
                 on conflict (agency_id, member_id, field) do update set value = excluded.value, file_id = excluded.file_id, row_id = excluded.row_id, row_index = excluded.row_index, updated_at = excluded.updated_at`, [agencyId, memberId, field, sealValue(agencyId, String(value)), from.fileId, from.rowId, from.row, now()]);
  }
}
