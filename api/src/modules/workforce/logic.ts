import { count } from '../../lib/words.js';
// Workforce rules that need no database: credential expiry, the credential gate, training requirement
// and matrix status, the training gate, supervision hour totals and exclusion-list matching.
// Dates are "YYYY-MM-DD" strings so results never shift with time zones.

export const DEFAULT_LEAD_DAYS = [90, 60, 30];

const toMs = (day: string) => Date.parse(`${day.slice(0, 10)}T00:00:00Z`);
/** A date as staff read it (Dec 12, 2026), for messages. The day itself, with no time zone shift. */
export const readableDay = (day: string) => new Date(`${day.slice(0, 10)}T12:00:00Z`).toLocaleDateString('en-US', { timeZone: 'UTC', month: 'short', day: 'numeric', year: 'numeric' });
export const daysBetween = (from: string, to: string) => Math.round((toMs(to) - toMs(from)) / 86_400_000);
export function addDays(day: string, days: number): string {
  const d = new Date(toMs(day));
  d.setUTCDate(d.getUTCDate() + days);
  return d.toISOString().slice(0, 10);
}
export function addMonths(day: string, months: number): string {
  const d = new Date(toMs(day));
  const dom = d.getUTCDate();
  d.setUTCDate(1);
  d.setUTCMonth(d.getUTCMonth() + months);
  const last = new Date(Date.UTC(d.getUTCFullYear(), d.getUTCMonth() + 1, 0)).getUTCDate();
  d.setUTCDate(Math.min(dom, last));
  return d.toISOString().slice(0, 10);
}
/** Monday of the week a date falls in. */
export function weekStart(day: string): string {
  const dow = new Date(toMs(day)).getUTCDay();
  return addDays(day, dow === 0 ? -6 : 1 - dow);
}
export const dayOf = (value: unknown): string | null => {
  if (!value) return null;
  if (value instanceof Date) return value.toISOString().slice(0, 10);
  const s = String(value);
  return /^\d{4}-\d{2}-\d{2}/.test(s) ? s.slice(0, 10) : null;
};

// ---------- Credential expiry ----------

export type ExpiryStatus = 'no_expiry' | 'current' | 'due_90' | 'due_60' | 'due_30' | 'expired';
export interface ExpiryResult { status: ExpiryStatus; daysLeft: number | null; label: string }

/**
 * Where a dated item stands today. The three lead times come from the agency's settings (longest first);
 * an item is "due in N days" once it is inside that window. An item expires the day after its expiry date.
 */
export function expiryStatus(expiry: string | null | undefined, today: string, leadDays: number[] = DEFAULT_LEAD_DAYS): ExpiryResult {
  if (!expiry) return { status: 'no_expiry', daysLeft: null, label: 'No expiration date' };
  const daysLeft = daysBetween(today, expiry);
  if (daysLeft < 0) return { status: 'expired', daysLeft, label: `Expired ${-daysLeft} day${daysLeft === -1 ? '' : 's'} ago` };
  const [long, mid, short] = normalizeLeadDays(leadDays);
  const label = daysLeft === 0 ? 'Expires today' : `Expires in ${daysLeft} day${daysLeft === 1 ? '' : 's'}`;
  if (daysLeft <= short) return { status: 'due_30', daysLeft, label };
  if (daysLeft <= mid) return { status: 'due_60', daysLeft, label };
  if (daysLeft <= long) return { status: 'due_90', daysLeft, label };
  return { status: 'current', daysLeft, label: 'Current' };
}

/** Three windows, longest first, whatever the agency typed. */
export function normalizeLeadDays(leadDays: number[] | null | undefined): [number, number, number] {
  const clean = [...new Set((leadDays ?? []).map((n) => Math.trunc(Number(n))).filter((n) => Number.isFinite(n) && n > 0 && n <= 730))].sort((a, b) => b - a);
  const list = clean.length ? clean : DEFAULT_LEAD_DAYS;
  // The register shows three buckets: the three longest lead times. A shorter one, such as 7 days, only adds a reminder.
  return [list[0]!, list[1] ?? list[0]!, list[Math.min(2, list.length - 1)]!];
}

