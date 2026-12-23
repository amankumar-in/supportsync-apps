// Workforce rules with no database. All people and numbers are fictional.
import { describe, expect, it } from 'vitest';
import {
  blocksAccess, buildOrgTree, credentialState, evaluateCredentialGate, evaluateTrainingGate, expiryStatus, matchLeie, matrixCell, missingSource, nextDue,
  normalizeLeadDays, parseLeie, reminderDue, requirementApplies, requirementStatus, supervisionWeeks, weekStart, type RequirementLike,
} from '../../src/modules/workforce/logic.js';

const today = '2026-12-20';

describe('credential expiry', () => {
  it('sorts an item into current, due in 90, 60, 30 days and expired', () => {
    expect(expiryStatus(null, today).status).toBe('no_expiry');
    expect(expiryStatus('2027-06-30', today).status).toBe('current');
    expect(expiryStatus('2027-03-20', today)).toMatchObject({ status: 'due_90', daysLeft: 90 });
    expect(expiryStatus('2027-03-21', today).status).toBe('current');
    expect(expiryStatus('2027-02-18', today)).toMatchObject({ status: 'due_60', daysLeft: 60 });
    expect(expiryStatus('2027-01-19', today)).toMatchObject({ status: 'due_30', daysLeft: 30 });
    expect(expiryStatus(today, today)).toMatchObject({ status: 'due_30', daysLeft: 0, label: 'Expires today' });
    expect(expiryStatus('2026-12-19', today)).toMatchObject({ status: 'expired', daysLeft: -1, label: 'Expired 1 day ago' });
  });

  it('uses the agency lead times, whatever order they were typed in', () => {
    expect(normalizeLeadDays([30, 120, 45])).toEqual([120, 45, 30]);
    expect(normalizeLeadDays([])).toEqual([90, 60, 30]);
    expect(expiryStatus('2027-04-10', today, [30, 120, 45]).status).toBe('due_90');
  });

  it('owes each reminder once', () => {
    expect(reminderDue('2027-03-01', today, [90, 60, 30], [])).toBe(90);
    expect(reminderDue('2027-03-01', today, [90, 60, 30], [90])).toBeNull();
    expect(reminderDue('2027-01-10', today, [90, 60, 30], [90, 60])).toBe(30);
    expect(reminderDue('2026-12-01', today, [90, 60, 30], [90, 60, 30])).toBe(0);
    expect(reminderDue('2028-01-01', today, [90, 60, 30], [])).toBeNull();
  });

  it('shows missing proof and waiting for verification before the expiry window', () => {
    expect(credentialState({ type: 'professional_license', expiry_date: '2028-01-01' }, today).state).toBe('missing_evidence');
    expect(credentialState({ type: 'professional_license', expiry_date: '2028-01-01', document_id: 'd1', verification_status: 'pending' }, today).state).toBe('pending_verification');
    const full = { type: 'professional_license', expiry_date: '2028-01-01', verification_status: 'verified', license_type: 'rn', license_standing: 'licensed' }; expect(credentialState(full, today).state).toBe('current');
    expect(credentialState({ ...full, expiry_date: null }, today).state).toBe('missing_expiry'); expect(credentialState({ ...full, verification_status: 'not_verified', document_id: 'd1' }, today).state).toBe('not_verified'); expect(credentialState({ ...full, license_type: null }, today).state).toBe('missing_type'); expect(credentialState({ ...full, license_standing: null }, today).state).toBe('missing_standing'); expect(credentialState({ type: 'certification', expiry_date: null, verification_status: 'verified' }, today).state).toBe('no_expiry');
    expect(credentialState({ type: 'professional_license', expiry_date: '2026-01-01', verification_status: 'verified' }, today).state).toBe('expired');
  });
});

describe('credential gate', () => {
  const creds = [
    { id: 'c1', type: 'professional_license', name: 'LCSW license', expiry_date: '2026-12-01', essential: true },
    { id: 'c2', type: 'cpr', name: 'CPR card', expiry_date: '2026-11-01', essential: false },
    { id: 'c3', type: 'tb_test', name: 'TB test', expiry_date: '2027-05-01', essential: true },
  ];
  it('warns by default and never blocks', () => {
    const result = evaluateCredentialGate(creds, {}, 'schedule', today);
    expect(result.allowed).toBe(true);
    expect(result.warnings.map((w) => w.credentialId)).toEqual(['c1']);
    expect(result.message).toContain('LCSW license expired on Dec 1, 2026');
  });
  it('blocks only the action the agency chose for that credential type', () => {
    expect(evaluateCredentialGate(creds, { professional_license: 'block_sign' }, 'schedule', today).allowed).toBe(true);
    const sign = evaluateCredentialGate(creds, { professional_license: 'block_sign' }, 'sign', today);
    expect(sign.allowed).toBe(false);
    expect(sign.message).toContain('cannot sign');
    expect(evaluateCredentialGate(creds, { professional_license: 'block_both' }, 'schedule', today).allowed).toBe(false);
  });
  it('looks at the date of the work, not today', () => {
    expect(evaluateCredentialGate(creds, { professional_license: 'block_both' }, 'schedule', '2026-11-30').allowed).toBe(true);
    expect(evaluateCredentialGate(creds, { tb_test: 'block_both' }, 'schedule', '2027-05-02').allowed).toBe(false);
  });
  it('ignores credentials that are not essential', () => {
    expect(evaluateCredentialGate([creds[1]!], { cpr: 'block_both' }, 'sign', today)).toMatchObject({ allowed: true, warnings: [], blocks: [] });
  });
});

