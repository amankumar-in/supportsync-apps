// What a health plan has confirmed for one program of an agency, and what stays locked until it does (PROG-010, PROG-011, PROG-261). The answers live where the work
// reads them: the payer, the program's rules, the plan file setup and the routes. This page only brings them together, so an item is never confirmed in two places.
import { query } from '../../../db/client.js';
import { dayIn } from '../../../lib/agency-date.js';
import { now } from '../../../lib/clock.js';
import { count } from '../../../lib/words.js';
import { getPicklist } from '../../../platform/registry.js';
import { ROUTE_STAGE_LABEL, TRANSACTIONS } from '../../billing/route-register.js';
import { rulesOn } from '../../programs/rules.js';
import { PLANS, planNamed, programByKey } from '../registry.js';
import { listCells, researchMap, type CellView } from './cells.js';
import type { ResearchStatus } from './defaults.js';
import { factConfirmed } from './levels.js';

export interface PlanTerm {
  key: string; label: string; value: string | null; confirmed: boolean; documentRef: string | null;
  /** What nobody can do until this is confirmed. */
  locks: string;
  /** Where the agency records it, or null when it is recorded on the cell itself. */
  path: string | null;
}
export interface PlanRoute { transaction: string; label: string; way: string | null; stage: string; active: boolean; path: string | null }
export interface CellTerms { payerId: string | null; programId: string | null; terms: PlanTerm[]; routes: PlanRoute[]; openRules: number; rulesPath: string | null }
export interface NextStep { text: string; who: 'agency' | 'supportsync'; path: string | null }
export interface SetupCell extends CellView { research: ResearchStatus; researchLabel: string; open: string[]; locked: string[]; openRules: number; next: NextStep | null }

export const RESEARCH_LABEL: Record<ResearchStatus, string> = { not_researched: 'Not yet read by SupportSync', partial: 'Partly read by SupportSync', complete: 'Read by SupportSync' };
const optionLabel = (list: string, value: unknown) => getPicklist(list)?.options.find((o) => o.value === value)?.label ?? String(value ?? '');
interface Payer { id: string; name: string; short_name: string | null; ack_window_days: number | null; ack_window_ref: string | null; form_copy: string | null; form_copy_ref: string | null; form_esign: string | null; form_esign_ref: string | null; verbal_consent: string | null; verbal_consent_ref: string | null }

/** Everything the terms of an agency's cells are read from, loaded once. */
async function sources(agencyId: string) {
  const [agency] = await query<{ timezone: string | null }>(`select timezone from agency where id = $1`, [agencyId]);
  const [payers, programs, profiles, routes] = await Promise.all([
    query<Payer>(`select id, name, short_name, ack_window_days, ack_window_ref, form_copy, form_copy_ref, form_esign, form_esign_ref, verbal_consent, verbal_consent_ref from o_payer where agency_id = $1 and deleted_at is null and coalesce(status, 'active') = 'active' order by created_at`, [agencyId]),
    query<{ id: string; type: string }>(`select id, type from o_program where agency_id = $1 and deleted_at is null and coalesce(status, 'active') = 'active' order by created_at`, [agencyId]),
    query<{ payer_id: string; status: string; confirmation_ref: string | null; schema_version: string | null }>(`select payer_id, status, confirmation_ref, schema_version from o_exchange_profile where agency_id = $1 and deleted_at is null order by created_at desc`, [agencyId]),
    query<{ id: string; payer_id: string; transaction: string; route_type: string; status: string; stage: string | null }>(`select id, payer_id, transaction, route_type, status, stage from o_billing_route where agency_id = $1 and deleted_at is null and status <> 'retired' order by (status = 'approved') desc, created_at desc`, [agencyId]),
  ]);
  return { agencyId, today: dayIn(agency?.timezone ?? 'America/Los_Angeles', now()), payers, programs, profiles, routes };
}
type Sources = Awaited<ReturnType<typeof sources>>;

const answer = (value: string | null, ref: string | null) => { const said = value && value !== 'unknown' ? optionLabel('plan_accepts', value) : null; return { value: said, confirmed: Boolean(said && ref?.trim()), documentRef: ref?.trim() || null }; };

