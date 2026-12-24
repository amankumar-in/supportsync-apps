// Who sees what in a chart audit, whose access a review covers, and the deadlines of outside reports, with fictional people.
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import type { Ctx } from '../../src/lib/context.js';
import { reviewFingerprint, type ReviewedPerson } from '../../src/modules/compliance/program.js';
import { fixture, type Fixture } from './fixture.js';

const url = process.env.TEST_DATABASE_URL;
describe.skipIf(!url)('chart audits, access reviews and outside reports', () => {
  let f: Fixture; let act: <T = any>(ctx: Ctx, name: string, input: Record<string, unknown>) => Promise<T>; let checklist: string; let program: string; const made: Record<string, string> = {};
  const episode = async (key: string, lead: Ctx) => {
    const member = await f.engine.createRecord(f.officer, 'member', { first_name: 'Zztest', last_name: key, date_of_birth: '1970-01-01' }, { system: true });
    made[key] = (await f.engine.createRecord(f.officer, 'episode', { member_id: member.id, program_id: program, care_manager_id: lead.user.id, opened_on: '2026-11-01', enrolled_on: '2026-11-02', status: 'active' }, { system: true, quiet: true } as never)).id;
  };
  beforeAll(async () => {
    f = await fixture(url!); const { runAction } = await import('../../src/platform/actions.js'); act = (ctx, name, input) => runAction(ctx, name, input) as never;
    program = (await f.engine.createRecord(f.officer, 'program', { name: 'ZZTEST Program', type: 'ecm' }, { system: true })).id;
    await episode('one', f.worker); await episode('two', f.worker); await episode('reviewer', f.reviewer); await episode('restricted', f.worker);
    await f.db.query(`update o_episode set sensitive_tags = '{hiv}' where id = $1`, [made.restricted]);
    checklist = (await f.engine.createRecord(f.officer, 'chart_checklist', { name: 'ZZTEST Notes', questions: 'Is the note signed?\nDoes the note name a goal?' })).id;
  }, 180_000);
  afterAll(async () => { await f?.end(); });
  const start = (more: Record<string, unknown>) => act<{ audit_id: string; charts: number }>(f.officer, 'start_chart_audit', { checklist_id: checklist, draw: 'random', from: '2026-12-01', to: '2026-12-22', reviewer_id: f.reviewer.user.id, sample: 50, ...more });

  it('draws neither a restricted Episode nor one the reviewer leads', async () => {
    const audit = await start({});
    const rows = await f.db.query<{ episode_id: string }>(`select episode_id from chart_audit_chart where audit_id = $1`, [audit.audit_id]);
    expect(rows.map((r) => r.episode_id).sort()).toEqual([made.one!, made.two!].sort());
    await expect(start({ draw: 'targeted', episode_ids: [made.reviewer] })).rejects.toThrow(/reviewer leads/);
    await expect(start({ draw: 'targeted', episode_ids: [made.restricted] })).rejects.toThrow(/that you can open/);
  });

  it('lets only the reviewer and compliance open an audit, and asks for a finding where something is missing', async () => {
    const audit = await start({});
    await expect(act(f.worker, 'show_chart_audit', { audit_id: audit.audit_id })).rejects.toThrow();
    const seen = await act<{ charts: Array<{ id: string; open: boolean }> }>(f.officer, 'show_chart_audit', { audit_id: audit.audit_id });
    const [first, second] = seen.charts;
    await expect(act(f.officer, 'save_chart_review', { chart_id: first!.id, answers: { 0: 'met' }, done: true })).rejects.toThrow(/1 left/);
    await expect(act(f.officer, 'save_chart_review', { chart_id: first!.id, answers: { 0: 'met', 1: 'not_met' }, done: true })).rejects.toThrow(/Findings/);
    await act(f.officer, 'save_chart_review', { chart_id: first!.id, answers: { 0: 'met', 1: 'not_met' }, findings: 'No goal is named.', done: true });
    await act(f.officer, 'save_chart_review', { chart_id: second!.id, answers: { 0: 'met', 1: 'na' }, done: true });
    // Three answers count: two met of three. "N/A" counts for nothing.
    expect(await f.get('chart_audit', audit.audit_id)).toMatchObject({ charts: 2, reviewed: 2, score: 67 });
  });

  it('signs an access review once everybody else is decided, and proves later what was signed', async () => {
    const program_ = await import('../../src/modules/compliance/program.js');
    const review = await program_.startAccessReview(f.officer); const people = review.people as ReviewedPerson[];
    expect(people).toHaveLength(4);
    await expect(program_.decideAccess(f.officer, review.id, f.officer.user.id, 'keep', null)).rejects.toThrow(/Another person/);
    await expect(program_.decideAccess(f.officer, review.id, f.worker.user.id, 'remove', null)).rejects.toThrow(/Enter why/);
    await expect(program_.signAccessReview(f.officer, review.id)).rejects.toThrow(/3 left/);
    await program_.decideAccess(f.officer, review.id, f.worker.user.id, 'remove', 'Left the agency.');
    for (const p of [f.backup, f.reviewer]) await program_.decideAccess(f.officer, review.id, p.user.id, 'keep', null);
    const signed = await program_.signAccessReview(f.officer, review.id); const then = (await f.get('access_review', review.id)).people as ReviewedPerson[]; const at = new Date(signed.signed_at as string).toISOString();
    expect(reviewFingerprint(signed.number, then, String(signed.signer_name), at)).toBe(signed.fingerprint);
    expect(reviewFingerprint(signed.number, then.map((p) => ({ ...p, decision: 'keep' as const })), String(signed.signer_name), at)).not.toBe(signed.fingerprint);
    expect(await f.openTasks(`access_review:${review.id}:`)).toMatchObject([{ assignee_id: f.backup.user.id, due_date: '2026-12-22' }]);
  });

  it('asks for the facts of an incident type and counts each outside report from its own start', async () => {
    await act(f.officer, 'save_incident_type', { type: 'fall_or_injury', required: ['injuries'], supervisor: false, mandated: false, checklist: [], reports: [{ to: 'ZZTEST Plan', amount: 24, unit: 'hours', from: 'occurred', source: 'ZZTEST contract 4.2' }, { to: 'ZZTEST Office', amount: 2, unit: 'business_days', from: 'submitted' }] });
    const r = await f.engine.createRecord(f.worker, 'incident_report', { member_id: f.member, type: 'fall_or_injury', severity: 'moderate', occurred_at: '2026-12-22T17:00:00Z', place: 'community', description: 'The member slipped.', immediate_action: 'First aid.' });
    await expect(f.steps(f.worker, 'incident_report', r.id, 'submit')).rejects.toThrow(/Injuries/);
    await f.engine.updateRecord(f.worker, 'incident_report', r.id, { injuries: 'A bruise.' });
    await f.steps(f.worker, 'incident_report', r.id, 'submit');
    const reports = (await f.get('incident_report', r.id)).outside_reports as Array<{ to: string; due: string; confirmed: boolean }>;
    // Wednesday and Thursday the 24th: the second period ends with the last minute of its last working day, Pacific time.
    expect(reports).toMatchObject([{ to: 'ZZTEST Plan', due: '2026-12-23T17:00:00.000Z', confirmed: true }, { to: 'ZZTEST Office', due: '2026-12-25T07:59:00.000Z', confirmed: false }]);
  });
});
