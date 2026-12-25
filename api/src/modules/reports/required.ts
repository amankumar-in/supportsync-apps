// Required reports: what the agency must send to a plan, the state or the federal government, when, and where each stands. Plan files and the
// yearly breach list stay in their own screens and only show here; reports the agency writes are prepared here. The app counts the figures from
// signed records. The AI writes text around them and never a number. Precedent: a compliance calendar (Workiva), gaps listed first.
import { ableTo, holdersOf } from '../../platform/by-role.js';
import { z } from 'zod';
import { query } from '../../db/client.js';
import { addDays, agencyToday, dayIn } from '../../lib/agency-date.js';
import { now } from '../../lib/clock.js';
import { mayStill, type Ctx } from '../../lib/context.js';
import { badRequest, conflict, forbidden, notFound } from '../../lib/errors.js';
import { count } from '../../lib/words.js';
import { defineAction, fieldError } from '../../platform/actions.js';
import { audit } from '../../platform/audit.js';
import { registerDdl } from '../../platform/ddl.js';
import { closeTask, createTask, notify } from '../clinical/common.js';
import { lastBusinessDay } from '../exchange/calendar.js';
import { rowsToFixSql } from '../exchange/keys.js';
import { isBusinessDay, type BusinessCalendar } from '../workflow/calendar.js';
import { agencySetup } from '../workflow/store.js';
import { checkInput, checkWords, failedChecks, layoutInput, reportFile, ruleProblem, type Check, type Layout } from './required-file.js';
import { registerSetupItem, recordSetupChange } from '../../platform/setup-history.js';
import { FIGURES, figureRows, figuresFor, gapsFor, type FigureSet } from './required-figures.js';

type Row = Record<string, any>;
registerDdl(
  `create table if not exists required_report (
     id uuid primary key default gen_random_uuid(), agency_id uuid not null references agency(id) on delete cascade, name text not null, goes_to text not null, payer_id uuid, figures text, every text not null, due jsonb not null, confirmed boolean not null default false, source text,
     sections jsonb not null, owner_id text, starts_on date not null, active boolean not null default true, format_note text, format_by text, format_at timestamptz, created_by text not null, created_at timestamptz not null, updated_at timestamptz not null)`,
  `create table if not exists required_report_period (
     id uuid primary key default gen_random_uuid(), agency_id uuid not null references agency(id) on delete cascade, report_id uuid not null references required_report(id) on delete cascade, period_start date not null, period_end date not null, due_on date not null, status text not null default 'open',
     texts jsonb not null default '{}', frozen jsonb, asked_by text, asked_by_name text, asked_at timestamptz, decided_by text, decided_by_name text, decided_at timestamptz, return_note text, sent_on date, sent_how text, sent_proof text, sent_by_name text, updated_at timestamptz not null, unique (report_id, period_start))`,
  `alter table required_report_period add column if not exists sent_proof_id uuid`,
  `alter table required_report add column if not exists edition text`,
  `alter table required_report add column if not exists checks jsonb not null default '[]'`,
  `alter table required_report add column if not exists layout jsonb`,
  `create index if not exists required_report_period_agency on required_report_period (agency_id, due_on)`,
);

export const EVERY = ['month', 'quarter', 'year', 'once'] as const; const DUE = ['last_business_day', 'last_business_day_next_month', 'days_after', 'date'] as const;
/** `from` and `to`: what a report that is written once covers. */
interface DueRule { kind: (typeof DUE)[number]; days?: number | null; date?: string | null; from?: string | null; to?: string | null } export interface Section { key: string; label: string; ai?: 'figures' | 'words' }
interface Report { id: string; name: string; goes_to: string; payer_id: string | null; figures: string | null; every: (typeof EVERY)[number]; due: DueRule; confirmed: boolean; source: string | null; edition: string | null; sections: Section[]; owner_id: string | null; owner: string | null; starts_on: string; active: boolean; format_note: string | null; format_by: string | null; /** What the figures must pass, and the file it is submitted in. */ checks: Check[]; layout: Layout | null }
const see = (ctx: Ctx) => { if (!mayStill(ctx, 'reports.view')) throw forbidden(); }; const EDIT = ['reports.build']; const mayApprove = (ctx: Ctx) => mayStill(ctx, 'reports.approve');

// ---------- Periods and dates ----------

