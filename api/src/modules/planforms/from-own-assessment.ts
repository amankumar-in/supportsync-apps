// Carries the answers of our own signed assessment onto the health plan's assessment form, so that nobody asks or types them twice.
//   copied    what was really answered, where the form asks the same
//   offers    what the app worked out or drafted, and what only comes close: on no form until a person takes it
//   open      what a person still has to answer: skipped, declined, or a printed question that means something else, with our answer beside it
// Pure: forms.ts reads the assessment with the person's own access and saves. Which box takes which answer is a table of its own for each form (own-to-form-c.ts).
import { displayValue, isEmpty, isHidden, otherKey, splitNext, unanswered, type Answers, type FiredFinding, type FormEvaluation, type FormField } from '../clinical/forms-eval.js';
import type { Control, FormDef } from './maps.js';
import * as formC from './own-to-form-c.js';

export interface Offer { name: string; kind: 'text' | 'check'; value: string; /** What it is about: the offers of one question are confirmed together. */ about: string; why?: string }
export interface OpenBox { key: string; /** The boxes that answer it. */ boxes: string[]; ask: string; /** What our assessment says about it. */ said: string | null; why: string | null }
export interface Brought { text: Record<string, string>; checks: Record<string, string>; offers: Offer[]; open: OpenBox[] }
/** What the form keeps about where its answers came from (`entries.assessment`). */
export interface FromAssessment extends Pick<Brought, 'offers' | 'open'> { id: string; /** Signed on, and by whom. */ on: string | null; by: string | null; /** The fingerprint of the answers as they were then. */ mark: string; at: string; filled: { text: Record<string, string>; checks: Record<string, string> }; /** Offers and open questions that a person set aside. */ aside: string[] }

/** The table for this form. None: the form is filled in by hand, as before. */
export const tableFor = (form: Pick<FormDef, 'sha256'>) => (form.sha256 === formC.sha256 ? formC : null);

const NOT_SAID = ['not_sure', 'not_today', 'declined'];
const HELP: Record<string, string> = { now: 'Wants help now', later: 'Wants help later' };
const sentence = (s: string) => (/[.!?]$/.test(s) ? s : `${s}.`);

