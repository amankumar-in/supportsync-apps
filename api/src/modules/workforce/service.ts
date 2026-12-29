// Workforce work that touches the database: keeping one staff profile per person, the directory and
// org chart, credential and screening overviews, training assignments and completions, supervision
// hours, time off, checklists and productivity.
import { hiringChecksOn } from './exclusions/flag.js';
import { hold } from '../../lib/job-notices.js';
import { holdersOf } from '../../platform/by-role.js';
import { moduleOn } from '../platform-console/holdings.js';
import { dayIn, dayOfValue } from '../../lib/agency-date.js';
import { count, settingWords, usDay, usDays } from '../../lib/words.js';
import { atOnce, query, queryAs } from '../../db/client.js';
import { inAgency } from '../../db/scope.js';
import { now } from '../../lib/clock.js';
import type { Ctx } from '../../lib/context.js';
import { badRequest, conflict, fieldError, forbidden, notFound } from '../../lib/errors.js';
import { agencyPicklists, createRecord, inOwnWords, invalidateAgencySetup, readsStaffPrivate, resolveObject, updateRecord, listRecords } from '../../platform/engine.js';
import { registerDdl } from '../../platform/ddl.js';
import { getObject } from '../../platform/registry.js';
import { requirementRows, toCompletion, toRequirement } from './checks.js';
import { readableDay,
  addDays, addMonths, binding, neededFirst, validUntil, type PersonScope, buildOrgTree, credentialState, currentCompletion, type CompletionLike, dayOf, daysBetween, expiryStatus, matchLeie, matrixCell, nextDue, normalizeLeadDays, parseLeie,
  requirementApplies, requirementStatus, supervisionWeeks, weekStart, type CredentialState, type MatrixCell, type OrgNode, type RequirementLike,
} from './logic.js';
import { ensureProfiles } from './identity.js';
import { HEALTH_TYPES, INTERNAL, missingOnProfile } from './objects-people.js';
import './staff-facts.js';
import { assertTakeover, equipmentWords, leavingRun, setLastDay, stepKey, tickSteps, type StepKind } from './offboarding.js';
import { caseCounts } from './caseloads.js';
import { planScopes } from './training-scope.js';
import { limitOf, LIMIT, moveWaiting, retireCorrected, watchOf } from './supervision.js';
import { affectedBy, followCalendar, placeRequest, requestOf } from './time-off.js';
import { CONFIRMABLE, loadWorkforceSettings, saveWorkforceSettings, supervisorReads, todayIn, type SupervisorSees, type WorkforceSettings } from './settings.js';
import { audit } from '../../platform/audit.js';

const own = (values: Record<string, unknown>) => ({ ...values, [INTERNAL]: true });
const SYS = { system: true } as const;

// ---------- People ----------

export interface StaffRow {
  user_id: string; name: string; email: string; image: string | null; role_key: string; /** The standard role it is, also for the agency's own copy of one. */ role_kind: string; role_keys: string[]; role_name: string; team_id: string | null; team_name: string | null; account_status: string;
  last_sign_in: string | null; profile_id: string | null; preferred_name: string | null; legal_name: string | null; job_title: string | null; department: string | null; site_id: string | null;
  employment_type: string | null; status: string | null; start_date: string | null; end_date: string | null; supervisor_id: string | null; can_supervise: boolean; credential_suffix: string | null;
  npi: string | null; languages: string[]; specialties: string[]; populations: string[]; work_phone: string | null; work_email: string | null; photo_url: string | null; caseload_capacity: number | null;
  program_ids: string[]; caqh_id: string | null; caqh_last_attested: string | null; caqh_next_due: string | null; recredential_due: string | null; availability_note: string | null; about: string | null; pronouns: string | null; is_external: boolean; external_organization: string | null; staff_classification: string | null; taxonomy_code: string | null;
}

export async function loadStaff(agencyId: string): Promise<StaffRow[]> {
  await ensureProfiles(agencyId);
  const rows = await queryAs<Record<string, unknown>>('sign-in', 
    `select m.user_id, u.name, u.email, u.image, r.key as role_key, coalesce(r.based_on, r.key) as role_kind, r.name as role_name, m.team_id, t.name as team_name, m.status as account_status,
            (select max(s.created_at) from session s where s.user_id = m.user_id) as last_sign_in,
            p.id as profile_id, p.preferred_name, p.legal_name, p.job_title, p.department, p.site_id, p.employment_type, p.status, p.start_date, p.end_date, p.supervisor_id, p.can_supervise,
            p.credential_suffix, p.npi, p.languages, p.specialties, p.populations, p.work_phone, p.work_email, p.photo_url, p.caseload_capacity, p.program_ids, p.caqh_id, p.caqh_last_attested,
            p.caqh_next_due, p.recredential_due, p.availability_note, p.about, p.pronouns, p.is_external, p.external_organization, p.staff_classification, p.taxonomy_code
       from membership m join "user" u on u.id = m.user_id join role r on r.id = m.role_id left join team t on t.id = m.team_id
       left join o_staff_profile p on p.agency_id = m.agency_id and p.user_id = m.user_id and p.deleted_at is null
      where m.agency_id = $1 and u.email not like '%@system.supportsync.invalid' order by u.name`,
    [agencyId],
  );
  // Asked for the agency itself: the question above runs as sign-in, which does not read additional roles.
  const held = new Map((await query<{ user_id: string; roles: string[] }>(`select user_id, held_role_keys(agency_id, user_id) as roles from membership where agency_id = $1`, [agencyId])).map((r) => [r.user_id, r.roles])); for (const r of rows) r.role_keys = held.get(String(r.user_id)) ?? [r.role_key];
  return rows.map((r) => ({
    ...(r as unknown as StaffRow), start_date: dayOf(r.start_date), end_date: dayOf(r.end_date), caqh_last_attested: dayOf(r.caqh_last_attested), caqh_next_due: dayOf(r.caqh_next_due), recredential_due: dayOf(r.recredential_due),
    last_sign_in: r.last_sign_in instanceof Date ? r.last_sign_in.toISOString() : (r.last_sign_in as string | null), can_supervise: r.can_supervise === true, is_external: r.is_external === true,
    languages: (r.languages as string[] | null) ?? [], specialties: (r.specialties as string[] | null) ?? [], populations: (r.populations as string[] | null) ?? [],
    program_ids: Array.isArray(r.program_ids) ? (r.program_ids as string[]) : [], caseload_capacity: r.caseload_capacity == null ? null : Number(r.caseload_capacity),
    status: (r.status as string | null) ?? (r.account_status === 'active' ? 'active' : 'former'),
  }));
}

/** Current staff, including people who were added and have not signed in yet: they are screened and trained before day one. */
export const isActive = (p: StaffRow) => p.account_status !== 'deactivated' && p.status !== 'former';

export async function directory(ctx: Ctx) {
  const [staff, loads] = await Promise.all([loadStaff(ctx.agency.id), caseCounts(ctx.agency.id)]);
  const names = new Map(staff.map((s) => [s.user_id, s.name]));
  const sites = new Map((await query<{ id: string; name: string }>(`select id, name from o_site where agency_id = $1 and deleted_at is null`, [ctx.agency.id])).map((r) => [r.id, r.name]));
  const further = new Map((await query<{ user_id: string; names: string[] }>(`select s.user_id, array_agg(r.name order by r.name) as names from staff_role s join role r on r.id = s.role_id where s.agency_id = $1 and (s.ends_on is null or s.ends_on >= $2::date) group by s.user_id`, [ctx.agency.id, todayIn(ctx.agency.timezone)])).map((r) => [r.user_id, r.names]));
  const tags = ctx.can('setup.users') ? await (await import('./people-list.js')).tagsOfStaff(ctx) : null; const clinical = await (await import('./staff-file.js')).clinicalSupervisors(ctx.agency.id, todayIn(ctx.agency.timezone));
  return {
    people: staff.map((s) => ({ ...s, more_roles: further.get(s.user_id) ?? [], tags: tags ? tags.get(s.user_id) ?? [] : undefined, site_name: s.site_id ? sites.get(s.site_id) ?? null : null, last_sign_in: ctx.can('workforce.manage') ? s.last_sign_in : undefined, caqh_id: undefined, supervisor_name: s.supervisor_id ? names.get(s.supervisor_id) ?? null : null, clinical_supervisor: ((c) => (c ? `${c.name}${c.suffix ? `, ${c.suffix}` : ''}` : null))(clinical.get(s.user_id)), caseload: loads.get(s.user_id)?.led ?? 0, caseload_backup: loads.get(s.user_id)?.backup ?? 0, direct_reports: staff.filter((o) => o.supervisor_id === s.user_id && isActive(o)).length })),
  };
}

export interface OrgCard { userId: string; supervisorId: string | null; name: string; title: string | null; role: string; image: string | null; status: string | null }
export async function orgChart(ctx: Ctx): Promise<{ roots: Array<OrgNode<OrgCard>>; count: number }> {
  const staff = (await loadStaff(ctx.agency.id)).filter(isActive);
  const cards: OrgCard[] = staff.map((s) => ({ userId: s.user_id, supervisorId: s.supervisor_id, name: s.name, title: s.job_title, role: s.role_name, image: s.photo_url ?? s.image, status: s.status }));
  return { roots: buildOrgTree(cards), count: cards.length };
}

// ---------- Credentials ----------

export interface CredentialView { id: string; number: string | null; subject: string; user_id: string | null; person: string | null; site_id: string | null; type: string | null; name: string; identifier: string | null; issuing_body: string | null; state_code: string | null; expiry_date: string | null; essential: boolean; license_type: string | null; license_standing: string | null; verification_status: string | null; verified_on: string | null; document_id: string | null; lookup_url: string | null; state: CredentialState; days_left: number | null; expiry_label: string; rule: string }

export async function credentialViews(agencyId: string, settings: WorkforceSettings & { timezone: string }, userId?: string): Promise<CredentialView[]> {
  const rows = await query<Record<string, unknown>>(
    `select c.*, u.name as person, w.name as owner from o_staff_credential c left join "user" u on u.id = c.user_id left join "user" w on w.id = c.item_owner_id where c.agency_id = $1 and c.deleted_at is null ${userId ? 'and c.user_id = $2' : ''} order by c.expiry_date asc nulls last`,
    userId ? [agencyId, userId] : [agencyId],
  );
  const today = todayIn(settings.timezone);
  return rows.map((r) => {
    const cred = { type: r.type as string | null, expiry_date: dayOf(r.expiry_date), verification_status: r.verification_status as string | null, document_id: r.document_id as string | null, evidence_note: r.evidence_note as string | null, license_type: r.license_type as string | null, license_standing: r.license_standing as string | null };
    const { state, expiry } = credentialState(cred, today, settings.reminderDays);
    return {
      id: String(r.id), number: r.number as string | null, subject: String(r.subject ?? 'staff'), user_id: r.user_id as string | null, person: r.person as string | null, site_id: r.site_id as string | null, type: cred.type,
      name: String(r.name ?? ''), identifier: r.identifier as string | null, issuing_body: r.issuing_body as string | null, state_code: r.state as string | null, expiry_date: cred.expiry_date, essential: r.essential === true, license_type: cred.license_type, license_standing: cred.license_standing,
      verification_status: cred.verification_status, verified_on: dayOf(r.verified_on), document_id: cred.document_id, lookup_url: r.lookup_url as string | null, state, days_left: expiry.daysLeft, expiry_label: expiry.label,
      rule: settings.credentialRules[cred.type ?? ''] ?? 'warn', owner_id: (r.item_owner_id ?? r.user_id) as string | null, owner: (r.owner ?? r.person) as string | null,
    };
  });
}

export const readableCredentials = (ctx: Ctx, list: CredentialView[]) => (ctx.can('workforce.hr') ? list : list.filter((c) => c.user_id === ctx.user.id || !HEALTH_TYPES.includes(String(c.type))));
const STATE_RANK: CredentialState[] = ['expired', 'due_30', 'due_60', 'due_90', 'missing_expiry', 'missing_evidence', 'not_verified', 'pending_verification', 'missing_type', 'missing_standing', 'current', 'no_expiry'];
export const worstState = (states: CredentialState[]): CredentialState | null => STATE_RANK.find((s) => states.includes(s)) ?? null;

export async function credentialDashboard(ctx: Ctx) {
  const settings = await loadWorkforceSettings(ctx.agency.id);
  const [every, staff] = await Promise.all([credentialViews(ctx.agency.id, settings), loadStaff(ctx.agency.id)]);
  // Health items are read by HR and by the person (WORK-040). The page says how many it leaves out.
  const creds = readableCredentials(ctx, every);
  const active = staff.filter(isActive);
  const activeIds = new Set(active.map((s) => s.user_id));
  const live = creds.filter((c) => c.subject !== 'staff' || (c.user_id && activeIds.has(c.user_id)));
  const count = (state: CredentialState) => live.filter((c) => c.state === state).length;
  const [long, mid, short] = normalizeLeadDays(settings.reminderDays);
  const types = [...new Set(live.filter((c) => c.subject === 'staff').map((c) => c.type ?? 'other'))];
  const matrix = active.map((p) => ({
    user_id: p.user_id, name: p.name, title: p.job_title,
    cells: Object.fromEntries(types.map((t) => { const mine = live.filter((c) => c.user_id === p.user_id && (c.type ?? 'other') === t); return [t, mine.length ? { state: worstState(mine.map((c) => c.state)), expiry_date: mine.map((c) => c.expiry_date).filter(Boolean).sort()[0] ?? null, count: mine.length, id: mine[0]!.id } : null]; })),
  }));
  const today = todayIn(settings.timezone);
  const caqh = active.filter((p) => p.caqh_id || p.caqh_last_attested).map((p) => {
    const due = p.caqh_next_due ?? (p.caqh_last_attested && settings.caqhAttestationDays ? addDays(p.caqh_last_attested, settings.caqhAttestationDays) : null);
    return { user_id: p.user_id, name: p.name, last_attested: p.caqh_last_attested, due, ...expiryStatus(due, today, settings.reminderDays) };
  });
  const recredential = active.filter((p) => p.recredential_due).map((p) => ({ user_id: p.user_id, name: p.name, due: p.recredential_due, ...expiryStatus(p.recredential_due, today, settings.reminderDays) }));
  return {
    leadDays: [long, mid, short], leadDaysConfirmed: Boolean(settings.confirmations.reminderDays), today,
    counts: { total: live.length, expired: count('expired'), due_30: count('due_30'), due_60: count('due_60'), due_90: count('due_90'), missing_evidence: count('missing_evidence'), incomplete: count('missing_expiry') + count('not_verified') + count('missing_type') + count('missing_standing'), pending_verification: count('pending_verification'), current: count('current') + count('no_expiry') },
    hidden: every.length - creds.length, attention: live.filter((c) => c.state !== 'current' && c.state !== 'no_expiry'), all: live, types, matrix, caqh, caqhDays: settings.caqhAttestationDays, recredential, rules: settings.credentialRules,
  };
}

