// Billing checks an agency writes itself, holds it places on a whole payer, program, staff member, member or code, and the check that
// a private service may be disclosed to the payer. Precedent: the rule builder and claim hold rules of claim clearinghouses, where a
// rule reads "if payer and code and modifier are this, stop the claim with this message", and a payer hold parks every claim at once.
import { z } from 'zod';
import type { Ctx } from '../../lib/context.js';
import { badRequest, notFound } from '../../lib/errors.js';
import { now } from '../../lib/clock.js';
import { calendarDaysBetween } from '../workflow/calendar.js';
import { query } from '../../db/client.js';
import { openTags } from '../../db/scope.js';
import { registerDdl } from '../../platform/ddl.js';
import { defineAction, fieldError } from './access.js';
import { agencyPicklists } from '../../platform/engine.js';
import { canDisclose } from '../clinical/consents.js';
import { categoryOf } from '../health-exchange/sensitivity.js';
import type { DisclosureCategory } from '../clinical/rules.js';
import {
  ageOn, conditionProblem, groupHoldFindings, HOLD_SCOPES, HOMELESS, homelessFinding, memberFitFindings, RULE_FIELDS, RULE_OPS, RULE_OWNERS, ruleFindings, conditionMet,
  type AgencyRule, type ExtraFinding, type GroupHold, type HoldScope, type RuleCondition, type RuleFacts, type RuleOwner,
} from './check-extras.js';
import { get, isoDate, logBilling, modifiersOf, n, rows, today, update, type Row } from './store.js';

registerDdl(
  `create table if not exists billing_check (id uuid primary key default gen_random_uuid(), agency_id uuid not null references agency(id) on delete cascade, name text not null, conditions jsonb not null, level text not null, message text not null, owner text not null,
     active boolean not null default true, created_by text, created_at timestamptz not null default now(), updated_by text, updated_at timestamptz not null default now())`,
  `create index if not exists billing_check_agency on billing_check (agency_id)`,
  `create table if not exists billing_hold (id uuid primary key default gen_random_uuid(), agency_id uuid not null references agency(id) on delete cascade, scope text not null, target text not null, target_label text not null, reason text not null, reason_label text not null, note text, until date,
     created_by text, by_name text not null, created_at timestamptz not null default now(), released_at timestamptz, released_by text, release_reason text)`,
  `create unique index if not exists billing_hold_open on billing_hold (agency_id, scope, target) where released_at is null`,
);

const OPEN = `t.claim_id is null and t.status in ('ready', 'held', 'encounter_only')`;
const loadRules = (ctx: Ctx) => query<AgencyRule & { active: boolean }>(`select id, name, conditions, level, message, owner, active from billing_check where agency_id = $1 order by lower(name)`, [ctx.agency.id]);
const loadHolds = (ctx: Ctx) => query<GroupHold & { created_at: Date }>(`select id, scope, target, target_label, reason, reason_label, note, until::text as until, by_name, created_at from billing_hold where agency_id = $1 and released_at is null order by created_at desc`, [ctx.agency.id]);

export const ruleFactsOf = (line: Row, day: string): RuleFacts => ({
  payer: line.payer_id ?? null, program: line.program_id ?? null, staff: line.rendering_user_id ?? null, code: line.service_code ?? line.revenue_code ?? null, modifier: modifiersOf(line),
  diagnosis: [line.diagnosis_1, line.diagnosis_2, line.diagnosis_3, line.diagnosis_4].filter(Boolean) as string[], place_of_service: line.place_of_service ?? null, staff_classification: line.staff_classification ?? null, contact_method: line.contact_method ?? null,
  units: line.units === null || line.units === undefined ? null : n(line.units), minutes: line.minutes === null || line.minutes === undefined ? null : n(line.minutes), charge: line.charge === null || line.charge === undefined ? null : n(line.charge),
  days_since_service: calendarDaysBetween(String(isoDate(line.service_date)), day),
});

// ---------- Private services ----------

