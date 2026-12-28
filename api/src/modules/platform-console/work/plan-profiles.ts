// What is known about each health plan and each county once, for every agency: its rules with their source, how it is reached, what of it is in SupportSync already,
// and which agencies work with it. This file holds the pages' routes and the small lists; the rules are in profile-rules.ts, handing them out in profile-handout.ts.
// Precedents: Salesforce Health Cloud's payer record and the plan form library.
import type { FastifyInstance, FastifyRequest } from 'fastify';
import { z } from 'zod';
import { query } from '../../../db/client.js';
import { now } from '../../../lib/clock.js';
import { conflict, fieldError, forbidden, notFound } from '../../../lib/errors.js';
import { registerDdl } from '../../../platform/ddl.js';
import { allSources } from '../../guidance/library.js';
import { templates } from '../../planforms/library/store.js';
import { ruleEntry, ruleText } from '../../programs/rule-catalog.js';
import { consoleAudit, requireOperator, type Operator } from '../access.js';
import { researchMap } from '../readiness/cells.js';
import { PROGRAMS } from '../registry.js';
import { askHandout, askUndo, differences, handable, handouts, HANDOUT_KIND, preview } from './profile-handout.js';
import { agencyFacts, placeOf, places, programName, worksWith } from './profile-places.js';
import { askRule, dropDraft, ensureProfiles, enterValue, isLooser, placeNamed, programsOf, rulesHere, sourceText, stateValueOf, today, upcoming, valueOf, versionsOf, waitingRules } from './profile-rules.js';
import { openApprovals } from './approvals.js';
import { changesNaming } from './rule-changes.js';
import { addWaiting } from './waiting.js';

export { profileRules } from './profile-rules.js';
export { adoptProfile } from './profile-handout.js';

registerDdl(
  // Which plans serve a county: only what an Operator entered from a named document. Ended lines stay on file.
  `create table if not exists pc_profile_county (id uuid primary key default gen_random_uuid(), plan_key text not null, county_key text not null, source text not null, link text, entered_by_name text not null, entered_at timestamptz not null, ended_by_name text, ended_at timestamptz)`,
  `create unique index if not exists pc_profile_county_one on pc_profile_county (plan_key, county_key) where ended_at is null`,
  // Departments and public pages only. There is no field for a person on purpose.
  `create table if not exists pc_profile_contact (id uuid primary key default gen_random_uuid(), profile_key text not null references pc_profile(key), department text not null, phone text, email text, page text, source text not null, checked_on date not null, entered_by_name text not null, ended_at timestamptz)`,
);

interface CountyLine { id: string; plan_key: string; county_key: string; source: string; link: string | null; entered_by_name: string }
const countyLines = (key?: string) => query<CountyLine>(`select id, plan_key, county_key, source, link, entered_by_name from pc_profile_county where ended_at is null and ($1::text is null or plan_key = $1 or county_key = $1)`, [key ?? null]);

async function list(o: Operator) {
  await ensureProfiles(); const all = places(); const [versions, facts, lines, waits] = await Promise.all([versionsOf(all.map((p) => p.key)), agencyFacts(o), countyLines(), waitingRules()]);
  return { places: all.map((p) => { const mine = versions.filter((v) => v.profile_key === p.key); return { key: p.key, kind: p.kind, name: p.name, confirmed: mine.filter((v) => v.state === 'confirmed' && (!v.effective_to || v.effective_to >= today())).length, drafts: mine.filter((v) => v.state === 'draft').length, waiting: mine.filter((v) => waits.has(v.id)).length, agencies: facts.filter((a) => worksWith(a, p.key)).length, serves: lines.filter((l) => (p.kind === 'plan' ? l.plan_key : l.county_key) === p.key).map((l) => placeOf(p.kind === 'plan' ? l.county_key : l.plan_key)?.short ?? '').filter(Boolean).sort() }; }) };
}