const iso = (y: number, m: number, d: number) => new Date(Date.UTC(y, m, d)).toISOString().slice(0, 10);
export function periodOf(every: Report['every'], on: string, starts: string): { start: string; end: string } { const y = Number(on.slice(0, 4)); const m = Number(on.slice(5, 7)) - 1; if (every === 'month') return { start: iso(y, m, 1), end: iso(y, m + 1, 0) }; if (every === 'quarter') { const q = Math.floor(m / 3) * 3; return { start: iso(y, q, 1), end: iso(y, q + 3, 0) }; } if (every === 'year') return { start: iso(y, 0, 1), end: iso(y, 12, 0) }; return { start: starts, end: starts }; }
/** A last business day that is one of the agency's holidays moves to the working day before it. */
export function dueOf(rule: DueRule, end: string, calendar?: BusinessCalendar): string {
  const y = Number(end.slice(0, 4)); const m = Number(end.slice(5, 7)) - 1;
  const last = (year: number, month: number) => { let on = lastBusinessDay(year, month); if (calendar) for (let i = 0; i < 10 && !isBusinessDay(on, calendar); i += 1) on = addDays(on, -1); return on; };
  if (rule.kind === 'last_business_day') return last(y, m); if (rule.kind === 'last_business_day_next_month') return last(m === 11 ? y + 1 : y, (m + 1) % 12);
  if (rule.kind === 'date') return rule.date ?? end; return addDays(end, rule.days ?? 0);
}
export const periodsUntil = (r: Pick<Report, 'every' | 'starts_on'> & { due?: DueRule }, today: string): Array<{ start: string; end: string }> => { if (r.every === 'once') return [{ start: r.due?.from ?? r.starts_on, end: r.due?.to ?? r.due?.from ?? r.starts_on }]; const out = []; let p = periodOf(r.every, r.starts_on, r.starts_on); for (let i = 0; i < 200 && p.start <= today; i += 1) { out.push(p); p = periodOf(r.every, addDays(p.end, 1), r.starts_on); } return out; };
const M = ['Jan', 'Feb', 'Mar', 'Apr', 'May', 'Jun', 'Jul', 'Aug', 'Sep', 'Oct', 'Nov', 'Dec'];
export function periodName(start: string, end: string): string { const a = Number(start.slice(5, 7)) - 1; const b = Number(end.slice(5, 7)) - 1; const y = end.slice(0, 4); const on = (x: string) => `${M[Number(x.slice(5, 7)) - 1]} ${Number(x.slice(8, 10))}, ${x.slice(0, 4)}`;
  if (start !== end && (start.slice(0, 4) !== y || !start.endsWith('-01') || !addDays(end, 1).endsWith('-01'))) return `${on(start)} to ${on(end)}`;
  return start === end ? '' : a === b ? `${M[a]} ${y}` : a === 0 && b === 11 ? y : `${M[a]} to ${M[b]} ${y}`; }

const REPORT = `select r.id, r.name, r.goes_to, r.payer_id, r.figures, r.every, r.due, r.confirmed, r.source, r.edition, r.sections, r.owner_id, u.name as owner, to_char(r.starts_on, 'YYYY-MM-DD') as starts_on, r.active, r.format_note, r.format_by, r.checks, r.layout from required_report r left join "user" u on u.id = r.owner_id`;
const PERIOD = `select p.id, p.report_id, to_char(p.period_start, 'YYYY-MM-DD') as period_start, to_char(p.period_end, 'YYYY-MM-DD') as period_end, to_char(p.due_on, 'YYYY-MM-DD') as due_on, p.status, p.texts, p.frozen, p.asked_by, p.asked_by_name, p.asked_at, p.decided_by_name, p.decided_at, p.return_note, to_char(p.sent_on, 'YYYY-MM-DD') as sent_on, p.sent_how, p.sent_proof, p.sent_proof_id, p.sent_by_name from required_report_period p`;
const reports = (ctx: Ctx) => query<Report>(`${REPORT} where r.agency_id = $1 order by r.name`, [ctx.agency.id]);
/** Every period that has begun has its row; a due date that nobody worked on follows a changed rule. */
async function ensurePeriods(ctx: Ctx, list: Report[]): Promise<void> {
  const today = agencyToday(ctx); const { calendar } = await agencySetup(ctx.agency.id); for (const r of list) if (r.active) for (const p of periodsUntil(r, today)) await query(`insert into required_report_period (agency_id, report_id, period_start, period_end, due_on, updated_at) values ($1,$2,$3,$4,$5,$6) on conflict (report_id, period_start) do update set due_on = excluded.due_on, period_end = excluded.period_end where required_report_period.status = 'open' and (required_report_period.due_on, required_report_period.period_end) is distinct from (excluded.due_on, excluded.period_end)`, [ctx.agency.id, r.id, p.start, p.end, dueOf(r.due, p.end, calendar), now()]);
}

// ---------- The list ----------

