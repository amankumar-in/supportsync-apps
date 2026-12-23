// Two people on one draft: nobody's words are lost without a word. Everyone is fictional.
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import type { Ctx } from '../../src/lib/context.js';
import type { RecordRow } from '../../src/platform/types.js';

const url = process.env.TEST_DATABASE_URL;
describe.skipIf(!url)('one person writes a draft at a time', () => {
  let db: typeof import('../../src/db/client.js'); let engine: typeof import('../../src/platform/engine.js'); let notes: typeof import('../../src/modules/clinical/notes.js'); let clock: typeof import('../../src/lib/clock.js'); let pen: typeof import('../../src/modules/clinical/pen.js');
  let ana: Ctx; let ben: Ctx; let biller: Ctx; let note: RecordRow; const A = 'window-ana-1'; const B = 'window-ben-1';
  const hold = async (ctx: Ctx, tab: string, take?: boolean) => (await (await import('../../src/platform/actions.js')).runAction(ctx, 'hold_pen', { object: 'note', record_id: note.id, tab, ...(take ? { take } : {}) })) as import('../../src/modules/clinical/pen.js').Pen;
  beforeAll(async () => {
    Object.assign(process.env, { DATABASE_URL: url, BETTER_AUTH_SECRET: 'test-only-secret-0123456789-0123456789', BETTER_AUTH_URL: 'http://localhost:3100', NODE_ENV: 'test', DISABLE_JOBS: 'true' });
    await import('../../src/objects/index.js'); db = await import('../../src/db/client.js'); engine = await import('../../src/platform/engine.js'); clock = await import('../../src/lib/clock.js'); pen = await import('../../src/modules/clinical/pen.js'); notes = await import('../../src/modules/clinical/notes.js');
    await (await import('../../src/db/migrate.js')).runMigrations(); await (await import('../../src/platform/ddl.js')).syncObjectTables();
    const { createAgency, addUserToAgency } = await import('../../src/lib/agencies.js'); const { ctxForUser } = await import('../../src/modules/reports/store.js'); const slug = `zztest-pen-${Date.now()}`; const agency = await createAgency({ name: 'ZZTEST Pen', slug });
    const person = async (name: string, role: string) => (await ctxForUser(agency.id, await addUserToAgency({ agencyId: agency.id, roleId: agency.roles[role]!, name, email: `${name.replace(/\W/g, '')}@${slug}.test`, password: 'violet-Harbor-lamp-1!' })))!;
    ana = await person('ZZTEST Ana Rios', 'agency_admin'); ben = await person('ZZTEST Ben Cole', 'agency_admin'); biller = await person('ZZTEST Bo Bill', 'billing_specialist');
    const member = await engine.createRecord(ana, 'member', { first_name: 'ZZTEST Pen', last_name: 'Member', date_of_birth: '1980-01-01', status: 'active' }, { system: true });
    note = await engine.createRecord(ana, 'note', { member_id: member.id, type: 'care_coordination', status: 'draft', narrative: 'First words.' }, { system: true, skipHooks: true });
  }, 180_000);
  afterAll(async () => { clock?.setClockOffset(0); await db?.pool.end().catch(() => undefined); });

  it('gives the pen to the first, shows the second who is writing, and hands it over when asked', async () => {
    expect(await hold(ana, A)).toEqual({ mine: true, holder: null }); expect(await hold(ben, B)).toMatchObject({ mine: false, holder: { id: ana.user.id, name: 'ZZTEST Ana Rios' } });
    // The same person in a second window does not write over the first either.
    expect((await hold(ana, 'window-ana-2')).mine).toBe(false);
    expect((await hold(ben, B, true)).mine).toBe(true); expect(await hold(ana, A)).toMatchObject({ mine: false, holder: { name: 'ZZTEST Ben Cole' } });
    await expect(pen.requirePen(ana, 'note', note.id, A)).rejects.toThrow('ZZTEST Ben Cole is writing this now. Your last changes are not saved.'); await expect(pen.requirePen(ben, 'note', note.id, B)).resolves.toBeUndefined();
    // The take-over is in the note's history with both names, and the author cannot sign while Ben writes.
    const log = await db.query<{ user_name: string; summary: string }>(`select user_name, summary from audit_log where object = 'note' and record_id = $1 and summary like 'Took over%'`, [note.id]); expect(log).toEqual([{ user_name: 'ZZTEST Ben Cole', summary: 'Took over writing from ZZTEST Ana Rios' }]);
    const author = note.author_id === ben.user.id ? ben : ana; const other = author === ana ? ben : ana; await hold(other, 'window-other', true); await expect(notes.signNote(author, note.id)).rejects.toThrow('is writing this now. Take over writing first, then sign.'); await hold(ben, B, true);
  });
  it('falls free when the holder goes quiet or leaves', async () => {
    const real = Date.now(); clock.setClockOffset((pen.PEN_SECONDS + 1) * 1000); expect((await hold(ana, A)).mine).toBe(true); clock.setClockOffset(0); void real;
    await (await import('../../src/platform/actions.js')).runAction(ana, 'release_pen', { object: 'note', record_id: note.id, tab: A }); expect((await hold(ben, B)).mine).toBe(true);
  });
  it('gives no pen to somebody who may only read, and refuses a save made from an older copy', async () => {
    expect((await hold(biller, 'window-bo-1').catch(() => ({ mine: false }))).mine).toBe(false);
    const before = await engine.getRecord(ben, 'note', note.id); await notes.saveDraft(ben, note.id, { narrative: 'Ben wrote this.' }, { version: String(new Date(before.updated_at as string).toISOString()) });
    await expect(notes.saveDraft(ana, note.id, { narrative: 'Ana wrote this.' }, { version: String(new Date(before.updated_at as string).toISOString()) })).rejects.toMatchObject({ statusCode: 409 });
    expect((await engine.getRecord(ana, 'note', note.id)).narrative).toBe('Ben wrote this.');
  });
});
