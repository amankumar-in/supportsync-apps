// The rule values of a health plan or county, once for every agency: each value with its document, edition, page and dates. A version is never overwritten; a new one
// follows it, and it counts only after a second Operator confirmed it. What the law or the product starts with stays in the rule catalog and is read from there.
// Precedents: MCG's and InterQual's criteria editions (dated, with their source) and the plan form library (one person maps, another approves).
import { query, transaction } from '../../../db/client.js';
import { addDays, dayIn, DEFAULT_ZONE } from '../../../lib/agency-date.js';
import { now } from '../../../lib/clock.js';
import { conflict, fieldError, notFound } from '../../../lib/errors.js';
import { usDay } from '../../../lib/words.js';
import { registerDdl } from '../../../platform/ddl.js';
import { ruleEntry, ruleProblem, RULES, ruleText, startOf, type RuleEntry } from '../../programs/rule-catalog.js';
import { consoleAudit, type Operator } from '../access.js';
import { PROGRAMS } from '../registry.js';
import { agencyFacts, placeOf, places, programName, programType, worksWith, type Place } from './profile-places.js';
import { approvalKind, askApproval, openApprovals, type Decider } from './approvals.js';

registerDdl(
  `create table if not exists pc_profile (key text primary key, kind text not null, seeded_at timestamptz not null)`,
  `create table if not exists pc_profile_rule (id uuid primary key default gen_random_uuid(), profile_key text not null references pc_profile(key), program_type text not null, rule_key text not null, version integer not null, value text not null, kind text not null,
     source_document text, source_edition text, source_page text, source_link text, effective_from date, effective_to date, state text not null default 'draft', entered_by text, entered_by_name text not null, entered_at timestamptz not null,
     confirmed_by text, confirmed_by_name text, confirmed_at timestamptz, retired_by_name text, retired_at timestamptz, retired_reason text, unique (profile_key, program_type, rule_key, version))`,
);

export type Kind = 'law' | 'contract' | 'suggestion';
export interface Version { id: string; profile_key: string; program_type: string; rule_key: string; version: number; value: string; kind: Kind; source_document: string | null; source_edition: string | null; source_page: string | null; source_link: string | null; effective_from: string | null; effective_to: string | null; state: 'draft' | 'confirmed' | 'retired'; entered_by: string | null; entered_by_name: string; entered_at: Date; confirmed_by_name: string | null; confirmed_at: Date | null; retired_by_name: string | null; retired_at: Date | null; retired_reason: string | null }
const COLUMNS = `id, profile_key, program_type, rule_key, version, value, kind, source_document, source_edition, source_page, source_link, effective_from::text, effective_to::text, state, entered_by, entered_by_name, entered_at, confirmed_by_name, confirmed_at, retired_by_name, retired_at, retired_reason`;
export const today = () => dayIn(DEFAULT_ZONE, now());
export const sourceText = (v: Pick<Version, 'source_document' | 'source_edition' | 'source_page'>): string | null => [v.source_document, v.source_edition, v.source_page && (/^\d/.test(v.source_page) ? `page ${v.source_page}` : v.source_page)].filter(Boolean).join(', ') || null;

/** A county contracts for its own programs; everything else is agreed with a health plan. */
const COUNTY_TYPES = ['capts', 'bh', 'foster'];
/** The rules an agency can record for this kind of program. The record itself refuses the others (objects/programs.ts), so they are not offered here. */
export const rulesHere = (type: string): RuleEntry[] => RULES.filter((e) => e.programs.includes(type));
export const programsOf = (place: Place): string[] => [...new Set(PROGRAMS.map((p) => p.recordType))].filter((t) => (place.kind === 'county' ? COUNTY_TYPES.includes(t) : t !== 'capts' && t !== 'foster') && rulesHere(t).length > 0);