export interface Line { key: string; name: string; goes_to: string; period: string; due: string; /** The first day of the plan's window, where there is one. */ due_from?: string | null; sent_on: string | null; confirmed: boolean; own_date: boolean; status: { text: string; tone: 'warn' | 'info' | 'plain' | 'done' }; owner: string | null; path: string; state: 'due' | 'sent' }
const FILE_NAME: Record<string, string> = { ECM_RTF: 'ECM Return Transmission File', OUTREACH: 'Initial Outreach Tracker', CS_RTF: 'Community Supports Return Transmission File' };
async function fileLines(ctx: Ctx, today: string): Promise<Line[]> {
  if (!ctx.can('exchange_file.view')) return []; const { calendar, reportingOwner } = await import('../../routes/exchange.js'); const owner = await reportingOwner(ctx.agency.id);
  const items = ((await calendar(ctx, today)) as Row[]).filter((i) => i.direction === 'outbound'); const errors = new Map((await query<{ id: string; n: number; sent: string | null }>(`select f.id, ${rowsToFixSql('f')} as n, to_char(agency_day(f.agency_id, coalesce(f.delivered_at, f.generated_at, f.approved_at)), 'YYYY-MM-DD') as sent from o_exchange_file f where f.agency_id = $1 and f.id = any($2::uuid[])`, [ctx.agency.id, items.flatMap((i) => (i.file ? [i.file.id] : []))])).map((x) => [x.id, x]));
  return items.map((i) => { const f = i.file as Row | null; const bad = f ? errors.get(f.id)?.n ?? 0 : 0; const done = i.state === 'done';
    return { key: i.key, name: FILE_NAME[i.kind] ?? i.kindName, goes_to: i.payerName, period: i.periodStart ? periodName(i.periodStart, i.periodEnd) : '', due: i.due, due_from: i.windowStart ?? null, sent_on: done ? errors.get(f!.id)?.sent ?? null : null, confirmed: i.timingConfirmed, own_date: false, owner: owner?.name ?? null, state: done ? 'sent' as const : 'due' as const, path: f ? `/exchange/files/${f.id}` : `/exchange?tab=send&kind=${i.kind}&payer=${i.payerId}&from=${i.periodStart ?? ''}&to=${i.periodEnd ?? ''}`,
      status: done ? { text: f?.status === 'sent' ? 'Sent' : 'Received by the plan', tone: 'done' as const } : !f ? { text: 'Not started', tone: 'plain' as const } : bad && f.status === 'draft' ? { text: `${count(bad, 'row')} to fix`, tone: 'warn' as const } : { text: ({ draft: 'Ready to approve', awaiting_approval: 'Waiting for approval', approved: 'Approved, not sent', generated: 'Approved, not sent', rejected: 'Rejected by the plan' } as Record<string, string>)[f.status] ?? 'In progress', tone: f.status === 'rejected' ? 'warn' as const : 'info' as const } }; });
}
async function breachLines(ctx: Ctx, today: string): Promise<Line[]> {
  if (!ctx.can('compliance.manage')) return []; const { breachLog } = await import('../compliance/work.js'); const year = Number(today.slice(0, 4)); const out: Line[] = []; const [who] = await holdersOf(ctx.agency.id, ['privacy_officer', 'agency_admin']);
  for (const y of [year - 1, year]) { const due = addDays(`${y}-12-31`, 60); const all = (await breachLog(ctx, y)) as Row[]; if (!all.length) continue; const open = await query<Row>(`select 1 from o_privacy_incident t where agency_id = $1 and deleted_at is null and practice is not true and decision = 'breach' and coalesce(affected_count, 0) < 500 and category <> 'attempt_no_access' and extract(year from discovered_on) = $2 and not coalesce((select bool_or(coalesce(x->>'sent_on', '') <> '') from jsonb_array_elements(coalesce(outside_notices, '[]')) x where x->>'to' = 'hhs'), false)`, [ctx.agency.id, y]);
    const [told] = open.length ? [] : await query<{ on: string | null }>(`select max(x->>'sent_on') as on from o_privacy_incident t cross join lateral jsonb_array_elements(coalesce(t.outside_notices, '[]')) x where t.agency_id = $1 and t.deleted_at is null and t.practice is not true and t.decision = 'breach' and x->>'to' = 'hhs' and extract(year from t.discovered_on) = $2`, [ctx.agency.id, y]);
    out.push({ key: `breach:${y}`, name: 'Breaches under 500 people', goes_to: 'HHS', period: String(y), due, sent_on: told?.on?.slice(0, 10) ?? null, confirmed: true, own_date: false, owner: who?.name ?? null, state: open.length ? 'due' : 'sent', path: '/compliance?tab=reports', status: open.length ? { text: `${count(open.length, 'breach', 'breaches')} to report`, tone: 'warn' } : { text: 'Reported', tone: 'done' } }); }
  return out;
}
/** The person who prepares a report the agency added: its owner while they work here, else the person who prepares the plan files. */
async function ownerOf(ctx: Ctx, r: Report): Promise<{ id: string; name: string } | null> { const [o] = r.owner_id ? await query<{ id: string; name: string }>(`select u.id, u.name from membership m join "user" u on u.id = m.user_id where m.agency_id = $1 and m.user_id = $2 and m.status = 'active'`, [ctx.agency.id, r.owner_id]) : []; return o ?? (await import('../../routes/exchange.js')).reportingOwner(ctx.agency.id); }
/** Reports the product knows but this agency does not send yet, and what turns them on. */
async function offLines(ctx: Ctx, on: Line[]): Promise<Array<{ name: string; goes_to: string; every: string; path: string; active: boolean }>> {
  const out: Array<{ name: string; goes_to: string; every: string; path: string; active: boolean }> = [];
  if (ctx.can('exchange_file.view')) for (const p of await query<{ name: string; files: Record<string, { enabled?: boolean }> | null }>(`select p.name, x.files from o_exchange_profile x join o_payer p on p.id = x.payer_id where x.agency_id = $1 and x.deleted_at is null order by x.is_reference desc nulls last, p.name`, [ctx.agency.id])) for (const [kind, name] of Object.entries(FILE_NAME)) if (!on.some((l) => l.name === name && l.goes_to === p.name) && !out.some((l) => l.name === name && l.goes_to === p.name)) out.push({ name, goes_to: p.name, every: 'Every month', path: '/exchange/setup', active: p.files?.[kind]?.enabled === true });
  if (ctx.can('compliance.manage') && !on.some((l) => l.key.startsWith('breach:'))) out.push({ name: 'Breaches under 500 people', goes_to: 'HHS', every: 'Annually, if there was one', path: '/compliance?tab=reports', active: true }); return out;
}
const hasText = (p: Row) => Object.values((p.texts ?? {}) as Record<string, { text?: string }>).some((t) => t?.text?.trim());
export const periodStatus = (p: Row): Line['status'] => (p.status === 'sent' ? { text: 'Sent', tone: 'done' } : p.status === 'approved' ? { text: 'Approved, not sent', tone: 'info' } : p.status === 'in_review' ? { text: 'Waiting for approval', tone: 'info' } : p.return_note ? { text: 'Returned', tone: 'warn' } : hasText(p) ? { text: Object.values((p.texts ?? {}) as Record<string, { by_ai?: boolean }>).some((t) => t.by_ai) ? 'Draft prepared' : 'In progress', tone: 'info' } : { text: 'Not started', tone: 'plain' });

