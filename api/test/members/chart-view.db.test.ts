// Search in a chart and the list of who opened it say nothing about a record the person may not open: no hit, no count, no name. Every person is fictional.
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import type { Ctx } from '../../src/lib/context.js';

const url = process.env.TEST_DATABASE_URL;
/* eslint-disable @typescript-eslint/no-explicit-any */
describe.skipIf(!url)('search in a chart and who opened it', () => {
  let db: typeof import('../../src/db/client.js'); let engine: typeof import('../../src/platform/engine.js'); let actions: typeof import('../../src/platform/actions.js');
  let admin: Ctx; let cm: Ctx; let officer: Ctx; let member: string; let other: string; let open: string; let closed: string;
  const act = async (ctx: Ctx, name: string, input: unknown) => (await actions.runAction(ctx, name, input)) as any;
  beforeAll(async () => {
    Object.assign(process.env, { DATABASE_URL: url, BETTER_AUTH_SECRET: 'test-only-secret-0123456789-0123456789', BETTER_AUTH_URL: 'http://localhost:3100', NODE_ENV: 'test', DISABLE_JOBS: 'true' });
    await import('../../src/objects/index.js'); db = await import('../../src/db/client.js'); engine = await import('../../src/platform/engine.js'); actions = await import('../../src/platform/actions.js'); await import('../../src/modules/clinical/health.js'); await import('../../src/modules/security/audit-log.js');
    await (await import('../../src/db/migrate.js')).runMigrations(); await (await import('../../src/platform/ddl.js')).syncObjectTables();
    const { createAgency, addUserToAgency } = await import('../../src/lib/agencies.js'); const slug = `zztest-chart-${Date.now()}`; const agency = await createAgency({ name: 'ZZTEST Chart Agency', slug, timezone: 'America/Los_Angeles' }); const [a] = await db.query<any>(`select * from agency where id = $1`, [agency.id]);
    const staff = async (name: string, key: string): Promise<Ctx> => {
      const email = `${name.split(' ')[0]!.toLowerCase()}@${slug}.test`; const id = await addUserToAgency({ agencyId: agency.id, roleId: agency.roles[key]!, name, email, password: 'violet-Harbor-lamp-1!' });
      const [role] = await db.query<{ permissions: string[]; name: string }>(`select permissions, name from role where id = $1`, [agency.roles[key]]); const [m] = await db.query<{ id: string }>(`select id from membership where agency_id = $1 and user_id = $2`, [agency.id, id]);
      return { user: { id, name, email }, agency: a, membership: { id: m!.id, role_id: agency.roles[key]!, team_id: null, title: null, credentials: null, preferences: {} }, role: { id: agency.roles[key]!, key, name: role!.name, record_access: 'all' }, permissions: new Set(role!.permissions), can(p: string) { return this.permissions.has(p) || this.permissions.has('*'); } } as any;
    };
    admin = await staff('Avery Quill', 'agency_admin'); cm = await staff('Ana Ortiz', 'care_manager'); officer = await staff('Pat Vance', 'privacy_officer');
    const person = async (last: string) => (await engine.createRecord(admin, 'member', { first_name: 'ZZTEST', last_name: last, date_of_birth: '1980-05-01', status: 'active' }, { system: true })).id;
    member = await person('Chart'); other = await person('Neighbor');
    const note = async (who: string, narrative: string, more: Record<string, unknown> = {}) => (await engine.createRecord(admin, 'note', { member_id: who, type: 'care_coordination', service_date: '2026-12-01', narrative, author_id: admin.user.id, ...more }, { system: true })).id;
    open = await note(member, 'ZZTEST talked about the wheelchair ramp.'); closed = await note(member, 'ZZTEST wheelchair and the shelter address.', { sensitive: true }); await note(other, 'ZZTEST wheelchair of somebody else.');
  }, 180_000);
  it('needs every word, takes the beginning of a word, and marks the original text', async () => {
    const { hit, searchWords } = await import('../../src/modules/members/chart-view.js');
    expect(hit('Member talked about Depressión and sleep.', searchWords('depress sleep'))).toBe('Member talked about [[Depressión]] and [[sleep]].');
    expect(hit('Member talked about sleep.', searchWords('sleep housing'))).toBeNull(); expect(hit('unhappy', searchWords('happy'))).toBeNull();
  });
  afterAll(async () => { await db?.pool.end().catch(() => undefined); });

  it('finds the text of this member’s notes and gives no sign of a restricted one', async () => {
    const mine = await act(cm, 'search_chart', { member_id: member, q: 'wheelchair' }); expect(cm.can('phi.sensitive')).toBe(false);
    expect(mine).toMatchObject({ more: false, hits: [{ kind: 'note', id: open, snippet: expect.stringContaining('[[wheelchair]] ramp') }] }); expect(mine.hits).toHaveLength(1); expect(JSON.stringify(mine)).not.toMatch(/shelter|somebody else/);
    expect((await act(cm, 'search_chart', { member_id: member, q: 'shelter' })).hits).toEqual([]);
    expect((await act(officer, 'search_chart', { member_id: member, q: 'shelter' })).hits.map((h: any) => h.id)).toEqual([closed]);
  });
  it('lists who opened the chart with the role of that day, only for roles that see the audit trail', async () => {
    // As in a request: the scope names the person at work with their role.
    const { runScope, requestScope, enterAgency } = await import('../../src/db/scope.js'); await runScope(requestScope(null), async () => { enterAgency(cm.agency.id, cm.user.id, { role: cm.role.name, session: null }); await engine.getRecord(cm, 'member', member, { audit: true }); await engine.getRecord(cm, 'note', open, { audit: true }); }); await engine.getRecord(officer, 'note', closed, { audit: true });
    await expect(act(cm, 'list_record_openings', { object: 'member', id: member })).rejects.toThrow();
    const seen = await act(officer, 'list_record_openings', { object: 'member', id: member, user_id: cm.user.id });
    expect(seen.openings.length).toBeGreaterThan(1); expect([...new Set(seen.openings.slice(0, 2).map((v: any) => `${v.user_name}, ${v.role}`))]).toEqual([`Ana Ortiz, ${cm.role.name}`]); expect(seen.staff.map((p: any) => p.name)).toContain('Ana Ortiz');
    expect((await act(officer, 'list_record_openings', { object: 'member', id: member, to: '2001-01-01' })).total).toBe(0);
    await expect(act(officer, 'list_record_openings', { object: 'member', id: member, from: '2026-02-02', to: '2026-02-01' })).rejects.toThrow(/last day/);
  });
});
