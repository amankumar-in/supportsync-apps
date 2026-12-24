// Document templates: a draft beside the version in use, a first day, the made-up person of the preview, and who a template is offered to (CUST-147, 148, 152, 154).
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import type { Ctx } from '../../src/lib/context.js';
import { setupAgency, url } from '../setup/people.js';

/* eslint-disable @typescript-eslint/no-explicit-any */
describe.skipIf(!url)('document templates', () => {
  let at: Awaited<ReturnType<typeof setupAgency>>; let admin: Ctx; let worker: Ctx; let drafts: typeof import('../../src/modules/documents/template-drafts.js'); let letters: typeof import('../../src/modules/documents/templates.js'); let clock: typeof import('../../src/lib/clock.js');
  const programs: string[] = []; let member = '';
  beforeAll(async () => {
    at = await setupAgency('Letters'); drafts = await import('../../src/modules/documents/template-drafts.js'); letters = await import('../../src/modules/documents/templates.js'); clock = await import('../../src/lib/clock.js'); await import('../../src/modules/setup/offered.js');
    await (await import('../../src/platform/ddl.js')).syncObjectTables(); admin = await at.person('Avery Admin', 'agency_admin'); worker = await at.person('Casey Worker', 'care_manager');
    for (const name of ['ZZTEST North', 'ZZTEST South']) programs.push((await at.engine.createRecord(admin, 'program', { name, type: 'other', status: 'active' }, { system: true, skipHooks: true })).id);
    member = (await at.engine.createRecord(admin, 'member', { first_name: 'ZZTEST', last_name: 'Reader', date_of_birth: '1980-02-02', status: 'active', care_manager_id: worker.user.id }, { system: true, skipHooks: true })).id;
    await at.engine.createRecord(admin, 'episode', { member_id: member, program_id: programs[0], stage: 'enrolled', care_manager_id: worker.user.id }, { system: true, skipHooks: true });
  }, 180_000);
  afterAll(async () => { clock?.setClockOffset(0); await at?.db.pool.end(); });
  const make = (more: object = {}) => at.engine.createRecord(admin, 'document_template', { name: 'ZZTEST letter', kind: 'letter', status: 'active', body: 'Dear {{member.first_name}}, first words.', ...more }); const read = (id: string) => at.engine.getRecord(admin, 'document_template', id);

  it('keeps the version in use until the draft is published', async () => {
    const t = await make(); await at.act(admin, 'save_document_template_draft', { template_id: t.id, values: { body: 'Second words.' } }); await at.act(admin, 'save_document_template_draft', { template_id: t.id, values: { font_size: 12 } });
    expect(await read(t.id)).toMatchObject({ version: 1, body: 'Dear {{member.first_name}}, first words.' }); expect((await at.act(admin, 'get_document_template_state', { template_id: t.id })).next).toMatchObject({ values: { body: 'Second words.', font_size: 12 }, written_by_name: 'Avery Admin' });
    await at.act(admin, 'publish_document_template', { template_id: t.id }); expect(await read(t.id)).toMatchObject({ version: 2, body: 'Second words.', font_size: 12 }); const s = await at.act(admin, 'get_document_template_state', { template_id: t.id }); expect(s.next).toBeNull(); expect(s.versions.map((v: any) => v.version)).toEqual([2, 1]);
    await expect(at.act(admin, 'save_document_template_draft', { template_id: t.id, values: { body: 'Broken {{#if member.first_name}}' } })).rejects.toThrow(); await expect(at.act(admin, 'publish_document_template', { template_id: t.id })).rejects.toThrow(/no draft/);
    await expect(at.act(await at.person('Blake Biller', 'billing_specialist'), 'save_document_template_draft', { template_id: t.id, values: { body: 'No' } })).rejects.toThrow(/role does not allow/);
  });
  it('starts a published draft on its day', async () => {
    clock.setClockOffset(new Date('2026-12-23T18:00:00Z').getTime() - Date.now()); const t = await make({ name: 'ZZTEST later' }); await at.act(admin, 'save_document_template_draft', { template_id: t.id, values: { body: 'From Saturday.' } });
    expect(await at.act(admin, 'publish_document_template', { template_id: t.id, starts_on: '2026-12-26' })).toEqual({ starts_on: '2026-12-26' }); await drafts.startDueTemplates(); expect(await read(t.id)).toMatchObject({ version: 1 });
    // Midnight in the agency's time zone counts, not in UTC.
    clock.setClockOffset(new Date('2026-12-26T07:30:00Z').getTime() - Date.now()); await drafts.startDueTemplates(); expect(await read(t.id)).toMatchObject({ version: 1 });
    clock.setClockOffset(new Date('2026-12-26T08:30:00Z').getTime() - Date.now()); await drafts.startDueTemplates(); expect(await read(t.id)).toMatchObject({ version: 2, body: 'From Saturday.' });
  });
  it('fills the preview for a made-up person, and opens nobody’s record', async () => {
    const p = await letters.previewText(admin, 'Dear {{member.full_name}}, {{member.coverage.plan_name}} {{today | date}}\n{{#each member.medications}}- {{name}}\n{{/each}}', {}, true); expect(p.text).toMatch(/Dear ZZTEST Rosa Sample/); expect(p.held).toEqual([]);
    const { pdf } = await letters.renderLetter(admin, { name: 'ZZTEST', body: 'Dear {{member.full_name}}', font_size: 11, version: 1 }, {}, true, true); expect(Buffer.from(pdf).subarray(0, 4).toString()).toBe('%PDF');
  });
  it('gives a real member only wording that was approved (PLAT-250)', async () => {
    const { rows: [before] } = { rows: await at.db.query<any>(`select settings from agency where id = $1`, [admin.agency.id]) }; const platform = { kind: 'production', baaReference: 'ZZ-1', goAhead: { reference: 'ZZ-1', by: 'ZZTEST', at: '2026-12-01' } };
    const real = { ...admin, agency: { ...admin.agency, settings: { ...admin.agency.settings, platform } } } as Ctx; const jo = (await at.engine.createRecord(admin, 'member', { first_name: 'Jo', last_name: 'Example', date_of_birth: '1980-02-02', status: 'active' }, { system: true, skipHooks: true })).id;
    const episode = (await at.engine.createRecord(admin, 'episode', { member_id: jo, program_id: programs[0], stage: 'enrolled' }, { system: true, skipHooks: true })).id; const t = await make({ name: 'ZZTEST approval' });
    const no = await letters.generateLetter(real, t.id, { memberId: jo }).catch((e) => e); expect(no).toMatchObject({ statusCode: 409, code: 'template_not_approved', details: { template_id: t.id, can_approve: true } }); await expect(letters.generateLetter(real, t.id, { episodeId: episode })).rejects.toThrow(/not approved/);
    // Nothing is held in a demo, also one without a recorded kind, for made-up people, or in a letter about no member.
    for (const p of [undefined, { kind: 'demo' }]) expect((await letters.generateLetter({ ...real, agency: { ...real.agency, settings: { ...real.agency.settings, platform: p } } } as Ctx, t.id, { memberId: jo })).document.id).toBeTruthy();
    expect((await letters.generateLetter(real, t.id, { memberId: member })).document.id).toBeTruthy(); const plain = { id: t.id, name: 'ZZ' }; await letters.assertWordingApproved(real, { ...plain, kind: 'letter' }, {}); await letters.assertWordingApproved(real, { ...plain, kind: 'pdf_form' }, { memberId: jo }); await expect(letters.assertWordingApproved(real, { ...plain, kind: 'signable' }, {})).rejects.toThrow(/not approved/);
    await expect(at.act(worker, 'approve_document_template', { template_id: t.id })).rejects.toThrow(/role does not allow/); expect(await at.act(worker, 'ask_template_approval', { template_id: t.id })).toMatchObject({ asked: 1 });
    await at.act(admin, 'approve_document_template', { template_id: t.id }); expect(await read(t.id)).toMatchObject({ approved_by: admin.user.id, lawyer_approval: null }); expect((await letters.generateLetter(real, t.id, { memberId: jo })).document.id).toBeTruthy();
    // Nobody approves by writing the fields, and new words need a new approval. A draft can be approved before its first day, until it changes again.
    await at.act(admin, 'save_document_template_draft', { template_id: t.id, values: { body: 'Other words.' } }); await at.act(admin, 'approve_document_template', { template_id: t.id, draft: true }); await at.act(admin, 'publish_document_template', { template_id: t.id }); expect((await read(t.id)).approved_at).toBeTruthy();
    await at.act(admin, 'save_document_template_draft', { template_id: t.id, values: { body: 'Third words.' } }); await at.act(admin, 'approve_document_template', { template_id: t.id, draft: true }); await at.act(admin, 'save_document_template_draft', { template_id: t.id, values: { body: 'Fourth words.' } }); await at.act(admin, 'publish_document_template', { template_id: t.id }); expect((await read(t.id)).approved_at).toBeNull();
    await at.engine.updateRecord(admin, 'document_template', t.id, { approved_at: '2026-12-01T00:00:00Z' }).catch(() => undefined); expect((await read(t.id)).approved_at).toBeNull();
    await at.engine.updateRecord(admin, 'document_template', t.id, { language: 'Spanish' }); await expect(at.act(admin, 'approve_document_template', { template_id: t.id })).rejects.toThrow(/translation/); await at.act(admin, 'approve_document_template', { template_id: t.id, translator_review: 'ZZTEST Reader' }); expect((await letters.generateLetter(real, t.id, { memberId: jo })).document.id).toBeTruthy(); expect(before.settings?.platform ?? null).not.toEqual(platform);
  });
  it('offers a template to its programs and roles only', async () => {
    const other = await make({ name: 'ZZTEST south', program_ids: [programs[1]] }); const own = await make({ name: 'ZZTEST north', program_ids: [programs[0]] }); const list = async () => (await at.act(worker, 'list_templates_for_other_programs', { object: 'document_template', member_id: member })).ids;
    expect(await list()).toEqual([other.id]); await expect(letters.generateLetter(worker, other.id, { memberId: member })).rejects.toThrow(/other programs/); expect((await letters.generateLetter(worker, own.id, { memberId: member })).document.id).toBeTruthy();
    const kept = await make({ name: 'ZZTEST admins', role_ids: [admin.role.id] }); await expect(at.engine.getRecord(worker, 'document_template', kept.id)).rejects.toThrow(); expect((await at.engine.getRecord(worker, 'document_template', own.id)).id).toBe(own.id);
    const { templateFits } = await import('../../src/modules/clinical/note-rules.js'); expect(templateFits(worker, { role_ids: [admin.role.id] } as any, {})).toBe(false); expect(templateFits(worker, { role_ids: [worker.role.id], program_ids: [programs[0]] } as any, { programId: programs[0] })).toBe(true); expect(templateFits(worker, { program_ids: [programs[1]] } as any, { programId: programs[0] })).toBe(false);
  });
});
