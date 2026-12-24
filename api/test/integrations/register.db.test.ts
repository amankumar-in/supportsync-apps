// The register, the sent list and failed sends (PLAT-218, 219, 221, 226).
import { describe, expect, it } from 'vitest';
import { approvalGaps } from '../../src/modules/billing/route-register.js';
import type { RecordRow } from '../../src/platform/types.js';
import { payerRouteStatus } from '../../src/modules/integrations/routes-register.js';

const base = { status: 'draft', stage: 'research', prepared_by: null, starts_on: null, ends_on: null };

describe('route register', () => {
  it('shows one of five states', () => {
    expect(payerRouteStatus(base, '2026-12-24')).toBe('not_offered');
    expect(payerRouteStatus({ ...base, prepared_by: 'u' }, '2026-12-24')).toBe('planned');
    expect(payerRouteStatus({ ...base, stage: 'evidence', prepared_by: 'u' }, '2026-12-24')).toBe('pending');
    expect(payerRouteStatus({ ...base, stage: 'acceptance', prepared_by: 'u' }, '2026-12-24')).toBe('test');
    expect(payerRouteStatus({ ...base, status: 'approved' }, '2026-12-24')).toBe('production');
    expect(payerRouteStatus({ ...base, status: 'approved', ends_on: '2026-12-01' }, '2026-12-24')).toBe('not_offered');
    expect(payerRouteStatus({ ...base, status: 'approved', starts_on: '2027-01-01' }, '2026-12-24')).toBe('planned');
  });
  it('asks a real agency for the written approval of each route, and a demo for nothing more', () => {
    const route = { route_type: 'portal', transaction: 'claims_out', owner_user_id: 'a', backup_user_id: 'b', portal_users: ['ZZTEST'] } as unknown as RecordRow;
    expect(approvalGaps(route, false, '', false)).toEqual([]);
    expect(approvalGaps(route, false, '', true)).toEqual(['Record the written approval for this route, and its date.']);
    expect(approvalGaps({ ...route, confirmation_reference: 'ZZTEST letter', confirmed_on: '2026-12-01' } as RecordRow, false, '', true)).toEqual([]);
  });
});
