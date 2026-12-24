// ELIG-139, 140 and 147: a Medicare eligibility connection is approved only with its enrollment, its registered NPIs and the data-use rule.
import { describe, expect, it } from 'vitest';
import { approvalGaps, registeredNpis } from '../../src/modules/billing/route-register.js';

const route = (over: Record<string, unknown>) => ({ owner_user_id: 'a', backup_user_id: 'b', transaction: 'eligibility', route_type: 'direct_edi', enrollment_evidence: 'x', agreement_reference: 'x', test_evidence: 'x', payer_identifiers: 'x', ...over }) as never;
describe('a Medicare eligibility route', () => {
  it('cannot be approved without an approved enrollment, a registered NPI and the accepted rule', () => {
    const gaps = approvalGaps(route({}), true).join(' ');
    expect(gaps).toContain('enrollment is not marked approved'); expect(gaps).toContain('NPIs registered'); expect(gaps).toContain('data-use rule');
    expect(approvalGaps(route({ enrollment_state: 'approved', registered_npis: '1234567893', data_use_accepted: true }), true).join(' ')).not.toMatch(/Medicare/);
    expect(approvalGaps(route({}), false).join(' ')).not.toMatch(/Medicare/);
  });
  it('reads the registered NPIs however they were typed', () => expect(registeredNpis(route({ registered_npis: '1234567893, 1679576722\n12' }))).toEqual(['1234567893', '1679576722']));
});
