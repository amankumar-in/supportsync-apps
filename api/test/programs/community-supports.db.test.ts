// Community Supports: each service is a case of its own with the papers of that service, and a referral goes to the plan only with the member's recorded yes. Everybody is fictional.
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import type { Ctx } from '../../src/lib/context.js';
import { noAgreement, type Subject } from '../../src/modules/planforms/facts.js';
import { holdReasons } from '../../src/modules/planforms/holds.js';
import type { FormDef } from '../../src/modules/planforms/maps.js';
import { setupAgency, url } from '../setup/people.js';

/* eslint-disable @typescript-eslint/no-explicit-any */
describe('the member’s answer on a Community Supports referral', () => {
  const form = { id: 'ZZ', kind: 'referral', title: 'ZZTEST referral' } as unknown as FormDef; const subject = (program: string, said: unknown) => ({ program, referral: { member_agrees: said }, payer: null, sets: [], set: null, member: null, age: 40 }) as unknown as Subject;
  it('stops the form without a recorded yes, and never takes silence for one', () => {
    expect(noAgreement(subject('cs', 'yes'), form)).toBeNull(); expect(noAgreement(subject('cs', 'no'), form)).toContain('did not agree'); for (const said of [null, undefined, '', 'unknown']) expect(noAgreement(subject('cs', said), form)).toContain('not recorded');
    expect(noAgreement(subject('ecm', null), form)).toBeNull(); expect(noAgreement(subject('cs', null), { ...form, kind: 'discontinuation' } as FormDef)).toBeNull();
  });
  it('holds the form and says what clears it', () => {
    const plan = { id: 'p', name: 'ZZTEST Plan' }; const set = { plan: 'ZZTEST Plan', forms: [form] }; const held = holdReasons({ ...subject('cs', null), payer: plan, sets: [set], set, identity: { ok: true } } as unknown as Subject, form, []);
    expect(held).toMatchObject([{ code: 'missing_fact', clears: 'Record the member’s answer on the referral.' }]); expect(holdReasons({ ...subject('cs', 'yes'), payer: plan, sets: [set], set, identity: { ok: true } } as unknown as Subject, form, [])).toEqual([]);
  });
});

describe.skipIf(!url)('two services of one member', () => {
  let at: Awaited<ReturnType<typeof setupAgency>>; let admin: Ctx; const make = (object: string, v: Record<string, unknown>) => at.engine.createRecord(admin, object, v, { system: true });
  beforeAll(async () => { at = await setupAgency('Two Services'); admin = await at.person('Avery Quill', 'agency_admin'); }, 240_000);
  afterAll(async () => { await at?.db.pool.end().catch(() => undefined); });
  it('keeps a case for each service and asks each for its own papers', async () => {
    const { memberChecklist } = await import('../../src/modules/documents/files.js'); const member = await make('member', { first_name: 'Zztest', last_name: 'Two', date_of_birth: '1980-01-01' }); const program = await make('program', { name: 'ZZTEST CS', code: `C${Date.now() % 1e6}`, type: 'cs', status: 'active' });
    const cases = []; for (const service_key of ['meals', 'housing_deposits']) cases.push(await make('episode', { member_id: member.id, program_id: program.id, stage: 'referral', service_key })); expect(new Set(cases.map((c) => c.id)).size).toBe(2);
    await make('document_requirement', { label: 'ZZ lease', category: 'other', program_id: program.id, service_key: 'housing_deposits' }); await make('document_requirement', { label: 'ZZ diet order', category: 'other', program_id: program.id, service_key: 'meals' }); await make('document_requirement', { label: 'ZZ asthma plan', category: 'other', program_id: program.id, service_key: 'asthma_remediation_cs' });
    const asked = async () => (await memberChecklist(admin, member.id)).filter((x) => x.label.startsWith('ZZ')).map((x) => [x.label, x.service, x.state]).sort(); expect(await asked()).toEqual([['ZZ diet order', 'meals', 'missing'], ['ZZ lease', 'housing_deposits', 'missing']]);
    await at.db.query(`update o_episode set closed_on = '2026-12-01' where id = $1`, [cases[0]!.id]); expect(await asked()).toEqual([['ZZ lease', 'housing_deposits', 'missing']]);
  });
});
