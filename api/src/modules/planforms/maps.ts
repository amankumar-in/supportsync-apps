// The field maps for each plan's own forms. Built by docs/scripts/build_planform_maps.py from the plan's published
// fillable PDFs: every control with its place on the page, its printed label and where its value comes from.
import cencalEcm from './maps/cencal-ecm.json' with { type: 'json' };

export type Fill = 'record' | 'attested' | 'staff' | 'never';

export interface Control {
  page: number; name: string; type: 'text' | 'check' | 'signature'; on?: string;
  x: number; y: number; w: number; h: number; label: string; labelRight?: string;
  fill: Fill; source?: string; transform?: string; attests?: string;
}

export interface FormDef {
  id: string; title: string; number: string; language: string; url: string; sha256: string; pages: number; purpose: string;
  needsAuth: boolean; age?: [number, number]; step: string; phase: number; kind: 'referral' | 'screening' | 'assessment' | 'care_plan' | 'discontinuation'; channel: string;
  controls: Control[];
}

export interface FormSet { key: string; plan: string; payerIds: string[]; program: string; retrieved: string; accepted: boolean; acceptanceNote: string; forms: FormDef[] }

const SETS: FormSet[] = [{ key: 'cencal_ecm', ...(cencalEcm as unknown as Omit<FormSet, 'key'>) }];

export const formSets = () => SETS;
export const formSet = (key: string) => SETS.find((s) => s.key === key) ?? null;

/** The form set for a payer: the one chosen in its setup, else the one made for its payer ID. */
export function formSetFor(payer: Record<string, unknown> | null | undefined): FormSet | null {
  if (!payer) return null;
  if (payer.form_set === 'none') return null;
  if (typeof payer.form_set === 'string' && payer.form_set) return formSet(payer.form_set);
  return SETS.find((s) => typeof payer.payer_id === 'string' && s.payerIds.includes(payer.payer_id)) ?? null;
}

export function formDef(setKey: string, formId: string): FormDef | null {
  return formSet(setKey)?.forms.find((f) => f.id === formId) ?? null;
}

/** True when several controls share this name: together they are one choice (a radio group). */
export function groups(form: FormDef): Map<string, Control[]> {
  const by = new Map<string, Control[]>();
  for (const control of form.controls) if (control.type === 'check') by.set(control.name, [...(by.get(control.name) ?? []), control]);
  return by;
}