/** Which reminder (if any) is owed today: the smallest lead time the item has entered and not yet been reminded for. */
export function reminderDue(expiry: string | null | undefined, today: string, leadDays: number[], alreadySent: number[]): number | null {
  if (!expiry) return null;
  const left = daysBetween(today, expiry);
  if (left < 0) return alreadySent.includes(0) ? null : 0;
  const entered = [...new Set(leadDays)].filter((d) => d > 0 && left <= d).sort((a, b) => a - b);
  const lead = entered[0];
  return lead !== undefined && !alreadySent.includes(lead) ? lead : null;
}

export interface CredentialLike {
  id?: string; type: string | null; name?: string | null; expiry_date?: string | null; essential?: boolean | null;
  license_type?: string | null; license_standing?: string | null; verification_status?: string | null; document_id?: string | null; evidence_note?: string | null;
}
export type CredentialState = ExpiryStatus | 'missing_evidence' | 'pending_verification' | 'missing_expiry' | 'not_verified' | 'missing_type' | 'missing_standing';

export interface LicenseDates { name: string; issued_on: string | null; expires_on: string | null; verified: boolean }
/** Why a license is not valid on a day, or nothing when it is: somebody verified it, and the day lies between its dates. Without an expiration date nobody can tell. */
export function licenseProblem(l: LicenseDates, on: string): string | null {
  if (!l.expires_on) return `The expiration date of ${l.name} is not on file.`;
  if (l.expires_on < on) return `${l.name} expired on ${readableDay(l.expires_on)}.`;
  if (l.issued_on && l.issued_on > on) return `${l.name} starts on ${readableDay(l.issued_on)}.`;
  return l.verified ? null : `${l.name} has not been verified.`;
}

/** The one word shown for a credential: expiry first, then whether proof is on file and checked. */
export function credentialState(cred: CredentialLike, today: string, leadDays: number[] = DEFAULT_LEAD_DAYS): { state: CredentialState; expiry: ExpiryResult } {
  const expiry = expiryStatus(cred.expiry_date, today, leadDays);
  if (expiry.status === 'expired') return { state: 'expired', expiry };
  // A license stops counting without these (license.ts), so the list says what is missing before somebody is stopped.
  const license = cred.type === 'professional_license'; if (license && !cred.expiry_date) return { state: 'missing_expiry', expiry };
  if (cred.verification_status === 'pending') return { state: 'pending_verification', expiry };
  if (cred.verification_status !== 'verified' && !cred.document_id && !cred.evidence_note) return { state: 'missing_evidence', expiry };
  if (license && cred.verification_status !== 'verified') return { state: 'not_verified', expiry };
  if (license && !['due_30', 'due_60', 'due_90'].includes(expiry.status) && !cred.license_type) return { state: 'missing_type', expiry };
  if (license && !['due_30', 'due_60', 'due_90'].includes(expiry.status) && !cred.license_standing) return { state: 'missing_standing', expiry };
  return { state: expiry.status, expiry };
}

export type CredentialRule = 'warn' | 'block_schedule' | 'block_sign' | 'block_both';
export interface GateIssue { credentialId?: string; type: string; name: string; expiredOn: string; rule: CredentialRule }
export interface GateResult { allowed: boolean; blocks: GateIssue[]; warnings: GateIssue[]; message: string | null }

/**
 * May this person be scheduled, or sign, on a date? Only credentials marked essential count. An expired
 * essential credential warns unless the agency set a rule for that credential type that blocks the action.
 */
export function evaluateCredentialGate(creds: CredentialLike[], rules: Record<string, CredentialRule | undefined>, action: 'schedule' | 'sign', onDate: string): GateResult {
  const blocks: GateIssue[] = [];
  const warnings: GateIssue[] = [];
  for (const cred of creds) {
    if (!cred.essential || !cred.expiry_date || cred.expiry_date >= onDate) continue;
    const type = cred.type ?? 'other';
    const rule = rules[type] ?? 'warn';
    const issue: GateIssue = { credentialId: cred.id, type, name: cred.name || type, expiredOn: cred.expiry_date, rule };
    const blocksThis = rule === 'block_both' || (rule === 'block_schedule' && action === 'schedule') || (rule === 'block_sign' && action === 'sign');
    (blocksThis ? blocks : warnings).push(issue);
  }
  const verb = action === 'schedule' ? 'be scheduled' : 'sign';
  const message = blocks.length
    ? `This person cannot ${verb} on this date: ${blocks.map((b) => `${b.name} expired on ${readableDay(b.expiredOn)}`).join('; ')}.`
    : warnings.length ? `Check before continuing: ${warnings.map((b) => `${b.name} expired on ${readableDay(b.expiredOn)}`).join('; ')}.` : null;
  return { allowed: blocks.length === 0, blocks, warnings, message };
}

