// A member asks us not to share with somebody (45 CFR 164.522(a)): the answer, and that an agreed limit holds in every way out. Every person is fictional.
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { fixture, type Fixture } from './fixture.js';

describe.skipIf(!process.env.TEST_DATABASE_URL)('limits on sharing', () => {
  let f: Fixture; let consents: typeof import('../../src/modules/clinical/consents.js'); let limits: typeof import('../../src/modules/compliance/limits.js'); let n = 0;
  beforeAll(async () => { f = await fixture(process.env.TEST_DATABASE_URL!); consents = await import('../../src/modules/clinical/consents.js'); limits = await import('../../src/modules/compliance/limits.js'); await import('../../src/modules/compliance/limit-steps.js'); }, 120_000);
  afterAll(async () => { await f.end(); });
  const make = async (object: string, data: Record<string, unknown>) => (await f.engine.createRecord(f.officer, object, data, { system: true })).id;
  const person = () => make('member', { first_name: 'Zztest', last_name: `Limit${(n += 1)}`, date_of_birth: '1980-01-01', mailing_street: '1 Test St', mailing_city: 'Lompoc', mailing_state: 'CA', mailing_zip: '93436' });
  const step = (id: string, key: string, input: Record<string, unknown> = {}) => f.steps(f.officer, 'records_request', id, key, input);
  const steps = async (id: string) => f.flow.openSteps(f.officer, f.STEPS.records_request, await f.get('records_request', id));
  const ask = async (member: string, who: Record<string, unknown>) => { const id = await make('records_request', { member_id: member, kind: 'limit', requester: 'member', received_on: '2026-12-22', method: 'mail', request_note: 'ZZTEST do not tell them' }); await step(id, 'limit_who', who); return id; };
  const answer = async (id: string, how: string, more: Record<string, unknown> = {}) => { const draft = (await steps(id)).find((s) => s.key === 'limit_answer')!.asks.find((a) => a.key === 'letter')!.drafts!.text[how]!; await step(id, 'limit_answer', { answer: how, letter_delivery: 'mail', letter_on: '2026-12-22', letter: draft.replace(/\[.*?\]/, 'ZZTEST reason.'), ...more }); return draft; };
  const may = (member: string, to: Record<string, unknown>, category = 'general_medical') => consents.canDisclose(f.officer, { memberId: member, category, purpose: 'treatment', ...to } as never);

  it('has no due date and stops nothing until it is answered', async () => {
    const m = await person(); const org = await make('organization', { name: `ZZTEST Clinic ${n}` }); const id = await ask(m, { limit_who: 'organization', limit_organization_id: org }); const r = await f.get('records_request', id);
    expect(r).toMatchObject({ due_on: null, outer_due_on: null }); expect((await steps(id)).map((s) => s.key)).not.toContain('gather'); expect((await may(m, { recipientOrganizationId: org })).allowed).toBe(true);
    const panel = await consents.consentPanel(f.officer, m); expect(panel.limits.list).toMatchObject([{ id, state: 'waiting', name: `ZZTEST Clinic ${n}` }]);
    await answer(id, 'declined', { limit_reason: 'ZZTEST not possible' }); expect(await f.get('records_request', id)).toMatchObject({ status: 'denied', limit_decision: 'declined' }); expect((await may(m, { recipientOrganizationId: org })).allowed).toBe(true);
  });

  it('holds from the day it is agreed, by the organization, its name and its kinds, over a signed release, and ends when the member says so', async () => {
    const m = await person(); const name = `ZZTEST Harbor Clinic ${n}`; const org = await make('organization', { name }); const id = await ask(m, { limit_who: 'organization', limit_organization_id: org });
    expect(await answer(id, 'agreed')).toMatch(new RegExp(`will not share your information with ${name}`)); expect(await f.get('records_request', id)).toMatchObject({ status: 'completed', limit_decision: 'agreed', limit_since: '2026-12-22' });
    for (const to of [{ recipientOrganizationId: org }, { recipientName: name }, { recipientName: ` ${name.toUpperCase()}. ` }]) expect(await may(m, to), JSON.stringify(to)).toMatchObject({ allowed: false, next: 'limited', limit_id: id });
    expect((await may(m, { recipientName: 'ZZTEST Somebody else' })).allowed).toBe(true); expect((await may(await person(), { recipientOrganizationId: org })).allowed).toBe(true);
    await expect(consents.logDisclosure(f.officer, { memberId: m, recipientName: name, purpose: 'treatment', categories: ['general_medical'], description: 'ZZTEST' } as never)).rejects.toThrow(/asked us not to share/i);
    await step(id, 'limit_end', { limit_end_how: 'said', limit_end_note: 'ZZTEST wants them to know again' }); expect((await may(m, { recipientOrganizationId: org })).allowed).toBe(true); expect((await steps(id)).map((s) => s.key)).not.toContain('limit_end');
  });

  it('stops only the kinds the member named', async () => {
    const m = await person(); const id = await ask(m, { limit_who: 'person', limit_name: 'Zztest Landlord', limit_kinds: ['housing'] }); await answer(id, 'agreed');
    expect((await limits.limitOnSharing(f.agencyId, m, { name: 'Zztest Landlord' }, 'housing'))?.stops).toBe(true);
    expect((await may(m, { recipientName: 'Zztest Landlord' }, 'housing')).next).toBe('limited'); expect((await may(m, { recipientName: 'Zztest Landlord' })).allowed).toBe(true);
  });

  it('is set aside for 24 hours for an emergency, with the reason and a task, and holds again after', async () => {
    const m = await person(); const org = await make('organization', { name: `ZZTEST Hospital ${n}` }); const id = await ask(m, { limit_who: 'organization', limit_organization_id: org }); await answer(id, 'agreed'); const { runAction } = await import('../../src/platform/actions.js');
    await runAction(f.officer, 'set_limit_aside', { limit_id: id, reason: 'ZZTEST emergency room treats the member' }); expect((await may(m, { recipientOrganizationId: org })).allowed).toBe(true); expect(await f.openTasks(`records_request:${id}:aside`)).toHaveLength(1);
    f.setNow('2026-12-23T18:30:00Z'); expect((await may(m, { recipientOrganizationId: org })).allowed).toBe(false); f.setNow('2026-12-22T18:00:00Z');
  });

  it('must be agreed for care paid in full, holds the plan’s claims of those days, and tells no other plan’s', async () => {
    const m = await person(); const payer = await make('payer', { name: `ZZTEST Plan ${n}`, type: 'medi_cal_mcp' }); const id = await ask(m, { limit_who: 'health_plan', limit_payer_id: payer, limit_paid: true, limit_care_from: '2026-12-01', limit_care_to: '2026-12-10' });
    const options = (await steps(id)).find((s) => s.key === 'limit_answer')!.asks.find((a) => a.key === 'answer')!.options!; expect(options.map((o) => o.value)).toEqual(['agreed', 'law']); await answer(id, 'agreed');
    const told = (from: string) => limits.assertPlanMayKnow(f.officer, m, payer, { from, to: from } as never).then(() => true, () => false);
    expect(await told('2026-12-05')).toBe(false); expect(await told('2026-12-20')).toBe(true); const other = await make('payer', { name: 'ZZTEST Other plan', type: 'medi_cal_mcp' }); await expect(limits.assertPlanMayKnow(f.officer, m, other)).resolves.not.toThrow();
  });

  it('tells a helper nothing the member kept from them', async () => {
    const m = await person(); const c = await make('member_contact', { member_id: m, first_name: 'Zztest', last_name: 'Cousin', relationship: 'friend' }); const id = await ask(m, { limit_who: 'contact', limit_contact_id: c }); await answer(id, 'agreed');
    expect(await may(m, { recipientContactId: c })).toMatchObject({ allowed: false, next: 'limited' }); expect((await may(m, { recipientName: 'Zztest Cousin' })).allowed).toBe(false);
  });

  it('is not taken empty: whom it is about, or what the person said', async () => {
    const m = await person(); const org = await make('organization', { name: `ZZTEST Named ${n}` }); const base = { member_id: m, kind: 'limit', requester: 'member', received_on: '2026-12-22', method: 'mail' }; const add = (more: Record<string, unknown>) => f.engine.createRecord(f.officer, 'records_request', { ...base, ...more });
    await expect(add({})).rejects.toThrow(/whom not to share with/); await expect(add({ request_note: '   ' })).rejects.toThrow(/whom not to share with/); await expect(add({ limit_who: 'organization' })).rejects.toThrow(/who this is/);
    await expect(add({ limit_who: 'organization', limit_organization_id: org })).resolves.toBeTruthy(); await expect(add({ request_note: 'ZZTEST not my landlord' })).resolves.toBeTruthy(); await expect(add({ kind: 'copies' })).resolves.toBeTruthy();
  });

  it('shows what was asked to the people who may open the request, and to the others only that it was asked', async () => {
    const m = await person(); const id = await make('records_request', { member_id: m, kind: 'limit', requester: 'member', received_on: '2026-12-22', method: 'mail', request_note: `ZZTEST do not tell my landlord ${'where I get care '.repeat(12)}` });
    const [seen] = (await consents.consentPanel(f.officer, m)).limits.list; expect(seen).toMatchObject({ id, state: 'waiting', name: null, open: true }); expect(seen!.asked).toMatch(/^ZZTEST do not tell my landlord .*…$/); expect(seen!.asked!.length).toBeLessThan(92);
    const { can } = f.officer; const other = Object.assign(Object.create(Object.getPrototypeOf(f.officer)), f.officer, { user: { ...f.officer.user, id: '00000000-0000-4000-8000-000000000009' }, can: (p: string) => p !== 'compliance.manage' && can.call(f.officer, p as never) }) as typeof f.officer;
    expect((await consents.consentPanel(other, m)).limits.list).toMatchObject([{ id, open: false, asked: null }]);
  });
});
