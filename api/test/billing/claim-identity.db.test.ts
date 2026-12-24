// What a payer knows the staff by, who is named as the biller, and the values a payer wants in the boxes of its claims. Everybody is fictional.
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import type { Ctx } from '../../src/lib/context.js';
import { numbersOn, rulesForClaim, withBoxes, withIdentity, type BoxRule, type StaffNumbers } from '../../src/modules/billing/claim-identity.js';
import { claimSegments, type ClaimDoc, type InterchangeOptions } from '../../src/modules/billing/edi837.js';
import { cms1500 } from '../../src/modules/billing/forms.js';
import { setupAgency, url } from '../setup/people.js';

/* eslint-disable @typescript-eslint/no-explicit-any */
const NPI = '1234567893'; const AGENCY = '1679576722';
const doc = (over: Partial<ClaimDoc> = {}): ClaimDoc => { const who = { lastName: 'Ortiz', firstName: 'Ana', npi: NPI, taxonomy: '171M00000X' }; const line = (n: number) => ({ lineNumber: n, controlNumber: `L${n}`, serviceLineId: `l${n}`, serviceDate: '2026-11-03', code: 'H0004', modifiers: [], charge: 10, units: 1, placeOfService: '11', pointers: [1], authorizationNumber: null, rendering: who, referring: null, supervising: null }); return { claimNumber: 'C1', frequency: '1', billingProvider: { name: 'ZZTEST Care', npi: AGENCY, taxId: '951234567', taxonomy: '251B00000X', street: '1 A St', city: 'Santa Maria', state: 'CA', zip: '93454' }, subscriber: { memberId: '91234567A', lastName: 'Test', firstName: 'Zz', dob: '1980-01-01', sex: 'F', street: '1 B St', city: 'Santa Maria', state: 'CA', zip: '93454', groupNumber: 'G77' }, payer: { name: 'ZZTEST Plan', payerId: 'P1', filingIndicator: 'CI', responsibility: 'P' }, placeOfService: '11', diagnoses: ['F32.1'], authorizationNumber: 'AUTH9', totalCharge: 20, serviceFrom: '2026-11-03', serviceTo: '2026-11-03', extra: { referralNumber: 'REF55' }, rendering: who, referring: { lastName: 'Reed', firstName: 'Dana', npi: '1093817465' }, lines: [line(1), line(2)], ...over } as unknown as ClaimDoc; };
const options = { senderId: 'S', receiverId: 'R', submitterName: 'ZZTEST', submitterId: 'S', contactPhone: '8055550100', receiverName: 'ZZTEST Plan', interchangeControl: 1, groupControl: 1, firstSetControl: 1, usage: 'T', date: '2026-12-01', time: '0800', batchReference: 'B1' } as unknown as InterchangeOptions;
const rule = (over: Partial<BoxRule>): BoxRule => ({ id: 'r', payer_id: 'p', claim_type: 'professional', payer_order: 'any', box: '17a', source: 'referral', fixed: null, qualifier: 'G2', needed: false, from: '2026-01-01', to: null, ...over });
const box = (d: ClaimDoc, key: string) => cms1500(d).boxes.find((b) => b.box === key)!.value; const print = (d: ClaimDoc) => cms1500(d).print as any;

