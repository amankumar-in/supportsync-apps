// Grant rules with no database: status moves, budget arithmetic, the close-out test and the
// possible-duplicate-funding decision. Nothing here guesses a funder's terms: a person types them.

export const GRANT_STATUSES = ['draft', 'active', 'closing', 'closed', 'declined', 'withdrawn'] as const;
export type GrantStatus = (typeof GRANT_STATUSES)[number];

const MOVES: Record<GrantStatus, GrantStatus[]> = {
  draft: ['active', 'declined', 'withdrawn'],
  active: ['closing', 'withdrawn'],
  closing: ['closed', 'active'],
  closed: [],
  declined: ['draft'],
  withdrawn: ['draft'],
};
export const canMove = (from: GrantStatus, to: GrantStatus): boolean => MOVES[from]?.includes(to) ?? false;
export const nextStatuses = (from: GrantStatus): GrantStatus[] => MOVES[from] ?? [];

/** An active grant whose period has ended moves to "closing": new services stop counting, open deliverables stay open. */
export const shouldStartClosing = (status: string, periodEnd: string | null | undefined, today: string): boolean =>
  status === 'active' && typeof periodEnd === 'string' && periodEnd.slice(0, 10) < today;

/** New services are tagged to a grant only while it is active and the service date is inside the grant period. */
export function acceptsAllocation(grant: { status: string; period_start?: string | null; period_end?: string | null }, serviceDate: string | null | undefined): { ok: true } | { ok: false; reason: string } {
  if (grant.status !== 'active') return { ok: false, reason: grant.status === 'draft' ? 'This grant is a draft. Activate it before linking services.' : 'This grant can’t take new services.' };
  const day = serviceDate?.slice(0, 10);
  if (day && grant.period_start && day < grant.period_start.slice(0, 10)) return { ok: false, reason: 'The date of service is before the grant period starts.' };
  if (day && grant.period_end && day > grant.period_end.slice(0, 10)) return { ok: false, reason: 'The date of service is after the grant period ends.' };
  return { ok: true };
}

export interface CloseOutInput { deliverables: Array<{ status: string; waived_reason?: string | null }>; openReviewFlags: number; /** Reports already sent that still need corrected figures. */ reportsToCorrect?: number }
/** A grant closes only when every deliverable is complete or waived with a reason and no "review" flag is open. */
export function closeOutProblems(input: CloseOutInput): string[] {
  const problems: string[] = [];
  const open = input.deliverables.filter((d) => d.status !== 'completed' && !(d.status === 'waived' && d.waived_reason?.trim())).length;
  if (open) problems.push(`${open} open deliverable${open === 1 ? '' : 's'}. Complete or waive ${open === 1 ? 'it' : 'each one'}.`);
  if (input.openReviewFlags) problems.push(`${input.openReviewFlags} duplicate funding flag${input.openReviewFlags === 1 ? '' : 's'} pending review.`);
  if (input.reportsToCorrect) problems.push(`${input.reportsToCorrect} report${input.reportsToCorrect === 1 ? '' : 's'} to the funder to correct.`);
  return problems;
}

// ----- Budget -----

export interface BudgetLineInput { id: string; code?: string | null; name: string; budgeted: number | string | null }
export interface ExpenseInput { budget_line_id: string | null; amount: number | string | null }
export interface BudgetLineSummary { id: string; code: string | null; name: string; budgeted: number; actual: number; remaining: number; percent: number | null; over: boolean; alert: boolean }
export interface BudgetSummary { lines: BudgetLineSummary[]; unassigned: number; budgeted: number; actual: number; remaining: number; percent: number | null; alert: boolean }

const cents = (value: number | string | null | undefined): number => Math.round(Number(value ?? 0) * 100) || 0;
const money = (c: number) => c / 100;
const percentOf = (actual: number, budget: number): number | null => (budget > 0 ? Math.round((actual / budget) * 1000) / 10 : null);