const source = { source_type: 'plan', source_title: 'Provider manual', source_section: 'Section 4', source_url: 'https://example.invalid/manual', source_checked_on: '2026-12-01', source_checked_by: 'u-ana' };
const req = (over: Partial<RequirementLike> = {}): RequirementLike => ({ id: 'r1', course_id: 'c1', label: 'required', roles: [], program_id: null, ...source, source_verified_by: 'u-ben', source_verified_on: '2026-12-02', ...over });

describe('training requirements', () => {
  it('is confirmed only with a full source checked by one person and verified by another', () => {
    expect(requirementStatus(req())).toBe('confirmed');
    expect(requirementStatus(req({ source_verified_by: null }))).toBe('to_confirm');
    expect(requirementStatus(req({ source_verified_by: 'u-ana' }))).toBe('to_confirm');
    expect(requirementStatus(req({ source_section: null }))).toBe('to_confirm');
    expect(missingSource(req({ source_section: null, source_url: null }))).toHaveLength(2);
    expect(requirementStatus(req({ source_changed: true }))).toBe('to_confirm_source_changed');
    expect(requirementStatus(req({ label: 'recommended' }))).toBe('not_required');
  });
  it('blocks access only when confirmed, chosen and approved by the Privacy Officer', () => {
    expect(blocksAccess(req({ gate_blocking: true, gate_approved_by: 'u-po' }))).toBe(true);
    expect(blocksAccess(req({ gate_blocking: true }))).toBe(false);
    expect(blocksAccess(req({ gate_blocking: true, gate_approved_by: 'u-po', source_verified_by: null }))).toBe(false);
  });
  it('applies by role and program', () => {
    const person = { roleKey: 'care_manager', programIds: ['p-ecm'] };
    expect(requirementApplies(req(), person)).toBe(true);
    expect(requirementApplies(req({ roles: ['clinician'] }), person)).toBe(false);
    expect(requirementApplies(req({ roles: ['clinician', 'care_manager'], program_id: 'p-ecm' }), person)).toBe(true);
    expect(requirementApplies(req({ program_id: 'p-cs' }), person)).toBe(false);
    expect(requirementApplies(req({ active: false }), person)).toBe(false);
  });
});

describe('training matrix status', () => {
  it('shows due, overdue, waiting, complete, to confirm, recommended and not required', () => {
    expect(matrixCell([req()], [], 'c1', '2027-01-15', today).status).toBe('due');
    expect(matrixCell([req()], [], 'c1', '2026-12-01', today).status).toBe('overdue');
    expect(matrixCell([req()], [{ course_id: 'c1', completed_on: '2026-12-10', status: 'pending_verification' }], 'c1', '2026-12-01', today).status).toBe('pending_verification');
    expect(matrixCell([req()], [{ course_id: 'c1', completed_on: '2026-12-10', status: 'verified' }], 'c1', '2026-12-01', today)).toMatchObject({ status: 'complete', completedOn: '2026-12-10' });
    expect(matrixCell([req({ source_verified_by: null })], [], 'c1', '2026-12-01', today).status).toBe('to_confirm');
    expect(matrixCell([req({ label: 'recommended' })], [], 'c1', null, today).status).toBe('recommended');
    expect(matrixCell([], [], 'c1', null, today).status).toBe('not_required');
  });
  it('stops counting a completion once it expires, fails or is rejected', () => {
    expect(matrixCell([req()], [{ course_id: 'c1', completed_on: '2025-12-01', status: 'verified', expires_on: '2026-12-01' }], 'c1', '2026-12-01', today).status).toBe('overdue');
    expect(matrixCell([req()], [{ course_id: 'c1', completed_on: '2026-12-01', status: 'verified', passed: false }], 'c1', '2027-01-01', today).status).toBe('due');
    expect(matrixCell([req()], [{ course_id: 'c1', completed_on: '2026-12-01', status: 'rejected' }], 'c1', '2027-01-01', today).status).toBe('due');
  });
  it('schedules the next due date of a repeating course', () => {
    expect(nextDue('2026-12-20', 12)).toBe('2027-12-20');
    expect(nextDue('2028-02-29', 24)).toBe('2030-02-28');
    expect(nextDue('2026-12-20', null)).toBeNull();
  });
});

