// The work on a plan's form in the console: add the file, decide what every box is filled from, have a second person approve it, and put it in use. The matcher only proposes.
// A named person decides each box; signature boxes are closed; one plan's form never takes its answers from the same plan's own confirmations; an active map never changes.
import { keepFile } from '../../../platform/kept-files.js';
import { z } from 'zod';
import { query, transaction } from '../../../db/client.js';
import { dayIn } from '../../../lib/agency-date.js';
import { now } from '../../../lib/clock.js';
import { badRequest, conflict, forbidden, notFound } from '../../../lib/errors.js';
import { count } from '../../../lib/words.js';
import { consoleAudit, type Operator } from '../../platform-console/access.js';
import { getSetting } from '../../platform-console/readiness/cells.js';
import { planById, programByKey, PROGRAMS } from '../../platform-console/registry.js';
import { getPicklist } from '../../../platform/registry.js';
import { planService } from '../../programs/services-list.js';
import { transform } from '../facts.js';
import type { FormDef } from '../maps.js';
import { fill, readBack } from '../pdf.js';
import { fieldByPath } from './fields.js';
import { asked, boxKey, compare, inventory, labelOf, type Box } from './inventory.js';
import { BUILT_IN_MEMORY, conformance, elementById, NEVER, proposePlain, proposeReferral, whose, type Proposal, type Remembered } from './matcher.js';
import { formOf, freshLibrary, log, logOf, mapsOf, template, templateBytes, templates, type Check, type Decision, type FormMap, type Template, type Use } from './store.js';

export const KINDS = { referral: 'Referral', screening: 'Screening', assessment: 'Assessment', care_plan: 'Care plan', discontinuation: 'Discontinuation', consent: 'Consent', authorization: 'Authorization request', reference: 'Reference' } as const;
const today = () => dayIn(null, now());
/** Two people: whoever submits a map does not approve it. Turned off only by a setting of the operator. */
const twoPeople = () => getSetting<boolean>('forms_two_people', true);
const say = (o: Operator, action: string, summary: string, target: string, reason?: string | null) => consoleAudit(o, { action: `forms.${action}`, area: 'forms', target, summary, reason: reason ?? null });
const named = (t: Pick<Template, 'title' | 'number' | 'edition'>) => `“${t.title}”${t.number || t.edition ? ` (${t.number || t.edition})` : ''}`;

export const Details = z.object({
  title: z.string().trim().min(3, 'Form name is required.').max(200), plan_id: z.string().max(10).nullish().transform((v) => v || null), program: z.string().min(1, 'Program is required.').max(40), kind: z.enum(Object.keys(KINDS) as [keyof typeof KINDS, ...Array<keyof typeof KINDS>], 'Type is required.'),
  number: z.string().trim().max(80).nullish().transform((v) => v || null), edition: z.string().trim().max(80).nullish().transform((v) => v || null), language: z.string().trim().min(2, 'Language is required.').max(60).default('English'), url: z.union([z.literal(''), z.url('Enter the full address of the file.')]).nullish().transform((v) => v || null), landing_page: z.union([z.literal(''), z.url('Enter the full address of the page.')]).nullish().transform((v) => v || null),
  channel: z.string().trim().max(400).nullish().transform((v) => v || null), needs_auth: z.boolean().default(false), age_min: z.number().int().min(0).max(120).nullish().transform((v) => v ?? null), age_max: z.number().int().min(0).max(200).nullish().transform((v) => v ?? null), signed: z.boolean().default(false), requirement: z.enum(['required', 'optional', 'conditional']).nullish().transform((v) => v ?? null), requirement_source: z.string().trim().max(300).nullish().transform((v) => v || null),
  for_referrer: z.enum(['contracted', 'other']).nullish().transform((v) => v ?? null), for_counties: z.array(z.string().max(60)).max(58).nullish().transform((v) => (v?.length ? v : null)), for_service: z.string().max(60).nullish().transform((v) => v || null), for_product: z.string().max(40).nullish().transform((v) => v || null),
  flatten: z.boolean().default(false), provenance: z.string().trim().max(400).nullish().transform((v) => v || null), watch: z.enum(['automatic', 'person']).default('person'), visit_days: z.number().int().min(30).max(366).default(90),
});
export type DetailsInput = z.output<typeof Details>;
function checkDetails(d: DetailsInput): void {
  if (d.for_service && planService(d.for_service)?.program !== d.program) throw badRequest('That service is not part of this program.'); if (d.for_product && !getPicklist('payer_type')?.options.some((o) => o.value === d.for_product)) throw badRequest('That product line is not on the list.'); if (d.for_counties?.some((c) => !getPicklist('county_ca')?.options.some((o) => o.value === c))) throw badRequest('A county is not on the list.');
  if (d.plan_id && !planById(d.plan_id)) throw badRequest('That health plan is not on the list.'); if (!PROGRAMS.some((p) => p.recordType === d.program)) throw badRequest('Program is required.');
  if (d.age_min !== null && d.age_max !== null && d.age_min > d.age_max) throw badRequest('The lowest age is above the highest.'); if (d.watch === 'automatic' && !d.url?.startsWith('https://')) throw badRequest('Only a secure address (https) can be checked automatically.'); if (d.requirement === 'required' && !d.requirement_source) throw badRequest('Source of the requirement is required.');
}
const slug = (s: string) => s.toUpperCase().normalize('NFD').replace(/[^A-Z0-9]+/g, '-').replace(/^-|-$/g, '').slice(0, 36);

