// Who may put a form into use and on what terms: categories and where their forms show on the chart, the agency's form look, a second person's
// approval before publishing, and a named person's review of a translation. Precedent: REDCap's production mode and Jotform's approval flows.
import { query } from '../../db/client.js';
import { now } from '../../lib/clock.js';
import type { Ctx } from '../../lib/context.js';
import { hashOf } from '../clinical/rules.js';
import { allFields, textsOf, tr, wordsNeeded, type FormDefinition, type Lang, type LText } from '../clinical/forms-eval.js';

// Coral is the product's own accent and what a form has until the agency chooses another; a saved choice, blue too, stays as it is.
export const ACCENTS = ['coral', 'blue', 'teal', 'green', 'plum', 'slate'] as const;
export const BACKGROUNDS = ['plain', 'tint'] as const;
export const CHART_PLACES = ['assessments', 'consents', 'health', 'documents'] as const;
export interface FormTheme { accent: (typeof ACCENTS)[number]; background: (typeof BACKGROUNDS)[number]; logo?: string | null }
export interface FormSettings { theme: FormTheme; requireApproval: boolean; /** Booking an appointment asks the member for the forms and consents its type requires. */ sendOnBooking: boolean; /** Category value to the part of the chart that lists its completed forms. */ chartPlaces: Record<string, (typeof CHART_PLACES)[number]> }

const DEFAULTS: FormSettings = { theme: { accent: 'coral', background: 'plain', logo: null }, requireApproval: false, sendOnBooking: false, chartPlaces: { consent: 'consents', demographics: 'documents' } };
export function formSettings(settings: Record<string, unknown> | null | undefined): FormSettings {
  const s = (settings?.forms ?? {}) as Partial<FormSettings>;
  return { theme: { ...DEFAULTS.theme, ...s.theme }, requireApproval: s.requireApproval ?? false, sendOnBooking: s.sendOnBooking ?? false, chartPlaces: { ...DEFAULTS.chartPlaces, ...s.chartPlaces } };
}
export async function settingsNow(agencyId: string): Promise<FormSettings> {
  const [a] = await query<{ settings: Record<string, unknown> }>(`select settings from agency where id = $1`, [agencyId]);
  return formSettings(a?.settings);
}
export async function saveFormSettings(ctx: Ctx, patch: Partial<FormSettings>): Promise<FormSettings> {
  const current = await settingsNow(ctx.agency.id);
  const next: FormSettings = { theme: { ...current.theme, ...patch.theme }, requireApproval: patch.requireApproval ?? current.requireApproval, sendOnBooking: patch.sendOnBooking ?? current.sendOnBooking, chartPlaces: patch.chartPlaces ?? current.chartPlaces };
  await query(`update agency set settings = jsonb_set(coalesce(settings, '{}'::jsonb), '{forms}', $2::jsonb) where id = $1`, [ctx.agency.id, JSON.stringify(next)]);
  ctx.agency.settings = { ...ctx.agency.settings, forms: next };
  return next;
}
/** A form's own look over the agency's. */
export const themeOf = (settings: FormSettings, rules?: { theme?: Partial<FormTheme> | null } | null): FormTheme => ({ ...settings.theme, ...rules?.theme });

/** Every piece of text a person reads in one language, in order. A review holds for exactly these words. */
export function wordsIn(def: FormDefinition, lang: Lang): string[] {
  // The Spanish list keeps its first shape, so that reviews on file still hold. The others cover every text and the words of the buttons.
  if (lang !== 'es') return [...textsOf(def).map((t) => `${tr(t.value, 'en')}=${typeof t.value === 'string' ? '' : t.value[lang] ?? ''}`), ...wordsNeeded(def).map((key) => `${key}=${def.words?.[lang]?.[key] ?? ''}`)];
  const out: string[] = [];
  const add = (t?: LText) => { if (t && typeof t !== 'string' && t[lang]) out.push(`${t.en}=${t[lang]}`); };
  add(def.title); add(def.description); add(def.instructions);
  for (const page of def.pages) { add(page.title); for (const s of page.sections) { add(s.title); add(s.description); } }
  for (const f of allFields(def)) { add(f.label); add(f.help); add(f.placeholder); add(f.validation?.patternMessage); for (const o of f.options ?? []) add(o.label); for (const r of f.rows ?? []) add(r.label); for (const c of f.grid?.cols ?? []) add(c.label); for (const c of f.columns ?? []) add(c.label); }
  for (const r of def.stops ?? []) add(r.message); for (const r of def.validations ?? []) add(r.message); for (const r of def.closings ?? []) add(r.message);
  return out;
}
export const translationHash = (def: FormDefinition, lang: Lang) => hashOf(wordsIn(def, lang));
export interface TranslationReview { by: string; byName: string; reviewer: string; at: string; hash: string }
export const reviewRecord = (ctx: Ctx, def: FormDefinition, lang: Lang, reviewer: string): TranslationReview => ({ by: ctx.user.id, byName: ctx.user.name, reviewer, at: now().toISOString(), hash: translationHash(def, lang) });
