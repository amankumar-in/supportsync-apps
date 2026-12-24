// A report that names members, for somebody outside the agency: who is in the copy, who is left out and why, who decides, and one entry per member in the disclosure log. Everybody here is fictional.
import { mkdtempSync } from 'node:fs';
import { tmpdir } from 'node:os';
import path from 'node:path';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import type { Ctx } from '../../src/lib/context.js';

const url = process.env.TEST_DATABASE_URL;
/* eslint-disable @typescript-eslint/no-explicit-any */
describe.skipIf(!url)('a report with names for an outside party', () => {
  let db: typeof import('../../src/db/client.js'); let engine: typeof import('../../src/platform/engine.js'); let release: typeof import('../../src/modules/reports/release.js'); let actions: typeof import('../../src/platform/actions.js'); let store: typeof import('../../src/modules/reports/store.js'); let library: typeof import('../../src/modules/reports/library-parts.js');
  let admin: Ctx; let privacy: Ctx; let other: Ctx; let agencyId = ''; const m: Record<string, string> = {};
  const make = async (object: string, data: Record<string, unknown>): Promise<string> => (await engine.createRecord(admin, object, data, { system: true, skipHooks: true, incomplete: true } as any)).id;
  const report = async (name: string, d: any, audience: any = 'internal') => store.getReport(admin, String((await store.createReport(admin, { name: `ZZTEST ${name}`, definition: library.normalizeDefinition(d), visibility: 'shared', audience }) as any).id));
  const terms = (more: any = {}) => ({ recipient: 'ZZTEST Health Plan', recipientType: 'plan', state: 'CA', purpose: 'Monthly roster', ...more, names: { basis: 'treatment_payment_operations', categories: ['general_medical'], purpose: 'operations', ...(more.names ?? {}) } }) as any;
  const show = async (ctx: Ctx, id: string): Promise<any> => actions.allActions().find((a) => a.name === 'show_report_release')!.run(ctx, { id } as never);
  const log = () => db.query<any>(`select * from o_disclosure where agency_id = $1 order by created_at`, [agencyId]);
  const roster = { object: 'member', columns: [{ field: 'last_name' }, { field: 'preferred_name' }], filters: [{ field: 'last_name', op: 'contains', value: 'Named' }] };

  beforeAll(async () => {
    Object.assign(process.env, { DATABASE_URL: url, BETTER_AUTH_SECRET: 'test-only-secret-0123456789-0123456789', BETTER_AUTH_URL: 'http://localhost:3100', NODE_ENV: 'test', SENSITIVE_RECORDS_KEY: 'test-only-records-key-0123456789-0123456789', DISABLE_JOBS: 'true', UPLOAD_DIR: mkdtempSync(path.join(tmpdir(), 'zztest-named-')) });
    await import('../../src/objects/index.js'); db = await import('../../src/db/client.js'); await (await import('../../src/db/migrate.js')).runMigrations(); await (await (await import('../../src/app.js')).buildApp()).close();
    engine = await import('../../src/platform/engine.js'); release = await import('../../src/modules/reports/release.js'); actions = await import('../../src/platform/actions.js'); store = await import('../../src/modules/reports/store.js'); library = await import('../../src/modules/reports/library-parts.js');
    const { createAgency, addUserToAgency } = await import('../../src/lib/agencies.js'); const slug = `zztest-named-${Date.now()}`; const agency = await createAgency({ name: 'ZZTEST Named', slug, timezone: 'America/Los_Angeles' }); agencyId = agency.id;
    const user = async (role: string, name: string) => (await store.ctxForUser(agencyId, await addUserToAgency({ agencyId, roleId: agency.roles[role]!, name: `ZZTEST ${name}`, email: `${name}@${slug}.test`, password: 'violet-Harbor-lamp-42' })))!;
    admin = await user('agency_admin', 'admin'); privacy = await user('privacy_officer', 'privacy'); const o = await user('care_manager', 'other'); other = { ...o, can: (p: string) => ['report_release.view', 'report_release.edit', 'reports.view', 'data.export'].includes(p) || o.can(p) } as Ctx;
    for (const [key, words] of [['plain', null], ['second', null], ['telling', 'Methadone clinic Mondays']] as const) m[key] = await make('member', { first_name: 'ZZTEST', last_name: `Named-${key}`, preferred_name: words, date_of_birth: '1980-01-01', status: 'active' });
  }, 180_000);
  afterAll(async () => { await db?.pool.end(); });

  it('goes to the privacy officer, leaves only after the yes, and writes one entry for each member once', async () => {
    const saved = await report('roster', roster); const asked = await release.requestRelease(admin, saved, terms()); const id = String(asked.id);
    const page = await show(privacy, id); expect(page.members.map((x: any) => x.id).sort()).toEqual([m.plain, m.second, m.telling].sort()); expect(page.copy.cautions.join()).toMatch(/names sensitive care/);
    await expect(release.releasedFile(admin, id, 'pdf', 'secure_email')).rejects.toThrow(/has to approve/); await expect(release.decideRelease(admin, id, { approve: true })).rejects.toThrow(/someone else/);
    // Somebody who approves totals neither opens nor decides a copy with names.
    await expect(show(other, id)).rejects.toThrow(); await expect(release.decideRelease(other, id, { approve: true })).rejects.toThrow();
    await release.decideRelease(privacy, id, { approve: true }); expect(await log()).toHaveLength(0);
    await expect(release.releasedFile(admin, id, 'pdf')).rejects.toThrow(/Submission method/); expect(await log()).toHaveLength(0);
    await Promise.all([release.releasedFile(admin, id, 'pdf', 'secure_email'), release.releasedFile(admin, id, 'xlsx', 'secure_email')]); await release.releasedFile(admin, id, 'pdf');
    const rows = await log(); expect(rows.map((r) => r.member_id).sort()).toEqual([m.plain, m.second, m.telling].sort());
    expect(rows[0]).toMatchObject({ recipient_name: 'ZZTEST Health Plan', recipient_state: 'CA', legal_basis: 'treatment_payment_operations', purpose: 'operations', document_ref: asked.number, route: 'secure_email', disclosed_by: admin.user.id });
    const after = await show(privacy, id); expect(after.events.map((e: any) => e.kind).sort()).toContain('released'); expect(after.events).toHaveLength(3); expect(after.disclosed_at).toBeTruthy();
  });
  it('keeps back a row that names sensitive care when the reader is outside California or nobody knows where', async () => {
    for (const state of ['NV', null]) {
      const saved = await report(`away ${state}`, roster); const id = String((await release.requestRelease(admin, saved, terms({ state }))).id); const page = await show(privacy, id);
      expect(page.members.map((x: any) => x.id).sort()).toEqual([m.plain, m.second].sort()); expect(page.kept_back).toEqual([expect.objectContaining({ member_id: m.telling, why: 'sensitive' })]); expect(JSON.stringify(page.copy.result)).not.toContain('Methadone');
      await expect(release.requestRelease(admin, saved, terms({ state, recipient: 'ZZTEST Two', names: { categories: ['mental_health'] } }))).rejects.toThrow(/California|unknown/);
    }
    await expect(release.requestRelease(admin, await report('part2', roster), terms({ names: { categories: ['sud_part2'] } }))).rejects.toThrow(/one member at a time/);
  });
  it('leaves out records with a sensitive tag, even for somebody who has them open', async () => {
    const note = (member: string, extra: any = {}) => make('note', { member_id: member, type: 'care_coordination', status: 'draft', service_date: '2026-03-02', narrative: 'ZZTEST', ...extra }); const plain = await note(m.plain!); const tagged = await note(m.second!);
    const { inAgency, openTags } = await import('../../src/db/scope.js'); const [row] = await inAgency(agencyId, () => openTags('case privacy', () => db.query<any>(`update o_note set sensitive_tags = array['hiv'] where id = $1 returning sensitive_tags`, [tagged]))); expect(row.sensitive_tags).toEqual(['hiv']);
    const saved = await report('notes', { object: 'note', columns: [{ field: 'service_date' }, { field: 'member_id' }] }); 
    const id = await inAgency(agencyId, () => openTags('case privacy', async () => String((await release.requestRelease(admin, saved, terms())).id))); const page = await show(privacy, id);
    expect(page.copy.result.details.rows.map((r: any) => r.id)).toEqual([plain]); expect(JSON.stringify(page)).not.toContain(tagged);
  });
  it('asks the sharing rules for each member, and again on the day the copy leaves', async () => {
    // A signed release for this recipient: only the member who signed one is in the copy.
    const consent = await make('consent', { member_id: m.plain, type: 'release_of_information', status: 'active', signed_on: '2026-01-05', recipient_name: 'ZZTEST Specialist', categories: ['general_medical', 'mental_health'], method: 'written' });
    const saved = await report('releases', roster); const id = String((await release.requestRelease(admin, saved, terms({ recipient: 'ZZTEST Specialist', names: { basis: 'release_of_information', categories: ['general_medical', 'mental_health'] } }))).id); const page = await show(privacy, id);
    expect(page.members).toEqual([expect.objectContaining({ id: m.plain, basis: 'release_of_information' })]); expect(page.kept_back.map((k: any) => k.member_id).sort()).toEqual([m.second, m.telling].sort());
    await release.decideRelease(privacy, id, { approve: true }); const before = (await log()).length;
    await db.query(`update o_consent set revocation_signed_on = '2026-02-01', revocation_received_on = '2026-02-01', status = 'revoked' where id = $1`, [consent]);
    await expect(release.releasedFile(admin, id, 'pdf', 'fax')).rejects.toThrow(/no longer allow 1 member/); expect(await log()).toHaveLength(before);
    await expect(release.requestRelease(admin, await report('law', roster), terms({ names: { basis: 'required_by_law' } }))).rejects.toThrow(/law, order or contract/);
    await expect(release.requestRelease(admin, saved, terms({ recipient: 'ZZTEST Court', names: { purpose: 'legal' } }))).rejects.toThrow(/law or order/); await expect(release.requestRelease({ ...other, can: (x: string) => x === 'data.export' } as Ctx, saved, terms({ recipient: 'ZZTEST Court', names: { basis: 'required_by_law', basisDetail: 'ZZTEST order' } }))).rejects.toThrow(/privacy officer or a supervisor/);
  });
  it('uses the organization on file: one outside California counts as outside, whatever state was typed, and the entry names it', async () => {
    const away = await make('organization', { name: 'ZZTEST Reno Clinic', state: 'NV' }); const near = await make('organization', { name: 'ZZTEST Lompoc Clinic', state: 'CA' }); const saved = await report('linked', roster);
    await expect(release.requestRelease(admin, saved, terms({ recipient: 'ZZTEST Reno Clinic', organizationId: away, names: { categories: ['reproductive_health'] } }))).rejects.toThrow();
    const id = String((await release.requestRelease(admin, saved, terms({ recipient: 'ZZTEST Lompoc Clinic', organizationId: near }))).id); await release.decideRelease(privacy, id, { approve: true }); await release.releasedFile(admin, id, 'xlsx', 'fax');
    expect((await log()).filter((r) => r.recipient_name === 'ZZTEST Lompoc Clinic').every((r) => r.recipient_organization_id === near)).toBe(true);
    const [copy] = await db.query<{ data_path: string }>(`select data_path from report_release_copy where release_id = $1`, [id]); expect(copy!.data_path).toMatch(/^blob:[0-9a-f]{64}$/);
  });
  it('never writes an entry for a release of totals, and never takes names from a report of totals', async () => {
    const totals = await report('totals', { object: 'member', rows: [{ field: 'status' }] }, 'outside'); await expect(release.requestRelease(admin, totals, terms())).rejects.toThrow(/totals is never shared with names/);
    await expect(release.requestRelease(admin, await report('inside', roster), { recipient: 'ZZTEST Funder', purpose: 'Yearly report' })).rejects.toThrow(/outside the agency/);
  });
});
