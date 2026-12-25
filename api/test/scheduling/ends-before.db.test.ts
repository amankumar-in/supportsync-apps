// A booking says when what it rests on has run out by the day of the visit (R-2961, R-2967).
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import type { Ctx } from '../../src/lib/context.js';
import { setupAgency, url } from '../setup/people.js';

describe.skipIf(!url)('booking past an end', () => {
  let s: Awaited<ReturnType<typeof setupAgency>>; let admin: Ctx;
  beforeAll(async () => { s = await setupAgency('Ends before'); admin = await s.person('Ada Admin', 'agency_admin'); await import('../../src/app.js'); }, 180_000);
  afterAll(() => s?.db.pool.end());

  it('warns about an authorization and a video consent that are over by the day of the visit', async () => {
    const member = (await s.engine.createRecord(admin, 'member', { first_name: 'ZZTEST', last_name: 'Later', date_of_birth: '1990-01-01' }, { incomplete: true })).id;
    const payer = (await s.engine.createRecord(admin, 'payer', { name: 'ZZTEST Plan', payer_id: 'ZZ001', type: 'medi_cal_mcp' }, { system: true })).id;
    const day = (n: number) => new Date(Date.now() + n * 86_400_000).toISOString().slice(0, 10);
    await s.engine.createRecord(admin, 'authorization', { member_id: member, payer_id: payer, status: 'approved', start_date: day(-30), end_date: day(10) }, { system: true });
    const consent = await s.engine.createRecord(admin, 'consent', { member_id: member, type: 'telehealth_video', signed_on: day(-30) }, { system: true, skipHooks: true, incomplete: true });
    await s.db.query(`update o_consent set expires_on = $2, status = 'active' where id = $1`, [consent.id, day(10)]);
    const { conflictsFor } = await import('../../src/modules/scheduling/events.js');
    const at = async (n: number) => (await conflictsFor(admin, [{ kind: 'appointment', start: new Date(`${day(n)}T18:00:00Z`), end: new Date(`${day(n)}T19:00:00Z`), staff_ids: [admin.user.id], resource_ids: [], member_ids: [member], location_type: 'telehealth' }])).filter((w) => w.code === 'member_record').map((w) => w.message).join(' ');
    expect(await at(5)).not.toMatch(/authorization|consent/);
    expect(await at(20)).toMatch(/authorization of .* ends on .*no renewal/);
    expect(await at(20)).toMatch(/consent of .* to visits by video ends before this day/);
  });
});
