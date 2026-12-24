// A letterhead of its own for a site or a program, and which address stands on each kind of document (CUST-162). Whatever a place leaves empty comes from the agency's letterhead.
// Precedent: the brands of Docusign (one per group, the account's as the fallback) and the letterheads of Salesforce, which a department overrides.
import { z } from 'zod';
import { query } from '../../db/client.js';
import { now } from '../../lib/clock.js';
import { badRequest, fieldError, needs } from '../../lib/errors.js';
import type { Ctx } from '../../lib/context.js';
import { defineAction } from '../../platform/actions.js';
import { audit } from '../../platform/audit.js';
import { getRecord } from '../../platform/engine.js';
import { recordSetupChange, registerSetupItem } from '../../platform/setup-history.js';
import { textToPdf } from '../documents/pdf.js';
import { headOfPlace, letterheadOf, PAPERS, paperAddresses, uploaded, type PaperAddress, type PlaceHead } from './brand.js';

registerSetupItem({ kind: 'letterhead', label: 'Letterhead', permission: 'setup.agency' });

const PERMISSION = ['setup.agency'];
const PLACE = { site: 'Site', program: 'Program' } as const;
const target = { place: z.enum(['site', 'program']).describe('site or program.'), place_id: z.uuid().describe('The site or program.') };
const words = (max: number, what: string) => z.string().trim().max(max, `Use ${max} characters or fewer.`).nullable().default(null).transform((v) => v || null).describe(what);
const head = z.object({ name: words(120, 'The name on paper; empty for the agency’s name.'), logo_url: words(500, 'Address of the uploaded logo; empty for the agency’s logo.'), line: words(200, 'The line under the name; empty for the address, phone and fax.'), footer: words(300, 'Text at the foot of every page; empty for the agency’s footer.'), site_id: z.uuid().nullable().default(null).describe('For a program: the site whose address, phone and fax are printed. Empty: the agency’s.') });
type Head = z.infer<typeof head>;

const read = async (ctx: Ctx, place: 'site' | 'program', id: string) => { const record = await getRecord(ctx, place, id); if (place === 'program' && record.record_tag) throw badRequest('Papers of a restricted program carry the agency’s letterhead, so that they do not give the program away.'); return record; };
const shown = (h: PlaceHead | null): Head | null => (h ? { name: h.name, logo_url: h.logo_url, line: h.line, footer: h.footer, site_id: h.site_id } : null);
function checked(h: Head, place: 'site' | 'program'): Head { if (h.logo_url && !uploaded(h.logo_url)) throw fieldError('logo_url', 'Upload the logo as a file.'); return place === 'site' ? { ...h, site_id: null } : h; }