defineAction({
  name: 'list_required_reports', title: 'List required reports', effect: 'read', duty: true, permission: ['reports.view'], description: 'Reports the agency must send to a plan, the state or the federal government, with period, due date, status and owner.', input: z.object({}),
  run: async (ctx) => {
    see(ctx); const today = agencyToday(ctx); const own = await reports(ctx); await ensurePeriods(ctx, own); const periods = await query<Row>(`${PERIOD} where p.agency_id = $1 order by p.due_on`, [ctx.agency.id]);
    const lines: Line[] = [...(await fileLines(ctx, today)), ...(await breachLines(ctx, today)), ...periods.flatMap((p): Line[] => { const r = own.find((x) => x.id === p.report_id); if (!r || (!r.active && p.status !== 'sent')) return []; return [{ key: p.id, name: r.name, goes_to: r.goes_to, period: periodName(p.period_start, p.period_end), due: p.due_on, sent_on: p.sent_on, confirmed: r.confirmed, own_date: true, owner: r.owner, state: p.status === 'sent' ? 'sent' : 'due', path: `/reports/required/${p.id}`, status: periodStatus(p) }]; })];
    for (const l of lines) if (l.own_date) { const r = own.find((x) => x.name === l.name && x.goes_to === l.goes_to); if (r) l.owner = (await ownerOf(ctx, r))?.name ?? null; }
    const files = [...new Map(lines.filter((l) => !l.own_date).map((l) => [`${l.name}${l.goes_to}`, l])).values()].map((l) => ({ id: null as string | null, name: l.name, goes_to: l.goes_to, every: l.goes_to === 'HHS' ? 'Annually, if there was one' : 'Every month', confirmed: l.confirmed, source: l.goes_to === 'HHS' ? '45 CFR 164.408(c)' : 'Plan file setup', owner: l.owner, active: true, path: l.goes_to === 'HHS' ? '/compliance' : '/exchange/setup' }));
    return { today, due: lines.filter((l) => l.state === 'due').sort((a, b) => a.due.localeCompare(b.due)), sent: lines.filter((l) => l.state === 'sent').sort((a, b) => b.due.localeCompare(a.due)), reports: [...files, ...(await offLines(ctx, lines)).map((l) => ({ id: null as string | null, ...l, confirmed: l.goes_to === 'HHS', source: l.goes_to === 'HHS' ? '45 CFR 164.408(c)' : 'Plan file setup', owner: files[0]?.owner ?? null })), ...own.map((r) => ({ id: r.id as string | null, name: r.name, goes_to: r.goes_to, every: { month: 'Every month', quarter: 'Every quarter', year: 'Every year', once: 'Once' }[r.every], confirmed: r.confirmed, source: r.source, owner: r.owner, active: r.active, path: null as string | null, edit: r }))], can_edit: mayStill(ctx, 'reports.build'), figures: Object.entries(FIGURES).map(([key, f]) => ({ key, label: f.label, rows: f.rows.map(({ key: k, label }) => ({ key: k, label })) })) };
  },
});

registerSetupItem({ kind: 'required_report', label: 'Required report', permission: 'reports.build' });
/** What the history of the setup says about a report. */
const DUE_WORDS: Record<string, string> = { last_business_day: 'Last business day of the period', last_business_day_next_month: 'Last business day of the next month' }; const EVERY_WORDS: Record<string, string> = { month: 'Every month', quarter: 'Every quarter', year: 'Every year', once: 'Once' };
const ruleState = (r: Report) => ({ name: r.name, recipient: r.goes_to, frequency: EVERY_WORDS[r.every], due: DUE_WORDS[r.due.kind] ?? (r.due.kind === 'days_after' ? `${count(r.due.days ?? 0, 'day')} after the period` : r.due.date), figures: r.figures ? FIGURES[r.figures]?.label ?? null : null, sections: r.sections.map((s) => s.label).join(', '), checks: r.checks.map((c) => checkWords(r.figures, c)).join('; ') || null, file: r.layout ? `${r.layout.format === 'csv' ? 'CSV' : 'Excel'}: ${r.layout.columns.map((c) => c.header).join(', ')}` : null, guide_and_edition: r.edition, source: r.source, date_confirmed: r.confirmed, on_the_schedule: r.active });

