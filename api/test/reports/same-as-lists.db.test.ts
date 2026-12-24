// A report counts exactly the records the same person finds in the list, for every kind of access: their own caseload, their team's, the whole agency, a restricted referral
// program, emergency access, the agency's shared lists and a trainee beside a safety hold. A scope only ever narrows. Every person here is fictional.
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import type { Ctx } from '../../src/lib/context.js';
import type { ReportDefinition } from '../../src/modules/reports/types.js';

const url = process.env.TEST_DATABASE_URL;
/* eslint-disable @typescript-eslint/no-explicit-any */
describe.skipIf(!url)('reports and lists show the same records', () => {
  let db: typeof import('../../src/db/client.js'); let engine: typeof import('../../src/platform/engine.js'); let run: typeof import('../../src/modules/reports/run.js'); let service: typeof import('../../src/modules/reports/service.js');
  let library: typeof import('../../src/modules/reports/library-parts.js'); let agencyId = ''; const who: Record<string, Ctx> = {}; const ids: Record<string, string> = {};
  const make = async (object: string, data: Record<string, unknown>): Promise<string> => (await engine.createRecord(who.admin!, object, data, { system: true, skipHooks: true, incomplete: true } as any)).id;
  const def = (object: string, more: Partial<ReportDefinition> = {}) => library.normalizeDefinition({ object, columns: [{ field: 'number' }], showDetails: true, ...more } as any);
  const listed = async (ctx: Ctx, object: string) => (await engine.listRecords(ctx, object, { pageSize: 200 })).records.map((r: any) => r.id).sort();
  const reported = async (ctx: Ctx, object: string, more: Partial<ReportDefinition> = {}, options: any = {}) => (await run.runReport(ctx, { ...def(object), columns: [], ...more }, { ...options, details: { pageSize: 500 } })).details!.rows.map((r) => r.id).sort();
  const counted = async (ctx: Ctx, object: string) => (await run.runReport(ctx, library.normalizeDefinition({ object, rows: [{ field: 'created_by' }], measures: [{ id: 'n', label: 'Records', fn: 'count' }] } as any), { details: false })).rows.find((r) => r.total)?.cells.total?.v[0] ?? 0;
  const file = async (ctx: Ctx, object: string, field: string) => (await service.exportDefinition(ctx, 'ZZTEST', { ...def(object), columns: [{ field }] }, 'csv', {}, { contents: 'records' })).buffer.toString('utf8');

  beforeAll(async () => {
    Object.assign(process.env, { DATABASE_URL: url, BETTER_AUTH_SECRET: 'test-only-secret-0123456789-0123456789', BETTER_AUTH_URL: 'http://localhost:3100', NODE_ENV: 'test', DISABLE_JOBS: 'true' });
    await import('../../src/objects/index.js'); db = await import('../../src/db/client.js'); await (await import('../../src/db/migrate.js')).runMigrations(); await (await (await import('../../src/app.js')).buildApp()).close();
    engine = await import('../../src/platform/engine.js'); run = await import('../../src/modules/reports/run.js'); service = await import('../../src/modules/reports/service.js'); library = await import('../../src/modules/reports/library-parts.js'); const store = await import('../../src/modules/reports/store.js');
    const { createAgency, addUserToAgency } = await import('../../src/lib/agencies.js'); const slug = `zztest-same-${Date.now()}`; const agency = await createAgency({ name: 'ZZTEST Same', slug, timezone: 'America/Los_Angeles' }); agencyId = agency.id;
    const people: Record<string, string> = {}; for (const [key, role] of [['admin', 'agency_admin'], ['ana', 'care_manager'], ['ben', 'care_manager'], ['cora', 'care_manager'], ['lead', 'care_manager'], ['trainee', 'trainee']] as const) people[key] = await addUserToAgency({ agencyId, roleId: agency.roles[role]!, name: `ZZTEST ${key}`, email: `${key}@${slug}.test`, password: 'violet-Harbor-lamp-42' });
    const [team] = await db.query<{ id: string }>(`insert into team (agency_id, name) values ($1, 'ZZTEST Team') returning id`, [agencyId]); await db.query(`update membership set team_id = $2 where agency_id = $1 and user_id = any($3::text[])`, [agencyId, team!.id, [people.ana, people.lead]]);
    for (const key of Object.keys(people)) who[key] = (await store.ctxForUser(agencyId, people[key]!))!;
    const as = (ctx: Ctx, access: 'own' | 'team' | 'all', extra: string[] = []): Ctx => ({ ...ctx, role: { ...ctx.role, record_access: access }, can: (p: string) => extra.includes(p) || ctx.can(p) }) as Ctx;
    who.ana = as(who.ana!, 'own', ['data.export', 'reports.view', 'member.export', 'referral.export', 'task.export']); who.ben = as(who.ben!, 'own'); who.cora = as(who.cora!, 'own'); who.lead = as(who.lead!, 'team', ['data.export', 'member.export', 'referral.export', 'task.export']); who.wideTrainee = as(who.trainee!, 'all'); who.trainee = as(who.trainee!, 'own');
    const open = await make('program', { name: 'ZZTEST Open', type: 'ecm', status: 'active' }); const closed = await make('program', { name: 'ZZTEST Closed', type: 'other', status: 'active', staff_ids: [people.ben] });
    for (const [key, owner] of [['ana', 'ana'], ['ben', 'ben'], ['far', 'admin'], ['held', 'trainee'], ['theirs', 'trainee']] as const) {
      ids[key] = await make('member', { first_name: 'ZZTEST', last_name: `Same-${key}`, date_of_birth: '1980-01-01', status: 'active', care_manager_id: people[owner], owner_id: people.admin, safety_hold: key === 'held' });
      ids[`${key}_ref`] = await make('referral', { member_id: ids[key], direction: 'in', status: 'new', program_id: open, received_at: '2026-03-05T20:00:00Z', person_last_name: `Same-${key}`, owner_id: people.admin });
      await make('episode', { member_id: ids[key], program_id: open, stage: 'enrolled', owner_id: people.admin });
      await make('task', { subject: `ZZTEST ${key}`, member_id: ids[key], status: 'open', owner_id: people.admin });
    }
    // About a member of Ana's caseload, for a program whose staff she is not one of.
    ids.closed_ref = await make('referral', { member_id: ids.ana, direction: 'in', status: 'new', program_id: closed, received_at: '2026-03-06T20:00:00Z', person_last_name: 'Same-closed', owner_id: people.admin });
    await db.query(`update o_referral set created_by = $2, owner_id = $2 where agency_id = $1`, [agencyId, people.admin]); await db.query(`update o_member set created_by = $2 where agency_id = $1`, [agencyId, people.admin]);
    // Cora leads nobody and opened one record in an emergency.
    await db.query(`insert into emergency_access (agency_id, member_id, user_id, reason, started_at, expires_at) values ($1, $2, $3, 'other', now(), now() + interval '1 day')`, [agencyId, ids.far, people.cora]);
    await make('organization', { name: 'ZZTEST Shared' });
  }, 180_000);
  afterAll(async () => { await db?.pool.end(); });

  it('for every person and record type, in the rows and in the total', async () => {
    const wrong: string[] = []; let compared = 0;
    for (const [name, ctx] of Object.entries(who)) for (const object of ['member', 'referral', 'episode', 'task', 'organization', 'program']) {
      if (!ctx.can(`${object}.view`)) continue; const list = await listed(ctx, object); const report = await reported(ctx, object); const total = await counted(ctx, object); compared += 1;
      if (JSON.stringify(list) !== JSON.stringify(report) || total !== list.length) wrong.push(`${name} ${object}: list ${list.length}, report ${report.length}, total ${total}`);
    }
    expect(wrong).toEqual([]); expect(compared).toBeGreaterThan(30);
  });
  it('keeps each rule, so that the two are not equal by showing too much', async () => {
    expect(await reported(who.ana!, 'member')).toEqual([ids.ana]); expect(await reported(who.ana!, 'referral')).toEqual([ids.ana_ref]); // not the one of the closed program
    expect(await reported(who.admin!, 'referral')).toContain(ids.closed_ref); expect(await reported(who.lead!, 'member')).toEqual([ids.ana]);
    expect(await reported(who.cora!, 'member')).toEqual([ids.far]); expect(await reported(who.cora!, 'referral')).toEqual([ids.far_ref]);
    expect(await counted(who.ana!, 'organization')).toBeGreaterThan(0); expect((await reported(who.ana!, 'program')).length).toBe(2);
    expect(await reported(who.trainee!, 'member')).toEqual([ids.theirs]); expect(await reported(who.wideTrainee!, 'member')).not.toContain(ids.held); expect((await reported(who.wideTrainee!, 'member')).length).toBe(4);
    await db.query(`insert into trainee_grant (agency_id, member_id, trainee_id, tags, reason, starts_on, granted_by_name, granted_at) values ($1, $2, $3, array['safety_hold'], 'ZZTEST', '2026-01-01', 'ZZTEST', now())`, [agencyId, ids.held, who.trainee!.user.id]);
    expect(await reported(who.trainee!, 'member')).toEqual([ids.held, ids.theirs].sort()); expect(await listed(who.trainee!, 'member')).toEqual([ids.held, ids.theirs].sort());
  });
  it('lets a scope narrow what somebody sees and never widen it', async () => {
    for (const scope of ['mine', 'team'] as const) for (const [name, ctx] of Object.entries(who)) for (const object of ['member', 'referral', 'task']) {
      if (!ctx.can(`${object}.view`)) continue; const all = new Set(await reported(ctx, object)); const part = await reported(ctx, object, { scope }); expect(part.filter((id) => !all.has(id)), `${name} ${object} ${scope}`).toEqual([]);
    }
    expect(await reported(who.ana!, 'referral', { scope: 'mine' })).not.toContain(ids.closed_ref); expect(await reported(who.lead!, 'member', { scope: 'team' })).toEqual([ids.ana]);
    expect(await reported(who.wideTrainee!, 'member', { scope: 'mine' })).toEqual([ids.held, ids.theirs].sort()); // let in above
  });
  it('writes a file with the records of the person who exports it, and a linked name only when they may open it', async () => {
    const mine = await file(who.ana!, 'member', 'last_name'); expect(mine).toContain('Same-ana'); for (const other of ['Same-ben', 'Same-far', 'Same-held', 'Same-theirs']) expect(mine).not.toContain(other);
    const everybody = await file(who.admin!, 'member', 'last_name'); expect(everybody).toContain('Same-far');
    const referrals = await file(who.ana!, 'referral', 'person_last_name'); expect(referrals).toContain('Same-ana'); expect(referrals).not.toContain('Same-closed');
    // A task that was handed to Ana about somebody else's member: she sees the task and not whose it is.
    const task = await make('task', { subject: 'ZZTEST handed over', member_id: ids.ben, status: 'open', owner_id: who.ana!.user.id }); expect(await reported(who.ana!, 'task')).toContain(task);
    expect(await file(who.ana!, 'task', 'member_id.last_name')).not.toContain('Same-ben'); expect(await file(who.admin!, 'task', 'member_id.last_name')).toContain('Same-ben');
  });
});
