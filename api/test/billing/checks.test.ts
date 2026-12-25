import { describe, expect, it } from 'vitest';
import { checkLine, codeStatus, selectCode, selectRate, timesOverlap, type CodeRow, type LineFacts, type RateFacts } from '../../src/modules/billing/checks.js';
import { filingStatus, filingTerms } from '../../src/modules/billing/deadlines.js';
import { dhcsServiceCodes } from '../../src/modules/billing/reference.js';

const rate = (code: string, modifiers: string[], cls: string, telehealth: boolean, outreach: boolean, amount: number | null = 25): RateFacts => ({ id: `${code}-${modifiers.join('')}`, service_code: code, modifiers, staff_classification: cls, telehealth, outreach, amount, charge_amount: null, payment_basis: 'per_unit', max_units_per_day: null, max_units_per_month: null, effective_from: '2026-01-01', effective_to: null });
const rates = [
  rate('G9008', ['U1'], 'clinical', false, false), rate('G9008', ['U1', 'GQ'], 'clinical', true, false), rate('G9008', ['U8'], 'clinical', false, true), rate('G9008', ['U8', 'GQ'], 'clinical', true, true),
  rate('G9012', ['U2'], 'non_clinical', false, false), rate('G9012', ['U2', 'GQ'], 'non_clinical', true, false), rate('G9012', ['U8'], 'non_clinical', false, true), rate('G9012', ['U8', 'GQ'], 'non_clinical', true, true),
];
const codes: CodeRow[] = dhcsServiceCodes.map((c) => ({ code: c.code, modifiers: [c.modifier_1, c.modifier_2].filter(Boolean) as string[], staff_classification: c.staff_classification, telehealth: c.telehealth, outreach: c.outreach, auto_select: c.auto_select, unit_rule: c.unit_rule, program_type: c.program_type, active: true }));

describe('choosing the code and modifiers', () => {
  const pick = (classification: string | null, telehealth: boolean, outreach: boolean) => { const r = selectRate(rates, { date: '2026-11-03', classification, telehealth, outreach }).rate; return r ? [r.service_code, ...r.modifiers].join(' ') : null; };

  it('follows the DHCS matrix: staff classification, contact method, outreach or service', () => {
    expect(pick('clinical', false, false)).toBe('G9008 U1');
    expect(pick('clinical', true, false)).toBe('G9008 U1 GQ');
    expect(pick('clinical', false, true)).toBe('G9008 U8');
    expect(pick('clinical', true, true)).toBe('G9008 U8 GQ');
    expect(pick('non_clinical', false, false)).toBe('G9012 U2');
    expect(pick('non_clinical', true, false)).toBe('G9012 U2 GQ');
    expect(pick('non_clinical', false, true)).toBe('G9012 U8');
    expect(pick('non_clinical', true, true)).toBe('G9012 U8 GQ');
  });

  it('does not guess when the staff member has no classification or the rate is out of date', () => {
    expect(selectRate(rates, { date: '2026-11-03', classification: null, telehealth: false, outreach: false })).toMatchObject({ rate: null });
    expect(selectRate(rates, { date: '2025-12-31', classification: 'clinical', telehealth: false, outreach: false }).rate).toBeNull();
  });

  it('uses the code written on the note, and refuses one the contract does not have', () => {
    expect(selectRate(rates, { date: '2026-11-03', classification: 'clinical', telehealth: true, outreach: false, code: 'G9008' }).rate!.modifiers).toEqual(['U1', 'GQ']);
    expect(selectRate(rates, { date: '2026-11-03', classification: 'clinical', telehealth: false, outreach: false, code: 'G9008', modifiers: ['U8'] }).rate!.id).toBe('G9008-U8');
    expect(selectRate(rates, { date: '2026-11-03', classification: 'clinical', telehealth: false, outreach: false, code: 'H0043' })).toMatchObject({ rate: null, why: 'The contract has no rate for H0043 on 2026-11-03.' });
  });

  it('falls back to the code library to say how a service is reported, never to price it', () => {
    expect(selectCode(codes, { date: '2026-11-03', classification: 'non_clinical', telehealth: true, outreach: true, programType: 'ecm' })).toMatchObject({ code: 'G9012', modifiers: ['U8', 'GQ'] });
    expect(selectCode(codes, { date: '2026-11-03', classification: 'clinical', telehealth: false, outreach: false, programType: 'cs' })).toBeNull();
    expect(selectCode(codes, { date: '2026-11-03', classification: 'clinical', telehealth: false, outreach: false, code: 'G9007' })).toMatchObject({ code: 'G9007', modifiers: [] });
  });

  it('knows which codes and combinations are in the library', () => {
    expect(codeStatus(codes, 'G9008', ['U1'])).toBe('known');
    expect(codeStatus(codes, 'G9008', ['GQ', 'U1'])).toBe('known');
    expect(codeStatus(codes, 'G9008', [])).toBe('unlisted_modifiers');
    expect(codeStatus(codes, 'G9008', ['U2'])).toBe('unlisted_modifiers');
    expect(codeStatus(codes, 'G0506', [])).toBe('unknown_code');
    expect(codeStatus(codes, '99213', [])).toBe('unknown_code');
  });
});

