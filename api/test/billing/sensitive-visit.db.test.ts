// A visit in a case with a sensitive tag is billed like any other: the charge, the claim and the file to the payer are complete, while the people
// who work on them read dots, and a new order is still compared with a tagged medication. Every person, number and amount here is fictional.
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import type { Ctx } from '../../src/lib/context.js';
import { billingAgency } from './agency.js';

const url = process.env.TEST_DATABASE_URL;
/* eslint-disable @typescript-eslint/no-explicit-any */
describe.skipIf(!url)('a tagged visit through billing', () => {
  let t: Awaited<ReturnType<typeof billingAgency>>; let scope: typeof import('../../src/db/scope.js'); let member = ''; let episode = ''; let lineId = ''; let noteId = ''; let agencyId = '';
  /** As a request of somebody who opened no tag. */
  const asked = <T>(run: () => Promise<T>): Promise<T> => scope.runScope(scope.requestScope(null), async () => { scope.enterAgency(agencyId); return run(); });
  beforeAll(async () => {
    t = await billingAgency(url!); scope = await import('../../src/db/scope.js'); agencyId = t.ctx.agency.id; member = (await t.member()).member.id;
    episode = (await t.make('episode', { member_id: member, program_id: t.program.id, payer_id: t.payer.id, stage: 'enrolled', enrolled_on: '2026-01-05', care_manager_id: t.chwId })).id;
    await scope.inAgency(agencyId, async () => (await import('../../src/modules/security/sensitive-records.js')).setTags(t.ctx, 'episode', episode, ['part2']));
  }, 180_000);
  afterAll(async () => { await t?.end(); });

  it('makes the charge with its diagnosis, and holds it for the privacy officer', async () => {
    const { note, line } = await asked(() => t.signedNote(member, { episode_id: episode, diagnosis_code: 'F11.20' })); noteId = note.id; lineId = line!.id;
    expect((await t.sql(`select sensitive_tags from o_note where id = $1`, [noteId]))[0]!.sensitive_tags).toEqual(['part2']); expect(await asked(() => t.sql(`select id from o_note where id = $1`, [noteId]))).toEqual([]);
    expect(line).toMatchObject({ status: 'held', hold_reason: 'sensitive_disclosure', diagnosis_1: 'F11.20', restricted_diagnoses: ['F11.20'], episode_id: episode, minutes: 38 });
  });

  it('shows billing staff what billing needs, and the code only to who is approved for the tag', async () => {
    const { hideRestricted, DOTS } = await import('../../src/modules/billing/restricted.js'); const seen = async (who: Ctx) => (await asked(async () => hideRestricted(async () => who, '/api/o/service_line/x', { ...(await t.read('service_line', lineId)) }))) as Record<string, any>;
    const plain = { ...t.approver, can: (p: string) => p !== 'phi.sensitive' } as Ctx;
    for (const who of [plain, t.approver]) { const r = await seen(who); expect(r.diagnosis_1).toBe(DOTS); expect(r.service_code).toBe('G9008'); expect(JSON.stringify(r)).not.toMatch(/F11/); }
    await t.sql(`insert into tag_approval (agency_id, tag, user_id, approved, decided_by, decided_by_name, decided_at) values ($1, 'part2', $2, true, 'zztest', 'ZZTEST', now())`, [agencyId, t.approver.user.id]); expect((await seen(t.approver)).diagnosis_1).toBe('F11.20');
  });

  it('hides the code in every answer that names the charge, whatever the column is called, and prints no paper with it', async () => {
    const { hideRestricted, codesHidden } = await import('../../src/modules/billing/restricted.js'); const plain = { ...t.approver, user: { ...t.approver.user, id: 'zztest-none' }, can: (p: string) => p !== 'phi.sensitive' } as Ctx;
    for (const row of [{ line_id: lineId, diagnoses: ['F11.20'] }, { charge_id: lineId, now: 'F1120' }, { service_line_id: lineId, words: 'Diagnosis F11.20 is not covered' }]) expect(JSON.stringify(await asked(() => hideRestricted(async () => plain, '/api/billing/x', { list: [row] })))).not.toMatch(/F11/);
    expect(await asked(() => codesHidden(plain, [lineId]))).toBe(true); expect(await asked(() => codesHidden(t.approver, [lineId]))).toBe(false);
  });

  it('goes on a claim and into the file once the basis is recorded, whoever works on it', async () => {
    const { charge } = await asked(() => t.act(t.ctx, 'record_disclosure_basis', { charge_id: lineId, basis: 'part2_payment_consent', detail: 'ZZTEST consent of 2026-10-01' })); expect(charge.status).toBe('ready');
    await asked(() => t.lines.recheckLine(t.approver, lineId)); expect(await t.read('service_line', lineId)).toMatchObject({ status: 'ready', diagnosis_1: 'F11.20', restricted_diagnoses: ['F11.20'] });
    const claim = (await asked(() => t.claims.buildClaims(t.ctx, { lineIds: [lineId] }))).claims[0]!; await asked(() => t.claims.approveClaim(t.approver, claim.id, { acknowledgeWarnings: true, reason: 'ZZTEST checked' }));
    const text = String((await asked(() => t.claims.createBatch(t.approver, { claimIds: [claim.id] }))).file_content); expect(text).toContain('ABK:F1120'); expect(text).toContain('G9008');
  });

  it('tells billing when a signed note has no charge', async () => {
    await t.sql(`update o_note set service_line_id = null where id = $1`, [noteId]); await t.sql(`update o_service_line set note_id = null where id = $1`, [lineId]);
    const found = await asked(() => t.act(t.approver, 'get_missing_charges', { from: '2026-11-01', to: '2026-11-30' })); expect(found.notes.map((n: any) => n.id)).toContain(noteId); expect(Object.keys(found.notes[0]).sort()).toEqual(['date', 'id', 'member', 'member_id', 'number', 'staff']);
  });

  it('compares a new order with a tagged medication, and says so without naming it', async () => {
    await scope.inAgency(agencyId, () => t.make('medication', { member_id: member, episode_id: episode, name: 'Zztestorphine', status: 'active', sensitive_tags: ['part2'] }));
    const line = (await t.sql(`select id, sensitive_tags from o_medication where member_id = $1`, [member]))[0]!; if (!line.sensitive_tags) await scope.inAgency(agencyId, async () => (await import('../../src/modules/security/sensitive-records.js')).setTags(t.ctx, 'medication', line.id, ['part2']));
    const { sameOnChart } = await import('../../src/modules/meds/chart-check.js'); const r = await asked(() => sameOnChart(t.ctx, member, 'Zztestorphine 10 mg', {})); expect(r).toMatchObject({ shown: [], restricted: true }); expect(r.match_id).toBeTruthy();
    expect(await asked(() => sameOnChart(t.ctx, member, 'Zztestunrelated', {}))).toMatchObject({ shown: [], restricted: false });
  });
});
