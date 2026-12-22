// The four formats read into the same summary, and what we write reads back the same. Fictional people only.
import { describe, expect, it, vi } from 'vitest';
// These modules read the settings when loaded; nothing here touches a database.
vi.hoisted(() => { Object.assign(process.env, { DATABASE_URL: process.env.DATABASE_URL ?? 'postgres://localhost/none', BETTER_AUTH_SECRET: 'test-only-secret-0123456789-0123456789', BETTER_AUTH_URL: 'http://localhost:3100', NODE_ENV: 'test' }); });
import { compareEntry, drugOf } from '../../src/modules/health-exchange/compare.js';
import { readCcda, readCcr } from '../../src/modules/health-exchange/ccda-read.js';
import { writeCcda } from '../../src/modules/health-exchange/ccda-write.js';
import { bundleOf, readFhir, resourcesOf } from '../../src/modules/health-exchange/fhir.js';
import { acknowledge, looksLikeHl7, readHl7 } from '../../src/modules/health-exchange/hl7.js';
import type { Entry, Kind, Summary } from '../../src/modules/health-exchange/model.js';
import { zonedFor } from '../../src/modules/health-exchange/receive.js';
import { matches, paramsOf } from '../../src/modules/health-exchange/fhir-api.js';
import { scopesFor, redirectProblem, publicKeysOf } from '../../src/modules/health-exchange/smart.js';

const zoned = zonedFor('America/Los_Angeles'); const at = new Date('2026-12-22T18:00:00Z');
const sender = { id: '11111111-1111-4111-8111-111111111111', name: 'ZZTEST Agency', npi: '1234567893', phone: '(805) 555-0100', address: { line1: '1 Test St', city: 'Santa Maria', state: 'CA', zip: '93454' } };
const e = (kind: Kind, name: string, data: Record<string, unknown>, more: Partial<Entry> = {}): Entry => ({ kind, id: `00000000-0000-4000-8000-${String(Math.abs([...name].reduce((n, c) => n * 31 + c.charCodeAt(0), 7)) % 1e12).padStart(12, '0')}`, name, category: 'general_medical', data, ...more } as Entry);
const chart: Summary = {
  title: 'Health summary', date: '2026-12-22', sender: 'ZZTEST Agency', author: null, outside_id: null, warnings: [],
  person: { first_name: 'Zztest', last_name: 'O’Hara & Sons', middle_name: null, date_of_birth: '1980-02-03', sex: 'F', ids: [{ value: 'M-000001', kind: 'record' }, { value: '91234567A', kind: 'medi_cal' }], phone: '8055550123', email: null, address: { line1: '2 Test Ave', line2: null, city: 'Lompoc', state: 'CA', zip: '93436' }, language: 'spanish', race: [], ethnicity: null },
  entries: [
    e('problem', 'Type 2 diabetes <mellitus>', { description: 'Type 2 diabetes <mellitus>', status: 'active', onset_date: '2020-05-01', resolved_date: null }, { code: 'E11.9', system: 'icd10', date: '2020-05-01' }),
    e('medication', 'Zztestformin 500 mg', { name: 'Zztestformin 500 mg', dose: '1 tablet', route: 'by_mouth', frequency: 'twice a day', status: 'active', start_date: '2024-01-02' }, { date: '2024-01-02' }),
    e('allergy', 'Zztestcillin', { allergen: 'Zztestcillin', type: 'medication', reaction: 'Hives', severity: 'severe', status: 'active', onset_date: null }),
    e('result', 'Hemoglobin A1c', { value: '7.2', unit: '%', reference_range: '4.0-5.6', flag: 'high', result_status: 'final', resulted_on: '2026-11-02', loinc_code: '4548-4' }, { code: '4548-4', system: 'loinc', date: '2026-11-02' }),
    e('vital', 'Vital signs', { systolic: 128, diastolic: 82, weight_lb: 180, taken_at: '2026-11-02T18:00:00.000Z' }, { date: '2026-11-02' }),
    e('immunization', 'Influenza', { vaccine: 'Influenza', status: 'given', given_on: '2026-10-01', cvx_code: '140' }, { code: '140', system: 'cvx', date: '2026-10-01' }),
  ],
};
const all = new Set<Kind>(['problem', 'medication', 'allergy', 'result', 'vital', 'immunization', 'goal', 'team', 'visit']);
const same = (back: Summary) => {
  expect(back.person).toMatchObject({ first_name: 'Zztest', last_name: 'O’Hara & Sons', date_of_birth: '1980-02-03', sex: 'F' }); expect(back.person!.ids.map((i) => i.value)).toEqual(expect.arrayContaining(['91234567A', 'M-000001']));
  const one = (k: Kind) => back.entries.find((x) => x.kind === k)!; expect(one('problem')).toMatchObject({ name: 'Type 2 diabetes <mellitus>', code: 'E11.9', system: 'icd10', data: { status: 'active', onset_date: '2020-05-01' } });
  expect(one('medication').data).toMatchObject({ name: 'Zztestformin 500 mg', route: 'by_mouth', status: 'active' }); expect(one('allergy').data).toMatchObject({ allergen: 'Zztestcillin', reaction: 'Hives', severity: 'severe', status: 'active' });
  expect(one('result').data).toMatchObject({ value: '7.2', unit: '%', flag: 'high', loinc_code: '4548-4' }); expect(one('result').date).toBe('2026-11-02'); expect(one('vital').data).toMatchObject({ systolic: 128, diastolic: 82, weight_lb: 180 }); expect(one('immunization').data).toMatchObject({ status: 'given', given_on: '2026-10-01' });
};