/** What the license lacks can be given with the verification: whoever looks it up has the date, type and standing in front of them. */
export async function verifyCredential(ctx: Ctx, id: string, input: { source?: string | null; verified: boolean; expiry_date?: string | null; license_type?: string | null; license_standing?: string | null }) {
  if (!ctx.can('credentialing.manage')) throw forbidden('You need the credentialing permission to verify credentials.');
  const [row] = await query<{ user_id: string | null; type: string; expiry_date: Date | null; license_type: string | null; license_standing: string | null }>(`select user_id, type, expiry_date, license_type, license_standing from o_staff_credential where agency_id = $1 and id = $2 and deleted_at is null`, [ctx.agency.id, id]);
  if (!row) throw notFound('Credential');
  if (row.user_id === ctx.user.id) throw badRequest('You can’t verify your own credential. Another staff member must verify it.');
  if (input.verified && !input.source?.trim()) throw badRequest('Verification source is required.');
  if (input.verified && row.type === 'professional_license') { const missing = [!row.expiry_date && !input.expiry_date && 'expiration date', !row.license_type && !input.license_type && 'license type', !row.license_standing && !input.license_standing && 'standing'].filter(Boolean); if (missing.length) throw badRequest(`Enter the ${missing.join(', ').replace(/, ([^,]*)$/, ' and $1')}. Without ${missing.length > 1 ? 'them' : 'it'} the license does not count.`); }
  return updateRecord(ctx, 'staff_credential', id, own(input.verified
    ? { return_reason: null, ...Object.fromEntries((['expiry_date', 'license_type', 'license_standing'] as const).filter((k) => input[k] && !row[k]).map((k) => [k, input[k]])), verification_status: 'verified', verified_on: todayIn(ctx.agency.timezone), verified_by: ctx.user.id, verification_source: input.source!.trim() }
    : { verification_status: 'not_verified', verified_on: null, verified_by: null }), SYS);
}

// ---------- Exclusion screening ----------

export async function screeningOverview(ctx: Ctx) {
  const settings = await loadWorkforceSettings(ctx.agency.id);
  const today = todayIn(settings.timezone);
  const staff = (await loadStaff(ctx.agency.id)).filter(isActive);
  const rows = await query<Record<string, unknown>>(
    `select distinct on (user_id, list) id, user_id, list, checked_on, result, evidence, number from o_exclusion_screening where agency_id = $1 and deleted_at is null order by user_id, list, checked_on desc, created_at desc`, [ctx.agency.id]);
  const open = await query<Record<string, unknown>>(`select e.id, e.number, e.user_id, u.name as person, e.list, e.checked_on, e.match_detail from o_exclusion_screening e join "user" u on u.id = e.user_id where e.agency_id = $1 and e.deleted_at is null and e.result = 'possible_match' and e.reviewed_at is null order by e.checked_on desc`, [ctx.agency.id]);
  const people = staff.map((p) => {
    const lists = Object.fromEntries(settings.screeningLists.map((list) => {
      const last = rows.find((r) => r.user_id === p.user_id && r.list === list);
      const on = dayOf(last?.checked_on);
      const age = on ? daysBetween(on, today) : null;
      return [list, { last_checked: on, result: (last?.result as string | null) ?? null, id: (last?.id as string | null) ?? null, due: age === null || age >= settings.screeningEveryDays, age }];
    }));
    return { user_id: p.user_id, name: p.name, title: p.job_title, npi: p.npi, lists, due: Object.values(lists).some((l) => l.due) };
  });
  return { lists: settings.screeningLists, everyDays: settings.screeningEveryDays, everyDaysConfirmed: Boolean(settings.confirmations.screeningEveryDays), today, people, dueCount: people.filter((p) => p.due).length, openMatches: open.map((o) => ({ ...o, checked_on: dayOf(o.checked_on) })) };
}

/** With the hiring checks, a result needs its proof: nobody passes by a word for the whole team. */
async function refuseWithout(ctx: Ctx): Promise<void> { if (await hiringChecksOn(ctx.agency.id)) throw badRequest('Your agency saves proof with each exclusion check. Use Check everyone instead.'); }

/** Records, for each chosen person, that a named staff member checked a list by hand and found no match. */
export async function recordScreeningRound(ctx: Ctx, input: { userIds: string[]; list: string; checkedOn?: string; evidence: string; listDate?: string | null }) {
  if (!ctx.can('credentialing.manage')) throw forbidden('You need the credentialing permission to record exclusion checks.');
  if (!input.evidence.trim()) throw badRequest('Evidence is required.');
  await refuseWithout(ctx);
  const staff = new Set((await loadStaff(ctx.agency.id)).map((s) => s.user_id));
  let created = 0;
  for (const userId of [...new Set(input.userIds)]) {
    if (!staff.has(userId)) continue;
    await createRecord(ctx, 'exclusion_screening', own({ user_id: userId, list: input.list, checked_on: input.checkedOn ?? todayIn(ctx.agency.timezone), result: 'clear', checked_by: ctx.user.id, evidence: input.evidence.trim(), list_date: input.listDate ?? null, source: 'Checked manually' }), SYS);
    created += 1;
  }
  return { created };
}

/**
 * Compares the public OIG exclusion file a user uploaded with the staff list. With `record` off it only
 * shows what it found. With it on, each person gets a dated entry: "no match found" or "possible match".
 * A possible match is never treated as an exclusion; a person reviews it.
 */
export async function importLeie(ctx: Ctx, input: { csv: string; fileName?: string | null; listDate?: string | null; record: boolean }) {
  if (!ctx.can('credentialing.manage')) throw forbidden('You need the credentialing permission to import the exclusion list.');
  if (input.record) await refuseWithout(ctx);
  let rows;
  try { rows = parseLeie(input.csv); } catch (error) { throw badRequest(error instanceof Error ? error.message : 'This file could not be read.'); }
  if (!rows.length) throw badRequest('The file has no rows.');
  const staff = (await loadStaff(ctx.agency.id)).filter(isActive);
  const matches = matchLeie(rows, staff.map((s) => ({ userId: s.user_id, name: s.name, legalName: s.legal_name, npi: s.npi })));
  const names = new Map(staff.map((s) => [s.user_id, s.name]));
  const describe = (m: (typeof matches)[number]) => `${m.basis === 'npi' ? 'Same NPI' : 'Same first and last name'}: ${m.row.firstName} ${m.row.lastName}${m.row.state ? `, ${m.row.state}` : ''}${m.row.exclType ? `, exclusion type ${m.row.exclType}` : ''}${m.row.exclDate ? `, excluded ${m.row.exclDate}` : ''}`;
  const result = { rows: rows.length, staffChecked: staff.length, matches: matches.map((m) => ({ user_id: m.userId, name: names.get(m.userId) ?? '', basis: m.basis, detail: describe(m) })), recorded: 0 };
  if (!input.record) return result;
  const evidence = `OIG exclusion file${input.fileName ? ` "${input.fileName.slice(0, 120)}"` : ''}, ${count(rows.length.toLocaleString('en-US'), 'row')}, compared by the software on first name, last name and NPI`;
  const today = todayIn(ctx.agency.timezone);
  for (const person of staff) {
    const mine = matches.filter((m) => m.userId === person.user_id);
    await createRecord(ctx, 'exclusion_screening', own({
      user_id: person.user_id, list: 'oig_leie', checked_on: today, checked_by: ctx.user.id, evidence, list_date: input.listDate ?? null, source: 'Imported OIG file',
      result: mine.length ? 'possible_match' : 'clear', match_detail: mine.length ? mine.map(describe).join(' | ').slice(0, 900) : null,
    }), SYS);
    result.recorded += 1;
  }
  return result;
}

export async function reviewScreening(ctx: Ctx, id: string, input: { result: 'not_a_match' | 'confirmed_match'; note: string }) {
  if (!ctx.can('credentialing.manage')) throw forbidden('You need the credentialing permission to review a possible match.');
  if (!input.note.trim()) throw badRequest('Basis for decision is required.');
  const [row] = await query<{ user_id: string; result: string }>(`select user_id, result from o_exclusion_screening where agency_id = $1 and id = $2 and deleted_at is null`, [ctx.agency.id, id]);
  if (!row) throw notFound('Screening entry');
  if (row.user_id === ctx.user.id) throw badRequest('You can’t review a possible match on your own name. Another staff member must review it.');
  if ((await hiringChecksOn(ctx.agency.id)) || (await query(`select 1 from exclusion_check where agency_id = $1 and screening_id = $2`, [ctx.agency.id, id])).length) throw badRequest('Open the person under Exclusion checks. This decision needs the names that were compared and its proof.');
  return updateRecord(ctx, 'exclusion_screening', id, own({ result: input.result, review_note: input.note.trim(), reviewed_by: ctx.user.id, reviewed_at: now().toISOString() }), SYS);
}

// ---------- Payer enrollment ----------

export async function enrollmentDashboard(ctx: Ctx) {
  const settings = await loadWorkforceSettings(ctx.agency.id);
  const today = todayIn(settings.timezone);
  const rows = await query<Record<string, unknown>>(
    `select e.*, u.name as person, p.name as payer from o_payer_enrollment e left join "user" u on u.id = e.user_id left join o_payer p on p.id = e.payer_id where e.agency_id = $1 and e.deleted_at is null order by e.follow_up_date asc nulls last`, [ctx.agency.id]);
  // What waits for an enrollment: the charges and, for who may see rates, the money.
  const { blockers } = await import('../billing/blockers.js'); const { openTags } = await import('../../db/scope.js');
  const waits = (await openTags('billing', () => blockers(ctx, { kind: 'enrollment' }))).map((b) => {
    // Several enrollments of one person with one payer: the charges wait for the one that is open.
    const mine = rows.filter((r) => r.kind === 'individual' && r.user_id === b.user_id && r.payer_id === b.payer_id); const at = mine.find((r) => !['approved', 'denied', 'ended'].includes(String(r.status))) ?? mine.find((r) => !['denied', 'ended'].includes(String(r.status))) ?? mine[0];
    return { enrollment_id: at ? String(at.id) : null, user_id: b.user_id, person: b.person, payer_id: b.payer_id, payer: b.payer, owner: b.owner, charges: b.charges, amount: ctx.can('rate.view') ? b.amount : null, oldest: b.oldest };
  });
  const list = rows.map((r) => {
    const submitted = dayOf(r.submitted_date); const decided = dayOf(r.decision_date); const effective = dayOf(r.effective_date); const end = dayOf(r.end_date);
    const recred = dayOf(r.recredentialing_due) ?? dayOf(r.revalidation_due);
    return {
      id: String(r.id), number: r.number, kind: r.kind, user_id: r.user_id, person: r.person ?? (r.kind === 'individual' ? null : 'The agency'), payer_id: r.payer_id, payer: r.payer, status: r.status, submitted_date: submitted, decision_date: decided,
      effective_date: effective, end_date: end, follow_up_date: dayOf(r.follow_up_date), recredentialing_due: dayOf(r.recredentialing_due), revalidation_due: dayOf(r.revalidation_due), provider_number: r.provider_number,
      active_today: r.status === 'approved' && Boolean(effective) && effective! <= today && (!end || end >= today),
      days_pending: submitted && !decided && ['submitted', 'in_process', 'waitlisted'].includes(String(r.status)) ? daysBetween(submitted, today) : null,
      turnaround: submitted && decided ? daysBetween(submitted, decided) : null, follow_up_overdue: Boolean(r.follow_up_date) && dayOf(r.follow_up_date)! < today && !['approved', 'denied', 'ended'].includes(String(r.status)),
      renewal: expiryStatus(recred, today, settings.reminderDays), waiting: waits.find((w) => w.enrollment_id === String(r.id)) ?? null,
    };
  });
  const turnarounds = list.map((l) => l.turnaround).filter((n): n is number => n !== null).sort((a, b) => a - b);
  const byPayer = new Map<string, { payer: string; pending: number; approved: number }>();
  for (const l of list) {
    const key = String(l.payer_id ?? 'none');
    const entry = byPayer.get(key) ?? { payer: String(l.payer ?? 'No payer'), pending: 0, approved: 0 };
    if (['not_started', 'submitted', 'in_process', 'waitlisted'].includes(String(l.status))) entry.pending += 1;
    if (l.active_today) entry.approved += 1;
    byPayer.set(key, entry);
  }
  return {
    today, list, byPayer: [...byPayer.values()], /** Charges that wait for an enrollment nobody has entered yet. */ missing: waits.filter((w) => !w.enrollment_id),
    counts: { pending: list.filter((l) => ['not_started', 'submitted', 'in_process', 'waitlisted'].includes(String(l.status))).length, active: list.filter((l) => l.active_today).length, follow_up_overdue: list.filter((l) => l.follow_up_overdue).length, renewals_due: list.filter((l) => l.renewal.status !== 'current' && l.renewal.status !== 'no_expiry').length },
    medianTurnaroundDays: turnarounds.length ? turnarounds[Math.floor((turnarounds.length - 1) / 2)]! : null,
  };
}

/** Is this provider's enrollment with a payer active on a date? Billing can call this before releasing a charge. */
export async function enrollmentActive(agencyId: string, userId: string, payerId: string, onDate: string, only: { /** The member's county: an enrollment for named counties counts only there. */ county?: string | null; /** The person's own enrollment decides where there is one (a doula). */ own?: boolean } = {}): Promise<{ active: boolean; known: boolean }> {
  const all = await query<{ status: string; effective_date: unknown; end_date: unknown; kind: string | null; counties: string[] | null }>(`select status, effective_date, end_date, kind, counties from o_payer_enrollment where agency_id = $1 and payer_id = $2 and deleted_at is null and (user_id = $3 or kind <> 'individual')`, [agencyId, payerId, userId]);
  const own = only.own ? all.filter((r) => r.kind === 'individual') : []; const rows = own.length ? own : all;
  const active = rows.some((r) => r.status === 'approved' && (!only.county || !r.counties?.length || r.counties.includes(only.county)) && dayOf(r.effective_date) && dayOf(r.effective_date)! <= onDate && (!r.end_date || dayOf(r.end_date)! >= onDate));
  return { active, known: rows.length > 0 };
}

// ---------- Training ----------

interface TrainingData { settings: WorkforceSettings & { timezone: string }; today: string; staff: StaffRow[]; courses: Array<Record<string, unknown>>; requirements: Array<RequirementLike & { raw: Record<string, unknown> }>; completions: Array<ReturnType<typeof toCompletion> & { raw: Record<string, unknown> }>; assignments: Array<Record<string, unknown>>; scopeOf: (p: StaffRow) => PersonScope }

export async function trainingData(agencyId: string): Promise<TrainingData> {
  const settings = await loadWorkforceSettings(agencyId);
  const [scopes, staff, courses, reqRows, completions, assignments] = await Promise.all([
    planScopes(agencyId, todayIn(settings.timezone)),
    loadStaff(agencyId),
    query<Record<string, unknown>>(`select * from o_training_course where agency_id = $1 and deleted_at is null order by title`, [agencyId]),
    query<Record<string, unknown>>(`select r.*, g.name as program_name, y.name as payer_name from o_training_requirement r left join o_program g on g.id = r.program_id left join o_payer y on y.id = r.payer_id where r.agency_id = $1 and r.deleted_at is null and r.active is not false`, [agencyId]),
    query<Record<string, unknown>>(`select * from o_training_completion where agency_id = $1 and deleted_at is null`, [agencyId]),
    query<Record<string, unknown>>(`select * from o_training_assignment where agency_id = $1 and deleted_at is null`, [agencyId]),
  ]);
  const activeCourses = new Set(courses.filter((c) => c.status === 'active').map((c) => String(c.id)));
  // A new version marked as a material change asks for the course again: what was completed before it no longer counts (WORK-078, WORK-089).
  const changed = new Map(courses.map((c) => {
    const marks = (Array.isArray(c.versions) ? c.versions : []) as Array<{ until?: string; material?: boolean }>;
    const last = marks.filter((v) => v.material && v.until).map((v) => dayIn(settings.timezone, new Date(v.until!))).sort().pop();
    return [String(c.id), last ?? null] as const;
  }));
  return {
    settings, today: todayIn(settings.timezone), staff, courses, assignments,
    scopeOf: (p) => ({ roleKey: p.role_key, roles: p.role_keys, programIds: p.program_ids, ...scopes.of(p.user_id, p.program_ids) }),
    requirements: reqRows.filter((r) => activeCourses.has(String(r.course_id))).map((r) => ({ ...toRequirement(r), raw: r })),
    completions: completions.map((c) => {
      const done = toCompletion(c, settings.timezone); const since = changed.get(done.course_id);
      return { ...done, stale: Boolean(since && (done.completed_on < since || (c.course_version != null && done.completed_on === since && String(c.course_version) !== String(courses.find((x) => x.id === c.course_id)?.version ?? '')))), raw: c };
    }),
  };
}

