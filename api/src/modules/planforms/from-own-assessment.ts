// Carries the answers of our own signed assessment onto the health plan's assessment form, so that nobody asks or types them twice.
//   copied    what was really answered, where the form asks the same
//   offers    what the app worked out or drafted, and what only comes close: on no form until a person takes it
//   open      what a person still has to answer: skipped, declined, or a printed question that means something else, with our answer beside it
// Pure: forms.ts reads the assessment with the person's own access and saves. Which box takes which answer is a table of its own for each form (own-to-form-c.ts, own-to-form-h.ts).
import { displayValue, isEmpty, isHidden, otherKey, splitNext, unanswered, type Answers, type FiredFinding, type FormEvaluation, type FormField } from '../clinical/forms-eval.js';
import type { Control, FormDef } from './maps.js';
import type { Table } from './own-table.js';
import * as formC from './own-to-form-c.js';
import * as formH from './own-to-form-h.js';

export interface Offer { name: string; kind: 'text' | 'check'; value: string; /** What it is about: the offers of one question are confirmed together. */ about: string; why?: string }
export type Speaker = 'member' | 'rep';
export interface OpenBox { key: string; /** The boxes that answer it. */ boxes: string[]; ask: string; /** What our assessment says about it. */ said: string | null; why: string | null; /** Its boxes are lines for different people: one answer is enough. */ any?: true; /** Some of its lines were answered. */ part?: true; /** Our answer on the member's line and on the representative's: a person says who gave it. */ lines?: Record<Speaker, Pick<Brought, 'text' | 'checks'>> }
export interface Brought { text: Record<string, string>; checks: Record<string, string>; offers: Offer[]; open: OpenBox[]; /** Boxes and lines whose answer or offer came from a question that a young person is asked in private. */ alone: string[] }
/** What the form keeps about where its answers came from (`entries.assessment`). */
export interface FromAssessment extends Pick<Brought, 'offers' | 'open'>, Partial<Pick<Brought, 'alone'>> { id: string; /** Signed on, and by whom. */ on: string | null; by: string | null; /** The fingerprint of the answers as they were then. */ mark: string; at: string; filled: { text: Record<string, string>; checks: Record<string, string> }; /** Offers and open questions that a person set aside. */ aside: string[] }

/** The table for this form. None: the form is filled in by hand, as before. */
const TABLES: Table[] = [formC, formH];
export const tableFor = (form: Pick<FormDef, 'sha256'>): Table | null => TABLES.find((t) => t.sha256 === form.sha256) ?? null;

const NOT_SAID = ['not_sure', 'not_today', 'declined'];
const HELP: Record<string, string> = { now: 'Wants help now', later: 'Wants help later' };
const sentence = (s: string) => (/[.!?]$/.test(s) ? s : `${s}.`);

