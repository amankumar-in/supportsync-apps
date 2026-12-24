// The audit trail holds no long free text (MEMB-232): it says the field changed; the record's own history still shows the words.
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import type { Ctx } from '../../src/lib/context.js';
import { setupAgency, url } from '../setup/people.js';

describe.skipIf(!url)('long free text and the audit trail', () => {
  let s: Awaited<ReturnType<typeof setupAgency>>; let admin: Ctx;
  beforeAll(async () => { s = await setupAgency('Change words'); admin = await s.person('Ada Admin', 'agency_admin'); }, 120_000);
  afterAll(() => s?.db.pool.end());

  it('keeps the words out of the trail and in the history of the record', async () => {
    const { key } = (await s.act(admin, 'add_record_field', { object: 'organization', label: 'Visit story', type: 'textarea', settings: {} })) as { key: string };
    const org = await s.engine.createRecord(admin, 'organization', { name: 'ZZTEST Clinic', [key]: 'ZZTEST first words' });
    await s.engine.updateRecord(admin, 'organization', org.id, { [key]: 'ZZTEST second words', phone: '(805) 555-0100' });
    const [line] = await s.db.query<{ changes: unknown }>(`select changes from audit_log where agency_id = $1 and record_id = $2 and action = 'update'`, [s.agency.id, org.id]);
    expect(JSON.stringify(line!.changes)).not.toMatch(/first words|second words/); expect(line!.changes).toMatchObject({ [key]: { from: '(text)', to: '(text)' }, phone: { to: '+18055550100' } });
    const history = await s.engine.recordHistory(admin, 'organization', org.id);
    expect(JSON.stringify(history)).toMatch(/ZZTEST first words/); expect(JSON.stringify(history)).toMatch(/ZZTEST second words/);
  });
});