async function memory(): Promise<Remembered[]> { return [...BUILT_IN_MEMORY, ...(await query<{ plan_id: string; element: string; label: string }>(`select plan_id, element, label from pf_memory`)).map((m): Remembered => [m.plan_id, m.element, m.label])]; }
async function propose(t: Pick<Template, 'program' | 'kind' | 'plan_id'>, boxes: Box[]): Promise<Record<string, Proposal>> {
  const open = boxes.filter((b) => b.type !== 'signature' && b.type !== 'button'); const words = asked(open); const people = open.map((b, i) => whose(words[i]!, b.name, b.section)); const out = t.program === 'ecm' && t.kind === 'referral' ? proposeReferral(words, await memory(), t.plan_id, people) : words.map((w, i) => proposePlain(w, people[i]));
  return Object.fromEntries(open.map((b, i) => [boxKey(b), out[i]!]));
}
/** Signature boxes and buttons need no decision: nobody can choose anything else for them. */
const closed = (boxes: Box[], by: string): Record<string, Decision> => Object.fromEntries(boxes.filter((b) => b.type === 'signature' || b.type === 'button').map((b) => [boxKey(b), { use: b.type === 'signature' ? 'never' : 'plan', how: 'changed', by, at: now().toISOString() } satisfies Decision]));

