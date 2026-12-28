// Confirmed values of a health plan or county go into the rules of agencies: first what is the same, what would change and what the agency set itself, then a second
// Operator, then agency by agency with its own result. What an agency entered itself is never touched. One hand-out can be taken back while nothing changed since.
// Precedents: Salesforce package push upgrades (chosen subscribers, a result for each) and MDM policy roll-outs, where a device's own setting is reported and kept.
import { createHash } from 'node:crypto';
import { query, transaction } from '../../../db/client.js';
import { inAgency } from '../../../db/scope.js';
import { dayIn } from '../../../lib/agency-date.js';
import { now } from '../../../lib/clock.js';
import { badRequest, conflict, HttpError, logFailure, notFound } from '../../../lib/errors.js';
import { count, usDay } from '../../../lib/words.js';
import { runAction } from '../../../platform/actions.js';
import { registerDdl } from '../../../platform/ddl.js';
import { deleteRecord, updateRecord } from '../../../platform/engine.js';
import { recordSetupChange } from '../../../platform/setup-history.js';
import { ruleEntry, ruleText } from '../../programs/rule-catalog.js';
import { rulesOn } from '../../programs/rules.js';
import { assertAgencyScope, consoleAudit, type Operator } from '../access.js';
import { operatorCtx } from '../packs/sections.js';
import { approvalKind, askApproval, openApprovals, type ApprovalChange } from './approvals.js';
import { agencyFacts, programName, worksWith, type AgencyFacts } from './profile-places.js';
import { ensureProfiles, inForce, isLooser, placeNamed, programsOf, rulesHere, upcoming, valueOf, versionsOf, type Version } from './profile-rules.js';

registerDdl(
  `create table if not exists pc_profile_handout (id uuid primary key default gen_random_uuid(), profile_key text not null, versions uuid[] not null, asked_by_name text not null, approved_by_name text not null, reason text, at timestamptz not null, undone_by_name text, undone_at timestamptz)`,
  `create table if not exists pc_profile_handout_agency (id uuid primary key default gen_random_uuid(), handout_id uuid not null, agency_id uuid not null references agency(id) on delete cascade, done boolean not null, set_count integer not null default 0, kept_count integer not null default 0, message text, unique (handout_id, agency_id))`,
  // What SupportSync wrote into an agency's rules, with the rows before and after: it tells our value from the agency's own, and is what a hand-out is taken back from.
  `create table if not exists pc_profile_set (id uuid primary key default gen_random_uuid(), agency_id uuid not null references agency(id) on delete cascade, handout_id uuid, profile_key text not null, program_id uuid not null, payer_id uuid not null, rule_key text not null, before jsonb not null, after jsonb not null, by_name text not null, at timestamptz not null, undone_at timestamptz)`,
  `create index if not exists pc_profile_set_agency_idx on pc_profile_set (agency_id, handout_id)`,
);

interface RuleRow { id: string; value: string | null; status: string; source_document: string | null; source_edition: string | null; source_page: string | null; effective_from: string | null; effective_to: string | null; notes: string | null }
const rowsOf = (agencyId: string, programId: string, payerId: string, rule: string) => query<RuleRow>(`select id, value, status, source_document, source_edition, source_page, effective_from::text, effective_to::text, notes from o_program_rule where agency_id = $1 and program_id = $2 and payer_id = $3 and rule_key = $4 and deleted_at is null order by id`, [agencyId, programId, payerId, rule]);
const FIELDS = ['value', 'status', 'source_document', 'source_edition', 'source_page', 'effective_from', 'effective_to', 'notes'] as const;
const sameRow = (a: RuleRow, b: RuleRow) => a.id === b.id && FIELDS.every((k) => (a[k] ?? null) === (b[k] ?? null));

/** `same`: nothing to do. `change`: our value would be written. `own`: the agency set a value itself, which stays. */
export interface Line { state: 'same' | 'change' | 'own'; programId: string; program: string; payerId: string; payer: string; rule: string; label: string; versionId: string; from: string; before: string; after: string; looser: boolean }
export interface Comparison { id: string; name: string; kind: string; lines: Line[]; /** Changes as soon as anything it was worked out from changes. */ token: string }

