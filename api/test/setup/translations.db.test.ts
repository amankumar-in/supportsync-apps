// The agency's own words in other languages (CUST-067): what needs a translation, English until there is one, and again after the English changed; letters and the member website read them.
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import type { Ctx } from '../../src/lib/context.js';
import { setupAgency, url } from './people.js';

/* eslint-disable @typescript-eslint/no-explicit-any */
describe.skipIf(!url)('translations of the agency’s own words', () => {
  let at: Awaited<ReturnType<typeof setupAgency>>; let admin: Ctx; let tr: typeof import('../../src/modules/setup/translations.js');
  const list = async (language = 'spanish') => (await at.act(admin, 'list_translations', { language })) as any;
  const line = async (item: string) => (await list()).lines.find((l: any) => l.item === item);
  const values = async (label: string) => { const { query } = await import('../../src/db/client.js'); const { picklistOptions, invalidateAgencySetup } = await import('../../src/platform/engine.js'); const options = (await picklistOptions(at.agency.id, 'relationship')).map((o) => (o.value === 'friend' ? { ...o, label } : o));
    await query(`insert into picklist_override (agency_id, key, options) values ($1, 'relationship', $2) on conflict (agency_id, key) do update set options = excluded.options`, [at.agency.id, JSON.stringify(options)]); invalidateAgencySetup(at.agency.id); };
  const FRIEND = 'value:relationship:friend';
  beforeAll(async () => { at = await setupAgency('Words'); tr = await import('../../src/modules/setup/translations.js'); await import('../../src/routes/setup.js'); await (await import('../../src/platform/ddl.js')).syncObjectTables(); admin = await at.person('Avery Admin', 'agency_admin'); await values('Close friend'); });
  afterAll(async () => { await at.db.pool.end(); });
  const friend = async (language = 'spanish') => (await tr.optionsIn(at.agency.id, 'relationship', language)).find((o) => o.value === 'friend')!;

  it('lists what the agency renamed, shows English until it is translated, and asks again after a change', async () => {
    expect(await line(FRIEND)).toMatchObject({ english: 'Close friend', state: 'missing', members: true }); expect(await line('value:relationship:parent')).toBeUndefined(); expect((await friend()).label).toBe('Close friend');
    await at.act(admin, 'save_translations', { language: 'spanish', texts: { [FRIEND]: 'Amistad cercana' } }); expect(await friend()).toMatchObject({ label: 'Amistad cercana', own: true }); expect((await friend('english')).label).toBe('Close friend'); expect((await line(FRIEND)).state).toBe('done');
    await values('Trusted friend'); expect((await friend()).label).toBe('Trusted friend'); expect(await line(FRIEND)).toMatchObject({ state: 'changed', was: 'Close friend', text: 'Amistad cercana' });
    await at.act(admin, 'save_translations', { language: 'spanish', texts: { [FRIEND]: 'Amistad cercana' } }); expect((await friend()).label).toBe('Amistad cercana');
    const { entries } = (await at.act(admin, 'list_setup_changes', { kind: 'translation' })) as any; expect(JSON.stringify(entries)).toMatch(/Trusted friend/);
  });
  it('prints the translated value in a letter of that language, while its conditions compare with the English one', async () => {
    const { renderTemplate } = await import('../../src/modules/documents/template.js'); const data = { contact: { relationship: 'Trusted friend', relationship__said: 'Amistad cercana' } };
    expect(renderTemplate('{{contact.relationship}}{{#if contact.relationship == "Trusted friend"}} sí{{/if}}', data, '2026-01-02').text).toBe('Amistad cercana sí'); expect(await tr.languageKey(at.agency.id, 'Spanish')).toBe('spanish'); expect(await tr.languageKey(at.agency.id, null)).toBe('english');
  });
  it('adds and removes a language, and refuses who may not change the setup', async () => {
    const other = (await list()).choices[0].value; await expect(at.act(admin, 'save_translations', { language: other, texts: { [FRIEND]: 'x' } })).rejects.toThrow(/Add this language first/);
    await at.act(admin, 'choose_translation_language', { language: other, on: true }); expect((await list(other)).language).toBe(other); await at.act(admin, 'choose_translation_language', { language: other, on: false }); expect((await list()).languages.map((l: any) => l.value)).toEqual(['spanish']);
    const worker = await at.person('Casey Worker', 'care_manager'); await expect(at.act(worker, 'save_translations', { language: 'spanish', texts: { [FRIEND]: 'x' } })).rejects.toThrow();
  });
});
