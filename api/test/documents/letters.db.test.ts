// Letters and the member's contact details: what a safety hold, a confidential address and email consent keep out, and which coverage is written. Fictional people.
import { afterAll, beforeAll, describe, expect, it, vi } from 'vitest';
vi.hoisted(() => { Object.assign(process.env, { DATABASE_URL: process.env.TEST_DATABASE_URL ?? 'postgres://localhost/none', BETTER_AUTH_SECRET: 'test-only-secret-0123456789-0123456789', BETTER_AUTH_URL: 'http://localhost:3100', NODE_ENV: 'test', DISABLE_JOBS: 'true' }); });

const url = process.env.TEST_DATABASE_URL;
/* eslint-disable @typescript-eslint/no-explicit-any */
describe.skipIf(!url)('letters from templates', () => {
  let db: typeof import('../../src/db/client.js'); let engine: typeof import('../../src/platform/engine.js'); let templates: typeof import('../../src/modules/documents/templates.js'); let ctx: import('../../src/lib/context.js').Ctx; let payerA: any; let payerB: any; let letter: any;
  const make = (object: string, data: Record<string, unknown>) => engine.createRecord(ctx, object, data, { system: true });
  const BODY = 'To {{member.full_name}}\n{{member.street}}, {{member.city}}\nPhone {{member.phone}}\nEmail {{member.email}}\nPlan {{member.coverage.member_number_text}}';
  const person = (name: string, more: Record<string, unknown>) => make('member', { first_name: 'ZZTEST', last_name: name, date_of_birth: '1980-01-01', status: 'active', street: '12 Zzstreet', city: 'Zzville', phone: '805-555-0101', email: `${name.toLowerCase()}@example.test`, ok_email: true, ...more });
  beforeAll(async () => {
    await import('../../src/objects/index.js'); db = await import('../../src/db/client.js'); engine = await import('../../src/platform/engine.js'); templates = await import('../../src/modules/documents/templates.js'); await import('../../src/routes/index.js'); await (await import('../../src/db/migrate.js')).runMigrations(); await (await import('../../src/platform/ddl.js')).syncObjectTables();
    const { createAgency, addUserToAgency } = await import('../../src/lib/agencies.js'); const slug = `zztest-letters-${Date.now()}`; const a = await createAgency({ name: 'ZZTEST Letters Agency', slug, timezone: 'America/Los_Angeles' });
    const { ctxForUser } = await import('../../src/modules/reports/store.js'); ctx = (await ctxForUser(a.id, await addUserToAgency({ agencyId: a.id, roleId: a.roles.supervisor!, name: 'Ana Ortiz', email: `a@${slug}.test`, password: 'violet-Harbor-lamp-42' })))!;
    payerA = await make('payer', { name: 'ZZTEST Plan A', type: 'commercial' }); payerB = await make('payer', { name: 'ZZTEST Plan B', type: 'commercial' });
    letter = await make('document_template', { name: 'ZZTEST letter', kind: 'letter', status: 'active', category: 'correspondence', body: BODY });
  }, 120_000);
  afterAll(async () => { await db?.pool.end().catch(() => undefined); });

  it('writes the coverage in force on the letter date, not the first in billing order', async () => {
    const m = await person('Cover', {});
    await make('coverage', { member_id: m.id, payer_id: payerA.id, rank: 1, member_number_text: 'ENDED1', effective_date: '2020-01-01', end_date: '2020-12-31', status: 'active' });
    await make('coverage', { member_id: m.id, payer_id: payerB.id, rank: 2, member_number_text: 'CURRENT2', effective_date: '2021-01-01', status: 'active' });
    const shown = await templates.previewText(ctx, BODY, { memberId: m.id });
    expect(shown.text).toContain('CURRENT2'); expect(shown.text).not.toContain('ENDED1'); expect(shown.held).toEqual([]);
    expect((await templates.previewText(ctx, BODY, { memberId: m.id, date: '2020-06-01' })).text).toContain('ENDED1');
    expect(shown.text).toContain('12 Zzstreet');
  });

  it('says what is held before the letter is made, never prints it, and makes it only when the person agrees', async () => {
    for (const [name, flags, gone, kept] of [['Hold', { safety_hold: true }, ['12 Zzstreet', 'Zzville', '555', 'example.test'], []], ['Secret', { confidential_address: true }, ['12 Zzstreet', 'Zzville'], ['555', 'example.test']], ['Noemail', { ok_email: false }, ['example.test'], ['12 Zzstreet', '555']]] as const) {
      const m = await person(name, flags as Record<string, unknown>);
      const shown = await templates.previewText(ctx, BODY, { memberId: m.id });
      for (const x of gone) expect(shown.text, name).not.toContain(x);
      for (const x of kept) expect(shown.text, name).toContain(x);
      expect(shown.held.length, name).toBeGreaterThan(0);
      for (const h of shown.held) { expect(shown.missing).toContain(h.field); expect(h.reason).toMatch(/(aren’t|not) printed/i); }
      await expect(templates.generateLetter(ctx, letter.id, { memberId: m.id }), name).rejects.toThrow(/not printed/i);
      const made = await templates.generateLetter(ctx, letter.id, { memberId: m.id, withoutHeld: true });
      const [kept_] = await db.query<any>(`select content from doc_text where document_id = $1`, [made.document.id]); expect(kept_.content).toContain(name);
      for (const x of gone) expect(kept_.content).not.toContain(x);
    }
  });

  it('holds the record the letter is made from too', async () => {
    const m = await person('Record', { safety_hold: true });
    const shown = await templates.previewText(ctx, '{{record.phone}}|{{member.phone_alt}}', { object: 'member', recordId: m.id });
    expect(shown.text).toBe('|'); expect(shown.held.map((h) => h.field)).toEqual(['record.phone', 'member.phone_alt']);
  });

  const kept = async (id: string) => (await db.query<{ description: string; name: string }>(`select name, description from o_document where id = $1`, [id]))[0]!;

  it('takes a document to sign only as approved with its gaps filled, and files a changed letter as the writer’s own words', async () => {
    const gapBody = '# Agreement\n\nI agree to visits from {{agency.name}}.\nCall me {{member.preferred_name}}, please.';
    const letter = await make('document_template', { name: 'ZZTEST gap letter', kind: 'letter', status: 'active', category: 'correspondence', body: gapBody });
    const consent = await make('document_template', { name: 'ZZTEST gap consent', kind: 'signable', status: 'active', category: 'correspondence', body: gapBody, summary: 'ZZTEST', what_it_means: 'ZZTEST', check_question: 'ZZTEST?', check_options: ['Yes', 'No'], check_answer: 'Yes' });
    const filled = 'Agreement', base = `# ${filled}\n\nI agree to visits from ZZTEST Letters Agency.\n`;
    for (const changed of [`${base}Call me Sam, please.\nI also agree to share everything.`, `${base}Call me Sam, please, and I pay for it all.`]) {
      await expect(templates.generateLetter(ctx, consent.id, { text: changed })).rejects.toThrow(/approved words stay/);
      const own = await templates.generateLetter(ctx, letter.id, { text: changed });
      expect(own.own_words).toBe(true); expect((await kept(own.document.id)).name).toMatch(/^Letter /); expect((await kept(own.document.id)).description).not.toContain('version');
    }
    for (const gaps of [`${base}Call me Sam, please.`, `${base}Call me , please.`]) {
      const made = await templates.generateLetter(ctx, consent.id, { text: gaps });
      expect(made.own_words).toBe(false); expect((await kept(made.document.id)).description).toContain('version 1');
    }
    // A letter takes an address or a reason of several lines in a gap; a paper to sign does not.
    const long = `${base}Call me Sam, please.\n12 Zzstreet, Apt. 4, please.\nZzville, please.`;
    expect((await templates.generateLetter(ctx, letter.id, { text: long })).own_words).toBe(false);
    await expect(templates.generateLetter(ctx, consent.id, { text: long })).rejects.toThrow(/approved words stay/);
  });

  it('asks somebody for the words when a step cannot make a letter, and goes on with the steps after it', async () => {
    const { executeActions } = await import('../../src/modules/workflow/actions.js');
    const m = await person('Gap', {}); const gapped = await make('document_template', { name: 'ZZTEST welcome', kind: 'letter', status: 'active', body: '## What happens next\n- \n' });
    const source = { kind: 'automation' as const, key: 'zz', label: 'ZZTEST rule' };
    const ran = await executeActions([{ type: 'generate_document', templateId: gapped.id as string }, { type: 'notify', to: { type: 'user', userId: ctx.user.id }, title: 'ZZTEST done' }],
      { ctx, object: 'member', record: m, scope: { record: m }, options: {}, calendar: {} as never, timezone: ctx.agency.timezone, source } as never);
    expect(ran.results[0]).toMatchObject({ status: 'skipped' }); expect(ran.results[0]!.detail).toContain('“What happens next” has nothing written'); expect(ran.results[1]!.status).not.toBe('failed'); expect(ran.failed).toBe(false);
    const tasks = await db.query<any>(`select subject, assignee_id from o_task where agency_id = $1 and member_id = $2`, [ctx.agency.id, m.id]);
    expect(tasks).toMatchObject([{ subject: 'Write and send “ZZTEST welcome”', assignee_id: ctx.user.id }]);
    expect(await db.query(`select 1 from o_document where agency_id = $1 and member_id = $2 and deleted_at is null`, [ctx.agency.id, m.id])).toEqual([]);
  });

  it('writes what happens next from the case, and leaves it to a person only when nobody looks after the member', async () => {
    await templates.ensureStarterLetters(ctx.agency.id);
    const [welcome] = await db.query<any>(`select id from o_document_template where agency_id = $1 and name = 'Welcome letter'`, [ctx.agency.id]);
    const alone = await person('Alone', {});
    await expect(templates.generateLetter(ctx, welcome.id, { memberId: alone.id })).rejects.toThrow(/What happens next/);
    const cared = await person('Cared', { care_manager_id: ctx.user.id });
    const said = async (id: string) => (await db.query<any>(`select content from doc_text where document_id = $1`, [id]))[0].content as string;
    const made = await templates.generateLetter(ctx, welcome.id, { memberId: cared.id });
    expect(await said(made.document.id)).toContain('Ana Ortiz will call you to arrange your first visit.');
    const calendar = await make('calendar', { name: 'ZZTEST Visits', type: 'team', agency_access: 'edit' });
    await make('calendar_event', { kind: 'appointment', title: 'ZZTEST visit', calendar_id: calendar.id, member_id: cared.id, staff_id: ctx.user.id, start_at: new Date(Date.now() + 3 * 86_400_000).toISOString(), end_at: new Date(Date.now() + 3 * 86_400_000 + 3_600_000).toISOString(), status: 'scheduled' });
    const booked = await templates.generateLetter(ctx, welcome.id, { memberId: cared.id });
    expect(await said(booked.document.id)).toContain('Your first appointment with us is on ');
  });

  it('gives a starter letter nobody changed the newer words, and leaves a changed one alone', async () => {
    const { LETTER_STARTERS } = await import('../../src/modules/documents/letter-starters.js');
    const [w, m] = ['welcome', 'missed'].map((key) => LETTER_STARTERS.find((l) => l.key === key)!);
    const body = async (name: string) => (await db.query<any>(`select body from o_document_template where agency_id = $1 and name = $2`, [ctx.agency.id, name]))[0].body as string;
    await db.query(`update o_document_template set body = $3 where agency_id = $1 and name = $2`, [ctx.agency.id, w!.name, w!.was]);
    await db.query(`update o_document_template set body = $3 where agency_id = $1 and name = $2`, [ctx.agency.id, m!.name, `${m!.was}\nOur own line.`]);
    await templates.ensureStarterLetters(ctx.agency.id);
    expect(await body(w!.name)).toBe(w!.body.trim());
    expect(await body(m!.name)).toBe(`${m!.was}\nOur own line.`);
  });
});
