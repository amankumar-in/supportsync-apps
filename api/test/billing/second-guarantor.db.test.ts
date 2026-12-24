// Who gets a member's bill (one primary guarantor, a person asked when it is unclear, a safety hold), and steps that need a second person when nobody else may decide.
// Every person and amount here is fictional.
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { billingAgency } from './agency.js';

const url = process.env.TEST_DATABASE_URL;
describe.skipIf(!url)('who gets the bill, and who may decide', () => {
  let b: Awaited<ReturnType<typeof billingAgency>>; let g: typeof import('../../src/modules/billing/guarantor.js'); let s: typeof import('../../src/modules/billing/second-person.js'); let serial = 0;
  beforeAll(async () => { b = await billingAgency(url!); g = await import('../../src/modules/billing/guarantor.js'); s = await import('../../src/modules/billing/second-person.js'); }, 180_000);
  afterAll(async () => { await b?.end(); });
  const person = (over: object = {}) => { serial += 1; return b.make('member', { first_name: 'Greta', last_name: `Zztest Bill${serial}`, date_of_birth: '1980-01-02', sex_at_birth: 'F', status: 'active', street: '1 Sample Rd', city: 'Santa Maria', state: 'CA', zip: '93454', phone: `80555504${String(serial).padStart(2, '0')}`, ...over }); };
  const helper = (memberId: string, first: string, over: object = {}) => b.make('member_contact', { member_id: memberId, first_name: first, last_name: 'Zztest Payer', relationship: 'parent', is_guarantor: true, ...over });
  const own = { street: '9 Other St', unit: 'Apt 2', city: 'Goleta', state: 'CA', zip: '93117' };

  it('takes the only guarantor, then the primary one, and asks a person when none is primary', async () => {
    const m = await person(); expect(await g.billTo(b.ctx, m)).toEqual({ kind: 'member' });
    const one = await helper(m.id, 'Ann', own); expect(await g.billTo(b.ctx, m)).toMatchObject({ kind: 'guarantor', name: 'Ann Zztest Payer' });
    const two = await helper(m.id, 'Ben'); expect((await g.billTo(b.ctx, m)).kind).toBe('ask'); await expect(g.billRecipient(b.ctx, m)).rejects.toThrow('none is the primary one'); expect((await g.envelopeOf(b.ctx, m)).mail_to).toBeNull();
    await b.engine.updateRecord(b.ctx, 'member_contact', two.id, { is_primary_guarantor: true }, { system: true }); expect(await g.billRecipient(b.ctx, m)).toEqual({ to: { helperId: two.id }, name: 'Ben Zztest Payer' });
    await b.engine.updateRecord(b.ctx, 'member_contact', two.id, { revoked_on: '2020-01-01' }, { system: true }); expect(await g.billRecipient(b.ctx, m)).toMatchObject({ to: { helperId: one.id } });
  });
  it('keeps a member who is their own guarantor the member', async () => {
    const m = await person(); await helper(m.id, 'Greta', { last_name: m.last_name, phone: m.phone, is_primary_guarantor: true }); expect(await g.billRecipient(b.ctx, m)).toMatchObject({ to: { memberId: m.id } });
  });
  it('writes every line of the address, and mails nobody while a safety hold covers them', async () => {
    const m = await person(); const c = await helper(m.id, 'Cora', { ...own, is_primary_guarantor: true });
    expect((await g.envelopeOf(b.ctx, m)).mail_to!.lines).toEqual(['Cora Zztest Payer', `For Greta ${m.last_name}`, '9 Other St Apt 2', 'Goleta, CA 93117']);
    const held = { ...m, safety_hold: true }; expect(await g.envelopeOf(b.ctx, held)).toMatchObject({ mail_to: null });
    await b.sql(`update o_member_contact set outside_safety_hold = true where id = $1`, [c.id]); expect((await g.envelopeOf(b.ctx, held)).mail_to!.lines[2]).toBe('9 Other St Apt 2');
  });
  it('refuses a request that nobody could answer, and lets whoever manages roles name a person', async () => {
    const id = b.ctx.agency.id; const claim = await b.approvedClaim(); const can = (step: string) => b.act<any>(b.ctx, 'who_can_decide', { step }); // eslint-disable-line @typescript-eslint/no-explicit-any
    expect((await can('write_off')).others.length).toBeGreaterThan(0);
    const before = await b.sql(`select id, permissions from role where agency_id = $1 and key <> 'agency_admin'`, [id]) as unknown as Array<{ id: string; permissions: string[] }>;
    await b.sql(`update role set permissions = array_remove(permissions, 'billing.write_off') where agency_id = $1 and key <> 'agency_admin'`, [id]);
    await b.sql(`update membership set status = 'inactive' where agency_id = $1 and user_id <> $2 and role_id in (select id from role where key = 'agency_admin')`, [id, b.ctx.user.id]);
    const d = await can('write_off'); expect(d).toMatchObject({ needed: true, others: [], can_give: true }); expect(d.people.length).toBeGreaterThan(0);
    await expect(s.needSecond(b.ctx, 'write_off')).rejects.toThrow('No one else at your agency can approve this'); expect(await s.deciderOf(b.ctx, 'write_off')).toBeNull();
    await expect(b.act(b.ctx, 'name_second_person', { step: 'write_off', user_id: b.ctx.user.id })).rejects.toThrow('other than yourself');
    await b.act(b.ctx, 'name_second_person', { step: 'write_off', user_id: d.people[0].user_id }); await s.needSecond(b.ctx, 'write_off'); expect(await s.deciderOf(b.ctx, 'write_off')).toBe(d.people[0].user_id);
    expect(before.length && claim.claim.id).toBeTruthy();
  });
});
