// The field maps for each plan's own forms. Built by docs/scripts/build_planform_maps.py from the plan's published
// fillable PDFs: every control with its place on the page, its printed label and where its value comes from.
import cencalEcm from './maps/cencal-ecm.json' with { type: 'json' };
import dhcsAscmi from './maps/dhcs-ascmi.json' with { type: 'json' };
const BUILT_IN = [{ key: 'cencal_ecm', planId: 'P06', ...cencalEcm }, { key: 'dhcs_ascmi', ...dhcsAscmi }];
export const builtInSets = () => BUILT_IN;
let SETS = BUILT_IN;
/** Lays the active forms of the library over the shipped ones: a newer edition takes the place of its form, a new form joins its plan, a new plan gets its own set. */
export function setLibrary(library, retired = []) {
    const off = new Set(retired.map((x) => `${x.set_key}/${x.form_key}`));
    const of = (key) => library.find((s) => s.key === key)?.forms ?? [];
    SETS = [...BUILT_IN.map((s) => ({ ...s, forms: [...s.forms.filter((f) => !off.has(`${s.key}/${f.id}`) && !of(s.key).some((x) => x.id === f.id)), ...of(s.key)] })), ...library.filter((s) => !BUILT_IN.some((b) => b.key === s.key))];
}
export const formSets = () => SETS;
export const formSet = (key) => SETS.find((s) => s.key === key) ?? null;
/** The form set for a payer: the one chosen in its setup, else the one of its health plan (`planOfPayer`) or payer ID. */
export function formSetFor(payer, planId) {
    if (!payer)
        return null;
    if (payer.form_set === 'none')
        return null;
    if (typeof payer.form_set === 'string' && payer.form_set)
        return formSet(payer.form_set);
    return SETS.find((s) => !s.statewide && typeof payer.payer_id === 'string' && s.payerIds.includes(payer.payer_id)) ?? (planId ? SETS.find((s) => s.planId === planId) : null) ?? null;
}
/** Every form set that applies to a payer: the plan's own, then the state's for that kind of payer. */
export function formSetsFor(payer, planId) {
    if (!payer)
        return [];
    const plan = formSetFor(payer, planId);
    return [...(plan ? [plan] : []), ...SETS.filter((s) => s.key === 'state' || (s.statewide && (s.payerTypes ?? []).includes(String(payer.type ?? ''))))];
}
/** True when the final copy must be one a person signed. */
export const needsSignedCopy = (form) => form.signed === true || form.controls.some((c) => c.type === 'signature');
export function formDef(setKey, formId) {
    return formSet(setKey)?.forms.find((f) => f.id === formId) ?? BUILT_IN.find((s) => s.key === setKey)?.forms.find((f) => f.id === formId) ?? null;
}
/** True when several controls share this name: together they are one choice (a radio group). */
export function groups(form) {
    const by = new Map();
    for (const control of form.controls)
        if (control.type === 'check')
            by.set(control.name, [...(by.get(control.name) ?? []), control]);
    return by;
}
