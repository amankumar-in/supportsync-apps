// The refusal to sign a note for a visit that lies ahead stands where notes are signed: it holds also when the rules of the visit say nothing. Everyone is fictional.
import { afterAll, beforeAll, describe, expect, it, vi } from 'vitest';
import type { Ctx } from '../../src/lib/context.js';
import type { RecordRow } from '../../src/platform/types.js';
import type { DocNode } from '../../src/modules/documents/signed-doc.js';

vi.mock('../../src/modules/scheduling/one-visit.js', async (original) => ({ ...(await original<object>()), visitProblems: async () => [] }));
const url = process.env.TEST_DATABASE_URL; type Json = Record<string, any>; // eslint-disable-line @typescript-eslint/no-explicit-any
const p = (text: string, marks?: DocNode['marks']): DocNode => ({ type: 'paragraph', content: text ? [{ type: 'text', text, ...(marks ? { marks } : {}) }] : [] });
describe.skipIf(!url)('signing a note before its visit', () => {
  let db: typeof import('../../src/db/client.js'); let engine: typeof import('../../src/platform/engine.js'); let notes: typeof import('../../src/modules/clinical/notes.js'); let ana: Ctx; let sue: Ctx; let member: RecordRow; let other: RecordRow;
  const run = async (ctx: Ctx, name: string, input: Json) => (await (await import('../../src/platform/actions.js')).runAction(ctx, name, input)) as Json;
  const start = async (extra: Json = {}) => (await notes.createNote(ana, { member_id: member.id, type: 'care_coordination', service_date: '2026-12-01', contact_method: 'phone', start_time: '09:00', end_time: '09:30', billable: false, ...extra })).note;
  const view = async (id: string, ctx = ana) => (await notes.getNote(ctx, id)) as unknown as Json; const tasks = (key: string) => db.query<Json>(`select id, subject, assignee_id, backup_assignee_id, due_date::text, status, cancel_reason from o_task where source_key = $1 and deleted_at is null`, [key]);
  beforeAll(async () => {
    db = await import('../../src/db/client.js'); engine = await import('../../src/platform/engine.js'); await import('../../src/app.js'); notes = await import('../../src/modules/clinical/notes.js');
    const { createAgency, addUserToAgency } = await import('../../src/lib/agencies.js'); const { ctxForUser } = await import('../../src/modules/reports/store.js'); const slug = `zztest-ahead-${Date.now()}`; const agency = await createAgency({ name: 'ZZTEST Page', slug });
    const person = async (name: string, role: string) => (await ctxForUser(agency.id, await addUserToAgency({ agencyId: agency.id, roleId: agency.roles[role]!, name, email: `${name.replace(/\W/g, '')}@${slug}.test`, password: 'violet-Harbor-lamp-1!' })))!;
    ana = await person('ZZTEST Ana Rios', 'agency_admin'); sue = await person('ZZTEST Sue Park', 'supervisor');
    const make = (last_name: string) => engine.createRecord(ana, 'member', { first_name: 'ZZTEST Lina', last_name, date_of_birth: '1980-01-01', status: 'active' }, { system: true }); member = await make('Page'); other = await make('Other');
  }, 180_000);
  afterAll(async () => { await db?.pool.end().catch(() => undefined); });

  it('is refused by the signing step itself', async () => {
    const n = await start({ service_date: '2099-01-01', narrative: 'Planned call.' });
    await expect(notes.signNote(ana, n.id)).rejects.toThrow(/has not taken place yet/);
    expect((await view(n.id)).note.status).toBe('draft');
  });
});