const courseBrief = (c: Record<string, unknown>) => ({ id: String(c.id), title: String(c.title ?? ''), issuer: c.issuer ?? null, link: c.link ?? null, hours: c.hours == null ? null : Number(c.hours), credit_hours: c.credit_hours == null ? null : Number(c.credit_hours), document_id: c.document_id ?? null, version: c.version ?? null, format: c.format ?? null, language: c.language ?? null, category: c.category ?? null, owner_type: c.owner_type ?? null, recurrence_months: c.recurrence_months == null ? null : Number(c.recurrence_months), note: c.note ?? null, pack: c.pack ?? null, status: c.status ?? null, has_quiz: Boolean(c.quiz_form_id), pass_mark: c.pass_mark == null ? null : Number(c.pass_mark), attestation_text: c.attestation_text ?? null });

export async function trainingMatrix(ctx: Ctx, filters: { role?: string | null; programId?: string | null; siteId?: string | null } = {}) {
  const data = await trainingData(ctx.agency.id);
  const manage = ctx.can('training.manage') || ctx.can('workforce.manage');
  let people = data.staff.filter(isActive);
  if (!manage) people = people.filter((p) => p.user_id === ctx.user.id || (p.supervisor_id === ctx.user.id && supervisorReads(ctx.agency, 'training')));
  if (filters.role) people = people.filter((p) => p.role_key === filters.role || p.role_keys.includes(filters.role!));
  if (filters.programId) people = people.filter((p) => p.program_ids.includes(filters.programId!));
  if (filters.siteId) people = people.filter((p) => p.site_id === filters.siteId);
  // What is asked for, and what these people took without anybody asking: training on file is shown either way.
  const here = new Set(people.map((p) => p.user_id));
  const courseIds = new Set([...data.requirements.filter((r) => r.label !== 'ce').map((r) => r.course_id), ...data.completions.filter((c) => here.has(c.user_id) && c.status !== 'rejected' && c.status !== 'superseded').map((c) => c.course_id)]);
  const courses = data.courses.filter((c) => courseIds.has(String(c.id))).map(courseBrief);
  const totals: Record<string, number> = {};
  const rows = people.map((p) => {
    const mine = data.completions.filter((c) => c.user_id === p.user_id);
    const cells: Record<string, MatrixCell & { blocking: boolean }> = {};
    let required = 0; let done = 0;
    for (const course of courses) {
      const reqs = data.requirements.filter((r) => r.course_id === course.id && r.label !== 'ce' && requirementApplies(r, data.scopeOf(p)));
      const assignment = data.assignments.find((a) => a.user_id === p.user_id && a.course_id === course.id && ['assigned', 'in_progress'].includes(String(a.status)));
      const cell = matrixCell(reqs, mine, course.id, dayOf(assignment?.due_date), data.today);
      cells[course.id] = { ...cell, blocking: reqs.some(neededFirst) };
      totals[cell.status] = (totals[cell.status] ?? 0) + 1;
      if (reqs.some((r) => requirementStatus(r) === 'confirmed')) { required += 1; if (cell.status === 'complete') done += 1; }
    }
    return { user_id: p.user_id, name: p.name, title: p.job_title, role: p.role_name, role_key: p.role_key, cells, required, done, percent: required ? Math.round((done / required) * 100) : null };
  });
  return { today: data.today, courses, rows, totals, canManage: manage };
}

/** Why a course is asked for: who asks, where it says so, and when that was last checked. */
const whyOf = (r: RequirementLike & { raw: Record<string, unknown> }, course?: Record<string, unknown>) => ({
  id: r.id, label: r.label, status: requirementStatus(r), type: r.source_type ?? null, title: r.source_title ?? null, section: r.source_section ?? null, url: r.source_url ?? null, checked_on: r.source_checked_on ?? null,
  applies_to: [r.raw.payer_name, r.raw.program_name].filter(Boolean).join(', ') || null, repeats_months: [r.recurrence_months, course?.recurrence_months == null ? null : Number(course.recurrence_months)].filter((n): n is number => Boolean(n)).sort((x, y) => x - y)[0] ?? null,
});

export async function myTraining(ctx: Ctx, userId: string) {
  const data = await trainingData(ctx.agency.id);
  const person = data.staff.find((p) => p.user_id === userId);
  if (!person) throw notFound('Person');
  if (userId !== ctx.user.id && !(ctx.can('training.manage') || ctx.can('workforce.manage') || (person.supervisor_id === ctx.user.id && supervisorReads(ctx.agency, 'training')))) throw forbidden('You can view your own training and the training of staff you supervise.');
  const mine = data.completions.filter((c) => c.user_id === userId);
  const courses = new Map(data.courses.map((c) => [String(c.id), c]));
  const items = data.assignments.filter((a) => a.user_id === userId && ['assigned', 'in_progress'].includes(String(a.status))).map((a) => {
    const course = courses.get(String(a.course_id));
    const reqs = data.requirements.filter((r) => r.course_id === String(a.course_id) && r.label !== 'ce' && requirementApplies(r, data.scopeOf(person)));
    const cell = matrixCell(reqs, mine, String(a.course_id), dayOf(a.due_date), data.today);
    const due = dayOf(a.due_date);
    const blocking = reqs.some(neededFirst);
    const status = reqs.length ? cell.status : due && due < data.today ? 'overdue' : 'due';
    const group = cell.status === 'pending_verification' ? 'pending' : blocking ? 'blocking' : status === 'overdue' ? 'overdue' : status === 'to_confirm' || status === 'recommended' || (a.label !== 'required' && !reqs.some((r) => requirementStatus(r) === 'confirmed')) ? 'recommended' : due && daysBetween(data.today, due) <= 30 ? 'due_soon' : String(a.status) === 'in_progress' ? 'in_progress' : 'assigned';
    return {
      assignment_id: String(a.id), course: course ? courseBrief(course) : { id: String(a.course_id), title: String(a.course_title ?? 'Course') }, due_date: due, due_rule: a.due_rule ?? null, status, status_label: cell.label, group, blocking,
      accommodation: (a.accommodation as string | null) ?? null, sources: binding(reqs).map((r) => whyOf(r, course)), in_progress: String(a.status) === 'in_progress', completed_on: null as string | null, expires_on: null as string | null,
    };
  });
  // Courses this person has to keep current and has: what is done, and until when.
  for (const course of data.courses) {
    const reqs = data.requirements.filter((r) => r.course_id === String(course.id) && r.label !== 'ce' && requirementApplies(r, data.scopeOf(person))); if (!reqs.length || items.some((i) => i.course.id === String(course.id))) continue;
    const cell = matrixCell(reqs, mine, String(course.id), null, data.today); if (cell.status !== 'complete') continue;
    items.push({ assignment_id: `done:${String(course.id)}`, course: courseBrief(course), due_date: cell.expiresOn, due_rule: null, status: cell.status, status_label: cell.label, group: 'completed', blocking: false, accommodation: null, sources: binding(reqs).map((r) => whyOf(r, course)), in_progress: false, completed_on: cell.completedOn, expires_on: cell.expiresOn });
  }
  const transcript = mine.filter((c) => c.status !== 'superseded').sort((a, b) => (a.completed_on < b.completed_on ? 1 : -1)).map((c) => ({
    id: c.id, number: c.raw.number, course_id: c.course_id || null, title: String(c.raw.course_title ?? courses.get(c.course_id)?.title ?? ''), version: c.raw.course_version ?? null, completed_on: c.completed_on, proof_type: c.raw.proof_type, status: c.status,
    score: c.raw.score == null ? null : Number(c.raw.score), passed: c.passed !== false, hours: c.raw.hours == null ? null : Number(c.raw.hours), expires_on: c.expires_on, provider_name: c.raw.provider_name ?? null, document_id: c.raw.document_id ?? null,
    certificate_ref: c.raw.certificate_ref ?? null, external: c.raw.proof_type === 'external_ce',
  }));
  const gate = await (await import('./checks.js')).trainingGate(ctx.agency.id, userId);
  return { today: data.today, person: { user_id: person.user_id, name: person.name, role: person.role_name, title: person.job_title }, items, transcript, gate, hours_total: transcript.filter((t) => t.passed && t.status !== 'rejected').reduce((sum, t) => sum + (t.hours ?? 0), 0) };
}

/** Creates and closes assignments so they match the requirements, the roles and the programs people are in. */
export async function syncAssignments(ctx: Ctx, onlyUserId?: string): Promise<{ created: number; closed: number; updated: number }> {
  const data = await trainingData(ctx.agency.id);
  const out = { created: 0, closed: 0, updated: 0 };
  const people = data.staff.filter((p) => isActive(p) && (!onlyUserId || p.user_id === onlyUserId));
  const open = data.assignments.filter((a) => ['assigned', 'in_progress'].includes(String(a.status)));
  const courses = new Map(data.courses.map((c) => [String(c.id), c]));
  for (const person of people) {
    const mine = data.completions.filter((c) => c.user_id === person.user_id);
    const wanted = new Map<string, Array<RequirementLike & { raw: Record<string, unknown> }>>();
    for (const req of data.requirements) if (req.label !== 'ce' && requirementApplies(req, data.scopeOf(person))) wanted.set(req.course_id, [...(wanted.get(req.course_id) ?? []), req]);
    const changes: string[] = []; const gone: string[] = [];
    for (const [courseId, all] of wanted) {
      const reqs = binding(all) as typeof all; const done = currentCompletion(mine, courseId, data.today, reqs);
      const existing = open.find((a) => a.user_id === person.user_id && a.course_id === courseId);
      const label = requirementStatus(reqs[0]!) === 'confirmed' ? 'required' : 'recommended';
      if (done) { if (existing && done.status !== 'pending_verification') { await updateRecord(ctx, 'training_assignment', String(existing.id), own({ status: 'completed', completion_id: done.id, closed_reason: 'Completed' }), SYS); out.closed += 1; } continue; }
      // Several rows ask for the same course: it stands once on the list, with the earliest of their due dates.
      const last = mine.filter((c) => c.course_id === courseId && !c.stale && c.passed !== false && !['rejected', 'superseded'].includes(String(c.status))).sort((a, b) => (a.completed_on < b.completed_on ? 1 : -1))[0];
      const dues = reqs.map((req) => {
        const ran = last ? validUntil(last, req) : null; if (ran) return { req, due: ran, rule: 'When the last completion expired' };
        const base = [person.start_date, dayOfValue(data.settings.timezone, req.raw.created_at)].filter(Boolean).sort().pop() ?? data.today;
        return { req, due: req.due_days != null ? addDays(base, req.due_days) : null, rule: req.raw.due_before_first_contact === true ? 'Before first member contact' : req.due_days != null ? `${count(req.due_days, 'day')} after ${base === person.start_date ? 'the start date' : 'the requirement was added'}` : 'No due date set' };
      }).sort((x, y) => (x.due ?? '9').localeCompare(y.due ?? '9') || Number(y.rule.startsWith('Before')) - Number(x.rule.startsWith('Before')));
      const { req, due, rule } = dues[0]!;
      if (existing) {
        const sooner = due !== null && (!existing.due_date || due < dayOf(existing.due_date)!);
        if (existing.label !== label || !reqs.some((r) => r.id === existing.requirement_id) || sooner) { await updateRecord(ctx, 'training_assignment', String(existing.id), own({ label, requirement_id: req.id, ...(sooner ? { due_date: due, due_rule: rule } : {}) }), SYS); out.updated += 1; }
        continue;
      }
      await createRecord(ctx, 'training_assignment', own({ user_id: person.user_id, course_id: courseId, requirement_id: req.id, label, due_date: due, due_rule: rule, assigned_on: data.today, assigned_by: ctx.user.id }), SYS);
      out.created += 1; changes.push(String(courses.get(courseId)?.title ?? 'a course'));
    }
    for (const a of open.filter((a) => a.user_id === person.user_id && a.requirement_id && !wanted.has(String(a.course_id)))) {
      await updateRecord(ctx, 'training_assignment', String(a.id), own({ status: 'no_longer_required', closed_reason: 'The requirement no longer applies to this person' }), SYS);
      out.closed += 1; gone.push(String(courses.get(String(a.course_id))?.title ?? a.course_title ?? 'a course'));
    }
    if (person.user_id === ctx.user.id) continue;
    if (changes.length) await tell(ctx.agency.id, person.user_id, changes.length === 1 ? 'New training assigned' : `${changes.length} new trainings assigned`, changes.slice(0, 5).join(', '), '/workforce/training');
    if (gone.length) await tell(ctx.agency.id, person.user_id, gone.length === 1 ? 'A training is no longer assigned to you' : `${gone.length} trainings are no longer assigned to you`, gone.slice(0, 5).join(', '), '/workforce/training');
  }
  return out;
}

export interface CompletionInput { userId: string; courseId?: string | null; title?: string | null; completedOn?: string | null; proofType: string; score?: number | null; passed?: boolean | null; hours?: number | null; documentId?: string | null; certificateRef?: string | null; providerName?: string | null; accreditation?: string | null; licenseBoard?: string | null; attest?: boolean }

export async function recordCompletion(ctx: Ctx, input: CompletionInput) {
  const manage = ctx.can('training.manage');
  const self = input.userId === ctx.user.id;
  if (!self && !manage) throw forbidden('You need the training permission to record training for another staff member.');
  const today = todayIn(ctx.agency.timezone);
  const completedOn = (input.completedOn ?? today).slice(0, 10);
  if (completedOn > today) throw badRequest('Completion date can’t be in the future.');
  const [course] = input.courseId ? await query<Record<string, unknown>>(`select * from o_training_course where agency_id = $1 and id = $2 and deleted_at is null`, [ctx.agency.id, input.courseId]) : [];
  if (input.courseId && !course) throw notFound('Course');
  if (!course && input.proofType !== 'external_ce') throw badRequest('Course is required.');
  if (!course && !input.title?.trim()) throw badRequest('Course title is required.');
  const values: Record<string, unknown> = {
    user_id: input.userId, course_id: course?.id ?? null, course_title: course ? course.title : input.title!.trim(), course_version: course?.version ?? null, completed_on: completedOn, proof_type: input.proofType,
    hours: input.hours ?? (course?.hours == null ? null : Number(course.hours)), document_id: input.documentId ?? null, certificate_ref: input.certificateRef ?? null, recorded_by: ctx.user.id, passed: true, status: 'verified',
  };
  switch (input.proofType) {
    case 'attestation': {
      // An attestation is the person's own act in their own signed-in session. Nobody can attest for someone else.
      if (!self) throw badRequest('Only the staff member can attest to their own training.');
      if (!input.attest) throw badRequest('Confirm the statement to continue.');
      values.attestation_text = String(course?.attestation_text || `I confirm that I completed "${String(course!.title)}"${course?.version ? `, version ${String(course.version)}` : ''}, on ${usDays(String(completedOn))}.`);
      break;
    }
    case 'certificate':
      if (!input.documentId && !input.certificateRef?.trim()) throw badRequest('Upload the certificate or enter a certificate reference.');
      if (self || !manage) values.status = 'pending_verification';
      else { values.verified_by = ctx.user.id; values.verified_on = today; }
      break;
    case 'knowledge_check': {
      if (input.score == null) throw badRequest('Score is required.');
      if (self && !manage) throw badRequest('Only a training manager can record a knowledge check score.');
      const mark = course?.pass_mark == null ? null : Number(course.pass_mark);
      values.score = input.score; values.passed = mark == null ? input.passed !== false : input.score >= mark;
      values.verified_by = ctx.user.id; values.verified_on = today;
      break;
    }
    case 'pass_fail':
      if (self) throw badRequest('Only a trainer or supervisor can record a pass or fail.');
      values.passed = input.passed !== false; values.verified_by = ctx.user.id; values.verified_on = today;
      break;
    case 'plan_verified':
      if (!manage) throw forbidden();
      if (!input.certificateRef?.trim()) throw badRequest('Plan report or message is required.');
      values.verified_by = ctx.user.id; values.verified_on = today;
      break;
    case 'external_ce':
      if (!input.providerName?.trim()) throw badRequest('Provider is required.');
      Object.assign(values, { provider_name: input.providerName.trim(), accreditation: input.accreditation ?? null, license_board: input.licenseBoard ?? null, status: self ? 'pending_verification' : 'verified' });
      break;
    default: throw badRequest('Proof type is required.');
  }
  if (values.passed !== false) values.expires_on = nextDue(completedOn, course?.recurrence_months == null ? null : Number(course.recurrence_months));
  const saved = await createRecord(ctx, 'training_completion', own(values), SYS);
  if (course && values.passed !== false) {
    const open = await query<{ id: string }>(`select id from o_training_assignment where agency_id = $1 and user_id = $2 and course_id = $3 and deleted_at is null and status in ('assigned', 'in_progress')`, [ctx.agency.id, input.userId, course.id]);
    for (const a of open) await updateRecord(ctx, 'training_assignment', a.id, own(values.status === 'pending_verification' ? { status: 'in_progress', completion_id: saved.id } : { status: 'completed', completion_id: saved.id, closed_reason: 'Completed' }), SYS);
  }
  if (values.status === 'pending_verification') {
    const [sup] = await query<{ supervisor_id: string | null }>(`select supervisor_id from o_staff_profile where agency_id = $1 and user_id = $2 and deleted_at is null`, [ctx.agency.id, input.userId]);
    await tell(ctx.agency.id, sup?.supervisor_id, 'Training certificate pending verification', `${ctx.user.name}: ${String(values.course_title)}`, '/workforce/training?tab=verify');
  }
  return saved;
}