describe('clinical summary formats', () => {
  it('writes a C-CDA that reads back the same, empty sections included', () => {
    const xml = writeCcda(chart, all, { documentId: 'zztest', at, sender, author: null, labels: (_l, v) => String(v ?? ''), from: null, to: '2026-12-22' }); same(readCcda(xml, zoned)); expect(xml).toContain('&lt;mellitus&gt;'); expect(xml).toContain('2.16.840.1.113883.10.20.22.1.2'); expect(xml).toMatch(/nullFlavor="NI"/);
  });
  it('writes a FHIR bundle that reads back the same', () => { const o = { base: 'https://x.test/fhir/zz', memberId: '22222222-2222-4222-8222-222222222222', sender, labels: (_l: string, v: unknown) => String(v ?? ''), at }; const [back] = [readFhir(JSON.stringify(bundleOf('collection', resourcesOf(chart, o), o)), zoned)].flat(); same(back!); });
  it('reads a CCR', () => {
    const s = readCcr(`<ContinuityOfCareRecord xmlns="urn:astm-org:CCR"><Patient><ActorID>a1</ActorID></Patient><Body><Problems><Problem><Description><Text>Asthma</Text><Code><Value>J45.909</Value><CodingSystem>ICD-10</CodingSystem></Code></Description><Status><Text>Active</Text></Status></Problem></Problems></Body><Actors><Actor><ActorObjectID>a1</ActorObjectID><Person><Name><CurrentName><Given>Zztest</Given><Family>Ccr</Family></CurrentName></Name><DateOfBirth><ExactDateTime>1970-01-02</ExactDateTime></DateOfBirth></Person></Actor></Actors></ContinuityOfCareRecord>`, zoned);
    expect(s.person).toMatchObject({ first_name: 'Zztest', last_name: 'Ccr', date_of_birth: '1970-01-02' }); expect(s.entries[0]).toMatchObject({ kind: 'problem', name: 'Asthma', code: 'J45.909' });
  });
  it('does not open entities or outside files in XML', () => {
    const evil = `<?xml version="1.0"?><!DOCTYPE x [<!ENTITY a SYSTEM "file:///etc/passwd">]><ClinicalDocument xmlns="urn:hl7-org:v3"><title>&a;</title></ClinicalDocument>`; let out = ''; try { out = JSON.stringify(readCcda(evil, zoned)); } catch (err) { out = String(err); } expect(out).not.toContain('root:');
  });
});