// ---------- Training requirements ----------

export interface RequirementLike {
  id: string; course_id: string; label: string | null; roles?: string[] | null; program_id?: string | null; payer_id?: string | null;
  /** Months until it has to be done again for this requirement; empty follows the course. */ recurrence_months?: number | null; /** The proofs this requirement accepts; empty accepts any. */ proof_types?: string[] | null;
  source_type?: string | null; source_title?: string | null; source_section?: string | null; source_url?: string | null;
  source_checked_on?: string | null; source_checked_by?: string | null; source_verified_by?: string | null; source_verified_on?: string | null;
  source_changed?: boolean | null; gate_blocking?: boolean | null; gate_approved_by?: string | null; due_days?: number | null; active?: boolean | null;
}

export const REQUIRED_SOURCE_FIELDS: Array<[keyof RequirementLike, string]> = [
  ['source_type', 'where the requirement comes from (law, plan or agency policy)'], ['source_title', 'the document title'], ['source_section', 'the section or page'],
  ['source_url', 'a link or contract reference'], ['source_checked_on', 'the date it was checked'], ['source_checked_by', 'who checked it'],
];

/** What is still missing before a row may be labeled Required. */
export function missingSource(req: Partial<RequirementLike>): string[] {
  return REQUIRED_SOURCE_FIELDS.filter(([key]) => !req[key]).map(([, words]) => words);
}

/**
 * A Required row is "confirmed" only when its source is complete and a second person (not the one who
 * checked it) verified it. Until then it shows "To confirm", is treated as recommended and never blocks access.
 */
export function requirementStatus(req: Partial<RequirementLike>): 'confirmed' | 'to_confirm' | 'to_confirm_source_changed' | 'not_required' {
  if (req.label !== 'required') return 'not_required';
  if (req.source_changed) return 'to_confirm_source_changed';
  if (missingSource(req).length) return 'to_confirm';
  if (!req.source_verified_by || req.source_verified_by === req.source_checked_by) return 'to_confirm';
  return 'confirmed';
}

/** Whoever assigns a case hears that this training is missing. Only a Required row with a confirmed source counts. */
export const neededFirst = (req: Partial<RequirementLike>) => requirementStatus(req) === 'confirmed' && req.gate_blocking === true;

export const cellKey = (payerId: string, programId: string) => `${payerId}|${programId}`;
export interface PersonScope { roleKey: string; /** Every role held today, with the standard role behind a copy. */ roles?: string[]; programIds: string[]; /** Health plans the person works with, and plan and program together (training-scope.ts). */ payerIds?: string[]; cells?: string[] }
export function requirementApplies(req: Pick<RequirementLike, 'roles' | 'program_id' | 'payer_id' | 'active'>, person: PersonScope): boolean {
  if (req.active === false) return false;
  if (req.roles?.length && !(person.roles?.length ? person.roles : [person.roleKey]).some((r) => req.roles!.includes(r))) return false;
  if (req.payer_id && req.program_id) return (person.cells ?? []).includes(cellKey(req.payer_id, req.program_id));
  if (req.payer_id) return (person.payerIds ?? []).includes(req.payer_id);
  if (req.program_id && !person.programIds.includes(req.program_id)) return false;
  return true;
}

export interface CompletionLike { id?: string; course_id: string; completed_on: string; status?: string | null; expires_on?: string | null; passed?: boolean | null; created_at?: string | null; proof_type?: string | null; /** Taken before the course's last material change. */ stale?: boolean }
export type MatrixStatus = 'complete' | 'due' | 'overdue' | 'pending_verification' | 'to_confirm' | 'recommended' | 'not_required';
export interface MatrixCell { status: MatrixStatus; label: string; dueDate: string | null; completedOn: string | null; expiresOn: string | null }

export const MATRIX_LABELS: Record<MatrixStatus, string> = {
  complete: 'Complete', due: 'Due', overdue: 'Overdue', pending_verification: 'Pending verification', to_confirm: 'To confirm', recommended: 'Recommended', not_required: 'Not required',
};

