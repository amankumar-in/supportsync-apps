// Two rules no role, grant or setting changes: care a minor consented to alone stays closed to every helper (PLAT-043), and a health plan goes live only with one approver
// of the agency and one of SupportSync (PLAT-046). The other protections of PLAT-047 have their tests beside their code.
import { expect, it } from 'vitest';
import { decide, effectiveScopes, SCOPES } from '../../src/modules/portal/access.js';
import { signOffRefusals } from '../../src/modules/platform-console/readiness/golive-rules.js';

const today = '2026-12-24';
const child = { id: 'm', date_of_birth: '2012-05-01', safety_hold: false, is_minor_consent: false };
const parent = { id: 'c', member_id: 'm', authority_basis: 'Parent', relationship: 'parent', is_guardian: true, may_sign: true, authority_verified_on: '2026-01-01' };
const everything = { id: 'g', account_id: 'a', contact_id: 'c', member_id: 'm', scopes: [...SCOPES], episodes: ['e'], sensitive_ok: ['e'], starts_on: '2026-01-01', ends_on: null, approved_at: '2026-01-01T00:00:00Z', revoked_at: null };
/* eslint-disable @typescript-eslint/no-explicit-any */
const asks = (member: object, item: object) => decide({ kind: 'helper', accountId: 'a', grant: everything, contact: parent } as any, member as any, { scope: SCOPES[0], ...item } as any, today);

it('shows no helper what a minor consented to alone, however much their grant allows', () => {
  for (const scope of SCOPES) expect(asks(child, { scope, minorConsent: true, episodeId: 'e' })).toEqual({ allow: false, reason: 'minor_consent' });
  expect(asks({ ...child, is_minor_consent: true }, {})).toEqual({ allow: false, reason: 'minor_consent' });
  expect(effectiveScopes(everything as any, parent as any, { ...child, is_minor_consent: true } as any, today)).toEqual([]);
  expect(effectiveScopes(everything as any, parent as any, child as any, today).length).toBeGreaterThan(0); // the same grant works for other care
});

it('takes no go-live sign-off from one organization or one person', () => {
  const ana = { userId: 'ana', name: 'ZZTEST Ana', isPlatformAdmin: false }; const sol = { userId: 'sol', name: 'ZZTEST Sol', isOperator: true, holdsApproveKey: true };
  const ask = (agency: typeof ana | null, supportsync: typeof sol | null) => signOffRefusals({ itemIds: [], checks: {}, level: 3, agency, supportsync, date: today });
  expect(ask(ana, sol)).toEqual([]); expect(ask(ana, null)).toHaveLength(1); expect(ask(null, sol)).toHaveLength(1);
  expect(ask({ ...ana, isPlatformAdmin: true }, sol).join()).toContain('One approver must be from the agency'); expect(ask(ana, { ...sol, isOperator: false }).join()).toContain('not an Operator'); expect(ask({ ...ana, userId: 'sol' }, sol).join()).toContain('two different people');
});