/** A visit segment with the admission and discharge times in fields 44 and 45. */
const PV1 = Object.assign(Array<string>(46).fill(''), { 0: 'PV1', 1: '1', 2: 'I', 3: '4W^401^1^ZZTEST HOSPITAL', 7: '1234567893^Doctor^Zz', 19: 'V100', 44: '20261218090000', 45: '20261220141500' }).join('|');
const ADT = ['MSH|^~\\&|EPICZZ|ZZTEST HOSPITAL|SS|ZZ|20261220143000||ADT^A03^ADT_A03|MSG0001|P|2.5.1', 'EVN|A03|20261220143000', 'PID|1||91234567A^^^CA^MC||Zztest^Hl7^Q||19800203|F', PV1, 'DG1|1||E11.9^Type 2 diabetes^I10|||A', 'AL1|1|DA|^Zztestcillin|SV|Hives'].join('\r');
describe('HL7 messages', () => {
  it('reads a discharge and answers it', () => {
    expect(looksLikeHl7(ADT)).toBe(true); const [m] = readHl7(ADT, zoned); expect(m).toMatchObject({ control_id: 'MSG0001', type: 'ADT', trigger: 'A03' }); expect(m!.summary.person).toMatchObject({ last_name: 'Zztest', first_name: 'Hl7', date_of_birth: '1980-02-03' });
    const stay = m!.summary.entries.find((x) => x.kind === 'stay')!; expect(stay.data).toMatchObject({ admit_date: '2026-12-18', discharge_date: '2026-12-20' }); expect(m!.summary.entries.map((x) => x.kind)).toEqual(expect.arrayContaining(['stay', 'problem', 'allergy']));
    expect(acknowledge(m!, at, null)).toMatch(/MSA\|AA\|MSG0001/); expect(acknowledge(m!, at, 'No | good')).toMatch(/MSA\|A[ER]\|MSG0001/); expect(acknowledge(m!, at, 'No | good')).not.toContain('No | good');
  });
});

describe('comparing with the chart', () => {
  it('finds the same drug, and what differs', () => {
    expect(drugOf('Zztestformin 500 MG Oral Tablet')).toBe(drugOf('zztestformin 500 mg')); const med = chart.entries[1]!; const row = { id: '1', name: 'Zztestformin 500 mg', dose: '1 tablet', route: 'by_mouth', frequency: 'twice a day', status: 'active', start_date: '2024-01-02' };
    expect(compareEntry(med, [])).toMatchObject({ standing: 'new' }); expect(compareEntry(med, [row]).standing).toBe('same'); const d = compareEntry(med, [{ ...row, dose: '2 tablets' }]); expect(d.standing).toBe('different'); expect(d.differences.map((x) => x.field)).toContain('dose');
  });
});

describe('connected app rules', () => {
  it('gives reading only, and only what the agency allowed', () => {
    expect(scopesFor('member', 'launch/patient patient/*.read offline_access', 'patient/Patient.rs patient/Condition.rs')).toEqual(['launch/patient', 'patient/Patient.rs', 'patient/Condition.rs', 'offline_access']);
    expect(scopesFor('member', 'user/Patient.read system/Patient.read patient/Patient.write patient/Condition.cud', null)).toEqual([]); expect(scopesFor('system', 'system/Patient.rs offline_access', null)).toEqual(['system/Patient.rs']);
  });
  it('refuses unsafe addresses and private keys', () => {
    expect(redirectProblem('https://app.test/cb')).toBeNull(); expect(redirectProblem('http://localhost:3000/cb')).toBeNull(); expect(redirectProblem('zzapp://cb')).toBeNull(); for (const u of ['http://app.test/cb', 'javascript:alert(1)', 'https://a.test/#x', 'nope']) expect(redirectProblem(u)).toBeTruthy(); expect(() => publicKeysOf({ kty: 'RSA', n: 'x', e: 'AQAB', d: 'secret' })).toThrow(/private/);
  });
  it('filters by date prefix, code and status', () => {
    const r = { resourceType: 'Observation', status: 'final', effectiveDateTime: '2026-11-02', code: { coding: [{ system: 'http://loinc.org', code: '4548-4' }] }, category: [{ coding: [{ code: 'laboratory' }] }] }; const ok = (k: string, ...v: string[]) => matches(r, k, v);
    expect(ok('date', 'ge2026-01-01', 'lt2027-01-01')).toBe(true); expect(ok('date', 'gt2026-11-02')).toBe(false); expect(ok('date', '2026-11')).toBe(true); expect(ok('code', 'http://loinc.org|4548-4')).toBe(true); expect(ok('code', 'http://x|4548-4')).toBe(false); expect(ok('code', '1,4548-4')).toBe(true); expect(ok('category', 'vital-signs')).toBe(false); expect(ok('status', 'final')).toBe(true); expect(() => ok('date', 'soon')).toThrow(/not a date/); expect(paramsOf({ a: 1, b: '', c: ['x', 'y'] })).toEqual({ a: ['1'], c: ['x', 'y'] });
  });
});
