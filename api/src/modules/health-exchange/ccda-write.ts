// Writes the member's summary as a Continuity of Care Document (HL7 C-CDA R2.1), the format hospitals and clinics import.
// Each section carries a table a person can read and entries a system can read. A section with nothing recorded says so
// with nullFlavor NI ("no information"), never "none": only a recorded "no known allergies" is written as none.
import { ETHNICITY_OUT, FLAG_OUT, LANGUAGE_OUT, RACE_OUT, ROUTE_OUT, SYSTEMS, VITALS_OUT, type CodeSystem, type Entry, type Kind, type Summary } from './model.js';

export interface Sender { id: string; name: string; npi: string | null; phone: string | null; address: { line1?: string | null; city?: string | null; state?: string | null; zip?: string | null } }
export interface CcdaOptions { documentId: string; at: Date; sender: Sender; author: { name: string } | null; labels: (list: string, value: unknown) => string; from: string | null; to: string }

const esc = (v: unknown) => String(v ?? '')
  // eslint-disable-next-line no-control-regex
  .replace(/[\u0000-\u0008\u000b\u000c\u000e-\u001f]/g, '').replace(/&/g, '&amp;').replace(/</g, '&lt;').replace(/>/g, '&gt;').replace(/"/g, '&quot;');
const tpl = (root: string, ext?: string) => `<templateId root="${root}"/>${ext ? `<templateId root="${root}" extension="${ext}"/>` : ''}`;
const ts = (d: string | null | undefined) => (d ? d.replace(/-/g, '').slice(0, 8) : null);
const stamp = (d: Date) => `${d.toISOString().replace(/[-:T]/g, '').slice(0, 14)}+0000`;
const time = (tag: string, value: string | null) => (value ? `<${tag} value="${value}"/>` : `<${tag} nullFlavor="UNK"/>`);
/** From and to. Leave `high` out while it is still going on; null means it ended on a day nobody recorded. */
const span = (low: string | null, high?: string | null, type = '') => `<effectiveTime${type}>${time('low', low)}${high === undefined ? '' : time('high', high)}</effectiveTime>`;
const code = (tag: string, c: { code?: string | null; system?: CodeSystem | null; text: string }, attr = '') => {
  const s = c.system && c.system !== 'other' ? SYSTEMS[c.system] : null;
  return c.code && s ? `<${tag}${attr} code="${esc(c.code)}" codeSystem="${s.oid}" codeSystemName="${s.name}" displayName="${esc(c.text)}"><originalText>${esc(c.text)}</originalText></${tag}>`
    : `<${tag}${attr} nullFlavor="OTH"><originalText>${esc(c.text)}</originalText></${tag}>`;
};
const snomed = (tag: string, c: string, label: string, attr = '') => `<${tag}${attr} code="${c}" codeSystem="${SYSTEMS.snomed.oid}" codeSystemName="SNOMED CT" displayName="${esc(label)}"/>`;
const loinc = (tag: string, c: string, label: string) => `<${tag} code="${c}" codeSystem="${SYSTEMS.loinc.oid}" codeSystemName="LOINC" displayName="${esc(label)}"/>`;
const CD = ' xsi:type="CD"';
const status = (s: string) => `<statusCode code="${s}"/>`;
const ACT_CLASS = '2.16.840.1.113883.5.6';
const usDate = (d: unknown) => { const m = /^(\d{4})-(\d{2})-(\d{2})/.exec(String(d ?? '')); return m ? `${m[2]}/${m[3]}/${m[1]}` : ''; };

interface SectionDef { template: Array<[string, string?]>; loinc: string; name: string; title: string; head: string[]; row: (e: Entry, o: CcdaOptions) => unknown[]; entry: (e: Entry, o: CcdaOptions, id: (part: string) => string) => string }

const lab = (o: CcdaOptions, list: string, v: unknown) => (v ? o.labels(list, v) : '');
const doses = (d: Record<string, unknown>) => [d.dose, d.frequency, d.as_needed ? 'as needed' : ''].filter(Boolean).join(', ');

const SECTIONS: Partial<Record<Kind, SectionDef>> = {
  allergy: {
    template: [['2.16.840.1.113883.10.20.22.2.6.1', '2015-08-01']], loinc: '48765-2', name: 'Allergies', title: 'Allergies and adverse reactions', head: ['Allergen', 'Type', 'Reaction', 'Severity', 'Status'],
    row: (e, o) => (e.data.no_known_allergies ? ['No known allergies', '', '', '', 'Active'] : [e.name, lab(o, 'allergy_type', e.data.type), e.data.reaction, lab(o, 'allergy_severity', e.data.severity), lab(o, 'allergy_status', e.data.status)]),
    entry: (e, _o, id) => {
      const none = e.data.no_known_allergies === true; const active = e.data.status !== 'inactive'; const onset = ts(e.data.onset_date as string | null);
      const kind = { medication: ['416098002', 'Allergy to drug'], food: ['414285001', 'Allergy to food'], environmental: ['426232007', 'Environmental allergy'], latex: ['1003755004', 'Allergy to Hevea brasiliensis latex protein'] }[String(e.data.type)] ?? ['419199007', 'Allergy to substance'];
      const severity = { mild: ['255604002', 'Mild'], moderate: ['6736007', 'Moderate'], severe: ['24484000', 'Severe'], life_threatening: ['442452003', 'Life threatening severity'] }[String(e.data.severity)];
      const reaction = !none && e.data.reaction ? `<entryRelationship typeCode="MFST" inversionInd="true"><observation classCode="OBS" moodCode="EVN">${tpl('2.16.840.1.113883.10.20.22.4.9', '2014-06-09')}${id('reaction')}<code code="ASSERTION" codeSystem="2.16.840.1.113883.5.4"/>${status('completed')}<effectiveTime nullFlavor="UNK"/>${code('value', { text: String(e.data.reaction) }, CD)}`
        + `${severity ? `<entryRelationship typeCode="SUBJ" inversionInd="true"><observation classCode="OBS" moodCode="EVN">${tpl('2.16.840.1.113883.10.20.22.4.8', '2014-06-09')}<code code="SEV" codeSystem="2.16.840.1.113883.5.4"/>${status('completed')}${snomed('value', severity[0]!, severity[1]!, CD)}</observation></entryRelationship>` : ''}</observation></entryRelationship>` : '';
      return `<act classCode="ACT" moodCode="EVN">${tpl('2.16.840.1.113883.10.20.22.4.30', '2015-08-01')}${id('concern')}<code code="CONC" codeSystem="${ACT_CLASS}"/>${status(active ? 'active' : 'completed')}${span(onset, active ? undefined : null)}`
        + `<entryRelationship typeCode="SUBJ"><observation classCode="OBS" moodCode="EVN"${none ? ' negationInd="true"' : ''}>${tpl('2.16.840.1.113883.10.20.22.4.7', '2014-06-09')}${id('allergy')}<code code="ASSERTION" codeSystem="2.16.840.1.113883.5.4"/>${status('completed')}<effectiveTime>${time('low', onset)}</effectiveTime>${snomed('value', none ? '419199007' : kind[0]!, none ? 'Allergy to substance' : kind[1]!, CD)}`
        + `${none ? '' : `<participant typeCode="CSM"><participantRole classCode="MANU"><playingEntity classCode="MMAT">${code('code', { code: e.code, system: e.system, text: e.name })}</playingEntity></participantRole></participant>`}${reaction}</observation></entryRelationship></act>`;
    },
  },
  medication: {
    template: [['2.16.840.1.113883.10.20.22.2.1.1', '2014-06-09']], loinc: '10160-0', name: 'History of medication use', title: 'Medications', head: ['Medication', 'Dose and frequency', 'Route', 'Reason', 'Prescriber', 'Dates', 'Status'],
    row: (e, o) => [e.name, doses(e.data), lab(o, 'med_route', e.data.route), e.data.indication, e.data.prescriber, [usDate(e.data.start_date), usDate(e.data.stop_date)].filter(Boolean).join(' to '), lab(o, 'med_status', e.data.status)],
    entry: (e, _o, id) => {
      const route = ROUTE_OUT[String(e.data.route)]; const going = ['active', 'on_hold'].includes(String(e.data.status));
      return `<substanceAdministration classCode="SBADM" moodCode="EVN">${tpl('2.16.840.1.113883.10.20.22.4.16', '2014-06-09')}${id('med')}<text>${esc([e.name, doses(e.data)].filter(Boolean).join(', '))}</text>${status(going ? (e.data.status === 'on_hold' ? 'suspended' : 'active') : 'completed')}`
        + `${span(ts(e.data.start_date as string | null), ts(e.data.stop_date as string | null) ?? (going ? undefined : null), ' xsi:type="IVL_TS"')}${route ? `<routeCode code="${route.code}" codeSystem="2.16.840.1.113883.3.26.1.1" codeSystemName="NCI Thesaurus" displayName="${esc(route.label)}"/>` : ''}<doseQuantity nullFlavor="NI"/>`
        + `<consumable><manufacturedProduct classCode="MANU">${tpl('2.16.840.1.113883.10.20.22.4.23', '2014-06-09')}<manufacturedMaterial>${code('code', { code: e.code, system: e.system, text: e.name })}</manufacturedMaterial></manufacturedProduct></consumable>`
        + `${doses(e.data) ? `<entryRelationship typeCode="COMP"><substanceAdministration classCode="SBADM" moodCode="EVN">${tpl('2.16.840.1.113883.10.20.22.4.147')}<code code="76662-6" codeSystem="${SYSTEMS.loinc.oid}" displayName="Instructions Medication"/><text>${esc(doses(e.data))}</text>${status('completed')}<consumable><manufacturedProduct><manufacturedLabeledDrug nullFlavor="NA"/></manufacturedProduct></consumable></substanceAdministration></entryRelationship>` : ''}</substanceAdministration>`;
    },
  },
  problem: {
    template: [['2.16.840.1.113883.10.20.22.2.5.1', '2015-08-01']], loinc: '11450-4', name: 'Problem list', title: 'Problems', head: ['Problem', 'Code', 'Status', 'Onset', 'Resolved'],
    row: (e, o) => [e.name, e.code, lab(o, 'diagnosis_status', e.data.status), usDate(e.data.onset_date), usDate(e.data.resolved_date)],
    entry: (e, _o, id) => {
      const active = e.data.status === 'active'; const low = ts(e.data.onset_date as string | null); const high = ts(e.data.resolved_date as string | null); const when = span(low, active ? undefined : high);
      return `<act classCode="ACT" moodCode="EVN">${tpl('2.16.840.1.113883.10.20.22.4.3', '2015-08-01')}${id('concern')}<code code="CONC" codeSystem="${ACT_CLASS}"/>${status(active ? 'active' : 'completed')}${when}`
        + `<entryRelationship typeCode="SUBJ"><observation classCode="OBS" moodCode="EVN">${tpl('2.16.840.1.113883.10.20.22.4.4', '2015-08-01')}${id('problem')}<code code="55607006" codeSystem="${SYSTEMS.snomed.oid}" displayName="Problem"><translation code="75326-9" codeSystem="${SYSTEMS.loinc.oid}" displayName="Problem"/></code>${status('completed')}${when}`
        // The code set the standard asks for here is SNOMED CT; the chart holds ICD-10, which goes in as the translation.
        + `<value xsi:type="CD" nullFlavor="OTH"><originalText>${esc(e.name)}</originalText>${e.code && e.system && e.system !== 'other' ? `<translation code="${esc(e.code)}" codeSystem="${SYSTEMS[e.system].oid}" codeSystemName="${SYSTEMS[e.system].name}" displayName="${esc(e.name)}"/>` : ''}</value></observation></entryRelationship></act>`;
    },
  },
  result: {
    template: [['2.16.840.1.113883.10.20.22.2.3.1', '2015-08-01']], loinc: '30954-2', name: 'Relevant diagnostic tests and/or laboratory data', title: 'Lab results', head: ['Test', 'Result', 'Flag', 'Reference range', 'Date', 'Laboratory'],
    row: (e, o) => [e.name, [e.data.value, e.data.unit].filter(Boolean).join(' '), e.data.flag && e.data.flag !== 'unknown' ? lab(o, 'lab_flag', e.data.flag) : '', e.data.reference_range, usDate(e.date), e.data.lab_name],
    entry: (e, _o, id) => {
      const when = `<effectiveTime${ts(e.date) ? ` value="${ts(e.date)}"` : ' nullFlavor="UNK"'}/>`; const raw = String(e.data.value ?? '').trim(); const number = /^-?\d+(\.\d+)?$/.test(raw); const unit = String(e.data.unit ?? '').trim().replace(/\s+/g, '_'); const flag = FLAG_OUT[String(e.data.flag)];
      const test = code('code', { code: e.code, system: e.system, text: e.name });
      return `<organizer classCode="BATTERY" moodCode="EVN">${tpl('2.16.840.1.113883.10.20.22.4.1', '2015-08-01')}${id('panel')}${test}${status('completed')}<effectiveTime>${time('low', ts(e.date))}${time('high', ts(e.date))}</effectiveTime>`
        + `<component><observation classCode="OBS" moodCode="EVN">${tpl('2.16.840.1.113883.10.20.22.4.2', '2015-08-01')}${id('result')}${test}${status(e.data.result_status === 'preliminary' ? 'active' : 'completed')}${when}`
        + `${number ? `<value xsi:type="PQ" value="${raw}"${unit ? ` unit="${esc(unit)}"` : ''}/>` : `<value xsi:type="ST">${esc(raw)}</value>`}${flag ? `<interpretationCode code="${flag.code}" codeSystem="2.16.840.1.113883.5.83" displayName="${flag.label}"/>` : ''}`
        + `${e.data.reference_range ? `<referenceRange><observationRange><text>${esc(e.data.reference_range)}</text></observationRange></referenceRange>` : ''}</observation></component></organizer>`;
    },
  },
  vital: {
    template: [['2.16.840.1.113883.10.20.22.2.4.1', '2015-08-01']], loinc: '8716-3', name: 'Vital signs', title: 'Vital signs', head: ['Date', 'Height', 'Weight', 'BMI', 'Blood pressure', 'Pulse', 'Respirations', 'Temperature', 'Oxygen'],
    row: (e) => { const d = e.data; const u = (v: unknown, unit: string) => (v === null || v === undefined || v === '' ? '' : `${String(v)} ${unit}`); return [usDate(e.date), u(d.height_in, 'in'), u(d.weight_lb, 'lb'), u(d.bmi, 'kg/m2'), d.systolic && d.diastolic ? `${String(d.systolic)}/${String(d.diastolic)}` : '', u(d.pulse, '/min'), u(d.respirations, '/min'), u(d.temperature_f, '°F'), u(d.oxygen_saturation, '%')]; },
    entry: (e, _o, id) => {
      const at = e.data.taken_at ? stamp(new Date(String(e.data.taken_at))) : ts(e.date);
      const parts = VITALS_OUT.filter((v) => e.data[v.field] !== null && e.data[v.field] !== undefined && e.data[v.field] !== '');
      return `<organizer classCode="CLUSTER" moodCode="EVN">${tpl('2.16.840.1.113883.10.20.22.4.26', '2015-08-01')}${id('vitals')}<code code="46680005" codeSystem="${SYSTEMS.snomed.oid}" displayName="Vital signs"><translation code="74728-7" codeSystem="${SYSTEMS.loinc.oid}" displayName="Vital signs"/></code>${status('completed')}<effectiveTime>${time('low', at)}${time('high', at)}</effectiveTime>`
        + parts.map((v) => `<component><observation classCode="OBS" moodCode="EVN">${tpl('2.16.840.1.113883.10.20.22.4.27', '2014-06-09')}${id(v.field)}${loinc('code', v.loinc, v.name)}${status('completed')}<effectiveTime value="${at}"/><value xsi:type="PQ" value="${Number(e.data[v.field])}" unit="${v.unit}"/></observation></component>`).join('') + '</organizer>';
    },
  },
  immunization: {
    template: [['2.16.840.1.113883.10.20.22.2.2.1', '2015-08-01']], loinc: '11369-6', name: 'History of immunizations', title: 'Immunizations', head: ['Vaccine', 'Date given', 'Status', 'Lot number', 'Given by'],
    row: (e, o) => [e.name, usDate(e.date), lab(o, 'immunization_status', e.data.status), e.data.lot_number, e.data.administered_by],
    entry: (e, _o, id) => `<substanceAdministration classCode="SBADM" moodCode="EVN" negationInd="${e.data.status === 'declined' ? 'true' : 'false'}">${tpl('2.16.840.1.113883.10.20.22.4.52', '2015-08-01')}${id('vaccine')}${status('completed')}<effectiveTime${ts(e.date) ? ` value="${ts(e.date)}"` : ' nullFlavor="UNK"'}/><consumable><manufacturedProduct classCode="MANU">${tpl('2.16.840.1.113883.10.20.22.4.54', '2014-06-09')}<manufacturedMaterial>${code('code', { code: e.code, system: e.system, text: e.name })}${e.data.lot_number ? `<lotNumberText>${esc(e.data.lot_number)}</lotNumberText>` : ''}</manufacturedMaterial></manufacturedProduct></consumable></substanceAdministration>`,
  },
  procedure: {
    template: [['2.16.840.1.113883.10.20.22.2.7.1', '2014-06-09']], loinc: '47519-4', name: 'History of procedures', title: 'Procedures', head: ['Procedure', 'Date', 'Provider', 'Facility'],
    row: (e) => [e.name, e.data.happened_on ? usDate(e.data.happened_on) : e.data.happened_text, e.data.provider, e.data.facility],
    entry: (e, _o, id) => `<procedure classCode="PROC" moodCode="EVN">${tpl('2.16.840.1.113883.10.20.22.4.14', '2014-06-09')}${id('procedure')}${code('code', { code: e.code, system: e.system, text: e.name })}${status('completed')}<effectiveTime${ts(e.date) ? ` value="${ts(e.date)}"` : ' nullFlavor="UNK"'}/></procedure>`,
  },
  family: {
    template: [['2.16.840.1.113883.10.20.22.2.15', '2015-08-01']], loinc: '10157-6', name: 'History of family member diseases', title: 'Family history', head: ['Condition', 'Relative', 'Age at onset', 'Comments'],
    row: (e, o) => [e.name, lab(o, 'family_relationship', e.data.relationship), e.data.age_at_onset, e.data.detail],
    entry: (e, o, id) => `<organizer classCode="CLUSTER" moodCode="EVN">${tpl('2.16.840.1.113883.10.20.22.4.45', '2015-08-01')}${id('relative')}${status('completed')}<subject><relatedSubject classCode="PRS"><code nullFlavor="OTH"><originalText>${esc(lab(o, 'family_relationship', e.data.relationship))}</originalText></code></relatedSubject></subject>`
      + `<component><observation classCode="OBS" moodCode="EVN">${tpl('2.16.840.1.113883.10.20.22.4.46', '2015-08-01')}${id('condition')}<code code="64572001" codeSystem="${SYSTEMS.snomed.oid}" displayName="Condition"><translation code="75315-2" codeSystem="${SYSTEMS.loinc.oid}" displayName="Condition family member"/></code>${status('completed')}<effectiveTime nullFlavor="UNK"/><value xsi:type="CD" nullFlavor="OTH"><originalText>${esc(e.name)}</originalText></value></observation></component></organizer>`,
  },
  social: {
    template: [['2.16.840.1.113883.10.20.22.2.17', '2015-08-01']], loinc: '29762-2', name: 'Social history', title: 'Social history', head: ['Topic', 'Status', 'Details', 'As of'],
    row: (e, o) => [e.name, lab(o, 'social_history_status', e.data.status), e.data.detail, usDate(e.date)],
    entry: (e, o, id) => `<observation classCode="OBS" moodCode="EVN">${tpl('2.16.840.1.113883.10.20.22.4.38', '2015-08-01')}${id('social')}<code nullFlavor="OTH"><originalText>${esc(e.name)}</originalText></code>${status('completed')}<effectiveTime>${time('low', ts(e.date))}</effectiveTime><value xsi:type="ST">${esc([lab(o, 'social_history_status', e.data.status), e.data.detail].filter(Boolean).join('. '))}</value></observation>`,
  },
  goal: {
    template: [['2.16.840.1.113883.10.20.22.2.60']], loinc: '61146-7', name: 'Goals', title: 'Goals', head: ['Goal', 'Problem', 'Status', 'Target date'],
    row: (e, o) => [e.name, e.data.problem, lab(o, 'goal_status', e.data.status), usDate(e.data.target_date)],
    entry: (e, _o, id) => `<observation classCode="OBS" moodCode="GOL">${tpl('2.16.840.1.113883.10.20.22.4.121')}${id('goal')}<code nullFlavor="OTH"><originalText>${esc(e.name)}</originalText></code>${status('active')}<effectiveTime>${time('low', ts(e.date))}${e.data.target_date ? time('high', ts(String(e.data.target_date))) : ''}</effectiveTime><value xsi:type="ST">${esc(e.name)}</value></observation>`,
  },
  team: {
    template: [['2.16.840.1.113883.10.20.22.2.500', '2019-07-01']], loinc: '85847-2', name: 'Patient care team information', title: 'Care team', head: ['Name', 'Role', 'Organization', 'Phone'],
    row: (e, o) => [e.name, lab(o, 'care_team_role', e.data.role), e.data.organization_name, e.data.phone],
    entry: (e, o, id) => {
      const who = `<assignedEntity>${e.data.npi ? `<id root="2.16.840.1.113883.4.6" extension="${esc(e.data.npi)}"/>` : '<id nullFlavor="NI"/>'}${e.data.phone ? `<telecom use="WP" value="tel:${esc(e.data.phone)}"/>` : ''}<assignedPerson><name>${esc(e.name)}</name></assignedPerson>${e.data.organization_name ? `<representedOrganization><name>${esc(e.data.organization_name)}</name></representedOrganization>` : ''}</assignedEntity>`;
      return `<organizer classCode="CLUSTER" moodCode="EVN">${tpl('2.16.840.1.113883.10.20.22.4.500', '2019-07-01')}${id('team')}${loinc('code', '86744-0', 'Care team')}${status('active')}<effectiveTime>${time('low', ts(e.date))}</effectiveTime><component><act classCode="PCPR" moodCode="EVN">${tpl('2.16.840.1.113883.10.20.22.4.500.1', '2019-07-01')}${id('teammember')}${loinc('code', '85847-2', 'Patient care team information')}${status('active')}<effectiveTime>${time('low', ts(e.date))}</effectiveTime>`
        + `<performer typeCode="PRF"><sdtc:functionCode nullFlavor="OTH"><originalText>${esc(lab(o, 'care_team_role', e.data.role))}</originalText></sdtc:functionCode>${who}</performer></act></component></organizer>`;
    },
  },
  visit: {
    template: [['2.16.840.1.113883.10.20.22.2.22.1', '2015-08-01']], loinc: '46240-8', name: 'History of encounters', title: 'Visits', head: ['Visit', 'Date', 'Seen by'],
    row: (e) => [e.name, usDate(e.date), e.data.provider],
    entry: (e, _o, id) => `<encounter classCode="ENC" moodCode="EVN">${tpl('2.16.840.1.113883.10.20.22.4.49', '2015-08-01')}${id('visit')}<code nullFlavor="OTH"><originalText>${esc(e.name)}</originalText></code><effectiveTime${ts(e.date) ? ` value="${ts(e.date)}"` : ' nullFlavor="UNK"'}/>${e.data.provider ? `<performer><assignedEntity><id nullFlavor="NI"/><assignedPerson><name>${esc(e.data.provider)}</name></assignedPerson></assignedEntity></performer>` : ''}</encounter>`,
  },
};
/** The sections every CCD must hold, then the ones written only when there is something to say. */
const ORDER: Array<[Kind, boolean]> = [['allergy', true], ['medication', true], ['problem', true], ['result', true], ['vital', true], ['immunization', false], ['procedure', false], ['family', false], ['social', false], ['goal', false], ['team', false], ['visit', false]];

function section(kind: Kind, entries: Entry[], o: CcdaOptions, chosen: boolean): string {
  const s = SECTIONS[kind]!; const open = (nil: string) => `<component><section${nil}>${s.template.map(([r, e]) => tpl(r, e)).join('')}${loinc('code', s.loinc, s.name)}<title>${s.title}</title>`;
  if (!entries.length) return `${open(' nullFlavor="NI"')}<text>${chosen ? 'No entries in this summary.' : 'Not included in this summary.'}</text></section></component>`;
  const cell = (tag: string, v: unknown) => `<${tag}>${esc(v)}</${tag}>`;
  const table = `<table border="1" width="100%"><thead><tr>${s.head.map((h) => cell('th', h)).join('')}</tr></thead><tbody>${entries.map((e) => `<tr>${s.row(e, o).map((v) => cell('td', v)).join('')}</tr>`).join('')}</tbody></table>`;
  const body = entries.map((e, i) => `<entry typeCode="DRIV">${s.entry(e, o, (part) => `<id root="${o.sender.id}" extension="${esc(`${e.id ?? `${o.documentId}-${kind}-${i}`}.${part}`)}"/>`)}</entry>`).join('');
  return `${open('')}<text>${table}</text>${body}</section></component>`;
}

const SEX = { F: 'Female', M: 'Male', U: 'Undifferentiated' } as const;
function socialHistory(sex: 'F' | 'M' | 'U' | null, o: CcdaOptions): string {
  const head = `${tpl('2.16.840.1.113883.10.20.22.2.17', '2015-08-01')}${loinc('code', '29762-2', 'Social history')}<title>Social history</title>`;
  if (sex !== 'F' && sex !== 'M') return `<component><section nullFlavor="NI">${head}<text>No entries in this summary.</text></section></component>`;
  return `<component><section>${head}<text>Birth sex: ${SEX[sex]}</text><entry><observation classCode="OBS" moodCode="EVN">${tpl('2.16.840.1.113883.10.20.22.4.200', '2016-06-01')}${loinc('code', '76689-9', 'Sex assigned at birth')}${status('completed')}<effectiveTime value="${stamp(o.at)}"/><value xsi:type="CD" code="${sex}" codeSystem="2.16.840.1.113883.5.1" codeSystemName="AdministrativeGender" displayName="${SEX[sex]}"/></observation></entry></section></component>`;
}

export function writeCcda(summary: Summary, chosen: Set<Kind>, o: CcdaOptions): string {
  const p = summary.person!; const at = stamp(o.at);
  const addr = (a: { line1?: string | null; line2?: string | null; city?: string | null; state?: string | null; zip?: string | null } | null | undefined, use = '') => (a && (a.line1 || a.city) ? `<addr${use}>${a.line1 ? `<streetAddressLine>${esc(a.line1)}</streetAddressLine>` : ''}${a.line2 ? `<streetAddressLine>${esc(a.line2)}</streetAddressLine>` : ''}${a.city ? `<city>${esc(a.city)}</city>` : ''}${a.state ? `<state>${esc(a.state)}</state>` : ''}${a.zip ? `<postalCode>${esc(a.zip)}</postalCode>` : ''}<country>US</country></addr>` : '<addr nullFlavor="NI"/>');
  const tel = (v: string | null | undefined, use = '') => (v ? `<telecom${use} value="${v.includes('@') ? 'mailto' : 'tel'}:${esc(v)}"/>` : '');
  const orgId = o.sender.npi ? `<id root="2.16.840.1.113883.4.6" extension="${esc(o.sender.npi)}"/>` : `<id root="${o.sender.id}"/>`;
  const org = (tag: string) => `<${tag}>${orgId}<name>${esc(o.sender.name)}</name>${tel(o.sender.phone, ' use="WP"') || '<telecom nullFlavor="NI"/>'}${addr(o.sender.address, ' use="WP"')}</${tag}>`;
  const race = (p.race ?? []).map((r) => RACE_OUT[r]).filter(Boolean); const eth = ETHNICITY_OUT[p.ethnicity ?? '']; const lang = LANGUAGE_OUT[p.language ?? ''];
  const cdc = (tag: string, v: { code: string; label: string } | undefined) => (v ? `<${tag} code="${v.code}" codeSystem="2.16.840.1.113883.6.238" codeSystemName="Race &amp; Ethnicity - CDC" displayName="${esc(v.label)}"/>` : `<${tag} nullFlavor="UNK"/>`);
  // Plain text without entries: every receiving system shows it, and none tries to file it.
  const notice = summary.notice ? `<component><section><title>Notice to the recipient</title><text>${summary.notice.split('\n').filter(Boolean).map((l) => `<paragraph>${esc(l)}</paragraph>`).join('')}</text></section></component>` : '';
  const corrections = summary.corrections ? `<component><section><title>Corrections of these records</title><text>${summary.corrections.replace(/^#+ /gm, '').split('\n').filter(Boolean).map((l) => `<paragraph>${esc(l)}</paragraph>`).join('')}</text></section></component>` : '';
  const body = notice + ORDER.map(([kind, always]) => { const list = summary.entries.filter((e) => e.kind === kind); return always || list.length ? section(kind, list, o, chosen.has(kind)) : ''; }).join('') + socialHistory(p.sex, o) + corrections;
  return `<?xml version="1.0" encoding="UTF-8"?>\n<ClinicalDocument xmlns="urn:hl7-org:v3" xmlns:xsi="http://www.w3.org/2001/XMLSchema-instance" xmlns:sdtc="urn:hl7-org:sdtc"><realmCode code="US"/><typeId root="2.16.840.1.113883.1.3" extension="POCD_HD000040"/>${tpl('2.16.840.1.113883.10.20.22.1.1', '2015-08-01')}${tpl('2.16.840.1.113883.10.20.22.1.2', '2015-08-01')}`
    + `<id root="${o.documentId}"/>${loinc('code', '34133-9', 'Summarization of Episode Note')}<title>${esc(summary.title)}</title><effectiveTime value="${at}"/><confidentialityCode code="${summary.entries.some((e) => e.sensitive || !['general_medical', undefined].includes(e.category)) ? 'R' : 'N'}" codeSystem="2.16.840.1.113883.5.25"/><languageCode code="en-US"/><setId root="${o.documentId}"/><versionNumber value="1"/>`
    + `<recordTarget><patientRole>${p.ids.map((i) => `<id root="${o.sender.id}" extension="${esc(i.value)}"${i.kind === 'medi_cal' ? ' assigningAuthorityName="Medi-Cal"' : ''}/>`).join('') || '<id nullFlavor="NI"/>'}${addr(p.address, ' use="HP"')}${tel(p.phone, ' use="HP"') || '<telecom nullFlavor="NI"/>'}${tel(p.email)}<patient><name use="L"><given>${esc(p.first_name)}</given>${p.middle_name ? `<given>${esc(p.middle_name)}</given>` : ''}<family>${esc(p.last_name)}</family></name>`
    + `${p.sex ? `<administrativeGenderCode code="${p.sex === 'U' ? 'UN' : p.sex}" codeSystem="2.16.840.1.113883.5.1" displayName="${SEX[p.sex]}"/>` : '<administrativeGenderCode nullFlavor="UNK"/>'}${time('birthTime', ts(p.date_of_birth))}${cdc('raceCode', race[0])}${race.slice(1).map((r) => cdc('sdtc:raceCode', r)).join('')}${cdc('ethnicGroupCode', eth)}${lang ? `<languageCommunication><languageCode code="${lang}"/><preferenceInd value="true"/></languageCommunication>` : ''}</patient></patientRole></recordTarget>`
    + `<author><time value="${at}"/><assignedAuthor><id nullFlavor="NI"/>${addr(o.sender.address, ' use="WP"')}${tel(o.sender.phone, ' use="WP"') || '<telecom nullFlavor="NI"/>'}${o.author ? `<assignedPerson><name>${esc(o.author.name)}</name></assignedPerson>` : '<assignedAuthoringDevice><manufacturerModelName>SupportSync</manufacturerModelName><softwareName>SupportSync</softwareName></assignedAuthoringDevice>'}${org('representedOrganization')}</assignedAuthor></author>`
    + `<custodian><assignedCustodian>${org('representedCustodianOrganization')}</assignedCustodian></custodian><documentationOf><serviceEvent classCode="PCPR"><effectiveTime>${time('low', ts(o.from))}${time('high', ts(o.to))}</effectiveTime></serviceEvent></documentationOf>`
    + `<component><structuredBody>${body}</structuredBody></component></ClinicalDocument>\n`;
}
