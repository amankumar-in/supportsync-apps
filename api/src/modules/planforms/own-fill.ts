// The signed assessment behind a health plan's assessment form: which one it is, filling the form from it, and noticing when it changed later. The form is never changed by itself:
// a person asks for it, what staff entered stays, and what the app worked out waits beside its box until a person takes it (from-own-assessment.ts says which answer goes where).
import { createHash } from 'node:crypto';
import { query } from '../../db/client.js';
import { agencyDay } from '../../lib/agency-date.js';
import { now } from '../../lib/clock.js';
import type { Ctx } from '../../lib/context.js';
import { badRequest, conflict } from '../../lib/errors.js';
import { count } from '../../lib/words.js';
import { formContext } from '../clinical/common.js';
import { ageOn, toDay } from '../clinical/rules.js';
import { allFields, evaluateForm, type Answers, type FormDefinition } from '../clinical/forms-eval.js';
import { finalOwnSql } from './assessment.js';
import { ownAssessmentOn } from './assessment-choice.js';
import type { Subject } from './facts.js';
import type { Entries, FormSuggestion } from './forms.js';
import { fromOwnAssessment, tableFor, type FromAssessment, type OpenBox } from './from-own-assessment.js';
import type { Control, FormDef } from './maps.js';
import { boxName, cleanLabel, inWords, writeDay } from './names.js';
import { printable, type FieldFact } from './pdf.js';

interface Signed { id: string; signed_at: Date | null; signer_name: string | null; signer_credentials: string | null; clinician_name: string | null; administered_on: Date | string | null; form_version_id: string; mark: string; answers: Answers }
/** The member's own assessment that counts now: signed, by the clinician too where one signs. Null where the agency does not use it, or this form has no table for it. */
export async function signedOwn(ctx: Ctx, form: FormDef, subject: Subject): Promise<Signed | null> {
  if (form.kind !== 'assessment' || !subject.member || !tableFor(form) || !(await ownAssessmentOn(ctx.agency.id))) return null;
  const [r] = await query<Signed & { status: string; content_hash: string | null }>(`select r.id, r.status, r.content_hash, r.signed_at, r.signer_name, r.signer_credentials, r.clinician_name, r.administered_on, r.form_version_id, r.answers from o_form_response r join o_form_version v on v.agency_id = r.agency_id and v.id = r.form_version_id
    where r.agency_id = $1 and r.member_id = $2 and (r.episode_id is null or r.episode_id = $3) and r.category = 'assessment' and r.practice_mode is not true and r.deleted_at is null and ${finalOwnSql('r')} and v.definition->'settings'->>'layout' = 'interview' order by r.signed_at desc nulls last limit 1`, [ctx.agency.id, subject.member.id, subject.episode?.id ?? null]);
  return r ? { ...r, mark: createHash('sha256').update(JSON.stringify([r.id, r.status, r.content_hash, r.answers])).digest('hex') } : null;
}

