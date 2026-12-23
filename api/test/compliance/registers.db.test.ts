// The compliance registers end to end with fictional people: a grievance and its appeal, an incident report, a breach, and
// records requests for a member, a representative and a third party.
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import type { Ctx } from '../../src/lib/context.js';
import type { Step, Register } from '../../src/modules/compliance/flow.js';

const url = process.env.TEST_DATABASE_URL;
describe.skipIf(!url)('compliance registers', () => {
  let db: typeof import('../../src/db/client.js'); let engine: typeof import('../../src/platform/engine.js'); let clock: typeof import('../../src/lib/clock.js');
  let flow: typeof import('../../src/modules/compliance/flow.js'); let settings: typeof import('../../src/modules/compliance/settings.js');
  let requests: typeof import('../../src/modules/compliance/requests.js'); let incidents: typeof import('../../src/modules/compliance/incidents.js'); let affected: typeof import('../../src/modules/compliance/affected.js'); let work: typeof import('../../src/modules/compliance/work.js');
  let STEPS: Record<Register, Step[]>;
  let officer: Ctx; let backup: Ctx; let worker: Ctx; let reviewer: Ctx; let member: string; let agencyId: string;
  const steps = async (ctx: Ctx, object: Register, id: string, key: string, input: Record<string, unknown> = {}) => (await flow.runStep(ctx, object, STEPS[object], id, key, input)).record;
  const get = (object: string, id: string) => engine.getRecord(officer, object, id, { system: true });

  beforeAll(async () => {
    Object.assign(process.env, { DATABASE_URL: url, BETTER_AUTH_SECRET: 'test-only-secret-0123456789-0123456789', BETTER_AUTH_URL: 'http://localhost:3100', NODE_ENV: 'test', DISABLE_JOBS: 'true' });
    await import('../../src/objects/index.js');
    db = await import('../../src/db/client.js'); engine = await import('../../src/platform/engine.js'); clock = await import('../../src/lib/clock.js');
    await import('../../src/modules/compliance/store.js'); await import('../../src/modules/portal/tables.js');
    flow = await import('../../src/modules/compliance/flow.js'); settings = await import('../../src/modules/compliance/settings.js'); requests = await import('../../src/modules/compliance/requests.js'); incidents = await import('../../src/modules/compliance/incidents.js'); affected = await import('../../src/modules/compliance/affected.js'); work = await import('../../src/modules/compliance/work.js');
    const { grievanceSteps } = await import('../../src/modules/compliance/grievances.js'); const { actionSteps } = await import('../../src/modules/compliance/program.js');
    STEPS = { grievance: grievanceSteps, incident_report: incidents.incidentSteps, privacy_incident: incidents.privacySteps, records_request: requests.requestSteps, corrective_action: actionSteps };
    await (await import('../../src/db/migrate.js')).runMigrations(); await (await import('../../src/platform/ddl.js')).syncObjectTables();
    const { buildApp } = await import('../../src/app.js'); await buildApp({ logger: false });
    const { createAgency, addUserToAgency } = await import('../../src/lib/agencies.js');
    const slug = `zztest-comp-${Date.now()}`; const agency = await createAgency({ name: 'ZZTEST Compliance Agency', slug, timezone: 'America/Los_Angeles' }); agencyId = agency.id;
    const [row] = await db.query<Ctx['agency']>(`select * from agency where id = $1`, [agency.id]);
    const person = async (name: string, role: string): Promise<Ctx> => {
      const email = `${name.toLowerCase()}@${slug}.test`; const id = await addUserToAgency({ agencyId, roleId: agency.roles[role]!, name: `Zztest ${name}`, email, password: 'violet-Harbor-lamp-1!' });
      const [m] = await db.query<{ id: string }>(`select id from membership where agency_id = $1 and user_id = $2`, [agencyId, id]);
      const [r] = await db.query<{ id: string; key: string; name: string; record_access: 'all' | 'team' | 'own'; permissions: string[] }>(`select * from role where id = $1`, [agency.roles[role]]);
      const permissions = new Set(r!.permissions);
      return { user: { id, name: `Zztest ${name}`, email }, agency: row!, membership: { id: m!.id, role_id: r!.id, team_id: null, title: null, credentials: null, preferences: {} }, role: r!, permissions, can: (p: string) => permissions.has('*') || permissions.has(p), ip: 'test', userAgent: 'test' } as unknown as Ctx;
    };
    officer = await person('Officer', 'privacy_officer'); backup = await person('Backup', 'agency_admin'); worker = await person('Worker', 'care_manager'); reviewer = await person('Clinician', 'clinician');
    clock.setClockOffset(new Date('2026-12-22T18:00:00Z').getTime() - Date.now());
    await settings.saveSettings(officer, { privacy_officer_id: officer.user.id, backup_officer_id: backup.user.id });
    member = (await engine.createRecord(officer, 'member', { first_name: 'Zztest', last_name: 'Hale', date_of_birth: '1970-01-01' }, { system: true })).id;
  }, 180_000);
  afterAll(async () => { clock?.setClockOffset(0); if (agencyId) await db.query(`delete from agency where id = $1`, [agencyId]).catch(() => undefined); await db?.pool.end(); });

  it('gives a grievance to someone it is not about, and walks it to an appeal decided by another person', async () => {
    const g = await engine.createRecord(worker, 'grievance', { kind: 'grievance', member_id: member, received_on: '2026-12-22', method: 'phone_call', category: 'staff_conduct', own_words: 'Two visits were missed.', subject_user_id: officer.user.id });
    await expect.poll(async () => (await get('grievance', g.id)).assigned_to).toBe(backup.user.id);
    // The person it is about cannot see it; the task and notice name nothing but the number.
    await expect(engine.getRecord(officer, 'grievance', g.id)).rejects.toThrow();
    const [task] = await db.query<{ subject: string; member_id: string | null }>(`select subject, member_id from o_task where agency_id = $1 and source_key = $2`, [agencyId, `grievance:${g.id}:acknowledge`]);
    expect(task).toMatchObject({ subject: `Acknowledge grievance ${g.number}`, member_id: null });
    await steps(backup, 'grievance', g.id, 'acknowledge', { acknowledged_on: '2026-12-22', ack_method: 'mail', letter: 'Dear Zztest, we received it.' });
    const [letter] = await db.query<{ member_id: string | null }>(`select d.member_id from o_document d join doc_link l on l.document_id = d.id where l.object = 'grievance' and l.record_id = $1`, [g.id]);
    expect(letter!.member_id).toBeNull();
    await expect(steps(backup, 'grievance', g.id, 'close')).rejects.toThrow(/not open/);
    await steps(backup, 'grievance', g.id, 'findings', { findings: 'Confirmed.' });
    await steps(backup, 'grievance', g.id, 'resolve', { outcome: 'substantiated', resolution: 'New schedule.' });
    await steps(backup, 'grievance', g.id, 'letter', { notified_on: '2026-12-22', notified_method: 'mail', letter: 'Dear Zztest, result.' });
    const closed = await steps(backup, 'grievance', g.id, 'close');
    expect(closed.status).toBe('closed');
    await expect(engine.updateRecord(backup, 'grievance', g.id, { own_words: 'changed' })).rejects.toThrow(/closed/);
    const ran = await flow.runStep(backup, 'grievance', STEPS.grievance, g.id, 'appeal', { received_on: '2026-12-22', method: 'phone_call', own_words: 'I do not agree.' });
    const appealId = ran.go!.split('/').pop()!;
    const appeal = await get('grievance', appealId);
    expect(appeal).toMatchObject({ kind: 'appeal', original_id: g.id, appeal_level: 1 });
    await steps(backup, 'grievance', appealId, 'acknowledge', { acknowledged_on: '2026-12-22', ack_method: 'mail' }); await steps(backup, 'grievance', appealId, 'findings', { findings: 'x' });
    await expect(steps(backup, 'grievance', appealId, 'resolve', { outcome: 'upheld', resolution: 'x' })).rejects.toThrow(/cannot decide its appeal/);
  });

  it('locks a submitted incident report, sends it through review, and never lets the reporter close it', async () => {
    const r = await engine.createRecord(worker, 'incident_report', { member_id: member, type: 'fall_or_injury', severity: 'moderate', occurred_at: '2026-12-22T17:00:00Z', place: 'community', description: 'The member slipped.', immediate_action: 'First aid.' });
    await steps(worker, 'incident_report', r.id, 'submit');
    await expect(engine.updateRecord(worker, 'incident_report', r.id, { description: 'x' })).rejects.toThrow(/addendum/);
    await steps(worker, 'incident_report', r.id, 'addendum', { text: 'The member saw a doctor.' });
    await expect(steps(officer, 'incident_report', r.id, 'close', { compliance_note: 'x' })).rejects.toThrow(/not open/);
    const decided = await steps(officer, 'incident_report', r.id, 'outside', { mandated_report: 'no', outside_report: 'yes', outside_agency: 'ZZTEST Plan' });
    expect(decided.outside_report).toBe('yes');
    await expect(steps(officer, 'incident_report', r.id, 'close', { compliance_note: 'x' })).rejects.toThrow(/not open/);
    await steps(officer, 'incident_report', r.id, 'outside_done', { outside_agency: 'ZZTEST Plan', outside_reported_at: '2026-12-22T17:30:00Z', outside_reference: 'ZZ-1' });
    expect((await steps(officer, 'incident_report', r.id, 'close', { compliance_note: 'Reviewed.' })).status).toBe('closed');
  });

  it('takes a report from anyone, and closes a breach only when every notice is sent', async () => {
    await expect(incidents.reportConcern(worker, { category: 'sent_to_the_wrong_person', what_happened: 'Letter for 12345678A' })).rejects.toThrow(/Medi-Cal number/);
    const { number } = await incidents.reportConcern(worker, { category: 'sent_to_the_wrong_person', what_happened: 'A letter went to the wrong address.' });
    const [row] = await db.query<{ id: string }>(`select id from o_privacy_incident where agency_id = $1 and number = $2`, [agencyId, number]); const id = row!.id;
    await expect.poll(async () => (await get('privacy_incident', id)).triage_due).toBeTruthy();
    // Reported 10 am; four working hours later is 2 pm the same day.
    expect(new Date(String((await get('privacy_incident', id)).triage_due)).toISOString()).toBe('2026-12-22T22:00:00.000Z');
    await expect(steps(officer, 'privacy_incident', id, 'triage', { severity: '2', category: 'sent_to_the_wrong_person', phi_involved: 'yes' })).rejects.toThrow(/Discovery date/);
    expect((await steps(officer, 'privacy_incident', id, 'triage', { severity: '2', category: 'sent_to_the_wrong_person', phi_involved: 'yes', discovered_on: '2026-12-21' })).notice_due).toBe('2027-02-19');
    await steps(officer, 'privacy_incident', id, 'contain', { containment: 'Letter returned.', contained_on: '2026-12-22' });
    const risk = Object.fromEntries(['information', 'recipient', 'acquired', 'mitigation'].flatMap((k) => [[`risk_${k}`, 'x'], [`risk_${k}_level`, 'medium']]));
    await steps(officer, 'privacy_incident', id, 'assess', risk);
    await expect(steps(officer, 'privacy_incident', id, 'decide', { decision: 'breach', decision_reason: 'x' })).rejects.toThrow(/members affected/);
    await affected.addAffected(officer, id, [member], 'chosen');
    await steps(officer, 'privacy_incident', id, 'decide', { decision: 'breach', decision_reason: 'Opened by the recipient.' });
    await expect(steps(officer, 'privacy_incident', id, 'close')).rejects.toThrow(/member notices \(1\), notice to Federal regulator \(HHS\), post-incident review/);
    const [a] = await affected.affectedOf(officer, id);
    await expect(incidents.sendMemberNotice(officer, id, a!.id, { method: 'mail', sent_on: '2026-12-22', letter: incidents.noticeDraft(officer, await get('privacy_incident', id), a!.name) })).rejects.toThrow(/square brackets/);
    await incidents.sendMemberNotice(officer, id, a!.id, { method: 'mail', sent_on: '2026-12-22', letter: 'Dear Zztest, what happened.' });
    await steps(officer, 'privacy_incident', id, 'outside', { to: 'hhs', sent_on: '2026-12-22' });
    await steps(officer, 'privacy_incident', id, 'review', { root_cause: 'x', lessons: 'y' });
    expect((await steps(officer, 'privacy_incident', id, 'close')).stage).toBe('closed');
    expect(await work.breachLog(officer, 2026)).toHaveLength(1);
  });

  it('gathers, withholds through a licensed reviewer, builds one packet and releases it with a disclosure', async () => {
    await engine.createRecord(officer, 'allergy', { member_id: member, substance: 'Penicillin', allergen: 'Penicillin', name: 'Penicillin' }, { system: true }).catch(() => undefined);
    await engine.createRecord(officer, 'member_contact', { member_id: member, first_name: 'Zztest', last_name: 'Friend', relationship: 'friend' }, { system: true }).catch(() => undefined);
    const r = await engine.createRecord(officer, 'records_request', { member_id: member, kind: 'copies', requester: 'member', received_on: '2026-12-22', method: 'phone_call', for_benefits: true });
    await expect.poll(async () => (await get('records_request', r.id)).due_on).toBe('2027-01-06');
    await steps(officer, 'records_request', r.id, 'gather');
    const items = await requests.requestExtras(officer, await get('records_request', r.id)).then((x) => x.items);
    expect(items.length).toBeGreaterThan(0); expect(items.every((i) => i.state === 'included')).toBe(true);
    const contact = items.find((i) => i.object === 'member_contact') ?? items[0]!;
    await expect(requests.decideItem(officer, r.id, contact.id, { action: 'leave_out' })).rejects.toThrow(/whole record/);
    await requests.decideItem(officer, r.id, contact.id, { action: 'ask', reason: 'Names another person', reviewer: reviewer.user.id });
    await expect(steps(officer, 'records_request', r.id, 'packet')).rejects.toThrow(/still has to decide on 1 record/);
    await expect(requests.decideItem(reviewer, r.id, contact.id, { action: 'withhold', reason: 'Ground' })).rejects.toThrow(/License number/);
    await requests.decideItem(reviewer, r.id, contact.id, { action: 'withhold', reason: 'Ground', license: 'ZZ-100' });
    const built = await steps(officer, 'records_request', r.id, 'packet');
    expect(built).toMatchObject({ status: 'ready', some_withheld: true });
    const doc = await get('document', String(built.packet_id));
    const { readBlob } = await import('../../src/modules/documents/storage.js'); const { PDFDocument, PDFName } = await import('pdf-lib');
    const pdf = await PDFDocument.load(await readBlob(agencyId, String(doc.sha256)));
    expect(pdf.getPageCount()).toBe(items.length); // the contents page and one page for each record but the withheld one
    expect(pdf.catalog.get(PDFName.of('Outlines'))).toBeTruthy();
    await expect(steps(officer, 'records_request', r.id, 'release', { delivery: 'pickup', released_on: '2026-12-22', fee: 5 })).rejects.toThrow(/\$0/);
    const done = await steps(officer, 'records_request', r.id, 'release', { delivery: 'pickup', released_on: '2026-12-22', fee: 0 });
    expect(done).toMatchObject({ status: 'completed', late: false, member_note: 'Some records were not included. You can ask why and ask for a review.' });
    expect(await get('disclosure', String(done.disclosure_id))).toMatchObject({ member_id: member, legal_basis: 'member_request', purpose: 'member_request' });
  });

  it('gathers nothing for a representative while a safety hold is on, or for a third party without a legal basis', async () => {
    const held = (await engine.createRecord(officer, 'member', { first_name: 'Zztest', last_name: 'Cruz', date_of_birth: '1990-01-01', safety_hold: true }, { system: true })).id;
    const rep = await engine.createRecord(officer, 'records_request', { member_id: held, kind: 'copies', requester: 'representative', requester_name: 'Zztest Partner', received_on: '2026-12-22', method: 'phone_call' });
    await expect(steps(officer, 'records_request', rep.id, 'gather')).rejects.toThrow(/safety hold/);
    const third = await engine.createRecord(officer, 'records_request', { member_id: member, kind: 'copies', requester: 'third_party', requester_name: 'ZZTEST Law Office', received_on: '2026-12-22', method: 'mail' });
    await expect(steps(officer, 'records_request', third.id, 'gather')).rejects.toThrow(/not open/);
    await steps(officer, 'records_request', third.id, 'basis', { legal_basis: 'ZZTEST subpoena 1' });
    expect((await steps(officer, 'records_request', third.id, 'gather')).status).toBe('gathering');
  });

  it('counts in a report only the rows the reader could open in a list', async () => {
    const { runReport } = await import('../../src/modules/reports/run.js'); const { normalizeDefinition } = await import('../../src/modules/reports/library-parts.js');
    const total = async (ctx: Ctx, object: string) => { const r = await runReport({ ...ctx, can: (p: string) => ctx.can(p) || p.endsWith('.view') } as Ctx, normalizeDefinition({ object, rows: [], measures: [{ id: 'count', fn: 'count' }] } as never), { details: false }); return r.rows.find((x) => x.total)!.cells.total!.v[0]; };
    const [all] = await db.query<{ n: number; mine: number }>(`select count(*)::int as n, count(*) filter (where subject_user_id is distinct from $2)::int as mine from o_grievance where agency_id = $1 and deleted_at is null`, [agencyId, officer.user.id]);
    expect(all!.n).toBeGreaterThan(all!.mine);
    expect(await total(officer, 'grievance')).toBe(all!.mine);
    expect(await total(reviewer, 'grievance') ?? 0).toBe(0);
    expect(await total(worker, 'privacy_incident')).toBe(1);
  });

  it('keeps records under a legal hold, and sends an overdue item to the supervisor once', async () => {
    const { placeHold, releaseHold } = await import('../../src/modules/compliance/program.js');
    const other = (await engine.createRecord(officer, 'member', { first_name: 'Zztest', last_name: 'Held', date_of_birth: '1990-01-01' }, { system: true })).id;
    const hold = await placeHold(officer, { matter: 'ZZTEST matter', member_id: other, reason: 'Lawsuit' });
    await expect(engine.deleteRecord(backup, 'member', other)).rejects.toThrow(/legal hold/);
    await releaseHold(officer, hold.id, 'Settled'); await engine.deleteRecord(officer, 'member', other, { system: true });
    await db.query(`update o_staff_profile set supervisor_id = $3 where agency_id = $1 and user_id = $2`, [agencyId, officer.user.id, backup.user.id]);
    clock.setClockOffset(new Date('2027-01-20T18:00:00Z').getTime() - Date.now());
    const first = await work.complianceUpkeep(agencyId); expect(first.escalated).toBeGreaterThan(0);
    expect((await work.complianceUpkeep(agencyId)).escalated).toBe(0);
    const open = await work.openItems(officer, false); expect(open.length).toBeGreaterThan(0); expect(open[0]!.days_left).toBeLessThan(0);
    expect((await work.complianceReport(officer, '2026-12-01', '2027-01-31')).requests).toEqual(expect.arrayContaining([expect.objectContaining({ kind: 'copies', completed: 1, on_time: 1, withheld: 1 })]));
  });

  it('sends records only to the one the signed release names, and only the kinds of information in it', async () => {
    const who = (await engine.createRecord(officer, 'member', { first_name: 'Zztest', last_name: 'Release', date_of_birth: '1980-01-01' }, { system: true })).id; await engine.createRecord(officer, 'allergy', { member_id: who, allergen: 'Penicillin' }, { system: true });
    const release = (recipient: string | null, categories: string[], more: Record<string, unknown> = {}) => engine.createRecord(officer, 'consent', { member_id: who, type: 'release_of_information', recipient_name: recipient, categories, purpose: 'legal', signed_on: '2026-12-01', expires_on: '2027-06-01', method: 'electronic', signers: ['member'], signer_name: 'Zztest Release', status: 'active', ...more }, { system: true, skipHooks: true });
    const ask = (more: Record<string, unknown> = {}) => engine.createRecord(officer, 'records_request', { member_id: who, kind: 'copies', requester: 'third_party', requester_name: 'ZZTEST Law Office', received_on: '2026-12-22', method: 'mail', ...more });
    const r = await ask(); const basis = (id: string, consent: string) => steps(officer, 'records_request', id, 'basis', { consent_id: consent });
    await expect(basis(r.id, (await release('ZZTEST Other Office', ['general_medical'])).id)).rejects.toThrow(/names ZZTEST Other Office, not ZZTEST Law Office/); await expect(basis(r.id, (await release('ZZTEST Law Office', [])).id)).rejects.toThrow(/which kinds of information/);
    const good = await release('ZZTEST law office', ['general_medical']); await basis(r.id, good.id); await engine.createRecord(officer, 'diagnosis', { member_id: who, code: 'F32.9', description: 'Major depressive disorder', status: 'active' }, { system: true });
    await steps(officer, 'records_request', r.id, 'gather'); const packet = (packet_kinds: string[]) => steps(officer, 'records_request', r.id, 'packet', { packet_kinds });
    await expect(packet(['general_medical'])).rejects.toThrow(/packet holds Mental health/i); await expect(packet(['general_medical', 'mental_health'])).rejects.toThrow(/does not cover Mental health/i);
    const { items } = await requests.requestExtras(officer, await get('records_request', r.id)); for (const i of items.filter((x) => x.object === 'diagnosis')) await requests.decideItem(officer, r.id, i.id, { action: 'leave_out', reason: 'Not on the release' });
    expect(await packet(['general_medical'])).toMatchObject({ status: 'ready', packet_kinds: ['general_medical'] });
    // Taken back while the packet waits: nothing leaves.
    const send = () => steps(officer, 'records_request', r.id, 'release', { delivery: 'pickup', released_on: '2026-12-22', fee: 0 }); await db.query(`update o_consent set revocation_signed_on = '2026-12-10', revocation_received_on = '2026-12-10', revocation_effective_on = '2026-12-10', status = 'revoked' where id = $1`, [good.id]); await expect(send()).rejects.toThrow(/not in force/);
    await db.query(`update o_consent set revocation_signed_on = null, revocation_received_on = null, revocation_effective_on = null, status = 'active' where id = $1`, [good.id]); const done = await send(); expect(await get('disclosure', String(done.disclosure_id))).toMatchObject({ legal_basis: 'release_of_information', consent_id: good.id, categories: ['general_medical'], recipient_name: 'ZZTEST Law Office' });
    // The packet is filed to the request, not to the member. Sending it as a document is checked like every other send about this member.
    const { sendOutside } = await import('../../src/modules/documents/sharing.js'); const packetId = String(done.packet_id); await expect(sendOutside(backup, { documentId: packetId, recipient: 'ZZTEST Third Office', route: 'mail' })).rejects.toThrow(/Purpose/); await expect(sendOutside(backup, { documentId: packetId, recipient: 'ZZTEST Third Office', route: 'mail', purpose: 'legal', categories: ['general_medical'] })).rejects.toThrow(/cannot be shared/);
    // A release that names an organization fits a request from that organization, whatever the name typed.
    const org = await engine.createRecord(officer, 'organization', { name: 'ZZTEST Legal Aid' }, { system: true }); const mine = await release(null, ['general_medical'], { recipient_organization_id: org.id }); await expect(basis((await ask()).id, mine.id)).rejects.toThrow(/Records go only to/); expect((await basis((await ask({ requester_name: 'A. Lawyer', requester_organization_id: org.id })).id, mine.id)).consent_id).toBe(mine.id);
  });
});