/** For a limit that the state set: which direction gives away what the state does not allow. A rule without an entry is not compared, because more is neither stricter nor looser there. */
const LOOSER: Record<string, 'more' | 'less'> = { provider_change_days: 'more', chw_day_units: 'more', chw_group_size: 'more', chw_plan_from_unit: 'more', doula_visits: 'more', doula_more_visits: 'more', asthma_day_units: 'more', asthma_assessments: 'more', asthma_lifetime: 'more', medicare_minutes: 'less', medicare_visit_months: 'more' };
export const stateValueOf = (e: RuleEntry, type: string) => { const s = startOf(e, type); return s.label === 'LAW' && s.value !== null ? { value: s.value, text: ruleText(e, s.value), source: s.source } : null; };
export function isLooser(e: RuleEntry, type: string, value: string | null): boolean {
  const state = stateValueOf(e, type); const way = LOOSER[e.key]; if (!state || !way || value === null || value === '') return false;
  return way === 'more' ? Number(value) > Number(state.value) : Number(value) < Number(state.value);
}

// ---------- What the code already knows ----------
/** The catalog names a plan's own document for some values. Those stand on that plan's profile as a draft, once; nobody has confirmed them. */
function knownFor(place: Place): Array<{ type: string; rule: string; value: string; document: string; page: string | null }> {
  if (place.kind !== 'plan') return [];
  return programsOf(place).flatMap((type) => rulesHere(type).flatMap((e) => {
    const s = startOf(e, type, place.key); if (s.value === null || !s.source || s.label === 'LAW' || /^Suggested value/i.test(s.source) || ![place.name, place.short].some((n) => s.source!.toLowerCase().includes(n.toLowerCase()))) return [];
    const page = /, page (\d+)$/.exec(s.source); return [{ type, rule: e.key, value: s.value, document: page ? s.source.slice(0, page.index) : s.source, page: page?.[1] ?? null }];
  }));
}
/** One record for each plan and county. A plan that an Operator adds to the registry gets its own the next time somebody looks. */
export async function ensureProfiles(): Promise<void> {
  const all = places(); const have = new Set((await query<{ key: string }>(`select key from pc_profile`)).map((r) => r.key)); if (all.every((p) => have.has(p.key))) return;
  await transaction(async (q) => {
    await q(`select pg_advisory_xact_lock(hashtext('pc_profile'))`);
    for (const p of all) {
      const [made] = await q(`insert into pc_profile (key, kind, seeded_at) values ($1,$2,$3) on conflict do nothing returning key`, [p.key, p.kind, now()]); if (!made) continue;
      for (const k of knownFor(p)) await q(`insert into pc_profile_rule (profile_key, program_type, rule_key, version, value, kind, source_document, source_page, entered_by_name, entered_at) values ($1,$2,$3,1,$4,'contract',$5,$6,'SupportSync, shipped',$7)`, [p.key, k.type, k.rule, k.value, k.document, k.page, now()]);
    }
  });
}
export function placeNamed(key: string): Place { const p = placeOf(key); if (!p) throw notFound('Health plan or county'); return p; }

// ---------- Reading ----------
export const versionsOf = (keys: string[]): Promise<Version[]> => query<Version>(`select ${COLUMNS} from pc_profile_rule where profile_key = any($1) order by program_type, rule_key, version desc`, [keys]);
const covers = (v: Version, on: string) => v.state === 'confirmed' && (!v.effective_from || v.effective_from <= on) && (!v.effective_to || v.effective_to >= on);
export const inForce = (list: Version[], type: string, rule: string, on = today()): Version | null => list.find((v) => v.program_type === type && v.rule_key === rule && covers(v, on)) ?? null;
export const upcoming = (list: Version[], on = today()): Version[] => list.filter((v) => v.state === 'confirmed' && v.effective_from !== null && v.effective_from > on);

