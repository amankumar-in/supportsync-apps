// The compliance registers end to end with fictional people: a grievance and its appeal, an incident report, and
// records requests for a member, a representative and a third party.
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import type { Ctx } from '../../src/lib/context.js';
import { fixture, type Fixture } from './fixture.js';

const url = process.env.TEST_DATABASE_URL;
describe.skipIf(!url)('compliance registers', () => {
  let f: Fixture; let work: typeof import('../../src/modules/compliance/work.js'); let db: Fixture['db']; let engine: Fixture['engine']; let flow: Fixture['flow']; let requests: typeof import('../../src/modules/compliance/requests.js');
  let STEPS: Fixture['STEPS']; let officer: Ctx; let backup: Ctx; let worker: Ctx; let reviewer: Ctx; let member: string; let agencyId: string; let get: Fixture['get']; let steps: Fixture['steps'];

  beforeAll(async () => {
    f = await fixture(url!); ({ db, engine, flow, STEPS, officer, backup, worker, reviewer, member, agencyId, get, steps } = f);
    requests = await import('../../src/modules/compliance/requests.js'); work = await import('../../src/modules/compliance/work.js');
  }, 180_000);
  afterAll(async () => { await f?.end(); });

  it('gives a grievance to someone it is not about, and walks it to an appeal decided by another person', async () => {
    const g = await engine.createRecord(worker, 'grievance', { kind: 'grievance', member_id: member, received_on: '2026-12-22', method: 'phone_call', category: 'staff_conduct', own_words: 'Two visits were missed.', subject_user_id: officer.user.id });
    await expect.poll(async () => (await get('grievance', g.id)).assigned_to).toBe(backup.user.id);
    // The person it is about cannot see it; the task and notice name nothing but the number.
    await expect(engine.getRecord(officer, 'grievance', g.id)).rejects.toThrow();
    const [task] = await db.query<{ subject: string; member_id: string | null }>(`select subject, member_id from o_task where agency_id = $1 and source_key = $2`, [agencyId, `grievance:${g.id}:acknowledge`]);
    expect(task).toMatchObject({ subject: 'Tell the member that the grievance arrived', member_id: null });
    await steps(backup, 'grievance', g.id, 'acknowledge', { acknowledged_on: '2026-12-22', ack_method: 'mail', ack_letter: 'yes', letter: 'Dear Zztest, we received it.', letter_delivery: 'pickup', letter_on: '2026-12-22' });
    const [letter] = await db.query<{ member_id: string | null }>(`select d.member_id from o_document d join doc_link l on l.document_id = d.id where l.object = 'grievance' and l.record_id = $1`, [g.id]);
    expect(letter!.member_id).toBeNull();
    await expect(steps(backup, 'grievance', g.id, 'close')).rejects.toThrow(/not open/);
    await steps(backup, 'grievance', g.id, 'findings', { findings: 'Confirmed.' });
    await steps(backup, 'grievance', g.id, 'resolve', { outcome: 'substantiated', resolution: 'New schedule.' });
    await steps(backup, 'grievance', g.id, 'letter', { letter: 'Dear Zztest, result.', letter_delivery: 'pickup', letter_on: '2026-12-22' });
    const closed = await steps(backup, 'grievance', g.id, 'close');
    expect(closed.status).toBe('closed');
    await expect(engine.updateRecord(backup, 'grievance', g.id, { own_words: 'changed' })).rejects.toThrow(/closed/);
    const ran = await flow.runStep(backup, 'grievance', STEPS.grievance, g.id, 'appeal', { received_on: '2026-12-22', method: 'phone_call', own_words: 'I do not agree.' });
    const appealId = ran.go!.split('/').pop()!;
    const appeal = await get('grievance', appealId);
    expect(appeal).toMatchObject({ kind: 'appeal', original_id: g.id, appeal_level: 1 });
    await steps(backup, 'grievance', appealId, 'acknowledge', { acknowledged_on: '2026-12-22', ack_method: 'mail', ack_letter: 'no' }); await steps(backup, 'grievance', appealId, 'findings', { findings: 'x' });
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
    await steps(officer, 'incident_report', r.id, 'outside_done', { outside_agency: 'ZZTEST Plan', outside_reported_at: '2026-12-22T17:30:00Z', method: 'phone', outside_reference: 'ZZ-1' });
    expect((await steps(officer, 'incident_report', r.id, 'close', { compliance_note: 'Reviewed.' })).status).toBe('closed');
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
    await expect(steps(officer, 'records_request', r.id, 'packet')).rejects.toThrow(/not open/);
    await expect(requests.decideItem(reviewer, r.id, contact.id, { action: 'withhold', reason: 'Reason', ground: 'other_person' })).rejects.toThrow(/No professional license/);
    await f.db.query(`insert into o_staff_credential (agency_id, subject, user_id, type, name, identifier, expiry_date, license_type, license_standing, verification_status) values ($1, 'staff', $2, 'professional_license', 'ZZTEST license', 'ZZ-100', '2027-12-01', 'physician', 'licensed', 'verified')`, [f.agencyId, reviewer.user.id]);
    await requests.decideItem(reviewer, r.id, contact.id, { action: 'withhold', reason: 'Reason', ground: 'other_person' });
    const built = await steps(officer, 'records_request', r.id, 'packet');
    expect(built).toMatchObject({ status: 'ready', some_withheld: true });
    const doc = await get('document', String(built.packet_id));
    const { readBlob } = await import('../../src/modules/documents/storage.js'); const { PDFDocument, PDFName } = await import('pdf-lib');
    const pdf = await PDFDocument.load(await readBlob(agencyId, String(doc.sha256)));
    expect(pdf.getPageCount()).toBe(items.length); // the contents page and one page for each record but the withheld one
    expect(pdf.catalog.get(PDFName.of('Outlines'))).toBeTruthy();
    const done = await steps(officer, 'records_request', r.id, 'release', { delivery: 'pickup', released_on: '2026-12-22', fee: 5, letter: 'Dear Zztest Hale,\n\nSome records are not included.' }); // a fee is not asked for, and none is taken
    expect(done).toMatchObject({ status: 'completed', fee: 0, late: false, member_note: 'Some records were not included. You can ask why and ask for a review.' });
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
    const { reportConcern } = await import('../../src/modules/compliance/privacy.js'); await reportConcern(worker, { category: 'other', what_happened: 'A door was left open.' });
    const total = async (ctx: Ctx, object: string) => { const r = await runReport({ ...ctx, can: (p: string) => ctx.can(p) || p.endsWith('.view') } as Ctx, normalizeDefinition({ object, rows: [], measures: [{ id: 'count', fn: 'count' }] } as never), { details: false }); return r.rows.find((x) => x.total)!.cells.total!.v[0]; };
    const [all] = await db.query<{ n: number; mine: number }>(`select count(*)::int as n, count(*) filter (where subject_user_id is distinct from $2)::int as mine from o_grievance where agency_id = $1 and deleted_at is null`, [agencyId, officer.user.id]);
    expect(all!.n).toBeGreaterThan(all!.mine);
    expect(await total(officer, 'grievance')).toBe(all!.mine);
    expect(await total(reviewer, 'grievance') ?? 0).toBe(0);
    expect(await total(worker, 'privacy_incident')).toBe(1);
  });

  it('keeps records under a legal hold, and sends an overdue item to the supervisor once', async () => {
    const { placeHold } = await import('../../src/modules/compliance/program.js');
    const other = (await engine.createRecord(officer, 'member', { first_name: 'Zztest', last_name: 'Held', date_of_birth: '1990-01-01' }, { system: true })).id;
    const hold = await placeHold(officer, { matter: 'ZZTEST matter', scope: 'member', ordered_by: 'ZZTEST Counsel', member_id: other, reason: 'Lawsuit' });
    await expect(engine.deleteRecord(backup, 'member', other)).rejects.toThrow(/legal hold LH-/);
    await steps(officer, 'legal_hold', hold.id, 'release', { reason: 'Settled' }); await engine.deleteRecord(officer, 'member', other, { system: true });
    await db.query(`update o_staff_profile set supervisor_id = $3 where agency_id = $1 and user_id = $2`, [agencyId, officer.user.id, backup.user.id]);
    f.setNow('2027-01-20T18:00:00Z');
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
    await expect(packet(['general_medical'])).rejects.toThrow(/packet includes Mental health/i); await expect(packet(['general_medical', 'mental_health'])).rejects.toThrow(/does not cover Mental health/i);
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
