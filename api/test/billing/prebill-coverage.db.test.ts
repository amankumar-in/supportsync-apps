// Charges waiting for a coverage check, asked from a database: everyone sees only the charges they may open, each with its member and payer.
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { setupAgency, url } from '../setup/people.js';

describe.skipIf(!url)('charges waiting for a coverage check, from the database', () => {
  let a: Awaited<ReturnType<typeof setupAgency>>; type Who = Awaited<ReturnType<typeof a.person>>; let all: Who; let part: Who; let own = ''; let other = '';
  beforeAll(async () => {
    a = await setupAgency('Waiting Charges'); await import('../../src/modules/billing/prebill-coverage.js');
    // A biller for their own members only.
    const [role] = await a.db.query<{ id: string }>(`insert into role (agency_id, key, name, record_access, permissions) select agency_id, 'part_biller', 'Part Biller', 'own', permissions from role where id = $1 returning id`, [a.agency.roles.billing_specialist]);
    a.agency.roles.part_biller = role!.id; all = await a.person('Bo Tran', 'billing_specialist'); part = await a.person('Pat Vale', 'part_biller');
    const sys = await (await import('../../src/modules/workflow/store.js')).systemCtx(a.agency.id); const make = async (object: string, data: Record<string, unknown>) => (await a.engine.createRecord(sys, object, data, { system: true, skipHooks: true })).id as string;
    const payer = await make('payer', { name: 'ZZTEST Harbor Plan', type: 'medi_cal_mcp' }); const member = (last_name: string, care_manager_id: string) => make('member', { first_name: 'ZZTEST', last_name, date_of_birth: '1980-01-15', status: 'active', care_manager_id, owner_id: care_manager_id });
    own = await member('Ownwell', part.user.id); other = await member('Elsewhere', all.user.id);
    const charge = (member_id: string, owner_id: string, service_date: string, more: Record<string, unknown> = {}) => make('service_line', { member_id, owner_id, payer_id: payer, service_date, service_code: '98960', units: 1, status: 'held', hold_reasons: ['coverage_not_verified'], ...more });
    // More than one page of the list.
    for (let i = 0; i < 103; i++) await charge(own, part.user.id, i % 2 ? '2026-11-20' : '2026-12-02');
    for (let i = 0; i < 2; i++) await charge(other, all.user.id, '2026-12-05');
    // Held for something else, or no longer held.
    await charge(own, part.user.id, '2026-12-03', { hold_reasons: ['missing_auth'] }); await charge(own, part.user.id, '2026-12-03', { status: 'ready' });
  }, 240_000);
  afterAll(async () => { if (a) await a.db.pool.end(); });

  it('counts them all for a biller of the whole agency, newest first, with names', async () => {
    const seen = await a.act(all, 'count_charges_waiting_for_coverage', {}); expect(seen).toMatchObject({ charges: 105, members: 2 });
    expect(new Set(seen.dates.map((d: any) => d.id)).size).toBe(105); expect(seen.dates.slice(0, 2).map((d: any) => [d.member_id, d.service_date])).toEqual([[other, '2026-12-05'], [other, '2026-12-05']]);
    expect(seen.dates[0].member).toContain('Elsewhere'); expect(new Set(seen.dates.map((d: any) => d.payer))).toEqual(new Set(['ZZTEST Harbor Plan']));
  });
  it('shows a biller with their own members nothing of the others', async () => {
    const seen = await a.act(part, 'count_charges_waiting_for_coverage', {}); expect(seen).toMatchObject({ charges: 103, members: 1 });
    expect(new Set(seen.dates.map((d: any) => d.member_id))).toEqual(new Set([own])); expect(seen.dates.every((d: any) => d.member.includes('Ownwell') && d.payer === 'ZZTEST Harbor Plan')).toBe(true); expect(JSON.stringify(seen)).not.toContain('Elsewhere');
  });
});
