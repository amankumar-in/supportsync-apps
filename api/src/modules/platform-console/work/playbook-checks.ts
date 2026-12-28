// What the server can see for itself, so that nobody ticks it by hand: the same facts that onboarding, closing, recovery and the drills keep. A step with such a check is done when the
// fact is there, and only then. Precedent: the automatic steps of our own onboarding plan (onboarding/projects.ts) and Vanta's tests.
import { query } from '../../../db/client.js';
import { dayIn, DEFAULT_ZONE } from '../../../lib/agency-date.js';
import { AGENCY_COUNTS, profileLacks } from '../../setup/agency-facts.js';
import { waysOf } from '../../../auth/devices.js';
import { entitlementsOf } from '../entitlements.js';
import { approvalProblem, listProcessors } from '../processors.js';
import { platformInfo } from '../tenant-info.js';
import type { For } from './playbooks-shipped.js';

export const CHECKS = {
  baa: { label: 'The agreement is on record', for: 'agency' }, package: { label: 'A package is chosen', for: 'agency' }, profile: { label: 'Legal name, NPI, tax ID, phone and address are there', for: 'agency' }, admin_joined: { label: 'An administrator has joined', for: 'agency' }, sites: { label: 'There is a site and a program', for: 'agency' }, plans: { label: 'A health plan is chosen', for: 'agency' },
  staff: { label: 'More than one person is invited or active', for: 'agency' }, golive: { label: 'A go-live is approved', for: 'agency' }, production: { label: 'Production is on for a health plan', for: 'agency' }, an_admin: { label: 'There is an administrator', for: 'agency' }, two_admins: { label: 'There are two administrators', for: 'agency' },
  recovery_asked: { label: 'The recovery was asked for since the start', for: 'agency' }, recovery_done: { label: 'The recovery was approved since the start', for: 'agency' }, closing_started: { label: 'The closing has started', for: 'agency' }, closing_export: { label: 'The handover of the records is on record', for: 'agency' }, closing_cut: { label: 'The ways in and out are cut', for: 'agency' }, closing_done: { label: 'The agency is closed', for: 'agency' },
  operator_papers: { label: 'Training and confidentiality agreement are on record', for: 'operator' }, operator_two_step: { label: 'A passkey or two-step verification is set up', for: 'operator' }, operator_end_set: { label: 'The account has an end date or has ended', for: 'operator' }, operator_gone: { label: 'The account has ended', for: 'operator' },
  drill_recorded: { label: 'A drill was recorded since the start', for: 'company' }, drill_corrected: { label: 'A drill was recorded since the start, and no missed target is open', for: 'company' }, all_papers: { label: 'Every Operator has training and agreement on record', for: 'company' }, companies_ok: { label: 'Every company on the register is approved with an agreement', for: 'company' }, review_filed: { label: 'An access review was added to the proof locker since the start', for: 'company' },
} as const satisfies Record<string, { label: string; for: For }>;
export type AutoKey = keyof typeof CHECKS; export const CHECK_KEYS = Object.keys(CHECKS) as [AutoKey, ...AutoKey[]];
export interface About { agencyId: string | null; userId: string | null; since: Date }

