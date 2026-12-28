// What a person still has to do on a plan form, counted once for the button, the tabs, the card beside the form and the list. Beside the questions of the signed assessment (ToFinish.tsx) these are the facts that no
// record holds yet. On screen such a fact goes by a short name of its own; the plan's long wording stays on its PDF.
import type { ControlState, Fix, PlanFormView, Todo } from './api';

const clean = (label: string) => label.replace(/\*/g, '').replace(/^[\s:;,.)]+|:\s*$/g, '').trim();
const agency = (c: ControlState) => /provider information|organization/i.test(c.section ?? '');
/** The representative's own boxes share one reason and one place to put it right. */
const ofRepresentative = (c: ControlState) => /\(AR\)/.test(c.label);
const SHORT: Array<[RegExp, string]> = [
  [/\bCIN\b/, 'Medi-Cal ID (CIN)'], [/^(service )?authorization #$/i, 'Authorization number'], [/^(child.s |member.s )?first name$/i, 'First name'], [/^(child.s |member.s )?last name$/i, 'Last name'], [/^date of birth$/i, 'Date of birth'],
  [/^member.s phone number$/i, 'Phone'], [/^preferred .*language$/i, 'Language'], [/^address$/i, 'Address'], [/^(pcp|primary care provider).*phone/i, 'Primary care provider’s phone'], [/primary care provider/i, 'Primary care provider'],
  [/^ECM organization name$/i, 'Agency'], [/^lead care manager name$/i, 'Lead care manager'], [/^lead care manager phone/i, 'Care manager’s phone'], [/^lead care manager email/i, 'Care manager’s email'],
];
/** The short name of a box that a record fills in. */
export function shortName(c: ControlState, all: ControlState[]): string {
  const label = clean(c.label);
  if (ofRepresentative(c)) return `Representative’s ${label.replace(/\s*\(AR\)/, '').replace(/ (#|number)$/i, '').toLowerCase()}`;
  // One form prints the agency's phone beside the care manager's, another only the care manager's.
  if (/^phone number$/i.test(label) && agency(c)) return all.some((x) => /^lead care manager phone/i.test(clean(x.label))) ? 'Agency phone' : 'Care manager’s phone';
  return SHORT.find(([of]) => of.test(label))?.[1] ?? label;
}

/** The form says that nobody signs for the member: then nothing about that person is missing. */
export const nobodySigns = (v: PlanFormView) => v.controls.some((c) => c.type === 'check' && c.checked && /^has an authorized representative/i.test(clean(c.asks ?? '')) && /^no$/i.test(c.on && clean(c.label) ? clean(c.label) : c.on ?? ''));

export interface Gap { key: string; title: string; why: string | null; fix?: Fix; control: string; page: number; of: string[] }
/** Facts that the form takes from a record and that are not there. What waits for the coverage check is said by its own notice and is not counted here. */
export function gapsOf(v: PlanFormView): Gap[] {
  const out = new Map<string, Gap>(); const nobody = nobodySigns(v); const seen = new Set<string>();
  for (const c of v.controls) {
    if (c.mode !== 'record' || c.type !== 'text' || c.text || seen.has(c.name) || (c.why && c.why === v.identity.why) || v.suggestions.some((s) => s.control === c.key)) continue;
    seen.add(c.name); const rep = ofRepresentative(c); if ((rep && nobody) || (!c.why && !c.required)) continue;
    const key = rep ? 'representative' : c.name; const was = out.get(key); if (was) { was.of.push(c.key); continue; }
    const why = !c.why || c.why === 'Not recorded.' ? null : c.why;
    out.set(key, { key: `gap:${key}`, title: rep ? 'Representative’s details' : shortName(c, v.controls), why, fix: c.fix, control: c.key, page: c.page, of: [c.key] });
  }
  return [...out.values()];
}
/** What the form requires and nothing else on the list asks for yet. */
export const requiredOf = (v: PlanFormView, covered: ReadonlySet<string>): Gap[] => v.todo.filter((t: Todo) => t.kind !== 'conflict' && !covered.has(t.control) && (v.identity.ok || t.message !== v.identity.why)).map((t) => ({ key: `todo:${t.control}`, title: clean(t.label), why: t.message, fix: t.fix, control: t.control, page: t.page, of: [t.control] }));

/** One line of the list for something open: what it is called, how it stands, what is known, and where it is done. */
export interface OpenLine { key: string; title: string; state: 'Missing' | 'To confirm' | 'To answer'; /** Another word for it, where something is there and nobody checked it. */ word?: string; said?: string | null; control: string; page: number; of: string[]; fix?: Fix }
export const asLine = (g: Gap): OpenLine => ({ key: g.key, title: g.title, state: 'Missing', ...(g.key === 'gap:representative' && g.why ? { word: 'Not checked' } : {}), said: g.why, control: g.control, page: g.page, of: g.of, fix: g.fix });