export async function verifyCompletion(ctx: Ctx, id: string, input: { accept: boolean; note?: string | null }) {
  const [row] = await query<Record<string, unknown>>(`select c.*, p.supervisor_id from o_training_completion c left join o_staff_profile p on p.agency_id = c.agency_id and p.user_id = c.user_id and p.deleted_at is null where c.agency_id = $1 and c.id = $2 and c.deleted_at is null`, [ctx.agency.id, id]);
  if (!row) throw notFound('Completion');
  if (row.user_id === ctx.user.id) throw badRequest('You can’t verify your own training record. Another staff member must verify it.');
  if (!(ctx.can('training.manage') || row.supervisor_id === ctx.user.id)) throw forbidden('You need the training permission or must be the staff member’s supervisor to verify training.');
  if (row.status !== 'pending_verification') throw badRequest('This completion is not pending verification.');
  if (!input.accept && !input.note?.trim()) throw badRequest('Reason is required.');
  const saved = await updateRecord(ctx, 'training_completion', id, own({ status: input.accept ? 'verified' : 'rejected', verified_by: ctx.user.id, verified_on: todayIn(ctx.agency.timezone), verify_note: input.note ?? null }), SYS);
  if (row.course_id) {
    const open = await query<{ id: string }>(`select id from o_training_assignment where agency_id = $1 and completion_id = $2 and deleted_at is null and status in ('assigned', 'in_progress')`, [ctx.agency.id, id]);
    for (const a of open) await updateRecord(ctx, 'training_assignment', a.id, own(input.accept ? { status: 'completed', closed_reason: 'Completed' } : { status: 'assigned', completion_id: null }), SYS);
  }
  await tell(ctx.agency.id, String(row.user_id), input.accept ? 'Your training record was verified' : 'Your training completion was rejected', [String(row.course_title ?? ''), input.note].filter(Boolean).join(' · '), '/workforce/training');
  return saved;
}

/** A correction never overwrites: it adds a new entry that points at the old one, with the reason. */
export async function correctCompletion(ctx: Ctx, id: string, input: { completedOn?: string | null; score?: number | null; hours?: number | null; certificateRef?: string | null; reason: string }) {
  if (!ctx.can('training.manage')) throw forbidden('You need the training permission to correct a completion.');
  if (!input.reason.trim()) throw badRequest('Reason is required.');
  const [row] = await query<Record<string, unknown>>(`select * from o_training_completion where agency_id = $1 and id = $2 and deleted_at is null`, [ctx.agency.id, id]);
  if (!row) throw notFound('Completion');
  if (row.status === 'superseded') throw badRequest('This entry was already corrected. Correct the newest entry instead.');
  const completedOn = (input.completedOn ?? dayOf(row.completed_on))!;
  const [course] = row.course_id ? await query<{ recurrence_months: unknown }>(`select recurrence_months from o_training_course where id = $1 and agency_id = $2`, [row.course_id, ctx.agency.id]) : [];
  const copy = ['user_id', 'course_id', 'course_title', 'course_version', 'proof_type', 'passed', 'document_id', 'attestation_text', 'provider_name', 'accreditation', 'license_board', 'status', 'verified_by', 'verify_note'];
  const fresh = await createRecord(ctx, 'training_completion', own({
    ...Object.fromEntries(copy.map((k) => [k, row[k] ?? null])), verified_on: dayOf(row.verified_on), completed_on: completedOn, score: input.score ?? row.score ?? null, hours: input.hours ?? row.hours ?? null,
    certificate_ref: input.certificateRef ?? row.certificate_ref ?? null, corrects_id: id, correction_reason: input.reason.trim(), recorded_by: ctx.user.id,
    expires_on: row.passed === false ? null : nextDue(completedOn, course?.recurrence_months == null ? null : Number(course.recurrence_months)),
  }), SYS);
  await updateRecord(ctx, 'training_completion', id, own({ status: 'superseded' }), SYS);
  return fresh;
}

export async function verifyRequirementSource(ctx: Ctx, id: string) {
  if (!ctx.can('training.manage')) throw forbidden('You need the training permission to verify a source.');
  const [row] = await query<Record<string, unknown>>(`select * from o_training_requirement where agency_id = $1 and id = $2 and deleted_at is null`, [ctx.agency.id, id]);
  if (!row) throw notFound('Requirement');
  const req = toRequirement(row);
  const { missingSource } = await import('./logic.js');
  const missing = missingSource(req);
  if (missing.length) throw badRequest(`Source is incomplete. Missing: ${missing.join('; ')}.`);
  if (row.source_checked_by === ctx.user.id) throw badRequest('You checked this source, so another staff member must verify it.');
  return updateRecord(ctx, 'training_requirement', id, own({ label: 'required', candidate_required: false, source_verified_by: ctx.user.id, source_verified_on: todayIn(ctx.agency.timezone), source_changed: false }), SYS);
}

export async function approveGate(ctx: Ctx, id: string, approve: boolean) {
  if (!ctx.can('compliance.manage') && !ctx.can('privacy.grant_sensitive')) throw forbidden('Only the Privacy Officer can approve access blocking.');
  const [row] = await query<Record<string, unknown>>(`select * from o_training_requirement where agency_id = $1 and id = $2 and deleted_at is null`, [ctx.agency.id, id]);
  if (!row) throw notFound('Requirement');
  if (approve && requirementStatus(toRequirement(row)) !== 'confirmed') throw badRequest('Only a confirmed requirement can block access. This requirement is To confirm.');
  if (approve && row.gate_blocking !== true) throw badRequest('Blocks member record access is not selected on this requirement.');
  return updateRecord(ctx, 'training_requirement', id, own(approve ? { gate_approved_by: ctx.user.id, gate_approved_at: now().toISOString() } : { gate_approved_by: null, gate_approved_at: null, gate_blocking: false }), SYS);
}

// ----- Training packs -----
// Titles are taken from the research notes on CenCal Health's public provider training page. Nothing here says
// what an agency's contract requires: every row is a placeholder that a named person confirms with the plan.
interface PackItem { title: string; category: string; note: string; recurrence?: number; /** The published document behind it. */ source?: string; description?: string; format?: string }
const CENCAL_PACK = 'CenCal ECM provider';
// Courses that no plan asks for: every agency needs them, and the agency adds its own material and policy (WORK-070).
const BASIC_PACK = 'Agency basics';
const BASIC_ITEMS: PackItem[] = [
  { title: 'Using the EHR: members, notes, tasks and calendar', category: 'platform_basics', format: 'self_paced', note: 'Add the agency’s own material or link.' },
  { title: 'HIPAA privacy and security policies', category: 'hipaa_privacy_and_security', format: 'policy_ack', note: 'Add the agency’s own policy.', recurrence: 12 },
  { title: 'Safety holds and confidential addresses', category: 'de_escalation_and_safety', format: 'self_paced', note: 'Add the agency’s own procedure.' },
  { title: 'Program workflow', category: 'program_and_plan_training', format: 'instructor_led', note: 'Copy this course for each program and choose the program on its requirement.' },
];
const CENCAL_ITEMS: PackItem[] = [
  { title: 'New Provider Training Orientation', category: 'program_and_plan_training', note: 'To be confirmed with the plan: whether it applies to our contract and when it is due.' },
  { title: 'Annual Network Training Acknowledgement and Attestation', category: 'program_and_plan_training', note: 'To be confirmed with the plan: whether it repeats yearly.' , recurrence: 12 },
  { title: 'DEI, Culturally Competent Care and Seniors and Persons with Disabilities training', category: 'cultural_competence', note: 'To be confirmed with the plan: who must take it and how often.', source: 'DHCS All Plan Letter 24-016' },
  { title: 'Compliance, Fraud Waste and Abuse, and HIPAA Privacy and Security training', category: 'fraud_waste_and_abuse', note: 'To be confirmed with the plan: whether our agency counts as a delegated subcontractor.' },
  { title: 'Medi-Cal for Kids and Teens (EPSDT) training', category: 'program_and_plan_training', note: 'To be confirmed with the plan: whether it applies to an ECM provider.' },
  { title: 'CenCal CareConnect (D-SNP) Model of Care training', category: 'program_and_plan_training', note: 'To be confirmed with the plan: whether it applies to our agency.' },
  { title: 'ACEs Aware training', category: 'program_and_plan_training', note: 'To be confirmed with the plan: whether it applies to our staff.' },
  { title: 'Enhanced Care Management and Community Supports Provider Training', category: 'program_and_plan_training', note: 'A resource in the plan’s training library. Recommended until the plan confirms.' },
];

export const TRAINING_PACKS = [
  { key: 'agency_basics', name: BASIC_PACK, description: 'Courses every agency gives its own staff. The agency adds its material and policies.', items: BASIC_ITEMS.length },
  { key: 'cencal_ecm', name: CENCAL_PACK, description: 'Trainings that CenCal Health lists for its providers. Each stays “To confirm” until the plan’s page and the contract are checked.', items: CENCAL_ITEMS.length },
];

export async function installPack(ctx: Ctx, key: string) {
  if (!ctx.can('training.manage')) throw forbidden('You need the training permission to install a training pack.');
  const pack = TRAINING_PACKS.find((p) => p.key === key); if (!pack) throw notFound('Training pack');
  const plan = key === 'cencal_ecm'; const list = plan ? CENCAL_ITEMS : BASIC_ITEMS;
  const have = new Set((await query<{ title: string }>(`select title from o_training_course where agency_id = $1 and pack = $2 and deleted_at is null`, [ctx.agency.id, pack.name])).map((e) => e.title));
  const [payer] = plan && getObject('payer') ? await query<{ id: string }>(`select id from o_payer where agency_id = $1 and deleted_at is null and name ilike '%cencal%' limit 1`, [ctx.agency.id]) : [];
  let created = 0;
  for (const item of list) {
    if (have.has(item.title)) continue;
    const course = await createRecord(ctx, 'training_course', { title: item.title, issuer: plan ? 'CenCal Health' : ctx.agency.name, owner_type: plan ? 'plan' : 'internal', category: item.category, format: item.format ?? 'external_link', pack: pack.name, note: item.note, recurrence_months: item.recurrence ?? null, status: 'active',
      description: plan ? 'Listed on the plan’s public provider training page. Add the plan’s own link.' : null }, SYS);
    await createRecord(ctx, 'training_requirement', plan ? { course_id: course.id, label: 'recommended', candidate_required: true, payer_id: payer?.id ?? null, source_type: 'plan', source_title: item.source ?? null, note: 'Required status to confirm' } : { course_id: course.id, label: 'recommended', candidate_required: true, source_type: 'agency_policy', note: 'Required status to confirm' }, SYS);
    created += 1;
  }
  return { created, skipped: list.length - created, pack: pack.name };
}

export async function transcriptRows(ctx: Ctx, userId: string) {
  const mine = await myTraining(ctx, userId);
  return { person: mine.person, rows: mine.transcript.filter((t) => t.status !== 'rejected'), hours: mine.hours_total };
}

export interface ReportFilters { role?: string | null; programId?: string | null; siteId?: string | null; courseId?: string | null; from?: string | null; to?: string | null }
/** One line per person and course. With dates it lists what was completed between them. */
export async function complianceReport(ctx: Ctx, filters: ReportFilters = {}) {
  if (!ctx.can('training.manage') && !ctx.can('workforce.manage')) throw forbidden();
  const matrix = await trainingMatrix(ctx, filters);
  const data = await trainingData(ctx.agency.id);
  const sites = new Map((await query<{ user_id: string; name: string }>(`select p.user_id, s.name from o_staff_profile p join o_site s on s.id = p.site_id and s.agency_id = p.agency_id where p.agency_id = $1 and p.deleted_at is null`, [ctx.agency.id])).map((r) => [r.user_id, r.name]));
  const lines: string[][] = [['Staff member', 'Role', 'Site', 'Course', 'Version', 'Status', 'Due date', 'Completion date', 'Valid until', 'Proof', 'Required by', 'Source checked']];
  const proofs = new Map(((await agencyPicklists(ctx.agency.id)).find((l) => l.key === 'wf_proof_type')?.options ?? []).map((v) => [v.value, v.label]));
  for (const row of matrix.rows) for (const course of matrix.courses.filter((c) => !filters.courseId || c.id === filters.courseId)) {
    const cell = row.cells[course.id]!;
    if (cell.status === 'not_required') continue;
    const done = currentCompletion(data.completions.filter((c) => c.user_id === row.user_id), course.id, data.today, data.requirements.filter((r) => r.course_id === course.id && r.label !== 'ce' && requirementApplies(r, data.scopeOf(data.staff.find((p) => p.user_id === row.user_id)!)))) as (CompletionLike & { raw?: Record<string, unknown> }) | null;
    const day = cell.completedOn; if ((filters.from && (!day || day < filters.from)) || (filters.to && (!day || day > filters.to))) continue;
    const asks = data.requirements.filter((r) => r.course_id === course.id && r.label !== 'ce' && requirementApplies(r, data.scopeOf(data.staff.find((p) => p.user_id === row.user_id)!)));
    const sources = [...new Set(asks.map((r) => [r.source_title, r.source_section, r.source_url].map((x) => String(x ?? '').trim()).filter(Boolean).join(', ')).filter(Boolean))]; const checked = asks.map((r) => dayOf(r.source_checked_on)).filter(Boolean).sort().pop();
    const type = String(done?.raw?.proof_type ?? '');
    lines.push([row.name, row.role, sites.get(row.user_id) ?? '', course.title, String(done?.raw?.course_version ?? course.version ?? ''), cell.label, cell.dueDate ?? '', cell.completedOn ?? '', cell.expiresOn ?? '', proofs.get(type) ?? '', sources.join('; '), checked ?? '']);
  }
  return lines;
}