const day = z.iso.date('Enter a date.'); const section = z.object({ key: z.string().regex(/^[a-z][a-z0-9_]{1,40}$/), label: z.string().trim().min(2, 'Section name is required.').max(120), ai: z.enum(['figures', 'words']).nullish() });
defineAction({
  name: 'save_required_report', title: 'Add or change a required report', effect: 'change', duty: true, permission: EDIT, description: 'Puts a report on the schedule: who gets it, how often, when it is due and who prepares it.',
  input: z.object({ id: z.uuid().nullish().describe('The report, when it changes.'), name: z.string().trim().min(3, 'Report is required.').max(160).describe('Name of the report.'), goes_to: z.string().trim().min(2, 'Recipient is required.').max(160).describe('Who receives it.'), payer_id: z.uuid().nullish().describe('The health plan, when the figures are only about its members.'), figures: z.enum(Object.keys(FIGURES) as [string, ...string[]]).nullish().describe('The set of figures the app counts.'), every: z.enum(EVERY).describe('How often.'),
    due: z.object({ kind: z.enum(DUE), days: z.number().int().min(0).max(366).nullish(), date: day.nullish(), from: day.nullish(), to: day.nullish() }).describe('When it is due after the period. A report that is written once has its date, and the first and last day it covers.'), confirmed: z.boolean().describe('Whether the source names this date.'), source: z.string().trim().max(400).nullish().describe('Contract, law or guide with its page.'), edition: z.string().trim().max(200).nullish().describe('The guide or policy the report follows, with its edition, such as ECM Policy Guide, September 2026. Shown on the report.'), sections: z.array(section).min(1, 'Add at least one section.').max(10).describe('Text sections.'), owner_id: z.string().nullish().describe('Who prepares it.'), starts_on: day.nullish().describe('First period.'), active: z.boolean().nullish().describe('Off: no more periods.'), checks: z.array(checkInput).max(30).nullish().describe('What the figures must pass before the report is approved. Left out: no change.'), layout: layoutInput.nullish().describe('The file it is submitted in. Null: no file.') }),
  run: async (ctx, i) => {
    if (i.confirmed && !i.source) throw fieldError('source', 'Enter the source of this date, or leave the date unconfirmed.'); if (i.due.kind === 'days_after' && i.due.days == null) throw fieldError('due', 'Days after the period is required.'); if ((i.due.kind === 'date') !== (i.every === 'once')) throw fieldError('due', i.every === 'once' ? 'Choose the date it is due.' : 'Choose a rule that repeats.'); if (i.due.kind === 'date' && !i.due.date) throw fieldError('due', 'Due date is required.');
    if (i.every === 'once' && i.figures && !(i.due.from && i.due.to)) throw fieldError('period', 'Period is required, because the figures are counted for it.'); if (i.due.from && i.due.to && i.due.from > i.due.to) throw fieldError('period', 'The period starts after it ends.');
    const [was] = i.id ? await query<Report>(`${REPORT} where r.agency_id = $1 and r.id = $2`, [ctx.agency.id, i.id]) : []; const checks = i.checks ?? was?.checks ?? []; const layout = i.layout === undefined ? was?.layout ?? null : i.layout; const bad = ruleProblem({ name: i.name, goes_to: i.goes_to, figures: i.figures ?? null, sections: i.sections }, checks, layout); if (bad) throw fieldError(bad.field, bad.text);
    if (new Set(i.sections.map((s) => s.key)).size !== i.sections.length) throw fieldError('sections', 'Two sections have the same name.'); const start = i.every === 'once' ? i.due.from ?? i.due.date! : periodOf(i.every, i.starts_on ?? agencyToday(ctx), agencyToday(ctx)).start; const v = [i.name, i.goes_to, i.payer_id ?? null, i.figures ?? null, i.every, JSON.stringify(i.due), i.confirmed, i.source ?? null, JSON.stringify(i.sections), i.owner_id ?? ctx.user.id, start, i.active !== false, now(), i.edition || null, JSON.stringify(checks), layout ? JSON.stringify(layout) : null];
    const [row] = i.id ? await query<{ id: string }>(`update required_report set name = $3, goes_to = $4, payer_id = $5, figures = $6, every = $7, due = $8, confirmed = $9, source = $10, sections = $11, owner_id = $12, starts_on = $13, active = $14, updated_at = $15, edition = $16, checks = $17, layout = $18 where agency_id = $1 and id = $2 returning id`, [ctx.agency.id, i.id, ...v]) : await query<{ id: string }>(`insert into required_report (agency_id, created_by, name, goes_to, payer_id, figures, every, due, confirmed, source, sections, owner_id, starts_on, active, updated_at, created_at, edition, checks, layout) values ($1,$2,$3,$4,$5,$6,$7,$8,$9,$10,$11,$12,$13,$14,$15,$15,$16,$17,$18) returning id`, [ctx.agency.id, ctx.user.id, ...v]);
    if (!row) throw notFound('Report'); await audit({ agencyId: ctx.agency.id, userId: ctx.user.id, userName: ctx.user.name, action: 'setup', summary: `${i.id ? 'Changed' : 'Added'} the required report ${i.name}`, ip: ctx.ip, userAgent: ctx.userAgent }); 
    const all = await reports(ctx); await ensurePeriods(ctx, all); await recordSetupChange(ctx, { kind: 'required_report', item: row.id, label: i.name, before: was ? ruleState(was) : null, after: ruleState(all.find((x) => x.id === row.id)!) });
    // A changed schedule leaves no empty periods of the old one behind; a period somebody worked on stays.
    const starts = periodsUntil(all.find((x) => x.id === row.id)!, agencyToday(ctx)).map((x) => x.start);
    for (const p of await query<Row>(`${PERIOD} where p.agency_id = $1 and p.report_id = $2 and p.status = 'open' and p.return_note is null and not (p.period_start = any($3::date[]))`, [ctx.agency.id, row.id, starts])) if (!hasText(p)) { await query(`delete from required_report_period where agency_id = $1 and id = $2 and status = 'open'`, [ctx.agency.id, p.id]); await closeTask(ctx, `required_report:${p.id}:prepare`); }
    return { id: row.id };
  },
});

// ---------- One report ----------

