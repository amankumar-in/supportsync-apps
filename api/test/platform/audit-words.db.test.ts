// Long texts of a change stand apart from the audit trail, sealed, and come back only in the record's own history; a paper says who made it. Every person is fictional.
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { PDFDocument } from '@cantoo/pdf-lib';
import { fixture, type Fixture } from '../compliance/fixture.js';

/* eslint-disable @typescript-eslint/no-explicit-any */
describe.skipIf(!process.env.TEST_DATABASE_URL)('the words of a change', () => {
  let f: Fixture; let words: typeof import('../../src/platform/audit-words.js');
  beforeAll(async () => { f = await fixture(process.env.TEST_DATABASE_URL!); words = await import('../../src/platform/audit-words.js'); }, 180_000);
  afterAll(async () => { await f?.end(); });

  it('stand sealed outside the trail and read again in the history of the record', async () => {
    const n = await f.engine.createRecord(f.worker, 'note', { member_id: f.member, type: 'care_coordination', narrative: 'ZZTEST first words', service_date: '2026-12-01' }, { system: true, skipHooks: true });
    await f.engine.updateRecord(f.worker, 'note', n.id, { narrative: 'ZZTEST second words' });
    const trail = await f.db.query<any>(`select changes from audit_log where agency_id = $1 and record_id = $2 and action = 'update'`, [f.agencyId, n.id]);
    expect(JSON.stringify(trail)).not.toContain('words"'); expect(JSON.stringify(trail)).not.toContain('ZZTEST'); expect(words.isKept(trail[0].changes.narrative.to)).toBe(true);
    const kept = await f.db.query<any>(`select body from audit_words where agency_id = $1 and record_id = $2`, [f.agencyId, n.id]); expect(kept.length).toBeGreaterThanOrEqual(2);
    if (process.env.SENSITIVE_RECORDS_KEY) expect(kept.some((k) => Buffer.from(k.body, 'base64').includes('ZZTEST'))).toBe(false);
    const history = JSON.stringify(await f.engine.recordHistory(f.worker, 'note', n.id)); expect(history).toContain('ZZTEST first words'); expect(history).toContain('ZZTEST second words');
    const back = await words.withWords(f.agencyId, trail); expect(back[0]!.changes.narrative).toMatchObject({ from: 'ZZTEST first words', to: 'ZZTEST second words' });
  });

  it('are told in the trail as changed, never with their pointer', async () => {
    const { changeLines } = await import('../../src/platform/readable.js'); const token = `{{words:${'a'.repeat(64)}}}`;
    const lines = await changeLines(f.officer, [{ object: 'note', changes: { narrative: { from: null, to: token } } }]); expect(JSON.stringify(lines)).toContain('Text added'); expect(JSON.stringify(lines)).not.toContain('words:');
  });

  it('leaves the agency’s own setup readable', async () => {
    const changes = { description: { from: null, to: 'z'.repeat(300) } }; expect(await words.keepWords({ agencyId: f.agencyId, object: 'program', recordId: f.member, changes }, f.db.query)).toEqual(changes);
  });
});

describe('the mark on a paper', () => {
  it('stands at the foot of every page, and a sealed document gets a cover sheet', async () => {
    const { marked, goesAsMade } = await import('../../src/platform/print-marks.js'); const { extractText } = await import('../../src/modules/documents/text.js');
    const pdf = await PDFDocument.create(); pdf.addPage([612, 792]); const made = Buffer.from(await pdf.save()); const line = 'Printed by ZZTEST Person, ZZTEST Agency, Dec 24, 2026, 9:00 AM';
    const foot = await marked(made, line); expect((await PDFDocument.load(foot)).getPageCount()).toBe(1); expect((await extractText(foot, 'application/pdf'))!.text).toContain('Printed by ZZTEST Person');
    const cover = await marked(made, line, true); expect((await PDFDocument.load(cover)).getPageCount()).toBe(2); expect((await extractText(cover, 'application/pdf'))!.text).toContain('Copy of a signed document');
    expect(await marked(Buffer.from('not a pdf'), line)).toEqual(Buffer.from('not a pdf'));
    expect(goesAsMade('/api/plan-forms/1/pdf')).toBe(true); expect(goesAsMade('/api/reports/export')).toBe(false); expect(goesAsMade('/api/o/member/export?x=1')).toBe(false);
  });
});