/** Kinds of information a payer gets only with the member's consent or another legal basis on file. */
const PRIVATE: DisclosureCategory[] = ['sud_part2', 'minor_consent_service', 'reproductive_health', 'gender_affirming_care'];
const TAG_KIND: Record<string, DisclosureCategory> = { part2: 'sud_part2', minor_consent: 'minor_consent_service', abortion: 'reproductive_health' };
/** Which diagnosis codes of a charge come from a restricted record, and whether its disclosure to the payer has a basis. The finding never says what kind of service it is. */
async function privacy(ctx: Ctx, line: Row, note: Row | null, payerName: string | null, diagnoses: string[]): Promise<{ restricted: string[]; tags: string[]; findings: ExtraFinding[] }> {
  // Compared here and not in the question: the code of a tagged diagnosis is sealed in the database.
  const wanted = diagnoses.map((d) => d.toUpperCase());
  const marked = wanted.length ? (await openTags('billing', () => query<{ code: string | null; description: string; tags: string[] | null }>(`select code, description, sensitive_tags as tags from o_diagnosis where agency_id = $1 and member_id = $2 and deleted_at is null and sensitive`, [ctx.agency.id, line.member_id]))).flatMap((d) => (d.code && wanted.includes(d.code.toUpperCase()) ? [{ ...d, code: d.code }] : [])) : [];
  const restricted = [...new Set([...marked.map((m) => m.code.toUpperCase()), ...(note?.sensitive && note.diagnosis_code ? [String(note.diagnosis_code).toUpperCase()] : [])])].filter((d) => diagnoses.some((x) => x.toUpperCase() === d));
  const tags = [...new Set([...marked.flatMap((m) => m.tags ?? []), ...((note?.sensitive_tags as string[] | null) ?? [])])];
  const kinds = new Set<DisclosureCategory>(tags.flatMap((t) => TAG_KIND[t] ?? []));
  if (note?.sensitive && note.restriction_reason === 'part2') kinds.add('sud_part2');
  if (note?.sensitive && note.restriction_reason === 'minor_consent') kinds.add('minor_consent_service');
  for (const code of restricted) { const kind = categoryOf({ kind: 'problem', name: marked.find((m) => m.code.toUpperCase() === code)?.description ?? '', code, system: 'icd10', sensitive: true, data: {} } as Parameters<typeof categoryOf>[0]); if ((PRIVATE as string[]).includes(kind)) kinds.add(kind as DisclosureCategory); }
  const wait = (): ExtraFinding => ({ code: 'sensitive_disclosure', level: 'hold', reason: 'sensitive_disclosure', owner: RULE_OWNERS.privacy, message: 'This service comes from a restricted record, and nothing on file allows its disclosure to the payer. The privacy officer records the member’s consent or another legal basis.' });
  // The tag alone does not say which service it was, so no consent for one kind of information can be matched to it.
  if (tags.includes('sensitive_service')) return { restricted, tags, findings: [wait()] };
  for (const category of kinds) {
    const answer = await canDisclose(ctx, { memberId: String(line.member_id), category, recipientName: payerName, purpose: 'payment' });
    if (!answer.allowed) return { restricted, tags, findings: [wait()] };
  }
  return { restricted, tags, findings: [] };
}

/** Everything these checks say about one charge, and its diagnosis codes that only people with access to restricted records may read. */
export async function agencyFindings(ctx: Ctx, line: Row, o: { note: Row | null; payerName: string | null; diagnoses: string[] }): Promise<{ findings: ExtraFinding[]; restricted: string[]; tags: string[] }> {
  const day = today(ctx); const date = String(isoDate(line.service_date));
  const [rules, holds, [member], hidden] = await Promise.all([loadRules(ctx), loadHolds(ctx), rows(ctx, 'member', 't.id = $2', [line.member_id], 'limit 1'), privacy(ctx, line, o.note, o.payerName, o.diagnoses)]);
  return {
    restricted: hidden.restricted, tags: hidden.tags,
    findings: [
      ...groupHoldFindings(holds, { payer: line.payer_id ?? null, program: line.program_id ?? null, staff: line.rendering_user_id ?? null, member: line.member_id ?? null, code: line.service_code ?? line.revenue_code ?? null }, day),
      ...hidden.findings, ...ruleFindings(rules.filter((r) => r.active), ruleFactsOf(line, day)),
      ...homelessFinding(HOMELESS.includes(String(member?.housing_status ?? '')) || member?.no_fixed_address === true, o.diagnoses), ...memberFitFindings(o.diagnoses, (member?.sex_at_birth as string) ?? null, ageOn(isoDate(member?.date_of_birth), date)),
    ],
  };
}

const recheckIds = async (ctx: Ctx, ids: string[]): Promise<void> => { const { recheckLine } = await import('./lines.js'); for (const id of ids) await recheckLine(ctx, id); };
const openLines = (ctx: Ctx) => rows(ctx, 'service_line', OPEN);
/** Open charges whose findings name this rule or hold. */
const carrying = async (ctx: Ctx, code: string): Promise<string[]> => (await rows<{ id: string }>(ctx, 'service_line', `${OPEN} and t.check_results->'findings' @> $2::jsonb`, [JSON.stringify([{ code }])])).map((r) => r.id);