/** The boxes of the form filled from the assessment, on top of what is there. What staff entered stays; on a second time, what they did not touch follows the assessment. */
export async function fillFromOwn(ctx: Ctx, form: FormDef, subject: Subject, before: Entries, limits: Record<string, FieldFact>): Promise<{ next: Entries; filled: number; changed: number; kept: string[]; id: string; on: string | null }> {
  const own = await signedOwn(ctx, form, subject); if (!own) throw badRequest('The member has no signed assessment that fits this form. Fill the form in by hand.');
  // Read as this person: a restricted answer they may not see is not copied, and says so.
  const { getResponse } = await import('../clinical/forms.js'); const seen = await getResponse(ctx, own.id); const def = seen.definition as FormDefinition; const answers = (seen.response.answers ?? {}) as Answers;
  const { facts } = await formContext(ctx, String(subject.member!.id), subject.episode ? String(subject.episode.id) : null); const asked = own.administered_on instanceof Date ? own.administered_on.toISOString() : String(own.administered_on ?? subject.today);
  const e = evaluateForm(def, own.answers, { ctx: facts, today: asked.slice(0, 10) }); const boxes = new Map(form.controls.map((c) => [c.name, c]));
  // Which letters the form can print is asked beforehand, once for all the words of the assessment.
  const letters = new Set([...JSON.stringify(own.answers)].filter((ch) => ch.charCodeAt(0) > 126)); const cannot = letters.size ? await printable([...letters].join('')) : [];
  const got = fromOwnAssessment(form, new Map(allFields(def).map((f) => [f.key, f])), answers, e, {
    fits: (name, text) => { const max = limits[name]?.maxLength; if (max !== undefined && text.length > max) return `Too long for the form, which allows ${count(max, 'character')}.`; const bad = [...new Set([...text])].filter((ch) => cannot.includes(ch)); return bad.length ? `The form cannot print ${bad.map((b) => `“${b}”`).join(', ')}.` : null; },
    day: (name, day) => writeDay(day, boxes.get(name)?.date ?? 'MM/DD/YYYY'), assessor: [own.signer_name, own.signer_credentials].filter(Boolean).join(', ') || null, age: ageOn(toDay(subject.member!.date_of_birth)!, asked.slice(0, 10)), label: (c: Control) => cleanLabel(c.asks && c.name.startsWith('Group') ? c.asks : boxName(c)) || inWords(c),
  });
  const last = before.assessment; const next: Entries = { ...before, text: { ...before.text }, checks: { ...before.checks }, by: { ...before.by } }; const at = (own.signed_at ? new Date(own.signed_at) : now()).toISOString(); const kept: string[] = []; let filled = 0; let changed = 0;
  const people = new Set(form.controls.filter((c) => c.fill === 'record' || c.fill === 'never').map((c) => c.name));
  for (const kind of ['text', 'checks'] as const) {
    const was = last?.filled[kind] ?? {}; const now_ = next[kind]; const names = new Set([...Object.keys(was), ...Object.keys(got[kind])]);
    for (const name of names) {
      if (people.has(name)) { delete got[kind][name]; continue; }
      const value = got[kind][name]; const there = before[kind][name]; const untouched = there !== undefined && was[name] === there;
      if (there === value) { if (value !== undefined) filled += 1; continue; }
      // Staff entered something else, answered No, or took out what had been filled in: that stands.
      if ((there !== undefined && !untouched) || (there === undefined && (was[name] !== undefined || before.answers?.[name]))) { if (value !== undefined) { kept.push(name); delete got[kind][name]; } continue; }
      if (value === undefined) { delete now_[name]; delete next.by![name]; } else { now_[name] = value; next.by![name] = { name: 'From the signed assessment', at }; filled += 1; } changed += 1;
    }
  }
  const taken = new Set([...Object.keys(next.text), ...Object.keys(next.checks)]); const same = (o: { name: string; value: string }) => last?.offers.some((x) => x.name === o.name && x.value === o.value);
  // An offer that a person took and that has changed since is offered again; the one on the form stays until they decide.
  const offers = got.offers.filter((o) => !people.has(o.name) && (!taken.has(o.name) || (last && !same(o) && next[o.kind === 'text' ? 'text' : 'checks'][o.name] !== o.value)));
  const aside = (last?.aside ?? []).filter((k) => got.open.some((o) => o.key === k && last?.open.some((x) => x.key === k && x.said === o.said)) || got.offers.some((o) => o.name === k && same(o)));
  next.assessment = { id: own.id, on: own.signed_at ? agencyDay(ctx, own.signed_at) : null, by: own.clinician_name ?? own.signer_name, mark: own.mark, at: now().toISOString(), filled: { text: got.text, checks: got.checks }, offers, open: got.open, alone: got.alone, aside };
  return { next, filled, changed, kept, id: own.id, on: next.assessment.on };
}