export async function openPeriod(ctx: Ctx, id: string): Promise<{ p: Row; r: Report }> { const [p] = await query<Row>(`${PERIOD} where p.agency_id = $1 and p.id = $2`, [ctx.agency.id, id]); if (!p) throw notFound('Report'); const [r] = await query<Report>(`${REPORT} where r.agency_id = $1 and r.id = $2`, [ctx.agency.id, p.report_id]); return { p, r: r! }; }
const before = (r: Report, p: Row) => (r.every === 'once' ? null : periodOf(r.every, addDays(p.period_start, -1), r.starts_on));
/** The counts for the period and the one before. Frozen when the report is approved, so that a sent report never changes. */
export async function countsOf(ctx: Ctx, r: Report, p: Row): Promise<{ now: FigureSet; before: FigureSet | null; at: string } | null> { if (!r.figures) return null; if (p.frozen?.figures) return p.frozen.figures; const prior = before(r, p); return { now: await figuresFor(ctx, r.figures, { from: p.period_start, to: p.period_end, payerId: r.payer_id }), before: prior ? await figuresFor(ctx, r.figures, { from: prior.start, to: prior.end, payerId: r.payer_id }) : null, at: now().toISOString() }; }
/** The edition the report follows. A report that was sent for approval keeps the one it was written on. */
export const editionOf = (r: Report, p: Row): string | null => (p.frozen && 'edition' in p.frozen ? p.frozen.edition : r.edition) ?? null;
/** The file of a report that was sent for approval keeps the layout it was approved with. */
const layoutOf = (r: Report, p: Row): Layout | null => (p.frozen && 'layout' in p.frozen ? p.frozen.layout : r.layout) ?? null;
/** The fixed PDF that was filed when the report was approved. */
async function copyOf(ctx: Ctx, p: Row): Promise<string | null> { if (!['approved', 'sent'].includes(p.status)) return null; const [c] = await query<{ id: string }>(`select document_id::text as id from record_copy where agency_id = $1 and object = 'required_report' and record_id = $2 and document_id is not null order by created_at desc limit 1`, [ctx.agency.id, p.id]); return c?.id ?? null; }
defineAction({
  name: 'get_required_report', title: 'Get a required report', effect: 'read', duty: true, permission: ['reports.view'], description: 'One period of a required report: its figures from signed records, its text, and what is left to do.', input: z.object({ id: z.uuid().describe('The period of the report.') }),
  run: async (ctx, i) => {
    see(ctx); const { p, r } = await openPeriod(ctx, i.id); const c = await countsOf(ctx, r, p); const open = p.status === 'open'; const prior = before(r, p); const gaps = open && r.figures ? await gapsFor(ctx, r.figures, { from: p.period_start, to: p.period_end, payerId: r.payer_id }) : [];
    const todo = open ? [...gaps, ...failedChecks(r.figures, r.checks, c).map((text, n) => ({ key: `check:${n}`, text, who: null, path: null as string | null, step: 'open' as const })), ...r.sections.filter((s) => !p.texts?.[s.key]?.text?.trim()).map((s) => ({ key: `section:${s.key}`, text: `${s.label} is empty`, who: r.owner, path: null as string | null, step: 'write' as const })), ...(!r.confirmed && !r.format_note ? [{ key: 'format', text: `${r.goes_to} has not confirmed the format`, who: null, path: null as string | null, step: 'format' as const }] : [])] : [];
    return { id: p.id as string, report: { ...r, sections: r.sections, edition: editionOf(r, p) }, period: periodName(p.period_start, p.period_end), period_start: p.period_start, period_end: p.period_end, due: p.due_on, status: p.status, state: periodStatus(p), texts: p.texts, figures: r.figures && c ? { rows: FIGURES[r.figures]!.rows.filter((x) => x.key in c.now).map((x) => ({ key: x.key, label: x.label, now: c.now[x.key] ?? 0, before: c.before ? c.before[x.key] ?? 0 : null })), now_label: periodName(p.period_start, p.period_end).replace(/ \d{4}$/, ''), before_label: prior ? periodName(prior.start, prior.end).replace(/ \d{4}$/, '') : null, at: c.at } : null,
      todo, asked_by: p.asked_by_name, asked_at: p.asked_at, decided_by: p.decided_by_name, decided_at: p.decided_at, return_note: p.return_note, sent: p.sent_on ? { on: p.sent_on, how: p.sent_how, proof: p.sent_proof, proof_id: ctx.can('document.view') ? p.sent_proof_id : null, by: p.sent_by_name } : null, file: layoutOf(r, p)?.format ?? null, copy_id: ctx.can('document.view') ? await copyOf(ctx, p) : null, can_edit: mayStill(ctx, 'reports.build') && open, can_approve: p.status === 'in_review' && mayApprove(ctx) && p.asked_by !== ctx.user.id, can_send: mayStill(ctx, 'reports.build') && p.status === 'approved' };
  },
});
defineAction({
  name: 'list_required_report_figure', title: 'List what a figure counts', effect: 'read', duty: true, permission: ['reports.view'], description: 'The members or records behind one figure of a required report.', input: z.object({ id: z.uuid().describe('The period of the report.'), figure: z.string().max(60).describe('Key of the figure.') }),
  run: async (ctx, i) => { see(ctx); const { p, r } = await openPeriod(ctx, i.id); if (!r.figures || !FIGURES[r.figures]!.rows.some((x) => x.key === i.figure)) throw notFound('Figure'); return { rows: await figureRows(ctx, r.figures, i.figure, { from: p.period_start, to: p.period_end, payerId: r.payer_id }) }; },
});

