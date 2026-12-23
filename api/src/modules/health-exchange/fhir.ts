// The chart in FHIR R4, following the US Core profiles, in both directions. Going out it is used by the download, the
// member's app and connected apps; coming in it reads bundles that hospitals, plans and other apps hand over.
import { badRequest } from '../../lib/errors.js';
import type { Sender } from './ccda-write.js';
import { identifier, roleOf, type Zoned } from './ccda-read.js';
import { ETHNICITY_OUT, FLAG_OUT, LANGUAGE_OUT, RACE_OUT, ROUTE_OUT, SYSTEMS, VITALS_OUT, flagOf, routeOf, severityOf, systemByUri, toDate, toMoment, vitalOf, words, type CodeSystem, type Entry, type Person, type Summary } from './model.js';
import { securityLabels } from './sensitivity.js';

export type Resource = { resourceType: string; id?: string; [key: string]: unknown };
type Any = Record<string, any>; // eslint-disable-line @typescript-eslint/no-explicit-any
const CORE = 'http://hl7.org/fhir/us/core/StructureDefinition/'; const HL7 = 'http://terminology.hl7.org/CodeSystem/';
const drop = <T extends Any>(o: T): T => { for (const k of Object.keys(o)) { const v = o[k]; if (v === undefined || v === null || v === '' || (Array.isArray(v) && !v.length)) delete (o as Any)[k]; } return o; };
const coding = (system: string, code: string, display?: string) => ({ coding: [drop({ system, code, display })], ...(display ? { text: display } : {}) });
const concept = (e: Pick<Entry, 'code' | 'system' | 'name'>) => (e.code && e.system && e.system !== 'other' ? { coding: [{ system: SYSTEMS[e.system].uri, code: e.code, display: e.name }], text: e.name } : { text: e.name });

// ---------- Out ----------

export interface OutOptions { base: string; memberId: string; sender: Sender; labels: (list: string, value: unknown) => string; at: Date; /** Notice that goes with substance use treatment records (42 CFR 2.32). */ notice?: string; /** Corrections of these records that go along with them. */ corrections?: string }
/** The standard labels for these records: under 42 CFR Part 2, not to be passed on without consent. */
const PART2_LABELS = [{ system: `http://terminology.hl7.org/CodeSystem/v3-ActCode`, code: '42CFRPart2', display: '42 CFR Part 2' }, { system: 'http://terminology.hl7.org/CodeSystem/v3-ActCode', code: 'NORDSCLCD', display: 'No redisclosure without consent directive' }];
export const labelPart2 = (r: Resource, notice: string | undefined): Resource => (notice ? { ...r, meta: { ...(r.meta as Any | undefined), security: PART2_LABELS } } : r);
const PROFILE: Record<string, string> = { problem: 'us-core-condition-problems-health-concerns', medication: 'us-core-medicationrequest', allergy: 'us-core-allergyintolerance', immunization: 'us-core-immunization', result: 'us-core-observation-lab', goal: 'us-core-goal', team: 'us-core-careteam', visit: 'us-core-encounter', procedure: 'us-core-procedure' };
/** Which kinds of entry answer a search for a resource type. */
export const KINDS_OF: Record<string, Entry['kind'][]> = { Condition: ['problem'], MedicationRequest: ['medication'], AllergyIntolerance: ['allergy'], Immunization: ['immunization'], Observation: ['result', 'vital', 'social'], Procedure: ['procedure'], FamilyMemberHistory: ['family'], DiagnosticReport: ['result'], Goal: ['goal'], CarePlan: ['goal'], CareTeam: ['team'], Encounter: ['visit'] };

