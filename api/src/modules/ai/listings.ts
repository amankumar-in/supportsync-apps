// "Suggest organizations" on a new referral: the listings of the agency's own directory that meet the need, the best fits first, each with the words of the
// listing that speak for it. The directory search finds them; the AI only orders and explains. A person chooses. Precedent: the program matching of findhelp and Unite Us.
import { z } from 'zod';
import { query } from '../../db/client.js';
import { forbidden } from '../../lib/errors.js';
import { defineAction } from '../../platform/actions.js';
import { ownNeedsOf } from '../resources/needs.js';
import { searchDirectory } from '../resources/directory.js';
import { closedToAi, generate, readerOf } from './generate.js';
import { aiSettings } from './settings.js';
import { memberFor, newNumbers } from './write.js';
import { aiText } from './texts.js';

const plain = (s: string) => s.toLowerCase().replace(/[“”"’'‘]/g, '').replace(/\s+/g, ' ').trim();
const Picks = z.object({ listings: z.array(z.object({ source: z.string().max(10), why: z.string().trim().min(3).max(200), quote: z.string().trim().min(3).max(300) })).max(3) });
defineAction({
  name: 'suggest_listings', title: 'Suggest organizations', effect: 'read', permission: ['referral_out.create', 'resource.view', 'member.view'], description: 'Proposes up to three listings of the resource directory for a referral, each with the reason and the words of the listing it rests on. Nothing is saved: the person chooses.',
  input: z.object({ member_id: z.uuid().describe('The member who is referred.'), service: z.string().max(120).describe('The service of the referral.'), words: z.string().max(4000).nullish().describe('The reason and details written so far.') }),
  run: async (ctx, i) => closedToAi(async () => {
    if (!aiSettings(ctx.agency).buttons) throw forbidden(aiText('writing_off')); const reader = readerOf(ctx); const { member } = await memberFor(reader, i.member_id);
    const needs = await ownNeedsOf(ctx.agency.id, i.service); if (!needs.length) return { listings: [], found: 0 };
    const all = (await searchDirectory(reader, { needs, member_id: i.member_id, page: 1 })).listings.filter((l) => l.accepting !== 'no'); if (!all.length) return { listings: [], found: 0 };
    const more = new Map((await query<{ id: string; eligibility: string | null }>(`select id::text, eligibility from o_resource where agency_id = $1 and id = any($2::uuid[])`, [ctx.agency.id, all.map((l) => l.id)])).map((r) => [r.id, r]));
    // The member is not named and no address goes along: what counts is the language, the distance and what the person wrote.
    const rows = all.map((l, k) => ({ source: `L${k + 1}`, name: l.name, services: l.description, eligibility: more.get(l.id)?.eligibility ?? null, area_served: l.service_area, hours: l.hours_words, languages: l.languages, cost: l.cost, accepts_new_clients: l.accepting, miles_away: l.miles }));
    const data = { service: i.service, language_of_the_member: member?.language ?? null, words_of_the_staff_member: i.words?.trim() || null, listings: rows };
    const r = await generate(reader, {
      kind: 'suggest_listings', material: { data, pronouns: false }, schema: Picks,
      task: 'Choose at most three listings that fit this referral best, the best first. Weigh what the staff member wrote, the eligibility rules, the language, the distance and whether new clients are accepted. Leave out a listing whose eligibility rules speak against it. For each one say why in one short sentence, and copy the words of that listing it rests on. Do not say that the member qualifies: the organization decides that. An empty list is a good answer.',
      form: '{"listings": [{"source": "L1", "why": "one short sentence", "quote": "words of that listing, copied exactly, at most 20 words"}]}',
      check: (v) => v.listings.flatMap((x, k) => { const row = rows.find((y) => y.source === x.source); if (!row) return [`Listing ${k + 1}: there is no source ${x.source}.`]; const bad = newNumbers(x.why, { row, service: i.service, words: data.words_of_the_staff_member }); const held = Object.values(row).flat().filter((y): y is string => typeof y === 'string'); return [...(bad.length ? [`Listing ${k + 1}: these numbers are not in the data: ${bad.join(', ')}.`] : []), ...(held.some((y) => plain(y).includes(plain(x.quote).replace(/[.…]+$/, ''))) ? [] : [`Listing ${k + 1}: copy the words from ${x.source} exactly.`])]; }),
    });
    const seen = new Set<string>(); return { found: all.length, listings: r.listings.filter((x) => !seen.has(x.source) && seen.add(x.source)).map((x) => { const l = all[rows.findIndex((y) => y.source === x.source)]!; return { resource_id: l.id, name: l.name, organization_id: l.organization_id, organization: l.organization, miles: l.miles, accepting: l.accepting, to_verify: l.state !== null, why: x.why, quote: x.quote }; }) };
  }),
});