describe('charge checks and holds', () => {
  const good = (): LineFacts => ({
    line: { number: 'CHG-000001', service_date: '2026-11-03', service_code: 'G9008', modifiers: ['U1'], units: 3, minutes: 38, diagnoses: ['Z59.00'], staff_classification: 'clinical', start_time: '09:00', end_time: '09:38', overrides: [], is_outreach: false, has_note: true },
    code: 'known', noteStatus: 'signed', payerFound: true,
    contract: { found: true, auth_required: true, auth_exempt_outreach: false, terms_confirmed: true, unit_rule: 'per_15_any' },
    rate: { found: true, amountSet: true, max_units_per_day: null, max_units_per_month: null },
    units: { needsMinutes: false, notReportable: false, ruleKnown: true },
    coverage: { found: true, activeOnDate: true, verified: true, verifiedActive: true, otherCoverage: false, detail: '' },
    authorization: { found: true, inDates: true, number: 'W1234567', authorized: 144, usedByOthers: 10, window: '2026-01-01 to 2026-12-31' },
    duplicates: [], overlaps: [], otherUnitsSameDay: 0, otherUnitsSameMonth: 0,
    filing: filingStatus('2026-11-03', filingTerms({ filing_rule: 'months_after_service_month', filing_months: 6 }, null), '2026-11-20'),
  });
  const run = (change: (f: LineFacts) => void) => { const f = good(); change(f); return checkLine(f); };
  const codesOf = (r: ReturnType<typeof checkLine>) => r.findings.filter((x) => x.level === 'hold' || x.level === 'refuse').map((x) => x.code);

  it('holds every charge around a release from custody until its billing rule is confirmed, whoever accepts it', () => {
    const facts = { ...good(), custody: true }; facts.line.overrides = ['custody_billing_unconfirmed'];
    expect(checkLine(facts).findings.find((f) => f.code === 'custody_billing_unconfirmed')).toMatchObject({ level: 'hold', overridable: false, overridden: false });
    expect(checkLine(good()).findings.some((f) => f.code === 'custody_billing_unconfirmed')).toBe(false);
  });
  it('holds a charge as pending authorization while a request is with the plan, and as no authorization when none is', () => {
    expect(codesOf(run((f) => { f.authorization = { ...f.authorization, found: true, inDates: false, pending: true }; }))).toEqual(['pending_authorization']);
    expect(codesOf(run((f) => { f.authorization = { ...f.authorization, found: false, inDates: false, pending: true }; }))).toEqual(['pending_authorization']);
    expect(codesOf(run((f) => { f.authorization = { ...f.authorization, found: false, inDates: false, pending: false }; }))).toEqual(['no_authorization']);
  });

  it('passes a complete charge and counts it against the authorization', () => {
    expect(checkLine(good())).toMatchObject({ verdict: 'accepted', status: 'ready', holdReason: null, findings: [], authCounted: true });
  });

  it.each([
    ['note not signed', (f: LineFacts) => { f.noteStatus = 'draft'; }, 'note_not_signed', 'note_not_signed'],
    ['coverage not verified', (f: LineFacts) => { f.coverage.verified = false; }, 'coverage_not_verified', 'coverage_not_verified'],
    ['coverage inactive on the date', (f: LineFacts) => { f.coverage.activeOnDate = false; }, 'coverage_inactive', 'coverage_inactive_on_date_of_service'],
    ['eligibility check says inactive', (f: LineFacts) => { f.coverage.verifiedActive = false; }, 'coverage_inactive', 'coverage_inactive_on_date_of_service'],
    ['no authorization', (f: LineFacts) => { f.authorization.found = false; f.authorization.inDates = false; }, 'no_authorization', 'no_authorization'],
    ['outside authorization dates', (f: LineFacts) => { f.authorization.inDates = false; }, 'outside_authorization_dates', 'outside_authorization_dates'],
    ['authorization units used up', (f: LineFacts) => { f.authorization.usedByOthers = 142; }, 'authorization_units_used_up', 'authorization_units_used_up'],
    ['missing diagnosis', (f: LineFacts) => { f.line.diagnoses = []; }, 'missing_diagnosis', 'missing_diagnosis'],
    ['missing staff classification', (f: LineFacts) => { f.line.staff_classification = null; }, 'missing_staff_classification', 'missing_staff_classification'],
    ['duplicate', (f: LineFacts) => { f.duplicates = ['CHG-000009']; }, 'possible_duplicate', 'possible_duplicate'],
    ['overlap with another program', (f: LineFacts) => { f.overlaps = [{ number: 'CHG-000010', kind: 'part', otherProgram: true }]; }, 'possible_overlap', 'possible_overlap_with_another_program'],
    ['overlap in the same program', (f: LineFacts) => { f.overlaps = [{ number: 'CHG-000010', kind: 'full', otherProgram: false }]; }, 'possible_overlap', 'possible_overlap_with_another_program'],
    ['another source pays', (f: LineFacts) => { f.fundedElsewhere = 'County grant'; }, 'funding_conflict', 'funding_source_conflict'],
    ['code edition not in force', (f: LineFacts) => { f.edition = { from: '2026-12-01', to: null, source: 'HCPCS Coding Options' }; }, 'edition_review', 'edition_review'],
    ['rate not set', (f: LineFacts) => { f.rate.amountSet = false; }, 'rate_not_set', 'rate_not_set'],
    ['no rate at all', (f: LineFacts) => { f.rate.found = false; f.rate.amountSet = false; }, 'rate_not_set', 'rate_not_set'],
    ['daily maximum', (f: LineFacts) => { f.rate.max_units_per_day = 4; f.otherUnitsSameDay = 2; }, 'daily_maximum', 'other'],
    ['monthly maximum', (f: LineFacts) => { f.rate.max_units_per_month = 20; f.otherUnitsSameMonth = 18; }, 'monthly_maximum', 'other'],
    ['minutes missing', (f: LineFacts) => { f.units.needsMinutes = true; }, 'minutes_missing', 'duration_missing'],
  ])('holds a charge: %s', (_name, change, code, reason) => {
    const result = run(change);
    expect(result.status).toBe('held');
    expect(result.verdict).toBe('review');
    expect(codesOf(result)).toEqual([code]);
    expect(result.holdReason).toBe(reason);
    expect(result.holdDetail).toBeTruthy();
  });

  it('releases authorization units when the charge cannot use them', () => {
    expect(run((f) => { f.authorization.usedByOthers = 142; }).authCounted).toBe(false);
    expect(run((f) => { f.authorization.usedByOthers = 141; })).toMatchObject({ status: 'ready', authCounted: true });
    expect(run((f) => { f.authorization.usedByOthers = 142; }).holdDetail).toContain('covers 144 units. Other charges use 142 and this one needs 3');
  });

  it('refuses a code that is not in the library or a combination that is not listed', () => {
    expect(run((f) => { f.code = 'unknown_code'; f.line.service_code = 'G0506'; })).toMatchObject({ verdict: 'refused', status: 'held', authCounted: false });
    expect(run((f) => { f.code = 'unlisted_modifiers'; f.line.modifiers = ['U2']; }).verdict).toBe('refused');
  });

  it('holds a claim past timely filing, and only warns inside a reduced-payment step', () => {
    const terms = filingTerms({ filing_rule: 'months_after_service_month', filing_months: 6, reduction_tiers: [{ through: 9, reduce_percent: 25 }, { through: 12, reduce_percent: 50 }] }, null);
    const reduced = run((f) => { f.filing = filingStatus('2026-11-03', terms, '2027-06-15'); });
    expect(reduced).toMatchObject({ status: 'ready', verdict: 'warn' });
    expect(reduced.findings[0]).toMatchObject({ code: 'late_filing_reduction', level: 'warning' });
    const past = run((f) => { f.filing = filingStatus('2026-11-03', terms, '2027-12-01'); });
    expect(past).toMatchObject({ status: 'held', holdReason: 'past_timely_filing' });
  });

  it('holds while contract terms are not confirmed, and only warns when another coverage exists', () => {
    const held = run((f) => { f.contract.terms_confirmed = false; });
    expect(held).toMatchObject({ status: 'held', holdReason: 'unit_rule_unconfirmed' });
    const other = run((f) => { f.coverage.otherCoverage = true; });
    expect(other).toMatchObject({ status: 'ready', verdict: 'warn' });
    expect(other.findings.map((x) => x.code)).toEqual(['other_coverage']);
  });

  it('holds a charge when the staff member’s license was expired or unverified on the date of service', () => {
    const held = run((f) => { f.staff = { source: 'license', problem: 'The LCSW license expired on 2026-10-01, before the date of service 2026-11-03.', classification: null }; });
    expect(held).toMatchObject({ status: 'held', holdReason: 'staff_classification_unverified' });
    const manual = run((f) => { f.staff = { source: 'manual', problem: null, classification: f.line.staff_classification }; });
    expect(manual).toMatchObject({ status: 'ready', verdict: 'warn' });
  });

  it('lets a person accept a duplicate or overlap, and nothing else', () => {
    const accepted = run((f) => { f.duplicates = ['CHG-000009']; f.line.overrides = ['possible_duplicate']; });
    expect(accepted).toMatchObject({ status: 'ready', verdict: 'accepted' });
    expect(accepted.findings[0]).toMatchObject({ code: 'possible_duplicate', level: 'info', overridden: true });
    expect(run((f) => { f.line.diagnoses = []; f.line.overrides = ['missing_diagnosis']; }).status).toBe('held');
  });

  it('skips the authorization rule for outreach when the contract says so', () => {
    expect(run((f) => { f.authorization.found = false; f.authorization.inDates = false; f.line.is_outreach = true; f.contract.auth_exempt_outreach = true; })).toMatchObject({ status: 'ready', authCounted: false });
  });

  it('marks time too short to report as not billable', () => {
    expect(run((f) => { f.units.notReportable = true; f.line.units = 0; })).toMatchObject({ status: 'non_billable', authCounted: false });
  });

  it('lists every reason when several things are wrong', () => {
    const result = run((f) => { f.noteStatus = 'draft'; f.line.diagnoses = []; f.rate.amountSet = false; });
    expect(result.holdReasons).toEqual(['note_not_signed', 'missing_diagnosis', 'rate_not_set', 'setup_incomplete']);
    expect(result.holdReason).toBe('note_not_signed');
  });

  it('judges overlap only when both services have times', () => {
    expect(timesOverlap('09:00', '09:30', '09:15', '10:00')).toBe(true);
    expect(timesOverlap('09:00:00', '09:30:00', '09:30:00', '10:00:00')).toBe(false);
    expect(timesOverlap('09:00', null, '09:15', '10:00')).toBe(false);
  });
});

