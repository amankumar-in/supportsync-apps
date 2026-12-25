// The list of claims a payer has not answered holds only those past its number of days. Runs only against a throwaway database; everybody is fictional.
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { listRecords } from '../../src/platform/engine.js';
import '../../src/modules/billing/positions.js';
import { now } from '../../src/lib/clock.js';
import { billingAgency } from './agency.js';

const url = process.env.TEST_DATABASE_URL;
describe.skipIf(!url)('claims without an answer', () => {
  let t: Awaited<ReturnType<typeof billingAgency>>;
  beforeAll(async () => { t = await billingAgency(url!); }, 240_000);
  afterAll(async () => { await t?.end(); });

  it('leaves out a claim sent today and takes one sent 31 days ago, by the number of days that is asked', async () => {
    const sentAt = async (days: number) => {
      const m = await t.member(); const { line } = await t.signedNote(m.member.id); const { claims } = await t.claims.buildClaims(t.ctx, { lineIds: [line!.id] });
      await t.sql("update o_claim set status = 'submitted', submitted_at = $3 where agency_id = $1 and id = $2", [t.ctx.agency.id, claims[0]!.id, new Date(now().getTime() - days * 86_400_000).toISOString()]); return claims[0]!.id;
    };
    const today = await sentAt(0); const old = await sentAt(31);
    const silent = async (days: string) => (await listRecords(t.ctx, 'claim', { filters: [{ field: 'no_answer', op: 'in', value: [days] }] })).records.map((r) => r.id);
    expect(await silent('30')).toEqual([old]); expect(await silent('45')).toEqual([]); expect(await silent('nonsense')).toEqual([]); expect(await silent('0')).toContain(today);
  });
});