defineAction({
  name: 'get_place_letterhead', title: 'Letterhead of a site or program', effect: 'read', permission: PERMISSION, description: 'The letterhead a site or a program has of its own, or null when it uses the agency’s.', input: z.object(target),
  run: async (ctx, i) => { const record = await getRecord(ctx, i.place, i.place_id); return { letterhead: shown(await headOfPlace(ctx.agency.id, i.place, i.place_id)), restricted: i.place === 'program' && Boolean(record.record_tag), agency_logo: ((ctx.agency.branding ?? {}) as { logoUrl?: string }).logoUrl || null }; },
});
defineAction({
  name: 'save_place_letterhead', title: 'Save the letterhead of a site or program', effect: 'final', permission: PERMISSION, description: 'Gives a site or a program a letterhead of its own, or takes it away. New letters and copies use it; those already made stay as they are.',
  input: z.object({ ...target, letterhead: head.nullable().describe('The letterhead, or null to use the agency’s.') }),
  run: async (ctx, i) => {
    const record = await read(ctx, i.place, i.place_id); const before = shown(await headOfPlace(ctx.agency.id, i.place, i.place_id)); const h = i.letterhead && checked(i.letterhead, i.place); if (h?.site_id) await getRecord(ctx, 'site', h.site_id);
    if (h && !h.name && !h.logo_url && !h.line && !h.footer && !h.site_id && i.place === 'program') throw badRequest('Enter what differs from the agency’s letterhead.');
    if (h) await query(`insert into place_letterhead (agency_id, place, place_id, name, logo_url, line, footer, site_id, updated_at) values ($1,$2,$3,$4,$5,$6,$7,$8,$9) on conflict (agency_id, place, place_id) do update set name = excluded.name, logo_url = excluded.logo_url, line = excluded.line, footer = excluded.footer, site_id = excluded.site_id, updated_at = excluded.updated_at`, [ctx.agency.id, i.place, i.place_id, h.name, h.logo_url, h.line, h.footer, h.site_id, now()]);
    else await query(`delete from place_letterhead where agency_id = $1 and place = $2 and place_id = $3`, [ctx.agency.id, i.place, i.place_id]);
    await recordSetupChange(ctx, { kind: 'letterhead', item: `${i.place}:${i.place_id}`, label: `Letterhead: ${String(record.name)}`, before: before ? { ...before } : null, after: h ? { ...h } : null });
    await audit({ agencyId: ctx.agency.id, userId: ctx.user.id, userName: ctx.user.name, action: 'setup', object: i.place, recordId: i.place_id, recordLabel: String(record.name), summary: h ? 'Letterhead changed' : 'Letterhead removed', ip: ctx.ip }); return { ok: true };
  },
});
defineAction({
  name: 'preview_place_letterhead', title: 'Preview the letterhead of a site or program', effect: 'read', permission: PERMISSION, description: 'A sample letter as a PDF (base64) with values that are not saved yet.', input: z.object({ ...target, letterhead: head.describe('The letterhead to try.') }),
  run: async (ctx, i) => {
    await read(ctx, i.place, i.place_id); const h = checked(i.letterhead, i.place); const a = ctx.agency;
    const body = `${new Intl.DateTimeFormat('en-US', { timeZone: a.timezone, dateStyle: 'long' }).format(now())}\n\nZZTEST Rosa Sample\n100 Example Street\nSanta Maria, CA 93454\n\n**Your appointment**\n\nDear Rosa,\n\nThis is a sample letter. It shows how the logo, the address and the footer look on paper.\n\nSincerely,\n\n${ctx.user.name}\n${h.name ?? a.name}`;
    return { pdf: Buffer.from(await textToPdf({ title: 'Sample letter', agencyName: a.name, letterhead: await letterheadOf(a, { paper: 'letter', head: { ...h, place: i.place, place_id: i.place_id } }), footer: 'Sample letter', body })).toString('base64') };
  },
});

const KEYS = Object.keys(PAPERS) as [keyof typeof PAPERS, ...Array<keyof typeof PAPERS>];
defineAction({
  name: 'get_paper_addresses', title: 'Addresses on documents', effect: 'read', permission: PERMISSION, description: 'Which address is printed on each kind of document: that of the site or program, the street address or the mailing address of the agency.', input: z.object({}),
  run: async (ctx) => { const now_ = paperAddresses(ctx.agency); return { papers: KEYS.map((k) => ({ key: k, label: PAPERS[k], address: now_[k] ?? 'place' })), places: (await query<{ place: 'site' | 'program'; id: string; name: string }>(`select l.place, l.place_id as id, coalesce(s.name, p.name) as name from place_letterhead l left join o_site s on l.place = 'site' and s.id = l.place_id left join o_program p on l.place = 'program' and p.id = l.place_id where l.agency_id = $1 order by 3`, [ctx.agency.id])).filter((x) => x.name).map((x) => ({ ...x, kind: PLACE[x.place] })) }; },
});
defineAction({
  name: 'save_paper_addresses', title: 'Save the addresses on documents', effect: 'change', permission: PERMISSION, description: 'Sets which address is printed on each kind of document.',
  input: z.object({ addresses: z.partialRecord(z.enum(KEYS), z.enum(['place', 'street', 'mailing'])).describe('By kind of document: place (the site or program, else the agency’s mailing or street address), street or mailing.') }),
  run: async (ctx, i) => {
    const before = paperAddresses(ctx.agency); const after: Partial<Record<string, PaperAddress>> = { ...before, ...i.addresses };
    const c = (ctx.agency.settings as { contact?: { mailing?: { street?: string } | null } } | null)?.contact; if (Object.values(i.addresses).includes('mailing') && !c?.mailing?.street) throw needs('Enter the agency’s mailing address first.', { to: '/setup/agency', label: 'Open Agency profile', may: 'setup.agency' });
    await query(`update agency set settings = jsonb_set(coalesce(settings, '{}'::jsonb), '{paper}', $2::jsonb), updated_at = $3 where id = $1`, [ctx.agency.id, JSON.stringify(after), now()]); ctx.agency.settings = { ...ctx.agency.settings, paper: after };
    await recordSetupChange(ctx, { kind: 'letterhead', item: 'addresses', label: 'Addresses on documents', before: { ...before }, after: { ...after } }); return { ok: true };
  },
});