/** Adds a file: a new form, or the next edition of one. It waits until its boxes are decided; it is never the current edition by itself. */
export async function addTemplate(o: Operator, d: DetailsInput, bytes: Buffer, more: { replaces?: string | null; how: 'person' | 'automatic' }): Promise<{ id: string }> {
  checkDetails(d); const old = more.replaces ? await template(more.replaces) : null; const inv = await inventory(bytes);
  const [same] = await query<{ id: string; title: string; status: string; plan_id: string | null }>(`select id, title, status, plan_id from pf_template where sha256 = $1 and status <> 'rejected' limit 1`, [inv.sha256]);
  if (same) throw conflict(same.plan_id === (old?.plan_id ?? d.plan_id) ? `This file was already added as “${same.title}”.` : `This file is “${same.title}” of ${same.plan_id ? planById(same.plan_id)?.shortName ?? 'another plan' : 'the state'}. One plan’s form is never used for another plan.`);
  if (!inv.fillable) throw badRequest('This PDF is protected and can’t be filled in. Agencies can complete it manually.'); if (!old && !d.url && !d.provenance) throw badRequest('File source is required (web address, or who sent it and when).');
  const set = old?.set_key ?? (d.plan_id === 'P06' ? 'cencal_ecm' : d.plan_id ? `plan_${d.plan_id.toLowerCase()}` : 'state'); let key = old?.form_key ?? (slug(d.number || d.title) || 'FORM');
  if (!old) for (let n = 2; (await query(`select 1 from pf_template where set_key = $1 and form_key = $2`, [set, key])).length; n++) key = `${slug(d.number || d.title)}-${n}`;
  const at = now(); const [row] = await query<{ id: string }>(`insert into pf_template (set_key, form_key, plan_id, program, kind, title, number, edition, language, url, landing_page, channel, needs_auth, age_min, age_max, signed, requirement, requirement_source, flatten, sha256, bytes, size, pages, boxes, page_text, provenance, retrieved_on, added_by, added_by_name, added_at, replaces, watch, visit_days, visited_on, visited_by_name, for_referrer, for_counties, for_service, for_product)
    values ($1,$2,$3,$4,$5,$6,$7,$8,$9,$10,$11,$12,$13,$14,$15,$16,$17,$18,$19,$20,$21,$22,$23,$24,$25,$26,$27,$28,$29,$30,$31,$32,$33,$34,$35,$36,$37,$38,$39) returning id`,
    [set, key, old?.plan_id ?? d.plan_id, d.program, d.kind, d.title, d.number, d.edition, d.language, d.url, d.landing_page, d.channel, d.needs_auth, d.age_min, d.age_max, d.signed || inv.boxes.some((b) => b.type === 'signature'), d.requirement, d.requirement_source, d.flatten, inv.sha256, await keepFile(null, bytes), bytes.length, inv.pages, JSON.stringify(inv.boxes), JSON.stringify(inv.text), d.provenance ?? (more.how === 'automatic' ? 'Fetched from the publisher’s address' : `Saved from the publisher by ${o.user.name}`), today(), o.user.id, o.user.name, at, old?.id ?? null, d.watch, d.visit_days, today(), o.user.name, d.for_referrer, d.for_counties && JSON.stringify(d.for_counties), d.for_service, d.for_product]);
  const id = row!.id; if (!inv.flat) await startMap(await template(id), o.user.name, old);
  await log(id, o.user.name, 'staged', `${old ? 'New edition' : 'Form'} added: ${count(inv.boxes.length, 'box', 'boxes')} on ${count(inv.pages, 'page')}`, { sha256: inv.sha256, how: more.how }); await say(o, 'add', `Added ${named(d)}${old ? ' as a new edition' : ''}; needs field mapping`, id); return { id };
}
/** The first draft of a map: decisions of the edition before it are carried over where the box and its printed words are the same; the rest is proposed. */
async function startMap(t: Template, by: string, from: Template | null): Promise<void> {
  const [version] = await query<{ n: number }>(`select coalesce(max(version), 0)::int + 1 as n from pf_map where template_id = $1`, [t.id]); const decisions = closed(t.boxes, by);
  const before = from ? (await mapsOf(from.id)).find((m) => m.status === 'active' || m.status === 'retired') : null; if (from && before) for (const key of from.id === t.id ? Object.keys(before.decisions) : compare(from.boxes, t.boxes).same) { const d = before.decisions[key]; if (d && !decisions[key]) decisions[key] = from.id === t.id ? d : { ...d, how: 'carried' }; }
  await query(`insert into pf_map (template_id, version, decisions, proposals, started_at, started_by_name) values ($1,$2,$3,$4,$5,$6)`, [t.id, version!.n, JSON.stringify(decisions), JSON.stringify(await propose(t, t.boxes)), now(), by]);
}
export async function editDetails(o: Operator, id: string, d: DetailsInput): Promise<void> {
  checkDetails(d); const t = await template(id); if (t.built_in) throw conflict('This is a built-in form. Add its next edition instead.'); if (t.status === 'retired' || t.status === 'rejected') throw conflict('This edition is no longer in use.'); if (d.plan_id !== t.plan_id) throw conflict('The plan of a form cannot be changed. Add the file for the other plan.');
  if (t.status === 'active' && (d.needs_auth !== t.needs_auth || d.age_min !== t.age_min || d.age_max !== t.age_max || d.kind !== t.kind || d.program !== t.program || d.for_referrer !== t.for_referrer || d.for_service !== t.for_service || d.for_product !== t.for_product || JSON.stringify(d.for_counties ?? null) !== JSON.stringify(t.for_counties ?? null))) throw conflict('Program, type, ages, whom the form is for and the authorization rule are part of what was approved. Add them with the next edition.');
  await query(`update pf_template set title = $2, program = $3, kind = $4, number = $5, edition = $6, language = $7, url = $8, landing_page = $9, channel = $10, needs_auth = $11, age_min = $12, age_max = $13, signed = $14, requirement = $15, requirement_source = $16, flatten = $17, provenance = coalesce($18, provenance), watch = $19, visit_days = $20, for_referrer = $21, for_counties = $22, for_service = $23, for_product = $24 where id = $1`,
    [id, d.title, d.program, d.kind, d.number, d.edition, d.language, d.url, d.landing_page, d.channel, d.needs_auth, d.age_min, d.age_max, d.signed || t.boxes.some((b) => b.type === 'signature'), d.requirement, d.requirement_source, d.flatten, d.provenance, d.watch, d.visit_days, d.for_referrer, d.for_counties && JSON.stringify(d.for_counties), d.for_service, d.for_product]);
  await log(id, o.user.name, 'details', 'Details changed'); await say(o, 'edit', `Changed the details of ${named(d)}`, id); await freshLibrary(true);
}

