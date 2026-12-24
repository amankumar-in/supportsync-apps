// Beside the fields of a record: recently viewed, giving it to somebody else with its open work, printing, and bringing back what was deleted. Every person is fictional.
import { pastTheRules } from '../past-the-rules.js';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import type { Ctx } from '../../src/lib/context.js';
import { setupAgency, url } from '../setup/people.js';

describe.skipIf(!url)('the record page', () => {
  let s: Awaited<ReturnType<typeof setupAgency>>; let admin: Ctx; let ana: Ctx; let run: (ctx: Ctx, name: string, input: unknown) => Promise<any>;
  const make = (object: string, v: Record<string, unknown>) => s.engine.createRecord(admin, object, v, { system: true });
  beforeAll(async () => { s = await setupAgency('Record page'); admin = await s.person('Ada Admin', 'agency_admin'); ana = await s.person('Ana Outreach', 'outreach_marketing'); await import('../../src/routes/crm.js'); await import('../../src/modules/records/record-page.js'); await (await import('../../src/platform/ddl.js')).syncObjectTables(); run = (await import('../../src/platform/actions.js')).runAction; }, 120_000);
  afterAll(() => s?.db.pool.end());

  it('keeps what each person opened last, newest first, and never the name of what they may not open', async () => {
    const one = await make('organization', { name: 'ZZTEST One' }); const two = await make('organization', { name: 'ZZTEST Two' }); const deal = await make('opportunity', { name: 'ZZTEST Deal' });
    for (const [object, r] of [['organization', one], ['opportunity', deal], ['organization', two], ['organization', one]] as const) { await new Promise((d) => setTimeout(d, 5)); expect(await run(admin, 'remember_record', { object, id: r.id })).toEqual({ ok: true }); }
    const names = async (ctx: Ctx, input = {}) => (await run(ctx, 'list_recent_records', input)).records.map((r: { name: string }) => r.name);
    expect(await names(admin)).toEqual(['ZZTEST One', 'ZZTEST Two', 'ZZTEST Deal']); expect(await names(admin, { object: 'opportunity' })).toEqual(['ZZTEST Deal']); expect(await names(ana)).toEqual([]);
    expect(await names({ ...admin, can: (p: string) => p !== 'opportunity.view' && admin.can(p) } as Ctx)).toEqual(['ZZTEST One', 'ZZTEST Two']); await s.engine.deleteRecord(admin, 'organization', one.id); expect(await names(admin)).toEqual(['ZZTEST Two', 'ZZTEST Deal']);
  });
  it('gives a record to somebody else with the open work that is chosen, and leaves the rest', async () => {
    const org = await make('organization', { name: 'ZZTEST Moves', owner_id: admin.user.id }); const deal = (name: string, stage: string, owner = admin.user.id) => make('opportunity', { name: `ZZTEST ${name}`, stage, organization_id: org.id, owner_id: owner, ...(stage === 'lost' ? { lost_reason: 'timing' } : {}) });
    const [open, lost, hers] = [await deal('Open', 'identified'), await deal('Lost', 'lost'), await deal('Hers', 'identified', ana.user.id)]; const task = await make('task', { subject: 'ZZTEST Call', organization_id: org.id, assignee_id: admin.user.id });
    const { work } = await run(admin, 'check_owner_change', { object: 'organization', id: org.id }); expect(work).toMatchObject([{ key: 'tasks', label: 'Open tasks', count: 1 }, { key: 'opportunity.organization_id', label: 'Open opportunities', count: 1 }]);
    expect(await run(admin, 'change_record_owner', { object: 'organization', id: org.id, owner_id: ana.user.id, with: ['opportunity.organization_id'] })).toEqual({ moved: 1, left: 0 });
    const owner = async (object: string, id: string, field = 'owner_id') => (await s.engine.getRecord(admin, object, id, { system: true }))[field]; expect([await owner('organization', org.id), await owner('opportunity', open.id), await owner('opportunity', lost.id), await owner('opportunity', hers.id), await owner('task', task.id, 'assignee_id')]).toEqual([ana.user.id, ana.user.id, admin.user.id, ana.user.id, admin.user.id]);
    await expect(run(admin, 'change_record_owner', { object: 'organization', id: org.id, owner_id: ana.user.id })).rejects.toThrow('already the owner'); await expect(run({ ...admin, can: (p: string) => p !== 'organization.edit' } as Ctx, 'change_record_owner', { object: 'organization', id: org.id, owner_id: admin.user.id })).rejects.toThrow();
  });
  it('counts a member’s cases as open the way Staff does, and moves them with the member', async () => {
    const member = await make('member', { first_name: 'Mia', last_name: 'ZZTEST Moves', date_of_birth: '1980-02-03', owner_id: admin.user.id }); const program = await make('program', { name: 'ZZTEST Program', code: 'ZZM', type: 'ecm' }); const open = await make('episode', { member_id: member.id, program_id: program.id, stage: 'enrolled', care_manager_id: admin.user.id });
    const { work } = await run(admin, 'check_owner_change', { object: 'member', id: member.id }); const { openWorkOf } = await import('../../src/modules/workforce/handover.js'); const staff = (await openWorkOf(admin, [admin.user.id]))[0]!.items.find((x) => x.key === 'cases')!; expect(work.find((w: { key: string }) => w.key === 'cases')).toEqual({ key: 'cases', label: staff.label, count: 1 });
    const next = await s.person('Cam Manager', 'agency_admin'); expect(await run(admin, 'change_record_owner', { object: 'member', id: member.id, owner_id: next.user.id, with: ['cases'] })).toEqual({ moved: 1, left: 0 }); expect((await s.engine.getRecord(admin, 'episode', open.id, { system: true })).care_manager_id).toBe(next.user.id);
  });
  it('lists what was deleted, with who and when, and brings it back with its links', async () => {
    const org = await make('organization', { name: 'ZZTEST Gone 100%' }); const contact = await make('contact', { first_name: 'ZZTEST', last_name: 'Stays', organization_id: org.id }); await s.engine.deleteRecord(admin, 'organization', org.id);
    const list = (input = {}) => run(admin, 'list_deleted_records', input); const row = (await list({ q: '100%' })).records; expect(row).toMatchObject([{ object: 'organization', id: org.id, name: 'ZZTEST Gone 100%', deleted_by: 'Ada Admin' }]); expect((await list({ object: 'contact' })).records).toEqual([]);
    await expect(run(ana, 'list_deleted_records', {})).rejects.toThrow(); await expect(s.engine.restoreRecord({ ...admin, can: (p: string) => p !== 'organization.view' && admin.can(p) } as Ctx, 'organization', org.id)).rejects.toThrow();
    await s.engine.restoreRecord(admin, 'organization', org.id); expect((await list({ q: '100%' })).total).toBe(0); expect((await s.engine.getRecord(admin, 'contact', contact.id))._labels).toMatchObject({ organization_id: 'ZZTEST Gone 100%' });
  });
  it('restores only within the time the agency set, and erases nothing after it', async () => {
    const org = await make('organization', { name: 'ZZTEST Late' }); await s.engine.deleteRecord(admin, 'organization', org.id); await s.db.query(`update o_organization set deleted_at = deleted_at - interval '40 days' where id = $1`, [org.id]); await pastTheRules(`update audit_log set at = at - interval '40 days' where record_id = $1`, [org.id]);
    await expect(run(ana, 'set_restore_period', { days: 30 })).rejects.toThrow(); await run(admin, 'set_restore_period', { days: 30 }); const later = { ...admin, agency: { ...admin.agency, settings: { ...admin.agency.settings, records: { restore_days: 30 } } } } as Ctx;
    expect((await s.db.query(`select settings->'records' as r from agency where id = $1`, [admin.agency.id]))[0]).toEqual({ r: { restore_days: 30 } }); await expect(s.engine.restoreRecord(later, 'organization', org.id)).rejects.toThrow('This record can no longer be restored'); await s.engine.restoreRecord(admin, 'organization', org.id);
  });
  it('keeps in the audit log who printed a record', async () => {
    const org = await make('organization', { name: 'ZZTEST Paper' }); await run(admin, 'record_print', { object: 'organization', id: org.id }); expect((await s.db.query(`select user_name, summary from audit_log where record_id = $1 and action = 'print'`, [org.id]))[0]).toEqual({ user_name: 'Ada Admin', summary: 'Printed the record' });
    await expect(run({ ...admin, can: (p: string) => p !== 'organization.print' && admin.can(p) } as Ctx, 'record_print', { object: 'organization', id: org.id })).rejects.toThrow();
  });
});