/** The confirmed values that can go out: those in force, and those that start later, which the agency's rules keep beside the present ones until their day. */
export const handable = (list: Version[]): Version[] => list.filter((v) => v.state === 'confirmed' && (inForce(list, v.program_type, v.rule_key)?.id === v.id || upcoming(list).some((u) => u.id === v.id))).sort((a, b) => a.rule_key.localeCompare(b.rule_key) || String(a.effective_from).localeCompare(String(b.effective_from)));

async function compare(a: AgencyFacts, key: string, versions: Version[]): Promise<Comparison> {
  const lines: Line[] = []; const today = dayIn(a.timezone); const cache = new Map<string, Awaited<ReturnType<typeof rulesOn>>>();
  // The rows as SupportSync last left them, first to last. A row of the agency that only stood beside ours, or that we only ended, stays the agency's.
  const mine = new Map<string, RuleRow>(); for (const w of await query<{ before: RuleRow[]; after: RuleRow[] }>(`select before, after from pc_profile_set where agency_id = $1 and undone_at is null order by at, id`, [a.id])) for (const r of w.after) {
    const was = w.before.find((b) => b.id === r.id); const ours = mine.get(r.id); if (!was || (ours && sameRow(ours, was)) || was.value !== r.value || was.status !== r.status || was.source_document !== r.source_document) mine.set(r.id, r); else mine.delete(r.id);
  }
  const recorded = new Map((await query<RuleRow & { people: number }>(
    // A value that a setup pack or an Operator put there, and that nobody at the agency touched or confirmed, is not the agency's own.
    `select r.id, r.value, r.status, r.source_document, r.source_edition, r.source_page, r.effective_from::text, r.effective_to::text, r.notes, (select count(*)::int from membership m where m.agency_id = r.agency_id and m.user_id in (r.created_by, r.updated_by)) as people from o_program_rule r where r.agency_id = $1 and r.deleted_at is null`, [a.id])).map((r) => [r.id, r]));
  for (const program of a.programs) for (const payer of a.payers.filter((p) => p.place === key)) for (const v of versions) {
    const e = ruleEntry(v.rule_key); if (v.program_type !== program.type || !e || !e.programs.includes(program.type)) continue;
    const from = v.effective_from && v.effective_from > today ? v.effective_from : today; const at = `${program.id}:${payer.id}:${from}`; if (!cache.has(at)) cache.set(at, await rulesOn(query, a.id, program.id, payer.id, from));
    const has = cache.get(at)!.find((r) => r.key === v.rule_key); if (!has) continue;
    const row = has.id ? recorded.get(has.id) : null; const ours = has.id ? mine.get(has.id) : null;
    // Any field counts: whoever changed a date, the edition or a note looked at the rule and made it theirs.
    const own = Boolean(row && row.value !== null && !(ours && sameRow(ours, row)) && (row.status === 'confirmed' || row.people > 0));
    const state = has.value === v.value && (has.confirmed || own) ? 'same' as const : own ? 'own' as const : 'change' as const;
    lines.push({ state, programId: program.id, program: program.name, payerId: payer.id, payer: payer.name, rule: v.rule_key, label: e.label, versionId: v.id, from, before: `${has.text}${has.value !== null && !has.confirmed ? ', not confirmed' : ''}`, after: ruleText(e, v.value), looser: isLooser(e, program.type, v.value) });
  }
  return { id: a.id, name: a.name, kind: a.kind, lines, token: createHash('sha256').update(JSON.stringify(lines)).digest('hex').slice(0, 24) };
}
/** What a hand-out would do in each agency that works with this plan or county. */
export async function preview(o: Pick<Operator, 'scopeAgencyId'> | null, key: string, versions: Version[], only?: string[]): Promise<Comparison[]> {
  const out: Comparison[] = []; for (const a of await agencyFacts(o, only)) if (a.status === 'active' && worksWith(a, key)) out.push(await compare(a, key, versions)); return out;
}