// ---------- The map ----------

const working = async (id: string, status: FormMap['status'] = 'draft') => { const t = await template(id); const m = (await mapsOf(id)).find((x) => x.status === status); if (!m) throw conflict(status === 'draft' ? 'This map is not open for changes.' : 'This map is not waiting for approval.'); return { t, m }; };
export interface DecideInput { key: string; action: 'accept' | 'change' | 'clear'; use?: Use; field?: string | null; value?: string | null; attests?: string | null; element?: string | null }
/** One box at a time. There is no way to accept everything: a proposal is a guess until somebody has read the box. */
export async function decide(o: Operator, id: string, input: DecideInput): Promise<void> {
  const { t, m } = await working(id); const box = t.boxes.find((b) => boxKey(b) === input.key); if (!box) throw notFound('Box'); if (box.type === 'signature' || box.type === 'button') throw badRequest(box.type === 'signature' ? 'Signature boxes are never filled, so no decision is needed.' : 'A button is not filled.');
  const decisions = { ...m.decisions }; const p = m.proposals[input.key]; const stamp = { by: o.user.name, at: now().toISOString() };
  if (input.action === 'clear') delete decisions[input.key];
  else if (input.action === 'accept') { if (!p || (!p.field && !p.element)) throw badRequest('Nothing was proposed for this box. Choose its data source.'); decisions[input.key] = { ...asDecision(box, p), how: 'accepted', ...stamp }; }
  else {
    const use = input.use; if (!use || !['record', 'attested', 'staff', 'plan'].includes(use)) throw badRequest('Choose this box’s data source.'); if (input.element && !elementById.has(input.element)) throw badRequest('That is not an element of the DHCS referral standard.'); const element = input.element ? { element: input.element } : {};
    if (use !== 'record') { if (use === 'attested' && box.type !== 'check') throw badRequest('Only a checkbox can be checked by a reviewer.'); decisions[input.key] = { use, ...(use === 'attested' ? { attests: input.attests === 'exclusion_screen' ? 'exclusion_screen' : 'population_of_focus' } : {}), ...element, how: 'changed', ...stamp }; }
    else decisions[input.key] = { use, ...recordRule(box, input.field, input.value), ...element, how: 'changed', ...stamp };
  }
  await query(`update pf_map set decisions = $2, checks = null where id = $1 and status = 'draft'`, [m.id, JSON.stringify(decisions)]);
}
function recordRule(box: Box, path: string | null | undefined, value: string | null | undefined): Pick<Decision, 'field' | 'value' | 'transform'> {
  const f = path ? fieldByPath.get(path) : null; if (!f) throw badRequest('Choose the source field.');
  if (box.type !== 'check') { if (f.choices) throw badRequest(`“${f.label}” is a choice field. It fills checkboxes, not text.`); return { field: f.path, transform: f.transform }; }
  if (!f.choices) throw badRequest(`“${f.label}” is a text field. It can’t fill a checkbox.`); if (!f.choices.some((c) => c.value === value)) throw badRequest('Choose the answer that checks this box.'); return { field: f.path, value: value!, transform: 'tick' };
}
/** What accepting a proposal means: a record field where the product holds one, a reviewer's tick for the criteria of a population, staff for the rest. */
function asDecision(box: Box, p: Proposal): Pick<Decision, 'use' | 'field' | 'value' | 'transform' | 'attests' | 'element'> {
  const element = p.element ? { element: p.element } : {}; const f = p.field ? fieldByPath.get(p.field) : null; const criteria = /^[34][A-G]\./.test(p.element ?? '');
  if (f && box.type !== 'check' && !f.choices) return { use: 'record', field: f.path, transform: f.transform, ...element };
  if (f?.choices && box.type === 'check') { const words = `${box.on ?? ''} ${labelOf(box)}`.toLowerCase(); const hit = f.choices.filter((c) => words.includes(c.label.toLowerCase()) || words.includes(c.value)); if (hit.length === 1) return { use: 'record', field: f.path, value: hit[0]!.value, transform: 'tick', ...element }; }
  return criteria && box.type === 'check' ? { use: 'attested', attests: 'population_of_focus', ...element } : { use: 'staff', ...element };
}

