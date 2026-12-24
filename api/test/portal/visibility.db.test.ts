// The one visibility check behind every door of the member website (PORT-057): the website, notices, invitations and records requests ask it, and each answer is kept with its reason.
// Every person is fictional.
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { fixture, type Fixture } from '../compliance/fixture.js';

describe.skipIf(!process.env.TEST_DATABASE_URL)('one visibility check', () => {
  let f: Fixture; let access: typeof import('../../src/modules/portal/access.js'); let seen: typeof import('../../src/modules/portal/visibility.js'); let send: typeof import('../../src/modules/messaging/send.js');
  const make = (object: string, values: Record<string, unknown>) => f.engine.createRecord(f.officer, object, values, { system: true });
  const member = (more: Record<string, unknown> = {}) => make('member', { first_name: 'Zztest', last_name: `Vis${Math.random().toString(36).slice(2, 8)}`, date_of_birth: '1980-01-01', phone: '8055550171', ...more });
  const helper = (memberId: string, more: Record<string, unknown> = {}) => make('member_contact', { member_id: memberId, first_name: 'Zztest', last_name: 'Helper', relationship: 'friend', phone: '8055550172', email: 'zz.helper@example.test', may_receive_messages: true, may_schedule: true, ...more });
  const kept = (memberId: string) => f.db.query<{ door: string; part: string; allowed: boolean; reason: string; n: number }>(`select door, part, allowed, reason, n from portal_visibility where agency_id = $1 and member_id = $2 order by last_at`, [f.agencyId, memberId]);
  const tell = (helperId: string) => send.sendToPerson({ agencyId: f.agencyId, userId: null, to: { helperId }, channel: 'email', use: 'member_notice', event: 'document', count: 1 });
  beforeAll(async () => { f = await fixture(process.env.TEST_DATABASE_URL!); access = await import('../../src/modules/portal/access.js'); seen = await import('../../src/modules/portal/visibility.js'); send = await import('../../src/modules/messaging/send.js'); }, 180_000);
  afterAll(async () => { await f?.end(); });

  it('gives one answer with a reason, the strictest first', () => {
    const m = { id: 'm', date_of_birth: '1980-01-01', safety_hold: false, is_minor_consent: false }; const c = { id: 'c', member_id: 'm', is_guardian: false, may_discuss: true, may_schedule: true, may_receive_messages: true, may_sign: false, valid_from: null, valid_until: null, revoked_on: null, deleted: false } as import('../../src/modules/portal/access.js').ContactFacts;
    const ask = (mm: object, cc: object | null, item: object = {}, more: object = {}) => access.decideContact(cc ? { ...c, ...cc } : null, { ...m, ...mm }, { scope: 'appointments', ...item } as never, '2026-12-24', more).reason;
    expect(ask({}, {})).toBe('on_file'); expect(ask({ is_minor_consent: true, safety_hold: true }, {})).toBe('minor_consent'); expect(ask({ safety_hold: true }, {})).toBe('safety_hold'); expect(ask({ safety_hold: true }, { outside_safety_hold: true })).toBe('on_file');
    expect(ask({}, null)).toBe('no_grant'); expect(ask({}, { member_id: 'x' })).toBe('not_this_member'); expect(ask({}, {}, { sensitive: true })).toBe('sensitive'); expect(ask({}, {}, { episodeId: 'e', episodeSensitive: true })).toBe('sensitive');
    expect(ask({}, {}, { episodeId: 'e' }, { episodes: ['other'] })).toBe('outside_episode'); expect(ask({}, { may_schedule: false, may_discuss: false, may_receive_messages: false })).toBe('outside_scope'); expect(ask({}, { may_schedule: false, may_discuss: false }, {}, { inPlace: true })).toBe('on_file');
    expect(ask({}, { valid_until: '2026-01-01' })).not.toBe('on_file'); expect(ask({}, { revoked_on: '2026-01-01' })).not.toBe('on_file');
  });

  it('refuses a helper’s notice about a member who consents alone, and keeps the reason', async () => {
    const m = await member({ date_of_birth: '2012-01-01', is_minor_consent: true }); const h = await helper(m.id, { relationship: 'parent', is_guardian: true });
    const answer = await tell(h.id); expect(answer.sent).toBe(false); expect(JSON.stringify(answer)).toMatch(/may not hear of this/);
    expect(await kept(m.id)).toContainEqual(expect.objectContaining({ door: 'notice', allowed: false, reason: 'minor_consent' }));
    // The words of the refusal never leave: nothing is queued.
    expect(await f.db.query(`select 1 from outbox_message where agency_id = $1 and to_address = 'zz.helper@example.test'`, [f.agencyId])).toHaveLength(0);
  });

  it('leaves an invitation of a helper on file to the same check', async () => {
    const m = await member(); const h = await helper(m.id, { may_schedule: false }); const A = f.agencyId;
    expect(await seen.guestRefused(A, [m.id], 'zz.helper@example.test', null)).toMatch(/is not invited/); expect(await seen.guestRefused(A, [m.id], 'someone.else@example.test', null)).toBeNull();
    await f.engine.updateRecord(f.officer, 'member_contact', h.id, { may_schedule: true }, { system: true }); expect(await seen.guestRefused(A, [m.id], 'ZZ.Helper@example.test', null)).toBeNull();
    expect((await kept(m.id)).map((k) => [k.door, k.reason])).toEqual([['guest_link', 'outside_scope'], ['guest_link', 'on_file']]);
  });

  it('counts one line per day and reason, shows them to staff, and to nobody without the member', async () => {
    const m = await member(); const h = await helper(m.id); const A = f.agencyId;
    for (let i = 0; i < 3; i++) await (await seen.helperMay(A, h.id, { scope: 'appointments' }, 'guest_link'))!.keep(); expect(await kept(m.id)).toMatchObject([{ n: 3, allowed: true }]);
    const { runAction } = await import('../../src/platform/actions.js'); const list = (id: string) => runAction(f.officer, 'list_member_website_checks', { member_id: id }); const got = await list(m.id) as { entries: Array<Record<string, unknown>> };
    expect(got.entries[0]).toMatchObject({ person_name: 'Zztest Helper', door: 'Invitation or guest link', why: 'Allowed on the helper’s record', n: 3 });
    await expect(list('00000000-0000-4000-8000-000000000000')).rejects.toThrow();
  });
});