/** The agency's own "Confirmed by" names only its staff, and an Operator is none of them: SupportSync writes as the product itself, which leaves it empty. The Operator's name stands in the agency's history, and the console's audit trail has their account. */
const writer = (a: AgencyFacts, o: Operator) => { const ctx = operatorCtx(a.record, o); return { ...ctx, user: { ...ctx.user, id: 'system' } }; };
/** Writes the changes into one agency, all or none, through the action that the agency's own rules page uses, so that its history keeps the value before up to the day before. */
async function write(o: Operator, a: AgencyFacts, key: string, versions: Version[], c: Comparison, handoutId: string | null): Promise<number> {
  const groups = new Map<string, Line[]>(); for (const l of c.lines) if (l.state === 'change') { const g = `${l.programId}:${l.payerId}:${l.rule}`; groups.set(g, [...(groups.get(g) ?? []), l]); }
  if (!groups.size) return 0; const ctx = writer(a, o);
  await inAgency(a.id, () => transaction(async () => {
    for (const lines of groups.values()) {
      const { programId, payerId, rule } = lines[0]!; const before = await rowsOf(a.id, programId, payerId, rule);
      for (const l of lines) {
        const v = versions.find((x) => x.id === l.versionId)!;
        const { id } = await runAction(ctx, 'set_program_rule', { program_id: programId, payer_id: payerId, rule_key: rule, value: v.value, confirmed: true, source_document: v.source_document, source_edition: v.source_edition, source_page: v.source_page, effective_from: l.from, notes: 'From SupportSync’s record of this plan or county' }) as { id: string };
        const [made] = await query<{ effective_to: string | null }>(`select effective_to::text from o_program_rule where id = $1`, [id]); if (v.effective_to && !made?.effective_to) await updateRecord(ctx, 'program_rule', id, { effective_to: v.effective_to }, { system: true, reason: 'The document gives an end date' });
      }
      await query(`insert into pc_profile_set (agency_id, handout_id, profile_key, program_id, payer_id, rule_key, before, after, by_name, at) values ($1,$2,$3,$4,$5,$6,$7,$8,$9,$10)`, [a.id, handoutId, key, programId, payerId, rule, JSON.stringify(before), JSON.stringify(await rowsOf(a.id, programId, payerId, rule)), o.user.name, now()]);
    }
  }));
  return groups.size;
}
const kept = (c: Comparison): number => new Set(c.lines.filter((l) => l.state === 'own').map((l) => `${l.programId}:${l.payerId}:${l.rule}`)).size;
const told = (c: Comparison, name: string): string => { const list = c.lines.filter((l) => l.state === 'change').map((l) => `${l.label}, ${l.after} from ${usDay(l.from)}`); const own = kept(c); return `SupportSync set ${count(list.length, 'program rule')} for ${name} from its documents: ${list.slice(0, 12).join('; ')}${list.length > 12 ? `; and ${list.length - 12} more` : ''}.${own ? ` ${count(own, 'rule')} that your agency set itself stayed as ${own === 1 ? 'it is' : 'they are'}.` : ''}`; };

/** For guided setup: the confirmed values of a plan (or county) go into one agency. `only` names rules (`outreach_attempts`) or a rule of one program (`ecm:outreach_attempts`). */
export async function adoptProfile(o: Operator, agencyId: string, planKey: string, only?: string[]): Promise<{ set: number; kept: number; notConfirmed: number }> {
  assertAgencyScope(o, agencyId); const place = placeNamed(planKey); await ensureProfiles(); const [a] = await agencyFacts(null, [agencyId]); if (!a) throw notFound('Agency');
  const wanted = (type: string, rule: string) => !only || only.includes(rule) || only.includes(`${type}:${rule}`); const list = await versionsOf([planKey]); const versions = handable(list).filter((v) => wanted(v.program_type, v.rule_key));
  const c = await compare(a, planKey, versions); const set = await write(o, a, planKey, versions, c, null); const types = [...new Set(a.programs.map((p) => p.type))].filter((t) => programsOf(place).includes(t));
  const notConfirmed = types.flatMap((t) => rulesHere(t).filter((e) => wanted(t, e.key)).map((e) => valueOf(place, list, e, t))).filter((v) => v.value !== null && !v.confirmed).length;
  if (set) await consoleAudit(o, { action: 'plan_profile.adopt', area: 'readiness', agencyId, target: planKey, summary: `Set ${count(set, 'program rule')} of ${a.name} from the record of ${place.name}.`, after: { set, kept: kept(c), notConfirmed }, agencySummary: told(c, place.name) });
  return { set, kept: kept(c), notConfirmed };
}