const given = (entries: Entries, box: string) => { const name = box.split('|')[0]!; return Boolean(entries.text[name] || entries.checks[name] || entries.answers?.[name]); };
/** What still waits for a person's answer. A question that prints Yes and No waits until each of its lines has one; one that only has boxes to check is answered with the first, and gone when somebody leaves it empty. */
export const openBoxes = (entries: Entries): OpenBox[] => (entries.assessment?.open ?? []).filter((o) => {
  if (entries.assessment!.aside.includes(o.key)) return false; const names = o.boxes.map((b) => b.split('|')[0]!); const lines = [...new Set(names.filter((n, i) => names.indexOf(n) !== i))];
  if (o.any) return !o.boxes.some((b) => given(entries, b));
  return lines.length ? lines.some((n) => !given(entries, n)) : !o.boxes.some((b) => given(entries, b));
});
/** What the app worked out or drafted, beside its box, until a person takes it or sets it aside. */
export function ownOffers(form: FormDef, entries: Entries): FormSuggestion[] {
  const a = entries.assessment; if (!a) return [];
  return a.offers.filter((o) => !a.aside.includes(o.name) && (o.kind === 'text' ? entries.text[o.name] : entries.checks[o.name]) !== o.value).flatMap((o) => {
    const c = form.controls.find((x) => x.name === o.name && (o.kind === 'text' || x.on === o.value)); if (!c) return []; const box = cleanLabel(boxName(c));
    return [{ id: `own:${o.name}`, control: c.on ? `${c.name}|${c.on}` : c.name, page: c.page, label: o.about, value: o.kind === 'text' ? o.value : box, now: o.kind === 'text' ? entries.text[o.name] ?? null : null, from: 'the assessment', ...(o.why ? { why: o.why } : {}), check: o.kind === 'check', take: true }];
  });
}
/** Sets an offer or an open question aside, or keeps what was taken over. */
export const setAside = (entries: Entries, key: string): Entries => (entries.assessment ? { ...entries, assessment: { ...entries.assessment, aside: [...new Set([...entries.assessment.aside, key])] } } : entries);

export interface AssessmentBehind { id: string; on: string | null; by: string | null; filled: number; /** The assessment changed after the form was filled from it, or a newer one is signed. */ changed: boolean; open: Array<OpenBox & { control: string; page: number }> }
/** Where the answers on a form came from, and whether that is still what the member's assessment says. `ready`: a signed assessment that this draft was not filled from yet. */
export async function assessmentBehind(ctx: Ctx, form: FormDef, subject: Subject, entries: Entries, draft: boolean): Promise<{ behind: AssessmentBehind | null; ready: { id: string; on: string | null } | null }> {
  const a: FromAssessment | undefined = entries.assessment; if (!a && !draft) return { behind: null, ready: null };
  const own = await signedOwn(ctx, form, subject); if (!a) return { behind: null, ready: own ? { id: own.id, on: own.signed_at ? agencyDay(ctx, own.signed_at) : null } : null };
  const open = draft ? openBoxes(entries).flatMap((o) => { const c = form.controls.find((x) => o.boxes.includes(x.on ? `${x.name}|${x.on}` : x.name)); return c ? [{ ...o, control: c.on ? `${c.name}|${c.on}` : c.name, page: c.page }] : []; }) : [];
  return { behind: { id: a.id, on: a.on, by: a.by, filled: Object.entries(a.filled.text).filter(([k, v]) => entries.text[k] === v).length + Object.entries(a.filled.checks).filter(([k, v]) => entries.checks[k] === v).length, changed: Boolean(own) && own!.mark !== a.mark, open }, ready: null };
}
/** Refused where the form is not one that can be filled. */
export function assertFillable(form: FormDef): void { if (!tableFor(form)) throw conflict('This form can’t be filled in from the assessment. Fill it in by hand.'); }
