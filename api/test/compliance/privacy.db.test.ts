// Privacy incidents end to end with fictional people: report, triage, evidence, health plan deadline, breach, notices, review and closing.
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import type { Ctx } from '../../src/lib/context.js';
import { fixture, type Fixture } from './fixture.js';

const url = process.env.TEST_DATABASE_URL;
const PI = 'privacy_incident' as const;
describe.skipIf(!url)('privacy incidents', () => {
  let f: Fixture; let officer: Ctx; let worker: Ctx; let payer: string;
  let privacy: typeof import('../../src/modules/compliance/privacy.js'); let notices: typeof import('../../src/modules/compliance/notices.js'); let affected: typeof import('../../src/modules/compliance/affected.js'); let evidence: typeof import('../../src/modules/compliance/evidence.js'); let work: typeof import('../../src/modules/compliance/work.js');
  const step = (id: string, key: string, input: Record<string, unknown> = {}, ctx: Ctx = officer) => f.steps(ctx, PI, id, key, input);
  const report = async (input: Partial<Parameters<typeof privacy.reportConcern>[1]> = {}) => {
    const { number } = await privacy.reportConcern(worker, { category: 'sent_to_the_wrong_person', what_happened: 'A letter went to the wrong address.', ...input });
    const [row] = await f.db.query<{ id: string }>(`select id from o_privacy_incident where agency_id = $1 and number = $2`, [f.agencyId, number]);
    await expect.poll(async () => (await f.get(PI, row!.id)).triage_due).toBeTruthy(); return row!.id;
  };
  const triage = { severity: '2', category: 'sent_to_the_wrong_person', phi_involved: 'yes', discovered_at: '2026-12-21T20:00:00Z', california: 'yes' };
  const toDecision = async (id: string, level = 'medium') => {
    await step(id, 'triage', triage); await step(id, 'contain', { containment: 'Letter returned.', contained_on: '2026-12-22' });
    await step(id, 'assess', Object.fromEntries(['information', 'recipient', 'acquired', 'mitigation'].flatMap((k) => [[`risk_${k}`, 'x'], [`risk_${k}_level`, level]])));
  };
  const letter = (text: string) => text.replaceAll(/\[(?!Member name\])[^\]]+\]/g, 'Fictional words');

  beforeAll(async () => {
    f = await fixture(url!); ({ officer, worker } = f);
    privacy = await import('../../src/modules/compliance/privacy.js'); notices = await import('../../src/modules/compliance/notices.js'); affected = await import('../../src/modules/compliance/affected.js'); evidence = await import('../../src/modules/compliance/evidence.js'); work = await import('../../src/modules/compliance/work.js');
    payer = (await f.engine.createRecord(officer, 'payer', { name: 'ZZTEST Health Plan', type: 'medi_cal_mcp' }, { system: true })).id;
    await f.engine.createRecord(officer, 'coverage', { member_id: f.member, payer_id: payer, effective_date: '2026-01-01', member_number_text: 'ZZ1' }, { system: true });
    await f.engine.createRecord(officer, 'plan_requirement', { payer_id: payer, source: 'ZZTEST manual', incident_hours: 24, incident_source: 'Section 9', grievances: 'plan' }, { system: true });
  }, 180_000);
  afterAll(async () => { await f?.end(); });

  it('takes a report from anyone, refuses identifiers, and links the records the reporter named', async () => {
    await expect(privacy.reportConcern(worker, { category: 'other', what_happened: 'Letter for 12345678A' })).rejects.toThrow(/Medi-Cal number/);
    await expect(privacy.reportConcern(worker, { category: 'other', what_happened: 'x', reported_from: 'member' })).rejects.toThrow(/member who reported/);
    const id = await report({ device: 'Laptop 7' }); await affected.addAffected(officer, id, [f.member], 'chosen');
    // Reported 10 am; four working hours later is 2 pm the same day. While information is exposed it is one hour.
    expect(new Date(String((await f.get(PI, id)).triage_due)).toISOString()).toBe('2026-12-22T22:00:00.000Z');
    const exposed = await report({ ongoing: true }); const due = new Date(String((await f.get(PI, exposed)).triage_due)).getTime(); expect(Math.abs(due - Date.parse('2026-12-22T19:00:00Z'))).toBeLessThan(60_000);
    // A higher severity shortens the clock before anybody has taken it up.
    expect(new Date(String((await step(id, 'severity', { severity: '1', why: 'Many people' })).triage_due)).getTime()).toBeLessThan(Date.parse('2026-12-22T19:05:00Z'));
  });

  it('hands an incident nobody took up to the backup', async () => {
    const id = await report({ ongoing: true }); f.setNow('2026-12-22T19:30:00Z');
    await work.complianceUpkeep(f.agencyId);
    const [t] = await f.openTasks(`${PI}:${id}:triage_late`); expect(t).toMatchObject({ assignee_id: f.backup.user.id }); expect(t!.subject).toMatch(/^Triage overdue privacy incident/);
    f.setNow('2026-12-22T18:00:00Z'); await step(id, 'triage', { severity: '3', category: 'other', phi_involved: 'no', discovered_at: '2026-12-22T17:00:00Z' }); expect(await f.openTasks(`${PI}:${id}:triage_late`)).toHaveLength(0);
  });

  it('asks for the health plan report within its hours as soon as a member is listed, before any breach decision', async () => {
    const id = await report(); await expect(step(id, 'triage', { ...triage, discovered_at: undefined })).rejects.toThrow(/Discovered is required/);
    await step(id, 'triage', triage); expect(await f.openTasks(`${PI}:${id}:notify`)).toHaveLength(0);
    await affected.addAffected(officer, id, [f.member], 'chosen'); await notices.syncNotices(officer, id);
    const [line] = await notices.outsideLines(officer, await f.get(PI, id));
    expect(line).toMatchObject({ key: `plan:${payer}`, due: '2026-12-22', at: '2026-12-22T20:00:00.000Z', confirmed: false, required: true }); expect(line!.basis).toContain('ZZTEST manual, Section 9');
    expect(await f.openTasks(`${PI}:${id}:notify`)).toMatchObject([{ subject: expect.stringMatching(/^Notify ZZTEST Health Plan about privacy incident PI-/), due_date: '2026-12-22' }]);
    const sent = { line: `plan:${payer}`, method: 'email', sent_at: '2026-12-22T17:30:00Z', contains_phi: 'yes', reference: 'ZZ-1' };
    await expect(step(id, 'outside', { ...sent, reference: '' })).rejects.toThrow(/Proof is required/);
    await expect(step(id, 'outside', sent)).rejects.toThrow(/agreed on as secure/);
    await step(id, 'outside', { ...sent, method: 'plan_portal' }); expect(await f.openTasks(`${PI}:${id}:notify`)).toHaveLength(0);
    // Not a breach: nothing more is due, and the plan's line stays with its proof.
    await step(id, 'contain', { containment: 'x', contained_on: '2026-12-22' }); await step(id, 'assess', Object.fromEntries(['information', 'recipient', 'acquired', 'mitigation'].flatMap((k) => [[`risk_${k}`, 'x'], [`risk_${k}_level`, k === 'acquired' ? 'high' : 'low']])));
    await expect(step(id, 'decide', { decision: 'low_probability', decision_reason: 'x' })).rejects.toThrow(/Why the probability is low/);
    const decided = await step(id, 'decide', { decision: 'low_probability', decision_reason: 'Returned unopened.', decision_explain: 'The recipient is bound by the same rules.' });
    expect(decided).toMatchObject({ stage: 'review', notice_due: null }); expect(decided.decision_reason).toContain('bound by the same rules');
    expect((await step(id, 'close')).stage).toBe('closed');
  });

  it('closes a breach only when every notice is sent, each complete and safe', async () => {
    const id = await report();
    const held = (await f.engine.createRecord(officer, 'member', { first_name: 'Zztest', last_name: 'Cruz', date_of_birth: '1990-01-01', safety_hold: true }, { system: true })).id; const third = (await f.engine.createRecord(officer, 'member', { first_name: 'Zztest', last_name: 'Ives', date_of_birth: '1991-01-01', street: '1 Example St', city: 'Goleta', state: 'CA', zip: '93117' }, { system: true })).id;
    await toDecision(id); expect((await f.get(PI, id)).notice_due).toBe('2027-01-20'); // 30 days, California; the federal limit is later
    await expect(step(id, 'decide', { decision: 'breach', california: 'yes', went_to: 'x', went_kinds: ['general_medical'], decision_reason: 'x' })).rejects.toThrow(/members affected/);
    await affected.addAffected(officer, id, [f.member, held, third], 'chosen'); await notices.syncNotices(officer, id);
    await step(id, 'decide', { decision: 'breach', california: 'yes', went_to: 'ZZTEST wrong clinic', went_kinds: ['general_medical'], decision_reason: 'Opened by the recipient.' });
    const tasks = (await f.openTasks(`${PI}:${id}:notice:`)).map((t) => t.subject); expect(tasks).toHaveLength(3); expect(tasks.filter((t) => t.startsWith('Arrange safe delivery'))).toHaveLength(1);
    await expect(affected.addAffected(officer, id, [f.member], 'chosen')).rejects.toThrow(/final/);
    await expect(step(id, 'close')).rejects.toThrow(/member notices \(3\), notice to ZZTEST Health Plan, notice to Federal regulator \(HHS\), post-incident review/);
    const list = await affected.affectedOf(officer, id); const row = (last: string) => list.find((a) => a.name.endsWith(last))!;
    expect(row('Cruz')).toMatchObject({ mail_to: null, safe: 'Safety hold' }); expect(row('Ives').mail_to).toBe('1 Example St, Goleta, CA 93117');
    const draft = notices.noticeDraft(officer, await f.get(PI, id)); const good = letter(draft); const by = { method: 'mail', sent_on: '2026-12-22' };
    await expect(notices.sendMemberNotices(officer, id, { ...by, row_ids: [row('Hale').id], letter: draft })).rejects.toThrow(/Still to write in the letter: Describe what happened/);
    await expect(notices.sendMemberNotices(officer, id, { ...by, row_ids: [row('Hale').id], letter: 'Dear Zztest, what happened.' })).rejects.toThrow(/must say: What happened/);
    await expect(notices.sendMemberNotices(officer, id, { ...by, row_ids: [row('Hale').id, row('Ives').id], letter: `${good}\nMedi-Cal 12345678A` })).rejects.toThrow(/Medi-Cal number/);
    await expect(notices.sendMemberNotices(officer, id, { ...by, method: 'email', row_ids: [row('Hale').id], letter: good })).rejects.toThrow(/agreed to electronic/);
    await expect(notices.sendMemberNotices(officer, id, { ...by, method: 'phone_call', row_ids: [row('Hale').id] })).rejects.toThrow(/must be in writing/);
    await expect(notices.sendMemberNotices(officer, id, { ...by, row_ids: [row('Cruz').id], letter: good })).rejects.toThrow(/delivered safely/);
    await notices.sendMemberNotices(officer, id, { ...by, row_ids: [row('Hale').id, row('Ives').id], letter: good }); await notices.sendMemberNotices(officer, id, { ...by, method: 'in_person', row_ids: [row('Cruz').id], letter: good, safe_note: 'Handed over at the office.' });
    expect(await f.openTasks(`${PI}:${id}:notice`)).toHaveLength(0);
    const letters = await f.db.query<{ content: string }>(`select x.content from doc_text x join privacy_affected a on a.document_id = x.document_id where a.incident_id = $1`, [id]); expect(letters).toHaveLength(3); expect(letters.map((l) => l.content).join()).toContain('Dear Zztest Hale'); expect(letters.map((l) => l.content).join()).not.toContain('[Member name]');
    await step(id, 'outside', { line: `plan:${payer}`, method: 'plan_portal', sent_at: '2026-12-22T17:30:00Z', contains_phi: 'no', reference: 'ZZ-2' }); await step(id, 'outside', { line: 'hhs', method: 'plan_portal', sent_at: '2026-12-22T17:30:00Z', contains_phi: 'no', reference: 'ZZ-3' });
    await step(id, 'review', { timeline: 'x', root_cause: 'x', fixes: 'x', tests_added: 'x', lessons: 'y' });
    expect((await step(id, 'close')).stage).toBe('closed'); expect(await work.breachLog(officer, 2026)).toHaveLength(1);
    const sheet = await notices.affectedReport(officer, id); expect(sheet.csv).toContain('ZZTEST Health Plan'); expect(sheet.csv).not.toMatch(/Safety hold/i); await expect(notices.affectedReport(worker, id)).rejects.toThrow();
  });

  it('limits a spoken law enforcement delay to 30 days and shows it on the clocks', async () => {
    const id = await report(); await step(id, 'triage', triage); const ask = { delay_basis: 'ZZTEST Police', delay_official: 'Zztest Officer', delay_form: 'oral', delay_stated_on: '2026-12-22' };
    await expect(step(id, 'delay', { ...ask, delay_until: '2027-02-10' })).rejects.toThrow(/An oral request can delay the notice for up to 30 days, until Jan 21, 2027/);
    expect((await step(id, 'delay', { ...ask, delay_until: '2027-01-21' })).notice_due).toBe('2027-01-21');
    expect((await notices.incidentClocks(officer, await f.get(PI, id))).find((c) => c.key === 'federal')).toMatchObject({ paused_until: '2027-01-21', due: '2027-02-19' });
    expect((await step(id, 'delay', { ...ask, delay_form: 'written', delay_until: '2027-03-01' })).notice_due).toBe('2027-03-01');
    expect((await step(id, 'delay_end', { why: 'Released' })).notice_due).toBe('2027-01-20');
  });

  it('keeps the evidence as it was, with a fingerprint that shows a change', async () => {
    const id = await report({ subject_user_id: worker.user.id, member_ids: undefined });
    await expect.poll(async () => (await evidence.evidenceOf(officer, id)).length).toBe(1);
    await affected.addAffected(officer, id, [f.member], 'chosen'); await step(id, 'evidence', { from: '2026-12-01', to: '2026-12-22', why: 'After listing members' });
    const kept = await evidence.evidenceOf(officer, id); expect(kept[1]!.versions).toBe(1);
    const file = await evidence.evidenceFile(officer, await f.get(PI, id), kept[1]!.id); expect(file.csv).toContain('Hale');
    await expect(evidence.evidenceFile(worker, await f.get(PI, id), kept[1]!.id)).rejects.toThrow();
    await f.db.query(`update privacy_evidence set content = jsonb_set(content, '{versions}', '[]') where id = $1`, [kept[1]!.id]);
    await expect(evidence.evidenceFile(officer, await f.get(PI, id), kept[1]!.id)).rejects.toThrow(/This evidence has changed since it was saved/);
  });

  it('opens one incident for a detected event, adds repeats to it, and closes a false alarm only with a reason', async () => {
    const signal = { rule: 'unusual_access', rule_name: 'Unusual number of records opened', severity: '1' as const, category: 'seen_by_the_wrong_person', what_happened: 'A person opened far more records than usual.', facts: [{ name: 'Records opened', value: 214 }], user_id: worker.user.id, ip: '203.0.113.9', same: `${worker.user.id}:2026-12-22` };
    const [a, b] = await Promise.all([privacy.openDetectedIncident(f.agencyId, signal), privacy.openDetectedIncident(f.agencyId, signal)]);
    expect(a.id).toBe(b.id); expect([a.created, b.created].filter(Boolean)).toHaveLength(1);
    const r = await f.get(PI, a.id); expect(r).toMatchObject({ severity: '1', source: 'Detected', rule_name: signal.rule_name, subject_user_id: worker.user.id }); expect((r.rule_facts as { seen: unknown[] }).seen).toHaveLength(2);
    await expect(privacy.openDetectedIncident(f.agencyId, { ...signal, same: 'x', what_happened: 'Record of 12345678A' })).rejects.toThrow(/Medi-Cal number/);
    await expect(step(a.id, 'false_alarm', {})).rejects.toThrow(/Reason is required/);
    expect(await step(a.id, 'false_alarm', { false_alarm_reason: 'Planned chart review.' })).toMatchObject({ stage: 'closed', false_alarm: true });
    expect((await privacy.openDetectedIncident(f.agencyId, signal)).id).not.toBe(a.id);
  });

  it('logs attempts that reached nothing as closed lines without a task', async () => {
    expect(await privacy.logAttempts(officer, [{ what_happened: 'Blocked sign-in attempts from one network', from: '2026-12-20', to: '2026-12-21', attempts: 340 }, { what_happened: 'Port scan', from: '2026-12-21', attempts: 1 }])).toEqual({ added: 2 });
    await expect(privacy.logAttempts(officer, [{ what_happened: 'x', from: '2027-01-01', attempts: 1 }])).rejects.toThrow(/Line 1: check the dates/);
    const rows = await f.db.query<{ id: string; stage: string }>(`select id, stage from o_privacy_incident where agency_id = $1 and attempts is not null`, [f.agencyId]); expect(rows.every((r) => r.stage === 'closed')).toBe(true); expect(await f.openTasks(`${PI}:${rows[0]!.id}`)).toHaveLength(0);
  });
});