// ---------- One hand-out to several agencies ----------
export const HANDOUT_KIND = 'plan_profile_handout'; export const UNDO_KIND = 'plan_profile_undo';
interface Payload { key: string; versions: string[]; agencies: Array<{ id: string; token: string }>; reason: string | null }
export async function askHandout(o: Operator, key: string, i: { agencies: Array<{ id: string; token: string }>; versions: string[]; reason: string | null }): Promise<{ id: string }> {
  const place = placeNamed(key); const versions = handable(await versionsOf([key])).filter((v) => i.versions.includes(v.id)); if (!versions.length || versions.length !== new Set(i.versions).size) throw conflict('The confirmed values changed since you opened this. Load the page again.');
  const seen = await preview(null, key, versions, i.agencies.map((a) => a.id)); const changes: ApprovalChange[] = [];
  for (const a of i.agencies) { const c = seen.find((x) => x.id === a.id); if (!c) throw badRequest('Choose agencies that work with this plan or county.'); if (c.token !== a.token) throw conflict(`${c.name} changed since you opened this. Load the page again.`); if (!c.lines.some((l) => l.state === 'change')) throw badRequest(`Nothing would change at ${c.name}.`); changes.push(...c.lines.filter((l) => l.state === 'change').map((l) => ({ what: `${c.name}: ${l.label}${l.looser ? ' (looser than the state)' : ''}, from ${usDay(l.from)}`, before: l.before, after: l.after }))); }
  return askApproval(o, { kind: HANDOUT_KIND, title: `Hand out ${place.short} to ${count(seen.length, 'agency', 'agencies')}`, summary: 'Values that an agency set itself stay as they are.', changes, payload: { key, versions: i.versions, agencies: i.agencies, reason: i.reason } satisfies Payload, reach: seen.length, reason: i.reason });
}
approvalKind<Payload>(HANDOUT_KIND, { label: 'Hand-out of plan or county rules', needs: 'readiness.manage', apply: async (p, approver, asked) => {
  const place = placeNamed(p.key); const versions = handable(await versionsOf([p.key])).filter((v) => p.versions.includes(v.id)); if (versions.length !== p.versions.length) throw conflict('A value changed since this was asked. Hand it out again.');
  const [h] = await query<{ id: string }>(`insert into pc_profile_handout (profile_key, versions, asked_by_name, approved_by_name, reason, at) values ($1,$2,$3,$4,$5,$6) returning id`, [p.key, p.versions, asked.byName, approver.user.name, p.reason, now()]); const done: string[] = []; const failed: string[] = [];
  for (const wanted of p.agencies) {
    const [a] = await agencyFacts(null, [wanted.id]); if (!a) { failed.push('an agency that is closed'); continue; } let set = 0; let own = 0; let problem: string | null = null; let c: Comparison | null = null;
    // One agency that changed, or that refuses a value, does not hold up the others.
    try { if (a.status !== 'active') problem = 'The agency is not active now. Nothing was set.'; else { c = await compare(a, p.key, versions); if (c.token !== wanted.token) problem = 'Its rules changed after this was asked. Nothing was set.'; else { own = kept(c); set = await write(approver, a, p.key, versions, c, h!.id); } } }
    catch (e) { if (!(e instanceof HttpError)) logFailure('Handing out rules to one agency')(e); problem = e instanceof HttpError ? e.message : 'It could not be set. Nothing was changed.'; }
    await query(`insert into pc_profile_handout_agency (handout_id, agency_id, done, set_count, kept_count, message) values ($1,$2,$3,$4,$5,$6)`, [h!.id, a.id, !problem, set, own, problem]);
    if (problem) { failed.push(`${a.name} (${problem})`); continue; } done.push(a.name);
    await consoleAudit(approver, { action: 'plan_profile.handout', area: 'readiness', agencyId: a.id, target: h!.id, summary: `Set ${count(set, 'program rule')} of ${a.name} from the record of ${place.name}. Asked for by ${asked.byName}.`, after: { set, kept: own }, reason: p.reason, agencySummary: told(c!, place.name) });
  }
  if (!done.length) { await query(`delete from pc_profile_handout_agency where handout_id = $1`, [h!.id]); await query(`delete from pc_profile_handout where id = $1`, [h!.id]); throw conflict(`Nothing was set. ${failed.join('. ')}`); }
  return `Set in ${count(done.length, 'agency', 'agencies')}.${failed.length ? ` Not set: ${failed.join('; ')}.` : ''}`;
} });

