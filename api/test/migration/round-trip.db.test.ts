// The agency's own full export loads into an empty agency and comes out with the same counts. Every person is fictional.
import { mkdtempSync } from 'node:fs';
import { tmpdir } from 'node:os';
import path from 'node:path';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import type { Ctx } from '../../src/lib/context.js';

const url = process.env.TEST_DATABASE_URL;
/* eslint-disable @typescript-eslint/no-explicit-any */
describe.skipIf(!url)('full export, loaded again', () => {
  let app: any; let db: typeof import('../../src/db/client.js'); let engine: typeof import('../../src/platform/engine.js');
  const act = async (ctx: Ctx, name: string, input: Record<string, unknown> = {}) => (await (await import('../../src/platform/actions.js')).runAction(ctx, name, input)) as any;
  const count = async (ctx: Ctx, object: string) => (await db.query<{ n: number }>(`select count(*)::int as n from o_${object} where agency_id = $1 and deleted_at is null`, [ctx.agency.id]))[0]!.n;
  const agency = async (name: string) => {
    const { createAgency, addUserToAgency } = await import('../../src/lib/agencies.js'); const { ctxForUser } = await import('../../src/modules/reports/store.js'); const slug = `zztest-${name.toLowerCase().replace(/ /g, '-')}-${Date.now()}`; const a = await createAgency({ name: `ZZTEST ${name}`, slug, timezone: 'America/Los_Angeles' });
    const person = async (who: string, role: string) => (await ctxForUser(a.id, await addUserToAgency({ agencyId: a.id, roleId: a.roles[role]!, name: who, email: `${who.replace(/\W/g, '').toLowerCase()}@${slug}.test`, password: 'violet-Harbor-lamp-1!' })))!;
    const admin = await person('Avery Quill', 'agency_admin'); const second = await person('Pat Becker', 'privacy_officer'); const cm = await person('Ana Ortiz', 'care_manager'); const program = (await engine.createRecord(admin, 'program', { name: 'Enhanced Care Management', type: 'ecm' }, { system: true })).id; const payer = (await engine.createRecord(admin, 'payer', { name: 'ZZTEST Plan', type: 'medi_cal_mcp' }, { system: true })).id; return { admin, second, cm, program, payer };
  };
  beforeAll(async () => {
    Object.assign(process.env, { DATABASE_URL: url, BETTER_AUTH_SECRET: 'test-only-secret-0123456789-0123456789', BETTER_AUTH_URL: 'http://localhost:3100', NODE_ENV: 'test', DISABLE_JOBS: 'true', UPLOAD_DIR: mkdtempSync(path.join(tmpdir(), 'zz-round-')) });
    await import('../../src/objects/index.js'); db = await import('../../src/db/client.js'); engine = await import('../../src/platform/engine.js'); await (await import('../../src/db/migrate.js')).runMigrations(); app = await (await import('../../src/app.js')).buildApp(); await (await import('../../src/platform/ddl.js')).syncObjectTables();
  }, 120_000);
  afterAll(async () => { await app?.close(); await db?.pool.end().catch(() => undefined); });

  it('keeps members, contacts, coverage, episodes, authorizations and tasks', async () => {
    const from = await agency('Old home'); const made: string[] = [];
    for (const [i, last] of ['Alder', 'Birch', 'Cedar'].entries()) {
      const m = (await engine.createRecord(from.admin, 'member', { first_name: `ZZTEST ${last}`, last_name: last, date_of_birth: `198${i}-02-03`, cin: `9${i}234567A`, spoken_language: i ? 'english' : 'spanish', phone: `805555010${i}` })).id; made.push(m);
      await engine.createRecord(from.admin, 'coverage', { member_id: m, payer_id: from.payer, policy_number: `P-${i}`, effective_on: '2026-01-01' }, { system: true, incomplete: true } as any); await engine.createRecord(from.admin, 'member_contact', { member_id: m, name: `ZZTEST Friend ${i}`, relationship: 'friend' }, { system: true, incomplete: true } as any); await engine.createRecord(from.admin, 'task', { subject: `Call ${last}`, member_id: m, assignee_id: from.cm.user.id, due_date: '2027-01-10' });
      const e = (await engine.createRecord(from.admin, 'episode', { member_id: m, program_id: from.program, stage: 'enrolled', enrolled_on: '2026-03-01', care_manager_id: from.cm.user.id }, { system: true, quiet: true } as any)).id; await engine.createRecord(from.admin, 'authorization', { member_id: m, episode_id: e, payer_id: from.payer, status: 'approved', service_code: 'G9012', start_date: '2026-03-01', end_date: '2027-02-28', units_authorized: 100 }, { system: true, quiet: true } as any);
    }
    const { export_id: exported } = await act(from.admin, 'request_data_export', { parts: ['records'], reason: 'Moving to a new workspace' }); await act(from.second, 'decide_data_export', { export_id: exported, approve: true }); const ex = await import('../../src/modules/export/agency-export.js'); for (let i = 0; i < 10 && (await ex.exportOf(from.admin, exported)).state !== 'ready'; i++) await ex.exportUpkeep(); const zip = (await ex.exportFile(from.admin, exported, 'records.zip')).data;

    const to = await agency('New home'); const lead = to.admin; const { stage } = await import('../../src/modules/migration/files.js'); const runs = await import('../../src/modules/migration/run.js'); const { id } = await act(lead, 'create_migration', { name: 'Round trip', source_system: 'SupportSync' }); const m = { migration_id: id };
    await act(lead, 'change_migration', { ...m, approval: { by_name: 'Avery Quill', reference: 'R-1', on: '2026-12-01' }, export_right: true, approvers: { privacy: to.second.user.id, owner: to.cm.user.id } }); await act(to.second, 'decide_migration_access', { ...m, user_id: lead.user.id, allow: true }); await stage(lead, id, 'records.zip', zip);
    let v = await act(lead, 'start_migration_mapping', m); for (const s of v.sheets) v = await act(lead, 'set_migration_sheet', { ...m, file_name: s.file_name, object: s.object, special: s.special, columns: s.columns.map((c: any) => (c.field ? c : { ...c, skip_reason: 'Not needed' })) });
    expect(v.sheets.flatMap((s: any) => s.problems.map((p: string) => `${s.name}: ${p}`))).toEqual([]); await act(lead, 'publish_migration_mapping', m); for (const s of (await act(lead, 'list_migration_staff', m)).staff) if (!s.user_id) await act(lead, 'match_migration_staff', { ...m, source: s.source, ...(s.suggested ? { user_id: s.suggested } : { former: true }) });
    for (const c of (await act(lead, 'get_migration', m)).detail.categories) if (c.state === 'missing') await act(to.cm, 'set_migration_category', { ...m, category: c.key, state: 'na', reason: 'Not in this export' });
    for (const mode of ['dry', 'real']) { await act(lead, 'run_migration', { ...m, mode }); await runs.drainMigrations(); const run = (await act(lead, 'get_migration', m)).detail.runs[0]; const notes = (await act(lead, 'list_migration_results', { ...m, run_id: run.id })).rows.filter((r: any) => r.state !== 'created').map((r: any) => `${r.object} ${r.state}: ${r.detail}`); expect([mode, run.status, run.problem, notes]).toEqual([mode, 'done', null, []]); }
    for (const o of ['member', 'member_contact', 'coverage', 'episode', 'authorization', 'task']) expect([o, await count(lead, o)]).toEqual([o, await count(from.admin, o)]);
    const { report } = await act(lead, 'reconcile_migration', m); expect(report.types.every((t: any) => t.gap === 0 && t.source === t.here)).toBe(true); expect(report.member_differences).toEqual([]);
  }, 60_000);
});