const condition = z.object({
  field: z.enum(RULE_FIELDS).describe('What to look at. Payer, program and staff take ids; code, modifier and diagnosis take codes, where F1* means every code that starts with F1.'),
  op: z.enum(RULE_OPS).describe('How to compare.'), values: z.array(z.string().trim().max(80)).max(50).describe('Any one of these is a match. Empty for is_empty and is_not_empty.'),
});
const conditions = z.array(condition).min(1, 'Add at least one condition.').max(10).describe('All of them must be true.');
function checkConditions(list: RuleCondition[]): void { list.forEach((c, i) => { const problem = conditionProblem(c); if (problem) throw fieldError(`conditions.${i}.values`, problem); }); }
const touched = async (ctx: Ctx, list: RuleCondition[]) => { const day = today(ctx); return (await openLines(ctx)).filter((l) => { const f = ruleFactsOf(l, day); return list.every((c) => conditionMet(c, f)); }); };

defineAction({
  name: 'get_charge_rules', title: 'Get the agency’s billing rules', effect: 'read', permission: ['service_line.view'], description: 'The checks the agency wrote for its charges, and how many open charges each one stops or warns about now.', input: z.object({}),
  run: async (ctx) => {
    const counts = await query<{ code: string; n: number }>(`select f->>'code' as code, count(*)::int as n from o_service_line t, jsonb_array_elements(coalesce(t.check_results->'findings', '[]'::jsonb)) f where t.agency_id = $1 and t.deleted_at is null and ${OPEN} and f->>'code' like 'agency_rule:%' group by 1`, [ctx.agency.id]);
    return { rules: (await loadRules(ctx)).map((r) => ({ ...r, charges: counts.find((c) => c.code === `agency_rule:${r.id}`)?.n ?? 0 })), can_edit: ctx.can('payer_contract.edit') };
  },
});
defineAction({
  name: 'check_charge_rule', title: 'Try a billing rule', effect: 'read', permission: ['payer_contract.edit'], description: 'Says which open charges a rule would speak about, before it is saved.', input: z.object({ conditions }),
  run: async (ctx, i) => { checkConditions(i.conditions); const hit = await touched(ctx, i.conditions); return { charges: hit.length, examples: hit.slice(0, 5).map((l) => ({ id: l.id, number: l.number })) }; },
});
defineAction({
  name: 'save_charge_rule', title: 'Save a billing rule', effect: 'final', permission: ['payer_contract.edit'], description: 'Adds or changes a check of the agency’s own: when every condition is true, a charge is held or warned about with a message and an owner. It cannot switch off a built-in check. Open charges it speaks about are checked again.',
  input: z.object({
    id: z.uuid().nullish().describe('The rule to change; leave out to add one.'), name: z.string().trim().min(1, 'Name is required.').max(80).describe('Its name.'), conditions, level: z.enum(['hold', 'warning']).describe('hold stops the charge; warning lets it go on with a note.'),
    message: z.string().trim().min(5, 'Say what to do.').max(300).describe('What the person who fixes it reads.'), owner: z.enum(Object.keys(RULE_OWNERS) as [RuleOwner, ...RuleOwner[]]).describe('Who fixes it.'), active: z.boolean().default(true).describe('False switches it off.'),
  }),
  run: async (ctx, i) => {
    checkConditions(i.conditions);
    const [twin] = await query(`select 1 from billing_check where agency_id = $1 and lower(name) = lower($2) and id is distinct from $3::uuid`, [ctx.agency.id, i.name, i.id ?? null]); if (twin) throw fieldError('name', 'Another rule has this name.');
    const [saved] = i.id
      ? await query<{ id: string }>(`update billing_check set name = $3, conditions = $4::jsonb, level = $5, message = $6, owner = $7, active = $8, updated_by = $9, updated_at = $10 where agency_id = $1 and id = $2 returning id`, [ctx.agency.id, i.id, i.name, JSON.stringify(i.conditions), i.level, i.message, i.owner, i.active, ctx.user.id, now()])
      : await query<{ id: string }>(`insert into billing_check (agency_id, name, conditions, level, message, owner, active, created_by, updated_by, created_at, updated_at) values ($1,$2,$3::jsonb,$4,$5,$6,$7,$8,$8,$9,$9) returning id`, [ctx.agency.id, i.name, JSON.stringify(i.conditions), i.level, i.message, i.owner, i.active, ctx.user.id, now()]);
    if (!saved) throw notFound('Rule');
    await logBilling(ctx, `${i.id ? 'Changed' : 'Added'} the billing rule “${i.name}”${i.active ? '' : ' (switched off)'}`);
    const ids = new Set([...(await carrying(ctx, `agency_rule:${saved.id}`)), ...(i.active ? (await touched(ctx, i.conditions)).map((l) => String(l.id)) : [])]); await recheckIds(ctx, [...ids]);
    return { id: saved.id, checked: ids.size };
  },
});
defineAction({
  name: 'remove_charge_rule', title: 'Delete a billing rule', effect: 'final', permission: ['payer_contract.edit'], description: 'Deletes a check the agency wrote. Charges it held are checked again.', input: z.object({ id: z.uuid('Rule is required.').describe('The rule.') }),
  run: async (ctx, i) => { const [gone] = await query<{ name: string }>(`delete from billing_check where agency_id = $1 and id = $2 returning name`, [ctx.agency.id, i.id]); if (!gone) throw notFound('Rule'); await logBilling(ctx, `Deleted the billing rule “${gone.name}”`); const ids = await carrying(ctx, `agency_rule:${i.id}`); await recheckIds(ctx, ids); return { checked: ids.length }; },
});