async function detail(o: Operator, key: string) {
  const place = placeNamed(key); await ensureProfiles(); const [versions, facts, lines, waits, research, forms, sources, changes, contacts, out, asked] = await Promise.all([versionsOf([key]), agencyFacts(o), countyLines(key), waitingRules(), researchMap(),
    place.kind === 'plan' ? templates(`plan_id = $1 and status <> 'rejected'`, [key]) : [], allSources(), changesNaming(key), query<{ id: string; department: string; phone: string | null; email: string | null; page: string | null; source: string; checkedOn: string; by: string }>(`select id, department, phone, email, page, source, checked_on::text as "checkedOn", entered_by_name as by from pc_profile_contact where profile_key = $1 and ended_at is null order by department`, [key]), handouts(o, key), openApprovals(HANDOUT_KIND)]);
  const types = programsOf(place); const waiting = (id: string | null) => (id && waits.get(id)) || null; const names = [place.name, place.short].map((n) => n.toLowerCase());
  return { key, kind: place.kind, name: place.name, today: today(), programs: types.map((t) => ({ value: t, label: programName(t), rules: rulesHere(t).map((e) => ({ value: e.key, label: e.label, unit: e.unit ?? null, choices: e.choices ? Object.entries(e.choices).map(([value, label]) => ({ value, label })) : null, state: stateValueOf(e, t)?.text ?? null })) })),
    values: types.flatMap((t) => rulesHere(t).map((e) => ({ ...valueOf(place, versions, e, t), programName: programName(t), waits: waiting(valueOf(place, versions, e, t).version) }))),
    versions: versions.map((v) => { const e = ruleEntry(v.rule_key); return { id: v.id, program: v.program_type, rule: v.rule_key, version: v.version, raw: v.value, value: e ? ruleText(e, v.value) : v.value, kind: v.kind, state: v.state, source: sourceText(v), document: v.source_document, edition: v.source_edition, page: v.source_page, link: v.source_link, from: v.effective_from, to: v.effective_to, enteredBy: v.entered_by_name, enteredAt: v.entered_at, confirmedBy: v.confirmed_by_name, confirmedAt: v.confirmed_at, retiredBy: v.retired_by_name, retiredAt: v.retired_at, retiredReason: v.retired_reason, looser: e ? isLooser(e, v.program_type, v.value) : false, later: upcoming([v]).length > 0, mine: v.entered_by === o.user.id, waits: waiting(v.id) }; }),
    serves: lines.map((l) => { const other = placeOf(place.kind === 'plan' ? l.county_key : l.plan_key); return { id: l.id, key: other?.key ?? '', name: other?.name ?? '', source: l.source, link: l.link, by: l.entered_by_name }; }).sort((a, b) => a.name.localeCompare(b.name)), others: places().filter((p) => p.kind !== place.kind).map((p) => ({ value: p.key, label: p.name })),
    contacts, forms: forms.map((f) => ({ id: f.id, title: f.title, edition: f.edition, status: f.status })), readiness: place.kind === 'plan' ? PROGRAMS.flatMap((p) => { const r = research.get(`${key}|${p.key}`); return r?.recorded ? [{ program: p.name, status: r.status }] : []; }) : [],
    guidance: sources.filter((s) => s.plan && names.includes(s.plan.toLowerCase())).map((s) => ({ id: s.id, title: s.title, edition: s.edition, status: s.status })), changes, agencies: await differences(facts, key), handable: handable(versions).length, handouts: out, handoutWaits: asked.some((a) => (a.payload as { key: string }).key === key) };
}

// A draft that somebody entered and left is worth a reminder. The ones that came with SupportSync are shown on the profile only, or every Operator would be told of them for ever.
addWaiting('plan-profiles', { needs: 'readiness.manage', read: async (o) => {
  if (o.scopeAgencyId) return []; const waits = await waitingRules(); const rows = await query<{ id: string; profile_key: string; rule_key: string; entered_by: string; entered_by_name: string; entered_at: Date }>(`select id, profile_key, rule_key, entered_by, entered_by_name, entered_at from pc_profile_rule where state = 'draft' and entered_by is not null order by entered_at`); const open = rows.filter((r) => !waits.has(r.id)); const out = [];
  for (const key of new Set(open.map((r) => r.profile_key))) { const mine = open.filter((r) => r.profile_key === key); const place = placeOf(key); if (place) out.push({ key: `plan-profile:${key}`, group: 'now' as const, title: `${place.name}: ${mine.length === 1 ? 'a draft is' : `${mine.length} drafts are`} not confirmed`, why: mine.slice(0, 3).map((r) => ruleEntry(r.rule_key)?.label ?? r.rule_key).join('; '), to: `/console/plan-profiles/${key}`, since: mine[0]!.entered_at.toISOString(), owner: mine[0]!.entered_by_name, ownerId: mine[0]!.entered_by }); }
  return out;
} });

