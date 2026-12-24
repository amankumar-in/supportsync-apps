// What an agency turned off for itself: a whole feature, or a feature in one program or at one site. Off means that nobody starts a new one; what is on file stays and is read.
// It is the last question of a fixed order (modules/setup/features.ts): off switch, package, agreement or license, go-live, role, and then this. The first "no" decides.
// Precedent: Salesforce feature settings; Epic turns a workflow on by department.
import type { Why } from '../modules/platform-console/holdings.js';

export interface FeatureDef {
  key: string; name: string; /** What people cannot start any more when it is off. */ about: string; module: string;
  /** Record types that belong to it alone. Nothing here may be a duty, a protection or something a member does themselves: a test holds this. */ objects: string[];
  /** Whether it can be off in single programs or at single sites. */ by: Array<'program' | 'site'>;
  /** A feature that is one kind of a wider record type: only a record with this answer belongs to it. */ when?: { field: string; value: string };
}
export const FEATURES: FeatureDef[] = [
  { key: 'video_visits', name: 'Video visits', about: 'Appointments by video', module: 'telehealth', objects: ['calendar_event'], by: ['program', 'site'], when: { field: 'location_type', value: 'telehealth' } },
  { key: 'group_sessions', name: 'Group sessions', about: 'Sessions with more than one member', module: 'clinical', objects: ['group_session'], by: ['program', 'site'] },
  { key: 'waitlist', name: 'Waitlist', about: 'Members waiting for an appointment', module: 'scheduling', objects: ['waitlist_entry'], by: ['program', 'site'] },
  { key: 'recalls', name: 'Recall list', about: 'Members to call back for a visit', module: 'scheduling', objects: ['recall'], by: [] },
  { key: 'booking_pages', name: 'Booking pages', about: 'Web pages where people choose a time', module: 'scheduling', objects: ['booking_page'], by: ['program', 'site'] },
  { key: 'referrals_out', name: 'Outgoing referrals', about: 'Referrals to other organizations', module: 'clinical', objects: ['referral_out'], by: ['program'] },
  { key: 'resource_directory', name: 'Resource directory', about: 'Community resources, lists and sharing them with members', module: 'core', objects: ['resource', 'resource_list', 'resource_share', 'resource_suggestion'], by: [] },
  { key: 'flex_funds', name: 'Flexible funds', about: 'Requests to pay for something a member needs', module: 'clinical', objects: ['flex_fund'], by: ['program'] },
  { key: 'crm_pipeline', name: 'Leads and opportunities', about: 'New leads and opportunities', module: 'crm', objects: ['lead', 'opportunity'], by: ['program'] },
  { key: 'campaigns', name: 'Outreach campaigns', about: 'Campaigns to contacts and leads', module: 'crm', objects: ['campaign'], by: ['program'] },
  { key: 'gifts', name: 'Gifts', about: 'Donations and pledges', module: 'crm', objects: ['crm_gift'], by: [] },
  { key: 'broadcasts', name: 'Broadcasts', about: 'One message to many people', module: 'messaging', objects: ['broadcast'], by: [] },
  { key: 'grants', name: 'Grants', about: 'Grants, their budgets and measures', module: 'workforce', objects: ['grant', 'grant_allocation', 'grant_budget_line', 'grant_deliverable', 'grant_expense', 'grant_measure', 'grant_document_item'], by: ['program'] },
  { key: 'supervision', name: 'Supervision', about: 'Supervision sessions and hours toward a license', module: 'clinical', objects: ['supervision_session', 'supervision_hours', 'supervision_assignment'], by: [] },
  { key: 'staff_checkins', name: 'Staff check-ins', about: 'Regular check-ins between supervisors and staff', module: 'workforce', objects: ['staff_checkin'], by: [] },
  { key: 'payment_plans', name: 'Payment plans', about: 'Paying a balance in parts', module: 'billing', objects: ['payment_plan'], by: [] },
  { key: 'sliding_fee', name: 'Sliding fee scale', about: 'Lower fees by household income', module: 'billing', objects: ['sliding_fee_scale', 'sliding_fee_grant'], by: [] },
];
const byObject = new Map<string, FeatureDef[]>(); for (const f of FEATURES) for (const o of f.objects) byObject.set(o, [...(byObject.get(o) ?? []), f]);
export const featureOf = (key: string) => FEATURES.find((f) => f.key === key);
/** `on: false` is off everywhere. The lists hold the programs and sites where it is off. Nothing saved means on, as SupportSync ships it. */
export interface FeatureState { on: boolean; programs_off: string[]; sites_off: string[] }
type AgencyLike = { settings?: Record<string, unknown> | null };
const ids = (v: unknown): string[] => (Array.isArray(v) ? v.filter((x): x is string => typeof x === 'string') : []);
export function featureState(agency: AgencyLike, key: string): FeatureState { const s = ((agency.settings?.features ?? {}) as Record<string, Partial<FeatureState> | undefined>)[key]; return { on: s?.on !== false, programs_off: ids(s?.programs_off), sites_off: ids(s?.sites_off) }; }
/** Record types whose every new record is off for the whole agency, for menus and buttons. */
export const objectsOff = (agency: AgencyLike): string[] => FEATURES.filter((f) => !f.when && !featureState(agency, f.key).on).flatMap((f) => f.objects);

const KEEPS = /\.(view|export|print)$/;
/** Takes the right to start and change things of a feature that is off out of a person's permissions; reading stays. */
export function withoutOff(agency: AgencyLike, permissions: Set<string>, withheld: Map<string, Why>): void {
  for (const f of FEATURES) if (!f.when && !featureState(agency, f.key).on) for (const o of f.objects) for (const p of [...permissions]) if (p.startsWith(`${o}.`) && p.lastIndexOf('.') === o.length && !KEEPS.test(p)) { permissions.delete(p); withheld.set(p, { code: 'switched_off', message: `${f.name}: turned off by your agency. Records on file can still be opened.` }); }
}

export interface FeatureNo { feature: string; message: string; field: string }
/** Why a new record cannot start here, or null. `next` is what would be saved, `was` the record before. Moving a record into a program where the feature is off counts as starting it there. */
export function featureProblem(agency: AgencyLike, object: string, next: Record<string, unknown>, was: Record<string, unknown> | null, names: (kind: 'program' | 'site', id: string) => string): FeatureNo | null {
  for (const f of byObject.get(object) ?? []) {
    const s = featureState(agency, f.key); if (s.on && !s.programs_off.length && !s.sites_off.length) continue; const now = (k: string) => (next[k] !== undefined ? next[k] : was?.[k]); const changed = (k: string) => !was || (next[k] !== undefined && next[k] !== was[k]);
    const starts = !was || (f.when ? changed(f.when.field) : false); if (f.when && now(f.when.field) !== f.when.value) continue;
    if (!s.on && starts) return { feature: f.key, field: f.when?.field ?? 'name', message: `${f.name} are turned off for your agency.`.replace(/(Waitlist|Recall list|Resource directory|Supervision|Sliding fee scale) are/, '$1 is') };
    for (const [kind, off] of [['program', s.programs_off], ['site', s.sites_off]] as const) { const id = now(`${kind}_id`); if (f.by.includes(kind) && typeof id === 'string' && off.includes(id) && (starts || changed(`${kind}_id`))) return { feature: f.key, field: `${kind}_id`, message: `${f.name}: turned off ${kind === 'program' ? 'in' : 'at'} ${names(kind, id)}.` }; }
  }
  return null;
}