/** The tests of a map. Each can fail by itself and names the box. A map with a failed test cannot be submitted, approved or put in use. */
export async function checkMap(t: Template, m: Pick<FormMap, 'id' | 'version' | 'decisions'>): Promise<Check[]> {
  const bytes = await templateBytes(t.sha256); const keys = t.boxes.map(boxKey); const name = (key: string) => { const b = t.boxes.find((x) => boxKey(x) === key); return b ? `page ${b.page}, ${labelOf(b) || b.name}` : key; }; const some = (list: string[]) => (list.length ? `${list.slice(0, 5).map(name).join('; ')}${list.length > 5 ? ` and ${list.length - 5} more` : ''}` : null);
  const twice = [...new Set(keys.filter((k, i) => keys.indexOf(k) !== i))]; const open = keys.filter((k) => !m.decisions[k]); const extra = Object.keys(m.decisions).filter((k) => !keys.includes(k)); const nameless = Object.entries(m.decisions).filter(([, d]) => !d.by?.trim()).map(([k]) => k);
  const signs = t.boxes.filter((b) => b.type === 'signature' && m.decisions[boxKey(b)]?.use !== 'never').map(boxKey); const wordy = t.boxes.filter((b) => b.type === 'text' && /\bsignature\b|\bsign here\b/i.test(labelOf(b)) && m.decisions[boxKey(b)]?.use === 'record').map(boxKey);
  const rule = Object.entries(m.decisions).filter(([k, d]) => { if (d.use !== 'record') return false; const f = fieldByPath.get(d.field ?? ''); const b = t.boxes.find((x) => boxKey(x) === k); return !f || !d.transform || Boolean(f.choices) !== (b?.type === 'check') || (f.choices && !f.choices.some((c) => c.value === d.value)); }).map(([k]) => k);
  const checks: Check[] = [
    { name: 'Every box has a decision', ok: !twice.length && !open.length && !extra.length, detail: some([...open, ...twice, ...extra]) }, { name: 'Every decision has a name', ok: !nameless.length, detail: some(nameless) }, { name: 'No signature is filled', ok: !signs.length && !wordy.length, detail: some([...signs, ...wordy]) },
    { name: 'Every record field has its format and answers', ok: !rule.length, detail: some(rule) },
  ];
  if (!bytes) return [...checks, { name: 'The printed labels are still the same', ok: false, detail: 'The file of this edition is not stored here.' }];
  const now_ = await inventory(bytes); const diff = compare(t.boxes, now_.boxes); const changed = [...diff.relabeled.map((x) => x.key), ...diff.added.map((x) => x.key), ...diff.removed.map((x) => x.key)]; checks.push({ name: 'The printed labels are still the same', ok: !changed.length, detail: some(changed) });
  if (checks.every((c) => c.ok)) { const r = await trial(t, m); checks.push({ name: 'A test copy matches what was filled in', ok: !r.problems.length, detail: r.problems.slice(0, 5).join('; ') || null }); } return checks;
}
/** Fills the form with made-up values and reads them back out of the file. */
export async function trial(t: Template, m: Pick<FormMap, 'id' | 'version' | 'decisions'>): Promise<{ bytes: Uint8Array; problems: string[] }> {
  const blank = await templateBytes(t.sha256); if (!blank) throw conflict('The file of this edition is not stored here.'); const form = formOf(t, m); const values = { text: {} as Record<string, string>, checks: {} as Record<string, string> }; const box = new Map(t.boxes.map((b) => [boxKey(b), b]));
  for (const c of form.controls) {
    if (c.fill === 'never' || c.type === 'signature') continue; const [path, want] = (c.source ?? '').split('=');
    if (c.type === 'check') { if (c.fill === 'record' ? fieldByPath.get(path!)?.sample === want : !values.checks[c.name]) values.checks[c.name] = c.on ?? ''; continue; }
    const b = box.get(c.name); const f = c.fill === 'record' ? fieldByPath.get(path!) : null; const text = f ? transform(c.transform ?? 'text', f.sample).text : c.options ? c.options.find(Boolean) ?? '' : 'Zztest'; values.text[c.name] = b?.max !== undefined ? text.slice(0, b.max) : text;
  }
  const made = await fill(blank, form, values); const back = await readBack(made.bytes); const problems = made.problems.map((p) => `${p.control}: ${p.message}`);
  for (const [k, v] of Object.entries(values.text)) if ((back.text[k] ?? '') !== v) problems.push(`${k} saved as “${back.text[k] ?? ''}”, not what was entered`); for (const [k, v] of Object.entries(values.checks)) if ((back.checks[k] ?? '') !== v) problems.push(`${k} didn’t save as checked`); for (const k of [...Object.keys(back.text).filter((x) => !(x in values.text)), ...Object.keys(back.checks).filter((x) => !(x in values.checks))]) problems.push(`${k} has a value no one entered`);
  return { bytes: made.bytes, problems };
}
export async function submit(o: Operator, id: string, note?: string | null): Promise<void> {
  const { t, m } = await working(id); const checks = await checkMap(t, m); await query(`update pf_map set checks = $2 where id = $1`, [m.id, JSON.stringify(checks)]); const bad = checks.find((c) => !c.ok); if (bad) throw conflict(`${bad.name}: not yet. ${bad.detail ?? ''}`.trim());
  await query(`update pf_map set status = 'review', submitted_at = $2, submitted_by = $3, submitted_by_name = $4, returned_note = null, note = coalesce($5, note) where id = $1`, [m.id, now(), o.user.id, o.user.name, note?.trim() || null]); await log(id, o.user.name, 'submitted', `Map version ${m.version} submitted for approval`); await say(o, 'submit', `Submitted the map of ${named(t)} for approval`, id);
}
export async function sendBack(o: Operator, id: string, note: string): Promise<void> {
  const { t, m } = await working(id, 'review'); if (!note.trim()) throw badRequest('Enter what needs to change.'); if (m.submitted_by !== o.user.id && !o.can('forms.approve')) throw forbidden('Your Operator account cannot approve form maps.');
  await query(`update pf_map set status = 'draft', returned_note = $2 where id = $1`, [m.id, note.trim()]); await log(id, o.user.name, 'returned', `Map version ${m.version} returned: ${note.trim()}`); await say(o, 'return', `Returned the map of ${named(t)}`, id, note.trim());
}
/** Approves a map and puts the edition in use for every agency of the plan. The edition before it stays readable: drafts on it say that a newer one is there, signed copies never change. */
export async function approve(o: Operator, id: string): Promise<void> {
  const { t, m } = await working(id, 'review'); if ((await twoPeople()) && m.submitted_by === o.user.id) throw forbidden('A second person must approve a map you submitted.'); if (t.status === 'rejected' || t.status === 'retired') throw conflict('This edition is no longer in use.');
  const checks = await checkMap(t, m); const bad = checks.find((c) => !c.ok); if (bad) { await query(`update pf_map set checks = $2 where id = $1`, [m.id, JSON.stringify(checks)]); throw conflict(`${bad.name}: not yet. ${bad.detail ?? ''}`.trim()); }
  if (t.number && t.plan_id === null) { const [other] = await query<{ title: string }>(`select title from pf_template where status = 'active' and plan_id is null and number = $1 and form_key <> $2`, [t.number, t.form_key]); if (other) throw conflict(`“${other.title}” is in use under the same printed number ${t.number}. Only one form may be. Retire that one first.`); }
  await transaction(async (q) => {
    await q(`update pf_map set status = 'retired' where template_id = $1 and status = 'active'`, [t.id]); await q(`update pf_template set status = 'retired', retired_at = $4, retired_reason = 'Replaced by a newer edition' where set_key = $1 and form_key = $2 and status = 'active' and id <> $3`, [t.set_key, t.form_key, t.id, now()]);
    await q(`update pf_map set status = 'active', approved_at = $2, approved_by = $3, approved_by_name = $4, checks = $5 where id = $1`, [m.id, now(), o.user.id, o.user.name, JSON.stringify(checks)]); await q(`update pf_template set status = 'active', active_at = coalesce(active_at, $2), active_by_name = $3 where id = $1`, [t.id, now(), o.user.name]);
    if (t.plan_id) for (const b of t.boxes) { const d = m.decisions[boxKey(b)]; const label = labelOf(b); if (d?.element && label && !NEVER.test(label)) await q(`insert into pf_memory (plan_id, element, label, added_at) values ($1,$2,$3,$4) on conflict do nothing`, [t.plan_id, d.element, label.slice(0, 300), now()]); }
  });
  await log(id, o.user.name, 'approved', `Map version ${m.version} approved and in use`); await say(o, 'approve', `Put ${named(t)} in use${t.plan_id ? ` for ${planById(t.plan_id)?.shortName}` : ''}`, id); await freshLibrary(true);
}
/** A correction to a map in use: the next version, starting from the same decisions. */
export async function nextVersion(o: Operator, id: string): Promise<void> {
  const t = await template(id); if (t.status !== 'active') throw conflict('Only a form in use gets a new version of its map.'); if (t.built_in) throw conflict('This is a built-in form map. Add the form’s next edition to change it.'); if ((await mapsOf(id)).some((m) => ['draft', 'review'].includes(m.status))) throw conflict('A new version is already being prepared.');
  await startMap(t, o.user.name, t); await log(id, o.user.name, 'version', 'New version of the map started'); await say(o, 'version', `Started a new version of the map of ${named(t)}`, id);
}
export async function retire(o: Operator, id: string, reason: string): Promise<void> {
  const t = await template(id); if (!reason.trim()) throw badRequest('Reason is required.'); if (!['active', 'staged'].includes(t.status)) throw conflict('This edition is not in use.'); const to = t.status === 'staged' ? 'rejected' : 'retired';
  await query(`update pf_template set status = $2, retired_at = $3, retired_reason = $4 where id = $1`, [id, to, now(), reason.trim()]); await query(`update pf_map set status = 'retired' where template_id = $1 and status in ('draft', 'review')`, [id]); await log(id, o.user.name, to, `${to === 'rejected' ? 'Rejected' : 'Taken out of use'}: ${reason.trim()}`); await say(o, 'retire', `${to === 'rejected' ? 'Rejected' : 'Took out of use'}: ${named(t)}`, id, reason.trim()); await freshLibrary(true);
}

