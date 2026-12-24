import { describe, expect, it } from 'vitest';
import { telehealthRuleMissing } from '../../src/modules/billing/checks.js';

const visit = { telehealth: true, payerType: 'commercial', medicare: false, ecm: false, byHand: false, method: 'video', ruleKinds: [] as string[], telehealthRate: false };

describe('a video or phone visit with no coding rule on file', () => {
  it('holds the charge for every payer but Medi-Cal ECM', () => {
    expect(telehealthRuleMissing(visit)).toBe(true);
    expect(telehealthRuleMissing({ ...visit, payerType: 'medi_cal_mcp' })).toBe(true);
    expect(telehealthRuleMissing({ ...visit, payerType: 'medi_cal_mcp', ecm: true })).toBe(false);
  });
  it('asks for the rule of the way the visit was held', () => {
    expect(telehealthRuleMissing({ ...visit, ruleKinds: ['telehealth_video'] })).toBe(false);
    expect(telehealthRuleMissing({ ...visit, method: 'phone', ruleKinds: ['telehealth_video'] })).toBe(true);
    expect(telehealthRuleMissing({ ...visit, method: 'phone', ruleKinds: ['telehealth_audio'] })).toBe(false);
  });
  it('lets through a telehealth rate, a charge coded by hand, Medicare, a visit in person and a charge with no payer', () => {
    for (const other of [{ telehealthRate: true }, { byHand: true }, { medicare: true }, { telehealth: false }, { payerType: null }]) expect(telehealthRuleMissing({ ...visit, ...other })).toBe(false);
  });
});
