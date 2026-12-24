// The record behind a claim: where each value came from, where a finding is fixed, the edition of the checks and one history in order.
// Runs only against a throwaway database; everything is fictional.
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { billingAgency } from './agency.js';

const url = process.env.TEST_DATABASE_URL;
describe.skipIf(!url)('the record behind a claim', () => {
  let t: Awaited<ReturnType<typeof billingAgency>>; let record: typeof import('../../src/modules/billing/claim-record.js');
  beforeAll(async () => { t = await billingAgency(url!); record = await import('../../src/modules/billing/claim-record.js'); }, 180_000);
  afterAll(async () => { await t?.end(); });

  it('keeps the source and version of every value, and says when a source changed after the approval', async () => {
    const { claim, member } = await t.approvedClaim(); const kept = claim.snapshot_sources as any[];
    expect(new Set(kept.map((s) => s.object))).toEqual(new Set(['member', 'coverage', 'payer', 'payer_contract', 'billing_provider', 'service_line', 'note', 'authorization', 'rate', 'staff_profile']));
    expect(kept.every((s) => s.version && s.name)).toBe(true); expect(claim.approved_checker).toBe(record.CHECKER_VERSION);
    expect((await t.claims.claimDetail(t.ctx, claim.id)).sources.filter((s) => s.changed)).toEqual([]);
    await t.engine.updateRecord(t.ctx, 'member', member.id, { city: 'Lompoc' }, { system: true });
    const after = await t.claims.claimDetail(t.ctx, claim.id); expect(after.sources.filter((s) => s.changed).map((s) => s.object)).toEqual(['member']); expect(after.document.subscriber.city).toBe('Santa Maria');
    const boxes = await t.claims.boxesWithSource(t.ctx, claim.id, 'cms1500', (await import('../../src/modules/billing/forms.js')).cms1500(after.document).boxes);
    expect(boxes.find((b) => b.box === '5')!.source).toMatchObject({ object: 'member', id: member.id, changed: true }); expect(boxes.find((b) => b.box === '33a')!.source).toMatchObject({ object: 'billing_provider', id: t.provider.id }); expect(boxes.filter((b) => b.value && !['6', '8', '10a', '11d', '20', '27'].includes(b.box) && !b.source).map((b) => b.box)).toEqual([]);
  });

  it('names the record and field where a finding is fixed, and checks many claims at once', async () => {
    const m = await t.member(); const { line } = await t.signedNote(m.member.id); const claim = (await t.claims.buildClaims(t.ctx, { lineIds: [line!.id] })).claims[0]!;
    await t.engine.updateRecord(t.ctx, 'member', m.member.id, { street: null }, { system: true }); await t.sql('update o_service_line set units = 0 where id = $1', [line!.id]);
    const other = await t.approvedClaim(); const checked = await t.act(t.ctx, 'recheck_claims', { claim_ids: [claim.id, other.claim.id] });
    expect(checked.results).toMatchObject([{ id: claim.id, state: 'errors' }, { id: other.claim.id, state: expect.stringMatching(/clean|warnings/) }]);
    const found = (await t.claims.claimDetail(t.ctx, claim.id)).findings!; const fix = (code: string) => found.errors.find((e) => e.code === code)?.fix;
    expect(fix('member_address')).toEqual({ object: 'member', id: m.member.id, field: 'street' }); expect(fix('line_units')).toEqual({ object: 'service_line', id: line!.id, field: 'units', line: 1 });
    const boxes = await t.claims.boxesWithSource(t.ctx, claim.id, 'cms1500', (await import('../../src/modules/billing/forms.js')).cms1500(await t.claims.buildClaimDoc(t.ctx, await t.read('claim', claim.id))).boxes);
    expect(boxes.find((b) => b.box === '5')!.messages[0]!.message).toContain('address'); expect(boxes.find((b) => b.box === '24')!.messages.some((x) => x.message.includes('units'))).toBe(true);
  });

  it('fills in a price that was missing when the check runs, and leaves a typed one alone', async () => {
    const m = await t.member(); const { line } = await t.signedNote(m.member.id); const claim = (await t.claims.buildClaims(t.ctx, { lineIds: [line!.id] })).claims[0]!; const price = Number((await t.read('service_line', line!.id)).charge); expect(price).toBeGreaterThan(0);
    await t.sql('update o_service_line set charge = null, balance = null where id = $1', [line!.id]); const r = await t.claims.scrub(t.ctx, claim.id);
    expect(Number((await t.read('service_line', line!.id)).charge)).toBe(price); expect(Number(r.claim.total_charge)).toBe(price); expect(r.errors.map((e) => e.code)).not.toContain('line_charge');
    await t.sql(`update o_service_line set charge = 12, overrides = '[{"code":"manual_price"}]' where id = $1`, [line!.id]); await t.claims.scrub(t.ctx, claim.id); expect(Number((await t.read('service_line', line!.id)).charge)).toBe(12);
  });

  it('tells what changed on a claim and its charges, with the old and the new value', async () => {
    const m = await t.member(); const { line } = await t.signedNote(m.member.id); const claim = (await t.claims.buildClaims(t.ctx, { lineIds: [line!.id] })).claims[0]!; const of = async () => (await t.act(t.ctx, 'get_claim_history', { claim_id: claim.id })).items.filter((x: any) => x.kind === 'changed');
    expect(await of()).toEqual([]);
    await t.engine.updateRecord(t.ctx, 'claim', claim.id, { authorization_number: 'ZZAUTH9', service_to: '2026-11-30' }, { system: true, reason: 'ZZTEST: the plan gave a new number' });
    await t.engine.updateRecord(t.ctx, 'claim', claim.id, { total_charge: 123.5, total_paid: 9 }, { system: true }); await (await import('../../src/modules/billing/store.js')).update(t.ctx, 'service_line', line!.id, { units: 7, modifier_4: 'GQ' });
    const found = await of(); const words = found.map((x: any) => `${x.text}: ${x.detail}`).join('\n');
    expect(words).toMatch(/Service to: .+ to Nov 30, 2026/); expect(words).toMatch(/Authorization number: .* to ZZAUTH9/); expect(words).toContain('Reason: ZZTEST: the plan gave a new number'); expect(words).toMatch(/Total charge: \$[\d.]+ to \$123\.50/); expect(words).toMatch(/Units: \d+ to 7/); expect(words).toContain('Modifier 4: empty to GQ');
    // A payment is told by its posting, not as a changed field.
    expect(words).not.toContain('Paid'); expect(found.every((x: any) => x.by === 'Avery Admin')).toBe(true);
  });

  it('tells the whole story of a claim in order and changes nothing', async () => {
    await t.useRoute(t.payer.id, 'portal'); const { claim } = await t.approvedClaim(); await t.claims.recordManualSubmission(t.approver, claim.id, { route: 'portal', payerClaimNumber: 'ZZTEST5' }); expect(await t.claims.isCopy(t.ctx, claim.id)).toBe('Copy of submitted claim');
    const day = String((await t.sql("select to_char(submitted_at at time zone 'America/Los_Angeles', 'YYYY-MM-DD') as d from o_claim where id = $1", [claim.id]))[0]!.d); await t.act(t.approver, 'record_payer_answer', { claim_id: claim.id, answer: 'accepted', on: day });
    const { items } = await t.act(t.ctx, 'get_claim_history', { claim_id: claim.id }); const kinds = items.map((x: any) => x.kind);
    expect(kinds.filter((k: string, i: number) => kinds.indexOf(k) === i), kinds.join()).toEqual(['service', 'created', 'checked', 'approved', 'output', 'submitted', 'answer']);
    expect(items.find((x: any) => x.kind === 'approved')).toMatchObject({ by: 'Blake Biller', version: record.CHECKER_VERSION }); expect(items.find((x: any) => x.kind === 'output').hash).toMatch(/^[0-9a-f]{64}$/); expect(items.filter((x: any) => !x.by && x.kind !== 'answer').map((x: any) => x.text)).toEqual([]);
    expect(items.map((x: any) => x.at)).toEqual([...items.map((x: any) => x.at)].sort()); await t.useRoute(t.payer.id, 'direct_edi');
  });
});
