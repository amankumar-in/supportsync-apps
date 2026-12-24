// The downtime kit, SupportSync incidents as one agency sees them, the alarm of a broken audit trail and the overdue filter of a register. Fictional data only.
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { PDFDocument } from 'pdf-lib';
import { fixture, type Fixture } from './fixture.js';

const url = process.env.TEST_DATABASE_URL;
describe.skipIf(!url)('downtime, service incidents and the audit alarm', () => {
  let f: Fixture; let run: typeof import('../../src/platform/actions.js').runAction; const made: string[] = [];
  beforeAll(async () => { f = await fixture(url!); ({ runAction: run } = await import('../../src/platform/actions.js')); }, 180_000);
  afterAll(async () => { if (made.length) await f.db.query(`delete from pc_incident where id = any($1)`, [made]); await f?.end(); });
  const incident = async (title: string, agencies: string[], answer: string | null) => {
    const [i] = await f.db.query<{ id: string }>(`insert into pc_incident (number, title, severity, component, agencies, owner_id, started_at, made_by_name, privacy_answer, privacy_asked_at) values ($1,$2,1,'app',$3,'zz','2026-12-21T18:00:00Z','Zztest Operator',$4,'2026-12-21T19:00:00Z') returning id`, [`ZZ-${Date.now()}-${made.length}`, title, agencies, answer]);
    made.push(i!.id); await f.db.query(`insert into pc_incident_update (incident_id, at, by_name, state, text, public, told) values ($1,'2026-12-21T18:30:00Z','Zztest Operator','investigating','Told the agencies.',false,1), ($1,'2026-12-21T18:40:00Z','Zztest Operator','investigating','Internal words.',false,0)`, [i!.id]); return i!.id;
  };

  it('prints a kit with the parts that were chosen, and only for the people who run compliance', async () => {
    const { downtimeKit } = await import('../../src/modules/compliance/downtime.js');
    const kit = await downtimeKit(f.officer, { parts: ['log', 'notes', 'due', 'consents'], sheets: 2 }); const doc = await PDFDocument.load(kit.bytes); expect(doc.getPageCount()).toBeGreaterThanOrEqual(6);
    const plan = await run(f.officer, 'show_downtime_kit', {}) as { confirmed: boolean; kits: unknown[] }; expect(plan).toMatchObject({ confirmed: false }); expect(plan.kits).toHaveLength(1);
    await run(f.officer, 'save_downtime_steps', { steps: 'Call the supervisor and use the paper log.' }); expect(await run(f.officer, 'show_downtime_kit', {})).toMatchObject({ confirmed: true });
    await expect(downtimeKit(f.worker, { parts: [], sheets: 1 })).rejects.toThrow(/cannot make/);
  });

  it('shows an agency only the incidents that touched it, and takes one into its own register once', async () => {
    const ours = await incident('ZZTEST sign-in failed', [f.agencyId], 'yes: names were visible'); await incident('ZZTEST of somebody else', ['00000000-0000-4000-8000-000000000001'], null);
    const list = await run(f.officer, 'list_service_incidents', {}) as { incidents: Array<{ id: string; title: string; affected: string; notice_due: string; updates: Array<{ text: string }> }> };
    expect(list.incidents.map((i) => i.title)).not.toContain('ZZTEST of somebody else'); const mine = list.incidents.find((i) => i.id === ours)!; expect(mine).toMatchObject({ affected: 'yes', notice_due: '2026-12-29' }); expect(mine.updates.map((u) => u.text)).toEqual(['Told the agencies.']);
    const own = await run(f.officer, 'register_service_incident', { incident_id: ours }) as { id: string }; expect(await f.get('privacy_incident', own.id)).toMatchObject({ category: 'vendor_incident', phi_involved: 'yes' });
    await expect(run(f.officer, 'register_service_incident', { incident_id: ours })).rejects.toThrow(/already in your register/); await expect(run(f.officer, 'register_service_incident', { incident_id: made[1]! })).rejects.toThrow(/not found/i);
  });

  it('opens one critical incident for a break in the audit trail, and filters a register by overdue', async () => {
    const { brokenTrail } = await import('../../src/modules/platform-console/health.js'); const broken = { kind: 'changed' as const, broken_at: 41, entries: 40 }; await brokenTrail(f.agencyId, broken); await brokenTrail(f.agencyId, broken);
    const rows = await f.db.query<{ id: string; severity: string }>(`select id, severity from o_privacy_incident where agency_id = $1 and rule_name = 'Audit trail check'`, [f.agencyId]); expect(rows).toHaveLength(1); expect(rows[0]!.severity).toBe('1');
    const late = async () => (await f.engine.listRecords(f.officer, 'privacy_incident', { filters: [{ field: 'overdue', op: 'eq', value: true }], sort: [{ field: 'next_due_on', dir: 'asc' }] })).records.map((r) => r.id);
    expect(await late()).not.toContain(rows[0]!.id); f.setNow('2026-12-24T18:00:00Z'); expect(await late()).toContain(rows[0]!.id); f.setNow('2026-12-22T18:00:00Z');
  });

  it('lets whoever runs compliance share a view of a register with everyone, and of no other list', async () => {
    const { createView, listViews } = await import('../../src/platform/saved-views.js'); await createView(f.officer, 'privacy_incident', { name: 'ZZTEST overdue', config: {}, shared: true });
    expect((await listViews(f.backup, 'privacy_incident') as Array<{ name: string }>).map((v) => v.name)).toContain('ZZTEST overdue');
    if (!f.officer.can('setup.customize')) await expect(createView(f.officer, 'member', { name: 'ZZTEST all', config: {}, shared: true })).rejects.toThrow(/share a view/);
  });
});