export function patientOut(p: Person, o: OutOptions): Resource {
  const race = (p.race ?? []).map((r) => RACE_OUT[r]).filter((x) => x !== undefined); const eth = ETHNICITY_OUT[p.ethnicity ?? '']; const omb = 'urn:oid:2.16.840.1.113883.6.238';
  const box = (url: string, list: Array<{ code: string; label: string }>) => ({ url: `${CORE}${url}`, extension: [...list.map((v) => ({ url: 'ombCategory', valueCoding: { system: omb, code: v.code, display: v.label } })), { url: 'text', valueString: list.map((v) => v.label).join(', ') }] });
  return drop({ resourceType: 'Patient', id: o.memberId, meta: { profile: [`${CORE}us-core-patient`] },
    extension: [...(race.length ? [box('us-core-race', race)] : []), ...(eth ? [box('us-core-ethnicity', [eth])] : []), ...(p.sex && p.sex !== 'U' ? [{ url: `${CORE}us-core-birthsex`, valueCode: p.sex }] : [])],
    identifier: p.ids.map((i) => (i.kind === 'record' ? { use: 'usual', type: coding(`${HL7}v2-0203`, 'MR', 'Medical record number'), system: `${o.base}/member-number`, value: i.value } : { type: i.kind === 'medi_cal' ? coding(`${HL7}v2-0203`, 'MA', 'Medi-Cal ID') : { text: i.kind }, system: `${o.base}/${i.kind.replace('_', '-')}-id`, value: i.value })),
    active: true, name: [drop({ use: 'official', family: p.last_name, given: [p.first_name, p.middle_name].filter(Boolean) })], telecom: [...(p.phone ? [{ system: 'phone', value: p.phone }] : []), ...(p.email ? [{ system: 'email', value: p.email }] : [])],
    gender: p.sex === 'F' ? 'female' : p.sex === 'M' ? 'male' : p.sex ? 'other' : 'unknown', birthDate: p.date_of_birth, address: p.address ? [drop({ line: [p.address.line1, p.address.line2].filter(Boolean), city: p.address.city, state: p.address.state, postalCode: p.address.zip })] : [],
    communication: LANGUAGE_OUT[p.language ?? ''] ? [{ language: coding('urn:ietf:bcp:47', LANGUAGE_OUT[p.language!]!), preferred: true }] : [] }) as Resource;
}
export const organizationOut = (o: OutOptions): Resource => drop({ resourceType: 'Organization', id: o.sender.id, meta: { profile: [`${CORE}us-core-organization`] }, identifier: o.sender.npi ? [{ system: 'http://hl7.org/fhir/sid/us-npi', value: o.sender.npi }] : [], active: true, name: o.sender.name, telecom: o.sender.phone ? [{ system: 'phone', value: o.sender.phone }] : [], address: o.sender.address.line1 || o.sender.address.city ? [drop({ line: [o.sender.address.line1].filter(Boolean), city: o.sender.address.city, state: o.sender.address.state, postalCode: o.sender.address.zip })] : [] }) as Resource;

