// Agency profile: every wrong value is named at its field, a color that cannot be read is refused, and the logo, address and footer reach letters, copies and emails.
import { mkdtemp, writeFile } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import path from 'node:path';
import sharp from 'sharp';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import type { Ctx } from '../../src/lib/context.js';
import { setupAgency, url } from './people.js';

describe.skipIf(!url)('agency profile', () => {
  let at: Awaited<ReturnType<typeof setupAgency>>; let admin: Ctx; let worker: Ctx; let logo: { url: string; width: number; height: number };
  const picture = (w: number, h: number) => sharp({ create: { width: w, height: h, channels: 4, background: { r: 14, g: 111, b: 120, alpha: 1 } } }).extend({ top: 20, bottom: 20, left: 20, right: 20, background: { r: 0, g: 0, b: 0, alpha: 0 } }).png().toBuffer();
  const reload = async () => { const [a] = await at.db.query<Ctx['agency']>(`select * from agency where id = $1`, [at.agency.id]); admin = { ...admin, agency: a! }; };
  const save = async (profile: Record<string, unknown>, version?: number) => { await at.act(admin, 'save_agency_profile', { profile, version }); await reload(); };
  const refused = async (profile: Record<string, unknown>) => { try { await at.act(admin, 'save_agency_profile', { profile }); return []; } catch (e) { return ((e as { fields?: Array<{ path: string }> }).fields ?? []).map((f) => f.path); } };
  const wordsOf = async (pdf: Uint8Array) => { const { extractText } = await import('../../src/modules/documents/text.js'); const file = path.join(await mkdtemp(path.join(tmpdir(), 'zz-')), 'a.pdf'); await writeFile(file, pdf); return (await extractText(file, 'application/pdf'))!.text.replace(/\s+/g, ' '); };
  beforeAll(async () => { at = await setupAgency('Profile'); admin = await at.person('Avery Admin', 'agency_admin'); worker = await at.person('Casey Worker', 'care_manager'); const { keepLogo } = await import('../../src/modules/setup/brand.js'); logo = await keepLogo(at.agency.id, await picture(1600, 400)); }, 120_000);
  afterAll(async () => { await at?.db.pool.end(); });

  it('saves a profile whose tax ID came back as dots, and keeps the number', async () => {
    await save({ tax_id: '12-3456789' });
    await save({ print_footer: 'ZZTEST kept', tax_id: '•••••' });
    expect((await at.act(admin, 'get_agency_profile', {}) as { profile: { tax_id: string } }).profile.tax_id).toBe('123456789');
  });
  it('opens only for those who manage the agency', async () => { await expect(at.act(worker, 'get_agency_profile', {})).rejects.toThrow(/does not allow/); await expect(at.act(worker, 'save_agency_profile', { profile: { name: 'ZZTEST Other' } })).rejects.toThrow(/does not allow/); });
  it('names every wrong value at its own field and saves nothing', async () => {
    expect(await refused({ name: '', npi: '1234567890', tax_id: '12', phone: '805 555', website: 'nowhere', timezone: 'Mars/Base', address: { zip: '934', state: 'ZZ' }, mailing: { street: '1 Example St' }, color: '#5fc7d1', logo_url: 'https://pictures.example.test/a.png' }))
      .toEqual(['name', 'npi', 'tax_id', 'timezone', 'phone', 'website', 'address.state', 'address.zip', 'mailing.city', 'mailing.state', 'mailing.zip', 'color', 'logo_url']); await reload(); expect(admin.agency.npi).toBeNull();
  });
  it('keeps the values in one form, and one change does not undo another', async () => {
    const { version } = await at.act(admin, 'get_agency_profile', {}); await save({ npi: '1234567893', tax_id: '12-3456789', phone: '805.555.0142', fax: '8055550143', website: 'www.example.test', address: { street: '210 Harbor Way', city: 'Santa Maria', state: 'ca', zip: '93454' } }, version);
    expect((await at.act(admin, 'get_agency_profile', {})).profile).toMatchObject({ npi: '1234567893', tax_id: '123456789', phone: '(805) 555-0142', fax: '(805) 555-0143', website: 'https://www.example.test', address: { state: 'CA' }, mailing: null });
    await expect(at.act(admin, 'save_agency_profile', { version, profile: { name: 'ZZTEST Late' } })).rejects.toThrow(/changed this since you opened it/); await save({ print_footer: 'ZZTEST footer words' }); expect((await at.act(admin, 'get_agency_profile', {})).profile).toMatchObject({ fax: '(805) 555-0143', print_footer: 'ZZTEST footer words' });
  });
  it('refuses a color on which white words cannot be read and offers one that works, also when an old state is put back', async () => {
    const { checkColor, contrast } = await import('../../src/modules/setup/brand.js'); for (const c of ['#ffffff', '#ffd400', '#5fc7d1', '#ff7a59']) { const r = checkColor(c); expect(r.passes, c).toBe(false); expect(contrast(r.nearest, '#ffffff'), c).toBeGreaterThanOrEqual(4.5); } expect(checkColor('#2a62d6')).toMatchObject({ passes: true, nearest: '#2a62d6' });
    const { applyAgency } = await import('../../src/modules/setup/organization.js'); await expect(applyAgency(admin, 'profile', { branding: { primaryColor: '#ffd400' } }, { source: 'restore' })).rejects.toThrow(/hard to read/);
  });
  it('keeps the logo as a clean picture of a sensible size and refuses other files', async () => {
    const { keepLogo, brandPicture } = await import('../../src/modules/setup/brand.js'); expect(logo).toMatchObject({ width: 1200, height: 300 }); expect((await brandPicture(logo.url.slice(-68, -4)))!.bytes.subarray(1, 4).toString()).toBe('PNG');
    await expect(keepLogo(at.agency.id, Buffer.from('<svg xmlns="http://www.w3.org/2000/svg"><script>1</script></svg>'))).rejects.toThrow(/PNG, JPG or WebP/); await expect(keepLogo(at.agency.id, Buffer.from('nothing'))).rejects.toThrow(/PNG, JPG or WebP/); await expect(keepLogo(at.agency.id, await sharp({ create: { width: 20, height: 20, channels: 3, background: '#000' } }).png().toBuffer())).rejects.toThrow(/too small/);
  });
  it('puts the logo, the address and the footer on a letter and on the copy of a record', async () => {
    await save({ logo_url: logo.url, color: '#0e6f78' }); const { letterheadOf } = await import('../../src/modules/setup/brand.js'); const head = await letterheadOf(admin.agency); expect(head).toMatchObject({ line: '210 Harbor Way, Santa Maria, CA 93454 · Phone (805) 555-0142 · Fax (805) 555-0143', footer: 'ZZTEST footer words', color: '#0e6f78' }); expect(head.logo?.length).toBeGreaterThan(100);
    const text = await wordsOf(Buffer.from((await at.act(admin, 'preview_agency_letter', { profile: {} })).pdf, 'base64')); for (const w of ['210 Harbor Way', 'Fax (805) 555-0143', 'ZZTEST footer words', 'Page 1 of 1']) expect(text).toContain(w);
    const { documentToPdf, plainBlocks } = await import('../../src/modules/documents/doc-pdf.js'); const copy = await wordsOf(await documentToPdf({ title: 'ZZTEST copy', agency: admin.agency.name, facts: [], blocks: [{ kind: 'words', blocks: plainBlocks(Array.from({ length: 90 }, (_, i) => `Line ${i}`).join('\n')) }], footer: 'Copy', letterhead: head } as never));
    expect(copy.match(/210 Harbor Way/g)).toHaveLength(1); expect(copy.match(/ZZTEST footer words/g)!.length).toBeGreaterThan(1);
    await save({ mailing: { street: 'PO Box 9', city: 'Santa Maria', state: 'CA', zip: '93456' }, print_logo: false }); const next = await letterheadOf(admin.agency); expect(next.line).toMatch(/^PO Box 9, Santa Maria, CA 93456/); expect(next.logo).toBeNull(); await save({ print_line: 'ZZTEST own line' }); expect((await letterheadOf(admin.agency)).line).toBe('ZZTEST own line');
    const { buildMergeData } = await import('../../src/modules/documents/merge.js'); expect(((await buildMergeData(admin, {} as never)).agency as Record<string, string>)).toMatchObject({ fax: '(805) 555-0143', mailing_address: 'PO Box 9, Santa Maria, CA 93456' });
  });
  it('gives an email the logo and color, and neither when the agency sends under a neutral name', async () => {
    const { emailHtml } = await import('../../src/modules/messaging/email-html.js'); const body = `Hello <b>\nSee https://example.test/a?b=1&c=2.\n\n--\n${admin.agency.name}\nTo stop getting email from us, reply with the word "unsubscribe".`; const html = emailHtml(admin.agency, body, 'https://api.example.test');
    expect(html).toContain(`src="https://api.example.test${logo.url}"`); expect(html).toContain('#0e6f78'); expect(html).toContain('Hello &lt;b&gt;'); expect(html).toContain('href="https://example.test/a?b=1&amp;c=2"'); expect(html).toContain('ZZTEST own line');
    const quiet = emailHtml({ ...admin.agency, settings: { ...admin.agency.settings, messaging: { displayName: 'ZZTEST Office' } } }, body.replace(admin.agency.name, 'ZZTEST Office'), 'https://api.example.test'); for (const w of [logo.url, '#0e6f78', admin.agency.name, 'own line']) expect(quiet).not.toContain(w);
  });
  it('keeps a second color, a browser icon and a sign-in picture, and refuses pictures of the wrong shape', async () => {
    const { keepLogo, brandPicture } = await import('../../src/modules/setup/brand.js'); const plain = (w: number, h: number) => sharp({ create: { width: w, height: h, channels: 3, background: '#0e6f78' } }).png().toBuffer();
    await expect(keepLogo(at.agency.id, await plain(400, 200), 'icon')).rejects.toThrow(/square/); await expect(keepLogo(at.agency.id, await plain(400, 300), 'sign_in')).rejects.toThrow(/too small/);
    const icon = await keepLogo(at.agency.id, await plain(512, 512), 'icon'); expect(icon).toMatchObject({ width: 180, height: 180 }); const wide = await keepLogo(at.agency.id, await plain(2400, 1600), 'sign_in'); expect(wide.url).toMatch(/\.webp$/); expect((await brandPicture(wide.url.slice(-69, -5)))!.mime).toBe('image/webp');
    expect(await refused({ second_color: 'blue', icon_url: 'https://pictures.example.test/i.png' })).toEqual(['second_color', 'icon_url']); await save({ second_color: '#d98e04', icon_url: icon.url, sign_in_url: wide.url }); const { letterheadOf } = await import('../../src/modules/setup/brand.js'); expect((await letterheadOf(admin.agency)).color).toBe('#d98e04');
  });
  it('puts the agency’s line and notice on every email as it leaves, in the plain text too, and only once', async () => {
    const { emailHtml, withHeader, withNotice } = await import('../../src/modules/messaging/email-html.js'); await save({ email_header: 'ZZTEST Care near you' }); const notice = 'ZZTEST This email is private.'; const a = { ...admin.agency, settings: { ...admin.agency.settings, messaging: { emailNotice: notice } } };
    for (const words of ['Hello', `Hello\n\n--\n${a.name}`]) { const once = withNotice(a, words); expect(once.split(notice)).toHaveLength(2); expect(withNotice(a, once)).toBe(once); expect(emailHtml(a, once, 'https://api.example.test')).toContain(notice); }
    expect(withHeader(a, 'Hello')).toBe(`${a.name}\nZZTEST Care near you\n\nHello`); expect(emailHtml(a, 'Hello', '')).toContain('ZZTEST Care near you'); expect(emailHtml(a, 'Hello', '')).toContain('background:#d98e04');
    const neutral = { ...a, settings: { messaging: { displayName: 'ZZTEST Office' } } }; expect(withHeader(neutral, 'Hello')).toBe('Hello'); expect(emailHtml(neutral, 'Hello', '')).not.toContain('Care near you');
  });
  it('turns our own addresses into buttons, with the address to copy under each', async () => {
    const { buttonWords, emailHtml } = await import('../../src/modules/messaging/email-html.js'); const base = 'https://api.example.test';
    for (const [given, text, label] of [['Sign in to read it:', '', 'Sign in to read it'], ['Your visit is on Friday. To confirm or cancel, open this link:', 'Your visit is on Friday.', 'Confirm or cancel'], ['Para confirmar o cancelar, abra este enlace:', '', 'Confirmar o cancelar'], ['You have forms to complete:', 'You have forms to complete.', 'Open'], ['Tiene formularios por completar:', 'Tiene formularios por completar.', 'Abrir']]) expect(buttonWords(given!), given).toEqual({ text, label });
    const html = emailHtml(admin.agency, `You have a new message.\n\nSign in to read it: ${base}/my/messages?agency=a\n\nMap: https://maps.example.test/a/b?q=1\n\n--\n${admin.agency.name}\nTo stop getting email from us, open ${base}/api/messaging/unsubscribe/abc`, base); const seen = html.replace(/<[^>]+>/g, ' ');
    expect(seen.match(/:\/\//g)).toHaveLength(1); expect(seen).toMatch(/Copy this address into your browser: +https:\/\/api\.example\.test\/my\/messages/); expect(seen).toMatch(/Sign in to read it/); expect(seen).toMatch(/Map: +maps\.example\.test/); expect(seen).toMatch(/open +this page/); expect(html).toContain(`href="${base}/my/messages?agency=a"`);
  });
  it('leaves the name out beside a logo that holds it', async () => {
    const { letterheadOf } = await import('../../src/modules/setup/brand.js'); const { emailHtml } = await import('../../src/modules/messaging/email-html.js'); const named = () => emailHtml(admin.agency, 'Hello', 'https://api.example.test').includes(`>${admin.agency.name}</span>`);
    await save({ logo_url: logo.url, print_logo: true, logo_named: false }); expect((await letterheadOf(admin.agency)).named).toBe(false); expect(named()).toBe(true); await save({ logo_named: true }); expect((await letterheadOf(admin.agency)).named).toBe(true); expect(named()).toBe(false);
  });
  it('says in the setup history what changed, and puts it back', async () => {
    const list = await at.act(admin, 'list_setup_changes', { kind: 'agency' }); const line = list.entries.flatMap((e: any) => e.lines); expect(line).toEqual(expect.arrayContaining([expect.objectContaining({ label: 'Line under the name', to: 'ZZTEST own line' }), expect.objectContaining({ label: 'Logo', to: 'New logo' }), expect.objectContaining({ label: 'Mailing address', to: 'PO Box 9, Santa Maria, CA 93456' })])); expect(JSON.stringify(line)).not.toContain("api/public");
    const { restoreSetup } = await import('../../src/platform/setup-history.js'); const own = list.entries.find((e: any) => e.lines.some((l: any) => l.label === 'Mailing address')); await restoreSetup(admin, own.id, 'before'); await reload(); expect((await at.act(admin, 'get_agency_profile', {})).profile).toMatchObject({ mailing: null, fax: '(805) 555-0143', print_logo: true });
  });
});
