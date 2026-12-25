// A note written as one page: the form of its words is kept and signed with it, next steps become work once, and what is attached keeps the note's
// privacy. Everyone is fictional.
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import type { Ctx } from '../../src/lib/context.js';
import type { RecordRow } from '../../src/platform/types.js';
import type { DocNode } from '../../src/modules/documents/signed-doc.js';

const url = process.env.TEST_DATABASE_URL; type Json = Record<string, any>; // eslint-disable-line @typescript-eslint/no-explicit-any
const p = (text: string, marks?: DocNode['marks']): DocNode => ({ type: 'paragraph', content: text ? [{ type: 'text', text, ...(marks ? { marks } : {}) }] : [] });
describe.skipIf(!url)('a note written as a page', () => {
  let db: typeof import('../../src/db/client.js'); let engine: typeof import('../../src/platform/engine.js'); let notes: typeof import('../../src/modules/clinical/notes.js'); let ana: Ctx; let sue: Ctx; let member: RecordRow; let other: RecordRow;
  const run = async (ctx: Ctx, name: string, input: Json) => (await (await import('../../src/platform/actions.js')).runAction(ctx, name, input)) as Json;
  const start = async (extra: Json = {}) => (await notes.createNote(ana, { member_id: member.id, type: 'care_coordination', service_date: '2026-12-01', contact_method: 'phone', start_time: '09:00', end_time: '09:30', billable: false, ...extra })).note;
  const view = async (id: string, ctx = ana) => (await notes.getNote(ctx, id)) as unknown as Json; const tasks = (key: string) => db.query<Json>(`select id, subject, assignee_id, backup_assignee_id, due_date::text, status, cancel_reason from o_task where source_key = $1 and deleted_at is null`, [key]);
  beforeAll(async () => {
    db = await import('../../src/db/client.js'); engine = await import('../../src/platform/engine.js'); await import('../../src/app.js'); notes = await import('../../src/modules/clinical/notes.js');
    const { createAgency, addUserToAgency } = await import('../../src/lib/agencies.js'); const { ctxForUser } = await import('../../src/modules/reports/store.js'); const slug = `zztest-page-${Date.now()}`; const agency = await createAgency({ name: 'ZZTEST Page', slug });
    const person = async (name: string, role: string) => (await ctxForUser(agency.id, await addUserToAgency({ agencyId: agency.id, roleId: agency.roles[role]!, name, email: `${name.replace(/\W/g, '')}@${slug}.test`, password: 'violet-Harbor-lamp-1!' })))!;
    ana = await person('ZZTEST Ana Rios', 'agency_admin'); sue = await person('ZZTEST Sue Park', 'supervisor');
    const make = (last_name: string) => engine.createRecord(ana, 'member', { first_name: 'ZZTEST Lina', last_name, date_of_birth: '1980-01-01', status: 'active' }, { system: true }); member = await make('Page'); other = await make('Other');
  }, 180_000);
  afterAll(async () => { await db?.pool.end().catch(() => undefined); });

  it('keeps the form of the words beside the plain words, in fields and in template answers, and brings it back with a version', async () => {
    const n = await start(); await notes.saveDraft(ana, n.id, { content: { mood: 'calm' } }, { parts: [{ field: 'narrative', doc: [p('Met at home.'), p('Rent is due.', [{ type: 'bold' }])] }, { field: 'content.plan_words', doc: [p('Call the landlord')] }], keepVersion: true });
    let v = await view(n.id); expect(v.note).toMatchObject({ narrative: 'Met at home.\nRent is due.', content: { mood: 'calm', plan_words: 'Call the landlord' } }); expect(v.words.parts[`note:${n.id}:narrative`][1].content[0].marks).toEqual([{ type: 'bold' }]); expect(v.head).toMatchObject({ agency: 'ZZTEST Page', member: 'ZZTEST Lina Page', allergies: 'Not recorded' });
    const version = (await notes.noteVersions(ana, n.id)).versions[0] as Json; await notes.saveDraft(ana, n.id, {}, { parts: [{ field: 'narrative', doc: [p('Other words.')] }], keepVersion: true });
    await notes.restoreVersion(ana, n.id, version.id); v = await view(n.id); expect(v.note.narrative).toBe('Met at home.\nRent is due.'); expect(v.words.parts[`note:${n.id}:narrative`][1].content[0].marks).toEqual([{ type: 'bold' }]);
    await expect(notes.saveDraft(ana, n.id, {}, { parts: [{ field: 'narrative', doc: [{ type: 'image' }] }] })).rejects.toMatchObject({ statusCode: 400 }); await expect(run(ana, 'save_document_words', { object: 'note', record_id: n.id, tab: 'window-ana-1', parts: [{ object: 'note', id: n.id, field: 'narrative', was: '', doc: [p('x')] }] })).rejects.toMatchObject({ statusCode: 400 });
  });
  it('moves the words into the first section of a template that is chosen later', async () => {
    await import('../../src/modules/clinical/note-actions.js'); await run(ana, 'approve_shipped_templates', {}); const [form] = await db.query<{ id: string }>(`select id from o_form_definition where agency_id = $1 and key = 'note_soap'`, [ana.agency.id]); const n = await start(); await notes.saveDraft(ana, n.id, {}, { parts: [{ field: 'narrative', doc: [p('She is tired.', [{ type: 'bold' }])] }] });
    await notes.saveDraft(ana, n.id, { template_form_id: form!.id }); const v = await view(n.id); const [key] = Object.keys(v.note.content); expect(v.note.content[key!]).toBe('She is tired.'); expect(v.words.parts[`note:${n.id}:content.${key}`][0].content[0].marks).toEqual([{ type: 'bold' }]);
  });
  it('signs the form too: a comment does not disturb it, a change to the kept form does', async () => {
    const n = await start(); await notes.saveDraft(ana, n.id, {}, { parts: [{ field: 'narrative', doc: [p('She walks daily.', [{ type: 'italic' }])] }] }); await notes.signNote(ana, n.id); expect(await notes.verifyNote(ana, n.id)).toMatchObject({ signed: true, intact: true });
    await run(sue, 'comment_on_document', { object: 'note', record_id: n.id, words: 'How far?', quote: 'walks', part: { object: 'note', id: n.id, field: 'narrative', doc: [{ type: 'paragraph', content: [{ type: 'text', text: 'She walks daily.', marks: [{ type: 'italic' }, { type: 'comment', attrs: { id: crypto.randomUUID() } }] }] }] } });
    expect((await view(n.id)).words.comments).toMatchObject([{ words: 'How far?', by: 'ZZTEST Sue Park' }]); expect(await notes.verifyNote(ana, n.id)).toMatchObject({ intact: true });
    await db.query(`update doc_part set doc = $2::jsonb where record_id = $1 and field = 'narrative'`, [n.id, JSON.stringify([p('She walks daily.')])]); expect(await notes.verifyNote(ana, n.id)).toMatchObject({ intact: false });
  });
  it('refuses the signature of a note dated ahead, and says so once', async () => {
    const n = await start({ service_date: '2099-01-01', narrative: 'Planned call.' });
    const said = await notes.signNote(ana, n.id).then(() => '', (e: Error) => e.message);
    expect(said.match(/taken place|still ahead/g)?.length).toBeGreaterThan(0); expect(said.match(/2099|not taken place yet/g)).toHaveLength(1);
    expect((await view(n.id)).note.status).toBe('draft');
  });
  it('makes one task for each next step at signing, and none again when the note is corrected', async () => {
    const id = crypto.randomUUID(); const mine = crypto.randomUUID(); const forHer = crypto.randomUUID(); const n = await start({ narrative: 'Talked about the lease.' });
    await notes.saveDraft(ana, n.id, { next_steps: [{ id, text: 'Call the landlord', assignee_id: sue.user.id, backup_id: ana.user.id, due_date: '2026-12-29' }, { id: mine, text: 'Refill test strips' }, { id: forHer, text: 'Bring the lease', kind: 'member' }, { id: crypto.randomUUID(), text: ' ' }] }); expect(await tasks(`note_step:${id}`)).toEqual([]);
    expect((await notes.signNote(ana, n.id)).steps).toBe(3); expect(await tasks(`note_step:${id}`)).toMatchObject([{ subject: 'Call the landlord', assignee_id: sue.user.id, backup_assignee_id: ana.user.id, due_date: '2026-12-29' }]); expect(await tasks(`note_step:${mine}`)).toMatchObject([{ assignee_id: ana.user.id }]);
    expect(await db.query(`select question from portal_todo where source_key = $1`, [`note_step:${forHer}`])).toEqual([{ question: 'Bring the lease' }]); expect((await view(n.id)).work[id]).toMatchObject({ status: 'open' });
    const next = await run(ana, 'correct_signed_note', { note_id: n.id, reason: 'The time was wrong.' }); expect((await notes.signNote(ana, next.id)).steps).toBe(0); expect(await tasks(`note_step:${id}`)).toHaveLength(1);
    await run(ana, 'mark_note_entered_in_error', { note_id: next.id, reason: 'Written for the wrong member.' }); await expect.poll(async () => (await tasks(`note_step:${id}`))[0]).toMatchObject({ status: 'cancelled' });
  });
  it('keeps the words of a restricted note out of its tasks and off the member website', async () => {
    const id = crypto.randomUUID(); const n = await start({ narrative: 'Private.', sensitive: true, restriction_reason: 'safety' }); await expect(notes.saveDraft(ana, n.id, { next_steps: [{ id, text: 'Visit the clinic', kind: 'member' }] })).rejects.toThrow(/restricted note/);
    await notes.saveDraft(ana, n.id, { next_steps: [{ id, text: 'Visit the clinic' }] }); await notes.signNote(ana, n.id); expect(await tasks(`note_step:${id}`)).toMatchObject([{ subject: `Follow up on note ${String(n.number)}` }]);
  });
  it('attaches only this member’s files, and gives them the privacy of the note', async () => {
    const file = (m: RecordRow) => engine.createRecord(ana, 'document', { name: 'ZZTEST lease.pdf', member_id: m.id }, { system: true, skipHooks: true }); const own = await file(member); const foreign = await file(other); const n = await start({ narrative: 'Lease seen.' });
    await expect(notes.saveDraft(ana, n.id, { attached: [{ object: 'document', id: foreign.id }] })).rejects.toThrow(/of this member/); const { note } = await notes.saveDraft(ana, n.id, { attached: [{ object: 'document', id: own.id }] }); expect(note.attached).toEqual([{ object: 'document', id: own.id, label: 'ZZTEST lease.pdf' }]);
    await notes.saveDraft(ana, n.id, { sensitive: true, restriction_reason: 'safety' }); expect((await engine.getRecord(ana, 'document', own.id)).sensitive).toBe(true);
    await expect(notes.saveDraft(ana, n.id, { next_steps: [{ id: crypto.randomUUID(), text: 'x', assignee_id: 'nobody' }] })).rejects.toThrow(/no longer works here/);
  });
});