export interface SetRow { id: string; agency_id: string; agency: string; program_id: string; payer_id: string; rule_key: string; before: RuleRow[]; after: RuleRow[] }
const setBy = (handoutId: string) => query<SetRow>(`select s.*, a.name as agency from pc_profile_set s join agency a on a.id = s.agency_id where s.handout_id = $1 and s.undone_at is null order by a.name, s.at desc`, [handoutId]);
/** What changed in the agencies since a hand-out. While this is empty it can be taken back. */
export async function changedSince(handoutId: string): Promise<string[]> {
  const out: string[] = []; for (const s of await setBy(handoutId)) { const at = await rowsOf(s.agency_id, s.program_id, s.payer_id, s.rule_key); if (at.length !== s.after.length || !s.after.every((r) => at.some((x) => sameRow(x, r)))) out.push(`${s.agency}, ${ruleEntry(s.rule_key)?.label ?? s.rule_key}`); } return out;
}
interface Handout { id: string; profile_key: string; asked_by_name: string; approved_by_name: string; reason: string | null; at: Date; undone_by_name: string | null; undone_at: Date | null }
export async function handouts(o: Operator, key: string) {
  const list = await query<Handout>(`select * from pc_profile_handout where profile_key = $1 order by at desc limit 50`, [key]); const results = await query<{ handout_id: string; agency_id: string; agency: string; done: boolean; set_count: number; kept_count: number; message: string | null }>(`select r.*, a.name as agency from pc_profile_handout_agency r join agency a on a.id = r.agency_id where r.handout_id = any($1) and ($2::uuid is null or r.agency_id = $2) order by lower(a.name)`, [list.map((h) => h.id), o.scopeAgencyId]);
  const waits = new Set((await openApprovals(UNDO_KIND)).map((a) => (a.payload as { id: string }).id));
  return list.map((h) => ({ id: h.id, askedBy: h.asked_by_name, approvedBy: h.approved_by_name, reason: h.reason, at: h.at, undoneBy: h.undone_by_name, undoneAt: h.undone_at, undoWaits: waits.has(h.id), agencies: results.filter((r) => r.handout_id === h.id).map((r) => ({ id: r.agency_id, name: r.agency, done: r.done, set: r.set_count, kept: r.kept_count, message: r.message })) })).filter((h) => !o.scopeAgencyId || h.agencies.length);
}
const stopped = (changed: string[]) => conflict(`This can’t be taken back, because rules changed since: ${changed.slice(0, 5).join('; ')}${changed.length > 5 ? `; and ${changed.length - 5} more` : ''}.`);
export async function askUndo(o: Operator, key: string, id: string, reason: string): Promise<{ id: string }> {
  const h = (await handouts(o, key)).find((x) => x.id === id); if (!h) throw notFound('Hand-out'); if (h.undoneAt) throw conflict('This hand-out was already taken back.'); if (h.undoWaits) throw conflict('Taking this back already waits for approval.');
  const changed = await changedSince(id); if (changed.length) throw stopped(changed); const rows = await setBy(id); const agencies = new Set(rows.map((r) => r.agency_id)).size;
  return askApproval(o, { kind: UNDO_KIND, title: `Take back the hand-out of ${placeNamed(key).short}`, summary: 'Each agency gets back the rules it had before.', changes: rows.map((r) => { const e = ruleEntry(r.rule_key); return { what: `${r.agency}: ${e?.label ?? r.rule_key}`, before: 'Handed out', after: 'As before' }; }), payload: { id }, reach: agencies, reason });
}
approvalKind<{ id: string }>(UNDO_KIND, { label: 'Taking back a hand-out', needs: 'readiness.manage', apply: async (p, approver, asked) => {
  const [h] = await query<Handout>(`select * from pc_profile_handout where id = $1`, [p.id]); if (!h) throw notFound('Hand-out'); const place = placeNamed(h.profile_key); let rows: SetRow[] = []; let records: AgencyFacts[] = [];
  // All agencies together or none: half a hand-out taken back would be harder to explain than the whole one.
  await transaction(async () => {
    const [mine] = await query(`update pc_profile_handout set undone_by_name = $2, undone_at = $3 where id = $1 and undone_at is null returning id`, [h.id, approver.user.name, now()]); if (!mine) throw conflict('This hand-out was already taken back.');
    rows = await setBy(h.id); const changed = await changedSince(h.id); if (changed.length) throw stopped(changed); records = await agencyFacts(null, [...new Set(rows.map((r) => r.agency_id))]);
    for (const s of rows) {
      const a = records.find((x) => x.id === s.agency_id); if (!a) throw conflict(`${s.agency} is closed.`); const ctx = writer(a, approver); const e = ruleEntry(s.rule_key);
      await inAgency(s.agency_id, async () => {
        for (const r of s.after) if (!s.before.some((b) => b.id === r.id)) await deleteRecord(ctx, 'program_rule', r.id, { system: true, reason: 'The hand-out was taken back' });
        for (const b of s.before) { const r = s.after.find((x) => x.id === b.id); if (r && !sameRow(r, b)) await updateRecord(ctx, 'program_rule', b.id, Object.fromEntries(FIELDS.map((k) => [k, b[k]])), { system: true, reason: 'The hand-out was taken back' }); }
        const said = (list: RuleRow[]) => Object.fromEntries(list.map((r) => [r.effective_from ? `From ${usDay(r.effective_from)}` : 'From the beginning', `${e ? ruleText(e, r.value) : r.value ?? ''}${r.status === 'confirmed' ? '' : ', not confirmed'}`]));
        await recordSetupChange(ctx, { kind: 'program_rule', item: `${s.program_id}:${s.payer_id}:${s.rule_key}`, label: `${e?.label ?? s.rule_key} (${place.short})`, before: said(s.after), after: s.before.length ? said(s.before) : null, note: 'SupportSync took its value back' });
        await query(`update pc_profile_set set undone_at = $2 where id = $1`, [s.id, now()]);
      });
    }
  });
  for (const a of records) { const n = rows.filter((r) => r.agency_id === a.id).length; await consoleAudit(approver, { action: 'plan_profile.undo', area: 'readiness', agencyId: a.id, target: h.id, summary: `Took back ${count(n, 'program rule')} of ${a.name} that came from the record of ${place.name}. Asked for by ${asked.byName}.`, agencySummary: `SupportSync took back ${count(n, 'program rule')} it had set for ${place.name}. Your rules are as they were before.` }); }
  return `Taken back in ${count(records.length, 'agency', 'agencies')}.`;
} });