const COLUMN: Record<HoldScope, string> = { payer: 'payer_id', program: 'program_id', staff: 'rendering_user_id', member: 'member_id', code: 'service_code' };
async function targetLabel(ctx: Ctx, scope: HoldScope, target: string): Promise<string> {
  if (scope === 'code') { if (!/^[A-Z0-9]{4,5}$/.test(target)) throw fieldError('target', 'Enter a procedure or revenue code.'); return target; }
  if (scope === 'staff') { const [u] = await query<{ name: string }>(`select u.name from membership m join "user" u on u.id = m.user_id where m.agency_id = $1 and m.user_id = $2`, [ctx.agency.id, target]); if (!u) throw fieldError('target', 'Choose a staff member.'); return u.name; }
  const row = await get(ctx, scope, target); return scope === 'member' ? String(row.number) : String(row.name);
}
defineAction({
  name: 'get_group_holds', title: 'Get holds on groups of charges', effect: 'read', permission: ['service_line.view'], description: 'Holds placed on every charge of a payer, program, staff member, member or code, with how many open charges each one stops.', input: z.object({}),
  run: async (ctx) => {
    const holds = await loadHolds(ctx); const lines = holds.length ? await openLines(ctx) : [];
    return { holds: holds.map((h) => { const mine = lines.filter((l) => (l[COLUMN[h.scope]] ?? (h.scope === 'code' ? l.revenue_code : null)) === h.target); return { ...h, charges: mine.length, amount: Math.round(mine.reduce((s, l) => s + n(l.charge), 0) * 100) / 100 }; }) };
  },
});
defineAction({
  name: 'place_group_hold', title: 'Hold a group of charges', effect: 'final', permission: ['service_line.edit'], description: 'Puts every open and future charge of one payer, program, staff member, member or code on hold until the hold is released or its last day passes.',
  input: z.object({ scope: z.enum(HOLD_SCOPES).describe('What the hold is on.'), target: z.string().trim().min(1, 'Choose what to hold.').max(80).describe('Its id, or the code.'), reason: z.string().min(1, 'Reason is required.').describe('A value of the Hold reason list.'), note: z.string().trim().max(200).nullish().describe('What it is waiting for.'), until: z.iso.date('Enter a date.').nullish().describe('Last day of the hold, if known.') }),
  run: async (ctx, i) => {
    const target = i.scope === 'code' ? i.target.toUpperCase() : i.target; const label = await targetLabel(ctx, i.scope, target);
    const option = (await agencyPicklists(ctx.agency.id)).find((p) => p.key === 'hold_reason')?.options.find((o) => o.value === i.reason && o.active !== false); if (!option) throw fieldError('reason', 'Choose a hold reason from the list.');
    if (i.until && i.until < today(ctx)) throw fieldError('until', 'The last day cannot be in the past.');
    const [saved] = await query<{ id: string }>(`insert into billing_hold (agency_id, scope, target, target_label, reason, reason_label, note, until, created_by, by_name, created_at) values ($1,$2,$3,$4,$5,$6,$7,$8,$9,$10,$11) on conflict do nothing returning id`, [ctx.agency.id, i.scope, target, label, i.reason, option.label, i.note || null, i.until ?? null, ctx.user.id, ctx.user.name, now()]);
    if (!saved) throw badRequest(`${label} is already on hold.`);
    await logBilling(ctx, `Put all charges for ${label} on hold: ${option.label}${i.note ? `. ${i.note}` : ''}`);
    const ids = (await rows<{ id: string }>(ctx, 'service_line', `${OPEN} and ${i.scope === 'code' ? 'coalesce(t.service_code, t.revenue_code)' : `t.${COLUMN[i.scope]}::text`} = $2`, [target])).map((r) => r.id); await recheckIds(ctx, ids);
    return { id: saved.id, held: ids.length };
  },
});
/** Ends holds whose last day has passed, and those a person releases, and checks their charges again. */
async function endHolds(ctx: Ctx, ids: string[], reason: string): Promise<{ released: number; charges: number; ready: number }> {
  const done = await query<{ id: string; target_label: string }>(`update billing_hold set released_at = $3, released_by = $4, release_reason = $5 where agency_id = $1 and id = any($2::uuid[]) and released_at is null returning id, target_label`, [ctx.agency.id, ids, now(), ctx.user.id, reason]);
  const lines = new Set<string>(); for (const h of done) { for (const id of await carrying(ctx, `group_hold:${h.id}`)) lines.add(id); await logBilling(ctx, `Released the hold on all charges for ${h.target_label}: ${reason}`); }
  await recheckIds(ctx, [...lines]);
  const [r] = lines.size ? await query<{ n: number }>(`select count(*)::int as n from o_service_line where agency_id = $1 and id = any($2::uuid[]) and status <> 'held'`, [ctx.agency.id, [...lines]]) : [{ n: 0 }];
  return { released: done.length, charges: lines.size, ready: r!.n };
}
defineAction({
  name: 'release_group_holds', title: 'Release holds on groups of charges', effect: 'final', permission: ['service_line.edit'], description: 'Ends one or more holds on a payer, program, staff member, member or code. Their charges are checked again and stay held if another check fails.',
  input: z.object({ ids: z.array(z.uuid()).min(1, 'Choose a hold.').max(100).describe('The holds.'), reason: z.string().trim().min(3, 'Give a reason.').max(300).describe('Why they end.') }),
  run: async (ctx, i) => { const out = await endHolds(ctx, i.ids, i.reason); if (!out.released) throw badRequest('This hold was already released.'); return out; },
});
/** Daily: a hold ends the day after its last day. */
export async function endPastHolds(ctx: Ctx): Promise<number> {
  const past = await query<{ id: string }>(`select id from billing_hold where agency_id = $1 and released_at is null and until < $2::date`, [ctx.agency.id, today(ctx)]);
  return past.length ? (await endHolds(ctx, past.map((p) => p.id), 'The last day of the hold passed')).released : 0;
}