const text = (max: number) => z.string().trim().max(max).nullish().transform((v) => v || null); const need = (label: string, max: number) => z.string({ error: `${label} is required.` }).trim().min(1, `${label} is required.`).max(max); const day = z.iso.date('Enter a date.').nullish().transform((v) => v || null);
const link = z.union([z.literal(''), z.url({ protocol: /^https?$/, error: 'Enter a web address.' }).max(600)]).nullish().transform((v) => v || null);
const Value = z.object({ program: need('Program', 40), rule: need('Rule', 60), value: z.union([z.string(), z.number()], { error: 'Value is required.' }).transform((v) => String(v).trim()).pipe(z.string().min(1, 'Value is required.').max(200)), kind: z.enum(['law', 'contract', 'suggestion'], 'Set by is required.'), source_document: text(200), source_edition: text(80), source_page: text(80), source_link: link, effective_from: day, effective_to: day });
const Contact = z.object({ department: need('Department', 120), phone: z.string().trim().max(40).regex(/^$|^[\d\s().+x-]{7,40}$/i, 'Enter a phone number.').nullish().transform((v) => v || null), email: z.union([z.literal(''), z.email('Enter an email address.').max(200)]).nullish().transform((v) => v || null), page: link, source: need('Source', 300) });

type P = { Params: Record<string, string> };
export async function planProfileRoutes(app: FastifyInstance): Promise<void> {
  const ROOT = '/api/console/plan-profiles'; const uuid = (v: string | undefined, what: string) => { const r = z.uuid().safeParse(v); if (!r.success) throw notFound(what); return r.data; };
  // A profile belongs to every agency, so an Operator of one agency reads it and changes nothing.
  const may = async (request: FastifyRequest): Promise<Operator> => { const o = await requireOperator(request, 'readiness.manage'); if (o.scopeAgencyId) throw forbidden('Your Operator account is limited to one agency.'); return o; };
  app.get(ROOT, async (request) => list(await requireOperator(request)));
  app.get<P>(`${ROOT}/:key`, async (request) => detail(await requireOperator(request), request.params.key!));
  app.post<P>(`${ROOT}/:key/values`, async (request, reply) => { const o = await may(request); return reply.code(201).send({ id: await enterValue(o, request.params.key!, Value.parse(request.body)) }); });
  app.post<P>(`${ROOT}/:key/values/:id/confirm`, async (request) => askRule(await may(request), request.params.key!, uuid(request.params.id, 'Value'), 'confirm', null));
  app.post<P>(`${ROOT}/:key/values/:id/retire`, async (request) => { const o = await may(request); const { reason } = z.object({ reason: need('Reason', 500) }).parse(request.body); return askRule(o, request.params.key!, uuid(request.params.id, 'Value'), 'retire', reason); });
  app.delete<P>(`${ROOT}/:key/values/:id`, async (request) => { await dropDraft(await may(request), request.params.key!, uuid(request.params.id, 'Value')); return { ok: true }; });

  app.post<P>(`${ROOT}/:key/serves`, async (request, reply) => {
    const o = await may(request); const place = placeNamed(request.params.key!); const b = z.object({ other: need(place.kind === 'plan' ? 'County' : 'Health plan', 60), source: need('Source', 300), link }).parse(request.body); const other = placeOf(b.other); if (!other || other.kind === place.kind) throw fieldError('other', `Choose a ${place.kind === 'plan' ? 'county' : 'health plan'} from the list.`);
    const [plan, county] = place.kind === 'plan' ? [place, other] : [other, place]; const [made] = await query<{ id: string }>(`insert into pc_profile_county (plan_key, county_key, source, link, entered_by_name, entered_at) values ($1,$2,$3,$4,$5,$6) on conflict do nothing returning id`, [plan.key, county.key, b.source, b.link, o.user.name, now()]); if (!made) throw conflict(`${plan.short} already stands for ${county.name}.`);
    await consoleAudit(o, { action: 'plan_profile.county_add', area: 'readiness', target: made.id, summary: `Recorded that ${plan.name} serves ${county.name}.`, after: b }); return reply.code(201).send(made);
  });
  app.delete<P>(`${ROOT}/:key/serves/:id`, async (request) => { const o = await may(request); const key = request.params.key!; const [l] = await query<CountyLine>(`update pc_profile_county set ended_at = $3, ended_by_name = $4 where id = $1 and (plan_key = $2 or county_key = $2) and ended_at is null returning *`, [uuid(request.params.id, 'Line'), key, now(), o.user.name]); if (!l) throw notFound('Line'); await consoleAudit(o, { action: 'plan_profile.county_end', area: 'readiness', target: l.id, summary: `Removed ${placeOf(l.plan_key)?.name ?? l.plan_key} from ${placeOf(l.county_key)?.name ?? l.county_key}.` }); return { ok: true }; });

  const reached = (b: z.infer<typeof Contact>) => { if (!b.phone && !b.email && !b.page) throw fieldError('phone', 'Enter a phone number, an email address or a page.'); };
  app.post<P>(`${ROOT}/:key/contacts`, async (request, reply) => { const o = await may(request); const place = placeNamed(request.params.key!); const b = Contact.parse(request.body); reached(b); await ensureProfiles(); const [made] = await query<{ id: string }>(`insert into pc_profile_contact (profile_key, department, phone, email, page, source, checked_on, entered_by_name) values ($1,$2,$3,$4,$5,$6,$7,$8) returning id`, [place.key, b.department, b.phone, b.email, b.page, b.source, today(), o.user.name]); await consoleAudit(o, { action: 'plan_profile.contact_add', area: 'readiness', target: made!.id, summary: `Added how to reach ${b.department} of ${place.name}.`, after: b }); return reply.code(201).send(made); });
  app.put<P>(`${ROOT}/:key/contacts/:id`, async (request) => { const o = await may(request); const place = placeNamed(request.params.key!); const b = Contact.parse(request.body); reached(b); const [was] = await query(`select department, phone, email, page, source from pc_profile_contact where id = $1`, [uuid(request.params.id, 'Contact')]); const [l] = await query(`update pc_profile_contact set department = $3, phone = $4, email = $5, page = $6, source = $7, checked_on = $8, entered_by_name = $9 where id = $1 and profile_key = $2 and ended_at is null returning id`, [request.params.id, place.key, b.department, b.phone, b.email, b.page, b.source, today(), o.user.name]); if (!l) throw notFound('Contact'); await consoleAudit(o, { action: 'plan_profile.contact_edit', area: 'readiness', target: request.params.id!, summary: `Changed how to reach ${b.department} of ${place.name}.`, before: was, after: b }); return { ok: true }; });
  app.delete<P>(`${ROOT}/:key/contacts/:id`, async (request) => { const o = await may(request); const place = placeNamed(request.params.key!); const [l] = await query<{ department: string }>(`update pc_profile_contact set ended_at = $3 where id = $1 and profile_key = $2 and ended_at is null returning department`, [uuid(request.params.id, 'Contact'), place.key, now()]); if (!l) throw notFound('Contact'); await consoleAudit(o, { action: 'plan_profile.contact_end', area: 'readiness', target: request.params.id!, summary: `Removed how to reach ${l.department} of ${place.name}.` }); return { ok: true }; });

  app.get<P>(`${ROOT}/:key/handout`, async (request) => { const o = await requireOperator(request); const place = placeNamed(request.params.key!); await ensureProfiles(); const versions = handable(await versionsOf([place.key])); return { versions: versions.map((v) => v.id), agencies: await preview(o, place.key, versions) }; });
  app.post<P>(`${ROOT}/:key/handout`, async (request) => { const o = await may(request); const b = z.object({ versions: z.array(z.uuid()).min(1).max(200), agencies: z.array(z.object({ id: z.uuid(), token: z.string().max(80) })).min(1, 'Choose at least one agency.').max(500).refine((a) => new Set(a.map((x) => x.id)).size === a.length, 'Choose each agency once.'), reason: text(500) }).parse(request.body); return askHandout(o, request.params.key!, b); });
  app.post<P>(`${ROOT}/:key/handouts/:id/undo`, async (request) => { const o = await may(request); const { reason } = z.object({ reason: need('Reason', 500) }).parse(request.body); return askUndo(o, request.params.key!, uuid(request.params.id, 'Hand-out'), reason); });
}