export type Layer = 'state' | 'county' | 'plan' | 'start';
export interface ProfileValue { program: string; key: string; label: string; group: string; value: string | null; text: string; /** Who sets this value. */ layer: Layer | null; kind: Kind | null; confirmed: boolean; source: string | null; link: string | null; looser: boolean; state: { text: string; source: string | null } | null; version: string | null }
/** The value of one rule on a profile: what was confirmed, else what waits to be confirmed, else what the state or the product starts with. */
export function valueOf(place: Place, list: Version[], e: RuleEntry, type: string, on = today()): ProfileValue {
  const own = inForce(list, type, e.key, on) ?? list.find((v) => v.program_type === type && v.rule_key === e.key && v.state === 'draft') ?? null; const state = stateValueOf(e, type);
  const base = { program: type, key: e.key, label: e.label, group: e.group, state: state && { text: state.text, source: state.source } };
  if (own) return { ...base, value: own.value, text: ruleText(e, own.value), layer: place.kind, kind: own.kind, confirmed: own.state === 'confirmed', source: sourceText(own), link: own.source_link, looser: isLooser(e, type, own.value), version: own.id };
  const s = startOf(e, type, place.kind === 'plan' ? place.key : null); const law = s.label === 'LAW' && s.value !== null;
  return { ...base, value: s.value, text: ruleText(e, s.value), layer: s.value === null ? null : law ? 'state' : 'start', kind: s.value === null ? null : law ? 'law' : 'suggestion', confirmed: false, source: s.source, link: null, looser: false, version: null };
}
/** For guided setup: every rule of these programs that has a value on the profile, in the words people read. A rule nobody knows a value for is left out. */
export async function profileRules(planKey: string, programs: string[]): Promise<Array<{ ruleKey: string; programType: string; label: string; value: string; confirmed: boolean; source: string | null }>> {
  const place = placeNamed(planKey); await ensureProfiles(); const list = await versionsOf([planKey]);
  return [...new Set(programs.map(programType))].flatMap((type) => rulesHere(type).map((e) => valueOf(place, list, e, type))).filter((v) => v.value !== null).map((v) => ({ ruleKey: v.key, programType: v.program, label: v.label, value: v.text, confirmed: v.confirmed, source: v.source }));
}

// ---------- Entering and confirming ----------
export interface RuleInput { program: string; rule: string; value: string; kind: Kind; source_document: string | null; source_edition: string | null; source_page: string | null; source_link: string | null; effective_from: string | null; effective_to: string | null }
export const RULE_KIND = 'plan_profile_rule'; interface Payload { act: 'confirm' | 'retire'; id: string }
export const waitingRules = async (): Promise<Map<string, { id: string; by: string }>> => new Map((await openApprovals(RULE_KIND)).map((a) => [(a.payload as Payload).id, { id: a.id, by: a.asked_by_name }]));

export async function enterValue(o: Operator, key: string, i: RuleInput): Promise<string> {
  const place = placeNamed(key); await ensureProfiles(); const type = programType(i.program); const e = ruleEntry(i.rule); if (!e || !programsOf(place).includes(type) || !e.programs.includes(type)) throw fieldError('rule', 'Rule is required.');
  const wrong = ruleProblem(e, i.value); if (wrong) throw fieldError('value', wrong); if (i.effective_from && i.effective_to && i.effective_to < i.effective_from) throw fieldError('effective_to', 'Effective to can’t be before Effective from.');
  const waits = await waitingRules();
  return transaction(async (q) => {
    await q(`select pg_advisory_xact_lock(hashtext($1))`, [`pc_profile_rule:${key}:${type}:${i.rule}`]);
    const rows = await q<Version>(`select ${COLUMNS} from pc_profile_rule where profile_key = $1 and program_type = $2 and rule_key = $3 order by version desc`, [key, type, i.rule]); const draft = rows.find((r) => r.state === 'draft');
    if (draft && waits.has(draft.id)) throw conflict(`Version ${draft.version} waits for approval. Take that request back first.`);
    const version = (rows[0]?.version ?? 0) + 1;
    if (draft) await q(`update pc_profile_rule set state = 'retired', retired_by_name = $2, retired_at = $3, retired_reason = $4 where id = $1`, [draft.id, o.user.name, now(), `Version ${version} took its place`]);
    const [made] = await q<{ id: string }>(`insert into pc_profile_rule (profile_key, program_type, rule_key, version, value, kind, source_document, source_edition, source_page, source_link, effective_from, effective_to, entered_by, entered_by_name, entered_at) values ($1,$2,$3,$4,$5,$6,$7,$8,$9,$10,$11,$12,$13,$14,$15) returning id`,
      [key, type, i.rule, version, i.value, i.kind, i.source_document, i.source_edition, i.source_page, i.source_link, i.effective_from, i.effective_to, o.user.id, o.user.name, now()]);
    await consoleAudit(o, { action: 'plan_profile.enter', area: 'readiness', target: made!.id, summary: `Entered “${e.label}” of ${place.name}, ${programName(type)}: ${ruleText(e, i.value)}.`, before: draft ? { value: draft.value } : null, after: { ...i, program: type } }); return made!.id;
  });
}
const versionOf = async (id: string, key?: string): Promise<Version> => { const [v] = await query<Version>(`select ${COLUMNS} from pc_profile_rule where id = $1 and ($2::text is null or profile_key = $2)`, [id, key ?? null]); if (!v) throw notFound('Value'); return v; };