export function fromOwnAssessment(form: FormDef, fields: Map<string, FormField>, answers: Answers, e: Pick<FormEvaluation, 'values' | 'visible' | 'rows'> & { findings: FiredFinding[] }, extra: { /** Fits the box and can be printed on it. */ fits: (name: string, text: string) => string | null; day: (name: string, day: string) => string; assessor: string | null; label: (box: Control) => string }): Brought {
  const t = tableFor(form); const out: Brought = { text: {}, checks: {}, offers: [], open: [] }; if (!t) return out;
  const controls = new Map(form.controls.map((c) => [c.on ? `${c.name}|${c.on}` : c.name, c]));
  // ---- Reading an answer. A question that was not asked, was hidden by another answer, or is restricted to others says nothing here.
  const shown = (q: string) => e.visible[q] !== false && fields.has(q);
  const value = (path: string): unknown => { const [q, row] = path.split('.') as [string, string?]; if (!shown(q)) return undefined; const v = isHidden(answers[q]) ? answers[q] : e.values[q]; return row && !isHidden(v) ? (v as Record<string, unknown> | undefined)?.[row] : v; };
  const real = (path: string) => { const v = value(path); const f = fields.get(path.split('.')[0]!); return !isEmpty(v) && !isHidden(v) && !NOT_SAID.includes(String(v)) && (path.includes('.') || !f || !unanswered(f, v)); };
  const picked = (path: string): string[] => { if (!real(path)) return []; const v = value(path); return (Array.isArray(v) ? v : [v]).map(String); };
  const words = (q: string, choice: string) => { const f = fields.get(q)!; const own = String(answers[otherKey(q)] ?? '').trim(); return choice === 'other' && own ? own : displayValue({ ...f, type: 'single_choice' }, choice); };
  const said = (path: string): string | null => { const [q, row] = path.split('.') as [string, string?]; const v = value(path); if (isHidden(v)) return 'Restricted'; if (isEmpty(v)) return null; if (Array.isArray(v) && fields.get(q)!.options) return v.map((x) => words(q, String(x))).join(', '); return row ? words(q, String(v)) : String(v) === 'other' ? words(q, 'other') : displayValue(fields.get(q)!, v); };
  // A question in the member's own words also counts what they picked from its ideas.
  const told = (q: string): string => {
    const ideas = [...fields.values()].find((f) => f.ideasFor === q); const chosen = ideas && real(ideas.key) ? picked(ideas.key).filter((x) => !NOT_SAID.includes(x) && !ideas.options?.find((o) => String(o.value) === x)?.exclusive).map((x) => words(ideas.key, x)) : [];
    const own = real(q) ? displayValue(fields.get(q)!, value(q)).trim() : ''; return [chosen.join(', '), own].filter(Boolean).map((x, i, a) => (a.length > 1 && i === 0 ? sentence(x) : x)).join(' ');
  };
  const label = (q: string) => { const f = fields.get(q)!; return typeof f.label === 'string' ? f.label : f.label.en; };
  // ---- Writing.
  const tick = (box: string) => { const c = controls.get(box); if (c?.on) out.checks[c.name] = c.on; };
  const write = (q: string, name: string, text: string): void => { const c = controls.get(name); const clean = text.trim(); if (!c || !clean) return; const no = extra.fits(name, clean); if (no) out.open.push({ key: `${q}:${name}`, boxes: [name], ask: label(q), said: clean, why: no }); else out.text[name] = clean; };
  const offer = (box: string, about: string, text?: string, why?: string) => { const c = controls.get(box); if (!c) return; if (c.on) out.offers.push({ name: c.name, kind: 'check', value: c.on, about, ...(why ? { why } : {}) }); else if (text?.trim() && !extra.fits(box, text.trim())) out.offers.push({ name: c.name, kind: 'text', value: text.trim(), about, ...(why ? { why } : {}) }); };

  // ---- Copied as answered.
  const stillOpen = new Map<string, OpenBox>();
  for (const f of t.COPY) {
    const q = f.q.split('.')[0]!; if (!shown(q)) continue; const [, row] = f.q.split('.') as [string, string?]; if (row && e.rows[q] && !e.rows[q]!.includes(row)) continue;
    if (t.ONLY_IF[q] && !t.ONLY_IF[q]!.some(([k, a]) => String(value(k)) === a)) continue;
    const field = fields.get(q)!; const boxes = [...Object.values(f.boxes ?? {}).flat(), ...(f.text && !f.boxes ? [f.text] : [])];
    if (f.text && !f.boxes && !f.words && ['short_text', 'long_text'].includes(field.type) && !isHidden(value(q))) {
      const text = told(q); const also = f.also ? told(f.also) : ''; const line = [text, also && `For fun: ${also}`].filter(Boolean); if (line.length) { if (f.asked) tick(f.asked); write(q, f.text, line.map((x) => (line.length > 1 ? sentence(x) : x)).join(' ')); } continue;
    }
    if (!real(f.q)) {
      // Words that were left out are nobody's task; a question with choices is, unless it may stay empty.
      const v = value(f.q); if (!f.boxes && !isHidden(v)) continue; if (field.optional && isEmpty(v)) continue; const at = stillOpen.get(q);
      if (at) at.boxes.push(...boxes); else stillOpen.set(q, { key: q, boxes, ask: label(q), said: said(f.q), why: null }); continue;
    }
    if (f.asked) tick(f.asked);
    if (!f.boxes && !f.words) { if (f.text) write(q, f.text, field.type === 'date' ? extra.day(f.text, String(value(q)).slice(0, 10)) : Number(value(q)).toLocaleString('en-US', { maximumFractionDigits: 2 })); continue; }
    const given = picked(f.q); const line = given.filter((g) => f.words?.includes(g) || (g === 'other' && f.text)); const none: string[] = [];
    for (const g of given) { const to = f.boxes?.[g]; if (to) to.forEach(tick); else if (!line.includes(g) && !t.NO_BOX.includes(g) && !t.CONFIRM.some((c) => c.q === q && c.boxes?.[g] !== undefined) && !t.OPEN.some((o) => o.q === q) && q !== 'services_connected') none.push(g); }
    if (line.length && f.text) { const own = String(answers[otherKey(q)] ?? '').trim(); const list = line.filter((g) => g !== 'other' || own).map((g) => words(q, g)); if (list.length) write(q, f.text, list.join(', ')); }
    if (none.length) out.open.push({ key: q, boxes, ask: label(q), said: none.map((g) => words(q, g)).join(', '), why: 'The form has no box for this answer.' });
  }
  const contact = value(t.EMERGENCY.q) as { name?: string; phone?: string; relationship?: string } | undefined;
  if (contact && !isHidden(contact) && real(t.EMERGENCY.q)) { const shape = displayValue(fields.get(t.EMERGENCY.q)!, { name: contact.name, phone: contact.phone }); write(t.EMERGENCY.q, t.EMERGENCY.who, shape); if (contact.relationship) write(t.EMERGENCY.q, t.EMERGENCY.relationship, String(contact.relationship)); }
  const goals = value(t.GOALS.q); if (Array.isArray(goals)) goals.slice(0, t.GOALS.rows.length).forEach((g, i) => write(t.GOALS.q, t.GOALS.rows[i]!, String((g as { goal?: unknown }).goal ?? '')));
  if (real(t.OTHER_EQUIPMENT.q)) { tick(t.OTHER_EQUIPMENT.box); write(t.OTHER_EQUIPMENT.q, t.OTHER_EQUIPMENT.text, said(t.OTHER_EQUIPMENT.q)!); }

  // ---- No Concerns Noted.
  const found = new Set(e.findings.flatMap((f) => [f.key, f.area]));
  const all = (q: string): string[] | null => { const f = fields.get(q); if (!f || !shown(q)) return []; if (f.type !== 'matrix') return real(q) ? picked(q) : null; const rows = e.rows[q] ?? (f.rows ?? []).map((r) => r.key); return rows.every((r) => real(`${q}.${r}`)) ? rows.map((r) => String(value(`${q}.${r}`))) : null; };
  for (const n of t.NOTHING) {
    const alone = n.or?.length && n.or.every(([q, a]) => String(value(q)) === a); const given = n.asked.map(([q, fine]) => ({ got: all(q), fine }));
    const clear = given.some((g) => g.got?.length) && given.every((g) => g.got !== null && g.got.every((x) => g.fine.includes(x))) && !(n.found ?? []).some((k) => found.has(k)) && !(n.blank ?? []).some((q) => !isEmpty(value(q)));
    if (!alone && !clear) continue; if (n.confirm) offer(n.box, 'Housing', undefined, 'No housing need was found.'); else tick(n.box);
  }

  // ---- To confirm.
  const living = picked('home_living')[0]; const mayBe = found.has('may_be_homeless');
  if (found.has('homeless')) offer(t.HOMELESS.yes, 'Homeless', undefined, `Living situation: ${said('home_living')}`); else if (living && living !== 'other' && !mayBe) offer(t.HOMELESS.no, 'Homeless', undefined, `Living situation: ${said('home_living')}`);
  else if (shown('home_living')) out.open.push({ key: 'homeless', boxes: [t.HOMELESS.yes, t.HOMELESS.no], ask: 'Homeless: yes or no?', said: said('home_living'), why: mayBe ? 'The answers may count as homeless.' : null });
  for (const f of t.CONFIRM) {
    const q = f.q; if (!real(q)) continue; if (!f.boxes) { offer(f.text!, t.ABOUT[q] ?? label(q), said(q) ?? ''); continue; }
    for (const g of picked(q)) for (const box of f.boxes[g] ?? []) offer(box, t.ABOUT[q] ?? label(q));
  }
  const listed = new Set(t.COPY.filter((f) => f.q === 'services_connected').flatMap((f) => Object.keys(f.boxes ?? {}))); const own = String(answers[otherKey('services_connected')] ?? '').trim();
  const more = picked('services_connected').filter((g) => !listed.has(g) && g !== 'regional_center' && !t.NO_BOX.includes(g) && (g !== 'other' || own)).map((g) => words('services_connected', g));
  if (more.length) { offer(t.OTHER_SERVICES.box, 'Other services'); offer(t.OTHER_SERVICES.text, 'Other services', more.join(', ')); }
  if (extra.assessor) offer(t.ASSESSOR, 'Name of the assessor', extra.assessor);
  // The next steps that were agreed, area by area. Where several boxes share an area, a step goes to the box of the finding it belongs to.
  const claimed = new Set(t.DRAFTS.flatMap((d) => d.found ?? [])); const steps = (area: string) => { const v = value(`${area}_next`); if (typeof v !== 'string' || isHidden(v)) return []; const known = e.findings.filter((f) => f.area === area).flatMap((f) => [f.step, ...(f.more ?? [])]).filter((s): s is string => Boolean(s)); const { picked: chosen, own: rest } = splitNext(v.trim(), known); return [...chosen, rest.trim()].filter(Boolean); };
  const isOf = (step: string, f: FiredFinding) => [f.step, ...(f.more ?? [])].includes(step);
  for (const d of t.DRAFTS) {
    const lines = new Map<string, string[]>(); const add = (area: string, list: string[]) => { if (list.length) lines.set(area, [...(lines.get(area) ?? []), ...list]); };
    for (const area of d.areas ?? []) add(area, steps(area));
    for (const f of e.findings.filter((x) => d.found?.includes(x.key))) add(f.area, steps(f.area).filter((s) => isOf(s, f) && !lines.get(f.area)?.includes(s)));
    if (d.rest) add(d.rest, steps(d.rest).filter((s) => !e.findings.some((f) => f.area === d.rest && claimed.has(f.key) && isOf(s, f))));
    const text = [...lines].map(([area, list]) => [HELP[String(value(`${area}_help`))], `Next: ${list.map((s) => s.replace(/\.$/, '')).join('; ')}`].filter(Boolean).map((s) => sentence(s!)).join(' ')).join('\n');
    if (text) offer(d.box, `Coordination of care: ${d.about.charAt(0).toLowerCase()}${d.about.slice(1)}`, text);
  }

  // ---- For a person to answer.
  for (const o of t.OPEN) {
    if (!shown(o.q)) continue; const got = picked(o.q); if ((!fields.get(o.q)!.options && fields.get(o.q)!.type !== 'yes_no' && !got.length) || o.unless?.some((x) => got.includes(x)) || (o.only && !o.only.some((x) => got.includes(x)))) continue;
    out.open.push({ key: `other:${o.q}`, boxes: o.boxes, ask: extra.label(controls.get(o.boxes[0]!)!), said: o.only ? got.filter((x) => o.only!.includes(x)).map((x) => words(o.q, x)).join(', ') : said(o.q), why: o.why }); stillOpen.delete(o.q);
  }
  const groups = picked('eligibility_populations');
  for (const p of t.POPULATIONS) { const speaks = e.findings.filter((f) => p.found.includes(f.key)).map((f) => f.words); if (!speaks.length && !p.picked.some((x) => groups.includes(x))) continue; out.open.push({ key: `population:${p.box}`, boxes: [p.box], ask: extra.label(controls.get(p.box)!), said: [...(p.picked.some((x) => groups.includes(x)) ? ['Picked in the assessment'] : []), ...speaks].join('. '), why: 'Only a person checks a population of focus.' }); }
  out.open.push(...stillOpen.values()); for (const o of out.open) o.boxes = [...new Set(o.boxes)];
  // One answer has one place: what was copied is not offered again, and an open question without a box on this form is none.
  out.offers = out.offers.filter((o) => (o.kind === 'text' ? !out.text[o.name] : !out.checks[o.name])); out.open = out.open.filter((o) => o.boxes.some((b) => controls.has(b)));
  const place = (o: OpenBox) => { const c = controls.get(o.boxes[0]!)!; return c.page * 10_000 - c.y; }; out.open.sort((a, b) => place(a) - place(b)); return out;
}