export function fromOwnAssessment(form: FormDef, fields: Map<string, FormField>, answers: Answers, e: Pick<FormEvaluation, 'values' | 'visible' | 'rows'> & { findings: FiredFinding[] }, extra: { /** Fits the box and can be printed on it. */ fits: (name: string, text: string) => string | null; day: (name: string, day: string) => string; assessor: string | null; /** On the day of the assessment. */ age?: number | null; label: (box: Control) => string }): Brought {
  const t = tableFor(form); const out: Brought = { text: {}, checks: {}, offers: [], open: [], alone: [] }; if (!t) return out;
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
  const spoken = (q: string, also?: string) => { const more = also ? told(also) : ''; const line = [told(q), more && `For fun: ${more}`].filter(Boolean); return line.map((x) => (line.length > 1 ? sentence(x) : x)).join(' '); };
  const label = (q: string) => { const f = fields.get(q)!; return typeof f.label === 'string' ? f.label : f.label.en; };
  // ---- Writing.
  // `by`: the questions it comes from. One that a young person is asked in private makes the box one of theirs.
  const theirs = new Set<string>(); const mark = (box: string, by: string[]) => { if (by.some((q) => fields.get(q.split('.')[0]!)?.private)) theirs.add(box.split('|')[0]!); };
  const tick = (box: string, ...by: string[]) => { const c = controls.get(box); if (c?.on) { out.checks[c.name] = c.on; mark(box, by); } };
  const write = (q: string, name: string, text: string): void => { const c = controls.get(name); const clean = text.trim(); if (!c || !clean) return; const no = extra.fits(name, clean); if (no) out.open.push({ key: `${q}:${name}`, boxes: [name], ask: label(q), said: clean, why: no }); else { out.text[name] = clean; mark(name, [q]); } };
  const offer = (box: string, about: string, text?: string, why?: string, ...by: string[]) => { const c = controls.get(box); if (!c) return; mark(box, by); if (c.on) out.offers.push({ name: c.name, kind: 'check', value: c.on, about, ...(why ? { why } : {}) }); else if (text?.trim() && !extra.fits(box, text.trim())) out.offers.push({ name: c.name, kind: 'text', value: text.trim(), about, ...(why ? { why } : {}) }); };

  // ---- Copied as answered.
  const stillOpen = new Map<string, OpenBox>(); const copy = [...t.COPY];
  // Printed for the member and for the representative: our answer goes to who gave it. When both did, or nobody wrote it down, a person chooses the line.
  if (t.SPLIT) {
    const who = picked(t.SPLIT.who); const line = who.length === 1 && who[0] === t.SPLIT.member ? 'member' as const : who.length && !who.includes(t.SPLIT.member) ? 'rep' as const : null;
    for (const s of t.SPLIT.list) {
      if (line) { copy.push({ q: s.q, ...s[line], asked: [...(s.asked ?? []), ...(s[line].asked ?? [])] }); continue; }
      if (!shown(s.q)) continue; const text = s.member.boxes ? said(s.q) : told(s.q) || said(s.q); const answered = s.member.boxes ? real(s.q) : Boolean(told(s.q));
      if (!answered && (!s.member.boxes || fields.get(s.q)!.optional) && !isHidden(value(s.q))) continue; if (answered) s.asked?.forEach((b) => tick(b, s.q));
      const on = (x: typeof s.member): Pick<Brought, 'text' | 'checks'> | null => { const boxes = [...(x.asked ?? []), ...picked(s.q).flatMap((g) => x.boxes?.[g] ?? [])].map((b) => controls.get(b)).filter((c) => c?.on); const line = x.text ? spoken(s.q, x.also) : ''; if (x.boxes ? !picked(s.q).some((g) => x.boxes![g]) : !line || extra.fits(x.text!, line)) return null; return { text: x.text ? { [x.text]: line } : {}, checks: Object.fromEntries(boxes.map((c) => [c!.name, c!.on!])) }; };
      const lines = answered ? { member: on(s.member), rep: on(s.rep) } : null;
      out.open.push({ key: s.q, boxes: [s.member, s.rep].flatMap((x) => [...Object.values(x.boxes ?? {}).flat(), ...(x.text ? [x.text] : [])]), ask: label(s.q), said: text, why: answered ? t.SPLIT.why : null, any: true, ...(lines?.member && lines.rep ? { lines: { member: lines.member, rep: lines.rep } } : {}) });
    }
  }
  for (const f of copy) {
    const q = f.q.split('.')[0]!; if (!shown(q)) continue; const [, row] = f.q.split('.') as [string, string?]; if (row && e.rows[q] && !e.rows[q]!.includes(row)) continue;
    if (t.ONLY_IF[q] && !t.ONLY_IF[q]!.some(([k, a]) => String(value(k)) === a)) continue;
    const field = fields.get(q)!; const boxes = [...Object.values(f.boxes ?? {}).flat(), ...(f.text && !f.boxes ? [f.text] : [])];
    if (f.text && !f.boxes && !f.words && ['short_text', 'long_text'].includes(field.type) && !isHidden(value(q))) {
      const line = spoken(q, f.also); if (line) { f.asked?.forEach((b) => tick(b, q)); write(q, f.text, line); } continue;
    }
    if (!real(f.q)) {
      // Words that were left out are nobody's task; a question with choices is, unless it may stay empty.
      const v = value(f.q); if (!f.boxes && !isHidden(v)) continue; if (field.optional && isEmpty(v)) continue; const at = stillOpen.get(q);
      if (at) at.boxes.push(...boxes); else stillOpen.set(q, { key: q, boxes, ask: label(q), said: said(f.q), why: null, ...(row && (e.rows[q] ?? (field.rows ?? []).map((r) => r.key)).some((r) => real(`${q}.${r}`)) ? { part: true } : {}) }); continue;
    }
    f.asked?.forEach((b) => tick(b, q));
    if (!f.boxes && !f.words) { if (f.text) write(q, f.text, field.type === 'date' ? extra.day(f.text, String(value(q)).slice(0, 10)) : Number(value(q)).toLocaleString('en-US', { maximumFractionDigits: 2 })); continue; }
    const given = picked(f.q); const line = given.filter((g) => f.words?.includes(g) || (g === 'other' && f.text)); const none: string[] = [];
    for (const g of given) { const to = f.boxes?.[g]; if (to) to.forEach((b) => tick(b, q)); else if (!line.includes(g) && !t.NO_BOX.includes(g) && !t.CONFIRM.some((c) => c.q === q && c.boxes?.[g] !== undefined) && !t.OPEN.some((o) => o.q === q) && !copy.some((c) => c !== f && c.q === f.q && c.boxes?.[g]) && q !== 'services_connected') none.push(g); }
    if (line.length && f.text) { const own = String(answers[otherKey(q)] ?? '').trim(); const list = line.filter((g) => g !== 'other' || own).map((g) => words(q, g)); if (list.length) write(q, f.text, list.join(', ')); }
    if (none.length) out.open.push({ key: q, boxes, ask: label(q), said: none.map((g) => words(q, g)).join(', '), why: 'The form has no box for this answer.' });
  }
  const contact = value(t.EMERGENCY.q) as { name?: string; phone?: string; relationship?: string } | undefined;
  if (contact && !isHidden(contact) && real(t.EMERGENCY.q)) { const shape = displayValue(fields.get(t.EMERGENCY.q)!, { name: contact.name, phone: contact.phone }); write(t.EMERGENCY.q, t.EMERGENCY.who, shape); if (contact.relationship) write(t.EMERGENCY.q, t.EMERGENCY.relationship, String(contact.relationship)); }
  const goals = value(t.GOALS.q); if (Array.isArray(goals)) goals.slice(0, t.GOALS.rows.length).forEach((g, i) => write(t.GOALS.q, t.GOALS.rows[i]!, String((g as { goal?: unknown }).goal ?? '')));
  if (real(t.OTHER_EQUIPMENT.q)) { if (t.OTHER_EQUIPMENT.box) tick(t.OTHER_EQUIPMENT.box); write(t.OTHER_EQUIPMENT.q, t.OTHER_EQUIPMENT.text, said(t.OTHER_EQUIPMENT.q)!); }

  // ---- No Concerns Noted.
  const found = new Set(e.findings.flatMap((f) => [f.key, f.area]));
  const all = (q: string): string[] | null => { const f = fields.get(q); if (!f || !shown(q)) return []; if (f.type !== 'matrix') return real(q) ? picked(q) : null; const rows = e.rows[q] ?? (f.rows ?? []).map((r) => r.key); return rows.every((r) => real(`${q}.${r}`)) ? rows.map((r) => String(value(`${q}.${r}`))) : null; };
  for (const n of t.NOTHING) {
    const alone = n.or?.length && n.or.every(([q, a]) => String(value(q)) === a); const given = n.asked.map(([q, fine]) => ({ got: all(q), fine }));
    const clear = given.some((g) => g.got?.length) && given.every((g) => g.got !== null && g.got.every((x) => g.fine.includes(x))) && !(n.found ?? []).some((k) => found.has(k)) && !(n.blank ?? []).some((q) => !isEmpty(value(q)));
    if (!alone && !clear) continue; const by = n.asked.map(([q]) => q).filter((q) => shown(q)); if (n.confirm) offer(n.box, n.confirm.about, undefined, n.confirm.why, ...by); else tick(n.box, ...by);
  }

  // ---- To confirm.
  const living = picked('home_living')[0]; const mayBe = found.has('may_be_homeless');
  if (found.has('homeless')) offer(t.HOMELESS.yes, 'Homeless', undefined, `Living situation: ${said('home_living')}`); else if (living && living !== 'other' && !mayBe) offer(t.HOMELESS.no, 'Homeless', undefined, `Living situation: ${said('home_living')}`);
  else if (shown('home_living')) out.open.push({ key: 'homeless', boxes: [t.HOMELESS.yes, t.HOMELESS.no], ask: 'Homeless: yes or no?', said: said('home_living'), why: mayBe ? 'The answers may count as homeless.' : null });
  for (const f of t.CONFIRM) {
    const q = f.q; if (!real(q)) { if (f.why && f.boxes && shown(q) && !fields.get(q)!.optional && !copy.some((c) => c.q === q)) stillOpen.set(q, { key: q, boxes: Object.values(f.boxes).flat(), ask: t.ABOUT[q] ?? label(q), said: said(q), why: null }); continue; }
    if (!f.boxes) { offer(f.text!, t.ABOUT[q] ?? label(q), said(q) ?? '', f.why, q); continue; }
    for (const g of picked(q)) for (const box of f.boxes[g] ?? []) offer(box, t.ABOUT[q] ?? label(q), undefined, f.why, q);
  }
  for (const a of t.BY_AGE ?? []) {
    const got = picked(a.q)[0]; const row = extra.age === null || extra.age === undefined ? null : a.rows.find((x) => x.below === undefined || extra.age! < x.below)!;
    if (row && (got === 'yes' || got === 'no')) offer(row[got], a.about, undefined, a.why, a.q); else if (shown(a.q)) out.open.push({ key: a.q, boxes: (row ? [row] : a.rows).flatMap((x) => [x.yes, x.no]), ask: a.about, said: said(a.q), why: got ? a.why : null, any: true });
  }
  for (const a of t.ANY ?? []) {
    if (!shown(a.q)) continue; const rows = (e.rows[a.q] ?? (fields.get(a.q)!.rows ?? []).map((x) => x.key)).map((x) => (real(`${a.q}.${x}`) ? String(value(`${a.q}.${x}`)) : null)); if (!rows.length) continue;
    const boxes = rows.includes('yes') ? a.yes : rows.every((x) => x === 'no') ? a.no : null; if (boxes) boxes.forEach((b) => offer(b, a.about, undefined, a.why, a.q)); else out.open.push({ key: `any:${a.q}`, boxes: [...a.yes, ...a.no], ask: a.about, said: null, why: null });
  }
  for (const u of t.UNPICKED ?? []) { const got = picked(u.q); if (got.includes(u.has) && !got.includes(u.without)) offer(u.box, u.about, undefined, u.why, u.q); }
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
    if (text) offer(d.box, `Coordination of care: ${d.about.charAt(0).toLowerCase()}${d.about.slice(1)}`, text, undefined, ...[...lines.keys()].map((area) => `${area}_next`));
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
  out.alone = [...theirs].filter((n) => out.text[n] || out.checks[n] || out.offers.some((o) => o.name === n));
  const place = (o: OpenBox) => { const c = controls.get(o.boxes[0]!)!; return c.page * 10_000 - c.y; }; out.open.sort((a, b) => place(a) - place(b)); return out;
}