describe('training gate', () => {
  const person = { roleKey: 'care_manager', programIds: [] };
  const gate = req({ gate_blocking: true, gate_approved_by: 'u-po' });
  it('is open when nothing blocks, and closed until the blocking course is complete', () => {
    expect(evaluateTrainingGate([req()], [], person, today, 14).allowed).toBe(true);
    expect(evaluateTrainingGate([gate], [], person, today, 14)).toMatchObject({ allowed: false, missing: [{ courseId: 'c1', reason: 'not_completed' }] });
    expect(evaluateTrainingGate([gate], [{ course_id: 'c1', completed_on: '2026-12-01', status: 'verified' }], person, today, 14).allowed).toBe(true);
  });
  it('opens for a set number of days while a certificate waits for verification', () => {
    const pending = [{ course_id: 'c1', completed_on: '2026-12-10', status: 'pending_verification', created_at: '2026-12-10T18:00:00Z' }];
    expect(evaluateTrainingGate([gate], pending, person, today, 14)).toMatchObject({ allowed: true, grace: [{ courseId: 'c1', until: '2026-12-24' }] });
    expect(evaluateTrainingGate([gate], pending, person, '2026-12-25', 14).allowed).toBe(false);
  });
  it('checks a program’s trainings when someone is about to be assigned its members', () => {
    const ecm = req({ id: 'r2', course_id: 'c2', program_id: 'p-ecm', gate_blocking: true, gate_approved_by: 'u-po' });
    expect(evaluateTrainingGate([ecm], [], person, today, 14).allowed).toBe(true);
    expect(evaluateTrainingGate([ecm], [], person, today, 14, 'p-ecm').allowed).toBe(false);
    expect(evaluateTrainingGate([ecm], [], person, today, 14, 'p-cs').allowed).toBe(true);
  });
});

describe('supervision hours', () => {
  it('totals by week from Monday and notes a short week', () => {
    expect(weekStart('2026-12-20')).toBe('2026-12-14'); // Sunday belongs to the week that began Monday 14 Dec
    const weeks = supervisionWeeks([
      { date: '2026-12-14', category: 'direct_client', hours: 6, status: 'approved' }, { date: '2026-12-16', category: 'individual_supervision', hours: 1, status: 'approved' },
      { date: '2026-12-21', category: 'direct_client', hours: 4.5, status: 'submitted' }, { date: '2026-12-22', category: 'group_supervision', hours: 0.5, status: 'submitted' },
    ], { supervisionCategories: ['individual_supervision', 'group_supervision'], minSupervisionHoursPerWeek: 1, maxWorkHoursPerWeek: null });
    expect(weeks.map((w) => w.week)).toEqual(['2026-12-21', '2026-12-14']);
    expect(weeks[1]).toMatchObject({ total: 7, supervision: 1, approved: true, notes: [] });
    expect(weeks[0]).toMatchObject({ total: 5, supervision: 0.5, approved: false });
    expect(weeks[0]!.notes[0]).toContain('0.5 of 1 hour');
  });
  it('makes no judgment when the agency has set no rule', () => {
    expect(supervisionWeeks([{ date: '2026-12-14', category: 'direct_client', hours: 50 }], { supervisionCategories: [], minSupervisionHoursPerWeek: null, maxWorkHoursPerWeek: null })[0]!.notes).toEqual([]);
  });
});

describe('exclusion list matching', () => {
  const file = 'LASTNAME,FIRSTNAME,MIDNAME,BUSNAME,GENERAL,SPECIALTY,UPIN,NPI,DOB,ADDRESS,CITY,STATE,ZIP,EXCLTYPE,EXCLDATE\n"ZZTESTSON","PAT","Q","","","","","0000000000","19700101","1 MAIN ST","SANTA MARIA","CA","93454","1128a1","20200120"\n"OTHER","PERSON","","","","","","1234567893","","","","CA","","1128b4","20190101"\n';
  it('reads the public file by column name', () => {
    const rows = parseLeie(file);
    expect(rows).toHaveLength(2);
    expect(rows[0]).toMatchObject({ lastName: 'ZZTESTSON', firstName: 'PAT', exclType: '1128a1', exclDate: '20200120' });
    expect(() => parseLeie('a,b\n1,2')).toThrow(/exclusion list/);
  });
  it('finds possible matches by NPI and by first and last name', () => {
    const matches = matchLeie(parseLeie(file), [
      { userId: 'u1', name: 'Pat Zztestson' }, { userId: 'u2', name: 'Someone Else', npi: '1234567893' }, { userId: 'u3', name: 'ZZTEST Maria Lopez' }, { userId: 'u4', name: 'Preferred Name', legalName: 'Zztestson, Pat' },
    ]);
    expect(matches.map((m) => `${m.userId}:${m.basis}`).sort()).toEqual(['u1:name', 'u2:npi', 'u4:name']);
  });
});

describe('org chart', () => {
  it('builds a tree and survives a loop or a missing supervisor', () => {
    const tree = buildOrgTree([{ userId: 'a', supervisorId: null }, { userId: 'b', supervisorId: 'a' }, { userId: 'c', supervisorId: 'b' }, { userId: 'd', supervisorId: 'gone' }, { userId: 'x', supervisorId: 'y' }, { userId: 'y', supervisorId: 'x' }]);
    expect(tree.map((n) => n.person.userId).sort()).toEqual(['a', 'd', 'x', 'y']);
    expect(tree.find((n) => n.person.userId === 'a')!.reports[0]!.reports[0]!.person.userId).toBe('c');
  });
});
