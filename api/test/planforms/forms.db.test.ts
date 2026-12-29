// The plan's own forms, end to end on the plan's real blank PDFs: what applies to a case, what is prefilled and what is
// left blank and why, finalizing, corrections, sending and the plan's confirmation. Every case here is fictional.
// The blanks are the plan's files and are not in this repository: blank-files.ts says where they are looked for.
import { copyFile, mkdtemp, readFile, writeFile } from 'node:fs/promises';
import os from 'node:os';
import path from 'node:path';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import type { Ctx } from '../../src/lib/context.js';
import { populationBoxes } from '../../src/modules/planforms/form-rules.js';
import { sealedJson } from '../../src/platform/sealed-tables.js';
import { ASCMI_AB133, PLAN_BLANKS as blanks, STATE_BLANKS, filesFor } from './blank-files.js';

const url = process.env.TEST_DATABASE_URL;

describe.skipIf(!filesFor('plan forms', [path.join(blanks, 'REF-ADULT.pdf'), path.join(blanks, 'FORM-B.pdf'), ASCMI_AB133]))('plan forms', () => {
  let db: typeof import('../../src/db/client.js');
  let engine: typeof import('../../src/platform/engine.js');
  let clock: typeof import('../../src/lib/clock.js');
  let forms: typeof import('../../src/modules/planforms/forms.js');
  let pdf: typeof import('../../src/modules/planforms/pdf.js');
  let maps: typeof import('../../src/modules/planforms/maps.js');
  let facts: typeof import('../../src/modules/planforms/facts.js');
  let blankStore: typeof import('../../src/modules/planforms/blanks.js');
  let files: typeof import('../../src/modules/documents/files.js');
  let intake: Ctx; let outsider: Ctx; let readOnly: Ctx; let supervisor: Ctx; let people: (name: string, role: string) => Promise<Ctx>;
  let program: { id: string }; let cencal: { id: string }; let otherPlan: { id: string };
  type View = Awaited<ReturnType<typeof forms.view>>;
  const control = (v: View, label: RegExp) => v.controls.find((c) => label.test(c.label))!;

  beforeAll(async () => {
    Object.assign(process.env, { DATABASE_URL: url, BETTER_AUTH_SECRET: 'test-only-secret-0123456789-0123456789', BETTER_AUTH_URL: 'http://localhost:3100', NODE_ENV: 'test', DISABLE_JOBS: 'true', PLANFORM_BLANK_DIR: `${blanks}:${STATE_BLANKS}`, UPLOAD_DIR: await mkdtemp(path.join(os.tmpdir(), 'zztest-planforms-')) });
    await import('../../src/objects/index.js');
    db = await import('../../src/db/client.js');
    engine = await import('../../src/platform/engine.js');
    clock = await import('../../src/lib/clock.js');
    forms = await import('../../src/modules/planforms/forms.js');
    pdf = await import('../../src/modules/planforms/pdf.js');
    maps = await import('../../src/modules/planforms/maps.js');
    facts = await import('../../src/modules/planforms/facts.js');
    blankStore = await import('../../src/modules/planforms/blanks.js');
    files = await import('../../src/modules/documents/files.js');
    const { runMigrations } = await import('../../src/db/migrate.js');
    const { syncObjectTables } = await import('../../src/platform/ddl.js');
    const { createAgency, addUserToAgency } = await import('../../src/lib/agencies.js');
    await runMigrations();
    await syncObjectTables();
    await db.query(`delete from plan_form_blank`);
    const build = async (label: string) => {
      const slug = `zztest-pf-${label}-${Date.now()}`;
      const agency = await createAgency({ name: `ZZTEST Forms Agency ${label}`, slug, timezone: 'America/Los_Angeles' });
      await db.query(`update agency set phone = '8055550100', legal_name = 'ZZTEST Community Care (fictional)' where id = $1`, [agency.id]);
      const [row] = await db.query<Ctx['agency']>(`select * from agency where id = $1`, [agency.id]);
      return async (name: string, role: string, can: (p: string) => boolean = () => true): Promise<Ctx> => {
        const id = await addUserToAgency({ agencyId: agency.id, roleId: agency.roles[role]!, name, email: `${name.split(' ')[0]!.toLowerCase()}@${slug}.test`, password: 'violet-Harbor-lamp-1!' });
        const [m] = await db.query<{ id: string }>(`select id from membership where agency_id = $1 and user_id = $2`, [agency.id, id]);
        const [r] = await db.query<{ permissions: string[] }>(`select permissions from role where id = $1`, [agency.roles[role]!]);
        return { user: { id, name, email: `${id}@x.test` }, agency: row!, membership: { id: m!.id, role_id: agency.roles[role]!, team_id: null, title: null, credentials: null, preferences: {} }, role: { id: agency.roles[role]!, key: role, name: role, record_access: 'all' }, permissions: new Set(r!.permissions), can, ip: 'test', userAgent: 'test' };
      };
    };
    const person = await build('a');
    people = person;
    intake = await person('Ida Intake', 'intake_coordinator');
    supervisor = await person('Sam Supervisor', 'supervisor');
    readOnly = await person('Avery Auditor', 'auditor', (p) => p.endsWith('.view'));
    outsider = await (await build('b'))('Olive Outsider', 'intake_coordinator');
    clock.setClockOffset(new Date('2027-01-12T18:00:00Z').getTime() - Date.now());
    program = await engine.createRecord(intake, 'program', { name: 'ZZTEST ECM', type: 'ecm' }, { system: true });
    cencal = await engine.createRecord(intake, 'payer', { name: 'CenCal Health', payer_id: '95386', type: 'medi_cal_mcp', form_ack_days: 5 }, { system: true });
    otherPlan = await engine.createRecord(intake, 'payer', { name: 'ZZTEST Other Plan', payer_id: 'ZZ9', type: 'medi_cal_mcp' }, { system: true });
  });
  afterAll(async () => { clock.setClockOffset(0); await db?.pool.end(); });

  let n = 0;
  /** A fictional adult referred by a hospital, linked to a member. */
  const adultCase = async (extra: { member?: Record<string, unknown>; referral?: Record<string, unknown>; payer?: string; verified?: boolean } = {}) => {
    n += 1;
    const cin = `9${String(1000000 + n)}A`;
    const member = await engine.createRecord(intake, 'member', { first_name: 'Nora', last_name: `Zztestvega${n}`, date_of_birth: '1975-04-04', cin, phone: '8055550170', spoken_language: 'spanish', street: '12 Fictional St', city: 'Santa Maria', state: 'CA', zip: '93454', email: 'nora@example.invalid', ...extra.member }, { system: true });
    const org = await engine.createRecord(intake, 'organization', { name: `ZZTEST General Hospital ${n}` }, { system: true });
    const referral = await engine.createRecord(intake, 'referral', {
      direction: 'in', status: 'in_review', program_id: program.id, payer_id: extra.payer ?? cencal.id, origin: 'hospital', received_at: '2027-01-10T15:00:00Z', referral_date: '2027-01-10', urgency: 'routine',
      member_id: member.id, person_first_name: 'Nora', person_last_name: `Zztestvega${n}`, person_dob: '1975-04-04', person_cin: cin, source_organization_id: org.id,
      referrer_name: 'Casey Planner', referrer_phone: '8055550140', referrer_email: 'casey@example.invalid', reason: 'Fictional: frequent emergency visits.', ...extra.referral,
    }, { system: true });
    if (extra.verified !== false) await engine.createRecord(intake, 'eligibility_check', { member_id: member.id, payer_id: extra.payer ?? cencal.id, service_date: '2027-01-11', status: 'active', active: true, run_at: '2027-01-11T18:00:00Z', method: 'manual' }, { system: true });
    return { member, referral, org, cin };
  };
  /** What a person adds before the form is complete: the empty lines, and one population of focus. */
  const complete = async (id: string) => {
    const box = populationBoxes(maps.formDef('cencal_ecm', 'REF-ADULT')!)[0]!.box;
    await forms.save(intake, id, { text: await requiredEntries(id), checks: { [box.name]: box.on! } });
  };
  const requiredEntries = async (id: string) => {
    const v = await forms.view(intake, id);
    const text: Record<string, string> = {};
    for (const t of v.todo.filter((x) => x.kind === 'entry')) text[t.control] = 'Fictional';
    return text;
  };

  it('has a map for every control of every blank, and each blank is the edition the map was made for', async () => {
    const set = maps.formSet('cencal_ecm')!;
    expect(set.forms.map((f) => f.id)).toEqual(['REF-ADULT', 'REF-CHILD', 'FORM-B', 'FORM-C-EN', 'FORM-C-ENES', 'FORM-H-EN', 'FORM-H-ENES', 'FORM-D-EN', 'FORM-D-ES', 'FORM-DII-EN', 'FORM-DII-ES', 'FORM-E', 'CS-REF', 'CS-CLOSE']);
    const state = maps.formSet('dhcs_ascmi')!;
    expect(state.forms.map((f) => f.id)).toEqual(['ASCMI-AB133', 'ASCMI-NON-AB133']);
    for (const { set: owner, form } of [...set.forms.map((form) => ({ set, form })), ...state.forms.map((form) => ({ set: state, form }))]) {
      const bytes = await blankStore.blank(owner, form);
      const { PDFDocument } = await import('@cantoo/pdf-lib');
      const doc = await PDFDocument.load(bytes, pdf.protectionOf(bytes) ? { password: '' } : {});
      const inPdf = new Set(doc.getForm().getFields().map((f) => f.getName()));
      const inMap = new Set(form.controls.map((c) => c.name));
      expect([...inPdf].filter((x) => !inMap.has(x)), `${form.id}: controls in the PDF with no map`).toEqual([]);
      expect([...inMap].filter((x) => !inPdf.has(x)), `${form.id}: mapped controls missing from the PDF`).toEqual([]);
    }
  });

  it('offers only the forms that fit the case and says why the others do not', async () => {
    const { member, referral } = await adultCase();
    const o = await forms.options(intake, { referralId: referral.id });
    expect(o.plan).toBe('CenCal Health');
    expect(o.accepted).toBe(false);
    const by = new Map(o.forms.map((f) => [f.id, f]));
    expect(by.get('REF-ADULT')!.refusal).toBeNull();
    expect(by.get('REF-CHILD')!.refusal).toMatch(/ages 0 to 20.*was 51/);
    expect(by.get('FORM-C-EN')!.refusal).toMatch(/approved service authorization/);
    expect(by.get('FORM-H-EN')!.refusal).toMatch(/ages 0 to 20/);
    await expect(forms.start(intake, { formId: 'REF-CHILD', referralId: referral.id })).rejects.toThrow(/ages 0 to 20/);
    await expect(forms.start(intake, { formId: 'FORM-E', memberId: member.id })).rejects.toThrow(/approved service authorization/);
    // Another plan's member gets none of these forms.
    const elsewhere = await adultCase({ payer: otherPlan.id });
    // Only the state's own consent forms remain: they are not this or that plan's.
    expect((await forms.options(intake, { referralId: elsewhere.referral.id })).forms.filter((f) => !f.statewide)).toEqual([]);
    await expect(forms.start(intake, { formId: 'REF-ADULT', referralId: elsewhere.referral.id })).rejects.toThrow(/no such form/);
  });

  it('prefills only verified facts, in the form’s own formats, and leaves the rest blank with the reason', async () => {
    const unverified = await adultCase({ verified: false });
    const draft = await forms.start(intake, { formId: 'REF-ADULT', referralId: unverified.referral.id });
    let v = await forms.view(intake, draft.id);
    expect(v.identity.ok).toBe(false);
    expect(control(v, /Member First Name/)).toMatchObject({ mode: 'record', text: '' });
    expect(control(v, /Member First Name/).why).toMatch(/identity has not been verified/);
    expect(v.todo.find((t) => /Member First Name/.test(t.label))).toMatchObject({ kind: 'record', fix: { label: 'Check eligibility' } });
    // What the referrer wrote needs no eligibility answer.
    expect(control(v, /Date of Referral/).text).toBe('01/10/2027');
    expect(control(v, /Referring Individual Name/).text).toBe('Casey Planner');

    await engine.createRecord(intake, 'eligibility_check', { member_id: unverified.member.id, payer_id: cencal.id, service_date: '2027-01-12', status: 'active', active: true, run_at: '2027-01-12T17:00:00Z', method: 'manual' }, { system: true });
    v = await forms.view(intake, draft.id);
    expect(v.identity.ok).toBe(true);
    expect(control(v, /Member First Name/).text).toBe('Nora');
    expect(control(v, /Client Index Number/).text).toBe(unverified.cin);
    expect(control(v, /Date of Birth/).text).toBe('04/04/1975');
    expect(control(v, /Member Primary Phone/).text).toBe('(805) 555-0170');
    expect(control(v, /Preferred Language/).text).toBe('Spanish');
    expect(control(v, /Residential Zip/).text).toBe('93454');
    expect(v.controls.find((c) => c.name === 'Group26' && c.on === 'Routine')).toMatchObject({ mode: 'record', checked: true });
    expect(v.controls.find((c) => c.name === 'Group26' && c.on === 'Expedited')).toMatchObject({ mode: 'record', checked: false });
    // The member has not agreed to email, so the address on file is not printed.
    expect(control(v, /Member Email/)).toMatchObject({ text: '' });
    expect(control(v, /Member Email/).why).toMatch(/not agreed to contact by email/);
    // No helper with checked authority: the caregiver lines stay blank and nobody is asked for them.
    expect(control(v, /Caregiver Name/).text).toBe('');
    expect(v.todo.some((t) => /Caregiver/.test(t.label))).toBe(false);
  });

  it('tells billing when coverage holds a form, without releasing anything itself (TASK-200)', async () => {
    await people('Bill Biller', 'billing_specialist'); const who = await adultCase({ verified: false });
    const draft = await forms.start(intake, { formId: 'REF-ADULT', referralId: who.referral.id });
    const { id } = draft as { id: string };
    const held = (await forms.save(intake, id, {})).holds as Array<{ id: string; code: string }>;
    expect(held.map((h) => h.code)).toContain('unverified_plan');
    const [task] = await db.query<{ subject: string; type: string }>(`select subject, type from o_task where agency_id = $1 and source_key like 'form_hold_billing:%' and member_id = $2`, [intake.agency.id, who.member.id]);
    expect(task).toMatchObject({ type: 'follow_up' });
  });

  it('holds contact details back under a safety hold and holds the whole form when records disagree', async () => {
    const guarded = await adultCase({ member: { safety_hold: true } });
    const a = await forms.view(intake, (await forms.start(intake, { formId: 'REF-ADULT', referralId: guarded.referral.id })).id);
    expect(control(a, /Member Primary Phone/).text).toBe('');
    expect(control(a, /Member Primary Phone/).why).toMatch(/safety hold/);
    expect(control(a, /Residential Address/).text).toBe('');

    const clash = await adultCase({ referral: { person_dob: '1975-04-14' } });
    const id = (await forms.start(intake, { formId: 'REF-ADULT', referralId: clash.referral.id })).id;
    const b = await forms.view(intake, id);
    expect(control(b, /Date of Birth/).text).toBe('');
    expect(b.todo.find((t) => /Date of Birth/.test(t.label))).toMatchObject({ kind: 'conflict' });
    await complete(id);
    await expect(forms.finalize(intake, id, { statement: true })).rejects.toThrow(/Records disagree.*Date of Birth/);

    // The disagreement puts this one form on hold: its reason and what clears it are on record, with one task for a named person.
    const held = (await forms.view(intake, id)).holds;
    expect(held).toEqual([expect.objectContaining({ code: 'conflicting_facts', reason: expect.stringMatching(/Records disagree about: .*Date of Birth/), clearsWhen: expect.stringMatching(/Correct the wrong record/) })]);
    await forms.save(intake, id, { text: {} });
    const tasks = await db.query<{ subject: string; source: string; assignee_id: string; description: string }>(`select subject, source, assignee_id, description from o_task where agency_id = $1 and source_key = $2`, [intake.agency.id, `form_hold:${id}:conflicting_facts`]);
    expect(tasks).toHaveLength(1);
    expect(tasks[0]).toMatchObject({ source: 'Form hold', assignee_id: intake.user.id });
    expect(tasks[0]!.description).toMatch(/Only this form is on hold/);
    // It cannot be cleared while the records still disagree, or without saying how it was resolved.
    await expect(forms.clearHold(intake, held[0]!.id, 'Looked at it')).rejects.toThrow(/cause isn’t resolved/);
    await engine.updateRecord(intake, 'referral', clash.referral.id, { person_dob: clash.member.date_of_birth }, { system: true });
    await expect(forms.clearHold(intake, held[0]!.id, '  ')).rejects.toThrow(/Resolution is required/);
    // Correcting the record is not enough by itself: a person clears the hold.
    await expect(forms.finalize(intake, id, { statement: true })).rejects.toThrow(/This form is on hold.*clear the hold/);
    const cleared = await forms.clearHold(intake, held[0]!.id, 'The referral had the wrong year. Checked against the member’s ID and corrected the referral.');
    expect(cleared.holds).toEqual([]);
    expect((await db.query<{ status: string }>(`select status from o_task where agency_id = $1 and source_key = $2`, [intake.agency.id, `form_hold:${id}:conflicting_facts`]))[0]!.status).toBe('done');
    const [row] = await db.query<{ cleared_by_name: string; cleared_how: string }>(`select cleared_by_name, cleared_how from form_hold where id = $1`, [held[0]!.id]);
    expect(row).toMatchObject({ cleared_by_name: 'Ida Intake', cleared_how: expect.stringMatching(/wrong year/) });
    expect((await forms.finalize(intake, id, { statement: true })).status).toBe('finalized');
  });

  describe('who a form names beside the member (MEMB-065)', () => {
    const YOUTH = 'REF-CHILD'; const LEGAL = 'FORM-H-EN';
    const box = (v: View, formId: string, source: string) => { const def = maps.formDef('cencal_ecm', formId)!.controls.find((x) => x.source === source)!; return v.controls.find((x) => x.name === def.name)!; };
    const texts = (v: View, formId = YOUTH) => ['name', 'phone', 'email'].map((k) => box(v, formId, `representative.${k}`).text ?? '');
    const child = async () => { const c = await adultCase({ member: { date_of_birth: '2016-05-05' }, referral: { person_dob: '2016-05-05' } }); return { ...c, member: String(c.member.id), name: `${String(c.member.first_name)} ${String(c.member.last_name)}` }; };
    const kin = (member: string, more: Record<string, unknown> = {}) => engine.createRecord(intake, 'member_contact', { member_id: member, first_name: 'Zzpat', last_name: 'Parent', relationship: 'parent', is_guardian: true, may_sign: true, phone: '8055550177', email: 'zzpat@example.test', authority_verified_on: '2026-01-02', ...more }, { system: true });
    const tasks = (member: string) => db.query<{ subject: string; status: string }>(`select subject, status from o_task where member_id = $1 and source_key = $2 order by created_at`, [member, `plan_form_helper:${member}`]);
    const start = async (c: { referral: any }) => (await forms.start(intake, { formId: YOUTH, referralId: String(c.referral.id) })).id;

    it('names a parent with checked authority who has no website access, and says so before the form goes out', async () => {
      const c = await child(); await kin(c.member); expect(await db.query(`select 1 from portal_grant where member_id = $1`, [c.member])).toHaveLength(0);
      const v = await forms.view(intake, await start(c)); const [name, phone, email] = texts(v);
      expect(name).toBe('Zzpat Parent'); expect(phone!.replace(/\D/g, '')).toBe('8055550177'); expect(email).toBe('zzpat@example.test');
      expect(v.named).toMatchObject({ name: expect.stringContaining('Zzpat Parent'), why: null }); expect(await tasks(c.member)).toHaveLength(0);
    });
    it('leaves the boxes blank while the authority is unchecked, and the one task closes once it is checked', async () => {
      const c = await child(); const parent = await kin(c.member, { authority_verified_on: null }); const id = await start(c);
      const v = await forms.view(intake, id); expect(texts(v)).toEqual(['', '', '']); expect(v.named).toEqual({ name: null, why: expect.stringMatching(/has not been checked/), fix: { label: 'Open family and helpers', path: `/o/member/${c.member}?tab=relationships` } });
      expect(await tasks(c.member)).toMatchObject([{ subject: `Check the authority of Zzpat Parent to act for ${c.name}` }]);
      await db.query(`update o_member_contact set authority_verified_on = '2026-01-02' where id = $1`, [parent.id]); await forms.save(intake, id, { text: {} });
      expect(texts(await forms.view(intake, id))[0]).toBe('Zzpat Parent'); expect((await tasks(c.member)).every((t) => ['done', 'completed', 'cancelled'].includes(t.status))).toBe(true);
    });
    it('never names a parent for care a minor agreed to alone, on any form that has such a box', async () => {
      const c = await child(); await kin(c.member); await kin(c.member, { first_name: 'Zzcara', is_guardian: false, may_sign: false, is_primary_contact: true, may_discuss: true }); const id = await start(c);
      await db.query(`update o_member set is_minor_consent = true where id = $1`, [c.member]);
      const v = await forms.view(intake, id); expect(texts(v)).toEqual(['', '', '']); expect(v.named).toEqual({ name: null, why: expect.stringMatching(/agreed to this care alone/), fix: { label: 'Open family and helpers', path: `/o/member/${c.member}?tab=relationships` } });
      const subject = await facts.loadSubject(intake, { referralId: String(c.referral.id) });
      for (const [path, fact] of Object.entries(subject.facts)) if (/^(representative|caregiver)\./.test(path)) expect(fact.ok, path).toBe(false);
      const asks = maps.formSet('cencal_ecm')!.forms.filter((f) => f.controls.some((x) => x.source?.startsWith('representative.'))); expect(asks.length).toBeGreaterThan(3);
      for (const f of asks) expect(forms.compute(f, subject, { text: {}, checks: {}, attested: {} } as never).controls.filter((x) => /Zzpat|Zzcara/.test(x.text ?? '')), f.id).toEqual([]);
    });
    it('names nobody under a safety hold or once the authority ended, and says why', async () => {
      const c = await child(); const parent = await kin(c.member); const id = await start(c);
      await db.query(`update o_member set safety_hold = true where id = $1`, [c.member]);
      let v = await forms.view(intake, id); expect(texts(v)).toEqual(['', '', '']); expect(v.named).toEqual({ name: null, why: expect.stringMatching(/safety hold/i), fix: { label: 'Open family and helpers', path: `/o/member/${c.member}?tab=relationships` } });
      await db.query(`update o_member set safety_hold = false where id = $1`, [c.member]);
      for (const ended of [`valid_until = '2026-02-01'`, `valid_until = null, revoked_on = '2026-02-01'`]) {
        await db.query(`update o_member_contact set ${ended} where id = $1`, [parent.id]);
        v = await forms.view(intake, id); expect(texts(v)).toEqual(['', '', '']); expect(v.named).toEqual({ name: null, why: expect.stringMatching(/has ended/), fix: { label: 'Open family and helpers', path: `/o/member/${c.member}?tab=relationships` } });
      }
    });
    it('stops a finalized form that names someone who may not be named any more', async () => {
      const c = await child(); const parent = await kin(c.member); const id = await start(c);
      await db.query(`update o_plan_form set status = 'finalized', finalized_at = now(), record_values = $2 where id = $1`, [id, sealedJson(intake.agency.id, { values: { text: {}, checks: {} }, controls: (await forms.view(intake, id)).controls })]);
      await db.query(`update o_member set safety_hold = true where id = $1`, [c.member]);
      await expect(forms.send(intake, id, { via: 'portal', reference: 'Upload 1' })).rejects.toThrow(/names Zzpat Parent.*safety hold.*Make a correction/i);
      await db.query(`update o_member set safety_hold = false where id = $1`, [c.member]); await db.query(`update o_member_contact set revoked_on = '2026-02-01' where id = $1`, [parent.id]);
      await expect(forms.send(intake, id, { via: 'portal', reference: 'Upload 1' })).rejects.toThrow(/authority has ended/);
      await db.query(`update o_member_contact set revoked_on = null where id = $1`, [parent.id]);
      await expect(forms.send(intake, id, { via: 'portal', reference: 'Upload 1' }).catch((e: Error) => { throw new Error(`other: ${e.message}`); }).then(() => 'sent', (e: Error) => e.message)).resolves.not.toMatch(/may not be named|has ended|safety hold/);
    });
    it('names a caregiver without legal authority only where the form asks for a caregiver', async () => {
      const c = await child(); await kin(c.member, { first_name: 'Zzcara', relationship: 'other_relative', is_guardian: false, may_sign: false, authority_verified_on: null, is_primary_contact: true, may_discuss: true });
      expect(texts(await forms.view(intake, await start(c)))[0]).toBe('Zzcara Parent');
      const subject = await facts.loadSubject(intake, { referralId: String(c.referral.id) }); const legal = forms.compute(maps.formDef('cencal_ecm', LEGAL)!, subject, { text: {}, checks: {}, attested: {} } as never);
      expect(legal.controls.filter((x) => /Zzcara/.test(x.text ?? ''))).toEqual([]);
      await db.query(`update o_member_contact set may_discuss = false where member_id = $1`, [c.member]); expect(texts(await forms.view(intake, await start(c)))[0]).toBe('');
    });
    it('names no representative whose power of attorney is for money only', async () => {
      const c = await adultCase(); const member = String(c.member.id);
      const held = await kin(member, { relationship: 'other', is_guardian: false, authority_basis: 'Power of attorney', authority_covers: 'money' });
      const named = async () => (await facts.loadSubject(intake, { referralId: String(c.referral.id) })).facts['representative.name']!;
      expect(await named()).toMatchObject({ ok: false, why: expect.stringMatching(/money only/) });
      await db.query(`update o_member_contact set authority_covers = 'health_care' where id = $1`, [held.id]);
      expect(await named()).toMatchObject({ ok: true, value: 'Zzpat Parent' });
    });
    it('keeps a confidential phone off the form, whoever’s record it stands on', async () => {
      const c = await child(); await kin(c.member); const id = await start(c);
      await db.query(`update o_member set phone = '8055550177', confidential_phone = true where id = $1`, [c.member]);
      const v = await forms.view(intake, id); expect(texts(v)[0]).toBe('Zzpat Parent'); expect(texts(v)[1]).toBe(''); expect(box(v, YOUTH, 'representative.phone').why).toMatch(/confidential/i);
    });
  });
  it('takes from the screen only what a person may enter, and credits each attested tick to its person', async () => {
    const { referral } = await adultCase();
    const id = (await forms.start(intake, { formId: 'REF-ADULT', referralId: referral.id })).id;
    const before = await forms.view(intake, id);
    const first = control(before, /Member First Name/);
    const comments = before.controls.find((c) => c.mode === 'entry' && c.type === 'text')!;
    const attestable = before.controls.find((c) => c.mode === 'entry' && c.type === 'check' && c.attests === 'population_of_focus')!;
    // A prefilled control cannot be overwritten from the screen.
    const after = await forms.save(intake, id, { text: { [first.name]: 'Somebody Else', [comments.name]: 'Fictional note for the plan.' }, checks: { [attestable.name]: attestable.on!, Group26: 'Expedited' } });
    expect(control(after, /Member First Name/).text).toBe('Nora');
    expect(after.controls.find((c) => c.name === 'Group26' && c.on === 'Expedited')!.checked).toBe(false);
    expect(after.controls.find((c) => c.key === comments.key)!.text).toBe('Fictional note for the plan.');
    expect(after.controls.find((c) => c.key === attestable.key)!.checked).toBe(true);
    expect(after.attested[attestable.name]).toMatchObject({ by: intake.user.id, name: 'Ida Intake' });
    // Unticking removes the attestation with it.
    expect((await forms.save(intake, id, { checks: { [attestable.name]: '' } })).attested[attestable.name]).toBeUndefined();
    await expect(forms.save(intake, id, { text: { [comments.name]: 'Nguyễn' } })).rejects.toThrow(/cannot print “ễ”/);
    await expect(forms.save(intake, id, { checks: { [attestable.name]: 'Not a choice' } })).rejects.toThrow(/not on the form/);
    // The generic record routes cannot change a plan form, and a read-only role cannot save.
    await expect(engine.updateRecord(intake, 'plan_form', id, { status: 'sent' })).rejects.toThrow(/completed on the form itself/);
    await expect(forms.save(readOnly, id, { text: { [comments.name]: 'x' } })).rejects.toThrow(/cannot work on plan forms/);
    await expect(forms.view(outsider, id)).rejects.toThrow(/not found/i);
  });

  it('finalizes a form with no signature line from the records, locks the copy, and proves the file says what the screen says', async () => {
    const { referral, member } = await adultCase({ referral: { referrer_email: null } });
    const id = (await forms.start(intake, { formId: 'REF-ADULT', referralId: referral.id })).id;
    expect((await forms.start(intake, { formId: 'REF-ADULT', referralId: referral.id })).id).toBe(id);
    // The form marks the referrer's email as required, and the referral does not have it. Whom ECM is for is always asked.
    await expect(forms.finalize(intake, id, { statement: true })).rejects.toThrow(/2 items are still missing: Referring Individual Email Address, Population of focus/);
    await engine.updateRecord(intake, 'referral', referral.id, { referrer_email: 'casey@example.invalid' }, { system: true });
    await complete(id);
    await expect(forms.finalize(intake, id, { statement: false })).rejects.toThrow(/Confirm the statement/);
    await expect(forms.send(intake, id, { via: 'portal' })).rejects.toThrow(/Finalize the form before sending/);
    const done = await forms.finalize(intake, id, { statement: true });
    expect(done.status).toBe('finalized');
    expect(done.final).toMatchObject({ by: 'Ida Intake', signedHow: 'No signature line on this form' });
    expect(done.final!.sha256).toMatch(/^[0-9a-f]{64}$/);
    const doc = await files.getDocument(intake, String(done.final!.documentId), { viaRecord: true });
    expect(doc).toMatchObject({ locked: true, member_id: member.id, sha256: done.final!.sha256 });
    const file = await forms.pdf(intake, id);
    const back = await pdf.readBack(file.bytes);
    expect(back.text.Text27).toBe('Nora');
    expect(back.checks.Group26).toBe('Routine');
    // The plan's protection settings are the same on the filled copy as on the blank.
    expect(pdf.protectionOf(file.bytes)).toEqual(pdf.protectionOf(await readFile(path.join(blanks, 'REF-ADULT.pdf'))));
    expect(pdf.protectionOf(file.bytes)).toMatchObject({ fillingForms: true, modifying: false });
    await expect(forms.save(intake, id, { text: { Text55: 'late change' } })).rejects.toThrow(/This form is final/);
    await expect(forms.finalize(intake, id, { statement: true })).rejects.toThrow(/already final/);
    // A later change to the member does not change what the final form shows.
    await engine.updateRecord(intake, 'member', member.id, { first_name: 'Norah' }, { system: true });
    expect(control(await forms.view(intake, id), /Member First Name/).text).toBe('Nora');
  });

  it('records one send per version, tracks the plan’s confirmation, and corrects by a new version', async () => {
    const { referral } = await adultCase();
    const id = (await forms.start(intake, { formId: 'REF-ADULT', referralId: referral.id })).id;
    await complete(id);
    const final = await forms.finalize(intake, id, { statement: true });
    await expect(forms.acknowledge(intake, id, { reference: 'X' })).rejects.toThrow(/was sent before/);
    await expect(forms.send(intake, id, { via: 'portal', sentAt: '2027-02-01T00:00:00Z' })).rejects.toThrow(/future/);
    // What was finalized is looked at once more: a value that changed in the records stops the send until it is corrected (PROG-042).
    const { member: who } = await forms.load(intake, id).then((l) => l.subject); const phone = who ? { o: 'member', id: String(who.id), k: 'first_name', was: who.first_name } : { o: 'referral', id: referral.id, k: 'person_first_name', was: (await engine.getRecord(intake, 'referral', referral.id, { system: true })).person_first_name };
    await engine.updateRecord(intake, phone.o, phone.id, { [phone.k]: 'Zzchanged' }, { system: true }); await expect(forms.send(intake, id, { via: 'portal' })).rejects.toThrow(/records changed after this form was finalized/); await engine.updateRecord(intake, phone.o, phone.id, { [phone.k]: phone.was }, { system: true });
    const sent = await forms.send(intake, id, { via: 'portal', reference: 'Upload 4411' });
    expect(sent).toMatchObject({ status: 'sent', sent: { by: 'Ida Intake', via: 'portal', reference: 'Upload 4411', acknowledgeBy: expect.stringMatching(/^2027-01-17/), late: false } });
    await expect(forms.send(intake, id, { via: 'fax' })).rejects.toThrow(/already recorded as sent/);

    // Six days on with no confirmation: the sender is told once.
    clock.setClockOffset(new Date('2027-01-18T18:00:00Z').getTime() - Date.now());
    expect((await forms.view(intake, id)).sent!.late).toBe(true);
    const flagged = async () => (await db.query(`select 1 from audit_log where object = 'plan_form' and record_id = $1 and action = 'flag'`, [id])).length;
    await forms.flagMissingConfirmations();
    await forms.flagMissingConfirmations();
    expect(await flagged()).toBe(1);

    // A correction is a new version; the final copy it corrects keeps its fingerprint and stays current until replaced.
    await expect(forms.correct(intake, id, ' ')).rejects.toThrow(/Description of the correction/);
    const v2 = await forms.correct(intake, id, 'The referrer’s phone number was wrong.');
    expect((await forms.correct(intake, id, 'again')).id).toBe(v2.id);
    let second = await forms.view(intake, v2.id);
    expect(second).toMatchObject({ version: 2, status: 'draft', correction: { of: id } });
    expect((await forms.view(intake, id)).status).toBe('sent');
    second = await forms.finalize(intake, v2.id, { statement: true });
    const first = await forms.view(intake, id);
    expect(first.status).toBe('superseded');
    expect(first.final!.sha256).toBe(final.final!.sha256);
    await expect(forms.send(intake, id, { via: 'portal' })).rejects.toThrow(/was replaced/);
    await forms.send(intake, v2.id, { via: 'portal' });
    await expect(forms.acknowledge(intake, v2.id, { reference: '  ' })).rejects.toThrow(/confirmation number/);
    expect(await forms.acknowledge(intake, v2.id, { reference: 'CCH-778' })).toMatchObject({ status: 'acknowledged', acknowledged: { reference: 'CCH-778', by: 'Ida Intake' } });
    expect(second.versions.map((x) => x.version)).toEqual([2, 1]);
    clock.setClockOffset(new Date('2027-01-12T18:00:00Z').getTime() - Date.now());
  });

  it('never signs: a form with a signature line is finalized only with the copy a person signed', async () => {
    const { member, referral } = await adultCase();
    const episode = await engine.createRecord(intake, 'episode', { member_id: member.id, program_id: program.id, payer_id: cencal.id, referral_id: referral.id, stage: 'outreach', care_manager_id: intake.user.id }, { system: true });
    const auth = await engine.createRecord(intake, 'authorization', { member_id: member.id, payer_id: cencal.id, episode_id: episode.id, program_id: program.id, type: 'initial', status: 'approved', plan_reference: 'AUTH-1', start_date: '2027-01-11', end_date: '2027-07-11' }, { system: true });
    const id = (await forms.start(intake, { formId: 'FORM-C-EN', episodeId: episode.id })).id;
    let v = await forms.view(intake, id);
    expect(v.form.hasSignature).toBe(true);
    const signature = v.controls.find((c) => c.type === 'signature')!;
    expect(signature.mode).toBe('never');
    // The plan's authorization number is printed only in the plan's own format.
    const authLine = v.controls.find((c) => c.mode === 'record' && /Authorization/i.test(c.label))!;
    expect(authLine.text).toBe('');
    expect(authLine.why).toMatch(/W and 7 digits/);
    await engine.updateRecord(intake, 'authorization', auth.id, { plan_reference: 'W1234567' }, { system: true });
    v = await forms.view(intake, id);
    expect(v.controls.find((c) => c.key === authLine.key)!.text).toBe('W1234567');
    expect(v.controls.find((c) => c.mode === 'record' && /Lead Care Manager|LCM/i.test(c.label) && c.text)!.text).toBe('Ida Intake');
    // Nothing typed into the signature line is kept or printed.
    await forms.save(intake, id, { text: { [signature.name]: 'Ida Intake' } });
    const draftCopy = await forms.pdf(intake, id);
    expect((await pdf.readBack(draftCopy.bytes)).text[signature.name]).toBeUndefined();

    // The plan's form is the member's assessment, so a second person reviews it before it is signed.
    await expect(forms.finalize(intake, id, { statement: true, acceptMissing: true })).rejects.toThrow(/Submit it for review first/);
    // An assessment nobody has answered is not complete: the form says so page by page, and it cannot be sent.
    const blank = await forms.view(intake, id);
    const asked = blank.progress.reduce((n, p) => n + p.questions, 0);
    expect(asked).toBeGreaterThan(50);
    expect(blank.progress.every((p) => p.answered === 0 && p.first)).toBe(true);
    await expect(forms.requestReview(intake, id, supervisor.user.id)).rejects.toThrow(/No question on this assessment is answered yet/);
    const answers = (from: number, to?: number) => Object.fromEntries([...maps.groups(maps.formDef('cencal_ecm', 'FORM-C-EN')!)].filter(([, set]) => set.length > 1 && set[0]!.fill !== 'never').slice(from, to).map(([name, set]) => [name, set[0]!.on!]));
    const partly = await forms.save(intake, id, { checks: answers(0, 10) });
    expect(partly.progress.reduce((n, p) => n + p.answered, 0)).toBe(10);
    // Partly answered: the reviewer is told how much is blank and why.
    await expect(forms.requestReview(intake, id, supervisor.user.id)).rejects.toThrow(new RegExp(`${asked - 10} questions are unanswered`));
    await expect(forms.requestReview(intake, id, intake.user.id, 'The member asked to stop')).rejects.toThrow(/cannot review your own work/);
    expect((await forms.requestReview(intake, id, supervisor.user.id, 'The member asked to stop')).review).toMatchObject({ status: 'pending', requestedBy: 'Ida Intake', unansweredReason: 'The member asked to stop' });
    // Blank required answers are the author's tasks, one for each page that has them.
    const blanks = await db.query<{ source_key: string; assignee_id: string }>(`select source_key, assignee_id from o_task where agency_id = $1 and source_key like $2 and status not in ('done', 'cancelled')`, [intake.agency.id, `plan_form:${id}:blank:%`]);
    const missing = (await forms.view(intake, id)).controls.filter((c) => c.required && c.mode !== 'never' && c.type === 'text' && !c.text);
    expect(blanks.length > 0).toBe(missing.length > 0);
    for (const task of blanks) expect(task.assignee_id).toBe(intake.user.id);
    // Only the person who sent it can take it back.
    await expect(forms.withdrawReview(supervisor, id)).rejects.toThrow(/Only the person who sent it/);
    expect((await forms.withdrawReview(intake, id)).review).toMatchObject({ status: null });
    // The boxes under one “choose one” are one question as well.
    const lonely = maps.formDef('cencal_ecm', 'FORM-C-EN')!.controls.find((c) => c.one)!; await forms.save(intake, id, { checks: { ...answers(10), [lonely.name]: lonely.on! } });
    expect((await forms.requestReview(intake, id, supervisor.user.id)).review).toMatchObject({ status: 'pending', requestedBy: 'Ida Intake', unansweredReason: null });
    await expect(forms.save(intake, id, { text: { Text623: 'Changed while waiting' } })).rejects.toThrow(/with its reviewer/);
    await expect(forms.finalize(intake, id, { statement: true, acceptMissing: true })).rejects.toThrow(/waiting for its reviewer/);
    await expect(forms.decideReview(intake, id, 'approved')).rejects.toThrow(/cannot review your own work/);
    await expect(forms.decideReview(supervisor, id, 'returned', ' ')).rejects.toThrow(/Enter what needs to change/);
    // Returned: the author gets a task, changes the form and sends it again; the same review item reopens.
    const supervision = await import('../../src/modules/clinical/supervision.js');
    const [item] = await db.query<{ id: string }>(`select id from o_review_item where agency_id = $1 and object = 'plan_form' and record_id = $2 and status = 'pending'`, [intake.agency.id, id]);
    await supervision.decideReview(supervisor, item!.id, 'returned', 'Add the member’s strengths.');
    expect((await forms.view(intake, id)).review).toMatchObject({ status: 'returned', comment: 'Add the member’s strengths.', by: 'Sam Supervisor' });
    expect(await db.query(`select 1 from o_task where agency_id = $1 and source_key = $2 and assignee_id = $3`, [intake.agency.id, `review_return:plan_form:${id}`, intake.user.id])).toHaveLength(1);
    await expect(forms.finalize(intake, id, { statement: true, acceptMissing: true })).rejects.toThrow(/returned this assessment/);
    await forms.save(intake, id, { text: { Text623: 'Close family; keeps appointments' } });
    await forms.requestReview(intake, id, supervisor.user.id);
    expect(await db.query(`select round from o_review_item where id = $1`, [item!.id])).toEqual([{ round: 2 }]);
    await supervision.decideReview(supervisor, item!.id, 'approved');
    // A change after approval is reviewed again.
    expect((await forms.save(intake, id, { text: { Text623: 'Close family; keeps every appointment' } })).review!.status).toBeNull();
    await forms.requestReview(intake, id, supervisor.user.id);
    expect((await forms.decideReview(supervisor, id, 'approved')).review!.status).toBe('approved');
    await expect(forms.finalize(intake, id, { statement: true, acceptMissing: true })).rejects.toThrow(/Software never signs/);
    const unsigned = await files.createDocumentFromBuffer(intake, draftCopy.bytes, { name: 'unsigned.pdf', mime: 'application/pdf', memberId: member.id });
    await expect(forms.finalize(intake, id, { statement: true, acceptMissing: true, signedDocumentId: unsigned.id })).rejects.toThrow(/That file is the unsigned copy/);
    const scan = await files.createDocumentFromBuffer(intake, Buffer.concat([Buffer.from(draftCopy.bytes), Buffer.from('\n% fictional signed scan\n')]), { name: 'signed scan.pdf', mime: 'application/pdf', memberId: member.id });
    const done = await forms.finalize(intake, id, { statement: true, acceptMissing: true, signedDocumentId: scan.id, signedHow: 'Signed on paper by the member', signerName: 'Nora Zztest', signerCredential: 'RN', signedOn: '2027-01-11' });
    expect(done).toMatchObject({ status: 'finalized', final: { documentId: scan.id, sha256: scan.sha256, signedHow: 'Signed on paper by the member' } });
    expect(await files.getDocument(intake, scan.id, { viaRecord: true })).toMatchObject({ locked: true });
  });

  it('holds a form when the plan has posted a new edition than the one mapped', async () => {
    const dir = await mkdtemp(path.join(os.tmpdir(), 'zztest-blanks-'));
    await copyFile(path.join(blanks, 'FORM-B.pdf'), path.join(dir, 'FORM-B.pdf'));
    await writeFile(path.join(dir, 'FORM-B.pdf'), Buffer.concat([await readFile(path.join(blanks, 'FORM-B.pdf')), Buffer.from('\n% a later edition\n')]));
    const { referral } = await adultCase();
    const kept = process.env.PLANFORM_BLANK_DIR;
    process.env.PLANFORM_BLANK_DIR = dir;
    blankStore.forgetBlanks();
    await db.query(`delete from plan_form_blank where form_id = 'FORM-B'`);
    try {
      await expect(forms.start(intake, { formId: 'FORM-B', referralId: referral.id })).rejects.toThrow(/posted a new edition/);
      expect((await forms.options(intake, { referralId: referral.id })).forms.find((f) => f.id === 'FORM-B')!.edition).toBe('changed');
    } finally {
      process.env.PLANFORM_BLANK_DIR = kept;
      blankStore.forgetBlanks();
      await db.query(`delete from plan_form_edition_check where form_id = 'FORM-B'`);
    }
    expect((await forms.start(intake, { formId: 'FORM-B', referralId: referral.id })).created).toBe(true);
  });
  it('asks the member for exactly one answer to each permission on the AB 133 form', async () => {
    const esign = await import('../../src/modules/documents/esign.js');
    const { member, referral } = await adultCase({ member: { ok_text: true } });
    const episode = await engine.createRecord(intake, 'episode', { member_id: member.id, program_id: program.id, payer_id: cencal.id, referral_id: referral.id, stage: 'outreach', ab133_managed_care: true, ab133_bh_services: false, ab133_ji_prerelease: false }, { system: true });
    const id = (await forms.start(intake, { formId: 'ASCMI-AB133', episodeId: episode.id })).id;
    const set = maps.formSet('dhcs_ascmi')!.forms.find((f) => f.id === 'ASCMI-AB133')!;
    await forms.save(intake, id, { checks: { [set.choices!.contact!.control]: set.choices!.contact!.yes!, [set.choices!.contactHow!.control]: 'Text only' } });
    const { requestId } = await forms.startSigning(intake, id);
    const fields = await db.query<{ id: string; type: string; label: string; choice: string | null }>(`select id, type, label, choice from sig_field where request_id = $1`, [requestId]);
    const boxes = fields.filter((f) => f.choice);
    expect(new Set(boxes.map((f) => f.choice))).toEqual(new Set(['Housing information', 'Substance use disorder treatment information']));
    await esign.sendRequest(intake, requestId);
    const [signer] = await db.query<{ id: string }>(`select id from sig_signer where request_id = $1`, [requestId]);
    const { token } = await esign.startInPerson(intake, requestId, signer!.id);
    await esign.publicSample(token, ''); await esign.publicConsent(token, true, '', 'test'); await esign.publicDocument(token, '', 'test');
    const name = `Nora ${String(member.last_name)}`; const text = { [fields.find((f) => f.type === 'text')!.id]: name };
    const sign = (ticked: typeof boxes) => esign.publicSign(token, { method: 'type', typed: name, values: { ...text, ...Object.fromEntries(ticked.map((f) => [f.id, 'true'])) } }, '', 'test');
    await expect(sign([])).rejects.toThrow(/Choose one answer/);
    await expect(sign(boxes)).rejects.toThrow(/Choose one answer/);
    await expect(sign(boxes.filter((f) => f.label.endsWith('Yes')))).resolves.toMatchObject({ completed: true });
  });
  it('sends the state’s form for electronic signature and records the consent as electronic, only for the version that was signed', async () => {
    const esign = await import('../../src/modules/documents/esign.js');
    const { member, referral } = await adultCase({ member: { ok_text: true, written_language: 'spanish' } });
    const episode = await engine.createRecord(intake, 'episode', { member_id: member.id, program_id: program.id, payer_id: cencal.id, referral_id: referral.id, stage: 'outreach', ab133_managed_care: false, ab133_bh_services: false, ab133_ji_prerelease: false }, { system: true });
    const id = (await forms.start(intake, { formId: 'ASCMI-NON-AB133', episodeId: episode.id })).id;
    expect((await forms.view(intake, id)).memberLanguage).toBe('Spanish');
    await expect(forms.startSigning(intake, id)).rejects.toThrow(/Complete the form before asking for a signature/);
    const set = maps.formSet('dhcs_ascmi')!.forms.find((f) => f.id === 'ASCMI-NON-AB133')!;
    const checks: Record<string, string> = { [set.choices!.contact!.control]: set.choices!.contact!.yes!, [set.choices!.contactHow!.control]: 'Text only' };
    for (const key of ['SUD_PART2', 'HOUSING', 'MENTAL_HEALTH', 'IDD', 'HIV', 'GENETIC']) checks[set.choices![key]!.control] = set.choices![key]!.no!;
    await forms.save(intake, id, { checks });
    const { requestId } = await forms.startSigning(intake, id);
    // Asking again opens the same request.
    expect((await forms.startSigning(intake, id)).requestId).toBe(requestId);
    const fields = await db.query<{ id: string; type: string; page: number }>(`select id, type, page from sig_field where request_id = $1`, [requestId]);
    expect(fields.map((f) => f.type).sort()).toEqual(['date', 'signature', 'text']);
    expect(fields.every((f) => f.page === 10)).toBe(true);
    await esign.sendRequest(intake, requestId);
    const [signer] = await db.query<{ id: string }>(`select id from sig_signer where request_id = $1`, [requestId]);
    const { token } = await esign.startInPerson(intake, requestId, signer!.id);
    await esign.publicSample(token, ''); await esign.publicConsent(token, true, '', 'test'); await esign.publicDocument(token, '', 'test');
    const name = `Nora ${String(member.last_name)}`;
    await esign.publicSign(token, { method: 'type', typed: name, values: { [fields.find((f) => f.type === 'text')!.id]: name } }, '', 'test');
    const v = await forms.view(intake, id);
    expect(v.signing).toMatchObject({ status: 'completed', current: true, signedOn: '2027-01-12' });
    const finalize = { statement: true, acceptMissing: true, signedDocumentId: v.signing!.documentId, consent: { signedOn: '2027-01-12', signers: ['member'], signerName: name } };
    // An answer changed after signing is not what the member signed.
    await forms.save(intake, id, { checks: { [set.choices!.HIV!.control]: set.choices!.HIV!.yes! } });
    await expect(forms.finalize(intake, id, finalize)).rejects.toThrow(/changed after it was signed/);
    await forms.save(intake, id, { checks: { [set.choices!.HIV!.control]: set.choices!.HIV!.no! } });
    expect((await forms.finalize(intake, id, finalize)).final!.signedHow).toBe(`Signed electronically by ${name}`);
    const [consent] = await db.query<{ method: string; signature_request_id: string }>(`select method, signature_request_id from o_consent where member_id = $1`, [member.id]);
    expect(consent).toEqual({ method: 'electronic', signature_request_id: requestId });
  });
  it('turns the state’s signed ASCMI form into the consent record, with each answer as the member marked it', async () => {
    const { member, referral } = await adultCase({ member: { ok_text: true } });
    const listed = (await forms.options(intake, { referralId: referral.id, kind: 'consent' })).forms;
    expect(listed.map((f) => [f.id, f.plan, f.hasSignature, f.refusal])).toEqual([['ASCMI-AB133', 'California DHCS', true, null], ['ASCMI-NON-AB133', 'California DHCS', true, null]]);
    // Once the three AB 133 questions are answered on the case, only the right form can be made.
    const episode = await engine.createRecord(intake, 'episode', { member_id: member.id, program_id: program.id, payer_id: cencal.id, referral_id: referral.id, stage: 'outreach', ab133_managed_care: false, ab133_bh_services: false, ab133_ji_prerelease: false }, { system: true });
    expect((await forms.options(intake, { episodeId: episode.id, kind: 'consent' })).forms.map((f) => [f.id, f.refusal && /Non-AB 133 form/.test(f.refusal)])).toEqual([['ASCMI-AB133', true], ['ASCMI-NON-AB133', null]]);
    await expect(forms.start(intake, { formId: 'ASCMI-AB133', episodeId: episode.id })).rejects.toThrow(/Non-AB 133 form \(DHCS 0309\) is the one to use/);
    const id = (await forms.start(intake, { formId: 'ASCMI-NON-AB133', memberId: member.id })).id;
    let v = await forms.view(intake, id);
    expect(control(v, /^Client Name$/).text).toBe(`Nora ${String(member.last_name)}`);
    expect(v.controls.filter((c) => c.mode === 'never').map((c) => c.label)).toEqual(expect.arrayContaining(['Your Name', 'Parent/Guardian/Legal Representative Name']));
    // Nothing is pre-selected: every permission starts unmarked.
    expect(v.controls.filter((c) => c.type === 'check' && c.checked)).toEqual([]);
    const set = maps.formSet('dhcs_ascmi')!.forms.find((f) => f.id === 'ASCMI-NON-AB133')!;
    const pick = (permission: string, yes: boolean) => [set.choices![permission]!.control, (yes ? set.choices![permission]!.yes : set.choices![permission]!.no)!] as const;
    const scan = await files.createDocumentFromBuffer(intake, Buffer.from('%PDF-1.4 fictional signed ASCMI scan'), { name: 'signed ascmi.pdf', mime: 'application/pdf', memberId: member.id });
    const sign = { statement: true, acceptMissing: true, signedDocumentId: scan.id, consent: { signedOn: '2027-01-12', signers: ['member'], signerName: `Nora ${String(member.last_name)}` } };
    // An unanswered permission is never assumed.
    await forms.save(intake, id, { checks: Object.fromEntries([pick('SUD_PART2', false), pick('HOUSING', true), pick('MENTAL_HEALTH', true), pick('IDD', false), pick('HIV', false)]) });
    await expect(forms.finalize(intake, id, sign)).rejects.toThrow(/Mark the member’s answer for every permission.*Missing: 1 of 6/);
    await forms.save(intake, id, { checks: Object.fromEntries([pick('GENETIC', false)]) });
    await expect(forms.finalize(intake, id, sign)).rejects.toThrow(/text and phone contact choice/);
    await forms.save(intake, id, { checks: { [set.choices!.contact!.control]: set.choices!.contact!.yes!, [set.choices!.contactHow!.control]: 'Text only' } });
    await expect(forms.finalize(intake, id, { ...sign, consent: undefined })).rejects.toThrow(/Signer name and date signed are required/);
    v = await forms.finalize(intake, id, sign);
    expect(v.status).toBe('finalized');
    const [consent] = await db.query<{ type: string; status: string; choices: Record<string, string>; contact_choice: string; method: string; signed_on: string; document_id: string; form_number: string; determined_by: string }>(
      `select type, status, choices, contact_choice, method, to_char(signed_on, 'YYYY-MM-DD') as signed_on, document_id, form_number, determined_by from o_consent where member_id = $1`, [member.id]);
    expect(consent).toMatchObject({ type: 'ascmi_non_ab133', contact_choice: 'Text only', method: 'written', signed_on: '2027-01-12', document_id: scan.id, form_number: 'DHCS 0309', determined_by: intake.user.id });
    expect(consent!.choices).toEqual({ SUD_PART2: 'No / Does not apply to me', HOUSING: 'Yes', MENTAL_HEALTH: 'Yes', IDD: 'No / Does not apply to me', HIV: 'No / Does not apply to me', GENETIC: 'No / Does not apply to me' });
    // The AB 133 file ties two answers into one control: they are left for a pen and asked for when the consent is recorded.
    const other = await adultCase();
    const ab = await forms.view(intake, (await forms.start(intake, { formId: 'ASCMI-AB133', memberId: other.member.id })).id);
    expect(ab.form.consent).toEqual({ tied: ['SUD_PART2', 'HOUSING'] });
    expect(ab.controls.filter((c) => c.type === 'check' && c.mode === 'never')).toHaveLength(4);
  });
  it('accepts a blank a person adds only when it is the mapped edition', async () => {
    const right = await readFile(ASCMI_AB133);
    await expect(forms.addBlank(intake, 'dhcs_ascmi', 'ASCMI-AB133', Buffer.from('not a pdf'))).rejects.toThrow(/not a PDF/);
    await expect(forms.addBlank(intake, 'dhcs_ascmi', 'ASCMI-AB133', Buffer.concat([right, Buffer.from('\n% filled in\n')]))).rejects.toThrow(/not the edition this form was mapped from/);
    await expect(forms.addBlank(readOnly, 'dhcs_ascmi', 'ASCMI-AB133', right)).rejects.toThrow(/cannot work on plan forms/);
    await db.query(`delete from plan_form_blank where form_id = 'ASCMI-AB133'`);
    expect(await forms.addBlank(intake, 'dhcs_ascmi', 'ASCMI-AB133', right)).toEqual({ ok: true });
    const [row] = await db.query<{ source: string }>(`select source from plan_form_blank where form_id = 'ASCMI-AB133'`);
    expect(row!.source).toBe('added by Ida Intake');
  });
  it('brings the care plan onto Form D by area, keeps what staff typed, and reports what does not fit', async () => {
    const { member, referral } = await adultCase();
    const episode = await engine.createRecord(intake, 'episode', { member_id: member.id, program_id: program.id, payer_id: cencal.id, referral_id: referral.id, stage: 'enrolled', care_manager_id: intake.user.id }, { system: true, skipHooks: true });
    await engine.createRecord(intake, 'authorization', { member_id: member.id, payer_id: cencal.id, episode_id: episode.id, program_id: program.id, type: 'initial', status: 'approved', plan_reference: 'W7654321', start_date: '2027-01-11', end_date: '2027-07-11' }, { system: true });
    const id = (await forms.start(intake, { formId: 'FORM-D-EN', episodeId: episode.id })).id;
    await expect(forms.bringInCarePlan(intake, id)).rejects.toThrow(/no care plan to import/);
    const plan = await engine.createRecord(intake, 'care_plan', { member_id: member.id, episode_id: episode.id, title: 'Fictional plan' }, { system: true, skipHooks: true });
    const goal = (domain: string, text: string, extra: Record<string, unknown> = {}) => engine.createRecord(intake, 'care_plan_goal', { care_plan_id: plan.id, member_id: member.id, domain, goal: text, ...extra }, { system: true, skipHooks: true });
    const g1 = await goal('physical_developmental', 'See the primary care doctor every three months', { status: 'in_progress', target_date: '2027-04-15' });
    await engine.createRecord(intake, 'care_plan_intervention', { care_plan_id: plan.id, goal_id: g1.id, member_id: member.id, description: 'Book the visit' }, { system: true, skipHooks: true });
    await engine.createRecord(intake, 'care_plan_intervention', { care_plan_id: plan.id, goal_id: g1.id, member_id: member.id, description: 'Arrange a ride' }, { system: true, skipHooks: true });
    await goal('housing', 'Move into stable housing', { status: 'met', target_date: '2027-03-01' });
    for (const n of [1, 2, 3]) await goal('substance_use', `Substance use goal ${n}`);
    // A row staff already used is not overwritten.
    await forms.save(intake, id, { text: { Text273: 'Typed by staff first' } });
    const r = await forms.bringInCarePlan(intake, id);
    expect(r).toMatchObject({ placed: 4, kept: 0, plan: { id: plan.id } });
    // The third substance use goal has no row: Form D prints two.
    expect(r.left).toEqual([{ goal: 'Substance use goal 3', why: expect.stringMatching(/No free row under Substance use disorder.*continuation form/) }]);
    const at = (name: string) => r.form.controls.find((c) => c.name === name)!;
    expect(at('Text273').text).toBe('Typed by staff first');
    // Physical health, second row: the goal, both interventions, the target date and "in progress" ticked.
    expect([at('Text280').text, at('Text281').text, at('Date282_af_date').text]).toEqual(['See the primary care doctor every three months', 'Book the visit; Arrange a ride', '04/15/27']);
    const rows = (await import('../../src/modules/planforms/careplan.js')).goalRows(maps.formSet('cencal_ecm')!.forms.find((f) => f.id === 'FORM-D-EN')!);
    const physical2 = rows[1]!; const housing = rows[15]!;
    expect(r.form.controls.filter((c) => c.name === physical2.boxes[0]!.name && c.on === physical2.boxes[0]!.on)[0]!.checked).toBe(true);
    // Housing goes under community supports, with "completed" ticked.
    expect(at(housing.goal).text).toBe('Move into stable housing');
    expect(r.form.controls.filter((c) => c.name === housing.boxes[2]!.name && c.on === housing.boxes[2]!.on)[0]!.checked).toBe(true);
    expect([at('Text297').text, at('Text300').text]).toEqual(['Substance use goal 1', 'Substance use goal 2']);
    // Bringing in again places nothing twice.
    expect(await forms.bringInCarePlan(intake, id)).toMatchObject({ placed: 0, kept: 4 });
    // The Spanish edition prints one row fewer for oral health and is read the same way.
    const careplan = await import('../../src/modules/planforms/careplan.js');
    expect(careplan.goalRows(maps.formSet('cencal_ecm')!.forms.find((f) => f.id === 'FORM-D-ES')!)).toHaveLength(25);
  });
  it('lets one reason stand where the form says choose one, and writes a date as the form does', async () => {
    const { member, referral } = await adultCase(); const episode = await engine.createRecord(intake, 'episode', { member_id: member.id, program_id: program.id, payer_id: cencal.id, referral_id: referral.id, stage: 'enrolled', care_manager_id: intake.user.id }, { system: true, skipHooks: true });
    await engine.createRecord(intake, 'authorization', { member_id: member.id, payer_id: cencal.id, episode_id: episode.id, program_id: program.id, type: 'initial', status: 'approved', plan_reference: 'W4444444', start_date: '2027-01-11', end_date: '2027-07-11' }, { system: true });
    const id = (await forms.start(intake, { formId: 'FORM-E', episodeId: episode.id })).id; const form = maps.formDef('cencal_ecm', 'FORM-E')!; const box = (title: string) => form.controls.find((c) => c.one && c.title === title)!.name; const ticked = (v: View) => v.controls.filter((c) => c.one && c.checked).map((c) => c.label);
    expect(ticked(await forms.save(intake, id, { checks: { [box('Deceased')]: 'Yes' } }))).toEqual(['Deceased']); expect(ticked(await forms.save(intake, id, { checks: { [box('Incarcerated')]: 'Yes' } }))).toEqual(['Incarcerated']);
    const death = form.controls.find((c) => /date of death/.test(c.title ?? ''))!.name; const at = (v: View) => v.controls.find((c) => c.name === death)!; expect(at(await forms.save(intake, id, { text: { [death]: '1/9/27' } })).text).toBe('01/09/2027');
    expect((await forms.save(intake, id, { text: { [death]: '01/09/2028' } })).todo.find((t) => t.control === death)?.message).toMatch(/can’t be in the future/);
    // The assistant may write what happened, never who represents the member or what was covered (FORM-129).
    const { asAssistant } = await import('../../src/modules/assistant/scope.js'); const named = (t: RegExp) => form.controls.find((c) => c.type === 'text' && t.test(c.title ?? ''))!.name; const bot = (text: Record<string, string>) => asAssistant({ runId: '00000000-0000-0000-0000-000000000000' }, () => forms.save(intake, id, { text }));
    await expect(bot({ [named(/^Parent\/Guardian.*name$/)]: 'Zzpat Parent' })).rejects.toThrow(/Only a person can fill in this box/); expect((await bot({ [named(/how the Provider learned/)]: 'ZZTEST a call from the family' })).suggestions.map((x) => [x.value, x.from])).toEqual([['ZZTEST a call from the family', 'the assistant']]);
    const odd = await forms.save(intake, id, { text: { [death]: 'last week' } }); expect(at(odd).text).toBe('last week'); expect(odd.todo.find((t) => t.control === death)?.message).toMatch(/not a date/);
  });
  it('gives the plan’s ECM forms to ECM after a release from custody, and not to care before the release', async () => {
    const offered = async (type: string) => { const { member, referral } = await adultCase(); const p = await engine.createRecord(intake, 'program', { name: `ZZTEST ${type}`, type }, { system: true }); await db.query(`update o_referral set program_id = $2 where id = $1`, [referral.id, p.id]);
      const episode = await engine.createRecord(intake, 'episode', { member_id: member.id, program_id: p.id, payer_id: cencal.id, referral_id: referral.id, stage: 'enrolled', care_manager_id: intake.user.id }, { system: true, skipHooks: true });
      const list = async (ref: Record<string, string>) => new Map((await forms.options(intake, ref)).forms.map((f) => [f.id, f.refusal])); return { byCase: await list({ episodeId: String(episode.id) }), byMember: await list({ memberId: String(member.id) }) }; };
    const after = await offered('reentry'); for (const id of ['FORM-B', 'REF-ADULT']) { expect(after.byCase.get(id), id).toBeNull(); expect(after.byMember.get(id), id).toBeNull(); }
    const before = await offered('prerelease'); expect(before.byCase.get('FORM-B') ?? 'not offered').toMatch(/This form is for|not offered/);
  });
  it('keeps clinical approval, billing readiness and the plan’s answer as three statuses, none set from another (CLIN-098)', async () => {
    const actions = await import('../../src/platform/actions.js'); await import('../../src/modules/planforms/steps.js'); const biller = await people('Bo Biller', 'billing_specialist');
    const record = (who: Ctx, input: Record<string, unknown>) => actions.runAction(who, 'record_billing_readiness', input) as Promise<any>;
    const { member, referral } = await adultCase(); const episode = await engine.createRecord(intake, 'episode', { member_id: member.id, program_id: program.id, payer_id: cencal.id, referral_id: referral.id, stage: 'outreach', care_manager_id: intake.user.id }, { system: true });
    await engine.createRecord(intake, 'authorization', { member_id: member.id, payer_id: cencal.id, episode_id: episode.id, program_id: program.id, type: 'initial', status: 'approved', plan_reference: 'W3333333', start_date: '2027-01-11', end_date: '2027-07-11' }, { system: true });
    const id = (await forms.start(intake, { formId: 'FORM-C-EN', episodeId: episode.id })).id; const three = async () => { const v = await forms.view(intake, id); return [v.review?.status ?? null, v.billing?.status ?? null, v.answer?.value ?? null]; };
    expect(await three()).toEqual([null, null, null]); expect((await forms.view(biller, id)).can.billing).toBe(true); expect((await forms.view(readOnly, id)).can.billing).toBe(false);
    await expect(record(readOnly, { form_id: id, status: 'ready' })).rejects.toThrow(); await expect(record(biller, { form_id: id, status: 'not_ready' })).rejects.toThrow(/Missing information is required/);
    expect((await record(biller, { form_id: id, status: 'not_ready', note: 'No visit date' })).billing).toMatchObject({ status: 'not_ready', by: 'Bo Biller', note: 'No visit date' }); expect(await three()).toEqual([null, 'not_ready', null]);
    await db.query(`update o_plan_form set review_status = 'approved' where id = $1`, [id]); expect(await three()).toEqual(['approved', 'not_ready', null]);
    await db.query(`update o_plan_form set status = 'rejected', answer = 'rejected', answered_on = '2027-01-20' where id = $1`, [id]); expect(await three()).toEqual(['approved', 'not_ready', 'rejected']);
    await record(biller, { form_id: id, status: 'ready' }); expect(await three()).toEqual(['approved', 'ready', 'rejected']);
    const other = (await forms.start(intake, { formId: 'FORM-D-EN', episodeId: episode.id })).id; await expect(record(biller, { form_id: other, status: 'ready' })).rejects.toThrow(/assessments only/);
  });
  it('one assessment: the plan’s form is the assessment where the plan has one, set per payer', async () => {
    const assessment = await import('../../src/modules/planforms/assessment.js');
    const clinicalForms = await import('../../src/modules/clinical/forms.js');
    const careplans = await import('../../src/modules/clinical/careplans.js');
    const manager = await people('Cam Manager', 'care_manager');
    const { member, referral } = await adultCase();
    const episode = await engine.createRecord(intake, 'episode', { member_id: member.id, program_id: program.id, payer_id: cencal.id, referral_id: referral.id, stage: 'enrolled', care_manager_id: intake.user.id }, { system: true, skipHooks: true });
    await engine.createRecord(intake, 'authorization', { member_id: member.id, payer_id: cencal.id, episode_id: episode.id, program_id: program.id, type: 'initial', status: 'approved', plan_reference: 'W2222222', start_date: '2027-01-11', end_date: '2027-07-11' }, { system: true });
    const where = await assessment.assessmentSource(intake.agency.id, { episodeId: episode.id });
    expect(where).toMatchObject({ source: 'plan', planName: 'CenCal Health' });
    expect(where.forms.map((f) => f.id)).toEqual(expect.arrayContaining(['FORM-C-EN', 'FORM-H-EN']));
    // The product's own comprehensive assessment is not a second copy for this member, found by episode or by member.
    await clinicalForms.listForms(manager);
    await expect(clinicalForms.startResponse(manager, { formKey: 'ecm_comprehensive_assessment', memberId: member.id, episodeId: episode.id })).rejects.toThrow(/CenCal Health has its own assessment form/);
    await expect(clinicalForms.startResponse(manager, { formKey: 'ecm_comprehensive_assessment', memberId: member.id })).rejects.toThrow(/aren’t asked twice/);
    // A screening tool is not the assessment and still starts.
    expect((await clinicalForms.startResponse(manager, { formKey: 'phq9', memberId: member.id, episodeId: episode.id })).response.id).toBeTruthy();
    // The care plan waits for the plan's form, final.
    const early = await careplans.createCarePlan(manager, { episodeId: episode.id }); expect(early.problems[0]).toMatch(/CenCal Health’s own assessment form/); await expect(careplans.submitCarePlan(manager, String(early.plan.id))).rejects.toThrow(/own assessment form/);
    const id = (await forms.start(intake, { formId: 'FORM-C-EN', episodeId: episode.id })).id;
    const [question, choices] = [...maps.groups(maps.formDef('cencal_ecm', 'FORM-C-EN')!)].find(([, set]) => set.length > 1)!;
    await forms.save(intake, id, { checks: { [question]: choices[0]!.on! } });
    await forms.requestReview(intake, id, supervisor.user.id, 'Completed by hand on the signed copy');
    await forms.decideReview(supervisor, id, 'approved');
    // Reviewed is not final: the plan still cannot be submitted.
    await expect(careplans.submitCarePlan(manager, String(early.plan.id))).rejects.toThrow(/own assessment form/);
    const draft = await forms.pdf(intake, id);
    const signed = await files.createDocumentFromBuffer(intake, Buffer.concat([Buffer.from(draft.bytes), Buffer.from('\n% signed by hand (fictional)\n')]), { name: 'form-c-signed.pdf', mime: 'application/pdf', memberId: member.id });
    await forms.finalize(intake, id, { statement: true, acceptMissing: true, signedDocumentId: String(signed.id), signedHow: 'Signed on paper with the member', signerName: 'Nora Zztest', signerCredential: 'RN', signedOn: '2027-01-11' });
    expect(await assessment.finalPlanAssessment(intake.agency.id, episode.id)).toMatchObject({ id });
    // Final: the assessment is no longer among what the plan still needs.
    const after = await careplans.getCarePlan(manager, String(early.plan.id)); expect(after.problems.length).toBeGreaterThan(0); expect(after.problems.join(' ')).not.toMatch(/own assessment form/);
    // Another payer with no form of its own, or one set to the agency's form, uses the agency's assessment.
    const other = await engine.createRecord(intake, 'episode', { member_id: member.id, program_id: program.id, payer_id: otherPlan.id, stage: 'enrolled', care_manager_id: intake.user.id }, { system: true, skipHooks: true });
    expect((await assessment.assessmentSource(intake.agency.id, { episodeId: other.id })).source).toBe('agency');
    await engine.updateRecord(intake, 'payer', cencal.id, { assessment_source: 'agency_form' }, { system: true });
    // A case that was assessed on the plan's form keeps that assessment. The new choice counts from the next one: the agency's own can be started, and counts once it is signed.
    expect(await assessment.assessmentSource(intake.agency.id, { episodeId: episode.id })).toMatchObject({ source: 'plan', carried: true, forms: [] });
    expect((await careplans.getCarePlan(manager, String(early.plan.id))).problems.join(' ')).not.toMatch(/assessment first|own assessment form/);
    const own = (await clinicalForms.startResponse(manager, { formKey: 'ecm_comprehensive_assessment', memberId: member.id, episodeId: episode.id })).response;
    expect(await assessment.assessmentSource(intake.agency.id, { episodeId: episode.id })).toMatchObject({ source: 'plan', carried: true });
    await db.query(`update o_form_response set status = 'signed', signed_at = now() where id = $1`, [own.id]);
    expect((await assessment.assessmentSource(intake.agency.id, { episodeId: episode.id })).source).toBe('agency');
    // A case that nobody assessed yet follows the new choice at once.
    const { member: next } = await adultCase(); const fresh = await engine.createRecord(intake, 'episode', { member_id: next.id, program_id: program.id, payer_id: cencal.id, stage: 'enrolled', care_manager_id: intake.user.id }, { system: true, skipHooks: true });
    expect((await assessment.assessmentSource(intake.agency.id, { episodeId: fresh.id })).source).toBe('agency');
    await engine.updateRecord(intake, 'payer', cencal.id, { assessment_source: null }, { system: true });
  });
});
