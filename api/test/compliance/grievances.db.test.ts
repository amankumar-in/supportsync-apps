// Grievances and appeals with fictional people: the health plan's way and its clocks, written consent, the levels of an appeal, letters, reports.
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import type { Ctx } from '../../src/lib/context.js';
import { appealDates, datesFrom } from '../../src/modules/compliance/appeals.js';
import type { PlanRequirement } from '../../src/modules/compliance/plans.js';
import { fixture, type Fixture } from './fixture.js';

describe('the dates of an appeal', () => {
  const terms = { appeal_days: 60, source: 'ZZTEST manual', source_edition: '2027', grievance_source: 'Section 2', confirmed: false } as PlanRequirement;
  it('counts from the notice, and gives no date without the notice or the plan’s days', () => {
    expect(datesFrom(terms, '2026-12-01')).toMatchObject({ appeal_by: '2027-01-30', source: 'ZZTEST manual 2027, Section 2', confirmed: false });
    expect(datesFrom(terms, null).appeal_by).toBeNull(); expect(datesFrom(null, '2026-12-01').appeal_by).toBeNull();
  });
  it('lets services continue only when they are reduced or ended: 10 days, or the day of the change when that is later', () => {
    expect(datesFrom(terms, '2026-12-01', '2026-12-05', 'reduced').continue_by).toBe('2026-12-11');
    expect(datesFrom(terms, '2026-12-01', '2026-12-20', 'ended').continue_by).toBe('2026-12-20');
    expect(datesFrom(terms, '2026-12-01', '2026-12-20', 'denied').continue_by).toBeNull();
  });
});