/** Budget, actual, remaining and percent used per line and in total. Sums are done in whole cents. */
export function budgetSummary(lines: BudgetLineInput[], expenses: ExpenseInput[], alertPercent: number | null): BudgetSummary {
  const spent = new Map<string, number>();
  let unassigned = 0;
  for (const e of expenses) {
    if (e.budget_line_id && lines.some((l) => l.id === e.budget_line_id)) spent.set(e.budget_line_id, (spent.get(e.budget_line_id) ?? 0) + cents(e.amount));
    else unassigned += cents(e.amount);
  }
  const hit = (percent: number | null) => alertPercent !== null && percent !== null && percent >= alertPercent;
  const out = lines.map((l) => {
    const budgeted = cents(l.budgeted);
    const actual = spent.get(l.id) ?? 0;
    const percent = percentOf(actual, budgeted);
    return { id: l.id, code: l.code ?? null, name: l.name, budgeted: money(budgeted), actual: money(actual), remaining: money(budgeted - actual), percent, over: actual > budgeted, alert: hit(percent) };
  });
  const budgeted = lines.reduce((sum, l) => sum + cents(l.budgeted), 0);
  const actual = [...spent.values()].reduce((a, b) => a + b, 0) + unassigned;
  const percent = percentOf(actual, budgeted);
  return { lines: out, unassigned: money(unassigned), budgeted: money(budgeted), actual: money(actual), remaining: money(budgeted - actual), percent, alert: hit(percent) };
}

// ----- Spending import -----

export interface ExpenseCsvRow { row: number; code: string; date: string; amount: number; description: string; period: string; budget_line_id: string | null; problem: string | null }

export function parseCsv(text: string): string[][] {
  const rows: string[][] = [];
  let cell = ''; let row: string[] = []; let quoted = false;
  const src = text.replace(/^\uFEFF/, '');
  for (let i = 0; i < src.length; i++) {
    const ch = src[i]!;
    if (quoted) {
      if (ch === '"' && src[i + 1] === '"') { cell += '"'; i++; } else if (ch === '"') quoted = false; else cell += ch;
    } else if (ch === '"') quoted = true;
    else if (ch === ',') { row.push(cell); cell = ''; }
    else if (ch === '\n' || ch === '\r') { if (ch === '\r' && src[i + 1] === '\n') i++; row.push(cell); cell = ''; if (row.some((c) => c.trim())) rows.push(row); row = []; }
    else cell += ch;
  }
  row.push(cell);
  if (row.some((c) => c.trim())) rows.push(row);
  return rows;
}

const usDate = (value: string): string | null => {
  const v = value.trim();
  if (/^\d{4}-\d{2}-\d{2}$/.test(v)) return Number.isNaN(Date.parse(`${v}T00:00:00Z`)) ? null : v;
  const m = /^(\d{1,2})\/(\d{1,2})\/(\d{4})$/.exec(v);
  if (!m) return null;
  const iso = `${m[3]}-${m[1]!.padStart(2, '0')}-${m[2]!.padStart(2, '0')}`;
  return Number.isNaN(Date.parse(`${iso}T00:00:00Z`)) ? null : iso;
};

/**
 * Reads a spending file with the columns: budget line code, date, amount, description, period.
 * A row whose code matches no budget line is rejected, never guessed onto another line.
 */