describe('CenCal timely filing (six months after the month of service, reduced in months 7 to 12)', () => {
  const terms = filingTerms({ filing_rule: 'months_after_service_month', filing_months: 6, reduction_tiers: [{ through: 9, reduce_percent: 25 }, { through: 12, reduce_percent: 50 }], timely_filing_days: 180 }, { timely_filing_days: 180 });
  it('counts months, not 180 days, and ends on the last day of the sixth month', () => {
    expect(terms.rule).toBe('months_after_service_month');
    expect(filingStatus('2026-03-03', terms, '2026-04-01')).toMatchObject({ deadline: '2026-09-30', finalDeadline: '2027-03-31', state: 'on_time', reducePercent: 0 });
    expect(filingStatus('2026-03-31', terms, '2026-09-30').state).toBe('due_soon');
  });
  it('pays 25% less in months 7 to 9, 50% less in months 10 to 12, then expects a denial', () => {
    expect(filingStatus('2026-03-03', terms, '2026-10-01')).toMatchObject({ state: 'reduced', reducePercent: 25 });
    expect(filingStatus('2026-03-03', terms, '2026-12-31')).toMatchObject({ state: 'reduced', reducePercent: 25 });
    expect(filingStatus('2026-03-03', terms, '2027-01-01')).toMatchObject({ state: 'reduced', reducePercent: 50 });
    expect(filingStatus('2026-03-03', terms, '2027-04-01')).toMatchObject({ state: 'past', reducePercent: 100 });
  });
});