/** Numbers in a section come only from the table: {{reached}} for this period and {{before.reached}} for the one before. */
export const TOKEN = /\{\{(before\.)?([a-z_]+)\}\}/g;
export function tokenProblem(text: string, keys: string[]): string | null { for (const m of text.matchAll(TOKEN)) if (!keys.includes(m[2]!)) return `There is no figure ${m[2]}.`; return null; }
export const fillTokens = (text: string, c: { now: FigureSet; before: FigureSet | null } | null) => text.replace(TOKEN, (_m, b: string | undefined, k: string) => String((b ? c?.before : c?.now)?.[k] ?? 0));
export const isOpen = (p: Row) => { if (p.status !== 'open') throw conflict(p.status === 'sent' ? 'This report was sent and does not change.' : 'This report is waiting for approval or approved. Return it to change it.'); };
defineAction({
  name: 'save_required_report_text', title: 'Save a section of a required report', effect: 'draft', duty: true, permission: EDIT, description: 'Saves the text of one section. A number from the table is written as its figure, so that it changes with the table.', input: z.object({ id: z.uuid().describe('The period of the report.'), section: z.string().max(60).describe('Key of the section.'), text: z.string().max(20_000).describe('The text.'), by_ai: z.boolean().nullish().describe('Written with AI and not changed since.') }),
  run: async (ctx, i) => { const { p, r } = await openPeriod(ctx, i.id); isOpen(p); if (!r.sections.some((s) => s.key === i.section)) throw badRequest('This section is not in the report.'); const wrong = tokenProblem(i.text, r.figures ? FIGURES[r.figures]!.rows.map((x) => x.key) : []); if (wrong) throw fieldError('text', wrong);
    if (r.figures?.startsWith('county_') && (await (await import('../programs/county-notes.js')).repeatsPrivateNote(ctx, i.text, { from: p.period_start, to: p.period_end, payerId: r.payer_id }))) throw fieldError('text', 'This text repeats part of a restricted note. Remove what was said in counseling.');
    await query(`update required_report_period set texts = jsonb_set(texts, array[$3], $4::jsonb), updated_at = $5 where agency_id = $1 and id = $2`, [ctx.agency.id, i.id, i.section, JSON.stringify({ text: i.text, by_ai: i.by_ai === true, by: ctx.user.name, at: now().toISOString() }), now()]); return { ok: true }; },
});
defineAction({
  name: 'confirm_required_report_format', title: 'Record the confirmed format', effect: 'change', duty: true, permission: EDIT, description: 'Records who at the receiver confirmed the format of a report, and how.', input: z.object({ id: z.uuid().describe('The period of the report.'), note: z.string().trim().min(5, 'Enter who confirmed it and how.').max(500).describe('Who confirmed it, when and how.') }),
  run: async (ctx, i) => { const { r } = await openPeriod(ctx, i.id); await query(`update required_report set format_note = $3, format_by = $4, format_at = $5 where agency_id = $1 and id = $2`, [ctx.agency.id, r.id, i.note, ctx.user.name, now()]); return { ok: true }; },
});
async function step(ctx: Ctx, id: string, from: string, set: Row): Promise<void> { const keys = Object.keys(set); const ok = await query(`update required_report_period set ${keys.map((k, n) => `${k} = $${n + 4}`).join(', ')}, updated_at = $${keys.length + 4} where agency_id = $1 and id = $2 and status = $3 returning id`, [ctx.agency.id, id, from, ...keys.map((k) => (k === 'frozen' && set[k] ? JSON.stringify(set[k]) : set[k])), now()]); if (!ok.length) throw conflict('This report changed in the meantime. Open it again.'); }
const log = (ctx: Ctx, r: Report, p: Row, what: string) => audit({ agencyId: ctx.agency.id, userId: ctx.user.id, userName: ctx.user.name, action: 'update', object: 'required_report', recordId: p.id, recordLabel: r.name, summary: `${what}: ${r.name}, ${periodName(p.period_start, p.period_end)}`, ip: ctx.ip, userAgent: ctx.userAgent });
defineAction({
  name: 'send_required_report_for_approval', title: 'Send a report for approval', effect: 'change', duty: true, permission: EDIT, description: 'Sends a finished report to a second person. Every section needs text first.', input: z.object({ id: z.uuid().describe('The period of the report.') }),
  run: async (ctx, i) => {
    const { p, r } = await openPeriod(ctx, i.id); isOpen(p); const empty = r.sections.filter((s) => !p.texts?.[s.key]?.text?.trim()); if (empty.length) throw badRequest(`${empty.map((s) => s.label).join(' and ')} ${empty.length === 1 ? 'is' : 'are'} empty.`); if ((r.figures || r.every !== 'once') && p.period_end >= agencyToday(ctx)) throw badRequest('The period has not ended yet, so the figures can still change.'); const c = await countsOf(ctx, r, p); const failed = failedChecks(r.figures, r.checks, c); if (failed.length) throw badRequest(`${failed.join('. ')}. Correct the records before you send it for approval.`);
    await step(ctx, p.id, 'open', { status: 'in_review', asked_by: ctx.user.id, asked_by_name: ctx.user.name, asked_at: now(), return_note: null, frozen: { ...(c ? { figures: c } : {}), edition: r.edition, layout: r.layout } }); await log(ctx, r, p, 'Sent for approval');
    const [who] = await ableTo(ctx.agency.id, 'reports.approve', { first: ['agency_admin'], not: ctx.user.id }); await createTask(ctx, { subject: `Approve ${r.name}, ${periodName(p.period_start, p.period_end)}`, short: 'Approve a report', about: `${r.name}, ${periodName(p.period_start, p.period_end)}`, assignee_id: who ?? null, due_date: p.due_on, priority: 'high', source: 'Required reports', source_key: `required_report:${p.id}:approve` }); return { ok: true };
  },
});
defineAction({
  name: 'decide_required_report', title: 'Approve or return a required report', effect: 'final', duty: true, permission: ['reports.view'], description: 'A second person approves a report or returns it with a reason. The person who prepared it cannot approve it.', input: z.object({ id: z.uuid().describe('The period of the report.'), approve: z.boolean().describe('Approve, or return.'), note: z.string().trim().max(1000).nullish().describe('Reason when it is returned.') }),
  run: async (ctx, i) => { const { p, r } = await openPeriod(ctx, i.id); if (!mayApprove(ctx)) throw forbidden('Your role does not allow you to approve reports.'); if (p.asked_by === ctx.user.id && i.approve) throw forbidden('The preparer can’t approve their own report.'); if (!i.approve && !i.note) throw fieldError('note', 'Reason is required.'); await step(ctx, p.id, 'in_review', { status: i.approve ? 'approved' : 'open', decided_by: ctx.user.id, decided_by_name: ctx.user.name, decided_at: now(), return_note: i.approve ? null : i.note, ...(i.approve ? {} : { frozen: null }) }); await closeTask(ctx, `required_report:${p.id}:approve`); if (i.approve) await (await import('../documents/record-copies.js')).fileRecordCopies(ctx.agency.id, 1, { object: 'required_report', id: p.id }); await log(ctx, r, p, i.approve ? 'Approved' : 'Returned'); if (p.asked_by) await notify(ctx, p.asked_by, `${r.name} was ${i.approve ? 'approved' : 'returned'}`, i.note ?? '', `/reports/required/${p.id}`); return { ok: true }; },
});
defineAction({
  name: 'record_required_report_sent', title: 'Record that a report was sent', effect: 'change', duty: true, permission: EDIT, description: 'Records when and how an approved report went out, with its proof. The product does not send it.', input: z.object({ id: z.uuid().describe('The period of the report.'), sent_on: day.describe('Date sent.'), how: z.enum(['portal', 'secure_email', 'mail', 'fax', 'other']).describe('How it was sent.'), reference: z.string().trim().max(300).nullish().describe('Confirmation number, or who received it.'), proof_document_id: z.uuid().nullish().describe('A file that proves it, such as the fax report.') }),
  run: async (ctx, i) => { const { p, r } = await openPeriod(ctx, i.id); if (i.sent_on > agencyToday(ctx)) throw fieldError('sent_on', 'The date sent can’t be in the future.'); if (!i.reference && !i.proof_document_id) throw fieldError('reference', 'Proof is required: a confirmation number, or a file such as the fax report.'); if (i.proof_document_id) await (await import('../documents/files.js')).getDocument(ctx, i.proof_document_id); await step(ctx, p.id, 'approved', { status: 'sent', sent_on: i.sent_on, sent_how: i.how, sent_proof: i.reference || null, sent_proof_id: i.proof_document_id ?? null, sent_by_name: ctx.user.name }); await closeTask(ctx, `required_report:${p.id}:prepare`); await log(ctx, r, p, 'Sent'); return { ok: true }; },
});