/** Rows that bind: the confirmed ones, and where there are none, all of them. */
export const binding = <T extends RequirementLike>(requirements: T[]): T[] => { const sure = requirements.filter((r) => requirementStatus(r) === 'confirmed'); return sure.length ? sure : requirements; };
const earliest = (days: Array<string | null | undefined>): string | null => days.filter((d): d is string => Boolean(d)).sort()[0] ?? null;
/** When a completion runs out for one requirement: by the course or by the requirement's own cycle, whichever comes first. */
export const validUntil = (c: Pick<CompletionLike, 'completed_on' | 'expires_on'>, req?: Pick<RequirementLike, 'recurrence_months'>): string | null => earliest([c.expires_on, req ? nextDue(c.completed_on, req.recurrence_months) : null]);

/**
 * The latest completion that still counts today (passed, not rejected, not expired). With requirements, each of them needs a completion that meets its own proof and
 * cycle, so one completion serves two plans only when it meets both; the answer is the one that runs out first.
 */
export function currentCompletion(completions: CompletionLike[], courseId: string, today: string, requirements: RequirementLike[] = []): CompletionLike | null {
  const rows = binding(requirements);
  if (rows.length) {
    const met = rows.map((r) => currentCompletion(completions.filter((c) => !r.proof_types?.length || r.proof_types.includes(String(c.proof_type ?? ''))).map((c) => ({ ...c, expires_on: validUntil(c, r) })), courseId, today));
    if (met.some((c) => !c)) return null;
    return (met as CompletionLike[]).sort((a, b) => Number(b.status === 'pending_verification') - Number(a.status === 'pending_verification') || (a.expires_on ?? '9').localeCompare(b.expires_on ?? '9'))[0]!;
  }
  const usable = completions.filter((c) => c.course_id === courseId && !c.stale && c.status !== 'rejected' && c.status !== 'superseded' && c.passed !== false && (!c.expires_on || c.expires_on >= today));
  usable.sort((a, b) => (a.completed_on < b.completed_on ? 1 : -1));
  return usable[0] ?? null;
}

/** One cell of the people × courses matrix. `requirements` are the rows for this course that apply to this person. */
export function matrixCell(requirements: RequirementLike[], completions: CompletionLike[], courseId: string, dueDate: string | null, today: string): MatrixCell {
  const done = currentCompletion(completions, courseId, today, requirements);
  const base = { dueDate, completedOn: done?.completed_on ?? null, expiresOn: done?.expires_on ?? null };
  const cell = (status: MatrixStatus): MatrixCell => ({ status, label: MATRIX_LABELS[status], ...base });
  if (!requirements.length) return cell(done ? 'complete' : 'not_required');
  if (done && done.status !== 'pending_verification') return cell('complete');
  if (done) return cell('pending_verification');
  const statuses = requirements.map(requirementStatus);
  if (statuses.includes('confirmed')) return cell(dueDate && dueDate < today ? 'overdue' : 'due');
  if (statuses.some((s) => s === 'to_confirm' || s === 'to_confirm_source_changed')) return cell('to_confirm');
  return cell(requirements.some((r) => r.label === 'recommended') ? 'recommended' : 'not_required');
}

/** When a recurring course is next due after a completion. Null when the course does not repeat. */
export const nextDue = (completedOn: string, recurrenceMonths: number | null | undefined): string | null =>
  recurrenceMonths && recurrenceMonths > 0 ? addMonths(completedOn, Math.trunc(recurrenceMonths)) : null;

export interface TrainingGateResult { allowed: boolean; missing: Array<{ requirementId: string; courseId: string; reason: 'not_completed' | 'pending_verification' }>; grace: Array<{ courseId: string; until: string }> }

/**
 * Has the person finished every training that blocks access? An uploaded certificate still waiting for
 * verification opens the gate for a number of days (an agency setting; proposed default, not confirmed).
 */
