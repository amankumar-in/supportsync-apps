// The words of the search: part of a word, a nickname, a name that sounds the same, a birth date, a phone number and a phrase in quotes. Every person is fictional.
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import type { Ctx } from '../../src/lib/context.js';
import { setupAgency, url } from '../setup/people.js';

describe.skipIf(!url)('the search', () => {
  let s: Awaited<ReturnType<typeof setupAgency>>; let admin: Ctx;
  beforeAll(async () => {
    s = await setupAgency('Search'); admin = await s.person('Ada Admin', 'agency_admin');
    for (const v of [{ first_name: 'ZZTEST Maria Elena', last_name: 'Lopez-Ruiz', date_of_birth: '1961-03-14', phone: '(805) 555-0142' }, { first_name: 'ZZTEST Ben', last_name: 'Okafor', date_of_birth: '1978-11-02' }]) await s.engine.createRecord(admin, 'member', { status: 'active', ...v }, { system: true, skipHooks: true });
  }, 120_000);
  afterAll(() => s?.db.pool.end());
  const find = async (q: string) => (await s.engine.listRecords(admin, 'member', { q, how: 'alike' })).records.map((r) => r.last_name);

  it('finds a person by any part of the name, however it is remembered', async () => {
    for (const q of ['aria', 'Lopez', 'Ruiz', 'ruis', 'elena maria', '03/14/1961', '805-555-0142', '8055550142', '"Maria Elena"']) expect([q, await find(q)]).toEqual([q, ['Lopez-Ruiz']]);
    for (const q of ['Benjamin', 'Okafour', 'okafor ben']) expect([q, await find(q)]).toEqual([q, ['Okafor']]);
    expect(await find('"Elena Maria"')).toEqual([]);
  });
});