export function readExpenseCsv(text: string, lines: Array<{ id: string; code?: string | null }>): { rows: ExpenseCsvRow[]; problem: string | null } {
  const table = parseCsv(text);
  if (!table.length) return { rows: [], problem: 'The file is empty.' };
  const header = table[0]!.map((h) => h.trim().toLowerCase());
  const col = (...names: string[]) => header.findIndex((h) => names.includes(h));
  const iCode = col('budget line code', 'code', 'budget line', 'line code');
  const iDate = col('date', 'spent on');
  const iAmount = col('amount');
  const iDesc = col('description', 'memo', 'details');
  const iPeriod = col('period');
  if (iCode < 0 || iDate < 0 || iAmount < 0) return { rows: [], problem: 'The first row must name the columns: Budget line code, Date, Amount (Description and Period are optional).' };
  const byCode = new Map(lines.filter((l) => l.code).map((l) => [String(l.code).trim().toLowerCase(), l.id]));
  const rows = table.slice(1).map((cells, index): ExpenseCsvRow => {
    const code = (cells[iCode] ?? '').trim();
    const date = usDate(cells[iDate] ?? '');
    const amount = Number((cells[iAmount] ?? '').replace(/[$,\s]/g, ''));
    const budget_line_id = byCode.get(code.toLowerCase()) ?? null;
    const problem = !code ? 'No budget line code.' : !budget_line_id ? `No budget line has the code "${code}".` : !date ? 'Date must be MM/DD/YYYY.' : !Number.isFinite(amount) || (cells[iAmount] ?? '').trim() === '' ? 'Amount must be a number.' : null;
    return { row: index + 2, code, date: date ?? (cells[iDate] ?? '').trim(), amount: Number.isFinite(amount) ? amount : 0, description: iDesc >= 0 ? (cells[iDesc] ?? '').trim() : '', period: iPeriod >= 0 ? (cells[iPeriod] ?? '').trim() : '', budget_line_id, problem };
  });
  return { rows, problem: null };
}

// ----- Possible duplicate funding -----

export const DUPLICATE_FUNDING_MESSAGE = 'Possible duplicate funding. Please review.';
/** What two people can decide about a service that a plan and a grant share (BILL-262). */
export const FLAG_RESOLUTIONS = ['reporting_only', 'remove_from_grant', 'claim_voided', 'exception'] as const;
export const RESOLUTION_WORDS: Record<(typeof FLAG_RESOLUTIONS)[number], string> = { reporting_only: 'Counted for reporting only', remove_from_grant: 'Taken off the grant', claim_voided: 'Claim voided', exception: 'Approved exception' };
export type FlagResolution = (typeof FLAG_RESOLUTIONS)[number];
export type FlagLevel = 'none' | 'watch' | 'review';

export interface DuplicateFundingInput {
  /** Number of another charge for the same member, day and service that a health plan pays for. */ twin?: string | null;
  /** "counts_toward" = reported to the funder in totals; "charged_to" = the cost is charged to the grant. */
  allocationKind: 'counts_toward' | 'charged_to';
  allocationRemoved?: boolean;
  /** The recorded grant terms let services a payer paid for count toward outcome totals (with the clause on file). */
  grantAllowsPayerOverlap?: boolean;
  /** The charge was voided. */
  serviceVoided?: boolean;
  /** The charge names a payer (a health plan pays for it). */
  hasPayer: boolean;
  /** The claim or invoice the charge sits on, if any. */
  claim?: { status?: string | null; voided_at?: string | null } | null;
  /** The plan paid after a report that told the funder about this service went out. */
  paidAfterReport?: { report: string; sentOn: string; paidOn: string } | null;
}

export const claimIsVoid = (claim: NonNullable<DuplicateFundingInput['claim']>) => Boolean(claim.voided_at) || ['void', 'voided', 'cancelled'].includes(String(claim.status ?? ''));

/**
 * Decides whether a service linked to a grant needs a person to look at it. It only ever asks for a review:
 * it never changes a claim, an allocation or a figure, and never decides that anything is wrong.
 *  - "review": the same service is on a claim or invoice that is not voided, and is also linked to the grant.
 *  - "watch": a payer is named on the service but no claim exists yet.
 *    The same for a weaker match: another charge for the same member, day and service that the plan pays for. It never becomes more than a watch.
 *  - "none": nothing overlaps, or the grant's recorded terms allow a paid service to count toward totals
 *    (a service whose cost is charged to the grant is still flagged).
 */