describe('claim boxes', () => {
  it('puts the referral number in the ID box of the referring provider, on paper and in the file', () => {
    const d = withBoxes(doc(), [rule({})]); expect(box(d, '17a')).toBe('G2 REF55'); expect(print(d).referring).toEqual({ name: 'DANA REED', npi: '1093817465', type: 'G2', id: 'REF55' });
    const s = claimSegments(d, options, '0001'); const at = s.findIndex((x) => x.startsWith('NM1*DN')); expect(s[at + 1]).toBe('REF*G2*REF55'); expect(box(doc(), '17a')).toBeNull();
  });
  it('takes the rule for the payer order before the one for every claim, inside its days', () => {
    const all = [rule({ id: 'any' }), rule({ id: 'second', payer_order: 'S', source: 'fixed', fixed: 'X' }), rule({ id: 'old', box: '19', to: '2026-06-30' })]; const ids = (o: 'P' | 'S') => rulesForClaim(all, 'professional', o, '2026-11-03').map((r) => r.id);
    expect(ids('P')).toEqual(['any']); expect(ids('S')).toEqual(['second']); expect(rulesForClaim(all, 'institutional', 'P', '2026-11-03')).toEqual([]);
  });
  it('fills the other boxes, leaves one empty on purpose, and reports what is missing or too long', () => {
    const d = withBoxes(doc(), [rule({ box: '23', source: 'referral', qualifier: null }), rule({ box: '11', source: 'fixed', fixed: 'NONE', qualifier: null }), rule({ box: '33b', source: 'agency_number', needed: true }), rule({ box: '24J', source: 'authorization', qualifier: '0B' }), rule({ box: '19', source: 'fixed', fixed: 'ZZ note', qualifier: null }), rule({ box: '32b', source: 'nothing' })]);
    expect([box(d, '23'), box(d, '11'), box(d, '33b'), box(d, '19'), print(d).authorization, print(d).groupNumber, print(d).billingId]).toEqual(['REF55', 'NONE', null, 'ZZ note', 'REF55', 'NONE', '']); expect(cms1500(d).lines[0]).toMatchObject({ '24I_id_qualifier': '0B', '24J_rendering_taxonomy': 'AUTH9' });
    expect(d.authorizationNumber).toBe('AUTH9'); expect(d.boxes!.filter((b) => b.problem)).toMatchObject([{ box: '33b', problem: 'empty' }]); expect(claimSegments(d, options, '0001')).toEqual(expect.arrayContaining(['REF*0B*AUTH9', 'NTE*ADD*ZZ NOTE'].map((x) => (x.startsWith('NTE') ? expect.stringMatching(/^NTE\*ADD\*zz note$/i) : x))));
    expect(withBoxes(doc({ authorizationNumber: 'A'.repeat(12) }), [rule({ box: '24J', source: 'authorization' })]).boxes).toMatchObject([{ problem: 'long' }]); expect(cms1500(withBoxes(doc(), [rule({ box: '24J', source: 'nothing' })])).lines[0]).toMatchObject({ '24I_id_qualifier': '', '24J_rendering_taxonomy': '', '24J_rendering_npi': NPI });
  });
});
describe('numbers of the staff', () => {
  const e = (over: Partial<StaffNumbers>): StaffNumbers => ({ user_id: 'u', site_id: null, from: '2026-01-01', to: null, number: '1', id_type: 'G2', taxonomy: null, assignment: null, billing_provider_id: null, own_eligibility: false, ...over });
  it('takes the enrollment of the site and the day, and never that of another site', () => {
    const all = [e({ number: 'all' }), e({ number: 'here', site_id: 's1' }), e({ number: 'next', from: '2027-01-01' })]; expect(numbersOn(all, 'u', 's1', '2026-11-03')?.number).toBe('here'); expect(numbersOn(all, 'u', 's2', '2026-11-03')?.number).toBe('all'); expect(numbersOn([all[1]!], 'u', null, '2026-11-03')).toBeNull(); expect(numbersOn(all, 'v', null, '2026-11-03')).toBeNull();
  });
});