const url = process.env.TEST_DATABASE_URL;
describe.skipIf(!url)('grievances and appeals', () => {
  let f: Fixture; let officer: Ctx; let backup: Ctx; let worker: Ctx; let member: string; let payer: string; let engine: Fixture['engine']; let get: Fixture['get']; let steps: Fixture['steps']; let db: Fixture['db'];
  beforeAll(async () => {
    f = await fixture(url!); ({ officer, backup, worker, member, engine, get, steps, db } = f); await import('../../src/modules/compliance/work.js');
    payer = (await engine.createRecord(officer, 'payer', { name: 'ZZTEST Plan', type: 'medi_cal_mcp', status: 'active' }, { system: true })).id;
    await engine.createRecord(officer, 'coverage', { member_id: member, payer_id: payer, effective_date: '2026-01-01', status: 'active' }, { system: true });
    await engine.createRecord(officer, 'plan_requirement', { payer_id: payer, source: 'ZZTEST manual', grievances: 'plan', refer_business_days: 1, ack_days: 5, resolution_days: 30, expedited_hours: 72, appeal_days: 60, hearing_days: 120, grievance_phone: '8055550199', grievance_source: 'Section 2' }, { system: true });
  }, 180_000);
  afterAll(async () => { await f?.end(); });
  const create = async (more: Record<string, unknown>) => { const g = await engine.createRecord(worker, 'grievance', { kind: 'grievance', member_id: member, received_on: '2026-12-22', method: 'phone_call', category: 'access_to_services', own_words: 'ZZTEST nobody called.', ...more }); await expect.poll(async () => (await get('grievance', g.id)).assigned_to).toBeTruthy(); return g.id; };
  const open = async (ctx: Ctx, id: string) => (await f.flow.openSteps(ctx, f.STEPS.grievance, await get('grievance', id))).map((s) => s.key);
  const proof = async (id: string) => (await (await import('../../src/modules/documents/files.js')).createDocumentFromBuffer(officer, Buffer.from('%PDF-1.4 zztest'), { name: 'ZZTEST consent.pdf', mime: 'application/pdf', kind: 'file', links: [{ object: 'grievance', recordId: id }] } as never)).id;

  it('goes the health plan’s way, with the plan’s clock from the day it was sent', async () => {
    const id = await create({});
    expect(await get('grievance', id)).toMatchObject({ handled_by: 'plan', payer_id: payer, send_by: '2026-12-23', resolution_due: null, ack_due: null });
    expect((await f.openTasks(`grievance:${id}:`))[0]!.subject).toMatch(/^Send to the health plan: grievance GRV-/);
    expect(await open(officer, id)).not.toContain('acknowledge');
    // The agency files only with the member's written consent, 42 CFR 438.402(c)(1)(ii).
    const sent = { payer_id: payer, plan_filed_on: '2026-12-22', plan_method: 'phone_call', plan_reference: 'ZZ-77' };
    await expect(steps(officer, 'grievance', id, 'plan', { ...sent, plan_filer: 'agency' })).rejects.toThrow(/signed the consent is required/);
    await expect(steps(officer, 'grievance', id, 'plan', { ...sent, plan_filer: 'agency', consent_on: '2026-12-22' })).rejects.toThrow(/written consent is required/);
    await expect(steps(officer, 'grievance', id, 'plan', { ...sent, plan_filer: 'member', plan_reference: null })).rejects.toThrow(/is required/i);
    expect(await steps(officer, 'grievance', id, 'plan', { ...sent, plan_filer: 'agency', consent_on: '2026-12-21', consent_file_id: await proof(id) })).toMatchObject({ status: 'with_plan', resolution_due: '2027-01-21' });
    expect((await f.openTasks(`grievance:${id}:`)).map((t) => t.subject)[0]).toMatch(/^Record the health plan’s decision/);
    // A grievance has no hearing after it; only the plan's own answer is recorded, by a person.
    expect(await steps(officer, 'grievance', id, 'plan_decision', { plan_decided_on: '2026-12-22', outcome: 'substantiated', resolution: 'ZZTEST the plan will call.' })).toMatchObject({ status: 'resolved', hearing_by: null });
    expect(await open(officer, id)).not.toContain('level'); expect((await steps(officer, 'grievance', id, 'close')).status).toBe('closed');
  });

  it('keeps a complaint about privacy, and opens one privacy incident from it', async () => {
    const id = await create({ category: 'privacy' }); expect((await get('grievance', id)).handled_by).toBe('agency');
    const r = await steps(officer, 'grievance', id, 'privacy', { category: 'other', what_happened: 'A letter went to an old address.' }); expect(r.privacy_incident_id).toBeTruthy(); expect(await open(officer, id)).not.toContain('privacy');
    await expect(steps(officer, 'grievance', id, 'handling', { handled_by: 'agency', reason: 'x' })).rejects.toThrow(/is already deciding it/);
    expect(await steps(officer, 'grievance', id, 'handling', { handled_by: 'plan', payer_id: payer, reason: 'The plan asked for it.' })).toMatchObject({ handled_by: 'plan', status: 'received' });
  });

  it('takes an appeal of an ended service to a hearing, and records each level', async () => {
    const id = await create({ kind: 'appeal', category: 'service_denied_reduced_or_ended', decision_type: 'ended', service_appealed: 'Personal care', notice_on: '2026-12-15', effective_on: '2026-12-30' });
    expect(await get('grievance', id)).toMatchObject({ handled_by: 'plan', appeal_by: '2027-02-13', continue_by: '2026-12-30' });
    await engine.updateRecord(officer, 'grievance', id, { notice_on: '2026-12-16' }); await expect.poll(async () => (await get('grievance', id)).appeal_by).toBe('2027-02-14');
    // Copies for the appeal are free, Health and Safety Code 123110(d).
    const ran = await f.flow.runStep(officer, 'grievance', f.STEPS.grievance, id, 'records', { benefit_program: 'medi_cal' });
    expect(await get('records_request', ran.go!.split('/').pop()!)).toMatchObject({ for_benefits: true, benefit_program: 'medi_cal', grievance_id: id }); expect(await open(officer, id)).not.toContain('records');
    await steps(officer, 'grievance', id, 'plan', { payer_id: payer, plan_filer: 'member', plan_filed_on: '2026-12-22', plan_method: 'mail', plan_reference: 'ZZ-1' });
    expect(await open(officer, id)).not.toContain('level');
    f.setNow('2027-01-25T18:00:00Z');
    try {
      // The plan is late, so the hearing need not wait for its answer: 42 CFR 438.408(f)(1)(i).
      expect(await open(officer, id)).toContain('level');
      expect((await (await import('../../src/modules/compliance/grievances.js')).grievanceExtras(officer, await get('grievance', id))).problem).toMatch(/did not answer in time/);
      expect(await steps(officer, 'grievance', id, 'plan_decision', { plan_decided_on: '2027-01-25', outcome: 'upheld', resolution: 'ZZTEST not needed.' })).toMatchObject({ hearing_by: '2027-05-25' });
      expect((await f.openTasks(`grievance:${id}:`))[0]).toMatchObject({ due_date: '2027-05-25' });
      expect((await steps(officer, 'grievance', id, 'level', { level: 'state_hearing', filed_on: '2027-01-25', reference: 'H-1' })).status).toBe('next_level');
      const won = await steps(officer, 'grievance', id, 'level_decision', { decided_on: '2027-01-25', outcome: 'overturned', note: 'ZZTEST services go on.' });
      expect(won).toMatchObject({ status: 'resolved', outcome: 'overturned' }); expect((won.levels as Array<Record<string, unknown>>).map((l) => [l.level, l.outcome])).toEqual([['health_plan', 'upheld'], ['state_hearing', 'overturned']]);
    } finally { f.setNow('2026-12-22T18:00:00Z'); }
  });

  it('starts a letter from the agency’s own text in the member’s language, and says so when there is none', async () => {
    await engine.updateRecord(officer, 'member', member, { written_language: 'spanish' }, { system: true });
    const id = await create({ category: 'privacy' }); const ask = async () => (await f.flow.openSteps(officer, f.STEPS.grievance, await get('grievance', id))).find((s) => s.key === 'acknowledge')!.asks.find((a) => a.key === 'letter')!;
    expect((await ask()).help).toMatch(/No active Spanish letter is on file/);
    await engine.createRecord(officer, 'document_template', { name: 'ZZTEST carta', kind: 'letter', status: 'active', language: 'Spanish', letter_use: 'grievance_received', body: 'Recibimos su queja {{record.number}}.' }, { system: true });
    expect(await ask()).toMatchObject({ initial: `Recibimos su queja ${(await get('grievance', id)).number}.`, help: 'From the letter “ZZTEST carta”.' });
  });

  it('puts a grievance in a records packet only when the Privacy Officer adds it, without the review behind it', async () => {
    const g = await create({ category: 'privacy', own_words: 'ZZTEST my letter was opened.' }); await db.query(`update o_grievance set findings = 'ZZTEST internal findings' where id = $1`, [g]);
    const r = await engine.createRecord(officer, 'records_request', { member_id: member, kind: 'copies', requester: 'member', received_on: '2026-12-22', method: 'phone_call' }, { system: true }); await steps(officer, 'records_request', r.id, 'gather');
    const { itemsOf } = await import('../../src/modules/compliance/packet.js'); const inside = async () => (await itemsOf(officer, r.id)).filter((i) => i.object === 'grievance').map((i) => i.record_id);
    expect(await inside()).toEqual([]); await expect(steps(worker, 'records_request', r.id, 'grievances', { grievance_ids: [g], reason: 'x' })).rejects.toThrow();
    await steps(officer, 'records_request', r.id, 'grievances', { grievance_ids: [g], reason: 'The member asked for it.' }); expect(await inside()).toEqual([g]);
    await steps(officer, 'records_request', r.id, 'gather'); expect(await inside()).toEqual([g]);
    const packet = await steps(officer, 'records_request', r.id, 'packet'); expect(packet.status).toBe('ready');
    const { extractText } = await import('../../src/modules/documents/text.js'); const [d] = await db.query<{ sha256: string }>(`select sha256 from o_document where id = $1`, [packet.packet_id]);
const { mkdtempSync, writeFileSync } = await import('node:fs'); const file = `${mkdtempSync('/tmp/zz-')}/p.pdf`; writeFileSync(file, await (await import('../../src/modules/documents/storage.js')).readBlob(f.agencyId, d!.sha256));
    const words = (await extractText(file, 'application/pdf'))!.text; expect(words).toContain('my letter was opened'); expect(words).not.toContain('internal findings');
  });

  it('sends an overdue grievance to the supervisor and the Privacy Officer, once', async () => {
    const id = await create({ subject_user_id: worker.user.id }); await steps(officer, 'grievance', id, 'assign', { assigned_to: backup.user.id });
    f.setNow('2026-12-30T18:00:00Z');
    try { const { complianceUpkeep } = await import('../../src/modules/compliance/work.js'); await complianceUpkeep(f.agencyId); await complianceUpkeep(f.agencyId);
      const late = (await f.openTasks(`grievance:${id}:late`)); expect(late.filter((t) => t.assignee_id === officer.user.id)).toHaveLength(1);
    } finally { f.setNow('2026-12-22T18:00:00Z'); }
  });

  it('counts by plan and outcome, and exports the log only to people who run compliance', async () => {
    const m = await import('../../src/modules/compliance/grievance-report.js');
    for (const by of m.GRIEVANCE_BY) { const { rows, total } = await m.grievanceReport(officer, by, '2026-01-01', '2027-12-31', '2027-02-01'); expect(rows.reduce((n, x) => n + x.grievances + x.appeals, 0)).toBe(total.grievances + total.appeals); }
    const { rows } = await m.grievanceReport(officer, 'plan', '2026-01-01', '2027-12-31', '2027-02-01'); expect(rows[0]).toMatchObject({ name: 'ZZTEST Plan', appeals: 1 });
    const log = await m.grievanceLog(officer, '2026-01-01', '2027-12-31'); const csv = log.bytes.toString(); expect(csv).toContain('ZZ-77'); expect(csv).toMatch(/State hearing 2027-01-25, Appeal granted/);
    await expect(m.grievanceLog(worker, '2026-01-01', '2027-12-31')).rejects.toThrow(/role/); await expect(m.grievanceReport(worker, 'plan', '2026-01-01', '2027-12-31', '2027-02-01')).rejects.toThrow(/role/);
  });
  it('writes the log in a plan’s own columns once the plan confirmed them', async () => {
    const m = await import('../../src/modules/compliance/grievance-report.js'); const l = await import('../../src/modules/compliance/grievance-layout.js'); const { runAction } = await import('../../src/platform/actions.js');
    const read = await l.readLayout(officer, Buffer.from('Case Number,Enrollee Name,Date Received,Disposition,Days to Resolve,Reporting Entity,Internal Use\n'), 'plan.csv');
    expect(read.columns.map((c) => c.field)).toEqual(['number', 'member', 'received_on', 'outcome', 'days', null, null]); await expect(l.readLayout(worker, Buffer.from('a,b'), 'x.csv')).rejects.toThrow(/role/);
    const columns = read.columns.map((c) => (c.heading === 'Reporting Entity' ? { ...c, text: 'ZZTEST Agency' } : c.field === 'outcome' ? { ...c, words: { 'Appeal granted': 'OVERTURNED' } } : c)); const save = (more: object) => runAction(officer, 'save_grievance_layout', { payer_id: payer, edition: 'Template 2026', file_type: 'csv', date_format: 'MMDDYYYY', columns, ...more });
    const lines = async () => (await m.grievanceLog(officer, '2026-01-01', '2027-12-31', payer)).bytes.toString().replace('\uFEFF', '').split('\r\n');
    await save({}); expect((await lines())[0]).toMatch(/^Number,Type,Priority/); await expect(save({ confirmed_with: 'ZZTEST Plan, provider relations' })).rejects.toThrow('Date confirmed is required');
    await save({ confirmed_with: 'ZZTEST Plan, provider relations', confirmed_on: '2026-12-01' }); const [head, first] = await lines(); expect(head).toBe('Case Number,Enrollee Name,Date Received,Disposition,Days to Resolve,Reporting Entity,Internal Use'); expect(first).toMatch(/^GRV-\d+,.*,\d{8},.*,ZZTEST Agency,$/);
    await save({ file_type: 'xlsx', confirmed_with: 'ZZTEST Plan', confirmed_on: '2026-12-01' }); const book = await m.grievanceLog(officer, '2026-01-01', '2027-12-31', payer); expect(book.name).toMatch(/ZZTEST Plan .*\.xlsx$/); const { readTable } = await import('../../src/modules/exchange/table.js'); expect((await readTable(book.bytes, book.name)).headers[1]).toBe('Enrollee Name');
    await runAction(officer, 'delete_grievance_layout', { payer_id: payer }); expect((await lines())[0]).toMatch(/^Number,Type,Priority/);
  });
  it('gives another screen the last day to appeal', async () => { expect(await appealDates(officer, payer, '2026-12-01')).toMatchObject({ appeal_by: '2027-01-30', days: 60 }); });
});