/** Asks a second Operator to confirm a draft, or to take a confirmed value out of use. */
export async function askRule(o: Operator, key: string, id: string, act: 'confirm' | 'retire', reason: string | null): Promise<{ id: string }> {
  const v = await versionOf(id, key); const place = placeNamed(key); const e = ruleEntry(v.rule_key)!; if ((await waitingRules()).has(id)) throw conflict('This value already waits for approval.');
  if (act === 'confirm') { if (v.state !== 'draft') throw conflict('This version is not a draft any more.'); if (!v.source_document) throw fieldError('source_document', 'Source document is required for a confirmed value.'); if (!v.effective_from) throw fieldError('effective_from', 'Effective from is required.'); }
  else if (v.state !== 'confirmed') throw conflict('Only a confirmed value is taken out of use this way.');
  const was = inForce(await versionsOf([key]), v.program_type, v.rule_key, v.effective_from ?? today()); const state = stateValueOf(e, v.program_type); const loose = isLooser(e, v.program_type, v.value); const agencies = (await agencyFacts(null)).filter((a) => worksWith(a, key)).length;
  return askApproval(o, { kind: RULE_KIND, title: `${act === 'confirm' ? 'Confirm' : 'Take out of use'}: ${e.label}, ${place.short}`, payload: { act, id } satisfies Payload, reach: agencies, reason,
    summary: act === 'confirm' ? `${programName(v.program_type)}. ${sourceText(v)}.${loose ? ` This is looser than the state’s value (${state!.text}).` : ''} No agency changes until the value is handed out.` : `${programName(v.program_type)}. Agencies keep what they have.`,
    changes: [{ what: `${e.label}, from ${v.effective_from ? usDay(v.effective_from) : 'the beginning'}`, before: was && was.id !== v.id ? ruleText(e, was.value) : act === 'retire' ? ruleText(e, v.value) : null, after: act === 'confirm' ? ruleText(e, v.value) : null }, ...(act === 'confirm' && v.source_link ? [{ what: 'Link', after: v.source_link }] : [])] });
}
/** A draft that nobody relies on goes at once. It stays on file as retired. */
export async function dropDraft(o: Operator, key: string, id: string): Promise<void> {
  const v = await versionOf(id, key); if ((await waitingRules()).has(id)) throw conflict('This value waits for approval. Take that request back first.');
  const [gone] = await query(`update pc_profile_rule set state = 'retired', retired_by_name = $2, retired_at = $3, retired_reason = 'Draft removed' where id = $1 and state = 'draft' returning id`, [id, o.user.name, now()]); if (!gone) throw conflict('This version is not a draft any more.');
  await consoleAudit(o, { action: 'plan_profile.drop', area: 'readiness', target: id, summary: `Removed a draft of “${ruleEntry(v.rule_key)?.label ?? v.rule_key}” of ${placeNamed(key).name}.`, before: { value: v.value } });
}