/** Two weeks before a report is due, or when its period has ended, its owner gets a task. Plan files make their own. */
export async function remindRequiredReports(ctx: Ctx): Promise<number> {
  const list = await reports(ctx); await ensurePeriods(ctx, list); const today = agencyToday(ctx); let n = 0;
  for (const p of await query<Row>(`${PERIOD} where p.agency_id = $1 and p.status in ('open', 'approved') and p.due_on <= $2::date + 14`, [ctx.agency.id, today])) { const r = list.find((x) => x.id === p.report_id); if (!r?.active) continue; await createTask(ctx, { subject: `Prepare ${r.name}${p.period_start === p.period_end ? '' : `, ${periodName(p.period_start, p.period_end)}`}`, short: 'Prepare a report', about: `${r.name}${p.period_start === p.period_end ? '' : `, ${periodName(p.period_start, p.period_end)}`}`, assignee_id: (await ownerOf(ctx, r))?.id ?? null, due_date: p.due_on, priority: p.due_on < addDays(today, 5) ? 'high' : 'normal', source: 'Required reports', source_key: `required_report:${p.id}:prepare` }); n += 1; }
  return n;
}
/** The file of an approved report, in the layout that its receiver asks for. */
export async function requiredReportFile(ctx: Ctx, id: string): Promise<{ name: string; mime: string; bytes: Buffer }> {
  see(ctx); const { p, r } = await openPeriod(ctx, id); const layout = layoutOf(r, p); if (!layout) throw notFound('File'); if (!['approved', 'sent'].includes(p.status)) throw badRequest('The file is ready after the report is approved.');
  const counts = await countsOf(ctx, r, p); const [a] = await query<{ name: string; npi: string | null; tax_id: string | null }>(`select coalesce(nullif(legal_name, ''), name) as name, npi, tax_id from agency where id = $1`, [ctx.agency.id]);
  const texts = Object.fromEntries(r.sections.map((s) => [s.key, fillTokens(p.texts?.[s.key]?.text ?? '', counts)])); const file = await reportFile({ rule: r, layout, counts, texts, period: { start: p.period_start, end: p.period_end, name: periodName(p.period_start, p.period_end), due: p.due_on }, agency: a!, prepared_by: p.asked_by_name, approved_by: p.decided_by_name, approved_on: p.decided_at ? dayIn(ctx.agency.timezone, p.decided_at) : null });
  await audit({ agencyId: ctx.agency.id, userId: ctx.user.id, userName: ctx.user.name, action: 'export', object: 'required_report', recordId: p.id, recordLabel: r.name, summary: `Downloaded the file of ${r.name}, ${periodName(p.period_start, p.period_end)}`, ip: ctx.ip, userAgent: ctx.userAgent }); return file;
}
export { dayIn };
