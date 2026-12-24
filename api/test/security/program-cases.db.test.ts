// The cases of different programs stay apart (PROG-038): staff on one case open that case, not the member's other programs. Every person is fictional.
import { afterAll, beforeAll, describe, expect, it } from 'vitest';

const url = process.env.TEST_DATABASE_URL;
/* eslint-disable @typescript-eslint/no-explicit-any */
describe.skipIf(!url)('cases of two programs', () => {
  let db: typeof import('../../src/db/client.js'); let engine: typeof import('../../src/platform/engine.js'); let files: typeof import('../../src/modules/documents/files.js'); let admin: any; let ada: any; let cruz: any; let lead: any; const id: Record<string, string> = {};
  const make = async (key: string, object: string, data: Record<string, unknown>) => { id[key] = (await engine.createRecord(admin, object, data, { system: true, skipHooks: true, incomplete: true })).id; return id[key]!; };
  const sees = async (who: any, object: string) => (await engine.listRecords(who, object, { filters: [{ field: object === 'member' ? 'id' : 'member_id', op: 'eq', value: id.member }], pageSize: 50 })).records.map((r) => Object.keys(id).find((k) => id[k] === r.id)).sort();
  beforeAll(async () => {
    Object.assign(process.env, { DATABASE_URL: url, BETTER_AUTH_SECRET: 'test-only-secret-0123456789-0123456789', BETTER_AUTH_URL: 'http://localhost:3100', NODE_ENV: 'test', DISABLE_JOBS: 'true' });
    await import('../../src/objects/index.js'); db = await import('../../src/db/client.js'); await (await import('../../src/db/migrate.js')).runMigrations(); await (await (await import('../../src/app.js')).buildApp()).close(); engine = await import('../../src/platform/engine.js'); files = await import('../../src/modules/documents/files.js');
    const { createAgency, addUserToAgency } = await import('../../src/lib/agencies.js'); const { ctxForUser } = await import('../../src/modules/reports/store.js'); const slug = `zztest-cases-${Date.now()}`; const agency = await createAgency({ name: 'ZZTEST Cases', slug, timezone: 'America/Los_Angeles' });
    const user = async (role: string, name: string): Promise<any> => ctxForUser(agency.id, await addUserToAgency({ agencyId: agency.id, roleId: agency.roles[role]!, name: `ZZTEST ${name}`, email: `${name.toLowerCase()}@${slug}.test`, password: 'violet-Harbor-lamp-1!' }));
    admin = await user('agency_admin', 'Admin'); ada = await user('care_manager', 'Ada'); cruz = await user('care_manager', 'Cruz'); lead = await user('care_manager', 'Lee');
    const ecm = await make('ecmProgram', 'program', { name: 'ZZTEST ECM', type: 'ecm' }); const cs = await make('csProgram', 'program', { name: 'ZZTEST CS', type: 'cs' }); const m = await make('member', 'member', { first_name: 'ZZTEST', last_name: 'Twocases', care_manager_id: lead.user.id, date_of_birth: '1980-01-01' });
    for (const [k, program, who] of [['ecm', ecm, ada], ['cs', cs, cruz], ['oldEcm', ecm, null]] as const) {
      const e = await make(k, 'episode', { member_id: m, program_id: program, stage: k === 'oldEcm' ? 'closed' : 'enrolled', care_manager_id: who?.user.id ?? admin.user.id });
      const plan = await make(`${k}Plan`, 'care_plan', { member_id: m, episode_id: e, status: 'draft' }); await make(`${k}Note`, 'note', { member_id: m, episode_id: e, type: 'care_coordination', status: 'draft' }); await make(`${k}Goal`, 'care_plan_goal', { member_id: m, care_plan_id: plan, goal: 'ZZTEST' });
    }
    await make('allergy', 'allergy', { member_id: m, allergen: 'ZZTEST', episode_id: null }); await make('illness', 'diagnosis', { member_id: m, episode_id: id.cs, description: 'ZZTEST' }); await make('loose', 'note', { member_id: m, type: 'care_coordination', status: 'draft' });
  }, 180_000);
  afterAll(async () => { await db?.pool.end(); });

  it('opens the own case, earlier cases of the same program, and what belongs to the whole member', async () => {
    expect([await sees(ada, 'member'), await sees(cruz, 'member')]).toEqual([['member'], ['member']]);
    expect(await sees(ada, 'episode')).toEqual(['ecm', 'oldEcm']); expect(await sees(cruz, 'episode')).toEqual(['cs']); expect(await sees(ada, 'note')).toEqual(['ecmNote', 'loose', 'oldEcmNote']); expect(await sees(cruz, 'note')).toEqual(['csNote', 'loose']);
    expect(await sees(cruz, 'care_plan')).toEqual(['csPlan']); expect(await sees(cruz, 'care_plan_goal')).toEqual(['csGoal']); expect(await sees(ada, 'diagnosis')).toEqual(['illness']); expect(await sees(cruz, 'allergy')).toEqual(['allergy']);
    await expect(engine.getRecord(cruz, 'note', id.ecmNote!)).rejects.toThrow(); await expect(engine.getRecord(cruz, 'episode', id.ecm!)).rejects.toThrow(); expect(await sees(admin, 'episode')).toEqual(['cs', 'ecm', 'oldEcm']); expect(await sees(lead, 'episode')).toEqual([]);
  });
  it('keeps the files of a case with the case, also in the member’s list', async () => {
    const doc = (await files.createDocumentFromBuffer(admin, Buffer.from('ZZTEST'), { name: 'ecm.txt', mime: 'text/plain', links: [{ object: 'episode', recordId: id.ecm! }] })).id;
    const names = async (who: any) => (await files.listDocuments(who, { memberId: id.member, viaRecord: true })).documents.map((d) => d.id); expect(await names(ada)).toEqual([doc]); expect(await names(cruz)).toEqual([]);
  });
  it('keeps the files of a note and of a care plan with their case, in every list and by their address', async () => {
    const put = async (object: string, record: string) => (await files.createDocumentFromBuffer(admin, Buffer.from(`ZZTEST ${object}`), { name: `${object}.txt`, mime: 'text/plain', memberId: id.member, links: [{ object, recordId: record }] })).id;
    const note = await put('note', id.ecmNote!); const plan = await put('care_plan', id.ecmPlan!); const loose = await put('note', id.loose!);
    const all = async (who: any) => new Set((await files.listDocuments(who, { memberId: id.member, viaRecord: true, pageSize: 500 })).documents.map((d) => d.id)); const opens = (who: any, doc: string) => files.getDocument(who, doc).then(() => true, () => false);
    const [a, c] = [await all(ada), await all(cruz)]; expect([a.has(note), a.has(plan), a.has(loose)]).toEqual([true, true, true]); expect([c.has(note), c.has(plan), c.has(loose)]).toEqual([false, false, true]);
    expect([await opens(ada, note), await opens(ada, plan), await opens(cruz, note), await opens(cruz, plan), await opens(cruz, loose)]).toEqual([true, true, false, false, true]);
    expect((await files.closedByLinks(cruz)).sort()).toEqual((await db.query<{ id: string }>(`select distinct l.document_id as id from doc_link l where l.agency_id = $1 and ((l.object = 'episode' and l.record_id = any($2::uuid[])) or l.record_id = any($3::uuid[]))`, [admin.agency.id, [id.ecm, id.oldEcm], [id.ecmNote, id.ecmPlan]])).map((r) => r.id).sort());
    expect(await files.closedByLinks(admin)).toEqual([]); expect(await files.closedByLinks(cruz, loose)).toEqual([]); expect(await files.closedByLinks(cruz, note)).toEqual([note]);
  });
  it('asks the list of documents in short questions, whatever limits the agency and the person have', async () => {
    // One question that held the caseload rules of four record types was 44,000 characters long; the database took minutes and over a gigabyte to prepare it (2026-12-24).
    const pg = (await import('pg')).default; const real = pg.Client.prototype.query; const asked: string[] = [];
    (pg.Client.prototype as any).query = function (this: unknown, q: any, ...rest: unknown[]) { if (q && typeof q.text === 'string') asked.push(q.text); return (real as any).call(this, q, ...rest); };
    try {
      const narrow = { ...cruz, agency: { ...cruz.agency, settings: { ...cruz.agency.settings, programsApart: true } }, within: { programs: [id.csProgram], sites: [] } };
      for (const who of [cruz, narrow]) { asked.length = 0; await files.listDocuments(who, { pageSize: 500 }); await files.listDocuments(who, { memberId: id.member, viaRecord: true }); await files.getDocument(who, (await files.listDocuments(who, { memberId: id.member, viaRecord: true })).documents[0]!.id);
        const longest = Math.max(...asked.map((t) => t.length)); expect(asked.length).toBeGreaterThan(3); expect(longest).toBeLessThan(16_000); }
    } finally { pg.Client.prototype.query = real; }
  });
  it('counts a contact for the case of the person who made it', async () => {
    const { contactContext } = await import('../../src/modules/casework/contact.js'); expect((await contactContext(cruz, id.member!)).episode?.id).toBe(id.cs); expect((await contactContext(ada, id.member!)).episode?.id).toBe(id.ecm);
  });
  it('opens another program only when its own team adds the person', async () => {
    const add = (who: any, user: any, episode: string | null) => engine.createRecord(who, 'care_team_member', { member_id: id.member, episode_id: episode, kind: 'internal', user_id: user.user.id, name: user.user.name, role: 'Other' }, { incomplete: true });
    await expect(add(cruz, cruz, id.ecm!)).rejects.toThrow(/Another person must add you/); await expect(add(cruz, lead, id.ecm!)).rejects.toThrow(/case you work on/); await expect(add(cruz, lead, null)).rejects.toThrow(/case you work on/);
    const row = await add(ada, cruz, id.ecm!); expect(await sees(cruz, 'episode')).toEqual(['cs', 'ecm']); expect(await sees(cruz, 'note')).toEqual(['csNote', 'ecmNote', 'loose']);
    await engine.updateRecord(ada, 'care_team_member', row.id, { active: false }); expect(await sees(cruz, 'episode')).toEqual(['cs']);
    await add(admin, cruz, null); expect(await sees(cruz, 'episode')).toEqual(['cs', 'ecm', 'oldEcm']);
  });
});