export function duplicateFundingDecision(input: DuplicateFundingInput): { level: FlagLevel; reason: string } {
  if (input.allocationRemoved) return { level: 'none', reason: 'The service is no longer linked to the grant.' };
  if (input.serviceVoided) return { level: 'none', reason: 'The service was voided.' };
  if (input.allocationKind === 'counts_toward' && input.grantAllowsPayerOverlap) return { level: 'none', reason: 'The grant terms allow payer overlap.' };
  const billed = input.claim && !claimIsVoid(input.claim);
  if (billed && input.paidAfterReport) return { level: 'review', reason: `The health plan paid for this service on ${usText(input.paidAfterReport.paidOn)}, after the report “${input.paidAfterReport.report}” went to the funder on ${usText(input.paidAfterReport.sentOn)}.` };
  if (billed) return { level: 'review', reason: 'This service is on a payer claim and linked to this grant.' };
  if (input.hasPayer) return { level: 'watch', reason: 'This service has a payer and is linked to this grant. No claim yet.' };
  if (input.twin) return { level: 'watch', reason: `The same member has another charge for this service on the same day (${input.twin}), and the health plan pays for that one.` };
  return { level: 'none', reason: 'No payer or claim on this service.' };
}

const usText = (iso: string) => `${iso.slice(5, 7)}/${iso.slice(8, 10)}/${iso.slice(0, 4)}`;

/** What proposing an outcome needs. Returns the field and the plain reason it cannot be saved, or null. */
export function resolutionProblem(input: { resolution: string; note?: string | null; counsel?: string | null; hasClaim?: boolean }): { field: string; message: string } | null {
  if (!(FLAG_RESOLUTIONS as readonly string[]).includes(input.resolution)) return { field: 'resolution', message: 'Outcome is required.' };
  if (input.resolution === 'claim_voided' && !input.hasClaim) return { field: 'resolution', message: 'No claim was made for this service, so there is none to void.' };
  if (input.resolution === 'exception' && !input.counsel?.trim()) return { field: 'counsel', message: 'Counsel reference is required.' };
  if (!input.note?.trim()) return { field: 'note', message: 'Reason is required.' };
  return null;
}

// ----- Deliverables -----

export function nextDueDate(due: string, recurrence: string | null | undefined): string | null {
  const months = recurrence === 'monthly' ? 1 : recurrence === 'quarterly' ? 3 : recurrence === 'twice_yearly' ? 6 : recurrence === 'yearly' ? 12 : 0;
  if (!months) return null;
  const d = new Date(`${due.slice(0, 10)}T00:00:00Z`);
  const day = d.getUTCDate();
  d.setUTCDate(1);
  d.setUTCMonth(d.getUTCMonth() + months);
  const last = new Date(Date.UTC(d.getUTCFullYear(), d.getUTCMonth() + 1, 0)).getUTCDate();
  d.setUTCDate(Math.min(day, last));
  return d.toISOString().slice(0, 10);
}

export const daysUntil = (date: string | null | undefined, today: string): number | null =>
  date ? Math.round((Date.parse(`${date.slice(0, 10)}T00:00:00Z`) - Date.parse(`${today}T00:00:00Z`)) / 86_400_000) : null;

// ----- Settings -----

export interface FundingSettings {
  /** Percent of a budget line used at which the grant shows an alert. Research default, not confirmed by the agency. */
  budgetAlertPercent: number | null; budgetAlertConfirmed: boolean;
  /** Days before a deliverable is due when its owner is reminded. Research default, not confirmed by the agency. */
  reminderDays: number[]; reminderDaysConfirmed: boolean;
}
export const DEFAULT_FUNDING_SETTINGS: FundingSettings = { budgetAlertPercent: 90, budgetAlertConfirmed: false, reminderDays: [30, 14, 7, 1], reminderDaysConfirmed: false };
export function fundingSettings(agencySettings: Record<string, unknown> | null | undefined): FundingSettings {
  const saved = (agencySettings?.funding ?? {}) as Partial<FundingSettings>;
  return { ...DEFAULT_FUNDING_SETTINGS, ...saved, reminderDays: Array.isArray(saved.reminderDays) ? saved.reminderDays.filter((n) => Number.isInteger(n) && n >= 0).sort((a, b) => b - a) : DEFAULT_FUNDING_SETTINGS.reminderDays };
}