// ---------- What the console shows ----------

export async function list() {
  const all = await templates(); const maps = await query<{ template_id: string; version: number; status: string; decided: number }>(`select template_id, version, status, (select count(*)::int from jsonb_object_keys(decisions)) as decided from pf_map where status in ('draft', 'review', 'active')`); const checks = await query<{ template_id: string; kind: string; at: Date; summary: string }>(`select distinct on (template_id) template_id, kind, at, summary from pf_log where kind in ('unchanged', 'person_needed', 'found') order by template_id, id desc`); const day = today();
  return all.filter((t) => t.status !== 'rejected').map((t) => { const open = maps.find((m) => m.template_id === t.id && m.status !== 'active'); const active = maps.find((m) => m.template_id === t.id && m.status === 'active'); const { boxes: _b, ...rest } = t; const last = checks.find((c) => c.template_id === t.id); const visit = t.visited_on ?? t.retrieved_on; const next = visit ? addDays(visit, t.visit_days) : null;
    return { ...rest, plan: t.plan_id ? planById(t.plan_id)?.shortName ?? t.plan_id : null, program_name: PROGRAMS.find((p) => p.recordType === t.program)?.name ?? programByKey(t.program)?.name ?? 'All programs', map: open ? { version: open.version, status: open.status, decided: open.decided } : active ? { version: active.version, status: active.status, decided: active.decided } : null, last_check: last ? { kind: last.kind, at: last.at, summary: last.summary } : null, visit_due: t.status === 'active' ? next : null, visit_late: t.status === 'active' && Boolean(next && next < day) }; });
}
const addDays = (d: string, n: number) => new Date(Date.parse(`${d}T12:00:00Z`) + n * 86_400_000).toISOString().slice(0, 10);