/** One chart entry as the resources it stands for. */
export function entryOut(e: Entry, o: OutOptions): Resource[] {
  const d = e.data as Any; const subject = { reference: `Patient/${o.memberId}` }; const tags = securityLabels(e);
  const res = (resourceType: string, body: Any, profile = PROFILE[e.kind], id = e.id!): Resource => drop({ resourceType, id, meta: drop({ profile: profile ? [`${CORE}${profile}`] : [], security: tags }), ...body }) as Resource;
  switch (e.kind) {
    case 'problem': return [res('Condition', { clinicalStatus: coding(`${HL7}condition-clinical`, d.status === 'active' ? 'active' : 'resolved'), verificationStatus: coding(`${HL7}condition-ver-status`, 'confirmed'), category: [coding(`${HL7}condition-category`, 'problem-list-item', 'Problem List Item')], code: concept(e), subject, onsetDateTime: d.onset_date, abatementDateTime: d.resolved_date })];
    case 'medication': {
      const route = ROUTE_OUT[String(d.route)]; const text = [d.dose, d.route ? o.labels('med_route', d.route) : null, d.frequency, d.as_needed ? 'as needed' : null].filter(Boolean).join(', ');
      return [res('MedicationRequest', { status: d.status === 'active' ? 'active' : d.status === 'on_hold' ? 'on-hold' : 'stopped', intent: 'plan', reportedBoolean: true, medicationCodeableConcept: concept(e), subject, authoredOn: d.start_date, requester: { display: d.prescriber || 'Not recorded' }, reasonCode: d.indication ? [{ text: d.indication }] : [], dosageInstruction: text ? [drop({ text, asNeededBoolean: d.as_needed ? true : undefined, route: route ? coding('http://ncicb.nci.nih.gov/xml/owl/EVS/Thesaurus.owl', route.code, route.label) : undefined })] : [] })];
    }
    case 'allergy': return [res('AllergyIntolerance', { clinicalStatus: coding(`${HL7}allergyintolerance-clinical`, d.status === 'inactive' ? 'inactive' : 'active'), verificationStatus: coding(`${HL7}allergyintolerance-verification`, 'confirmed'), category: ({ medication: ['medication'], food: ['food'], environmental: ['environment'] } as Record<string, string[]>)[d.type] ?? [], code: d.no_known_allergies ? coding(SYSTEMS.snomed.uri, '716186003', 'No known allergy') : concept(e), patient: subject, onsetDateTime: d.onset_date,
      reaction: d.reaction ? [drop({ manifestation: [{ text: d.reaction }], severity: ({ mild: 'mild', moderate: 'moderate', severe: 'severe', life_threatening: 'severe' } as Record<string, string>)[d.severity] })] : [] })];
    case 'immunization': return [res('Immunization', { status: d.status === 'declined' ? 'not-done' : 'completed', statusReason: d.status === 'declined' ? { text: 'Declined' } : undefined, vaccineCode: concept(e), patient: subject, ...(d.given_on ? { occurrenceDateTime: d.given_on } : { occurrenceString: 'Unknown' }), primarySource: d.status === 'given', lotNumber: d.lot_number, performer: d.administered_by ? [{ actor: { display: d.administered_by } }] : [] })];
    case 'result': {
      const raw = String(d.value ?? '').trim(); const flag = FLAG_OUT[String(d.flag)]; const status = d.result_status === 'preliminary' ? 'preliminary' : d.result_status === 'corrected' ? 'corrected' : 'final'; const category = [coding(`${HL7}observation-category`, 'laboratory', 'Laboratory')];
      const value = /^-?\d+(\.\d+)?$/.test(raw) ? { valueQuantity: drop({ value: Number(raw), unit: d.unit }) } : { valueString: raw };
      return [res('Observation', { status, category, code: concept(e), subject, effectiveDateTime: d.collected_on ?? d.resulted_on, issued: undefined, ...value, interpretation: flag ? [coding(`${HL7}v3-ObservationInterpretation`, flag.code, flag.label)] : [], referenceRange: d.reference_range ? [{ text: d.reference_range }] : [], performer: d.lab_name ? [{ display: d.lab_name }] : [] }),
        res('DiagnosticReport', { status, category: [coding(`${HL7}v2-0074`, 'LAB', 'Laboratory')], code: concept(e), subject, effectiveDateTime: d.collected_on ?? d.resulted_on, performer: d.lab_name ? [{ display: d.lab_name }] : [], result: [{ reference: `Observation/${e.id}` }] }, 'us-core-diagnosticreport-lab', `${e.id}-report`)];
    }
    case 'vital': {
      const category = [coding(`${HL7}observation-category`, 'vital-signs', 'Vital Signs')]; const has = (f: string) => d[f] !== null && d[f] !== undefined && d[f] !== ''; const q = (v: (typeof VITALS_OUT)[number]) => ({ value: Number(d[v.field]), unit: v.unit, system: 'http://unitsofmeasure.org', code: v.unit });
      const one = (v: (typeof VITALS_OUT)[number]) => res('Observation', { status: 'final', category, code: coding(SYSTEMS.loinc.uri, v.loinc, v.name), subject, effectiveDateTime: d.taken_at, valueQuantity: q(v) }, 'us-core-vital-signs', `${e.id}-${v.field.replace(/_/g, '-')}`);
      const pressure = VITALS_OUT.filter((v) => ['systolic', 'diastolic'].includes(v.field) && has(v.field));
      return [...(pressure.length ? [res('Observation', { status: 'final', category, code: coding(SYSTEMS.loinc.uri, '85354-9', 'Blood pressure panel'), subject, effectiveDateTime: d.taken_at, component: pressure.map((v) => ({ code: coding(SYSTEMS.loinc.uri, v.loinc, v.name), valueQuantity: q(v) })) }, 'us-core-blood-pressure', `${e.id}-bp`)] : []), ...VITALS_OUT.filter((v) => !['systolic', 'diastolic'].includes(v.field) && has(v.field)).map(one)];
    }
    case 'goal': return [res('Goal', { lifecycleStatus: ({ not_started: 'planned', on_hold: 'on-hold', met: 'completed', not_met: 'completed', discontinued: 'cancelled' } as Record<string, string>)[d.status] ?? 'active', description: { text: e.name }, subject, startDate: e.date, target: d.target_date ? [{ dueDate: d.target_date }] : [] })];
    case 'visit': return [res('Encounter', { status: 'finished', class: { system: `${HL7}v3-ActCode`, code: d.contact_method === 'video' || d.contact_method === 'phone' ? 'VR' : 'AMB' }, type: [{ text: e.name }], subject, period: e.date ? { start: e.date, end: e.date } : undefined, participant: d.provider ? [{ individual: { display: d.provider } }] : [], serviceProvider: { reference: `Organization/${o.sender.id}` } })];
    case 'procedure': return [res('Procedure', { status: 'completed', code: concept(e), subject, ...(d.happened_on ? { performedDateTime: d.happened_on } : d.happened_text ? { performedString: d.happened_text } : {}), performer: d.provider ? [{ actor: { display: d.provider } }] : [], location: d.facility ? { display: d.facility } : undefined, note: d.detail ? [{ text: d.detail }] : [] })];
    case 'family': return [res('FamilyMemberHistory', { status: 'completed', patient: subject, relationship: { text: o.labels('family_relationship', d.relationship) || 'Relative' }, deceasedBoolean: typeof d.deceased === 'boolean' ? d.deceased : undefined, condition: [drop({ code: concept(e), onsetAge: d.age_at_onset === null || d.age_at_onset === undefined ? undefined : { value: Number(d.age_at_onset), unit: 'years', system: 'http://unitsofmeasure.org', code: 'a' }, note: d.detail ? [{ text: d.detail }] : [] })] })];
    case 'social': return [res('Observation', { status: 'final', category: [coding(`${HL7}observation-category`, 'social-history', 'Social History')], code: { text: e.name }, subject, effectiveDateTime: d.happened_on, valueString: words(d.status ? `${o.labels('social_history_status', d.status)}.` : null, d.detail) || 'Recorded' })];
    default: return [];
  }
}
/** Everything in a summary. The care team and the care plan are one resource each, made of all their entries. */
export function resourcesOf(summary: Summary, o: OutOptions): Resource[] {
  const subject = { reference: `Patient/${o.memberId}` }; const of = (k: Entry['kind']) => summary.entries.filter((e) => e.kind === k); const team = of('team'); const goals = of('goal');
  return [patientOut(summary.person!, o), organizationOut(o), ...summary.entries.flatMap((e) => entryOut(e, o)),
    ...(team.length ? [drop({ resourceType: 'CareTeam', id: `${o.memberId}-team`, meta: { profile: [`${CORE}us-core-careteam`] }, status: 'active', subject, participant: team.map((e) => ({ role: [{ text: o.labels('care_team_role', e.data.role) || 'Care team member' }], member: { display: words(e.name, e.data.organization_name ? `(${e.data.organization_name})` : '') } })) }) as Resource] : []),
    ...(goals.length ? [{ resourceType: 'CarePlan', id: `${o.memberId}-plan`, meta: { profile: [`${CORE}us-core-careplan`] }, status: 'active', intent: 'plan', category: [coding('http://hl7.org/fhir/us/core/CodeSystem/careplan-category', 'assess-plan')], subject, text: { status: 'generated', div: `<div xmlns="http://www.w3.org/1999/xhtml"><ul>${goals.map((g) => `<li>${g.name.replace(/&/g, '&amp;').replace(/</g, '&lt;')}</li>`).join('')}</ul></div>` }, goal: goals.map((g) => ({ reference: `Goal/${g.id}` })) } as Resource] : []),
  ];
}
export function bundleOf(type: 'collection' | 'searchset', resources: Resource[], o: OutOptions, extra: Any = {}): Resource {
  const entry: Any[] = resources.map((r) => ({ fullUrl: `${o.base}/${r.resourceType}/${r.id}`, resource: r, ...(type === 'searchset' ? { search: { mode: 'match' } } : {}) }));
  if (o.notice) entry.push({ resource: { resourceType: 'OperationOutcome', issue: [{ severity: 'information', code: 'informational', diagnostics: o.notice }] }, ...(type === 'searchset' ? { search: { mode: 'outcome' } } : {}) });
  if (o.corrections) entry.push({ resource: { resourceType: 'OperationOutcome', issue: [{ severity: 'information', code: 'informational', diagnostics: o.corrections }] }, ...(type === 'searchset' ? { search: { mode: 'outcome' } } : {}) });
  return labelPart2({ resourceType: 'Bundle', type, timestamp: o.at.toISOString(), ...extra, entry }, o.notice);
}
export const provenanceOf = (resources: Resource[], o: OutOptions, id: string): Resource => ({ resourceType: 'Provenance', id, meta: { profile: [`${CORE}us-core-provenance`] }, target: resources.map((r) => ({ reference: `${r.resourceType}/${r.id}` })), recorded: o.at.toISOString(), agent: [{ type: coding(`${HL7}provenance-participant-type`, 'transmitter', 'Transmitter'), who: { reference: `Organization/${o.sender.id}`, display: o.sender.name } }] });

