// What people read says names and plain words, a signature has a name, and the figures of a required report add up. Every person is fictional.
import { afterAll, beforeAll, describe, expect, it, vi } from 'vitest';
vi.hoisted(() => { Object.assign(process.env, { DATABASE_URL: process.env.TEST_DATABASE_URL ?? 'postgres://localhost/none', BETTER_AUTH_SECRET: 'test-only-secret-0123456789-0123456789', BETTER_AUTH_URL: 'http://localhost:3100', NODE_ENV: 'test', DISABLE_JOBS: 'true' }); });
import { hasInternalWords, plainWords } from '../../src/lib/words.js';

const url = process.env.TEST_DATABASE_URL;
/* eslint-disable @typescript-eslint/no-explicit-any */
it('knows an internal id or code from ordinary words', () => {
  for (const bad of ['Billing setup needed (rate_not_set) for the plan', 'for contract 2a1c39fb-9b89-4d95-a838-96e11b02120d', 'setup (2a1c39fb): the terms', 'resolved: allowed_by_terms']) expect(hasInternalWords(bad), bad).toBe(true);
  for (const good of ['Finish the payer contract setup for ZZ Plan: the rate is empty.', 'Prepare the file for Dec 1, 2026 to Dec 31, 2026', 'Ask @[Ana Ortiz](829b4bee-8cc6-472c-9894-538642cc4222)', 'See /billing/charges?charge=abc_def', 'Claim CLM-000006 (adult)', null]) expect(hasInternalWords(good), String(good)).toBe(false);
  expect(() => plainWords('A task', 'Fix rate_not_set')).toThrow('rate_not_set');
});
describe.skipIf(!url)('names, words and figures', () => {
  let db: typeof import('../../src/db/client.js'); let engine: typeof import('../../src/platform/engine.js'); let ctx: import('../../src/lib/context.js').Ctx; let agencyId: string; let ana: string; let ecm: string;
  const make = (object: string, data: Record<string, unknown>) => engine.createRecord(ctx, object, data, { system: true });
  beforeAll(async () => {
    await import('../../src/objects/index.js'); db = await import('../../src/db/client.js'); engine = await import('../../src/platform/engine.js'); await import('../../src/routes/index.js'); await import('../../src/routes/reports.js'); await (await import('../../src/db/migrate.js')).runMigrations(); await (await import('../../src/platform/ddl.js')).syncObjectTables();
    const { createAgency, addUserToAgency } = await import('../../src/lib/agencies.js'); const slug = `zztest-names-${Date.now()}`; const a = await createAgency({ name: 'ZZTEST Names Agency', slug, timezone: 'America/Los_Angeles' }); agencyId = a.id; await addUserToAgency({ agencyId, roleId: a.roles.agency_admin!, name: 'Avery Quill', email: `avery@${slug}.test`, password: 'violet-Harbor-lamp-42' }); ana = await addUserToAgency({ agencyId, roleId: a.roles.supervisor!, name: 'Ana Ortiz', email: `ana@${slug}.test`, password: 'violet-Harbor-lamp-42' });
    ctx = await (await import('../../src/modules/workflow/store.js')).systemCtx(agencyId); ecm = String((await make('program', { name: 'ZZTEST ECM', type: 'ecm' })).id);
  }, 120_000);
  afterAll(async () => { await db?.pool.end().catch(() => undefined); });

  it('writes the signer’s name with every signature, refuses one without a name, and repairs old rows', async () => {
    const m = await make('member', { first_name: 'ZZTEST', last_name: 'Named', date_of_birth: '1980-01-01', status: 'active' }); const base = { member_id: m.id, type: 'care_coordination', service_date: '2026-11-04', author_id: ana, status: 'signed', signed_at: '2026-11-04T20:00:00Z' };
    expect((await make('note', { ...base, signed_by: ana })).signer_name).toBe('Ana Ortiz'); await expect(make('note', base)).rejects.toThrow('name of the signer is missing'); const old = await make('note', { ...base, signed_by: ana }); await db.query(`update o_note set signer_name = null where id = $1`, [old.id]);
    const { repairSignatureNames, SIGNATURES } = await import('../../src/platform/signatures.js'); await repairSignatureNames(); expect((await engine.getRecord(ctx, 'note', String(old.id))).signer_name).toBe('Ana Ortiz'); const { getObject } = await import('../../src/platform/registry.js'); for (const [o, list] of Object.entries(SIGNATURES)) for (const [at, name, by] of list) for (const k of [at, name, by]) if (k) expect(getObject(o)?.fields.some((f) => f.key === k), `${o}.${k}`).toBe(true);
  });

  it('answers the picker of every record type, with and without words typed', async () => {
    const { allObjects } = await import('../../src/platform/registry.js'); const failed: string[] = [];
    for (const o of allObjects()) for (const words of ['', 'zz']) await engine.lookupSearch(ctx, o.key, words).catch((e: Error) => failed.push(`${o.key}: ${e.message}`));
    expect(failed).toEqual([]); expect((await engine.lookupSearch(ctx, 'program', '')).map((r) => r.name)).toContain('ZZTEST ECM');
  });

  it('refuses a task of the product that shows a code, and rewords the old billing tasks', async () => {
    const { createTask } = await import('../../src/modules/clinical/common.js'); await expect(createTask(ctx, { subject: 'Fix (rate_not_set)', source: 'Billing', source_key: 'zz:1:a' })).rejects.toThrow('internal id or code');
    const payer = await make('payer', { name: 'ZZTEST Plan', type: 'medi_cal_mcp' }); const c = await make('payer_contract', { name: 'ZZTEST Contract', payer_id: payer.id, effective_from: '2026-01-01' }); const task = async (subject: string) => String((await make('task', { subject, status: 'open', source: 'Billing', assignee_id: ana })).id); const a = await task(`Billing setup needed (rate_not_set) for contract ${c.id} — The rate is empty.`); const b = await task(`Finish the payer contract setup (${String(c.id).slice(0, 8)}): The terms are not confirmed.`); const h = await task('Billing hold on CHG-000022: possible_duplicate — Same member and date.');
    await (await import('../../src/modules/billing/old-tasks.js')).repairOldBillingTasks(); const get = (id: string) => engine.getRecord(ctx, 'task', id); const [ra, rb, rh] = [await get(a), await get(b), await get(h)];
    expect(ra.subject).toBe('Finish the payer contract setup for ZZTEST Contract: The rate is empty.'); expect(rb.subject).toBe('Finish the payer contract setup for ZZTEST Contract: The terms are not confirmed.'); expect([ra.status, rb.status].sort()).toEqual(['cancelled', 'open']); expect(rh).toMatchObject({ subject: 'Billing hold on CHG-000022: Same member and date.', status: 'cancelled' });
  });

  it('counts outreach figures that add up, whatever order the records were made in', async () => {
    const person = async (last: string, e: Record<string, unknown>) => { const m = await make('member', { first_name: 'ZZTEST', last_name: last, date_of_birth: '1980-01-01', status: 'active' }); const ep = await make('episode', { member_id: m.id, program_id: ecm, stage: 'outreach', ...e }); return { m, ep }; };
    const try_ = (x: { m: any; ep: any }, day: string, outcome: string) => db.query(`insert into o_outreach_attempt (agency_id, member_id, episode_id, attempted_at, method, outcome, created_at, updated_at) values ($1,$2,$3,$4,'phone',$5,now(),now())`, [agencyId, x.m.id, x.ep.id, `${day}T20:00:00Z`, outcome]);
    // Entered months after the enrollment, with no attempt on file: the case of the test site.
    await person('Late', { stage: 'enrolled', enrolled_on: '2025-02-10' }); const r = await person('Reached', { assigned_on: '2025-01-05', enrolled_on: '2025-02-01', stage: 'enrolled' }); await try_(r, '2025-01-20', 'reached'); const t = await person('Tried', { assigned_on: '2025-01-05' }); await try_(t, '2025-01-21', 'no_answer'); await try_(t, '2025-01-22', 'no_answer');
    const { figuresFor } = await import('../../src/modules/reports/required-figures.js'); const f = await figuresFor(ctx, 'outreach', { from: '2025-01-01', to: '2025-03-31', payerId: null }); expect(f).toEqual({ assigned: 3, tried: 2, attempts: 3, reached: 1, enrolled: 2, no_contact: 1 }); expect(f.enrolled! <= f.assigned! && f.reached! <= f.tried! && f.enrolled! - f.no_contact! <= f.reached!).toBe(true);
    const s = await figuresFor(ctx, 'services', { from: '2025-01-01', to: '2025-03-31', payerId: null }); expect(s.served! <= s.members! && s.in_person! <= s.contacts!).toBe(true);
  });

  it('lists every report the product knows, on or off, each with a person who works here', async () => {
    const { runAction } = await import('../../src/platform/actions.js'); const { ctxForUser } = await import('../../src/modules/reports/store.js'); const [av] = await db.query<{ id: string }>(`select m.user_id as id from membership m join role r on r.id = m.role_id where m.agency_id = $1 and r.key = 'agency_admin'`, [agencyId]); const admin = (await ctxForUser(agencyId, av!.id))!;
    const made = (await runAction(admin, 'save_required_report', { name: 'ZZTEST Owner report', goes_to: 'ZZTEST Plan', every: 'quarter', due: { kind: 'days_after', days: 15 }, confirmed: false, sections: [{ key: 'words', label: 'Words' }], owner_id: ana })) as any; expect(made.id).toBeTruthy(); await db.query(`update membership set status = 'inactive' where agency_id = $1 and user_id = $2`, [agencyId, ana]);
    const list = (await runAction(admin, 'list_required_reports', {})) as any; expect(list.reports.map((x: any) => x.name)).toContain('Breaches under 500 people'); const mine = list.due.find((x: any) => x.name === 'ZZTEST Owner report'); expect(mine.owner).toBe('Avery Quill'); expect(list.due.every((x: any) => x.owner)).toBe(true); await db.query(`update membership set status = 'active' where agency_id = $1 and user_id = $2`, [agencyId, ana]);
  });
});
