// Names: one place changes what the agency calls members, care managers, episodes and sites, and records, lists, tasks, notices, errors, copies and the assistant follow.
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import type { Ctx } from '../../src/lib/context.js';
import { setupAgency, url } from './people.js';

describe.skipIf(!url)('the agency’s own words', () => {
  let at: Awaited<ReturnType<typeof setupAgency>>; let admin: Ctx; let worker: Ctx; let engine: typeof import('../../src/platform/engine.js');
  const words = { member: { one: 'Client', many: 'Clients' }, care_manager: { one: 'Navigator', many: 'Navigators' }, episode: { one: 'Case', many: 'Cases' }, site: { one: 'Office', many: 'Offices' } };
  const refused = async (names: Record<string, unknown>) => { try { await at.act(admin, 'save_names', { names }); return []; } catch (e) { return ((e as { fields?: Array<{ path: string }> }).fields ?? []).map((f) => f.path); } };
  beforeAll(async () => { at = await setupAgency('Names'); admin = await at.person('Avery Admin', 'agency_admin'); worker = await at.person('Casey Worker', 'care_manager'); engine = await import('../../src/platform/engine.js'); }, 120_000);
  afterAll(async () => { await at?.db.pool.end(); });

  it('is for those who shape the agency, and names every wrong word at its field', async () => {
    await expect(at.act(worker, 'save_names', { names: words })).rejects.toThrow(/does not allow/);
    expect(await refused({ member: { one: '', many: 'Clients' }, site: { one: '<b>', many: 'Offices' } })).toEqual(['names.member.one', 'names.site.one']); expect(await refused({ member: { one: 'Task', many: 'Tasks' } })).toEqual(['names.member.one', 'names.member.many']);
    expect(await refused({ member: { one: 'Client', many: 'Clients' }, site: { one: 'Client', many: 'Offices' } })).toContain('names.site.one'); expect(await engine.agencyWords(at.agency.id)).toBeNull();
  });
  it('reaches record types, fields, sections and values, and keeps what the agency named itself', async () => {
    await at.act(admin, 'save_names', { names: words }); const member = await engine.resolveObject(at.agency.id, 'member'); expect([member.label, member.plural]).toEqual(['Client', 'Clients']);
    const episode = await engine.resolveObject(at.agency.id, 'episode'); expect(episode.fieldMap.get('member_id')!.label).toBe('Client'); expect(episode.fieldMap.get('care_manager_id')!.label).toBe('Lead navigator');
    const all = await engine.agencyObjects(at.agency.id); const left = all.flatMap((o) => [o.label, o.plural, ...o.sections.map((s) => s.label), ...o.fields.map((f) => f.label)]).filter((l) => /\b(members?|episodes?|care managers?)\b/i.test(l) && !/(staff|team|family|household) member|member services phone|member ID/i.test(l)); expect(left).toEqual([]);
    expect((await engine.agencyPicklists(at.agency.id)).flatMap((l) => l.options.map((o) => o.label)).filter((l) => /^members?\b/i.test(l) && !/^member ids?\b/i.test(l))).toEqual([]);
  });
  it('words new tasks and refusals, and leaves names and quoted words', async () => {
    const { createTask } = await import('../../src/modules/clinical/common.js'); const t = await createTask(admin, { subject: 'Assign a care manager to this episode “Member One”', source: 'Workflow', source_key: 'zztest:1:a' } as never); expect(t.subject).toBe('Assign a navigator to this case “Member One”');
    expect(await engine.inOwnWords(at.agency.id, 'Choose a member first.')).toBe('Choose a client first.'); expect(engine.knownWords(at.agency.id)?.nouns.site?.many).toBe('Offices');
  });
  it('heads a copy of a record with the words and leaves what people wrote', async () => {
    const { documentToPdf, plainBlocks } = await import('../../src/modules/documents/doc-pdf.js'); const { letterheadOf } = await import('../../src/modules/setup/brand.js'); const { extractText } = await import('../../src/modules/documents/text.js'); const { mkdtemp, writeFile } = await import('node:fs/promises'); const file = `${await mkdtemp('/tmp/zz-')}/a.pdf`;
    await writeFile(file, await documentToPdf({ title: 'ZZTEST note', agency: admin.agency.name, facts: [['Member number', 'M-1']], blocks: [{ kind: 'heading', text: 'What the member said' }, { kind: 'words', blocks: plainBlocks('I am a member of a choir.') }], footer: 'ZZTEST', letterhead: await letterheadOf(admin.agency) }));
    const text = JSON.stringify(await extractText(file, 'application/pdf')); expect(text).toContain('Client number'); expect(text).toContain('What the client said'); expect(text).toContain('member of a choir');
  });
  it('refuses to overwrite another person’s change, is in the history and goes back', async () => {
    await expect(at.act(admin, 'save_names', { names: { member: { one: 'Patient', many: 'Patients' } }, seen: { member: 'Member' } })).rejects.toThrow(/since you opened/);
    const list = await at.act(admin, 'list_setup_changes', { kind: 'names' }); expect(list.entries[0].lines).toEqual(expect.arrayContaining([expect.objectContaining({ label: 'Singular name', to: 'Navigator' })]));
    const { restoreSetup } = await import('../../src/platform/setup-history.js'); await restoreSetup(admin, list.entries[0].id, 'before'); expect((await engine.agencyWords(at.agency.id))?.nouns.care_manager).toBeUndefined();
    await at.act(admin, 'save_names', { names: { member: { one: 'Member', many: 'Members' }, episode: { one: 'Episode', many: 'Episodes' }, site: { one: 'Site', many: 'Sites' } } }); expect(await engine.agencyWords(at.agency.id)).toBeNull();
  });
});
