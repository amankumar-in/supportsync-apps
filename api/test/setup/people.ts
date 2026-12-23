// One made-up agency with an administrator and a care manager, for the tests of setup.
import type { Ctx } from '../../src/lib/context.js';

export const url = process.env.TEST_DATABASE_URL;
export async function setupAgency(name: string) {
  Object.assign(process.env, { DATABASE_URL: url, BETTER_AUTH_SECRET: 'test-only-secret-0123456789-0123456789', BETTER_AUTH_URL: 'http://localhost:4310', NODE_ENV: 'test', DISABLE_JOBS: 'true' });
  await import('../../src/objects/index.js');
  const db = await import('../../src/db/client.js'); const engine = await import('../../src/platform/engine.js'); const { runAction } = await import('../../src/platform/actions.js');
  await import('../../src/routes/setup.js');
  const { createAgency, addUserToAgency } = await import('../../src/lib/agencies.js');
  const slug = `zztest-${name.toLowerCase().replace(/\W+/g, '-')}-${Date.now()}`; const agency = await createAgency({ name: `ZZTEST ${name}`, slug, timezone: 'America/Los_Angeles' });
  const person = async (who: string, roleKey: string): Promise<Ctx> => {
    const email = `${who.split(' ')[0]!.toLowerCase()}@${slug}.test`; const id = await addUserToAgency({ agencyId: agency.id, roleId: agency.roles[roleKey]!, name: who, email, password: 'violet-Harbor-lamp-1!' });
    const [row] = await db.query<Record<string, any>>(`select m.id as m_id, r.key, r.name as r_name, r.record_access, r.permissions, row_to_json(a) as agency from membership m join role r on r.id = m.role_id join agency a on a.id = m.agency_id where m.agency_id = $1 and m.user_id = $2`, [agency.id, id]);
    const permissions = new Set<string>(row!.permissions);
    return { user: { id, name: who, email }, agency: row!.agency, membership: { id: row!.m_id, role_id: agency.roles[roleKey]!, team_id: null, title: null, credentials: null, preferences: {} }, role: { id: agency.roles[roleKey]!, key: row!.key, name: row!.r_name, record_access: row!.record_access }, permissions, can: (p: string) => permissions.has(p), ip: 'test', userAgent: 'test' } as Ctx;
  };
  return { db, engine, agency, person, act: (ctx: Ctx, action: string, input: unknown) => runAction(ctx, action, input) as Promise<any> };
}