export function evaluateTrainingGate(requirements: RequirementLike[], completions: CompletionLike[], person: PersonScope, today: string, pendingGraceDays: number, programId?: string | null, payerIds: string[] = []): TrainingGateResult {
  const missing: TrainingGateResult['missing'] = [];
  const grace: TrainingGateResult['grace'] = [];
  // For a case, the plans of its member count beside the person's own.
  const scope = programId ? { ...person, programIds: [...new Set([...person.programIds, programId])], payerIds: [...new Set([...(person.payerIds ?? []), ...payerIds])], cells: [...new Set([...(person.cells ?? []), ...payerIds.map((p) => cellKey(p, programId))])] } : person;
  for (const req of requirements) {
    if (!neededFirst(req)) continue;
    if (programId && req.program_id && req.program_id !== programId) continue;
    if (payerIds.length && req.payer_id && !payerIds.includes(req.payer_id)) continue;
    if (!requirementApplies(req, scope)) continue;
    const done = currentCompletion(completions, req.course_id, today, [req]);
    if (!done) { missing.push({ requirementId: req.id, courseId: req.course_id, reason: 'not_completed' }); continue; }
    if (done.status === 'pending_verification') {
      const until = addDays(dayOf(done.created_at) ?? done.completed_on, Math.max(0, pendingGraceDays));
      if (until >= today) grace.push({ courseId: req.course_id, until });
      else missing.push({ requirementId: req.id, courseId: req.course_id, reason: 'pending_verification' });
    }
  }
  return { allowed: missing.length === 0, missing, grace };
}

// ---------- Supervision hours ----------

export interface HoursEntry { date: string; category: string | null; hours: number; status?: string | null }
export interface SupervisionRule { supervisionCategories: string[]; minSupervisionHoursPerWeek: number | null; maxWorkHoursPerWeek: number | null }
export interface WeekTotal { week: string; total: number; supervision: number; byCategory: Record<string, number>; approved: boolean; notes: string[] }

/** Totals per week (Monday start), with plain notes where a week falls short of the agency's configured rule. Informational only. */
export function supervisionWeeks(entries: HoursEntry[], rule: SupervisionRule): WeekTotal[] {
  const weeks = new Map<string, WeekTotal>();
  for (const e of entries) {
    const key = weekStart(e.date);
    const w = weeks.get(key) ?? { week: key, total: 0, supervision: 0, byCategory: {}, approved: true, notes: [] };
    const hours = Number(e.hours) || 0;
    const category = e.category ?? 'other';
    w.total = round2(w.total + hours);
    w.byCategory[category] = round2((w.byCategory[category] ?? 0) + hours);
    if (rule.supervisionCategories.includes(category)) w.supervision = round2(w.supervision + hours);
    if (e.status !== 'approved') w.approved = false;
    weeks.set(key, w);
  }
  const out = [...weeks.values()].sort((a, b) => (a.week < b.week ? 1 : -1));
  for (const w of out) {
    if (rule.minSupervisionHoursPerWeek != null && w.supervision < rule.minSupervisionHoursPerWeek) w.notes.push(`Supervision recorded: ${w.supervision} of ${count(rule.minSupervisionHoursPerWeek, 'hour')}`);
    if (rule.maxWorkHoursPerWeek != null && w.total > rule.maxWorkHoursPerWeek) w.notes.push(`Total hours ${w.total} are above ${rule.maxWorkHoursPerWeek}`);
  }
  return out;
}
const round2 = (n: number) => Math.round(n * 100) / 100;

// ---------- Exclusion list (OIG LEIE) matching ----------

export function parseCsv(text: string): string[][] {
  const rows: string[][] = [];
  let row: string[] = [];
  let cell = '';
  let quoted = false;
  const src = text.replace(/^\uFEFF/, '');
  for (let i = 0; i < src.length; i++) {
    const ch = src[i]!;
    if (quoted) {
      if (ch === '"') { if (src[i + 1] === '"') { cell += '"'; i++; } else quoted = false; } else cell += ch;
    } else if (ch === '"') quoted = true;
    else if (ch === ',') { row.push(cell); cell = ''; }
    else if (ch === '\n' || ch === '\r') {
      if (ch === '\r' && src[i + 1] === '\n') i++;
      row.push(cell); cell = '';
      if (row.some((c) => c.trim() !== '')) rows.push(row);
      row = [];
    } else cell += ch;
  }
  row.push(cell);
  if (row.some((c) => c.trim() !== '')) rows.push(row);
  return rows;
}

export interface LeieRow { lastName: string; firstName: string; middleName: string; business: string; npi: string; dob: string; exclType: string; exclDate: string; state: string }

