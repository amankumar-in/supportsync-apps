// How dates and numbers read on a person's screen: the agency's choice, and each person's own above it. What is typed stays MM/DD/YYYY, and what leaves the product (letters, files, claims) keeps its own form.
import { z } from 'zod';
import { query } from '../../db/client.js';
import { now } from '../../lib/clock.js';
import type { Ctx } from '../../lib/context.js';
import { defineAction } from '../../platform/actions.js';

export const DATE_FORMATS = { words: 'Dec 22, 2026', numbers: '12/22/2026', day_first: '22 Dec 2026', iso: '2026-12-22' } as const;
export const NUMBER_FORMATS = { us: '1,234.5', eu: '1.234,5', space: '1 234,5' } as const;
type DateFormat = keyof typeof DATE_FORMATS; type NumberFormat = keyof typeof NUMBER_FORMATS;
export interface Formats { date: DateFormat; number: NumberFormat }
const read = (v: unknown): Partial<Formats> => { const o = (v ?? {}) as Partial<Formats>; return { ...(o.date && o.date in DATE_FORMATS ? { date: o.date } : {}), ...(o.number && o.number in NUMBER_FORMATS ? { number: o.number } : {}) }; };
export const formatsOf = (ctx: Pick<Ctx, 'agency' | 'membership'>): Formats => ({ date: 'words', number: 'us', ...read(ctx.agency.settings?.formats), ...read(ctx.membership.preferences?.formats) });

defineAction({
  name: 'save_my_formats', title: 'Change my date and number format', effect: 'change', permission: [], description: 'Sets how dates and numbers read on this person’s own screen. Empty: the agency’s default.',
  input: z.object({ date: z.enum(Object.keys(DATE_FORMATS) as [DateFormat, ...DateFormat[]]).nullish().describe('How a date reads'), number: z.enum(Object.keys(NUMBER_FORMATS) as [NumberFormat, ...NumberFormat[]]).nullish().describe('How a number reads') }),
  run: async (ctx, i) => {
    const mine = { ...read(ctx.membership.preferences?.formats), ...i }; const next = Object.fromEntries(Object.entries(mine).filter(([, v]) => v));
    await query(`update membership set preferences = jsonb_set(coalesce(preferences, '{}'::jsonb), '{formats}', $2::jsonb), updated_at = $3 where id = $1`, [ctx.membership.id, JSON.stringify(next), now()]); return { formats: formatsOf({ agency: ctx.agency, membership: { ...ctx.membership, preferences: { ...ctx.membership.preferences, formats: next } } }) };
  },
});
