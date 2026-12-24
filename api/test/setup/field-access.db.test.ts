// Who sees and changes a field: access by role with several roles, protected values, standard fields that are hidden, and the rules of a stage. Every person is fictional.
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import type { Ctx } from '../../src/lib/context.js';
import { setupAgency, url } from './people.js';

describe.skipIf(!url)('access to fields and stages', () => {
  let s: Awaited<ReturnType<typeof setupAgency>>; let admin: Ctx; let manager: Ctx; let run: (ctx: Ctx, name: string, input: object) => Promise<any>;
  const words = (p: Promise<unknown>) => p.then(() => 'saved', (e: Error) => e.message);
  const add = (label: string, type: string, settings: object) => run(admin, 'add_record_field', { object: 'organization', label, type, settings });
  const keyOf = async (label: string) => (await run(admin, 'get_record_fields', { object: 'organization' })).fields.find((f: any) => f.label === label);
  beforeAll(async () => {
    s = await setupAgency('Field access'); admin = await s.person('Ada Admin', 'agency_admin'); manager = await s.person('Mia Manager', 'care_manager');
    run = (ctx, name, input) => s.act(ctx, name, input);
  }, 120_000);
  afterAll(() => s?.db.pool.end());

  it('covers a masked value everywhere and never writes the dots back', async () => {
    await add('Vault code', 'text', { display: 'masked' }); const f = await keyOf('Vault code'); const o = await s.engine.createRecord(admin, 'organization', { name: 'ZZTEST Vault', [f.key]: 'AB-12345678' });
    const seen = await s.engine.getRecord(admin, 'organization', o.id); expect(seen[f.key]).toBe('•••• 5678'); expect(seen._masked).toContain(f.key);
    await s.engine.updateRecord(admin, 'organization', o.id, { [f.key]: '•••• 5678', name: 'ZZTEST Vault 2' }); expect((await s.engine.getRecord(admin, 'organization', o.id, { shown: f.key }))[f.key]).toBe('AB-12345678');
    expect(await words(s.engine.listRecords(admin, 'organization', { filters: [{ field: f.key, op: 'contains', value: 'AB' }] }))).not.toBe('saved');
  });

  it('keeps a protected kind closed to whoever the privacy officer did not approve', async () => {
    const kind = (await run(admin, 'get_record_fields', { object: 'organization' })).kinds[0].value; await add('Protected note', 'text', { kind }); const f = await keyOf('Protected note');
    const o = await s.engine.createRecord(admin, 'organization', { name: 'ZZTEST Kind' });
    // Whoever hears it first may write it down; from then on only approved people read or change it.
    await s.db.query(`update o_organization set custom = custom || jsonb_build_object($2::text, 'secret words') where id = $1`, [o.id, f.key]); expect(await words(s.engine.updateRecord(manager, 'organization', o.id, { [f.key]: 'other words' }))).not.toBe('saved');
    for (const who of [admin, manager]) expect(JSON.stringify(await s.engine.getRecord(who, 'organization', o.id))).not.toContain('secret');
  });

  it('hides a standard field from answers, and refuses to hide what care depends on', async () => {
    const change = async (object: string, key: string, access: object) => { const f = (await run(admin, 'get_record_fields', { object })).fields.find((x: any) => x.key === key); return words(run(admin, 'change_record_field', { object, key, label: f.label, shown: true, version: f.version, settings: { ...f.settings, access } })); };
    expect(await change('organization', 'website', { care_manager: 'hidden' })).toBe('saved'); expect(await change('organization', 'phone', { care_manager: 'read' })).toBe('saved');
    const o = await s.engine.createRecord(admin, 'organization', { name: 'ZZTEST Hidden', website: 'https://hidden.example.com' });
    expect(JSON.stringify(await s.engine.getRecord(manager, 'organization', o.id))).not.toContain('hidden.example.com'); expect((await s.engine.getRecord(admin, 'organization', o.id)).website).toBe('https://hidden.example.com');
    expect(JSON.stringify((await s.engine.listRecords(manager, 'organization', {})).records)).not.toContain('hidden.example.com');
    expect(await words(s.engine.updateRecord(manager, 'organization', o.id, { phone: '+18055550111' }))).toMatch(/cannot change|do(es)? not/);
    expect(await change('organization', 'name', { care_manager: 'hidden' })).not.toBe('saved'); expect(await change('allergy', 'allergen', { care_manager: 'hidden' })).not.toBe('saved');
    // A second role that sees the field opens it.
    const both = { ...manager, role: { ...manager.role, held: [{ id: '1', key: 'care_manager', name: 'Care Manager' }, { id: '2', key: 'supervisor', name: 'Supervisor' }] } } as Ctx; expect((await s.engine.getRecord(both, 'organization', o.id)).website).toBe('https://hidden.example.com');
  });

  it('keeps an address in its form and takes scripts out of formatted text', async () => {
    await add('Drop-off address', 'textarea', { display: 'address' }); await add('Notes for visits', 'richtext', {}); const a = await keyOf('Drop-off address'); const r = await keyOf('Notes for visits');
    expect(await words(s.engine.createRecord(admin, 'organization', { name: 'ZZTEST Bad', [a.key]: 'Harbor Way' }))).not.toBe('saved');
    const o = await s.engine.createRecord(admin, 'organization', { name: 'ZZTEST Good', [a.key]: '1 Harbor Way\nSanta Maria, ca 93454', [r.key]: '<p>Ring <b>twice</b><script>alert(1)</script></p>' });
    expect(o[a.key]).toBe('1 Harbor Way\nSanta Maria, CA 93454'); expect(String(o[r.key])).toContain('<b>twice</b>'); expect(String(o[r.key])).not.toContain('script');
  });

  it('follows the stages a stage leads to, and moves its records before it goes', async () => {
    const get = () => run(admin, 'get_picklist', { key: 'opportunity_stage' }); let d = await get(); const open = d.options.filter((o: any) => !o.closed && o.active !== false).map((o: any) => o.value) as string[]; const [first, second, third] = open as [string, string, string];
    await run(admin, 'change_picklist_value', { key: 'opportunity_stage', value: first, version: d.version, moves_to: [second] }); const o = await s.engine.createRecord(admin, 'opportunity', { name: 'ZZTEST Deal', stage: first });
    expect(await words(s.engine.updateRecord(admin, 'opportunity', o.id, { stage: third }))).toMatch(/moves only to/); d = await get(); expect(d.standing[first]).toBe(1);
    expect(await words(run(admin, 'change_picklist_value', { key: 'opportunity_stage', value: first, version: d.version, active: false }))).toMatch(/Move it to another stage/);
    expect(await run(admin, 'move_stage_records', { key: 'opportunity_stage', from: first, to: third })).toMatchObject({ moved: 1, left: 0 });
    const { movesOf } = await import('../../src/platform/stage-moves.js'); expect((await movesOf(s.agency.id, 'opportunity', String(o.id))).length).toBe(1);
    expect(await words(run(admin, 'change_picklist_value', { key: 'episode_stage', value: (await run(admin, 'get_picklist', { key: 'episode_stage' })).options[0].value, version: 0, label: 'Incoming' }))).toBe('saved');
  });
});