/** Which of these are true now. A fault is passed on: "could not look" is never "not done", and never "done". */
export async function whatIsDone(at: About, wanted: AutoKey[]): Promise<Set<AutoKey>> {
  const out = new Set<AutoKey>(); const yes = (key: AutoKey, v: unknown) => { if (v) out.add(key); }; const group = (of: For) => wanted.some((k) => CHECKS[k]?.for === of); const today = dayIn(DEFAULT_ZONE);
  if (at.agencyId && group('agency')) {
    const [a] = await query<{ settings: Record<string, unknown>; timezone: string | null; status: string; legal_name: unknown; npi: unknown; tax_id: unknown; phone: unknown; address: unknown } & Record<'site' | 'program' | 'invited' | 'staff' | 'admins' | 'cells' | 'golive' | 'production' | 'asked' | 'approved', number>>(
      `select a.settings, a.timezone, a.status, a.legal_name, a.npi, a.tax_id, a.phone, a.address, ${AGENCY_COUNTS.sites('a.id')} as site, ${AGENCY_COUNTS.programs('a.id')} as program, ${AGENCY_COUNTS.invited('a.id')} as invited, ${AGENCY_COUNTS.staff('a.id')} as staff, ${AGENCY_COUNTS.administrators('a.id')} as admins,
         (select count(*)::int from pc_cell c where c.agency_id = a.id) as cells, (select count(*)::int from pc_cell c where c.agency_id = a.id and c.golive_status = 'approved') as golive, (select count(*)::int from pc_cell c where c.agency_id = a.id and c.production = 'on') as production,
         (select count(*)::int from pc_admin_recovery r where r.agency_id = a.id and r.asked_at >= $2) as asked, (select count(*)::int from pc_admin_recovery r where r.agency_id = a.id and r.state = 'approved' and r.decided_at >= $2) as approved from agency a where a.id = $1`, [at.agencyId, at.since]);
    if (a) {
      yes('baa', platformInfo(a).baaReference); yes('package', entitlementsOf(a)?.packageKey); yes('profile', !profileLacks(a).length); yes('admin_joined', a.admins); yes('an_admin', a.admins); yes('two_admins', a.admins > 1); yes('sites', a.site && a.program); yes('plans', a.cells); yes('staff', a.staff + a.invited > 1); yes('golive', a.golive); yes('production', a.production); yes('recovery_asked', a.asked); yes('recovery_done', a.approved); yes('closing_done', a.status === 'closed');
      const [c] = await query<{ export_at: Date | null; cut_at: Date | null }>(`select export_at, cut_at from pc_closing where agency_id = $1 and state <> 'stopped' order by started_at desc limit 1`, [at.agencyId]); yes('closing_started', c); yes('closing_export', c?.export_at); yes('closing_cut', c?.cut_at);
    }
  }
  if (at.userId && group('operator')) {
    const [p] = await query<{ still: boolean; ends_on: string | null; papers: boolean; two: boolean }>(`select a.user_id is not null as still, o.ends_on::text as ends_on, (o.trained_on is not null and o.confidentiality_on is not null) as papers, coalesce(u.two_factor_enabled, false) as two from (select $1::text as id) x left join "user" u on u.id = x.id left join platform_admin a on a.user_id = x.id left join pc_operator o on o.user_id = x.id`, [at.userId]);
    const gone = !p!.still || Boolean(p!.ends_on && p!.ends_on < today); yes('operator_papers', p!.papers); yes('operator_gone', gone); yes('operator_end_set', gone || p!.ends_on); if (wanted.includes('operator_two_step')) yes('operator_two_step', p!.two || (await waysOf(at.userId)).passkeys);
  }
  if (group('company')) {
    const [d] = await query<{ since: number; open: number; no_papers: number; filed: number }>(`select (select count(*)::int from pc_drill where made_at >= $1) as since, (select count(*)::int from pc_drill where not met and corrected_at is null) as open,
      (select count(*)::int from platform_admin a left join pc_operator o on o.user_id = a.user_id where (o.ends_on is null or o.ends_on >= $2) and (o.trained_on is null or o.confidentiality_on is null)) as no_papers, (select count(*)::int from pc_proof_version v join pc_proof p on p.id = v.proof_id where p.kind = 'review' and p.archived_at is null and v.added_at >= $1) as filed`, [at.since, today]);
    yes('drill_recorded', d!.since); yes('drill_corrected', d!.since && !d!.open); yes('all_papers', !d!.no_papers); yes('review_filed', d!.filed);
    if (wanted.includes('companies_ok')) { const all = await listProcessors(); yes('companies_ok', all.length > 0 && all.every((p) => p.approved_at && !approvalProblem(p, today))); }
  }
  return new Set([...out].filter((k) => wanted.includes(k)));
}
