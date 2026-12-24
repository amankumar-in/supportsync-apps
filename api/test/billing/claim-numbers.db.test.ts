// A built claim carries what the payer enrollment of the staff member and the claim boxes of the payer say, from the signed note to the file. Runs only against a throwaway database; everybody is fictional.
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { billingAgency } from './agency.js';

const url = process.env.TEST_DATABASE_URL;
describe.skipIf(!url)('a built claim with the payer’s own numbers', () => {
  let t: Awaited<ReturnType<typeof billingAgency>>;
  beforeAll(async () => { t = await billingAgency(url!); }, 240_000);
  afterAll(async () => { await t?.end(); });
  const built = async () => { const m = await t.member(); const { line } = await t.signedNote(m.member.id); const { claims } = await t.claims.buildClaims(t.ctx, { lineIds: [line!.id] }); return { claim: claims[0]!, doc: await t.claims.buildClaimDoc(t.ctx, claims[0]!) }; };

  it('adds the staff number and the box of the payer, and nothing before they exist', async () => {
    const before = await built(); expect(before.doc.rendering?.secondary).toBeUndefined(); expect(before.doc.boxes ?? []).toEqual([]);
    await t.make('payer_enrollment', { kind: 'individual', user_id: t.clinicianId, payer_id: t.payer.id, status: 'approved', effective_date: '2026-01-01', provider_number: 'PLN-7', id_type: 'G2', on_claims: true });
    await t.act(t.ctx, 'save_claim_box', { payer_id: t.payer.id, claim_type: 'professional', payer_order: 'P', box: '19', source: 'fixed', fixed: 'ZZTEST NOTE', valid_from: '2026-01-01' });
    const { claim, doc } = await built(); expect(doc.rendering?.secondary).toEqual({ type: 'G2', value: 'PLN-7' }); expect(doc.boxes).toMatchObject([{ box: '19', value: 'ZZTEST NOTE' }]);
    const approved = await t.claims.approveClaim(t.approver, claim.id, { acknowledgeWarnings: true, reason: 'ZZTEST checked' }); expect((await t.claims.buildClaimDoc(t.ctx, approved)).rendering?.secondary?.value).toBe('PLN-7');
  });
  it('bills under the provider that the enrollment names', async () => {
    const own = await t.make('billing_provider', { legal_name: 'Riley Clinician', npi: '1245319599', tax_id: '987654321', taxonomy: '101YM0800X', street: '100 Test Street', city: 'Santa Maria', state: 'CA', zip: '93454-1234', phone: '8055550100', is_person: true, change_source: 'ZZTEST' });
    await t.sql('update o_payer_enrollment set billing_provider_id = $2 where agency_id = $1', [t.ctx.agency.id, own.id]); const { claim, doc } = await built();
    expect(claim.billing_provider_id).toBe(own.id); expect(doc.billingProvider).toMatchObject({ npi: '1245319599', person: { lastName: 'Clinician', firstName: 'Riley' } }); expect(doc.rendering).toBeNull();
  });
});