/** Where agencies that work with a plan or county have another value than its record. */
export async function differences(facts: AgencyFacts[], key: string): Promise<Array<{ id: string; name: string; kind: string; status: string; programs: string[]; level: number | null; differ: Array<{ program: string; label: string; theirs: string; ours: string | null; confirmed: boolean; looser: boolean }> }>> {
  const place = placeNamed(key); const list = await versionsOf([key]); const out = [];
  for (const a of facts.filter((x) => worksWith(x, key))) {
    const differ = []; const seen = a.cells.filter((c) => c.plan === key); const day = dayIn(a.timezone);
    for (const p of a.programs.filter((x) => programsOf(place).includes(x.type))) for (const y of a.payers.filter((x) => x.place === key)) for (const r of await rulesOn(query, a.id, p.id, y.id, day)) {
      const e = ruleEntry(r.key)!; if (r.from === 'start' || r.value === null || !e.programs.includes(p.type)) continue; const v = valueOf(place, list, e, p.type, day); const looser = isLooser(e, p.type, r.value); if (v.value === r.value && !looser) continue;
      differ.push({ program: p.name, label: r.label, theirs: r.text, ours: v.value === null ? null : v.text, confirmed: v.confirmed, looser });
    }
    out.push({ id: a.id, name: a.name, kind: a.kind, status: a.status, programs: [...new Set([...seen.map((c) => programName(c.type)), ...a.programs.filter((p) => a.payers.some((y) => y.place === key) && programsOf(place).includes(p.type)).map((p) => programName(p.type))])], level: seen.length ? Math.min(...seen.map((c) => c.level)) : null, differ });
  }
  return out;
}
