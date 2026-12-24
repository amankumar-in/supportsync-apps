// Calls through the agency's line: who may be rung, and what the phone service may tell us.
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { visitHarness } from './harness.js';

const url = process.env.TEST_DATABASE_URL;
describe.skipIf(!url)('the agency phone line', () => {
  let h: Awaited<ReturnType<typeof visitHarness>>; let phone: typeof import('../../src/modules/visits/phone-line.js'); let day = 3;
  const session = async (member: string) => { const at = `2027-06-0${day++}T17:00:00Z`; h.setNow(at); return (await h.visits.openForEvent(h.ana, await h.book(member, at, 'phone'))).id; };
  const calls = (visit: string) => h.db.query<{ status: string; member_phone: string }>(`select status, member_phone from visit_call where visit_id = $1`, [visit]);
  beforeAll(async () => {
    h = await visitHarness(url!); phone = await import('../../src/modules/visits/phone-line.js');
    await h.db.query(`update agency set settings = jsonb_set(settings, '{visits}', coalesce(settings->'visits', '{}'::jsonb) || $2::jsonb) where id = $1`, [h.ana.agency.id, JSON.stringify({ phoneLine: '(805) 555-0100' })]); await h.fresh(h.admin, h.ana, h.ben);
  }, 180_000);
  afterAll(async () => { await h?.close(); });

  it('dials complete US numbers only', () => {
    expect(phone.dialable('1-805-555-0100')).toBe('+18055550100'); expect(phone.dialable('555-0100')).toBeNull(); expect(phone.dialable('+44 20 7946 0958')).toBeNull(); expect(phone.lineMode(null)).toBe('off');
  });

  it('asks for the member’s consent to phone visits before the first ring', async () => {
    const id = await session(await h.member({}, [])); await expect(phone.placeCall(h.ana, id, { my_phone: '805-555-0199' })).rejects.toMatchObject({ code: 'telehealth_consent' }); expect(await calls(id)).toHaveLength(0);
  });

  it('does not ring a number marked “Do not call”', async () => {
    const id = await session(await h.member({ phone_no_calls: true })); await expect(phone.placeCall(h.ana, id, { my_phone: '805-555-0199' })).rejects.toThrow('Do not call'); expect(await calls(id)).toHaveLength(0);
  });

  it('only simulates outside production, and logs the call without a number', async () => {
    const id = await session(await h.member()); const view = await phone.placeCall(h.ana, id, { my_phone: '805-555-0199' });
    expect(view.simulated).toBe(true); expect(await calls(id)).toEqual([{ status: 'simulated', member_phone: '+18055550142' }]);
    const log = await h.db.query<{ detail: unknown }>(`select detail from visit_log where visit_id = $1 and kind = 'call_placed'`, [id]); expect(JSON.stringify(log)).not.toContain('555');
  });

  it('takes nothing from a caller who cannot sign as the phone service', async () => {
    const reply = await h.app.inject({ method: 'POST', url: '/api/public/visit-call/00000000-0000-4000-8000-000000000000/connect', headers: { 'content-type': 'application/x-www-form-urlencoded', 'x-twilio-signature': 'wrong' }, payload: 'Digits=1' });
    expect(reply.statusCode).toBe(403);
  });
});