/** Reads the public OIG "List of Excluded Individuals/Entities" file by its column names. */
export function parseLeie(text: string): LeieRow[] {
  const rows = parseCsv(text);
  const header = (rows[0] ?? []).map((h) => h.trim().toUpperCase());
  const col = (name: string) => header.indexOf(name);
  const idx = { last: col('LASTNAME'), first: col('FIRSTNAME'), mid: col('MIDNAME'), bus: col('BUSNAME'), npi: col('NPI'), dob: col('DOB'), type: col('EXCLTYPE'), date: col('EXCLDATE'), state: col('STATE') };
  if (idx.last < 0 || idx.first < 0) throw new Error('This file does not look like the OIG exclusion list. It needs LASTNAME and FIRSTNAME columns.');
  const at = (r: string[], i: number) => (i >= 0 ? (r[i] ?? '').trim() : '');
  return rows.slice(1).map((r) => ({ lastName: at(r, idx.last), firstName: at(r, idx.first), middleName: at(r, idx.mid), business: at(r, idx.bus), npi: at(r, idx.npi), dob: at(r, idx.dob), exclType: at(r, idx.type), exclDate: at(r, idx.date), state: at(r, idx.state) }));
}

const norm = (s: string) => s.toUpperCase().replace(/[^A-Z]/g, '');
export function splitName(name: string): { first: string; last: string } {
  const clean = name.replace(/\b(ZZTEST)\b/gi, ' ').replace(/,\s*(LCSW|LMFT|RN|MD|PHD|MSW|CHW|LPCC|AMFT|ASW)\b.*$/i, '').trim();
  if (clean.includes(',')) { const [last, first] = clean.split(','); return { first: norm((first ?? '').trim().split(/\s+/)[0] ?? ''), last: norm(last ?? '') }; }
  const parts = clean.split(/\s+/).filter(Boolean);
  return { first: norm(parts[0] ?? ''), last: norm(parts[parts.length - 1] ?? '') };
}

export interface StaffForMatch { userId: string; name: string; legalName?: string | null; npi?: string | null }
export interface LeieMatch { userId: string; basis: 'npi' | 'name'; row: LeieRow }

/** Possible matches only. A person always reviews each one; a name match alone never proves it is the same person. */
export function matchLeie(rows: LeieRow[], staff: StaffForMatch[]): LeieMatch[] {
  const byNpi = new Map<string, LeieRow[]>();
  const byName = new Map<string, LeieRow[]>();
  for (const row of rows) {
    if (/^\d{10}$/.test(row.npi) && row.npi !== '0000000000') byNpi.set(row.npi, [...(byNpi.get(row.npi) ?? []), row]);
    if (row.lastName && row.firstName) { const key = `${norm(row.lastName)}|${norm(row.firstName)}`; byName.set(key, [...(byName.get(key) ?? []), row]); }
  }
  const out: LeieMatch[] = [];
  for (const person of staff) {
    const seen = new Set<LeieRow>();
    if (person.npi) for (const row of byNpi.get(person.npi) ?? []) { seen.add(row); out.push({ userId: person.userId, basis: 'npi', row }); }
    for (const candidate of [person.legalName, person.name]) {
      if (!candidate) continue;
      const { first, last } = splitName(candidate);
      if (!first || !last) continue;
      for (const row of byName.get(`${last}|${first}`) ?? []) { if (seen.has(row)) continue; seen.add(row); out.push({ userId: person.userId, basis: 'name', row }); }
    }
  }
  return out;
}

// ---------- Org chart ----------

export interface OrgPerson { userId: string; supervisorId: string | null }
export interface OrgNode<T extends OrgPerson> { person: T; reports: Array<OrgNode<T>> }

/** A tree from supervisor links. People whose supervisor is missing, inactive or part of a loop become top-level. */
export function buildOrgTree<T extends OrgPerson>(people: T[]): Array<OrgNode<T>> {
  const nodes = new Map(people.map((p) => [p.userId, { person: p, reports: [] as Array<OrgNode<T>> }]));
  const reachesSelf = (start: string) => {
    const seen = new Set<string>([start]);
    let cur = nodes.get(start)?.person.supervisorId ?? null;
    while (cur && nodes.has(cur)) { if (seen.has(cur)) return true; seen.add(cur); cur = nodes.get(cur)!.person.supervisorId; }
    return false;
  };
  const roots: Array<OrgNode<T>> = [];
  for (const node of nodes.values()) {
    const sup = node.person.supervisorId;
    if (sup && sup !== node.person.userId && nodes.has(sup) && !reachesSelf(node.person.userId)) nodes.get(sup)!.reports.push(node);
    else roots.push(node);
  }
  return roots;
}
