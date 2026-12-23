// Who may put a form into use and on what terms: categories and where their forms show on the chart, the agency's form look, a second person's
// approval before publishing, and a named person's review of a translation. Precedent: REDCap's production mode and Jotform's approval flows.
import { query } from '../../db/client.js';
import { now } from '../../lib/clock.js';
import { hashOf } from '../clinical/rules.js';
import { allFields } from '../clinical/forms-eval.js';
export const ACCENTS = ['blue', 'teal', 'green', 'plum', 'slate'];
export const BACKGROUNDS = ['plain', 'tint'];
export const CHART_PLACES = ['assessments', 'consents', 'health', 'documents'];
const DEFAULTS = { theme: { accent: 'blue', background: 'plain', logo: null }, requireApproval: false, sendOnBooking: false, chartPlaces: { consent: 'consents', demographics: 'documents' } };
export function formSettings(settings) {
    const s = (settings?.forms ?? {});
    return { theme: { ...DEFAULTS.theme, ...s.theme }, requireApproval: s.requireApproval ?? false, sendOnBooking: s.sendOnBooking ?? false, chartPlaces: { ...DEFAULTS.chartPlaces, ...s.chartPlaces } };
}
export async function settingsNow(agencyId) {
    const [a] = await query(`select settings from agency where id = $1`, [agencyId]);
    return formSettings(a?.settings);
}
export async function saveFormSettings(ctx, patch) {
    const current = await settingsNow(ctx.agency.id);
    const next = { theme: { ...current.theme, ...patch.theme }, requireApproval: patch.requireApproval ?? current.requireApproval, sendOnBooking: patch.sendOnBooking ?? current.sendOnBooking, chartPlaces: patch.chartPlaces ?? current.chartPlaces };
    await query(`update agency set settings = jsonb_set(coalesce(settings, '{}'::jsonb), '{forms}', $2::jsonb) where id = $1`, [ctx.agency.id, JSON.stringify(next)]);
    ctx.agency.settings = { ...ctx.agency.settings, forms: next };
    return next;
}
/** A form's own look over the agency's. */
export const themeOf = (settings, rules) => ({ ...settings.theme, ...rules?.theme });
/** Every piece of text a person reads in one language, in order. A review holds for exactly these words. */
export function wordsIn(def, lang) {
    const out = [];
    const add = (t) => { if (t && typeof t !== 'string' && t[lang])
        out.push(`${t.en}=${t[lang]}`); };
    add(def.title);
    add(def.description);
    add(def.instructions);
    for (const page of def.pages) {
        add(page.title);
        for (const s of page.sections) {
            add(s.title);
            add(s.description);
        }
    }
    for (const f of allFields(def)) {
        add(f.label);
        add(f.help);
        add(f.placeholder);
        add(f.validation?.patternMessage);
        for (const o of f.options ?? [])
            add(o.label);
        for (const r of f.rows ?? [])
            add(r.label);
        for (const c of f.grid?.cols ?? [])
            add(c.label);
        for (const c of f.columns ?? [])
            add(c.label);
    }
    for (const r of def.stops ?? [])
        add(r.message);
    for (const r of def.validations ?? [])
        add(r.message);
    for (const r of def.closings ?? [])
        add(r.message);
    return out;
}
export const translationHash = (def, lang) => hashOf(wordsIn(def, lang));
export const reviewRecord = (ctx, def, lang, reviewer) => ({ by: ctx.user.id, byName: ctx.user.name, reviewer, at: now().toISOString(), hash: translationHash(def, lang) });
