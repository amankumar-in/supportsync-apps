// The one setting for message hours: what two older settings both allowed is carried over once.
import { afterAll, beforeAll, describe, expect, it } from 'vitest';

const url = process.env.TEST_DATABASE_URL;

describe.skipIf(!url)('joining the two settings of message hours', () => {
  let db: typeof import('../../src/db/client.js');
  let settings: typeof import('../../src/modules/messaging/settings.js');
  const ids: string[] = [];

  beforeAll(async () => {
    process.env.DATABASE_URL = url;
    db = await import('../../src/db/client.js');
    settings = await import('../../src/modules/messaging/settings.js');
    await (await import('../../src/db/migrate.js')).runMigrations();
  }, 180_000);
  afterAll(async () => { await db?.pool.end(); });

  const agency = async (value: unknown) => {
    const { createAgency } = await import('../../src/lib/agencies.js');
    const made = await createAgency({ name: 'ZZTEST Hours', slug: `zztest-hours-${ids.length}-${Date.now()}`, timezone: 'America/Los_Angeles' });
    await db.query(`update agency set settings = coalesce(settings, '{}'::jsonb) || $2::jsonb where id = $1`, [made.id, JSON.stringify(value)]);
    ids.push(made.id); return made.id;
  };
  const hours = async (id: string) => {
    const [row] = await db.query<{ settings: Record<string, any> }>(`select settings from agency where id = $1`, [id]);
    return { from: row!.settings.messaging?.quietEnd, to: row!.settings.messaging?.quietStart, old: row!.settings.scheduling?.contact_from ?? row!.settings.scheduling?.contact_to };
  };

  it('keeps only the hours both allowed, or the texting hours where they shared none', async () => {
    const overlap = await agency({ scheduling: { contact_from: '10:00', contact_to: '20:00' }, messaging: { quietStart: '18:00', quietEnd: '08:00' } });
    const apart = await agency({ scheduling: { contact_from: '07:00', contact_to: '09:00' }, messaging: { quietStart: '21:00', quietEnd: '10:00' } });
    const textingWider = await agency({ messaging: { quietStart: '21:00', quietEnd: '08:00' } });
    const noTextingHours = await agency({ messaging: { quietStart: null, quietEnd: null } });
    const untouched = await agency({});
    await db.query(`delete from pc_check where name = 'start:message_hours'`);
    await settings.joinMessageHours();
    expect(await hours(overlap)).toEqual({ from: '10:00', to: '18:00', old: undefined });
    expect(await hours(apart)).toEqual({ from: '10:00', to: '21:00', old: undefined });
    expect(await hours(textingWider)).toEqual({ from: '09:00', to: '19:00', old: undefined });
    expect(await hours(noTextingHours)).toEqual({ from: '09:00', to: '19:00', old: undefined });
    expect((await hours(untouched)).from).toBeUndefined();
    // Once only: after a start that came through, hours that an administrator widens stay, also where the step is asked again.
    await db.query(`insert into pc_check (name, agency_id, ok, at) values ('start:message_hours', null, true, now())`);
    await db.query(`update agency set settings = jsonb_set(settings, '{messaging}', '{"quietStart":"21:00","quietEnd":"07:00"}') where id = $1`, [overlap]);
    await settings.joinMessageHours();
    expect(await hours(overlap)).toMatchObject({ from: '07:00', to: '21:00' });
  });
});
