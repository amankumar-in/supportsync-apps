// The quality floor of the label matcher: on forms people mapped by hand, everything it calls likely is right, and no box that only the plan knows is called likely.
// A change that fails here is not released.
import { describe, expect, it } from 'vitest';
import { BUILT_IN_MEMORY, conformance, proposePlain, proposeReferral, similarity, whose } from '../../src/modules/planforms/library/matcher.js';
import forms from './fixtures/matcher-forms.json' with { type: 'json' };

const canonical = /^(T\d|[34][A-G])\./;
describe('label matcher', () => {
  // Counts measured in the research on 15 December 2026; fewer means that the matcher got worse.
  const FLOOR: Record<string, [number, number]> = { 'REF-ADULT': [48, 52], 'REF-CHILD': [41, 45], 'IEHP-ECM-89': [66, 73], 'IEHP-ECM-90': [65, 74] };
  for (const form of forms as unknown as Array<{ id: string; plan: string; rows: Array<[number, string, string, string, string]> }>) for (const [mode, memory] of [['DHCS labels only', []], ['with other plans’ wording', BUILT_IN_MEMORY]] as const) {
    it(`${form.id}, ${mode}`, () => {
      const out = proposeReferral(form.rows.map((r) => r[3]), [...memory], form.plan); const high = out.map((p, i) => ({ p, truth: form.rows[i]![4] })).filter((x) => x.p.band === 'high');
      expect(high.filter((x) => x.p.element !== x.truth)).toEqual([]); expect(high.filter((x) => !canonical.test(x.truth))).toEqual([]); expect(high.length).toBeGreaterThanOrEqual(FLOOR[form.id]![memory.length ? 1 : 0]);
    });
  }
  it('never proposes a signature or an attestation, nor a fact of another person', () => {
    expect(proposeReferral(['Member Signature:', 'I attest that the above is true'], [], null).map((p) => p.band)).toEqual(['never', 'never']); expect(proposePlain('Landlord Phone:')).toMatchObject({ field: null }); expect(proposePlain('Signature of member')).toMatchObject({ band: 'never' });
    expect(proposePlain('CIN: Date of Birth:').field).toBe('member.dob'); expect(proposePlain('Phone:')).toMatchObject({ field: 'member.phone', score: 0.3 }); expect(similarity('', 'x')).toBe(0);
  });
  it('asks whose it is before it calls anything likely', () => {
    const who = [whose('First Name*:', 'Provider First Name', 'SECTION 1: REFERRING PROVIDER INFORMATION'), whose('First Name*:', 'Text7', 'SECTION 2: MEMBER INFORMATION'), whose('First Name*:', 'Text8', undefined), whose('Phone Number:', 'Text9', 'PARENT/GUARDIAN')]; expect(who).toEqual(['referrer', 'member', null, 'other']);
    const out = proposeReferral(['First Name*:', 'First Name*:', 'First Name*:', 'Phone Number:'], [], null, who); expect(out[0]!.element ?? '').not.toMatch(/^T1/); expect(out[1]).toMatchObject({ element: 'T1.04', band: 'high' }); expect(out[2]!.band).not.toBe('high'); expect(out[3]!.element === null || out[3]!.element === 'T1.19').toBe(true);
    expect(proposePlain('Phone:', 'referrer').field).toBe('referrer.phone'); expect(proposePlain('Phone:', 'other').field).toBeNull();
  });
  it('counts the core elements a form asks for', () => { expect(conformance(['T1.01', 'T2.03', '3A.A'])).toMatchObject({ found: 2, total: 30 }); });
});
