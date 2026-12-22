// Text phrases and the medical visit templates. Every person is fictional.
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import type { Ctx } from '../../src/lib/context.js';

const url = process.env.TEST_DATABASE_URL;
/* eslint-disable @typescript-eslint/no-explicit-any */
describe.skipIf(!url)('text phrases', () => {
  let db: typeof import('../../src/db/client.js'); let engine: typeof import('../../src/platform/engine.js'); let admin: Ctx; let cm: Ctx; let other: Ctx;
  const act = async (ctx: Ctx, name: string, input: unknown = {}) => (await (await import('../../src/platform/actions.js')).runAction(ctx, name, input)) as any;
  beforeAll(async () => {
    Object.assign(process.env, { DATABASE_URL: url, BETTER_AUTH_SECRET: 'test-only-secret-0123456789-0123456789', BETTER_AUTH_URL: 'http://localhost:3100', NODE_ENV: 'test', DISABLE_JOBS: 'true' });
    await import('../../src/objects/index.js'); db = await import('../../src/db/client.js'); engine = await import('../../src/platform/engine.js'); await import('../../src/modules/clinical/text-phrases.js');
    await (await import('../../src/db/migrate.js')).runMigrations(); await (await import('../../src/platform/ddl.js')).syncObjectTables();
    const { createAgency, addUserToAgency } = await import('../../src/lib/agencies.js'); const slug = `zztest-phr-${Date.now()}`; const agency = await createAgency({ name: 'ZZTEST Phrase Agency', slug, timezone: 'America/Los_Angeles' }); const [a] = await db.query<Ctx['agency']>(`select * from agency where id = $1`, [agency.id]);
    const person = async (name: string, key: string): Promise<Ctx> => { const email = `${name.split(' ')[0]!.toLowerCase()}@${slug}.test`; const id = await addUserToAgency({ agencyId: agency.id, roleId: agency.roles[key]!, name, email, password: 'violet-Harbor-lamp-1!' }); const [role] = await db.query<{ permissions: string[] }>(`select permissions from role where id = $1`, [agency.roles[key]]); const permissions = new Set([...role!.permissions, 'service_line.view', 'service_line.create']); return { user: { id, name, email }, agency: a!, membership: { id, role_id: agency.roles[key]!, team_id: null, title: null, credentials: null, preferences: {} }, role: { id: agency.roles[key]!, key, name: key, record_access: 'all' }, permissions, can: (p) => permissions.has(p), ip: 'test', userAgent: 'test' }; };
    admin = await person('Avery Quill', 'agency_admin'); cm = await person('Ana Ortiz', 'care_manager'); other = await person('Ben Cho', 'care_manager');
  }, 120_000);
  afterAll(async () => { await db?.pool.end().catch(() => undefined); });

  it('keeps a person’s phrases personal, guards shared ones and fills in the member', async () => {
    const m = await engine.createRecord(admin, 'member', { first_name: 'ZZTEST', last_name: 'Rivera', date_of_birth: '1980-01-02', care_manager_id: cm.user.id }, { system: true });
    const own = (await act(cm, 'save_text_phrase', { shortcut: 'HomeVisit', body: 'Met {{member.first_name}}, age {{member.age}}, at home.' })).phrase; expect(own.shortcut).toBe('homevisit'); expect((await act(other, 'list_text_phrases')).phrases).toHaveLength(0);
    await expect(act(cm, 'save_text_phrase', { shortcut: 'homevisit', body: 'x' })).rejects.toThrow('already used'); await expect(act(cm, 'save_text_phrase', { shortcut: 'bad', body: '{{member.ssn}}' })).rejects.toThrow('is not a field'); await expect(act(cm, 'save_text_phrase', { shortcut: 'all', body: 'x', shared: true })).rejects.toThrow('all staff'); await expect(act(other, 'delete_text_phrase', { phrase_id: own.id })).rejects.toThrow();
    await act(admin, 'save_text_phrase', { shortcut: 'homevisit', body: 'Agency text', shared: true }); await act(admin, 'save_text_phrase', { shortcut: 'consent', body: 'Reviewed on {{today}} by {{me}}.', shared: true });
    const filled = (await act(cm, 'list_text_phrases', { member_id: m.id })).phrases; expect(filled).toHaveLength(2); expect(filled.find((p: any) => p.shortcut === 'homevisit').text).toMatch(/^Met ZZTEST, age \d\d, at home\.$/); expect(filled.find((p: any) => p.shortcut === 'consent').text).toMatch(/^Reviewed on \d\d\/\d\d\/\d{4} by Ana Ortiz\.$/); expect((await act(cm, 'list_text_phrases')).phrases).toHaveLength(3);
  });
  it('offers the medical and psychiatric visit templates', async () => {
    const { noteTemplates } = await import('../../src/modules/clinical/standard-forms.js'); const keys = noteTemplates.map((t) => t.definition.key); expect(keys).toContain('note_medical_visit'); expect(keys).toContain('note_psychiatric_visit'); expect(new Set(keys).size).toBe(keys.length);
  });
});