describe.skipIf(!url)('a claim with the numbers of its payer', () => {
  let at: Awaited<ReturnType<typeof setupAgency>>; let admin: Ctx; let cm: Ctx; let payer: any; const make = (object: string, v: Record<string, unknown>) => at.engine.createRecord(admin, object, v, { system: true });
  beforeAll(async () => {
    at = await setupAgency('Claim Identity'); await Promise.all([import('../../src/modules/billing/claims.js'), import('../../src/modules/workforce/service.js')]); admin = await at.person('Avery Quill', 'agency_admin'); cm = await at.person('Ana Ortiz', 'care_manager');
    await at.db.query(`update o_staff_profile set npi = $3 where agency_id = $1 and user_id = $2`, [at.agency.id, cm.user.id, NPI]); payer = await make('payer', { name: 'ZZTEST Plan', type: 'commercial' });
  }, 240_000);
  afterAll(async () => { await at?.db.pool.end().catch(() => undefined); });
  const claim = () => ({ payer_id: payer.id, service_from: '2026-11-03' }); const enroll = (v: Record<string, unknown> = {}) => at.engine.createRecord(admin, 'payer_enrollment', { kind: 'individual', user_id: cm.user.id, payer_id: payer.id, status: 'approved', effective_date: '2026-01-01', provider_number: 'PLN-7', on_claims: true, ...v });

  it('names the person by the number, taxonomy and assignment of the enrollment in effect', async () => {
    expect(await withIdentity(admin, doc(), claim(), null, [])).toMatchObject({ rendering: { taxonomy: '171M00000X' } }); const e = await enroll({ claim_taxonomy: '104100000x', accept_assignment: 'C', status: 'submitted' }); expect((await withIdentity(admin, doc(), claim(), null, [])).rendering!.secondary).toBeUndefined();
    await at.engine.updateRecord(admin, 'payer_enrollment', e.id, { status: 'approved' }); const d = await withIdentity(admin, doc(), claim(), null, []); expect(d).toMatchObject({ assignment: 'C', rendering: { taxonomy: '104100000X', secondary: { type: 'G2', value: 'PLN-7' } } }); expect(cms1500(d).boxes.find((b) => b.box === '27')!.value).toBe('No');
    const s = claimSegments(d, options, '0001'); expect(s[s.findIndex((x) => x.startsWith('NM1*82')) + 2]).toBe('REF*G2*PLN-7'); expect(s.find((x) => x.startsWith('CLM'))).toContain('*Y*C*Y*Y');
    await at.engine.updateRecord(admin, 'payer_enrollment', e.id, { end_date: '2026-10-31' }); expect((await withIdentity(admin, doc(), claim(), null, [])).rendering!.secondary).toBeUndefined();
  });
  it('bills under the provider that the enrollment names, and names a person who bills alone once', async () => {
    const { providerFor } = await import('../../src/modules/billing/payer-rules.js'); const { ownBiller, eligibilityAsker } = await import('../../src/modules/billing/claim-identity.js'); const line = { payer_id: payer.id, rendering_user_id: cm.user.id, site_id: null };
    await make('billing_provider', { legal_name: 'ZZTEST Care', npi: AGENCY, is_default: true, change_source: 'ZZTEST' }); const own = await make('billing_provider', { legal_name: 'Ana Ortiz', npi: NPI, is_person: true, change_source: 'ZZTEST' }); const e = await enroll({ billing_provider_id: own.id, eligibility_npi: 'own' });
    expect(await ownBiller(admin, line, '2026-11-03')).toBe(own.id); const { provider } = await providerFor(admin, null, '2026-11-03', line); expect(provider!.id).toBe(own.id); expect((await providerFor(admin, null, '2026-11-03')).provider!.legal_name).toBe('ZZTEST Care');
    const base = doc(); const d = await withIdentity(admin, { ...base, billingProvider: { ...base.billingProvider, name: 'Ana Ortiz', npi: NPI } }, claim(), provider, []); expect(d.rendering).toBeNull(); const s = claimSegments(d, options, '0001'); expect(s.find((x) => x.startsWith('NM1*85'))!.toLowerCase()).toBe(`nm1*85*1*ortiz*ana****xx*${NPI}`); expect(s.some((x) => x.startsWith('NM1*82'))).toBe(false);
    expect(await eligibilityAsker(admin, payer.id, cm.user.id, '2026-11-03')).toMatchObject({ npi: NPI, lastName: 'Ortiz', firstName: 'Ana', payerNumber: 'PLN-7' }); expect(await eligibilityAsker(admin, payer.id, admin.user.id, '2026-11-03')).toBeNull(); await at.engine.updateRecord(admin, 'payer_enrollment', e.id, { end_date: '2026-10-31' }); expect(await eligibilityAsker(admin, payer.id, cm.user.id, '2026-11-03')).toBeNull();
  });
  it('refuses an enrollment that a claim could not use', async () => {
    await expect(enroll({ provider_number: null })).rejects.toThrow('Payer provider ID is required'); await expect(enroll({ claim_taxonomy: '123' })).rejects.toThrow('10 characters'); await expect(enroll({ user_id: admin.user.id, eligibility_npi: 'own' })).rejects.toThrow('no NPI');
    const plan = await make('payer', { name: 'ZZTEST Medi-Cal Plan', type: 'medi_cal_mcp' }); await expect(enroll({ payer_id: plan.id, accept_assignment: 'C' })).rejects.toThrow('Medi-Cal');
  });
  it('keeps one rule for a box and its days, and writes the change in the history', async () => {
    const save = (v: Record<string, unknown> = {}, who = admin) => at.act(who, 'save_claim_box', { payer_id: payer.id, claim_type: 'professional', payer_order: 'any', box: '17a', source: 'referral', qualifier: 'G2', valid_from: '2026-01-01', ...v });
    const { id } = await save(); await expect(save()).rejects.toThrow('already has a rule'); await save({ payer_order: 'S' }); await expect(save({ box: '33b', source: 'billing_taxonomy', qualifier: 'G2' })).rejects.toThrow('Taxonomy code'); await expect(save({ box: '24J', source: 'fixed', fixed: 'x'.repeat(12) })).rejects.toThrow('11 characters'); await expect(save({}, cm)).rejects.toThrow();
    expect((await withIdentity(admin, doc(), claim(), null, [])).boxes).toMatchObject([{ box: '17a', value: 'REF55' }]); const list = await at.act(admin, 'list_claim_boxes', {}); expect(list.rules).toHaveLength(2); await at.act(admin, 'remove_claim_box', { rule_id: id });
    const { entries } = await at.act(admin, 'list_setup_changes', { kind: 'claim_box' }); expect(entries).toHaveLength(3); expect(JSON.stringify(entries)).toContain('ZZTEST Plan'); expect(JSON.stringify(entries.map((e: any) => e.lines))).not.toContain(payer.id);
  });
});
