// A referral to a program with a sensitive tag, from its arrival to the case: whichever way it arrives, nobody reads who it is about before an approved person
// opens it with a reason, and the work on it still finds its people. Asked through the server, as four signed-in people. Every person is fictional.
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { fixture, type Fixture } from '../compliance/fixture.js';

/* eslint-disable @typescript-eslint/no-explicit-any */
describe.skipIf(!process.env.TEST_DATABASE_URL)('a referral to a sensitive program', () => {
  let f: Fixture; let scope: typeof import('../../src/db/scope.js'); let app: any; let program = ''; let plain = ''; let payer = ''; let org = ''; let id = ''; let number = '';
  const NAME = 'Zztestquietname'; const NEED = 'Zztestneedwords'; const who: Record<string, { id: string; cookie: string }> = {};
  const ask = async (person: string, method: string, url: string, payload?: unknown, open?: string) => { const r = await app.inject({ method, url, payload, headers: { origin: 'http://localhost:5173', cookie: who[person]!.cookie, ...(open ? { 'x-restricted-open': open } : {}) } }); return { status: r.statusCode as number, body: r.json() as any, text: r.body as string }; };
  const act = (person: string, name: string, input: unknown, open?: string) => ask(person, 'POST', `/api/actions/${name}`, input, open);
  const details = (extra: Record<string, unknown> = {}) => ({ direction: 'in', status: 'new', program_id: program, payer_id: payer, origin: 'hospital', arrived_by: 'Fax', source_organization_id: org, person_first_name: NAME, person_last_name: 'Zztestlast', person_dob: '1988-03-04', person_cin: '91234567Z', person_language: 'spanish', person_phone: '8055550170', referral_type: 'community', referrer_relationship: 'Nurse', referrer_name: 'ZZTEST Hospital', referrer_phone: '8055550199', referrer_email: 'zztest@hospital.example', referral_date: '2026-12-21', populations: ['homeless_adult'], member_aware: 'yes', urgency: 'routine', reason: NEED, ...extra });
  const open = async (person: string, record: string) => { const r = await act(person, 'open_restricted_records', { object: 'referral', record_id: record, reason: 'care_coordination', details: 'ZZTEST reviewing the referral' }); expect(r.status, r.text).toBe(200); return (r.body.result ?? r.body).id as string; };
  const answer = (r: { body: any }) => r.body.result ?? r.body;
  beforeAll(async () => {
    f = await fixture(process.env.TEST_DATABASE_URL!); scope = await import('../../src/db/scope.js'); const { buildApp } = await import('../../src/app.js'); app = await buildApp({ logger: false }); (await import('../../src/modules/casework/engine.js')).installCasework();
    const { addUserToAgency } = await import('../../src/lib/agencies.js'); const slug = f.backup.user.email.split('@')[1]!;
    for (const [name, role] of [['intake', 'intake_coordinator'], ['second', 'intake_coordinator'], ['lead', 'supervisor'], ['carer', 'care_manager']] as const) {
      const [r] = await f.db.query<{ id: string }>(`select id from role where agency_id = $1 and key = $2`, [f.agencyId, role]); const uid = await addUserToAgency({ agencyId: f.agencyId, roleId: r!.id, name: `Zztest ${name}`, email: `${name}@${slug}`, password: 'violet-Harbor-lamp-1!' });
      const s = await app.inject({ method: 'POST', url: '/api/auth/sign-in/email', headers: { origin: 'http://localhost:5173' }, payload: { email: `${name}@${slug}`, password: 'violet-Harbor-lamp-1!' } }); who[name] = { id: uid, cookie: s.cookies.map((c: any) => `${c.name}=${c.value}`).join('; ') };
    }
    const make = async (object: string, data: Record<string, unknown>) => (await f.engine.createRecord(f.officer, object, data, { system: true })).id;
    program = await make('program', { name: 'ZZTEST Safe House', type: 'other', status: 'active', record_tag: 'sensitive_service' }); plain = await make('program', { name: 'ZZTEST Food', type: 'other', status: 'active' }); org = await make('organization', { name: 'ZZTEST Hospital' }); payer = await make('payer', { name: 'ZZTEST Plan', payer_id: 'ZZ9', type: 'medi_cal_mcp' });
    await f.db.query(`update role set record_access = 'all' where agency_id = $1`, [f.agencyId]);
  }, 180_000);
  afterAll(async () => { await app?.close(); await f?.end(); });

  it('takes the tag on arrival; with nobody approved it still has an owner and the privacy officer is asked', async () => {
    const r = await ask('intake', 'POST', '/api/o/referral', details()); expect(r.status, r.text).toBeLessThan(300); id = r.body.id; number = r.body.number; expect(r.body.sensitive_tags).toEqual(['sensitive_service']);
    const [row] = await f.db.query<any>(`select owner_id, sensitive_tags from o_referral where id = $1`, [id]); expect(row.sensitive_tags).toEqual(['sensitive_service']); expect(row.owner_id).toBeTruthy();
    const tasks = await f.openTasks(`referral:${id}:approve`); expect(tasks).toHaveLength(1); expect(tasks[0]!.assignee_id).toBe(f.officer.user.id); expect(tasks[0]!.subject).toContain(number);
  });

  it('is on no list, count or search of anybody, also not of the person who keyed it', async () => {
    for (const p of ['intake', 'lead', 'carer']) {
      for (const [how, url, body] of [['GET', '/api/intake/referrals?view=all'], ['GET', `/api/intake/referrals?view=all&q=${NAME}`], ['POST', '/api/o/referral/query', {}], ['POST', '/api/o/referral/query', { q: 'Zztestlast' }], ['GET', '/api/o/referral/lookup?q=Zztestlast'], ['GET', '/api/search?q=Zztestlast']] as const) { const r = await ask(p, how, url, body); expect(r.status, `${url} ${r.text}`).toBe(200); expect(r.text, `${p} ${url}`).not.toContain(NAME); expect(r.text, `${p} ${url}`).not.toContain(id); }
      const box = await ask(p, 'GET', '/api/intake/referrals?view=all'); expect(box.body).toMatchObject({ counts: { all: 0 }, restricted: [] });
      expect((await ask(p, 'GET', `/api/intake/referrals/${id}`)).status).toBe(404); expect(answer(await act(p, 'get_restricted_records', { object: 'referral', record_id: id }))).toEqual({ present: false });
      expect((await act(p, 'open_restricted_records', { object: 'referral', record_id: id, reason: 'care_coordination', details: 'ZZTEST I would like to look' })).status).toBeGreaterThanOrEqual(400);
    }
  });

  it('once people are approved, goes to one of them, who sees a neutral line and opens it with a reason', async () => {
    const { allActions } = await import('../../src/platform/actions.js'); for (const p of ['second', 'lead']) await scope.runScope(scope.requestScope(null), async () => { scope.enterAgency(f.agencyId); await allActions().find((a) => a.name === 'decide_tag_approval')!.run(f.officer, { tag: 'sensitive_service', user_id: who[p]!.id, approved: true } as never); });
    // The one that waited goes to the first of them by itself, and the officer's task is done.
    expect((await f.db.query<any>(`select owner_id from o_referral where id = $1`, [id]))[0].owner_id).toBe(who.second!.id); expect(await f.openTasks(`referral:${id}:approve`)).toEqual([]);
    const made = await ask('intake', 'POST', '/api/o/referral', details({ owner_id: who.intake!.id })); const [row] = await f.db.query<any>(`select owner_id, backup_owner_id from o_referral where id = $1`, [made.body.id]); expect(row).toEqual({ owner_id: who.second!.id, backup_owner_id: who.lead!.id });
    const [told] = await f.db.query<any>(`select title, body from notification where agency_id = $1 and user_id = $2 and link = $3`, [f.agencyId, who.second!.id, `/referrals/${made.body.id}`]); expect(JSON.stringify(told)).not.toMatch(/Zztestquiet|Safe House|violence/i);
    const box = await ask('second', 'GET', '/api/intake/referrals?view=all'); expect(box.body.restricted.map((r: any) => r.number)).toEqual(expect.arrayContaining([number, made.body.number])); expect(box.text).not.toMatch(/Zztestquiet|Zztestneed|Safe House|violence/i); expect(box.body.counts.all).toBe(0);
    // Asking for it by program or name would tell what it is about.
    expect((await ask('second', 'GET', `/api/intake/referrals?view=all&programId=${program}`)).body.restricted).toEqual([]);
    expect((await ask('second', 'GET', `/api/intake/referrals/${id}`)).status).toBe(404); const o = await open('second', id); const page = await ask('second', 'GET', `/api/intake/referrals/${id}`, undefined, o); expect(page.body.referral.person_first_name).toBe(NAME);
    // The other one about the same person is told to somebody who has this one open.
    expect(page.body.duplicates).toEqual([expect.objectContaining({ id: made.body.id, name: 'Restricted referral' })]); expect((await ask('second', 'GET', `/api/intake/referrals/${made.body.id}`, undefined, o)).status).toBe(404); // one opening, one record
    expect((await ask('lead', 'GET', `/api/intake/referrals/${id}`, undefined, o)).status).toBe(404); // and one person
    const dup = await ask('second', 'POST', `/api/intake/referrals/${made.body.id}/duplicate`, { ofReferralId: id, note: NEED }, await open('second', made.body.id)); expect(dup.status, dup.text).toBe(200); expect((await f.db.query<any>(`select status from o_referral where id = $1`, [made.body.id]))[0]).toEqual({ status: 'duplicate' });
    const plainOne = await ask('intake', 'POST', '/api/o/referral', details({ program_id: plain, person_first_name: 'Zztestplain' })); expect((await ask('intake', 'GET', `/api/intake/referrals/${plainOne.body.id}`)).body.duplicates).toEqual([]);
  });

  it('keeps its words out of tasks, the audit trail and the database', async () => {
    const o = await open('second', id); const r = await ask('second', 'POST', `/api/intake/referrals/${id}/request-information`, { what: `${NEED} papers` }, o); expect(r.status, r.text).toBe(200);
    const [task] = await f.db.query<any>(`select * from o_task where referral_id = $1 and source_key is null`, [id]); expect(task).toMatchObject({ subject: `Open restricted referral ${number}`, description: null, member_id: null, assignee_id: who.second!.id });
    expect((await ask('second', 'GET', `/api/o/referral/${id}/activity?all=1`, undefined, o)).text).toContain('papers'); // what was to be done stands on the referral itself
    const back = await ask('second', 'POST', `/api/intake/referrals/${id}/assign`, { ownerId: who.intake!.id }, o); expect(back.status).toBeGreaterThanOrEqual(400); expect(back.text).toContain('not approved');
    for (const [table, where] of [['audit_log', 'agency_id = $1'], ['activity', 'agency_id = $1'], ['notification', 'agency_id = $1'], ['o_task', 'agency_id = $1'], ['o_referral', "agency_id = $1 and program_id <> $2"]] as const) {
      const [n] = await f.db.query<{ n: number }>(`select count(*)::int as n from ${table} t where ${where} and position($${where.includes('$2') ? 3 : 2} in t::text) > 0`, where.includes('$2') ? [f.agencyId, plain, NAME] : [f.agencyId, NAME]); expect(n!.n, table).toBe(0);
    }
  });

  it('closes the files that hang on it, also one that was filed first', async () => {
    const { createDocumentFromBuffer, linkDocument } = await import('../../src/modules/documents/files.js'); const file = (name: string, links: any[]) => scope.inAgency(f.agencyId, () => createDocumentFromBuffer(f.backup, Buffer.from(`${NEED} ${name}`), { name, mime: 'text/plain', links }));
    const a = await file('zztest-a.txt', [{ object: 'referral', recordId: id }]); expect(a.sensitive_tags).toEqual(['sensitive_service']); const b = await file('zztest-b.txt', []);
    const o = await open('second', id); expect((await ask('second', 'GET', `/api/documents/${a.id}`)).status).toBe(404); expect((await ask('second', 'GET', `/api/documents/${a.id}`, undefined, o)).status).toBe(200);
    await scope.inAgency(f.agencyId, () => scope.openTags('tagging', () => linkDocument(f.backup, b.id, 'referral', id))).catch(() => undefined); const [closed] = await f.db.query<any>(`select sensitive_tags from o_document where id = $1`, [b.id]);
    if ((await f.db.query(`select 1 from doc_link where document_id = $1`, [b.id])).length) expect(closed.sensitive_tags).toEqual(['sensitive_service']);
  });

  it('lets only intake read the mailbox, and closes an email with its referral', async () => {
    const file = Buffer.from(['From: Zztest Nurse <zz@hospital.example>', 'Subject: Referral', `Message-ID: <${Date.now()}@zz>`, 'Date: Tue, 22 Dec 2026 10:00:00 -0800', '', `${NAME} ${NEED}`].join('\r\n')).toString('base64');
    const mail = answer(await act('intake', 'add_intake_email', { file })).id; expect(answer(await act('intake', 'list_intake_emails', {})).emails).toHaveLength(1); expect((await act('carer', 'get_intake_email', { message_id: mail })).status).toBe(404); expect((await act('carer', 'add_intake_email', { file })).status).toBe(403);
    expect(answer(await act('lead', 'list_intake_emails', {})).emails).toHaveLength(1); // the backup owner
    const r = await ask('intake', 'POST', '/api/o/referral', details({ arrived_by: 'Email', person_dob: '1990-01-01', person_cin: null })); const s = await act('intake', 'settle_intake_email', { message_id: mail, referral_id: r.body.id }); expect(s.status, s.text).toBe(200);
    expect(answer(await act('intake', 'list_intake_emails', { status: 'referral' })).emails).toEqual([]); expect((await act('intake', 'get_intake_email', { message_id: mail })).status).toBe(404);
    const [n] = await f.db.query<{ n: number }>(`select count(*)::int as n from intake_message t where position($1 in t::text) > 0`, [NEED]); expect(n!.n).toBe(0);
  });

  it('gives its tag to the case, and the answers of the acceptance stand on it', async () => {
    const o = await open('second', id); const r = await ask('second', 'POST', `/api/intake/referrals/${id}/accept`, { otherProgram: 'yes', otherProgramName: 'ZZTEST Waiver', careManagerId: who.carer!.id }, o); expect(r.status, r.text).toBe(200); expect(r.body.episode_id).toBeTruthy();
    const [e] = await f.db.query<any>(`select sensitive_tags, duplicative_program_name, care_manager_id, member_id from o_episode where id = $1`, [r.body.episode_id]); expect(e).toMatchObject({ sensitive_tags: ['sensitive_service'], duplicative_program_name: 'ZZTEST Waiver', care_manager_id: who.carer!.id });
    expect((await ask('second', 'GET', `/api/o/episode/${r.body.episode_id}`, undefined, o)).status).toBe(404); // the case is opened from the member, with its own reason
    const files = await f.db.query<any>(`select d.member_id from o_document d join doc_link l on l.document_id = d.id where l.record_id = $1 and l.object = 'referral'`, [id]); expect(files[0].member_id).toBe(e.member_id); expect((await ask('second', 'GET', `/api/intake/referrals/${id}`, undefined, o)).status).toBe(200);
    // A tag put on by hand goes along too, though the program has none.
    const p = await ask('intake', 'POST', '/api/o/referral', details({ program_id: plain, person_first_name: 'Zztesthand', person_last_name: 'Zztestother', person_dob: '1971-02-03', person_cin: '91234568Z', person_phone: '8055550171' })); await act('lead', 'add_sensitive_tags', { object: 'referral', record_id: p.body.id, tags: ['sensitive_service'] }).then((x) => expect(x.status, x.text).toBe(200));
    expect((await ask('intake', 'GET', `/api/intake/referrals/${p.body.id}`)).status).toBe(404); const o2 = await open('second', p.body.id); const done = await ask('second', 'POST', `/api/intake/referrals/${p.body.id}/accept`, { otherProgram: 'later' }, o2); expect(done.status, done.text).toBe(200);
    expect((await f.db.query<any>(`select sensitive_tags from o_episode where id = $1`, [done.body.episode_id]))[0].sensitive_tags).toEqual(['sensitive_service']);
  });

  it('closes an outgoing referral and a plan form of a restricted case, and names neither in a task', async () => {
    const [e] = await f.db.query<any>(`select id, member_id from o_episode where agency_id = $1 and sensitive_tags is not null limit 1`, [f.agencyId]); const { createTask } = await import('../../src/modules/clinical/common.js'); const { internal } = await import('../../src/modules/planforms/internal.js');
    const [out, form] = await scope.openTags('inherit', async () => [await f.engine.createRecord(f.officer, 'referral_out', { member_id: e.member_id, episode_id: e.id, service: 'domestic_violence_services', organization_name: 'Zztestquietplace', reason: NEED, consent_basis: 'none' }, { system: true }), await f.engine.createRecord(f.officer, 'plan_form', internal({ member_id: e.member_id, episode_id: e.id, form_set: 'zztest', form_id: 'zztest', form_title: 'Zztestquietform', form_version: '1', form_kind: 'other', status: 'draft' }), { system: true })]);
    for (const r of [out, form]) expect(r.sensitive_tags).toEqual(['sensitive_service']);
    for (const p of ['second', 'lead', 'carer']) for (const url of ['/api/o/referral_out/query', '/api/o/plan_form/query']) expect((await ask(p, 'POST', url, {})).text, `${p} ${url}`).not.toMatch(/Zztestquiet/);
    const t = await createTask(f.officer, { subject: 'Send Zztestquietform', source: 'Plan form', source_key: `plan_form:${form.id}:next`, member_id: e.member_id }); expect(t.subject).toBe(`Open restricted plan form ${form.number}`);
  });

  it('gives the tag of a conversation to what is made from it, and closes a conversation linked to a tagged case', async () => {
    const [e] = await f.db.query<any>(`select id, number, member_id from o_episode where agency_id = $1 and sensitive_tags is not null order by created_at limit 1`, [f.agencyId]);
    const make = async (subject: string) => { const r = await ask('second', 'POST', '/api/messaging/threads', { memberId: e.member_id, subject }); expect(r.status, r.text).toBeLessThan(300); return (r.body.id ?? r.body.thread?.id) as string; };
    const member = async () => { const r = await act('second', 'open_restricted_records', { member_id: e.member_id, reason: 'care_coordination', details: 'ZZTEST working on the case' }); expect(r.status, r.text).toBe(200); return answer(r).id as string; };
    // A conversation tagged by hand: a referral made from it is tagged, though its program is not.
    const a = await make('Zztesttalkone'); expect((await act('second', 'add_sensitive_tags', { object: 'conversation', record_id: a, tags: ['sensitive_service'] })).status).toBe(200); const o = await member();
    const closed = await ask('second', 'POST', '/api/o/referral', details({ program_id: plain, person_dob: '1973-02-03', person_cin: null, member_id: e.member_id, conversation_id: a })); expect(closed.status, closed.text).toBeGreaterThanOrEqual(400); // not opened, not made
    const r = await ask('second', 'POST', '/api/o/referral', details({ program_id: plain, person_dob: '1973-02-03', person_cin: null, member_id: e.member_id, conversation_id: a }), o); expect(r.status, r.text).toBeLessThan(300); expect(r.body.sensitive_tags).toEqual(['sensitive_service']);
    const task = await ask('second', 'POST', `/api/messaging/threads/${a}/task`, { subject: 'Follow up: Zztesttalkone' }, o); expect(task.status, task.text).toBeLessThan(300); expect(task.text).not.toContain('Zztesttalkone');
    // An ordinary one, linked to the tagged case: closed before it names the case.
    const b = await make('Zztesttalktwo'); const l = await ask('second', 'POST', `/api/messaging/threads/${b}/links`, { object: 'episode', id: e.id }, o); expect(l.status, l.text).toBe(200);
    expect((await f.db.query<any>(`select sensitive_tags from o_conversation where id = $1`, [b]))[0].sensitive_tags).toEqual(['sensitive_service']); expect((await f.db.query<any>(`select name from msg_thread_link where thread_id = $1 and object = 'episode'`, [b]))[0].name).toBe(e.number);
    for (const p of ['intake', 'lead', 'carer']) expect((await ask(p, 'GET', `/api/messaging/threads/${b}`)).status, p).toBe(404);
    // One that was linked before the tag came closes with the record.
    const c = await make('Zztesttalkthree'); const q = await ask('intake', 'POST', '/api/o/referral', details({ program_id: plain, person_first_name: 'Zztestlinked', person_last_name: 'Zztestlinkedlast', person_dob: '1974-02-03', person_cin: null, member_id: e.member_id })); expect((await ask('second', 'POST', `/api/messaging/threads/${c}/links`, { object: 'referral', id: q.body.id })).status).toBe(200);
    const t = await act('second', 'add_sensitive_tags', { object: 'referral', record_id: q.body.id, tags: ['sensitive_service'] }); expect(t.status, t.text).toBe(200);
    expect((await f.db.query<any>(`select sensitive_tags from o_conversation where id = $1`, [c]))[0].sensitive_tags).toEqual(['sensitive_service']); expect((await f.db.query<any>(`select name from msg_thread_link where thread_id = $1 and object = 'referral'`, [c]))[0].name).toBeNull();
  });

  it('shows nothing of a tagged case in the member list, its export, the alerts on the member or a letter', async () => {
    const [e] = await f.db.query<any>(`select id, member_id from o_episode where agency_id = $1 and sensitive_tags is not null order by created_at limit 1`, [f.agencyId]); await f.db.query(`update o_program set name = 'Zztestquietprogram' where id = $1`, [program]);
    await scope.openTags('inherit', () => f.engine.createRecord(f.officer, 'authorization', { member_id: e.member_id, episode_id: e.id, payer_id: payer, program_id: program, status: 'approved', type: 'initial', start_date: '2026-12-01', end_date: '2026-12-28' }, { system: true, incomplete: true } as never));
    for (const p of ['second', 'lead', 'carer']) {
      const list = await ask(p, 'POST', '/api/o/member/query', {}); expect(list.status, list.text).toBe(200); expect(list.text, p).not.toContain('Zztestquietprogram');
      const row = (list.body.records as any[]).find((m) => m.id === e.member_id); expect(row, p).toBeTruthy(); expect([row.programs ?? null, row.case_stages ?? null], p).toEqual([null, null]);
      const auths = await ask(p, 'POST', '/api/o/authorization/query', {}); expect(auths.text, `${p} authorizations`).not.toContain('Zztestquietprogram');
      const head = await ask(p, 'GET', `/api/members/${e.member_id}/case`); expect(head.status, head.text).toBe(200); expect(head.text, p).not.toMatch(/Zztestquietprogram|Approval ends/);
    }
    // A letter made from the referral, by somebody who may open it.
    const { buildMergeData } = await import('../../src/modules/documents/merge.js'); const [r] = await f.db.query<any>(`select id from o_referral where agency_id = $1 and program_id = $2 limit 1`, [f.agencyId, program]);
    const v = await scope.runScope(scope.requestScope(null), async () => { scope.enterAgency(f.agencyId); scope.enterTags(r.id, ['sensitive_service']); return buildMergeData(f.backup, { object: 'referral', recordId: r.id }); }); expect((v.referral as any)?.number).toBeTruthy(); expect((v._held as any)?.['referral.program_id'] ?? JSON.stringify(v._held)).toContain('sensitive'); expect(JSON.stringify(v)).not.toContain('Zztestquietprogram');
  });

  it('does not name the program through a filter, a group, a count, a sort order or a report, and loses no row of it', async () => {
    const [a] = await f.db.query<any>(`select id, member_id, episode_id from o_authorization where agency_id = $1 and program_id = $2 limit 1`, [f.agencyId, program]);
    const line = await scope.openTags('billing', () => f.engine.createRecord(f.officer, 'service_line', { member_id: a.member_id, episode_id: a.episode_id, program_id: program, payer_id: payer, service_date: '2026-12-10', units: 1, charge: 100, status: 'ready' }, { system: true, skipHooks: true, incomplete: true } as never));
    for (const [object, id] of [['authorization', a.id], ['service_line', line.id]] as const) {
      const list = async (body: unknown) => { const r = await ask('lead', 'POST', `/api/o/${object}/query`, body); expect(r.status, r.text).toBe(200); return r; };
      const all = await list({}); expect((all.body.records as any[]).find((r) => r.id === id)?._labels.program_id, object).toBe('Restricted'); expect(all.text).not.toContain('Zztestquietprogram');
      const asked = await list({ filters: [{ field: 'program_id', op: 'in', value: [program] }] }); expect([object, asked.body.total]).toEqual([object, 0]);
      const sorted = await list({ sort: [{ field: 'program_id', dir: 'asc' }] }); expect(sorted.body.total).toBe(all.body.total);
      const sums = await ask('lead', 'POST', `/api/o/${object}/aggregate`, { groupBy: ['program_id'] }); expect(sums.status, sums.text).toBe(200); expect(sums.text).not.toContain(program); expect(sums.text).not.toContain('Zztestquietprogram');
      for (const definition of [{ object, columns: [{ field: 'number' }, { field: 'program_id' }, { field: 'program_id.name' }] }, { object, rows: [{ field: 'program_id' }], measures: [{ id: 'n', fn: 'count', label: 'Records' }] }]) {
        const report = await ask('lead', 'POST', '/api/reports/run', { definition }); expect(report.status, report.text).toBe(200); expect(report.text).not.toContain('Zztestquietprogram'); expect(report.text).not.toContain(program); }
    }
  });
  it('hands out no ID of the program either, and keeps it through a save by somebody who does not see it', async () => {
    const [a] = await f.db.query<any>(`select id from o_authorization where agency_id = $1 and program_id = $2 limit 1`, [f.agencyId, program]); const [l] = await f.db.query<any>(`select id from o_service_line where agency_id = $1 and program_id = $2 limit 1`, [f.agencyId, program]);
    await scope.openTags('billing', () => f.engine.updateRecord(f.officer, 'authorization', a.id, { program_id: plain }, { system: true, skipHooks: true } as never)); await scope.openTags('billing', () => f.engine.updateRecord(f.officer, 'authorization', a.id, { program_id: program }, { system: true, skipHooks: true } as never));
    for (const [object, id] of [['authorization', a.id], ['service_line', l.id]] as const) {
      const one = await ask('lead', 'GET', `/api/o/${object}/${id}`); expect(one.status, one.text).toBe(200); expect(one.text).not.toContain(program); expect(one.body).toMatchObject({ program_id: null, _labels: { program_id: 'Restricted' } }); expect(one.body._masked).toContain('program_id');
      expect((await ask('lead', 'POST', `/api/o/${object}/query`, {})).text).not.toContain(program);
      const past = await ask('lead', 'GET', `/api/o/${object}/${id}/history`); expect(past.status, past.text).toBe(200); expect(past.text).not.toContain(program); expect(past.text).not.toMatch(/Safe House|Zztestquietprogram/);
    }
    expect((await ask('lead', 'GET', `/api/o/authorization/${a.id}/history`)).text).toContain('Restricted');
    const as = async (data: Record<string, unknown>) => ask('lead', 'PATCH', `/api/o/authorization/${a.id}`, data);
    const kept = await as({ program_id: null, notes: 'Zztest a note' }); expect(kept.status, kept.text).toBe(200); expect(kept.text).not.toContain(program); expect((await f.db.query<any>(`select program_id from o_authorization where id = $1`, [a.id]))[0].program_id).toBe(program);
    const other = await as({ program_id: plain }); expect(other.status).toBe(400); expect(other.text).toContain('restricted program'); expect((await f.db.query<any>(`select program_id from o_authorization where id = $1`, [a.id]))[0].program_id).toBe(program);
    // Where a program stands for itself, people still choose it.
    expect((await ask('lead', 'POST', '/api/o/program/query', {})).text).toContain(program);
  });
  it('closes the outreach attempts and the consents of the case, bills the attempt all the same, and keeps a form for the whole member open', async () => {
    const [e] = await f.db.query<any>(`select id, member_id from o_episode where agency_id = $1 and program_id = $2 and sensitive_tags is not null limit 1`, [f.agencyId, program]); const words = 'Zztestattemptwords';
    const o = answer(await act('second', 'open_restricted_records', { member_id: e.member_id, reason: 'care_coordination', details: 'ZZTEST working on the case' })).id as string;
    const refused = await ask('second', 'POST', '/api/o/outreach_attempt', { member_id: e.member_id, episode_id: e.id, method: 'phone', outcome: 'no_answer', consent_exception: 'Zztest called back' }); expect(refused.status).toBeGreaterThanOrEqual(400);
    const tried = await ask('second', 'POST', '/api/o/outreach_attempt', { member_id: e.member_id, episode_id: e.id, method: 'phone', outcome: 'no_answer', duration_minutes: 5, comment: words, consent_exception: 'Zztest called back' }, o); expect(tried.status, tried.text).toBeLessThan(300); expect(tried.body.sensitive_tags).toEqual(['sensitive_service']);
    const release = await scope.openTags('follow-up', () => f.engine.createRecord(f.officer, 'consent', { member_id: e.member_id, episode_id: e.id, type: 'release_of_information', title: words, recipient_name: words, categories: ['general_medical'], signed_on: '2026-12-01', method: 'electronic', status: 'active', signers: ['member'] }, { system: true, skipHooks: true } as never)); expect(release.sensitive_tags).toEqual(['sensitive_service']);
    const wide = await f.engine.createRecord(f.officer, 'consent', { member_id: e.member_id, episode_id: e.id, type: 'telehealth_video', signed_on: '2026-12-01', method: 'electronic', status: 'active', signers: ['member'] }, { system: true, skipHooks: true } as never); expect(wide).toMatchObject({ sensitive_tags: null, episode_id: null });
    for (const object of ['outreach_attempt', 'consent']) {
      const list = await ask('lead', 'POST', `/api/o/${object}/query`, { filters: [{ field: 'member_id', op: 'eq', value: e.member_id }] }); expect(list.status, list.text).toBe(200); expect(list.text).not.toContain(words); expect(list.body.total, object).toBe(object === 'consent' ? 1 : 0);
      const mine = await ask('second', 'POST', `/api/o/${object}/query`, { filters: [{ field: 'member_id', op: 'eq', value: e.member_id }] }, o); expect(mine.text, object).toContain(words);
      expect((await f.db.query<any>(`select count(*)::int as n from o_${object} t where position($1 in t::text) > 0`, [words]))[0].n, object).toBe(0);
    }
    expect((await ask('lead', 'GET', `/api/o/member/${e.member_id}/activity?all=1`)).text).not.toContain(words);
    // The charge of the attempt is made and stands in billing's list, with a neutral program.
    const { captureFromOutreach } = await import('../../src/modules/billing/lines.js'); const made = await scope.inAgency(f.agencyId, () => scope.closedTags(() => captureFromOutreach(f.officer, tried.body.id))); expect(made.line, JSON.stringify(made)).toBeTruthy();
    const charges = await ask('lead', 'POST', '/api/o/service_line/query', { filters: [{ field: 'member_id', op: 'eq', value: e.member_id }] }); expect(charges.text).toContain(made.line!.number as string); expect(charges.text).not.toContain(program);
    // The sharing check says no without naming what is on file, and yes for the person who opened the case.
    const { canDisclose } = await import('../../src/modules/clinical/consents.js'); const asked = await scope.inAgency(f.agencyId, () => scope.closedTags(() => canDisclose(f.backup, { memberId: e.member_id, category: 'mental_health', recipientName: words }))); expect(JSON.stringify(asked)).not.toContain(words);
  });
  it('gives the tag at start-up to what was written before its type could carry one', async () => {
    const [e] = await f.db.query<any>(`select id, member_id from o_episode where agency_id = $1 and program_id = $2 and sensitive_tags is not null limit 1`, [f.agencyId, program]); const [a] = await f.db.query<any>(`select id from o_outreach_attempt where episode_id = $1 limit 1`, [e.id]);
    const { setTags, tagsCatchUp } = await import('../../src/modules/security/sensitive-records.js'); await scope.inAgency(f.agencyId, () => setTags(f.officer, 'outreach_attempt', a.id, [])); expect((await f.db.query<any>(`select sensitive_tags, comment from o_outreach_attempt where id = $1`, [a.id]))[0]).toEqual({ sensitive_tags: null, comment: 'Zztestattemptwords' });
    expect(await scope.across('start-up', () => tagsCatchUp())).toBeGreaterThan(0); const [row] = await f.db.query<any>(`select sensitive_tags, position('Zztestattemptwords' in t::text) as at from o_outreach_attempt t where id = $1`, [a.id]); expect(row).toEqual({ sensitive_tags: ['sensitive_service'], at: 0 });
    expect(await scope.across('start-up', () => tagsCatchUp())).toBe(0);
  });
  it('closes what was written before, when an ordinary referral is moved to the program', async () => {
    const r = await ask('intake', 'POST', '/api/o/referral', details({ program_id: plain, person_first_name: 'Zztestmoved', person_last_name: 'Zztestmovedlast', person_dob: '1972-02-03', person_cin: null })); await ask('intake', 'POST', `/api/intake/referrals/${r.body.id}/request-information`, { what: 'Zztestmovedwords' });
    const m = await ask('intake', 'PATCH', `/api/o/referral/${r.body.id}`, { program_id: program }); expect(m.status, m.text).toBe(200); expect((await ask('intake', 'GET', `/api/intake/referrals/${r.body.id}`)).status).toBe(404);
    for (const t of ['audit_log', 'activity', 'o_task', 'o_referral']) { const [n] = await f.db.query<{ n: number }>(`select count(*)::int as n from ${t} t where agency_id = $1 and position('Zztestmoved' in t::text) > 0`, [f.agencyId]); expect(n!.n, t).toBe(0); }
  });

  it('arrives closed from a health plan’s file and from a lead as well', async () => {
    const { readFileSync } = await import('node:fs'); const name = 'MIF_1245319599_HARBOR_M_112026_11302026080000.csv'; const data = readFileSync(new URL(`../exchange/fixtures/${name}`, import.meta.url));
    await f.db.query(`update agency set npi = '1245319599' where id = $1`, [f.agencyId]); const [agency] = await f.db.query<any>(`select * from agency where id = $1`, [f.agencyId]); const admin = { ...f.backup, agency };
    const plan = (await f.engine.createRecord(admin, 'payer', { name: 'CenCal Health', short_name: 'CenCal', type: 'medi_cal_mcp', status: 'active' }, { system: true })).id; await f.engine.createRecord(admin, 'program', { name: 'ZZTEST ECM', code: 'ECM', type: 'ecm', status: 'active', record_tag: 'sensitive_service' }, { system: true });
    await scope.inAgency(f.agencyId, async () => { await (await import('../../src/modules/exchange/profiles.js')).ensureDefaults(admin); const inbound = await import('../../src/modules/exchange/inbound.js'); const { file } = await inbound.receiveInbound(admin, { kind: 'MIF', payerId: plan, fileName: name, data, source: 'upload' }); expect((await inbound.applyInbound(admin, file.id, { acknowledgeNotConfirmed: true })).summary.failed).toBe(0); });
    const came = await f.db.query<any>(`select sensitive_tags from o_referral where agency_id = $1 and payer_id = $2`, [f.agencyId, plan]); expect(came.length).toBeGreaterThan(0); expect(came.every((r) => r.sensitive_tags?.includes('sensitive_service'))).toBe(true);
    const lead = await f.engine.createRecord(admin, 'lead', { first_name: 'Zztestlead', last_name: 'Zztestleadlast', status: 'new', source: 'website_form' }, { system: true }); const { convertLead } = await import('../../src/modules/crm/convert.js');
    const done = await scope.inAgency(f.agencyId, () => convertLead(admin, lead.id, { mode: 'member', programId: program, dateOfBirth: '1981-05-06' } as never)); expect(done.restricted).toBe('yes'); expect((await f.db.query<any>(`select sensitive_tags from o_referral where id = $1`, [done.referralId]))[0].sensitive_tags).toEqual(['sensitive_service']);
  });

  it('is handed over only to somebody approved, and the late ones are told to approved people', async () => {
    const r = await ask('intake', 'POST', '/api/o/referral', details({ person_dob: '1973-02-03', person_cin: null })); const owner = (await f.db.query<any>(`select owner_id from o_referral where id = $1`, [r.body.id]))[0].owner_id as string; const { approvedStaff } = await import('../../src/platform/sensitive.js'); expect((await scope.inAgency(f.agencyId, () => approvedStaff(f.agencyId, ['sensitive_service'], '2026-12-22'))).has(owner)).toBe(true);
    const { allActions } = await import('../../src/platform/actions.js'); const hand = (to: string) => scope.runScope(scope.requestScope(null), async () => { scope.enterAgency(f.agencyId); return allActions().find((a) => a.name === 'hand_over_staff_work')!.run(f.backup, { from_user_id: owner, to_user_id: to, kinds: ['referrals'] } as never) as Promise<any>; });
    const other = owner === who.second!.id ? who.lead!.id : who.second!.id; expect((await hand(who.intake!.id)).not_moved[0].reason).toContain('not approved'); const moved = await hand(other); expect(moved.moved, JSON.stringify(moved)).toBeGreaterThan(0); expect((await f.db.query<any>(`select owner_id, backup_owner_id from o_referral where id = $1`, [r.body.id]))[0]).toEqual({ owner_id: other, backup_owner_id: null });
    f.setNow('2026-12-24T19:00:00Z'); const { escalateUnopened } = await import('../../src/modules/intake/inbox.js'); await scope.across('jobs', () => escalateUnopened());
    const told = await f.db.query<any>(`select user_id from notification where agency_id = $1 and link = $2 and created_at >= '2026-12-24T18:00:00Z'`, [f.agencyId, `/referrals/${r.body.id}`]); expect(told.length).toBeGreaterThan(0); expect(told.every((t) => [who.second!.id, who.lead!.id].includes(t.user_id))).toBe(true);
  });
});