defineAction({
  name: 'record_disclosure_basis', title: 'Record why a service may be disclosed to the payer', effect: 'final', permission: ['service_line.view', 'phi.sensitive'], description: 'For a charge from a restricted record: records the consent or other legal basis for its disclosure to the payer, and checks the charge again.',
  input: z.object({ charge_id: z.uuid('Charge is required.').describe('The charge.'), basis: z.enum(['consent', 'part2_payment_consent', 'required_by_law', 'other']).describe('What allows it.'), detail: z.string().trim().min(5, 'Say where it is on file.').max(500).describe('The document and its date, or the law.') }),
  run: async (ctx, i) => {
    const line = await get(ctx, 'service_line', i.charge_id); if (line.claim_id) throw badRequest('This charge is already on a claim.');
    const findings = ((line.check_results as { findings?: Array<{ code: string }> } | null)?.findings ?? []); if (!findings.some((f) => f.code === 'sensitive_disclosure')) throw badRequest('This charge is not waiting for a disclosure review.');
    const overrides = (Array.isArray(line.overrides) ? line.overrides as Row[] : []).filter((o) => o.code !== 'sensitive_disclosure');
    await update(ctx, 'service_line', line.id, { overrides: [...overrides, { code: 'sensitive_disclosure', by: ctx.user.id, by_name: ctx.user.name, at: now().toISOString(), basis: i.basis, reason: i.detail }] }, 'Disclosure to the payer reviewed');
    const { recheckLine } = await import('./lines.js'); return { charge: await recheckLine(ctx, line.id) };
  },
});