async function termsOf(cell: CellView, s: Sources): Promise<CellTerms> {
  const payer = s.payers.find((p) => planNamed(p.name, p.short_name) === cell.planId) ?? null; const type = programByKey(cell.program)?.recordType; const program = s.programs.find((p) => p.type === type) ?? null;
  const rules = program ? await rulesOn(query, s.agencyId, program.id, payer?.id ?? null, s.today) : []; const rule = (key: string) => rules.find((r) => r.key === key) ?? null;
  const payerPath = payer ? `/o/payer/${payer.id}` : '/o/payer'; const rulesPath = program ? `/o/program/${program.id}?tab=rules${payer ? `&plan=${payer.id}` : ''}` : null;
  const fact = (key: 'contract' | 'route' | 'users') => { const f = cell.facts[key]; return { value: f.note ?? null, confirmed: factConfirmed(f), documentRef: f.documentRef, path: null }; };
  const esignRule = rule('esign_accepted'); const language = rule('form_language'); const profile = s.profiles.find((p) => p.payer_id === payer?.id) ?? null;
  const terms: PlanTerm[] = [
    { key: 'contract', label: 'Signed contract', ...fact('contract'), locks: 'Sending anything real to this plan' },
    { key: 'route', label: 'Approved sending method', ...fact('route'), locks: 'Electronic sending' },
    { key: 'users', label: 'Named portal users', ...fact('users'), locks: 'Electronic sending' },
    // The program's own rule wins over the payer's general answer, as it does when a form is signed.
    { key: 'esign', label: 'Electronic signatures on forms', ...(esignRule?.value ? { value: esignRule.text, confirmed: esignRule.confirmed, documentRef: esignRule.source } : answer(payer?.form_esign ?? null, payer?.form_esign_ref ?? null)), locks: 'Signing the plan’s forms on screen. They are printed and signed by hand.', path: esignRule ? rulesPath : payerPath },
    { key: 'filled_pdf', label: 'Forms completed on a computer', ...answer(payer?.form_copy ?? null, payer?.form_copy_ref ?? null), locks: 'Sending the completed PDF. Staff copy the answers onto the plan’s own blank.', path: payerPath },
    { key: 'ack_window', label: 'Days to acknowledge a referral', value: payer?.ack_window_days ? count(Number(payer.ack_window_days), 'day') : null, confirmed: Boolean(payer?.ack_window_days && payer.ack_window_ref?.trim()), documentRef: payer?.ack_window_ref?.trim() || null, locks: 'Due dates for acknowledging referrals', path: payerPath },
    { key: 'file_layout', label: 'Plan file layout', value: profile ? optionLabel('exchange_profile_status', profile.status) : null, confirmed: profile?.status === 'confirmed' && Boolean(profile.confirmation_ref?.trim()), documentRef: profile?.confirmation_ref ?? null, locks: 'Sending and applying real plan files', path: '/exchange?view=setup' },
    { key: 'language', label: 'Language editions of forms', value: language?.value ? language.text : null, confirmed: Boolean(language?.value && language.confirmed), documentRef: language?.source ?? null, locks: 'Forms in a language other than English', path: rulesPath },
    { key: 'verbal_consent', label: 'Recorded verbal consent', ...answer(payer?.verbal_consent ?? null, payer?.verbal_consent_ref ?? null), locks: 'Verbal consent. The member signs instead.', path: payerPath },
  ];
  const routes: PlanRoute[] = payer ? TRANSACTIONS.map((t) => { const r = s.routes.find((x) => x.payer_id === payer.id && x.transaction === t); return { transaction: t, label: optionLabel('route_transaction', t), way: r ? optionLabel('route_type', r.route_type) : null, stage: r ? (r.status === 'suspended' ? 'Suspended' : ROUTE_STAGE_LABEL[(r.status === 'approved' ? 'active' : r.stage ?? 'research') as keyof typeof ROUTE_STAGE_LABEL]) : ROUTE_STAGE_LABEL.research, active: r?.status === 'approved', path: r ? `/billing/setup/routes/${r.id}` : null }; }) : [];
  return { payerId: payer?.id ?? null, programId: program?.id ?? null, terms, routes, openRules: rules.filter((r) => !r.confirmed && !(r.sourceLabel === 'SS' && r.value !== null)).length, rulesPath };
}

/** The one thing to do next: what the agency can do today comes before what SupportSync still has to build. */
export function nextStep(cell: CellView, t: CellTerms): NextStep | null {
  if (cell.goLive.live) return null;
  if (!t.payerId) return { text: `Add ${cell.planName} to the payers`, who: 'agency', path: '/o/payer' };
  if (!t.programId) return { text: `Add the program ${cell.programName}`, who: 'agency', path: '/o/program' };
  const open = t.terms.find((x) => !x.confirmed); if (open) return { text: `Record: ${open.label.toLowerCase()}`, who: 'agency', path: open.path };
  const up = cell.steps.find((s) => !s.met)?.missing[0]; if (up) return { text: up, who: 'supportsync', path: null };
  if (cell.goLive.checked < cell.goLive.total) return { text: 'Finish the go-live checklist', who: 'agency', path: null };
  return cell.goLive.status === 'approved' ? { text: 'Turn on real sending', who: 'supportsync', path: null } : { text: 'Approve go-live', who: 'agency', path: null };
}

export async function cellTerms(cell: CellView): Promise<CellTerms> { return termsOf(cell, await sources(cell.agencyId)); }

/** Every plan and program of an agency with its level, what is not confirmed, what is locked by it and the next step. */
export async function setupCells(agencyId: string): Promise<SetupCell[]> {
  const [cells, s, research] = await Promise.all([listCells(agencyId), sources(agencyId), researchMap()]); const out: SetupCell[] = [];
  for (const cell of cells) {
    const t = await termsOf(cell, s); const open = t.terms.filter((x) => !x.confirmed); const status = research.get(`${cell.planId}|${cell.program}`)?.status ?? 'not_researched';
    out.push({ ...cell, research: status, researchLabel: RESEARCH_LABEL[status], open: open.map((x) => x.label), locked: [...new Set(open.map((x) => x.locks))], openRules: t.openRules, next: nextStep(cell, t) });
  }
  return out;
}

/** The same as rows for a spreadsheet: one line for each item, so that it can be filtered. */
export async function setupTable(agencyId: string): Promise<string[][]> {
  const cells = await setupCells(agencyId); const s = await sources(agencyId); const rows = [['Health plan', 'Program', 'Level', 'Level name', 'Plan forms', 'Item', 'Answer', 'Status', 'Document reference', 'Locked until confirmed', 'Next step']];
  for (const c of cells) for (const t of (await termsOf(c, s)).terms) rows.push([PLANS.find((p) => p.id === c.planId)?.name ?? c.planName, c.programName, String(c.level), c.levelName, c.researchLabel, t.label, t.value ?? '', t.confirmed ? 'Confirmed' : 'Not confirmed', t.documentRef ?? '', t.confirmed ? '' : t.locks, c.next?.text ?? '']);
  return rows;
}
