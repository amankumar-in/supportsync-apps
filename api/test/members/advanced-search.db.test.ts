// The member list answers filters on a plan's member number and on the people around the member (MEMB-003).
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import type { Ctx } from '../../src/lib/context.js';
import { setupAgency, url } from '../setup/people.js';

describe.skipIf(!url)('advanced member search', () => {
  let s: Awaited<ReturnType<typeof setupAgency>>; let admin: Ctx;
  beforeAll(async () => { s = await setupAgency('Advanced search'); admin = await s.person('Ada Admin', 'agency_admin'); }, 120_000);
  afterAll(() => s?.db.pool.end());

  it('finds a member by a family member’s name and by the plan’s number', async () => {
    const m = await s.engine.createRecord(admin, 'member', { first_name: 'Nia', last_name: 'Zztestsearch', date_of_birth: '1990-01-01' }, { incomplete: true });
    await s.engine.createRecord(admin, 'member_contact', { member_id: m.id, first_name: 'Omar', last_name: 'Zztesthelper' }, { incomplete: true });
    await s.engine.createRecord(admin, 'coverage', { member_id: m.id, member_number_text: 'ZZ-778899' }, { system: true, incomplete: true });
    const { listRecords } = await import('../../src/platform/engine.js');
    for (const [field, value] of [['family_names', 'Omar Zztesthelper'], ['policy_numbers', '778899']] as const) {
      const found = await listRecords(admin, 'member', { filters: [{ field, op: 'contains', value }], page: 1, pageSize: 10 });
      expect(found.records.map((r) => r.id)).toEqual([m.id]);
    }
  });
});