// ---------- In ----------

export function readFhir(text: string, zoned: Zoned): Summary {
  let root: Any; try { root = JSON.parse(text) as Any; } catch { throw badRequest('This file is not valid JSON.'); }
  if (!root || typeof root !== 'object' || typeof root.resourceType !== 'string') throw badRequest('This JSON file is not a FHIR record.');
  const list: Any[] = root.resourceType === 'Bundle' ? (Array.isArray(root.entry) ? root.entry : []).map((e: Any) => ({ ...(e?.resource ?? {}), _url: e?.fullUrl })).filter((r: Any) => r.resourceType) : [root];
  if (!list.length) throw badRequest('This FHIR bundle is empty.');
  const warnings: string[] = []; const entries: Entry[] = []; const patients = list.filter((r) => r.resourceType === 'Patient');
  if (patients.length > 1) throw badRequest('This file holds records of more than one person. Ask for one file for each person.');
  const arr = (v: unknown): Any[] => (Array.isArray(v) ? v : v ? [v] : []) as Any[];
  const byRef = (ref: Any | undefined): Any | undefined => (ref?.reference ? list.find((r) => r._url === ref.reference || `${r.resourceType}/${r.id}` === ref.reference || (typeof r._url === 'string' && r._url.endsWith(`/${ref.reference}`))) : undefined);
  const nameOf = (r: Any | undefined): string => { const n = Array.isArray(r?.name) ? r.name.find((x: Any) => x.use === 'official') ?? r.name[0] : r?.name; return typeof n === 'string' ? n : n ? n.text || words(...arr(n.given), n.family) : ''; };
  const who = (ref: Any | undefined): string | null => ref?.display || nameOf(byRef(ref)) || null;
  const coded = (c: Any | undefined, prefer: CodeSystem[]) => { const all = arr(c?.coding).map((x) => ({ code: String(x.code ?? ''), system: systemByUri(x.system), name: String(x.display ?? '') })); const best = prefer.map((s) => all.find((x) => x.system === s)).find(Boolean) ?? all[0]; return { name: String(c?.text || best?.name || all.find((x) => x.name)?.name || '').trim(), code: best?.code || null, system: best?.system ?? null }; };
  const first = (c: unknown) => String(arr((arr(c)[0] as Any)?.coding)[0]?.code ?? ''); const wrong = (r: Any) => r.status === 'entered-in-error' || first(r.verificationStatus) === 'entered-in-error' || first(r.verificationStatus) === 'refuted';
  const add = (e: Entry) => { if (e.name) entries.push({ ...e, name: e.name.slice(0, 250) }); else warnings.push('An entry has no name and was left out. Check the original document.'); };
  const quantity = (q: Any) => `${({ '<': '<', '<=': '≤', '>': '>', '>=': '≥' } as Record<string, string>)[q.comparator] ?? ''}${q.value}`;
  const vitals = new Map<string, Any>(); const unread = new Set<string>(); const quiet = ['Patient', 'Organization', 'Practitioner', 'PractitionerRole', 'Location', 'Provenance', 'Composition', 'Medication', 'DiagnosticReport', 'Device', 'RelatedPerson', 'MessageHeader', 'OperationOutcome'];

  for (const r of list) {
    if (wrong(r)) continue; const id = r.id ?? null;
    switch (r.resourceType) {
      case 'Condition': { const c = coded(r.code, ['icd10', 'snomed']); const on = toDate(r.onsetDateTime ?? r.onsetPeriod?.start ?? r.recordedDate); const off = toDate(r.abatementDateTime ?? r.abatementPeriod?.end); const s = first(r.clinicalStatus); add({ kind: 'problem', id, ...c, date: on, data: { description: c.name, code: c.system === 'icd10' ? c.code : null, status: off || ['resolved', 'inactive', 'remission'].includes(s) ? 'resolved' : 'active', onset_date: toDate(r.onsetDateTime ?? r.onsetPeriod?.start), resolved_date: off } }); break; }
      case 'MedicationRequest': case 'MedicationStatement': {
        const c = coded(r.medicationCodeableConcept ?? byRef(r.medicationReference)?.code, ['rxnorm', 'ndc']); if (!c.name) c.name = r.medicationReference?.display ?? ''; const sig = arr(r.dosageInstruction ?? r.dosage)[0]; const dose = arr(sig?.doseAndRate)[0]?.doseQuantity; const start = toDate(r.authoredOn ?? r.effectivePeriod?.start ?? r.effectiveDateTime); const rep = sig?.timing?.repeat;
        const status = r.status === 'active' || r.status === 'intended' ? 'active' : r.status === 'on-hold' ? 'on_hold' : ['completed', 'stopped', 'cancelled', 'not-taken'].includes(r.status) ? 'stopped' : null; if (!status || r.doNotPerform) break;
        add({ kind: 'medication', id, ...c, date: start, data: { name: c.name, rxnorm_code: c.system === 'rxnorm' ? c.code : null, dose: dose ? words(dose.value, dose.unit ?? dose.code) : null, frequency: sig?.text || coded(sig?.timing?.code, []).name || (rep?.frequency ? `${rep.frequency} time(s) every ${rep.period ?? 1} ${({ h: 'hours', d: 'days', wk: 'weeks', mo: 'months' } as Record<string, string>)[rep.periodUnit] ?? rep.periodUnit ?? ''}`.trim() : null), route: routeOf(coded(sig?.route, []).name), as_needed: sig?.asNeededBoolean || sig?.asNeededCodeableConcept ? true : null, indication: coded(arr(r.reasonCode)[0], ['icd10', 'snomed']).name || null, prescriber: who(r.requester), start_date: start, stop_date: status === 'stopped' ? toDate(r.effectivePeriod?.end) : null, status } }); break;
      }
      case 'AllergyIntolerance': { const c = coded(r.code, ['rxnorm', 'snomed']); const none = ['716186003', '409137002', '428607008', '429625007'].includes(c.code ?? '') || /no known/i.test(c.name); const x = arr(r.reaction)[0]; add({ kind: 'allergy', id, ...c, name: none ? 'No known allergies' : c.name, date: toDate(r.onsetDateTime ?? r.recordedDate), data: { allergen: none ? 'No known allergies' : c.name, no_known_allergies: none || null, type: ({ medication: 'medication', food: 'food', environment: 'environmental' } as Record<string, string>)[arr(r.category)[0] as unknown as string] ?? 'other', reaction: coded(arr(x?.manifestation)[0], ['snomed']).name || null, severity: r.criticality === 'high' && !x?.severity ? 'unknown' : severityOf(x?.severity), status: ['inactive', 'resolved'].includes(first(r.clinicalStatus)) ? 'inactive' : 'active', onset_date: toDate(r.onsetDateTime) } }); break; }
      case 'Immunization': { const c = coded(r.vaccineCode, ['cvx']); const day = toDate(r.occurrenceDateTime); add({ kind: 'immunization', id, ...c, date: day, data: { vaccine: c.name, cvx_code: c.system === 'cvx' ? c.code : null, given_on: day, status: r.status === 'not-done' ? 'declined' : 'given', lot_number: r.lotNumber ?? null, administered_by: who(arr(r.performer)[0]?.actor) } }); break; }
      case 'Observation': {
        const parts = [r, ...arr(r.component)]; const at = r.effectiveDateTime ?? r.effectivePeriod?.start ?? r.issued; const day = toDate(at); const isVital = arr(r.category).some((c) => arr(c.coding).some((x) => x.code === 'vital-signs')); let read = false;
        for (const p of parts) for (const c of arr(p.code?.coding)) { const v = p.valueQuantity && vitalOf(c.code, p.valueQuantity.value, p.valueQuantity.code ?? p.valueQuantity.unit); if (v && at) { vitals.set(String(at), { ...(vitals.get(String(at)) ?? {}), [v.field]: v.value }); read = true; break; } }
        if (read || isVital) break;
        for (const p of arr(r.component).length ? arr(r.component) : [r]) {
          const c = coded(p.code, ['loinc']); const value = p.valueQuantity ? quantity(p.valueQuantity) : p.valueString ?? (p.valueCodeableConcept ? coded(p.valueCodeableConcept, []).name : p.valueInteger ?? (typeof p.valueBoolean === 'boolean' ? (p.valueBoolean ? 'Yes' : 'No') : p.valueRange ? `${p.valueRange.low?.value ?? ''} to ${p.valueRange.high?.value ?? ''}` : null)); if (value === null || value === undefined || value === '') { warnings.push(`${c.name || 'A result'} has no value and was left out.`); continue; }
          const lab = arr(r.category).some((x) => arr(x.coding).some((y) => y.code === 'laboratory')); if (!lab && arr(r.category).length) { entries.push({ kind: 'text', name: c.name || 'Observation', date: day, data: { text: words(value, p.valueQuantity?.unit) } }); continue; }
          const range = arr(p.referenceRange)[0]; add({ kind: 'result', id, ...c, date: day, data: { test_name: c.name, loinc_code: c.system === 'loinc' ? c.code : null, value: String(value), unit: p.valueQuantity?.unit ?? p.valueQuantity?.code ?? null, reference_range: range ? range.text ?? [range.low?.value, range.high?.value].filter((x) => x !== undefined).join(' - ') : null, flag: flagOf(first(p.interpretation)), collected_on: day, resulted_on: toDate(r.issued), lab_name: who(arr(r.performer)[0]), result_status: r.status === 'preliminary' ? 'preliminary' : ['corrected', 'amended'].includes(r.status) ? 'corrected' : 'final' } });
        }
        break;
      }
      case 'Encounter': {
        const cls = r.class?.code ?? ''; const from = toDate(r.period?.start); const to = toDate(r.period?.end); const place = who(r.serviceProvider) ?? who(arr(r.location)[0]?.location); const reason = coded(arr(r.reasonCode)[0], ['icd10', 'snomed']); const stay = ['IMP', 'ACUTE', 'NONAC'].includes(cls) ? 'hospital_admission' : cls === 'EMER' ? 'ed_visit' : null; if (['cancelled', 'planned'].includes(r.status)) break;
        if (stay) entries.push({ kind: 'stay', id, name: words(stay === 'ed_visit' ? 'Emergency department visit' : 'Hospital stay', place ? `at ${place}` : ''), date: from, data: { type: stay, facility: place, admit_date: from, discharge_date: to, reason: reason.name || null, diagnosis_code: reason.system === 'icd10' ? reason.code : null, disposition: coded(r.hospitalization?.dischargeDisposition, []).name || null } });
        else entries.push({ kind: 'visit', id, name: coded(arr(r.type)[0], ['cpt', 'snomed']).name || 'Visit', date: from, data: { provider: who(arr(r.participant)[0]?.individual), location: place, reason: reason.name || null } }); break;
      }
      case 'Procedure': { const c = coded(r.code, ['cpt', 'snomed']); add({ kind: 'procedure', id, ...c, date: toDate(r.performedDateTime ?? r.performedPeriod?.start), data: { name: c.name, code: c.system === 'cpt' ? c.code : null, happened_on: toDate(r.performedDateTime ?? r.performedPeriod?.start), provider: who(arr(r.performer)[0]?.actor) } }); break; }
      case 'Goal': add({ kind: 'goal', id, name: coded(r.description, []).name, date: toDate(r.startDate), data: { goal: coded(r.description, []).name, target_date: toDate(arr(r.target)[0]?.dueDate) } }); break;
      case 'CareTeam': for (const p of arr(r.participant)) { const m = byRef(p.member); const n = who(p.member); if (!n || m?.resourceType === 'Patient' || String(p.member?.reference ?? '').startsWith('Patient/')) continue; const role = coded(arr(p.role)[0], []).name; entries.push({ kind: 'team', name: n, data: { kind: 'outside', name: n, role: roleOf(role), role_text: role || null, organization_name: who(p.onBehalfOf), phone: arr(m?.telecom).find((t) => t.system === 'phone')?.value ?? null, npi: arr(m?.identifier).find((i) => i.system === 'http://hl7.org/fhir/sid/us-npi')?.value ?? null } }); } break;
      case 'CarePlan': { const div = String(r.text?.div ?? '').replace(/<[^>]+>/g, ' ').replace(/\s+/g, ' ').trim(); if (div || r.description) entries.push({ kind: 'text', name: r.title || 'Care plan', date: toDate(r.period?.start), data: { text: r.description || div } }); break; }
      case 'DocumentReference': entries.push({ kind: 'text', name: r.description || coded(r.type, []).name || 'Document', date: toDate(r.date), data: { text: 'A document is attached to the record. Ask the sender for the file if it is needed.' } }); break;
      default: if (!quiet.includes(r.resourceType)) unread.add(r.resourceType);
    }
  }
  for (const [at, data] of vitals) { const m = toMoment(at); if (toDate(at)) entries.push({ kind: 'vital', name: 'Vital signs', date: toDate(at), data: { ...data, taken_at: m ? (m.zoned ? new Date(m.iso).toISOString() : zoned(m.iso)) : zoned(`${toDate(at)}T12:00:00`), time_known: Boolean(m) } }); }
  if (unread.size) warnings.push(`Kept with the original but not read: ${[...unread].join(', ')}.`);
  const p = patients[0]; const legal = p ? arr(p.name).find((n) => n.use === 'official') ?? arr(p.name)[0] : null; const addr = arr(p?.address)[0]; const comp = list.find((r) => r.resourceType === 'Composition');
  return { title: comp?.title || 'Health record', date: toDate(comp?.date ?? root.timestamp ?? root.meta?.lastUpdated), sender: who(comp?.custodian) ?? (nameOf(list.find((r) => r.resourceType === 'Organization')) || null), author: who(arr(comp?.author)[0]), outside_id: root.identifier?.value ?? root.id ?? null,
    person: p ? { first_name: String(arr(legal?.given)[0] ?? ''), middle_name: (arr(legal?.given)[1] as unknown as string) ?? null, last_name: String(legal?.family ?? ''), date_of_birth: toDate(p.birthDate), sex: p.gender === 'female' ? 'F' : p.gender === 'male' ? 'M' : p.gender ? 'U' : null, ids: arr(p.identifier).map((i) => String(i.value ?? '')).filter(Boolean).map(identifier), phone: arr(p.telecom).find((t) => t.system === 'phone')?.value ?? null, email: arr(p.telecom).find((t) => t.system === 'email')?.value ?? null, address: addr ? { line1: (arr(addr.line)[0] as unknown as string) ?? null, line2: (arr(addr.line)[1] as unknown as string) ?? null, city: addr.city ?? null, state: addr.state ?? null, zip: addr.postalCode ?? null } : null } : null,
    entries, warnings: [...new Set(warnings)] };
}