export const toCsv = (lines: Array<Array<string | number | null | undefined>>) => lines.map((line) => line.map((v) => { const s = v == null ? '' : String(v); return /[",\n\r]/.test(s) || /^[=+\-@]/.test(s) ? `"${(/^[=+\-@]/.test(s) ? `'${s}` : s).replace(/"/g, '""')}"` : s; }).join(',')).join('\r\n') + '\r\n';

// ---------- Supervision ----------

export async function supervisionOverview(ctx: Ctx) {
  const settings = await loadWorkforceSettings(ctx.agency.id);
  const today = todayIn(settings.timezone);
  const all = ctx.can('workforce.manage') || ctx.can('workforce.hr');
  const staff = await loadStaff(ctx.agency.id);
  const byId = new Map(staff.map((s) => [s.user_id, s]));
  const assignments = (await query<Record<string, unknown>>(`select * from o_supervision_assignment where agency_id = $1 and deleted_at is null order by start_date desc`, [ctx.agency.id]))
    .filter((a) => all || a.supervisor_id === ctx.user.id || a.supervisee_id === ctx.user.id);
  const superviseeIds = [...new Set(assignments.map((a) => String(a.supervisee_id)))];
  const hours = superviseeIds.length ? await query<Record<string, unknown>>(`select * from o_supervision_hours where agency_id = $1 and deleted_at is null and user_id = any($2::text[]) and date >= $3`, [ctx.agency.id, superviseeIds, addDays(today, -84)]) : [];
  const totals = superviseeIds.length ? await query<{ user_id: string; total: number; supervision: number }>(
    `select user_id, coalesce(sum(hours), 0)::float as total, coalesce(sum(hours) filter (where category = any($3::text[])), 0)::float as supervision from o_supervision_hours where agency_id = $1 and deleted_at is null and user_id = any($2::text[]) and status = 'approved' group by 1`,
    [ctx.agency.id, superviseeIds, settings.supervisionCategories]) : [];
  const pendingReview = getObject('review_item') && superviseeIds.length ? await query<{ requested_by: string; n: number; oldest: Date | null }>(`select requested_by, count(*)::int as n, min(requested_at) as oldest from o_review_item where agency_id = $1 and deleted_at is null and status = 'pending' and requested_by = any($2::text[]) group by 1`, [ctx.agency.id, superviseeIds]) : [];
  const loads = await caseCounts(ctx.agency.id); const watch = await watchOf(ctx.agency.id, superviseeIds, today); const limits = await limitOf(ctx.agency.id, today);
  // Weekly figures are shown once somebody confirmed them with their source; before that they stand in the settings only.
  const confirmed = Boolean(settings.confirmations.supervisionHours); const figures = (type: unknown) => { const r = settings.supervisionRules[String(type ?? '')]; return confirmed ? { min: r?.min ?? settings.minSupervisionHoursPerWeek, max: r?.max ?? settings.maxWorkHoursPerWeek } : { min: null, max: null }; };
  const cards = superviseeIds.map((id) => {
    const person = byId.get(id);
    const mine = assignments.filter((a) => a.supervisee_id === id);
    const current = mine.filter((a) => dayOf(a.start_date)! <= today && (!a.end_date || dayOf(a.end_date)! >= today));
    const main = current.find((a) => a.is_primary !== false) ?? current[0] ?? mine[0]!;
    const figure = figures(main.supervisee_type); const minHours = main.required_supervision_hours == null ? figure.min : Number(main.required_supervision_hours); const seen = watch.get(id)!;
    const weeks = supervisionWeeks(hours.filter((h) => h.user_id === id && h.status !== 'corrected' && !(h.corrects_id && h.status !== 'approved')).map((h) => ({ date: dayOf(h.date)!, category: h.category as string | null, hours: Number(h.hours), status: h.status as string | null })), { supervisionCategories: settings.supervisionCategories, minSupervisionHoursPerWeek: minHours, maxWorkHoursPerWeek: figure.max });
    const end = dayOf(main.end_date);
    const total = totals.find((t) => t.user_id === id);
    const review = pendingReview.find((r) => r.requested_by === id);
    const flags: Array<{ text: string; rule: string }> = [];
    if (!current.length) flags.push({ text: 'No active supervisor of record', rule: 'A trainee needs at least one supervisor of record whose dates cover today.' });
    if (end && daysBetween(today, end) <= 30 && end >= today) flags.push({ text: `Placement ends in ${count(daysBetween(today, end), 'day')}`, rule: 'Placement end date is within 30 days (agency reminder; not a legal rule).' });
    const school = dayOf(main.agreement_end);
    if (school && end && school < end) flags.push({ text: 'School agreement ends before the placement', rule: `The school agreement ends on ${readableDay(school)}, the placement on ${readableDay(end)}.` });
    if (end && end < today) flags.push({ text: 'Placement end date has passed', rule: 'The end date on the supervisor of record entry is before today.' });
    if (weeks.some((w) => w.week === weekStart(addDays(today, -7)) && w.notes.length)) flags.push({ text: 'Last week was below the agency’s supervision figure', rule: `Supervision hours recorded last week were under ${minHours ?? 0}. Informational. Confirm with your supervisor and the Board's rules.` });
    if (seen.tasks) flags.push({ text: count(seen.tasks, 'overdue task'), rule: 'Open tasks assigned to this person with a due date before today.' });
    if (seen.training) flags.push({ text: count(seen.training, 'overdue training'), rule: 'Assigned training with a due date before today that is not finished.' });
    if (seen.emergency) flags.push({ text: count(seen.emergency, 'emergency access', 'emergency accesses'), rule: 'Records this person opened with emergency access in the last 30 days.' });
    if (seen.disclosures) flags.push({ text: count(seen.disclosures, 'disclosure') + ' due', rule: 'Members who have not been told yet that this person is a trainee.' });
    if (review && review.oldest && daysBetween(today, dayOf(review.oldest)!) <= -7) flags.push({ text: 'Review waiting over 7 days', rule: `The oldest item was sent on ${readableDay(dayOf(review.oldest)!)}.` });
    if (hours.some((h) => h.user_id === id && h.status === 'submitted')) flags.push({ text: 'Hours pending approval', rule: 'At least one hours entry is submitted and not yet decided.' });
    return {
      user_id: id, name: person?.name ?? String(main.supervisee_name ?? ''), role: person?.role_name ?? null, role_key: person?.role_key ?? null, supervisee_type: main.supervisee_type ?? null,
      supervisors: current.map((a) => ({ id: String(a.id), user_id: a.supervisor_id, name: byId.get(String(a.supervisor_id))?.name ?? '', primary: a.is_primary !== false, substitute: a.is_substitute === true, start_date: dayOf(a.start_date), end_date: dayOf(a.end_date) })),
      assignment_id: String(main.id), placement_end: end ?? dayOf(main.agreement_end), required_supervision_hours: minHours, max_hours: figure.max, required_total_hours: main.required_total_hours == null ? null : Number(main.required_total_hours),
      approved_total: total?.total ?? 0, approved_supervision: total?.supervision ?? 0, weeks: weeks.slice(0, 8), awaiting_cosign: review?.n ?? 0, oldest_waiting: review?.oldest ? review.oldest.toISOString() : null,
      members_assigned: loads.get(id)?.led ?? 0, flags, trainee: person?.role_kind === 'trainee', grants: seen.grants, training_overdue: seen.training, restrictions: person?.role_kind === 'trainee' ? TRAINEE_RESTRICTIONS : [],
    };
  });
  const supervisors = staff.filter((s) => s.can_supervise && isActive(s)).map((s) => ({ user_id: s.user_id, name: s.name, supervisees: assignments.filter((a) => a.supervisor_id === s.user_id && (!a.end_date || dayOf(a.end_date)! >= today)).length, counted: limits.get(s.user_id) ?? 0, over_limit: settings.supervisionSetting === 'non_exempt' && (limits.get(s.user_id) ?? 0) > LIMIT.persons }));
  return { today, cards, supervisors, canManage: ctx.can('workforce.manage'), rule: { categories: settings.supervisionCategories, ...figures(null), confirmed }, setting: settings.supervisionSetting, limit: LIMIT };
}

/** What the Trainee role cannot do, in plain words. The limits themselves are enforced by the role's permissions and by the clinical module. */
export const TRAINEE_RESTRICTIONS = [
  'Sees only records they own or are assigned to.',
  'Everything written for a member waits for the supervisor’s co-signature before it is final.',
  'Cannot export, bulk-change or import records.',
  'Has no access to billing, plan data files, roles or settings.',
  'Cannot open restricted records or a member with a safety hold without a time-limited grant from the supervisor.',
  'Prepares referrals and summaries; the supervisor sends them.',
  'May set a safety hold, but cannot lift one.',
];

export async function submitHours(ctx: Ctx, input: { userId?: string; week: string }) {
  const userId = input.userId ?? ctx.user.id;
  if (userId !== ctx.user.id) throw forbidden('Only the staff member who logged the hours can submit them for approval.');
  const from = weekStart(input.week); const to = addDays(from, 6);
  const rows = await query<{ id: string }>(`select id from o_supervision_hours where agency_id = $1 and user_id = $2 and deleted_at is null and date between $3 and $4 and status in ('draft', 'returned')`, [ctx.agency.id, userId, from, to]);
  if (!rows.length) throw badRequest('No hours to submit for that week.');
  const settings = await loadWorkforceSettings(ctx.agency.id); const [open] = await query<{ date: Date }>(`select date from o_supervision_hours where agency_id = $1 and id = any($2::uuid[]) and category = any($3::text[]) and supervisor_id is null order by date limit 1`, [ctx.agency.id, rows.map((r) => r.id), settings.supervisionCategories]);
  if (open) throw badRequest(`Choose the supervisor of the supervision on ${readableDay(dayOf(open.date)!)}. Only the person who gave it can approve it.`);
  for (const r of rows) await updateRecord(ctx, 'supervision_hours', r.id, own({ status: 'submitted', return_note: null }), SYS);
  const sups = await query<{ supervisor_id: string }>(`select supervisor_id from o_supervision_assignment where agency_id = $1 and supervisee_id = $2 and deleted_at is null and start_date <= $3 and (end_date is null or end_date >= $3)`, [ctx.agency.id, userId, to]);
  for (const s of sups) await tell(ctx.agency.id, s.supervisor_id, 'Hours pending your approval', `${ctx.user.name}, week of ${readableDay(from)}`, '/supervision?tab=hours');
  return { submitted: rows.length, week: from };
}

export async function decideHours(ctx: Ctx, input: { userId: string; week: string; approve: boolean; note?: string | null }) {
  if (input.userId === ctx.user.id) throw badRequest('You can’t approve your own hours.');
  const from = weekStart(input.week); const to = addDays(from, 6);
  const [sup] = await query(`select 1 from o_supervision_assignment where agency_id = $1 and supervisee_id = $2 and supervisor_id = $3 and deleted_at is null and start_date <= $5 and (end_date is null or end_date >= $4)`, [ctx.agency.id, input.userId, ctx.user.id, from, to]);
  if (!sup) throw forbidden('Only a supervisor of record for that week can approve these hours.');
  if (!input.approve && !input.note?.trim()) throw badRequest('Comments is required.');
  const rows = await query<{ id: string; category: string; supervisor_id: string | null; corrects_id: string | null; correction_reason: string | null }>(`select id, category, supervisor_id, corrects_id, correction_reason from o_supervision_hours where agency_id = $1 and user_id = $2 and deleted_at is null and date between $3 and $4 and status = 'submitted'`, [ctx.agency.id, input.userId, from, to]);
  if (!rows.length) throw badRequest('No hours are pending approval for that week.');
  const settings = await loadWorkforceSettings(ctx.agency.id);
  let decided = 0; let skipped = 0;
  for (const r of rows) {
    // A supervisor approves only the supervision they gave themselves.
    if (input.approve && settings.supervisionCategories.includes(r.category) && r.supervisor_id !== ctx.user.id) { skipped += 1; continue; }
    await atOnce(async () => { if (input.approve && r.corrects_id) await retireCorrected(ctx, r.corrects_id, r.correction_reason); await updateRecord(ctx, 'supervision_hours', r.id, own(input.approve ? { status: 'approved', approved_by: ctx.user.id, approved_at: now().toISOString() } : { status: 'returned', return_note: input.note!.trim() }), SYS); });
    decided += 1;
  }
  await tell(ctx.agency.id, input.userId, input.approve ? 'Your hours were approved' : 'Your hours were returned', `Week of ${readableDay(from)}${input.note ? ` · ${input.note}` : ''}`, '/supervision?tab=hours');
  return { decided, skipped, week: from };
}

export async function hoursLog(ctx: Ctx, userId: string) {
  const rows = await query<Record<string, unknown>>(`select h.*, u.name as supervisor from o_supervision_hours h left join "user" u on u.id = h.supervisor_id where h.agency_id = $1 and h.user_id = $2 and h.deleted_at is null order by h.date desc`, [ctx.agency.id, userId]);
  if (userId !== ctx.user.id && !(ctx.can('workforce.manage') || ctx.can('workforce.hr'))) {
    const [sup] = await query(`select 1 from o_supervision_assignment where agency_id = $1 and supervisee_id = $2 and supervisor_id = $3 and deleted_at is null`, [ctx.agency.id, userId, ctx.user.id]);
    if (!sup) throw forbidden('You can view your own hours and the hours of staff you supervise.');
  }
  return rows.map((r) => ({ id: String(r.id), date: dayOf(r.date)!, category: r.category as string | null, hours: Number(r.hours), supervisor: r.supervisor as string | null, supervisor_id: r.supervisor_id as string | null, format: r.format as string | null, status: r.status as string | null, notes: r.notes as string | null, return_note: r.return_note as string | null, from_session: r.from_session === true, session_id: r.supervision_session_id as string | null, corrects_id: r.corrects_id as string | null, version: Number(r.version ?? 1), correction_reason: r.correction_reason as string | null }));
}

// ---------- Time off ----------

export async function timeOffOverview(ctx: Ctx) {
  const settings = await loadWorkforceSettings(ctx.agency.id);
  const today = todayIn(settings.timezone);
  const all = ctx.can('workforce.manage') || ctx.can('scheduling.manage_others');
  const rows = await query<Record<string, unknown>>(
    `select r.*, u.name as person, d.name as decided_by_name, m.supervisor_user_id from o_time_off_request r join "user" u on u.id = r.user_id left join "user" d on d.id = r.decided_by left join staff_account m on m.agency_id = r.agency_id and m.user_id = r.user_id
      where r.agency_id = $1 and r.deleted_at is null and r.end_date >= $2 order by r.start_date asc`, [ctx.agency.id, addDays(today, -180)]);
  // Why somebody is off is for them, for whoever decides, and for staff managers, HR and payroll. Everyone else reads the dates.
  const why = (r: Record<string, unknown>) => readsStaffPrivate(ctx) || r.user_id === ctx.user.id || r.supervisor_user_id === ctx.user.id || (all && r.status === 'pending');
  const shape = (r: Record<string, unknown>) => ({
    id: String(r.id), number: r.number, user_id: String(r.user_id), person: r.person, type: why(r) ? r.type : null, start_date: dayOf(r.start_date)!, end_date: dayOf(r.end_date)!, hours: r.hours == null ? null : Number(r.hours), reason: why(r) ? r.reason ?? null : null,
    status: String(r.status ?? 'pending'), decided_by: r.decided_by_name ?? null, decision_note: why(r) ? r.decision_note ?? null : null, on_calendar: Boolean(r.calendar_event_id), event_id: (r.calendar_event_id as string | null) ?? null, days: daysBetween(dayOf(r.start_date)!, dayOf(r.end_date)!) + 1,
    can_decide: r.status === 'pending' && r.user_id !== ctx.user.id && (all || r.supervisor_user_id === ctx.user.id),
  });
  const visible = rows.filter((r) => all || r.user_id === ctx.user.id || (r.supervisor_user_id === ctx.user.id && (r.status === 'pending' || supervisorReads(ctx.agency, 'time_off')))).map(shape);
  // Colleagues of the same supervisor who are off, or have asked to be, on these days.
  const alsoOff = (v: { id: string; user_id: string; start_date: string; end_date: string }) => { const boss = rows.find((r) => String(r.id) === v.id)?.supervisor_user_id; if (!boss) return []; return rows.filter((r) => r.user_id !== v.user_id && r.supervisor_user_id === boss && ['approved', 'pending'].includes(String(r.status)) && dayOf(r.start_date)! <= v.end_date && dayOf(r.end_date)! >= v.start_date).map((r) => ({ id: String(r.id), person: String(r.person), start_date: dayOf(r.start_date)!, end_date: dayOf(r.end_date)!, pending: r.status === 'pending' })); };
  const year = today.slice(0, 4);
  const taken: Record<string, number> = {};
  for (const r of visible.filter((v) => v.user_id === ctx.user.id && v.status === 'approved' && v.start_date.startsWith(year))) taken[String(r.type)] = (taken[String(r.type)] ?? 0) + r.days;
  return {
    today, needsApproval: settings.timeOffNeedsApproval, mine: visible.filter((v) => v.user_id === ctx.user.id), toDecide: await Promise.all(visible.filter((v) => v.can_decide).map(async (v) => ({ ...v, appointments: (v.event_id ? await affectedBy(ctx, v.event_id) : []).map((e) => ({ id: String(e.instance_id ?? e.id), at: String(e.start_at), title: String(e.title ?? 'Appointment') })), also_off: alsoOff(v) }))),
    upcoming: visible.filter((v) => v.status === 'approved' && v.end_date >= today), all: all ? visible : [], takenThisYear: taken,
  };
}

/** Asks for time off. It stands on the person's calendar from now on, waiting where the agency wants a decision; time-off.ts keeps the request in line with that entry. */
export async function requestTimeOff(ctx: Ctx, input: { type: string; startDate: string; endDate: string; hours?: number | null; reason?: string | null; userId?: string | null }) {
  const userId = input.userId ?? ctx.user.id;
  if (userId !== ctx.user.id && !ctx.can('workforce.manage')) throw forbidden('You need the staff management permission to enter time off for another staff member.');
  if (input.endDate < input.startDate) throw badRequest('End date must be on or after the start date.');
  const eventId = await placeRequest(ctx, { user_id: userId, type: input.type, start_date: input.startDate, end_date: input.endDate, hours: input.hours });
  const saved = (await requestOf(ctx.agency.id, eventId))!; const note = saved.status !== 'approved' ? null : userId !== ctx.user.id ? 'Entered by a manager' : 'No approval needed';
  return updateRecord(ctx, 'time_off_request', saved.id, own({ reason: input.reason ?? null, ...(note ? { decision_note: note } : {}) }), SYS);
}
const timeOffRow = async (ctx: Ctx, id: string) => { const [row] = await query<Record<string, unknown>>(`select r.*, m.supervisor_user_id from o_time_off_request r left join staff_account m on m.agency_id = r.agency_id and m.user_id = r.user_id where r.agency_id = $1 and r.id = $2 and r.deleted_at is null`, [ctx.agency.id, id]); if (!row) throw notFound('Time off request'); return row; };

export async function decideTimeOffRequest(ctx: Ctx, id: string, input: { approve: boolean; note?: string | null }) {
  const row = await timeOffRow(ctx, id);
  if (row.status !== 'pending') throw badRequest('This request is no longer pending.');
  if (row.user_id === ctx.user.id) throw badRequest('You can’t decide your own request. Another staff member must decide it.');
  if (!(ctx.can('workforce.manage') || ctx.can('scheduling.manage_others') || row.supervisor_user_id === ctx.user.id)) throw forbidden('Only the staff member’s supervisor or a staff manager can decide time off.');
  if (!row.calendar_event_id) throw badRequest('This request has no calendar entry. Cancel it and ask again.');
  const { decideTimeOff } = await import('../scheduling/actions.js'); const { affected } = await decideTimeOff(ctx, String(row.calendar_event_id), input) as { affected?: unknown[] };
  return { ...(await timeOffRow(ctx, id)), affected: affected ?? [] };
}

export async function cancelTimeOff(ctx: Ctx, id: string) {
  const row = await timeOffRow(ctx, id);
  if (row.user_id !== ctx.user.id && !ctx.can('workforce.manage')) throw forbidden();
  if (!['pending', 'approved'].includes(String(row.status))) throw badRequest('This request can no longer be canceled.');
  if (!row.calendar_event_id) return updateRecord(ctx, 'time_off_request', id, own({ status: 'cancelled' }), SYS);
  await query(`update o_calendar_event set deleted_at = $3, updated_at = $3 where id = $1 and agency_id = $2 and kind = 'out_of_office'`, [row.calendar_event_id, ctx.agency.id, now()]);
  await followCalendar(ctx, [String(row.calendar_event_id)]); return timeOffRow(ctx, id);
}

// ---------- Onboarding and offboarding ----------

export interface ChecklistItem { title: string; owner: 'new_hire' | 'hr' | 'it' | 'supervisor'; due_days: number; access_removal?: boolean; details?: string; /** A step the product ticks itself (offboarding.ts). */ auto?: StepKind }

export const STARTER_TEMPLATES: Array<{ name: string; kind: 'onboarding' | 'offboarding'; description: string; items: ChecklistItem[] }> = [
  { name: 'New staff member', kind: 'onboarding', description: 'A starting template. Edit the steps to match how your agency onboards staff.', items: [
    { title: 'Create the account and choose the role', owner: 'it', due_days: -3 },
    { title: 'Record licenses, certifications and checks', owner: 'hr', due_days: 0 },
    { title: 'Record the exclusion list checks', owner: 'hr', due_days: 0 },
    { title: 'Add the emergency contact', owner: 'new_hire', due_days: 1 },
    { title: 'Read and acknowledge the agency’s privacy and security policies', owner: 'new_hire', due_days: 3 },
    { title: 'Finish the assigned trainings', owner: 'new_hire', due_days: 14 },
    { title: 'Set the supervisor, team and caseload capacity', owner: 'supervisor', due_days: 1 },
    { title: 'First check-in with the supervisor', owner: 'supervisor', due_days: 7 },
  ] },
  { name: 'Staff member leaving', kind: 'offboarding', description: 'Access removal comes first. Change the steps to match your agency.', items: [
    { title: 'Turn off sign-in at the end of the last day', owner: 'it', due_days: 0, auto: 'access', access_removal: true, details: 'Sign-in ends by itself after the last day.' },
    { title: 'Remove access to email, phone, fax and shared drives', owner: 'it', due_days: 0, access_removal: true },
    { title: 'Remove from payer portals and plan systems', owner: 'hr', due_days: 0, access_removal: true },
    { title: 'Collect keys, badge, laptop and phone', owner: 'supervisor', due_days: 0, auto: 'equipment', access_removal: true },
    { title: 'Reassign open tasks, members and unsigned notes', owner: 'supervisor', due_days: 0, auto: 'work' },
    { title: 'Name a new supervisor of record for any trainees', owner: 'supervisor', due_days: 0, auto: 'supervision' },
    { title: 'End payer enrollments and update rosters', owner: 'hr', due_days: 7, auto: 'enrollment' },
    { title: 'Set the staff profile to Former and record the last day', owner: 'hr', due_days: 1, auto: 'profile' },
  ] },
];

/** Templates saved before the steps had a kind are known by the wording of the step. */
const AUTO = new Map(STARTER_TEMPLATES.flatMap((t) => t.items.flatMap((x) => (x.auto ? [[x.title, x.auto] as const] : []))));

export async function ensureStarterTemplates(agencyId: string): Promise<void> {
  const [agency] = await query<{ settings: Record<string, unknown> | null }>(`select settings from agency where id = $1`, [agencyId]);
  if ((agency?.settings as { workforceStarter?: boolean } | null)?.workforceStarter) return;
  const at = now();
  for (const t of STARTER_TEMPLATES) {
    await query(`insert into o_staff_checklist_template (agency_id, name, kind, items, active, description, roles, created_at, updated_at) values ($1,$2,$3,$4,true,$5,'{}',$6,$6)`, [agencyId, t.name, t.kind, JSON.stringify(t.items), t.description, at]);
  }
  await query(`update agency set settings = jsonb_set(coalesce(settings, '{}'::jsonb), '{workforceStarter}', 'true'::jsonb) where id = $1`, [agencyId]);
}

export async function startChecklist(ctx: Ctx, input: { userId: string; templateId: string; anchorDate: string; hrUserId?: string | null; itUserId?: string | null; takeoverId?: string | null }) {
  if (!ctx.can('workforce.manage')) throw forbidden('You need the staff management permission to start a checklist.');
  const [template] = await query<Record<string, unknown>>(`select * from o_staff_checklist_template where agency_id = $1 and id = $2 and deleted_at is null`, [ctx.agency.id, input.templateId]);
  if (!template) throw notFound('Checklist template');
  const person = (await loadStaff(ctx.agency.id)).find((s) => s.user_id === input.userId);
  if (!person) throw notFound('Person');
  const items = (Array.isArray(template.items) ? template.items : []) as ChecklistItem[];
  if (!items.length) throw badRequest('This template has no items. Add items first.');
  const owners: Record<string, string> = { new_hire: template.kind === 'offboarding' ? ctx.user.id : person.user_id, hr: input.hrUserId ?? ctx.user.id, it: input.itUserId ?? ctx.user.id, supervisor: person.supervisor_id ?? ctx.user.id };
  const leaves = template.kind === 'offboarding';
  if (leaves) {
    if (person.user_id === ctx.user.id) throw badRequest('Somebody else must start your own offboarding.');
    if (input.anchorDate < todayIn(ctx.agency.timezone)) throw fieldError('anchorDate', 'Last day: choose today or a later day.');
    if (await leavingRun(ctx.agency.id, person.user_id)) throw conflict(`${person.name} already has an offboarding checklist.`);
    await assertTakeover(ctx, person.user_id, input.takeoverId);
  }
  const things = leaves ? await equipmentWords(ctx.agency.id, person.user_id) : null;
  const run = await createRecord(ctx, 'staff_checklist_run', own({ takeover_id: leaves ? input.takeoverId ?? null : null, user_id: person.user_id, subject_name: person.name, template_id: template.id, kind: template.kind, anchor_date: input.anchorDate, status: 'in_progress', started_by: ctx.user.id }), SYS);
  const taskIds: string[] = [];
  const word = template.kind === 'offboarding' ? 'Offboarding' : 'Onboarding';
  for (const [n, item] of items.entries()) {
    const auto = leaves ? item.auto ?? AUTO.get(item.title) : undefined;
    const task = await createRecord(ctx, 'task', {
      subject: `${word}: ${item.title} (${person.name})`, type: 'to_do', priority: item.access_removal ? 'high' : 'normal', assignee_id: owners[item.owner] ?? ctx.user.id, due_date: addDays(input.anchorDate, Number(item.due_days) || 0),
      description: [item.details, auto === 'equipment' ? things : null, item.access_removal ? 'Access removal step.' : null].filter(Boolean).join(' ') || null, labels: [word, ...(item.access_removal ? ['Access removal'] : [])], source: 'Staff', source_key: stepKey(run.id, auto ?? n),
    }, SYS);
    taskIds.push(task.id);
  }
  await updateRecord(ctx, 'staff_checklist_run', run.id, own({ task_ids: taskIds }), SYS);
  if (leaves) { await setLastDay(ctx, person.user_id, input.anchorDate, 'offboarding'); await tickSteps(ctx, person.user_id); }
  if (template.kind === 'onboarding') await syncAssignments(ctx, person.user_id);
  return { run, tasks: taskIds.length, warnings: template.kind === 'offboarding' ? await departureWarnings(ctx, person.user_id) : [] };
}

/** What depends on a person who is leaving, so nothing is left without an owner. */
export async function departureWarnings(ctx: Ctx, userId: string): Promise<string[]> {
  const out: string[] = [];
  const count = async (sql: string, params: unknown[]) => Number((await query<{ n: number }>(sql, params))[0]?.n ?? 0);
  const a = ctx.agency.id;
  const sup = await count(`select count(*)::int as n from o_supervision_assignment where agency_id = $1 and supervisor_id = $2 and deleted_at is null and (end_date is null or end_date >= $3::date)`, [a, userId, todayIn(ctx.agency.timezone)]);
  if (sup) out.push(`Supervisor of record for ${sup} ${sup === 1 ? 'person' : 'people'}. Name a new supervisor.`);
  const reports = await count(`select count(*)::int as n from staff_account where agency_id = $1 and supervisor_user_id = $2 and status = 'active'`, [a, userId]);
  if (reports) out.push(`${reports} ${reports === 1 ? 'person reports' : 'people report'} to them.`);
  if (getObject('task')) { const n = await count(`select count(*)::int as n from o_task where agency_id = $1 and assignee_id = $2 and deleted_at is null and status not in ('done', 'cancelled')`, [a, userId]); if (n) out.push(`${n} open ${n === 1 ? 'task' : 'tasks'} to reassign.`); }
  if (getObject('episode')) { const n = await count(`select count(*)::int as n from o_episode where agency_id = $1 and care_manager_id = $2 and deleted_at is null and coalesce(stage, 'referral') <> 'closed'`, [a, userId]); if (n) out.push(`Lead care manager on ${n} open ${n === 1 ? 'case' : 'cases'}.`); }
  if (getObject('note')) { const n = await count(`select count(*)::int as n from o_note where agency_id = $1 and author_id = $2 and deleted_at is null and status in ('draft', 'pending_cosign')`, [a, userId]); if (n) out.push(`${n} unsigned ${n === 1 ? 'note' : 'notes'}.`); }
  const enr = await count(`select count(*)::int as n from o_payer_enrollment where agency_id = $1 and user_id = $2 and deleted_at is null and status = 'approved' and (end_date is null or end_date >= $3::date)`, [a, userId, todayIn(ctx.agency.timezone)]);
  if (enr) out.push(`${enr} active payer ${enr === 1 ? 'enrollment' : 'enrollments'} to end.`);
  return out;
}

export async function checklistRuns(ctx: Ctx) {
  if (!ctx.can('workforce.manage') && !ctx.can('workforce.hr')) throw forbidden();
  // The starter templates are added the first time anyone opens checklists, so there is always one to start from.
  await ensureStarterTemplates(ctx.agency.id);
  const runs = await query<Record<string, unknown>>(`select r.*, t.name as template from o_staff_checklist_run r left join o_staff_checklist_template t on t.id = r.template_id where r.agency_id = $1 and r.deleted_at is null order by r.created_at desc limit 100`, [ctx.agency.id]);
  const ids = runs.flatMap((r) => (Array.isArray(r.task_ids) ? (r.task_ids as string[]) : []));
  const tasks = ids.length && getObject('task') ? await query<{ id: string; subject: string; status: string; due_date: unknown; assignee: string | null; labels: string[] | null }>(`select t.id, t.subject, t.status, t.due_date, u.name as assignee, t.labels from o_task t left join "user" u on u.id = t.assignee_id where t.agency_id = $1 and t.id = any($2::uuid[]) and t.deleted_at is null`, [ctx.agency.id, ids]) : [];
  const out = [];
  for (const r of runs) {
    const mine = tasks.filter((t) => (r.task_ids as string[] | null)?.includes(t.id));
    const done = mine.filter((t) => t.status === 'done').length;
    out.push({ id: String(r.id), number: r.number, user_id: r.user_id, name: r.subject_name, kind: r.kind, template: r.template, anchor_date: dayOf(r.anchor_date), status: r.status, total: mine.length, done,
      tasks: mine.map((t) => ({ id: t.id, subject: t.subject.replace(/^(Onboarding|Offboarding): /, '').replace(/ \([^)]*\)$/, ''), status: t.status, due_date: dayOf(t.due_date), assignee: t.assignee, access_removal: (t.labels ?? []).includes('Access removal') })) });
  }
  return { runs: out };
}

// ---------- Productivity ----------

export async function productivity(ctx: Ctx) {
  const settings = await loadWorkforceSettings(ctx.agency.id);
  const today = todayIn(settings.timezone);
  const all = ctx.can('workforce.manage') || ctx.can('workforce.hr');
  const staff = (await loadStaff(ctx.agency.id)).filter(isActive).filter((s) => all || s.user_id === ctx.user.id || s.supervisor_id === ctx.user.id);
  const targets = await query<Record<string, unknown>>(`select * from o_productivity_target where agency_id = $1 and deleted_at is null and (effective_from is null or effective_from <= $2) and (effective_to is null or effective_to >= $2)`, [ctx.agency.id, today]);
  const monthStart = `${today.slice(0, 7)}-01`; const week = weekStart(today);
  const a = ctx.agency.id;
  const counts = async (sql: string, from: string) => new Map((await query<{ id: string; n: number }>(sql, [a, from, addDays(today, 1)])).map((r) => [r.id, Number(r.n)]));
  const sources: Record<string, { available: boolean; run: (from: string) => Promise<Map<string, number>> }> = {
    notes_signed: { available: Boolean(getObject('note')), run: (from) => counts(`select signed_by as id, count(*)::int as n from o_note where agency_id = $1 and deleted_at is null and signed_at >= $2::date and signed_at < $3::date and signed_by is not null and status not in ('superseded', 'entered_in_error', 'closed_unsigned') group by 1`, from) },
    outreach_attempts: { available: Boolean(getObject('outreach_attempt')), run: (from) => counts(`select staff_id as id, count(*)::int as n from o_outreach_attempt where agency_id = $1 and deleted_at is null and attempted_at >= $2::date and attempted_at < $3::date and staff_id is not null group by 1`, from) },
    appointments_completed: { available: Boolean(getObject('calendar_event')), run: (from) => counts(`select staff_id as id, count(*)::int as n from o_calendar_event where agency_id = $1 and deleted_at is null and kind = 'appointment' and completed_at >= $2::date and completed_at < $3::date and staff_id is not null group by 1`, from) },
    documented_hours: { available: Boolean(getObject('note')), run: (from) => counts(`select author_id as id, round(coalesce(sum(duration_minutes), 0) / 60.0, 1) as n from o_note where agency_id = $1 and deleted_at is null and status not in ('superseded', 'entered_in_error', 'closed_unsigned') and service_date >= $2::date and service_date < $3::date and author_id is not null group by 1`, from) },
    caseload: { available: Boolean(getObject('member')), run: async () => new Map([...(await caseCounts(a))].map(([id, c]) => [id, c.led])) },
  };
  const cache = new Map<string, Map<string, number>>();
  const rows: Array<{ target_id: string; user_id: string; name: string; role: string; metric: string; period: string; target: number; actual: number | null; percent: number | null; from: string; personal: boolean }> = [];
  for (const t of targets) {
    const metric = String(t.metric); const period = String(t.period ?? 'month');
    const source = sources[metric];
    const from = period === 'week' ? week : monthStart;
    const key = `${metric}:${from}`;
    if (source?.available && !cache.has(key)) cache.set(key, await source.run(from));
    const people = staff.filter((s) => (t.user_id ? s.user_id === t.user_id : s.role_key === t.role || s.role_keys.includes(String(t.role))));
    for (const p of people) {
      const actual = source?.available ? cache.get(key)!.get(p.user_id) ?? 0 : null;
      const target = Number(t.target);
      rows.push({ target_id: String(t.id), user_id: p.user_id, name: p.name, role: p.role_name, metric, period, target, actual, percent: actual === null || !target ? null : Math.round((actual / target) * 100), from, personal: Boolean(t.user_id) });
    }
  }
  // A target set for one person replaces the role's target for the same measure and period.
  const filtered = rows.filter((r) => r.personal || !rows.some((o) => o.personal && o.user_id === r.user_id && o.metric === r.metric && o.period === r.period));
  return { today, monthStart, weekStart: week, rows: filtered, targets: targets.length, canManage: ctx.can('workforce.manage') };
}

// ---------- Profile page ----------

const OPEN_GATE = { allowed: true, message: null };
export async function staffProfile(ctx: Ctx, userId: string) {
  const settings = await loadWorkforceSettings(ctx.agency.id);
  const staff = await loadStaff(ctx.agency.id);
  const person = staff.find((s) => s.user_id === userId);
  if (!person) throw notFound('Person');
  const self = userId === ctx.user.id;
  const manage = ctx.can('workforce.manage');
  const hr = ctx.can('workforce.hr') || self;
  // A supervisor reads what the agency chose for supervisors; everybody else sees who the person is and nothing else (WORK-015).
  const boss = person.supervisor_id === ctx.user.id; const reads = (part: SupervisorSees) => boss && supervisorReads(ctx.agency, part);
  const seesCredentials = hr || manage || ctx.can('credentialing.manage') || ctx.can('credentialing.read') || reads('credentials'); const seesTraining = hr || manage || ctx.can('training.manage') || reads('training');
  const { clinicalSupervisors, keepOpening } = await import('./staff-file.js'); if (seesCredentials || hr) await keepOpening(ctx, person);
  const today = todayIn(settings.timezone); const clinical = (await clinicalSupervisors(ctx.agency.id, today, [userId])).get(userId) ?? null;
  const { credentialGate, trainingGate } = await import('./checks.js');
  const [creds, enrollments, screenings, loads, gateSchedule, gateSign, gateTraining, emergency, checkins, supAssign] = await Promise.all([
    seesCredentials ? credentialViews(ctx.agency.id, settings, userId) : [],
    query<Record<string, unknown>>(`select e.id, e.number, e.status, e.effective_date, e.end_date, e.recredentialing_due, e.revalidation_due, e.provider_number, p.name as payer from o_payer_enrollment e left join o_payer p on p.id = e.payer_id where e.agency_id = $1 and e.user_id = $2 and e.deleted_at is null and $3::boolean order by p.name`, [ctx.agency.id, userId, seesCredentials]),
    query<Record<string, unknown>>(`select distinct on (list) id, list, checked_on, result from o_exclusion_screening where agency_id = $1 and user_id = $2 and deleted_at is null order by list, checked_on desc, created_at desc`, [ctx.agency.id, userId]),
    caseCounts(ctx.agency.id), credentialGate(ctx.agency.id, userId, 'schedule'), credentialGate(ctx.agency.id, userId, 'sign'), trainingGate(ctx.agency.id, userId),
    hr || reads('emergency_contacts') ? query<Record<string, unknown>>(`select id, name, relationship, phone, phone_alt, email, is_primary, notes from o_staff_emergency_contact where agency_id = $1 and user_id = $2 and deleted_at is null order by is_primary desc nulls last, created_at`, [ctx.agency.id, userId]) : Promise.resolve(null),
    query<Record<string, unknown>>(`select c.id, c.number, c.date, c.type, c.summary, c.shared_with_staff, c.author_id, u.name as author from o_staff_checkin c left join "user" u on u.id = c.author_id where c.agency_id = $1 and c.user_id = $2 and c.deleted_at is null order by c.date desc limit 20`, [ctx.agency.id, userId]),
    query<Record<string, unknown>>(`select s.id, s.supervisor_id, s.supervisee_id, s.supervisee_type, s.start_date, s.end_date, s.is_primary, u.name as supervisor, v.name as supervisee from o_supervision_assignment s left join "user" u on u.id = s.supervisor_id left join "user" v on v.id = s.supervisee_id where s.agency_id = $1 and (s.supervisee_id = $2 or s.supervisor_id = $2) and s.deleted_at is null order by s.start_date desc`, [ctx.agency.id, userId]),
  ]);
  const labels = (await resolveObject(ctx.agency.id, 'staff_profile')).fieldMap;
  const seeCheckin = (c: Record<string, unknown>) => ctx.can('workforce.hr') || c.author_id === ctx.user.id || (self && c.shared_with_staff === true);
  const names = new Map(staff.map((s) => [s.user_id, s.name]));
  const caqhDue = person.caqh_next_due ?? (person.caqh_last_attested && settings.caqhAttestationDays ? addDays(person.caqh_last_attested, settings.caqhAttestationDays) : null);
  return {
    today, self, clinical_supervisor: clinical, canManage: manage, canSeeHr: hr, canCredential: ctx.can('credentialing.manage'), seesCredentials, seesTraining, seesTimeOff: hr || manage || reads('time_off'), seesPersonal: hr || reads('personal_contact'), seesEmergency: hr || reads('emergency_contacts'),
    missing: self || manage ? missingOnProfile(ctx.agency, (key) => (person as unknown as Record<string, unknown>)[key]).map((key) => labels.get(key)?.label ?? key) : [],
    person: { ...person, last_sign_in: manage ? person.last_sign_in : null, supervisor_name: person.supervisor_id ? names.get(person.supervisor_id) ?? null : null, caseload: loads.get(userId)?.led ?? 0, caseload_backup: loads.get(userId)?.backup ?? 0, caqh_due: caqhDue, caqh_status: expiryStatus(caqhDue, today, settings.reminderDays), recredential_status: expiryStatus(person.recredential_due, today, settings.reminderDays) },
    reports: staff.filter((s) => s.supervisor_id === userId && isActive(s)).map((s) => ({ user_id: s.user_id, name: s.name, title: s.job_title })),
    credentials: readableCredentials(ctx, creds),
    enrollments: enrollments.map((e) => ({ ...e, effective_date: dayOf(e.effective_date), end_date: dayOf(e.end_date), recredentialing_due: dayOf(e.recredentialing_due), revalidation_due: dayOf(e.revalidation_due) })),
    screenings: !seesCredentials ? [] : settings.screeningLists.map((list) => { const s = screenings.find((x) => x.list === list); const on = dayOf(s?.checked_on); return { list, last_checked: on, result: s?.result ?? null, due: !on || daysBetween(on, today) >= settings.screeningEveryDays }; }),
    gates: seesCredentials && seesTraining ? { schedule: gateSchedule, sign: gateSign, training: gateTraining } : { schedule: OPEN_GATE, sign: OPEN_GATE, training: OPEN_GATE },
    emergency, checkins: checkins.filter(seeCheckin).map((c) => ({ ...c, date: dayOf(c.date) })),
    supervision: supAssign.map((s) => ({ ...s, start_date: dayOf(s.start_date), end_date: dayOf(s.end_date), as: s.supervisor_id === userId ? 'supervisor' : 'supervisee' })),
    restrictions: person.role_kind === 'trainee' ? TRAINEE_RESTRICTIONS : [],
  };
}

export async function setPrograms(ctx: Ctx, userId: string, programIds: string[]) {
  if (!ctx.can('workforce.manage')) throw forbidden('You need the staff management permission to change programs.');
  const [profile] = await query<{ id: string }>(`select id from o_staff_profile where agency_id = $1 and user_id = $2 and deleted_at is null`, [ctx.agency.id, userId]);
  if (!profile) throw notFound('Staff profile');
  const valid = programIds.length ? await query<{ id: string }>(`select id from o_program where agency_id = $1 and id = any($2::uuid[]) and deleted_at is null`, [ctx.agency.id, programIds]) : [];
  await updateRecord(ctx, 'staff_profile', profile.id, own({ program_ids: valid.map((v) => v.id) }), SYS);
  return syncAssignments(ctx, userId);
}

// ---------- Home ----------

/** What is the person's own on the first page of Staff: hours, training, certificates and time off. */
async function ownStaffItems(ctx: Ctx, today: string, staff: StaffRow[], credentials: CredentialView[], timeOff: Array<{ status: string; end_date: string }>) {
  const training = staff.some((p) => p.user_id === ctx.user.id) ? (await myTraining(ctx, ctx.user.id)).items.filter((i) => i.group !== 'completed' && i.group !== 'pending') : [];
  let worked: number | null = null;
  if ((await (await import('../setup/features.js')).availability(ctx, 'time_clock')).on) {
    const card = await (await import('../time/cards.js')).openCard(ctx, ctx.user.id);
    if (card.clock) worked = card.card.totals.worked;
  }
  return {
    worked_minutes: worked,
    training: training.length, training_overdue: training.filter((i) => i.due_date != null && i.due_date < today).length,
    certificates: credentials.filter((c) => c.user_id === ctx.user.id && c.state !== 'current' && c.state !== 'no_expiry').length,
    time_off: timeOff.filter((t) => ['pending', 'approved'].includes(t.status) && t.end_date >= today).length,
  };
}

export async function workforceHome(ctx: Ctx) {
  const settings = await loadWorkforceSettings(ctx.agency.id);
  const today = todayIn(settings.timezone);
  const staff = await loadStaff(ctx.agency.id);
  const active = staff.filter(isActive);
  const manage = ctx.can('workforce.manage') || ctx.can('credentialing.manage') || ctx.can('training.manage');
  const [creds, screening, matrix, timeOff] = await Promise.all([credentialDashboard(ctx), manage ? screeningOverview(ctx) : Promise.resolve(null), trainingMatrix(ctx), timeOffOverview(ctx)]);
  // The same list as the To verify tab, so the two never say different numbers: certificates of other people, waiting.
  const toVerify = ctx.can('training_completion.view')
    ? (await listRecords(ctx, 'training_completion', { filters: [{ field: 'status', op: 'eq', value: 'pending_verification' }], pageSize: 200 })).records.filter((r) => r.user_id !== ctx.user.id).length : 0;
  return {
    today, canManage: manage, mine: await ownStaffItems(ctx, today, staff, creds.all, timeOff.mine), staff: { active: active.filter((s) => s.account_status === 'active').length, invited: active.filter((s) => s.account_status === 'invited').length, onboarding: active.filter((s) => s.status === 'onboarding').length, leaving: active.filter((s) => s.status === 'offboarding').length, no_supervisor: active.filter((s) => !s.supervisor_id).length },
    credentials: ctx.can('credentialing.manage') || ctx.can('workforce.manage') || ctx.can('credentialing.read') ? creds.counts : null, screeningDue: screening?.dueCount ?? null, openMatches: screening?.openMatches.length ?? null,
    training: { ...matrix.totals, pending_verification: toVerify }, timeOff: { toDecide: timeOff.toDecide.length, upcoming: timeOff.upcoming.slice(0, 6) },
    notConfirmed: Object.entries({ reminderDays: 'Credential reminder lead times', trainingReminderDays: 'Training reminder lead times', pendingCertificateGraceDays: 'Certificate grace days' }).filter(([k]) => !settings.confirmations[k]).map(([, v]) => v),
  };
}

// ---------- Reminders ----------

export async function tell(agencyId: string, userId: string | null | undefined, title: string, body: string | null, link: string): Promise<void> {
  if (!userId) return;
  try {
    const member = await query(`select 1 from membership where agency_id = $1 and user_id = $2 and status = 'active'`, [agencyId, userId]);
    if (!member.length) return;
    const say = async (words: string, detail: string | null, to: string) => query(`insert into notification (agency_id, user_id, kind, title, body, link, created_at) values ($1,$2,'info',$3,$4,$5,$6)`, [agencyId, userId, (await inOwnWords(agencyId, words)).slice(0, 300), detail && (await inOwnWords(agencyId, detail)), to, now()]);
    if (!hold({ agencyId, userId, kind: 'staff-requirements', title, body, link, send: () => say(title, body, link), sum: say, words: (n) => `${n} staff requirements need your attention` })) await say(title, body, link);
  } catch (error) { console.error('Workforce notification failed', error); }
}

// One row per reminder already sent, so a daily run never sends the same reminder twice.
registerDdl(`create table if not exists workforce_reminder_log (agency_id uuid not null, kind text not null, record_id text not null, marker text not null, sent_at timestamptz not null, primary key (agency_id, kind, record_id, marker))`);

export async function once(agencyId: string, kind: string, recordId: string, marker: string): Promise<boolean> {
  const rows = await query(`insert into workforce_reminder_log (agency_id, kind, record_id, marker, sent_at) values ($1,$2,$3,$4,$5) on conflict do nothing returning 1`, [agencyId, kind, recordId, marker, now()]);
  return rows.length > 0;
}

/** Daily: expiry reminders to the person, their supervisor and the item's owner; training due reminders; enrollment follow-ups. */
export async function runWorkforceReminders(): Promise<number> {
  let sent = 0; const { fileReminder, remindFiles } = await import('./staff-file.js');
  const agencies = await query<{ id: string }>(`select id from agency where ${moduleOn('id', 'workforce')}`);
  for (const agency of agencies) await inAgency(agency.id, async () => {
    const settings = await loadWorkforceSettings(agency.id);
    const today = todayIn(settings.timezone);
    await moveWaiting(agency.id, today).catch((e: Error) => console.error('Waiting reviews could not be moved', agency.id, e));
    const lead = settings.reminderDays;
    const maxLead = Math.max(...normalizeLeadDays(lead));
    const creds = await query<Record<string, unknown>>(
      `select c.id, c.name, c.type, c.user_id, c.item_owner_id, c.expiry_date, p.supervisor_id, p.display_name as person from o_staff_credential c left join o_staff_profile p on p.agency_id = c.agency_id and p.user_id = c.user_id and p.deleted_at is null
        where c.agency_id = $1 and c.deleted_at is null and c.expiry_date is not null and c.expiry_date <= $2 and (c.user_id is null or exists (select 1 from membership m where m.agency_id = c.agency_id and m.user_id = c.user_id and m.status <> 'deactivated'))`, [agency.id, addDays(today, maxLead)]);
    const lapsed = new Map<string, { person: string; to: string | null }>();
    for (const c of creds) {
      const expiry = dayOf(c.expiry_date)!;
      const left = daysBetween(today, expiry);
      if (left < 0 && c.user_id) lapsed.set(String(c.user_id), { person: String(c.person ?? 'a staff member'), to: (c.supervisor_id ?? c.item_owner_id ?? null) as string | null });
      const step = left < 0 ? 0 : [...lead].sort((a, b) => a - b).find((d) => left <= d);
      if (step === undefined || !(await once(agency.id, 'credential', String(c.id), `${expiry}:${step}`))) continue;
      // Staff files: a reminder says that something is due and whose file it is in, never what it is.
      for (const who of new Set([c.user_id, c.supervisor_id, c.item_owner_id].filter(Boolean) as string[])) { await tell(agency.id, who, ...fileReminder({ mine: who === c.user_id, person: c.user_id ? String(c.person ?? 'a staff member') : null, left, expiry, userId: c.user_id as string | null })); sent += 1; }
      // One task for its owner per expiry date, from the first warning on (WORK-037).
      const owner = (c.item_owner_id ?? c.user_id) as string | null;
      if (owner && getObject('task')) await query(`insert into o_task (agency_id, owner_id, subject, type, status, priority, due_date, assignee_id, source, source_key, created_at, updated_at) select $1,$2,$3,'follow_up','open','normal',$4,$2,'automation',$5,$6,$6 where not exists (select 1 from o_task where agency_id = $1 and source_key = $5)`,
        [agency.id, owner, !c.user_id ? `Renew ${String(c.name)}` : owner === c.user_id ? 'Renew an item in your staff file' : `Renew an item in the staff file of ${String(c.person ?? 'a staff member')}`, expiry < today ? today : expiry, `credential:${String(c.id)}:${expiry}`, now()]);
    }
    sent += await remindFiles(agency.id, today, lead, once);
    // Visits already booked with somebody who may no longer see members: one task for the supervisor, as long as it is so.
    if (lapsed.size && getObject('task')) {
      const { clearanceFor } = await import('./clearance.js'); const { credentialGate } = await import('./checks.js'); const cleared = await clearanceFor(agency.id, [...lapsed.keys()]);
      for (const [userId, l] of lapsed) {
        const c = cleared.get(userId); const stopped = (c?.enforced && c.needed && !c.cleared) || !(await credentialGate(agency.id, userId, 'schedule')).allowed; if (!stopped || !l.to) continue;
        const [booked] = await query<{ n: number }>(`select count(*)::int as n from o_calendar_event where agency_id = $1 and staff_id = $2 and kind = 'appointment' and deleted_at is null and member_id is not null and not (coalesce(status, '') = any($4::text[])) and (start_at >= $3 or rrule is not null)`, [agency.id, userId, now(), ['cancelled_by_member', 'cancelled_by_agency', 'rescheduled', 'completed', 'no_show']]);
        if (!booked?.n) continue;
        await query(`insert into o_task (agency_id, owner_id, subject, type, status, priority, due_date, assignee_id, source, source_key, description, created_at, updated_at) select $1,$2,$3,'follow_up','open','high',$4,$2,'automation',$5,$6,$7,$7 where not exists (select 1 from o_task where agency_id = $1 and source_key = $5 and status not in ('done', 'cancelled') and deleted_at is null)`,
          [agency.id, l.to, `Reassign or reschedule the appointments of ${l.person}: a credential has expired`, today, `not_cleared:${userId}:visits`, `Open the calendar of ${l.person}. Appointments are booked from today on, and a required credential is expired.`, now()]);
      }
    }
    // Exclusion checks: one task with the whole list for the people who do them, 7 days before the first one is due and again on the day. Nobody loses access over it. With the hiring checks they repeat by themselves, so the task comes only when that did not happen for three days.
    if (getObject('task')) {
      const due = await query<{ name: string; due: string }>(`select u.name, (min(x.last) + $2::int)::text as due from membership m join "user" u on u.id = m.user_id
        join lateral (select l.list, (select max(e.checked_on) from o_exclusion_screening e where e.agency_id = m.agency_id and e.user_id = m.user_id and e.list = l.list and e.deleted_at is null) as last from unnest($3::text[]) l(list)) x on x.last is not null
        where m.agency_id = $1 and m.status = 'active' group by u.name, m.user_id having (min(x.last) + $2::int) <= $4::date order by 2, 1`, [agency.id, settings.screeningEveryDays, settings.screeningLists, addDays(today, (await hiringChecksOn(agency.id)) ? -3 : 7)]);
      const { systemCtx } = await import('../workflow/store.js'); const { closeTask } = await import('../clinical/common.js'); const { hrPeople } = await import('./hr.js'); const sys = await systemCtx(agency.id);
      const first = due[0]?.due ?? null; const key = first ? `exclusion_checks:${first}` : null;
      const old = await query<{ source_key: string }>(`select source_key from o_task where agency_id = $1 and starts_with(source_key, 'exclusion_checks:') and status not in ('done', 'cancelled') and deleted_at is null`, [agency.id]);
      if (sys) for (const o of old) if (o.source_key !== key) await closeTask(sys, o.source_key);
      const who = first ? await hrPeople(agency.id) : [];
      if (first && key && who.length) {
        const subject = `Run the exclusion checks: ${count(due.length, 'staff member')} due from ${usDay(first)}`;
        await query(`insert into o_task (agency_id, owner_id, subject, type, status, priority, due_date, assignee_id, source, source_key, description, created_at, updated_at) select $1,$2,$3,'follow_up','open','normal',$4,$2,'automation',$5,$6,$7,$7 where not exists (select 1 from o_task where agency_id = $1 and source_key = $5)`,
          [agency.id, who[0], subject, first, key, due.map((d) => `${d.name}: ${usDay(d.due)}`).join('\n').slice(0, 4000), now()]);
        for (const mark of first <= today ? ['day'] : ['before']) if (await once(agency.id, 'exclusion_checks', first, mark)) for (const w of who) { await tell(agency.id, w, first <= today ? 'Exclusion checks are due' : `Exclusion checks are due on ${usDay(first)}`, `${count(due.length, 'staff member')}. Nobody loses access; the checks are late after this day.`, '/workforce/credentials?tab=screening'); sent += 1; }
      }
    }
    const assigns = await query<Record<string, unknown>>(
      `select a.id, a.user_id, a.course_title, a.due_date, p.supervisor_id from o_training_assignment a left join o_staff_profile p on p.agency_id = a.agency_id and p.user_id = a.user_id and p.deleted_at is null
        where a.agency_id = $1 and a.deleted_at is null and a.status in ('assigned', 'in_progress') and a.due_date is not null and a.due_date <= $2`, [agency.id, addDays(today, Math.max(1, ...settings.trainingReminderDays))]);
    for (const a of assigns) {
      const due = dayOf(a.due_date)!;
      const left = daysBetween(today, due);
      const step = left < 0 ? 0 : [...settings.trainingReminderDays].sort((x, y) => x - y).find((d) => left <= d);
      if (step === undefined || !(await once(agency.id, 'training', String(a.id), `${due}:${step}`))) continue;
      await tell(agency.id, String(a.user_id), left < 0 ? `Training overdue: ${String(a.course_title)}` : `Training due in ${count(left, 'day')}: ${String(a.course_title)}`, `Due ${usDay(due)}.`, '/workforce/training'); sent += 1;
      // The supervisor is copied at the last reminder before the due date, and again once it is overdue (WORK-088).
      if (left >= 0 && step === Math.min(...settings.trainingReminderDays)) await tell(agency.id, a.supervisor_id as string | null, 'Training is almost due for a staff member you supervise', `${String(a.course_title)}, due ${usDay(due)}.`, '/workforce/training?tab=matrix');
      if (left < 0) { await tell(agency.id, a.supervisor_id as string | null, `Training overdue for a staff member you supervise`, `${String(a.course_title)}, due ${usDay(due)}.`, '/workforce/training?tab=matrix'); }
    }
    // A trainee's placement is ending: the trainee, their supervisors and the agency admins hear at each lead time (WORK-146).
    const ending = await query<{ user_id: string; name: string; ends: string; supervisors: string[] }>(
      `select s.supervisee_id as user_id, u.name, to_char(max(s.end_date), 'YYYY-MM-DD') as ends, array_agg(distinct s.supervisor_id) as supervisors from o_supervision_assignment s
         join membership m on m.agency_id = s.agency_id and m.user_id = s.supervisee_id and m.status = 'active' join role r on r.id = m.role_id and 'trainee' = any(held_role_keys(m.agency_id, m.user_id)) join "user" u on u.id = s.supervisee_id
        where s.agency_id = $1 and s.deleted_at is null group by s.supervisee_id, u.name having bool_and(s.end_date is not null) and max(s.end_date) between $2::date and $3::date`,
      [agency.id, today, addDays(today, Math.max(1, ...settings.placementReminderDays))]);
    for (const p of ending) {
      const left = daysBetween(today, p.ends);
      const step = [...settings.placementReminderDays].sort((x, y) => x - y).find((d) => left <= d);
      if (step === undefined || !(await once(agency.id, 'placement', p.user_id, `${p.ends}:${step}`))) continue;
      const admins = await holdersOf(agency.id, 'agency_admin');
      for (const who of new Set([p.user_id, ...p.supervisors, ...admins.map((a) => a.user_id)])) {
        await tell(agency.id, who, `Placement ends in ${count(left, 'day')}: ${p.name}`, `Last day ${usDay(p.ends)}. Sign-in is turned off after that day unless the placement is extended.`, '/supervision'); sent += 1;
      }
    }
    // Hires and role changes made elsewhere (the Access tab, an import) get their training here at the latest (WORK-079).
    await syncAssignments(await (await import('../workflow/store.js')).systemCtx(agency.id)).catch((e: Error) => console.error('Training assignments could not be updated', agency.id, e));
    // A contract is coming to its end or to the last day to give notice: its owner hears at each lead time (WORK-331).
    const ends = await query<{ id: string; name: string; owner_id: string; day: string }>(
      `select id, name, owner_id, to_char(end_date - coalesce(notice_days, 0)::int, 'YYYY-MM-DD') as day from o_agency_contract where agency_id = $1 and deleted_at is null and end_date is not null and end_date - coalesce(notice_days, 0)::int between $2::date and $3::date`, [agency.id, today, addDays(today, maxLead)]);
    for (const k of ends) {
      const left = daysBetween(today, k.day);
      const step = [...lead].sort((a, b) => a - b).find((d) => left <= d);
      if (step === undefined || !(await once(agency.id, 'contract', k.id, `${k.day}:${step}`))) continue;
      await tell(agency.id, k.owner_id, `Contract needs a decision in ${count(left, 'day')}: ${k.name}`, `Last day to act ${usDay(k.day)}.`, `/o/agency_contract/${k.id}`); sent += 1;
    }
    if (getObject('task')) {
      const follow = await query<Record<string, unknown>>(`select e.id, e.number, e.owner_id, e.created_by, e.follow_up_date, p.name as payer from o_payer_enrollment e left join o_payer p on p.id = e.payer_id where e.agency_id = $1 and e.deleted_at is null and e.follow_up_date is not null and e.follow_up_date <= $2 and e.status in ('not_started', 'submitted', 'in_process')`, [agency.id, addDays(today, 3)]);
      for (const e of follow) {
        const due = dayOf(e.follow_up_date)!;
        if (!(await once(agency.id, 'enrollment', String(e.id), due))) continue;
        const owner = (e.owner_id ?? e.created_by) as string | null;
        if (!owner) continue;
        const at = now();
        const [task] = await query<{ id: string }>(`insert into o_task (agency_id, owner_id, subject, type, status, priority, due_date, assignee_id, source, source_key, created_at, updated_at) values ($1,$2,$3,'follow_up','open','normal',$4,$2,'Staff',$5,$6,$6) returning id`,
          [agency.id, owner, `Follow up on payer enrollment ${String(e.number ?? '')}${e.payer ? ` with ${String(e.payer)}` : ''}`, due, `payer_enrollment:${String(e.id)}`, at]);
        if (task) await query(`update o_payer_enrollment set follow_up_task_id = $2 where id = $1`, [e.id, task.id]);
        sent += 1;
      }
    }
  });
  return sent;
}

export { addMonths };

// ---------- Settings ----------

/** Which setting keys a change clears the confirmation of. The weekly supervision figures are confirmed as one item. */
const CONFIRMATION_KEYS: Record<string, string> = { minSupervisionHoursPerWeek: 'supervisionHours', maxWorkHoursPerWeek: 'supervisionHours', supervisionRules: 'supervisionHours' };

/** Saves a change to the workforce settings. A changed value is no longer confirmed: the new figure has not been checked against a source. */
export async function changeSettings(ctx: Ctx, body: Partial<WorkforceSettings> & { confirm?: { key: string; source: string } }) {
  if (!ctx.can('workforce.manage') && !ctx.can('credentialing.manage') && !ctx.can('training.manage')) throw forbidden();
  const { confirm, ...patch } = body;
  const current = await loadWorkforceSettings(ctx.agency.id);
  const confirmations = { ...current.confirmations };
  for (const key of Object.keys(patch)) { delete confirmations[key]; const group = CONFIRMATION_KEYS[key]; if (group) delete confirmations[group]; }
  if (confirm) {
    if (!(confirm.key in CONFIRMABLE)) throw forbidden('That setting can’t be confirmed.');
    confirmations[confirm.key] = { by: ctx.user.id, byName: ctx.user.name, at: now().toISOString(), source: confirm.source.trim() };
  }
  await saveWorkforceSettings(ctx.agency.id, { ...patch, confirmations });
  if (patch.requiredByType) invalidateAgencySetup(ctx.agency.id);
  await audit({ agencyId: ctx.agency.id, userId: ctx.user.id, userName: ctx.user.name, action: 'workforce.settings_changed', object: 'staff_profile', recordId: null, recordLabel: 'Staff settings', summary: confirm ? `Confirmed ${CONFIRMABLE[confirm.key]}` : `Changed ${settingWords(Object.keys(patch))}` });
  return { ok: true };
}