export async function detail(id: string) {
  const t = await template(id); const maps = await mapsOf(id); const m = maps.find((x) => x.status === 'draft') ?? maps.find((x) => x.status === 'review') ?? maps.find((x) => x.status === 'active') ?? maps[0] ?? null; const editions = await templates(`set_key = $1 and form_key = $2`, [t.set_key, t.form_key]);
  const before = editions.filter((e) => e.id !== id && e.added_at < t.added_at && e.status !== 'rejected')[0]; const difference = t.replaces || before ? compare((await template(t.replaces ?? before!.id)).boxes, t.boxes) : null; const found = m ? Object.values(m.decisions).map((d) => d.element).filter((x): x is string => Boolean(x)) : []; const proposed = m ? Object.values(m.proposals).filter((p) => p.element && (p.band === 'high' || p.band === 'medium')).map((p) => p.element!) : [];
  const core = t.program === 'ecm' && t.kind === 'referral' && !t.built_in ? { ...conformance(m?.status === 'active' ? found : [...found, ...proposed]), confirmed: m?.status === 'active' } : null;
  return { form: { ...t, plan: t.plan_id ? planById(t.plan_id)?.name ?? t.plan_id : null }, has_file: Boolean(await templateBytes(t.sha256)), map: m, versions: maps.map((x) => ({ id: x.id, version: x.version, status: x.status, approved_at: x.approved_at, approved_by_name: x.approved_by_name })), editions: editions.map((e) => ({ id: e.id, number: e.number, edition: e.edition, status: e.status, added_at: e.added_at, sha256: e.sha256 })),
    difference: difference ? { same: difference.same.length, added: difference.added, removed: difference.removed, relabeled: difference.relabeled } : null, core: core ? { found: core.found, total: core.total, missing: core.missing.map((e) => e.label), confirmed: core.confirmed } : null, log: await logOf(editions.map((e) => e.id)), two_people: await twoPeople() };
}
export type { FormDef };

/** The tests of every map in use, run again on the stored file, and a trial fill with made-up values: the forms whose map no longer passes (CONS-266). */
export async function retestForms(): Promise<{ checked: number; wrong: string[] }> {
  const wrong: string[] = []; let checked = 0;
  // Forms whose file is stored here. A form shipped with the product has no file to test and is held by the release's own tests.
  for (const { id } of await query<{ id: string }>(`select id from pf_template where status = 'active'`)) {
    const t = await template(id); const m = (await mapsOf(id)).find((x) => x.status === 'active'); if (!m || !(await templateBytes(t.sha256))) continue; checked++;
    try { if ((await checkMap(t, m)).some((c) => !c.ok) || (await trial(t, m)).problems.length) wrong.push(t.title); } catch { wrong.push(t.title); }
  }
  return { checked, wrong };
}