/** Whoever typed the value cannot also be the one who vouches for it, also when somebody else asked. */
const barred = (o: Decider, act: Payload['act'], v: Version): string | null => (act === 'confirm' && v.entered_by === o.user.id ? 'You entered this value. Somebody else has to confirm it.' : null);
approvalKind<Payload>(RULE_KIND, { label: 'Value of a health plan or county', needs: 'readiness.manage', mayDecide: async (o, p) => { const [v] = await query<Version>(`select ${COLUMNS} from pc_profile_rule where id = $1`, [p.id]); return v ? barred(o, p.act, v) : null; }, apply: async (p, approver, asked) => transaction(async (q) => {
  const [v] = await q<Version>(`select ${COLUMNS} from pc_profile_rule where id = $1 for update`, [p.id]); if (!v) throw notFound('Value'); const e = ruleEntry(v.rule_key); const place = placeNamed(v.profile_key); if (!e) throw conflict('SupportSync no longer has this rule.');
  if (p.act === 'retire') {
    if (v.state !== 'confirmed') throw conflict('This value is not in use any more.');
    await q(`update pc_profile_rule set state = 'retired', retired_by_name = $2, retired_at = $3, retired_reason = $4 where id = $1`, [v.id, approver.user.name, now(), `Asked for by ${asked.byName}`]);
    await consoleAudit(approver, { action: 'plan_profile.retire', area: 'readiness', target: v.id, summary: `Took “${e.label}” of ${place.name} out of use.`, before: { value: v.value } }); return `${e.label} of ${place.short} is out of use.`;
  }
  if (v.state !== 'draft') throw conflict('This version is not a draft any more. A newer one took its place.');
  const why = barred(approver, p.act, v); if (why) throw conflict(why);
  await q(`select pg_advisory_xact_lock(hashtext($1))`, [`pc_profile_rule:${v.profile_key}:${v.program_type}:${v.rule_key}`]);
  const from = v.effective_from!; const others = await q<Version>(`select ${COLUMNS} from pc_profile_rule where profile_key = $1 and program_type = $2 and rule_key = $3 and state = 'confirmed'`, [v.profile_key, v.program_type, v.rule_key]);
  // The value before stays on file up to the day before. One that began on the same day or later is a later edition: the same day is replaced, a later day ends this one.
  for (const x of others) {
    const start = x.effective_from ?? '0001-01-01';
    if (start === from) await q(`update pc_profile_rule set state = 'retired', retired_by_name = $2, retired_at = $3, retired_reason = $4 where id = $1`, [x.id, approver.user.name, now(), `Version ${v.version} took its place`]);
    else if (start < from && (!x.effective_to || x.effective_to >= from)) await q(`update pc_profile_rule set effective_to = $2 where id = $1`, [x.id, addDays(from, -1)]);
  }
  const next = others.map((x) => x.effective_from).filter((d): d is string => Boolean(d && d > from)).sort()[0]; const to = next && (!v.effective_to || v.effective_to >= next) ? addDays(next, -1) : v.effective_to;
  await q(`update pc_profile_rule set state = 'confirmed', effective_to = $2, confirmed_by = $3, confirmed_by_name = $4, confirmed_at = $5 where id = $1`, [v.id, to, approver.user.id, approver.user.name, now()]);
  await consoleAudit(approver, { action: 'plan_profile.confirm', area: 'readiness', target: v.id, summary: `Confirmed “${e.label}” of ${place.name}, ${programName(v.program_type)}: ${ruleText(e, v.value)} from ${from}.`, after: { value: v.value, source: sourceText(v), entered_by: v.entered_by_name } });
  return `${e.label} of ${place.short} is ${ruleText(e, v.value)} from ${usDay(from)}.`;
}) });
