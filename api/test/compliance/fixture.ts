// One fictional agency with the people who work compliance items, used by the compliance tests. "Today" is Tuesday, December 22, 2026, 10 am.
import type { Ctx } from '../../src/lib/context.js';
import type { Register, Step } from '../../src/modules/compliance/flow.js';

export type Fixture = Awaited<ReturnType<typeof fixture>>;
export async function fixture(url: string) {
  Object.assign(process.env, { DATABASE_URL: url, BETTER_AUTH_SECRET: 'test-only-secret-0123456789-0123456789', BETTER_AUTH_URL: 'http://localhost:3100', NODE_ENV: 'test', DISABLE_JOBS: 'true' });
  await import('../../src/objects/index.js');
  const db = await import('../../src/db/client.js'); const engine = await import('../../src/platform/engine.js'); const clock = await import('../../src/lib/clock.js');
  await import('../../src/modules/compliance/store.js'); await import('../../src/modules/portal/tables.js');
  const flow = await import('../../src/modules/compliance/flow.js'); const settings = await import('../../src/modules/compliance/settings.js');
  const { grievanceSteps } = await import('../../src/modules/compliance/grievances.js'); const { actionSteps, holdSteps, retentionSteps } = await import('../../src/modules/compliance/program.js'); const { incidentSteps } = await import('../../src/modules/compliance/incidents.js');
  const { auditSteps, planSteps } = await import('../../src/modules/compliance/chart-audits.js');
  const { privacySteps } = await import('../../src/modules/compliance/privacy.js'); const { requestSteps } = await import('../../src/modules/compliance/requests.js');
  const STEPS: Record<Register, Step[]> = { grievance: grievanceSteps, incident_report: incidentSteps, privacy_incident: privacySteps, records_request: requestSteps, corrective_action: actionSteps, corrective_plan: planSteps, chart_audit: auditSteps, legal_hold: holdSteps, retention_rule: retentionSteps };
  await (await import('../../src/db/migrate.js')).runMigrations(); await (await import('../../src/platform/ddl.js')).syncObjectTables();
  const { buildApp } = await import('../../src/app.js'); await buildApp({ logger: false });
  const { createAgency, addUserToAgency } = await import('../../src/lib/agencies.js');
  const slug = `zztest-comp-${Date.now()}-${process.pid}`; const agency = await createAgency({ name: 'ZZTEST Compliance Agency', slug, timezone: 'America/Los_Angeles' }); const agencyId = agency.id;
  await db.query(`update agency set phone = '8055550100' where id = $1`, [agencyId]);
  const [row] = await db.query<Ctx['agency']>(`select * from agency where id = $1`, [agencyId]);
  const person = async (name: string, role: string): Promise<Ctx> => {
    const email = `${name.toLowerCase()}@${slug}.test`; const id = await addUserToAgency({ agencyId, roleId: agency.roles[role]!, name: `Zztest ${name}`, email, password: 'violet-Harbor-lamp-1!' });
    const [m] = await db.query<{ id: string }>(`select id from membership where agency_id = $1 and user_id = $2`, [agencyId, id]);
    const [r] = await db.query<{ id: string; key: string; name: string; record_access: 'all' | 'team' | 'own'; permissions: string[] }>(`select * from role where id = $1`, [agency.roles[role]]);
    const permissions = new Set(r!.permissions);
    return { user: { id, name: `Zztest ${name}`, email }, agency: row!, membership: { id: m!.id, role_id: r!.id, team_id: null, title: null, credentials: null, preferences: {} }, role: r!, permissions, can: (p: string) => permissions.has('*') || permissions.has(p), ip: 'test', userAgent: 'test' } as unknown as Ctx;
  };
  const officer = await person('Officer', 'privacy_officer'); const backup = await person('Backup', 'agency_admin'); const worker = await person('Worker', 'care_manager'); const reviewer = await person('Clinician', 'clinician');
  const setNow = (iso: string) => clock.setClockOffset(new Date(iso).getTime() - Date.now());
  setNow('2026-12-22T18:00:00Z');
  await settings.saveSettings(officer, { privacy_officer_id: officer.user.id, backup_officer_id: backup.user.id });
  const member = (await engine.createRecord(officer, 'member', { first_name: 'Zztest', last_name: 'Hale', date_of_birth: '1970-01-01' }, { system: true })).id;
  return {
    db, engine, clock, flow, settings, STEPS, agencyId, officer, backup, worker, reviewer, member, setNow,
    steps: async (ctx: Ctx, object: Register, id: string, key: string, input: Record<string, unknown> = {}) => (await flow.runStep(ctx, object, STEPS[object], id, key, input)).record,
    get: (object: string, id: string) => engine.getRecord(officer, object, id, { system: true }),
    openTasks: (prefix: string) => db.query<{ subject: string; source_key: string; assignee_id: string; due_date: string }>(`select subject, source_key, assignee_id, due_date::text as due_date from o_task where agency_id = $1 and starts_with(source_key, $2) and status not in ('done','cancelled') and deleted_at is null order by source_key`, [agencyId, prefix]),
    end: async () => { clock.setClockOffset(0); await db.query(`delete from agency where id = $1`, [agencyId]).catch((e: Error) => console.error('Could not remove the test agency', e.message)); await db.pool.end(); },
  };
}
