// A care plan written as one document: every word lands on its own record, a suggestion changes nothing until it is accepted, and what is approved
// cannot be changed by a comment. Everyone is fictional.
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import type { Ctx } from '../../src/lib/context.js';
import type { RecordRow } from '../../src/platform/types.js';
import type { DocNode } from '../../src/modules/documents/signed-doc.js';

const url = process.env.TEST_DATABASE_URL; type Json = Record<string, any>; // eslint-disable-line @typescript-eslint/no-explicit-any
const p = (text: string, marks?: DocNode['marks']): DocNode => ({ type: 'paragraph', content: text ? [{ type: 'text', text, ...(marks ? { marks } : {}) }] : [] });
describe.skipIf(!url)('a care plan written as a document', () => {
  let db: typeof import('../../src/db/client.js'); let engine: typeof import('../../src/platform/engine.js'); let plans: typeof import('../../src/modules/clinical/careplans.js'); let words: typeof import('../../src/modules/documents/words.js');
  let ana: Ctx; let sue: Ctx; let plan: RecordRow; let goal: RecordRow; let action: RecordRow; let other: RecordRow; const tab = 'window-ana-1';
  const run = async (ctx: Ctx, name: string, input: Json) => (await (await import('../../src/platform/actions.js')).runAction(ctx, name, { object: 'care_plan', record_id: plan.id, ...input })) as Json;
  const save = (ctx: Ctx, parts: Json[], t = tab) => run(ctx, 'save_document_words', { tab: t, parts });
  const view = async () => (await plans.getCarePlan(ana, plan.id)) as unknown as Json;
  beforeAll(async () => {
    db = await import('../../src/db/client.js'); engine = await import('../../src/platform/engine.js'); await import('../../src/app.js'); plans = await import('../../src/modules/clinical/careplans.js'); words = await import('../../src/modules/documents/words.js');
    const { createAgency, addUserToAgency } = await import('../../src/lib/agencies.js'); const { ctxForUser } = await import('../../src/modules/reports/store.js'); const slug = `zztest-words-${Date.now()}`; const agency = await createAgency({ name: 'ZZTEST Words', slug });
    const person = async (name: string, role: string) => (await ctxForUser(agency.id, await addUserToAgency({ agencyId: agency.id, roleId: agency.roles[role]!, name, email: `${name.replace(/\W/g, '')}@${slug}.test`, password: 'violet-Harbor-lamp-1!' })))!;
    ana = await person('ZZTEST Ana Rios', 'agency_admin'); sue = await person('ZZTEST Sue Park', 'supervisor');
    const member = await engine.createRecord(ana, 'member', { first_name: 'ZZTEST Lina', last_name: 'Words', date_of_birth: '1980-01-01', status: 'active' }, { system: true }); const program = await engine.createRecord(ana, 'program', { name: 'ZZTEST ECM', type: 'ecm', active: true }, { system: true, skipHooks: true });
    const make = async () => { const e = await engine.createRecord(ana, 'episode', { member_id: member.id, program_id: program.id, stage: 'enrolled', care_manager_id: ana.user.id }, { system: true, skipHooks: true }); return engine.createRecord(ana, 'care_plan', { member_id: member.id, episode_id: e.id, summary: 'First words.', domains: {} }); };
    plan = await make(); other = await make(); goal = await engine.createRecord(ana, 'care_plan_goal', { care_plan_id: plan.id, member_id: member.id, domain: 'housing', goal: 'Move to stable housing', problem: 'She shares a room.', objectives: [{ text: 'Sign a lease', status: 'not_started' }] });
    action = await engine.createRecord(ana, 'care_plan_intervention', { care_plan_id: plan.id, goal_id: goal.id, member_id: member.id, description: 'Collect papers', responsible_type: 'staff' });
  }, 180_000);
  afterAll(async () => { await db?.pool.end().catch(() => undefined); });

  it('writes plain words from paragraphs, lists and tables, and leaves suggested words out', () => {
    const add = [{ type: 'insertion', attrs: { id: 's1' } }]; const gone = [{ type: 'deletion', attrs: { id: 's1' } }]; const li = (t: string): DocNode => ({ type: 'listItem', content: [p(t)] });
    expect(words.plainOf([p('Uno.'), p('Está bien.', [{ type: 'bold' }]), { type: 'bulletList', content: [li('a'), li('b')] }, { type: 'orderedList', content: [li('c'), li('d')] }])).toBe('Uno.\nEstá bien.\n- a\n- b\n1. c\n2. d');
    expect(words.plainOf([{ type: 'paragraph', content: [{ type: 'text', text: 'She walks' }, { type: 'text', text: ' daily', marks: add }, { type: 'text', text: ' weekly', marks: gone }] }, p('New.', add)])).toBe('She walks weekly');
  });
  it('saves each part to its own record and keeps its form beside it', async () => {
    const r = await save(ana, [
      { object: 'care_plan', id: plan.id, field: 'summary', was: 'First words.', doc: [p('First words.'), p('Second.', [{ type: 'bold' }])] }, { object: 'care_plan_goal', id: goal.id, field: 'problem', was: 'She shares a room.', doc: [p('She shares a room with two relatives.')] },
      { object: 'care_plan_goal', id: goal.id, field: 'objectives.0', was: 'Sign a lease', doc: [p('Sign a lease by April')] }, { object: 'care_plan_intervention', id: action.id, field: 'description', was: 'Collect papers', doc: [p('Collect income papers')] },
    ]);
    expect(r.refused).toEqual([]); const v = await view(); expect(v.plan.summary).toBe('First words.\nSecond.'); expect(v.goals[0]).toMatchObject({ problem: 'She shares a room with two relatives.', objectives: [{ text: 'Sign a lease by April', status: 'not_started' }] }); expect(v.goals[0].interventions[0].description).toBe('Collect income papers');
    expect(v.words.parts[`care_plan:${plan.id}:summary`][1].content[0].marks).toEqual([{ type: 'bold' }]); expect(v.head).toMatchObject({ agency: 'ZZTEST Words', program: 'ZZTEST ECM', member: 'ZZTEST Lina Words', lead: 'ZZTEST Ana Rios', allergies: 'Not recorded' });
  });
  it('keeps the form of words that begin with an empty table or a space', async () => {
    const cell = (t: string): DocNode => ({ type: 'tableCell', content: [t ? p(t) : { type: 'paragraph' }] }); const table = (...rows: string[][]): DocNode => ({ type: 'table', content: rows.map((r) => ({ type: 'tableRow', content: r.map(cell) })) });
    expect(words.plainOf([table(['', ''], ['', '']), p(' First words.'), p('Second.')])).toBe('First words.\nSecond.'); expect(words.plainOf([table(['', 'b'], ['c', ''])])).toBe('| b\nc |');
    const r = await save(ana, [{ object: 'care_plan', id: plan.id, field: 'barriers', was: String((await view()).plan.barriers ?? ''), doc: [table(['', ''], ['', '']), p(' Rides are hard to find.')] }]); expect(r.refused).toEqual([]);
    const v = await view(); expect(v.plan.barriers).toBe('Rides are hard to find.'); expect(v.words.parts[`care_plan:${plan.id}:barriers`][0].type).toBe('table');
  });
  it('writes nothing over words that changed elsewhere, and drops a kept form that no longer fits', async () => {
    await engine.updateRecord(ana, 'care_plan', plan.id, { summary: 'Changed in another place.' });
    expect((await save(ana, [{ object: 'care_plan', id: plan.id, field: 'summary', was: 'First words.\nSecond.', doc: [p('Mine')] }])).refused).toMatchObject([{ stale: true }]); const v = await view(); expect(v.plan.summary).toBe('Changed in another place.'); expect(v.words.parts[`care_plan:${plan.id}:summary`]).toBeUndefined();
  });
  it('refuses an empty goal, words of another plan, other fields and a second writer', async () => {
    expect((await save(ana, [{ object: 'care_plan_goal', id: goal.id, field: 'goal', was: 'Move to stable housing', doc: [p('')] }])).refused).toMatchObject([{ stale: false }]);
    await expect(save(ana, [{ object: 'care_plan', id: other.id, field: 'summary', was: 'First words.', doc: [p('x')] }])).rejects.toMatchObject({ statusCode: 400 }); await expect(save(ana, [{ object: 'care_plan', id: plan.id, field: 'status', was: 'draft', doc: [p('active')] }])).rejects.toMatchObject({ statusCode: 400 });
    await expect(save(ana, [{ object: 'care_plan', id: plan.id, field: 'summary', was: '', doc: [{ type: 'image' }] }])).rejects.toMatchObject({ statusCode: 400 }); await expect(save(ana, [{ object: 'care_plan', id: plan.id, field: 'summary', was: '', doc: [p('x', [{ type: 'link', attrs: { href: 'javascript:alert(1)' } }])] }])).rejects.toMatchObject({ statusCode: 400 });
    await run(ana, 'hold_pen', { tab }); await expect(save(sue, [{ object: 'care_plan', id: plan.id, field: 'summary', was: 'Changed in another place.', doc: [p('Sue')] }], 'window-sue-1')).rejects.toThrow('ZZTEST Ana Rios is writing this now');
  });
  it('keeps a suggestion apart until it is decided, names its author, and holds the approval until then', async () => {
    const was = 'Changed in another place.'; await run(ana, 'keep_suggestion', { ids: ['s9'], why: 'She said so.' }); const add = { type: 'text', text: ' She has no car.', marks: [{ type: 'insertion', attrs: { id: 's9' } }] };
    await save(ana, [{ object: 'care_plan', id: plan.id, field: 'summary', was, doc: [{ type: 'paragraph', content: [{ type: 'text', text: was }, add] }] }]); let v = await view(); expect(v.plan.summary).toBe(was); expect(v.words.suggestions).toMatchObject([{ id: 's9', by: 'ZZTEST Ana Rios', mine: true, why: 'She said so.' }]); expect(v.problems).toContain('Accept or reject the open suggestion.');
    await save(ana, [{ object: 'care_plan', id: plan.id, field: 'summary', was, doc: [p(`${was} She has no car.`)] }]); await run(ana, 'keep_suggestion', { ids: ['s9'], settled: 'accepted' }); v = await view(); expect(v.plan.summary).toBe(`${was} She has no car.`); expect(v.problems.join(' ')).not.toMatch(/suggestion/);
  });
  it('lets a supervisor comment on the locked plan without changing a word, and carries the form into the next version', async () => {
    await db.query(`update o_care_plan set status = 'active', approved_at = now() where id = $1`, [plan.id]); const text = 'Changed in another place. She has no car.'; const id = crypto.randomUUID(); const mark = (t: string) => ({ object: 'care_plan', id: plan.id, field: 'summary', doc: [p(t, [{ type: 'comment', attrs: { id } }])] });
    await expect(save(ana, [{ object: 'care_plan', id: plan.id, field: 'summary', was: text, doc: [p('No')] }])).rejects.toThrow('locked'); await expect(run(sue, 'comment_on_document', { words: 'Ask her.', quote: text, part: mark('Other words') })).rejects.toMatchObject({ statusCode: 409 });
    expect((await run(sue, 'comment_on_document', { words: 'Ask her.', quote: text, part: mark(text) })).id).toBe(id); await run(ana, 'comment_on_document', { words: 'I will.', reply_to: id }); let v = await view(); expect(v.plan.summary).toBe(text); expect(v.words.comments).toMatchObject([{ by: 'ZZTEST Sue Park', words: 'Ask her.', replies: [{ by: 'ZZTEST Ana Rios', words: 'I will.' }] }]);
    const next = (await plans.newVersion(ana, plan.id, 'New needs')) as unknown as Json; const parts = Object.keys(next.words.parts); expect(parts).toContain(`care_plan:${next.plan.id}:summary`); expect(parts.some((k) => k.startsWith('care_plan_intervention:'))).toBe(true); expect(JSON.stringify(next.words.parts)).not.toContain('comment'); expect(next.words.comments).toEqual([]);
    await run(ana, 'resolve_comment', { id }); v = await view(); expect(v.words.comments).toEqual([]);
  });
});
