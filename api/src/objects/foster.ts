// Foster care, for an agency that holds a California foster family agency license: resource family homes and the people in
// them, what each home and child still needs, placement requests, placements, visits, hearings, and placement money.
// Homes follow Binti (licensing file and matching); the child's side follows Streamline SmartCare (placement, court, siblings);
// money follows extendedReach (placement days to a county statement and a family payment).
// A home's file never names a child, and a child's record never holds the family's file.
import { dayIn, todayAt, zoneOf } from '../lib/agency-date.js';
import { An, usDay } from '../lib/words.js';
import { ageOn } from '../modules/foster/rules.js';
import { isSystemWrite } from './clinical.js';
import { address, addressKeys, area, bool, date, datetime, email, json, money, multi, num, phone, pick, ref, text, user } from './helpers.js';
import { defineObject, definePicklist as list } from '../platform/registry.js';
import { badRequest, fieldError } from '../lib/errors.js';
import type { Ctx } from '../lib/context.js';
import type { HookContext, ObjectHooks, RecordRow } from '../platform/types.js';

const c = (value: string, label: string, color?: string, closed?: boolean) => ({ value, label, color, closed });

// ----- Lists -----
list('foster_home_status', 'Home status', [c('applicant', 'Applicant', 'blue'), c('submitted', 'Waiting for approval', 'gold'), c('approved', 'Approved', 'green'), c('inactive', 'Inactive', 'gold'), c('denied', 'Denied', 'red', true), c('withdrawn', 'Withdrawn', 'default', true), c('surrendered', 'Surrendered', 'default', true), c('forfeited', 'Forfeited', 'orange', true), c('rescinded', 'Rescinded', 'red', true)], true);
list('foster_home_type', 'Home type', [c('resource_family', 'Resource family'), c('isfc', 'Intensive Services Foster Care (ISFC)'), c('specialized', 'Specialized resource family')], true);
list('foster_person_role', 'Role in the home', [c('applicant', 'Resource parent'), c('adult', 'Adult living in the home'), c('regular', 'Adult regularly in the home'), c('child', 'Child in the home')], true);
list('foster_child_of_home', 'Relationship to the family', ['Biological child', 'Adopted child', 'Child under guardianship', 'Child of a minor or nonminor dependent parent', 'Other child']);
list('foster_scope', 'Applies to', [c('home', 'Home'), c('caregiver', 'Resource parent'), c('adult', 'Every adult in the home'), c('placement', 'Placement')], true);
list('foster_requirement_status', 'Requirement status', [c('needed', 'Needed', 'gold'), c('complete', 'Complete', 'green', true), c('failed', 'Not cleared', 'red'), c('not_applicable', 'Not applicable', 'default', true)], true);
list('foster_training_kind', 'Training type', [c('preapproval', 'Pre-approval'), c('annual', 'Annual'), c('isfc', 'ISFC'), c('first_aid', 'CPR and first aid')], true);
list('foster_need', 'Care needs', ['Medical needs', 'Behavioral health needs', 'Developmental disability', 'Pregnant or parenting', 'Substance use', 'Mobility or wheelchair access', 'Infant care', 'History of running away', 'Sexualized behavior', 'Fire setting', 'LGBTQ+ affirming home']);
list('foster_gender', 'Gender', [c('female', 'Female'), c('male', 'Male'), c('nonbinary', 'Nonbinary')], true);
list('foster_request_status', 'Placement request status', [c('open', 'Open', 'blue'), c('accepted', 'Home accepted', 'gold'), c('placed', 'Placed', 'green', true), c('not_placed', 'Not placed', 'default', true)], true);
list('foster_urgency', 'Urgency', [c('planned', 'Planned'), c('urgent', 'Urgent', 'orange'), c('emergency', 'Emergency', 'red')], true);
list('foster_not_placed', 'Reason not placed', ['No home available', 'Placed by the county elsewhere', 'Placed with a relative', 'Request withdrawn', 'Needs exceed what the agency can offer', 'Other']);
list('foster_offer_status', 'Answer', [c('asked', 'Waiting for answer', 'blue'), c('accepted', 'Accepted', 'green'), c('declined', 'Declined', 'orange', true), c('withdrawn', 'Withdrawn', 'default', true)], true);
list('foster_decline_reason', 'Decline reason', ['No open bed', 'Age', 'Care needs', 'Sibling group too large', 'School or distance', 'Language', 'Family situation', 'No answer', 'Other']);
list('foster_authority', 'Placement authority', ['Court order', 'Protective custody', 'Voluntary placement agreement', 'Nonminor dependent agreement', 'Probation placement order', 'Other']);
list('foster_placement_status', 'Placement status', [c('planned', 'Planned', 'blue'), c('placed', 'Placed', 'green'), c('ended', 'Ended', 'default', true), c('cancelled', 'Canceled', 'default', true)], true);
list('foster_end_reason', 'End reason', [c('reunified', 'Returned to parent or guardian'), c('moved', 'Moved to another home of this agency'), c('relative', 'Moved to a relative'), c('other_agency', 'Moved to another agency or county home'), c('adoption', 'Adoption'), c('guardianship', 'Guardianship'), c('higher_care', 'Moved to a higher level of care'), c('left_care', 'Left foster care as an adult'), c('ran_away', 'Absent and not returned'), c('detained', 'Detained'), c('death', 'Death'), c('other', 'Other')], true);
list('foster_goal', 'Permanency goal', ['Reunification', 'Adoption', 'Legal guardianship', 'Placement with a fit and willing relative', 'Another planned permanent living arrangement', 'Not set by the court yet']);
list('foster_absence_type', 'Absence type', [c('alternative_care', 'Alternative care'), c('family_visit', 'Overnight family visit'), c('hospital', 'Hospital'), c('camp', 'Camp or trip'), c('detention', 'Detention'), c('unauthorized', 'Absent without permission'), c('other', 'Other')], true);
list('foster_day_paid', 'Days are paid', [c('undecided', 'Not decided', 'gold'), c('yes', 'Yes'), c('no', 'No')], true);
list('foster_visit_type', 'Visit type', [c('home', 'Home visit'), c('child', 'Visit with the child'), c('parent', 'Parent visit'), c('sibling', 'Sibling visit'), c('other_family', 'Other family visit')], true);
list('foster_visit_status', 'Visit status', [c('planned', 'Planned', 'blue'), c('held', 'Held', 'green', true), c('missed', 'Missed', 'orange', true), c('cancelled', 'Canceled', 'default', true)], true);
list('foster_supervision', 'Supervision', ['Unsupervised', 'Monitored', 'Supervised by the agency', 'Supervised by the county']);
list('foster_hearing_type', 'Hearing type', ['Detention', 'Jurisdiction', 'Disposition', 'Six-month review', 'Twelve-month permanency', 'Eighteen-month review', 'Selection and implementation (366.26)', 'Post-permanency review', 'Nonminor dependent review', 'Other']);
list('foster_hearing_status', 'Hearing status', [c('scheduled', 'Scheduled', 'blue'), c('held', 'Held', 'green', true), c('continued', 'Continued', 'gold', true), c('vacated', 'Vacated', 'default', true)], true);
list('foster_together', 'Placed together', [c('yes', 'Together', 'green'), c('no', 'Apart', 'gold'), c('not_in_care', 'Not in care')], true);
list('foster_plan_status', 'Corrective action plan status', [c('open', 'Open', 'blue'), c('review', 'Supervisor review requested', 'gold'), c('corrected', 'Corrected', 'green', true), c('dismissed', 'Dismissed', 'default', true)], true);
list('foster_rate_unit', 'Rate per', [c('month', 'Month'), c('day', 'Day')], true);
list('foster_statement_kind', 'Statement type', [c('county', 'County statement', 'blue'), c('family', 'Family payment', 'purple')], true);
list('foster_statement_status', 'Statement status', [c('draft', 'Draft'), c('approved', 'Approved', 'geekblue'), c('sent', 'Sent', 'gold'), c('part_paid', 'Partly paid', 'orange'), c('paid', 'Paid', 'green', true), c('void', 'Void', 'default', true)], true);

// ----- Who sees what -----
/** People who run foster care see every home. A social worker sees the homes they work and the homes where children of their caseload live. */
const homesOf = (homeId: string) => (ctx: Ctx, p: (v: unknown) => string): string | null => {
  if (ctx.can('foster.manage') || ctx.can('foster.pay') || ctx.role.record_access === 'all') return null;
  const me = p(ctx.user.id); const agency = p(ctx.agency.id);
  return `${homeId} in (select h.id from o_foster_home h where h.agency_id = ${agency} and (h.worker_id = ${me} or h.created_by = ${me}) union select fp.home_id from o_foster_placement fp where fp.agency_id = ${agency} and fp.deleted_at is null and fp.status in ('planned','placed') and fp.worker_id = ${me})`;
};
const withHome = homesOf('t.home_id');

/** Nothing is added until the agency has recorded its license and turned foster care on (PROG-236). */
export async function assertFosterOn(ctx: HookContext): Promise<void> {
  const [row] = await ctx.query<{ on: boolean }>(`select coalesce((settings->'foster'->>'on')::boolean, false) as on from agency where id = $1`, [ctx.agencyId]);
  if (!row?.on) throw badRequest('Foster care is off for this agency. An administrator turns it on in Admin.');
}
const kept = (label: string, instead: string): ObjectHooks['beforeDelete'] => () => { throw badRequest(`${An(label)} is kept for the licensing file and cannot be deleted. ${instead}`); };
/** Rows changed through their own steps: once closed, a person cannot type over them. */
const viaSteps = (label: string, closed: (r: RecordRow) => boolean, instead: string, more?: ObjectHooks['beforeSave']): ObjectHooks => ({
  beforeSave: async (ctx, next, existing) => {
    if (!existing) await assertFosterOn(ctx);
    else if (!isSystemWrite(next) && !ctx.system && closed(existing)) throw badRequest(`This ${label} is closed and can no longer be changed.`);
    await more?.(ctx, next, existing);
  },
  beforeDelete: kept(label, instead),
});
const isTrue = (next: Record<string, unknown>, existing: RecordRow | null, key: string) => (next[key] === undefined ? existing?.[key] : next[key]);

// ----- Homes -----
defineObject({
  key: 'foster_home', label: 'Resource family home', plural: 'Resource family homes', group: 'foster', icon: 'home', numberPrefix: 'FH', noClone: true, hidden: true, route: '/foster-care/homes',
  description: 'Resource family homes', nameField: 'name',
  fields: [
    text('name', 'Home name', { required: true, searchable: true }), pick('status', 'Status', 'foster_home_status', { required: true, default: 'applicant', readOnly: true }), pick('home_type', 'Home type', 'foster_home_type', { required: true, default: 'resource_family' }),
    user('worker_id', 'Social worker', { required: true, default: '$me' }), ref('site_id', 'Site', 'site'), date('applied_on', 'Application date', { required: true, default: '$today' }),
    phone('phone', 'Phone'), email('email', 'Email'), ...address(), pick('county', 'County', 'county_ca'), text('school_district', 'School district'),
    num('requested_capacity', 'Requested capacity', { min: 1, max: 6 }), num('min_age', 'Youngest age', { min: 0, max: 21 }), num('max_age', 'Oldest age', { min: 0, max: 21 }), multi('genders', 'Accepts', 'foster_gender'), multi('languages', 'Languages spoken', 'language'),
    multi('needs_accepted', 'Care needs accepted', 'foster_need'), num('siblings_max', 'Largest sibling group', { min: 1, max: 6 }), bool('emergency', 'Takes emergency placements'), bool('alternative_care', 'Offers alternative care'), bool('pets', 'Pets in the home'), bool('smokers', 'Smoking in the home'), area('about', 'About the home'),
    date('on_hold_until', 'No placements until'), text('hold_reason', 'Hold reason'),
    num('capacity', 'Approved capacity', { readOnly: true }), text('capacity_reason', 'Reason for a different capacity', { readOnly: true }), text('dap_reference', 'Documented Alternative Plan', { readOnly: true }), area('conditions', 'Conditions of approval', { readOnly: true }), bool('specific_child', 'Approved for a specific child', { readOnly: true }),
    date('approved_on', 'Approval date', { readOnly: true }), user('approved_by', 'Approved by', { readOnly: true }), date('update_due', 'Approval update due', { readOnly: true }), date('updated_on', 'Last approval update', { readOnly: true }),
    date('inactive_from', 'Inactive from', { readOnly: true }), date('inactive_until', 'Expected end of inactive status', { readOnly: true }), text('inactive_reason', 'Inactive reason', { readOnly: true }), date('ended_on', 'End date', { readOnly: true }), area('ended_reason', 'End reason', { readOnly: true }),
    text('payee_name', 'Payee name'), json('steps', 'Steps', { readOnly: true }), json('status_log', 'Status log', { readOnly: true }),
  ],
  sections: [
    { key: 'main', label: 'Home', columns: 2, fields: ['name', 'home_type', 'worker_id', 'site_id', 'applied_on', 'phone', 'email', ...addressKeys(), 'county', 'school_district', 'payee_name'] },
    { key: 'match', label: 'Placement preferences', columns: 2, fields: ['requested_capacity', 'siblings_max', 'min_age', 'max_age', 'genders', 'languages', 'needs_accepted', 'emergency', 'alternative_care', 'pets', 'smokers', 'on_hold_until', 'hold_reason', 'about'] },
  ],
  listColumns: ['name', 'number', 'status', 'home_type', 'capacity', 'county', 'worker_id', 'update_due'], defaultSort: { field: 'name', dir: 'asc' },
  ownAccessRule: true, rowFilter: homesOf('t.id'),
  hooks: viaSteps('home', (r) => ['denied', 'withdrawn', 'surrendered', 'forfeited', 'rescinded'].includes(String(r.status)), 'End its approval instead.', (_ctx, next, existing) => {
    const lo = isTrue(next, existing, 'min_age'); const hi = isTrue(next, existing, 'max_age');
    if (lo != null && hi != null && Number(lo) > Number(hi)) throw badRequest('Youngest age cannot be more than oldest age.');
  }),
});

defineObject({
  key: 'foster_person', label: 'Household member', plural: 'Household members', group: 'foster', icon: 'team', hidden: true, noClone: true,
  description: 'People living in or regularly in a resource family home', nameTemplate: '{first_name} {last_name}',
  fields: [
    ref('home_id', 'Home', 'foster_home', { required: true }), text('first_name', 'First name', { required: true, searchable: true }), text('last_name', 'Last name', { required: true, searchable: true }), date('date_of_birth', 'Date of birth', { required: true }),
    pick('role', 'Role in the home', 'foster_person_role', { required: true }), pick('child_of_home', 'Relationship to the family', 'foster_child_of_home', { visibleWhen: { field: 'role', in: ['child'] } }),
    phone('phone', 'Phone'), email('email', 'Email'), bool('drives', 'Drives children', { visibleWhen: { field: 'role', in: ['applicant', 'adult', 'regular'] } }), bool('lived_elsewhere', 'Lived in another state in the last 5 years', { visibleWhen: { field: 'role', in: ['applicant', 'adult', 'regular'] } }),
    date('since', 'In the home since'), date('left_on', 'Left the home on'),
  ],
  sections: [{ key: 'main', label: 'Person', columns: 2, fields: ['home_id', 'role', 'first_name', 'last_name', 'date_of_birth', 'child_of_home', 'phone', 'email', 'drives', 'lived_elsewhere', 'since', 'left_on'] }],
  listColumns: ['first_name', 'last_name', 'role', 'date_of_birth', 'phone', 'left_on'], ownAccessRule: true, rowFilter: withHome,
  hooks: { beforeSave: async (ctx, next, existing) => { if (!existing) await assertFosterOn(ctx); if (existing && next.home_id && next.home_id !== existing.home_id) throw badRequest('A person can’t be moved between homes. Add them to the other home instead.');
    const role = String(isTrue(next, existing, 'role')); const born = String(isTrue(next, existing, 'date_of_birth') ?? '').slice(0, 10);
    if (['applicant', 'adult', 'regular'].includes(role) && born && ageOn(born, await todayAt(ctx.query, ctx.agencyId))! < 18) throw fieldError('date_of_birth', role === 'applicant' ? 'A resource parent must be 18 or older. Correct the date of birth or the role.' : 'This person is under 18. Correct the date of birth, or choose Child in the home.'); }, beforeDelete: kept('household member', 'Enter the date they left the home instead.') },
});

defineObject({
  key: 'foster_requirement', label: 'Requirement', plural: 'Requirements', group: 'foster', icon: 'check', hidden: true, noClone: true, dateField: 'due_on',
  description: 'What a home, a person in it, or a placement needs', nameField: 'name',
  fields: [
    text('name', 'Requirement', { required: true, searchable: true }), pick('scope', 'Applies to', 'foster_scope', { required: true, readOnly: true }), text('rule', 'Rule', { readOnly: true }), text('basis', 'Source', { readOnly: true }),
    ref('home_id', 'Home', 'foster_home', { readOnly: true }), ref('person_id', 'Person', 'foster_person', { readOnly: true }), ref('placement_id', 'Placement', 'foster_placement', { readOnly: true }), ref('member_id', 'Member', 'member', { readOnly: true }),
    pick('status', 'Status', 'foster_requirement_status', { required: true, default: 'needed', readOnly: true }), date('due_on', 'Due date', { readOnly: true }), date('done_on', 'Completed date', { readOnly: true }), date('expires_on', 'Expiration date', { readOnly: true }),
    text('reference', 'Reference number', { readOnly: true }), user('verified_by', 'Verified by', { readOnly: true }), area('note', 'Note', { readOnly: true }), bool('blocks', 'Needed for approval', { readOnly: true }), text('source_key', 'Key', { readOnly: true }),
  ],
  sections: [{ key: 'main', label: 'Requirement', columns: 2, fields: ['name', 'scope', 'status', 'basis', 'due_on', 'done_on', 'expires_on', 'reference', 'verified_by', 'note'] }],
  listColumns: ['name', 'status', 'due_on', 'home_id', 'person_id', 'member_id', 'expires_on'], defaultSort: { field: 'due_on', dir: 'asc' },
  ownAccessRule: true, rowFilter: (ctx, p) => { const home = withHome(ctx, p); return home ? `(${home} or t.placement_id in (select fp.id from o_foster_placement fp where fp.agency_id = ${p(ctx.agency.id)} and fp.worker_id = ${p(ctx.user.id)}))` : null; },
  hooks: { beforeSave: (_ctx, next) => { if (!isSystemWrite(next)) throw badRequest('Requirements come from the licensing rules and the agency’s own list. Complete them on the home or placement.'); }, beforeDelete: kept('requirement', 'Mark it not applicable instead.') },
});

defineObject({
  key: 'foster_rule', label: 'Agency requirement', plural: 'Agency requirements', group: 'foster', icon: 'profile', hidden: true, writePermission: 'foster.manage',
  description: 'Requirements the agency adds to the licensing standards', nameField: 'name',
  fields: [
    text('name', 'Requirement', { required: true, searchable: true }), pick('scope', 'Applies to', 'foster_scope', { required: true }), num('due_days', 'Due after', { min: 0, max: 3650, help: 'Days after the application or the start of the placement.' }), num('repeat_months', 'Repeat every', { min: 1, max: 120, help: 'Months. Leave empty if it is done once.' }),
    bool('blocks', 'Needed for approval', { visibleWhen: { field: 'scope', in: ['home', 'caregiver', 'adult'] } }), text('basis', 'Source', { help: 'The contract, county rule or policy.' }), bool('active', 'Active', { default: true }),
  ],
  sections: [{ key: 'main', label: 'Requirement', columns: 2, fields: ['name', 'scope', 'due_days', 'repeat_months', 'blocks', 'basis', 'active'] }], listColumns: ['name', 'scope', 'due_days', 'repeat_months', 'blocks', 'basis', 'active'],
  hooks: { beforeSave: (ctx, _next, existing) => (existing ? undefined : assertFosterOn(ctx)) },
});

defineObject({
  key: 'foster_training', label: 'Resource parent training', plural: 'Resource parent training', items: 'Resource parent trainings', group: 'foster', icon: 'read', hidden: true, dateField: 'completed_on',
  description: 'Training hours of resource parents', nameField: 'topic',
  fields: [
    ref('home_id', 'Home', 'foster_home', { required: true }), ref('person_id', 'Resource parent', 'foster_person', { required: true }), text('topic', 'Topic', { required: true, searchable: true }), pick('kind', 'Training type', 'foster_training_kind', { required: true, default: 'annual' }),
    num('hours', 'Hours', { required: true, min: 0.25, max: 100 }), date('completed_on', 'Completed date', { required: true, max: 0 }), date('expires_on', 'Certificate expires', { visibleWhen: { field: 'kind', in: ['first_aid'] } }), text('provider', 'Trainer or provider'),
  ],
  sections: [{ key: 'main', label: 'Training', columns: 2, fields: ['home_id', 'person_id', 'topic', 'kind', 'hours', 'completed_on', 'expires_on', 'provider'] }],
  listColumns: ['topic', 'person_id', 'kind', 'hours', 'completed_on', 'expires_on'], defaultSort: { field: 'completed_on', dir: 'desc' }, ownAccessRule: true, rowFilter: withHome,
  hooks: { beforeSave: async (ctx, next, existing) => {
    if (!existing) await assertFosterOn(ctx);
    const person = isTrue(next, existing, 'person_id'); const home = isTrue(next, existing, 'home_id');
    const [row] = await ctx.query<{ role: string }>(`select role from o_foster_person where id = $1 and agency_id = $2 and home_id = $3 and deleted_at is null`, [person, ctx.agencyId, home]);
    if (row?.role !== 'applicant') throw badRequest('Choose a resource parent of this home.');
    if (isTrue(next, existing, 'kind') === 'first_aid' && !isTrue(next, existing, 'expires_on')) throw badRequest('Certificate expires is required.');
  } },
});

defineObject({
  key: 'foster_plan', label: 'Home corrective action plan', plural: 'Home corrective action plans', group: 'foster', icon: 'tool', numberPrefix: 'HCP', hidden: true, noClone: true, dateField: 'correct_by',
  description: 'Deficiencies found in a home and how they are corrected', nameTemplate: '{number}',
  fields: [
    ref('home_id', 'Home', 'foster_home', { required: true }), text('standard', 'Standard not met', { required: true }), area('deficiency', 'Deficiency', { required: true }), area('plan', 'Plan of correction', { required: true }), date('served_on', 'Date given to the family', { required: true, default: '$today' }),
    bool('immediate', 'Immediate threat to health or safety'), date('correct_by', 'Correct by', { required: true }), area('interim', 'Interim actions', { help: 'Required when the date is more than 30 days after the family gets the plan.' }), date('follow_up_on', 'Follow-up visit date'),
    pick('status', 'Status', 'foster_plan_status', { required: true, default: 'open', readOnly: true }), date('review_asked_on', 'Review requested', { readOnly: true }), area('review_decision', 'Supervisor decision', { readOnly: true }), user('reviewed_by', 'Reviewed by', { readOnly: true }), date('corrected_on', 'Corrected date', { readOnly: true }), json('steps', 'Steps', { readOnly: true }),
  ],
  sections: [{ key: 'main', label: 'Plan', columns: 2, fields: ['home_id', 'standard', 'deficiency', 'plan', 'served_on', 'immediate', 'correct_by', 'interim', 'follow_up_on'] }],
  listColumns: ['number', 'home_id', 'standard', 'status', 'correct_by', 'corrected_on'], defaultSort: { field: 'correct_by', dir: 'asc' }, ownAccessRule: true, rowFilter: withHome,
  hooks: viaSteps('corrective action plan', (r) => ['corrected', 'dismissed'].includes(String(r.status)), 'Dismiss it instead.', async (_ctx, next, existing) => {
    const { planProblem } = await import('../modules/foster/rules.js');
    const problem = planProblem({ served_on: isTrue(next, existing, 'served_on'), correct_by: isTrue(next, existing, 'correct_by'), immediate: isTrue(next, existing, 'immediate'), interim: isTrue(next, existing, 'interim') });
    if (problem) throw badRequest(problem);
  }),
});

// ----- Placement requests -----
defineObject({
  key: 'foster_request', taggable: true, label: 'Placement request', plural: 'Placement requests', group: 'foster', icon: 'inbox', numberPrefix: 'PR', phi: true, hidden: true, noClone: true, route: '/foster-care/requests', dateField: 'needed_by',
  description: 'Children who need a home', nameTemplate: '{number}',
  fields: [
    ref('member_id', 'Member', 'member', { required: true }), ref('episode_id', 'Episode', 'episode', { readOnly: true }), pick('status', 'Status', 'foster_request_status', { required: true, default: 'open', readOnly: true }), pick('urgency', 'Urgency', 'foster_urgency', { required: true, default: 'planned' }),
    datetime('received_at', 'Date received', { required: true, default: '$now', dates: 'not_future' }), date('needed_by', 'Needed by', { required: true }), user('worker_id', 'Social worker', { required: true, default: '$me' }),
    ref('placing_agency_id', 'Placement agency', 'organization', { required: true }), text('placing_worker', 'Placement worker'), phone('placing_phone', 'Placement worker phone'), email('placing_email', 'Placement worker email'), text('external_id', 'County case number'),
    area('reason', 'Reason for placement', { required: true }), multi('needs', 'Care needs', 'foster_need'), text('level_of_care', 'Level of care'), text('school', 'School'), text('school_district', 'School district'), bool('no_pets', 'Cannot live with pets'), bool('no_smoking', 'Needs a smoke-free home'), bool('no_other_children', 'Must be the only child'), area('notes', 'Matching notes'),
    pick('indian_child', 'Indian child (ICWA)', 'yes_no_unsure'), text('tribe', 'Tribe', { visibleWhen: { field: 'indian_child', in: ['yes'] } }),
    ref('from_placement_id', 'Current placement', 'foster_placement', { readOnly: true }), pick('not_placed_reason', 'Reason not placed', 'foster_not_placed', { readOnly: true }), date('closed_on', 'Closed date', { readOnly: true }), json('steps', 'Steps', { readOnly: true }),
  ],
  sections: [
    { key: 'main', label: 'Request', columns: 2, fields: ['member_id', 'urgency', 'received_at', 'needed_by', 'worker_id', 'reason'] },
    { key: 'agency', label: 'Placement agency', columns: 2, fields: ['placing_agency_id', 'placing_worker', 'placing_phone', 'placing_email', 'external_id'] },
    { key: 'match', label: 'Matching', columns: 2, fields: ['needs', 'level_of_care', 'school', 'school_district', 'no_pets', 'no_smoking', 'no_other_children', 'indian_child', 'tribe', 'notes'] },
  ],
  listColumns: ['number', 'member_id', 'urgency', 'status', 'needed_by', 'placing_agency_id', 'worker_id'], defaultSort: { field: 'needed_by', dir: 'asc' },
  hooks: viaSteps('placement request', (r) => ['placed', 'not_placed'].includes(String(r.status)), 'Close it as not placed instead.', async (ctx, next, existing) => {
    if (next.needed_by !== undefined || next.received_at !== undefined) {
      const received = dayIn(await zoneOf(ctx.query, ctx.agencyId), new Date(String(isTrue(next, existing, 'received_at'))));
      if (String(isTrue(next, existing, 'needed_by')).slice(0, 10) < received) throw fieldError('needed_by', `Needed by is before the request was received on ${usDay(received)}. Correct one of the two dates.`);
    }
    if (existing) return;
    const [open] = await ctx.query<{ number: string }>(`select number from o_foster_request where agency_id = $1 and member_id = $2 and deleted_at is null and status in ('open','accepted') limit 1`, [ctx.agencyId, next.member_id]);
    if (open) throw badRequest(`${open.number} is already open for this member.`);
  }),
});

defineObject({
  key: 'foster_offer', label: 'Home contacted', plural: 'Homes contacted', group: 'foster', icon: 'phone', phi: true, hidden: true, noClone: true, dateField: 'asked_at',
  description: 'Homes asked about a placement request', nameTemplate: '{home_id}',
  fields: [
    ref('request_id', 'Placement request', 'foster_request', { required: true, readOnly: true }), ref('member_id', 'Member', 'member', { required: true, readOnly: true }), ref('home_id', 'Home', 'foster_home', { required: true, readOnly: true }), pick('status', 'Answer', 'foster_offer_status', { required: true, default: 'asked', readOnly: true }),
    datetime('asked_at', 'Asked', { readOnly: true }), user('asked_by', 'Requested by', { readOnly: true }), datetime('answered_at', 'Answered', { readOnly: true }), pick('decline_reason', 'Decline reason', 'foster_decline_reason', { readOnly: true }), area('conflicts', 'Conflicts', { readOnly: true }), area('override_reason', 'Reason for asking anyway', { readOnly: true }), area('note', 'Note', { readOnly: true }),
  ],
  sections: [{ key: 'main', label: 'Contact', columns: 2, fields: ['request_id', 'home_id', 'status', 'asked_at', 'asked_by', 'answered_at', 'decline_reason', 'conflicts', 'override_reason', 'note'] }],
  listColumns: ['home_id', 'status', 'asked_at', 'asked_by', 'answered_at', 'decline_reason'], defaultSort: { field: 'asked_at', dir: 'desc' },
  hooks: { beforeSave: (_ctx, next) => { if (!isSystemWrite(next)) throw badRequest('Ask a home from the placement request.'); }, beforeDelete: kept('contact with a home', 'Withdraw it instead.') },
});

// ----- Placements -----
defineObject({
  key: 'foster_placement', taggable: true, label: 'Placement', plural: 'Placements', group: 'foster', icon: 'home', numberPrefix: 'PL', phi: true, hidden: true, noClone: true, route: '/foster-care/placements', dateField: 'start_on',
  description: 'Children placed in resource family homes', nameTemplate: '{number}',
  fields: [
    ref('member_id', 'Member', 'member', { required: true, readOnly: true }), ref('episode_id', 'Episode', 'episode', { readOnly: true }), ref('request_id', 'Placement request', 'foster_request', { readOnly: true }), ref('home_id', 'Home', 'foster_home', { required: true, readOnly: true }), ref('previous_id', 'Previous placement', 'foster_placement', { readOnly: true }),
    pick('status', 'Status', 'foster_placement_status', { required: true, default: 'planned', readOnly: true }), user('worker_id', 'Social worker', { required: true }), user('backup_worker_id', 'Backup social worker'), date('start_on', 'Start date', { readOnly: true }), date('end_on', 'End date', { readOnly: true }), date('expected_end_on', 'Expected end date'),
    ref('placing_agency_id', 'Placement agency', 'organization'), text('placing_worker', 'Placement worker'), phone('placing_phone', 'Placement worker phone'), email('placing_email', 'Placement worker email'), text('external_id', 'County case number'), text('state_id', 'State system ID'),
    pick('authority', 'Placement authority', 'foster_authority'), date('authority_on', 'Authority date'), text('court', 'Court'), text('court_case', 'Court case number'), text('attorney', 'Child’s attorney'), text('representative', 'Authorized representative'),
    pick('goal', 'Permanency goal', 'foster_goal'), pick('concurrent_goal', 'Concurrent goal', 'foster_goal'), date('goal_on', 'Goal date'), area('visit_order', 'Visitation order', { help: 'Who may and may not visit.' }), text('level_of_care', 'Level of care'),
    text('school', 'School'), text('grade', 'Grade'), date('enrolled_school_on', 'School enrollment date'), bool('iep', 'Has an IEP or 504 plan'), ref('rate_id', 'Rate', 'foster_rate'),
    date('notice_on', 'Removal notice date', { readOnly: true }), text('notice_to', 'Removal notice sent to', { readOnly: true }), area('notice_reason', 'Removal reason', { readOnly: true }), area('transition_plan', 'Transition plan', { readOnly: true }),
    pick('end_reason', 'End reason', 'foster_end_reason', { readOnly: true }), text('released_to', 'Released to', { readOnly: true }), text('released_relationship', 'Relationship', { readOnly: true }), text('released_address', 'Address', { readOnly: true }), date('representative_told_on', 'Authorized representative told', { readOnly: true }), area('end_note', 'End note', { readOnly: true }), json('steps', 'Steps', { readOnly: true }),
  ],
  sections: [
    { key: 'main', label: 'Placement', columns: 2, fields: ['member_id', 'home_id', 'start_on', 'expected_end_on', 'worker_id', 'backup_worker_id', 'level_of_care', 'rate_id'] },
    { key: 'authority', label: 'Authority', columns: 2, fields: ['placing_agency_id', 'placing_worker', 'placing_phone', 'placing_email', 'external_id', 'state_id', 'authority', 'authority_on', 'court', 'court_case', 'attorney', 'representative'] },
    { key: 'plan', label: 'Permanency and visits', columns: 2, fields: ['goal', 'concurrent_goal', 'goal_on', 'visit_order'] }, { key: 'school', label: 'School', columns: 2, fields: ['school', 'grade', 'enrolled_school_on', 'iep'] },
  ],
  listColumns: ['number', 'member_id', 'home_id', 'status', 'start_on', 'end_on', 'worker_id', 'placing_agency_id'], defaultSort: { field: 'start_on', dir: 'desc' },
  hooks: viaSteps('placement', (r) => r.status === 'cancelled', 'End or cancel it instead.', async (_ctx, next, existing) => { if (!existing && !isSystemWrite(next)) throw badRequest('Start a placement from its placement request.'); }),
});

defineObject({
  key: 'foster_absence', label: 'Absence', plural: 'Absences', group: 'foster', icon: 'export', phi: true, hidden: true, noClone: true, dateField: 'from_on',
  description: 'Days a child is away from the home', nameTemplate: '{type} {from_on}',
  fields: [
    ref('placement_id', 'Placement', 'foster_placement', { required: true }), ref('member_id', 'Member', 'member', { required: true }), pick('type', 'Absence type', 'foster_absence_type', { required: true }), datetime('from_at', 'Left', { required: true }), datetime('to_at', 'Returned'), date('from_on', 'First day', { readOnly: true }), date('to_on', 'Last day', { readOnly: true }),
    ref('with_home_id', 'Alternative care home', 'foster_home', { visibleWhen: { field: 'type', in: ['alternative_care'] } }), text('caregiver', 'Caregiver', { visibleWhen: { field: 'type', in: ['alternative_care', 'family_visit', 'camp', 'other'] } }), text('place', 'Place'), area('reason', 'Reason'),
    user('approved_by', 'Approved by', { help: 'Alternative care longer than 72 hours needs the social worker’s approval.' }), pick('paid', 'Days are paid', 'foster_day_paid', { required: true, default: 'undecided' }), text('paid_basis', 'Payment source', { help: 'The county rule or contract.', visibleWhen: { field: 'paid', in: ['yes', 'no'] } }),
  ],
  sections: [{ key: 'main', label: 'Absence', columns: 2, fields: ['placement_id', 'member_id', 'type', 'from_at', 'to_at', 'with_home_id', 'caregiver', 'place', 'reason', 'approved_by', 'paid', 'paid_basis'] }],
  listColumns: ['type', 'from_at', 'to_at', 'place', 'paid', 'approved_by'], defaultSort: { field: 'from_at', dir: 'desc' },
  hooks: { beforeSave: async (ctx, next, existing) => { if (!existing) await assertFosterOn(ctx); const { checkAbsence } = await import('../modules/foster/checks.js'); await checkAbsence(ctx, next, existing); } },
});

defineObject({
  key: 'foster_visit', taggable: true, label: 'Foster care visit', plural: 'Foster care visits', group: 'foster', icon: 'car', numberPrefix: 'FV', phi: true, hidden: true, noClone: true, dateField: 'start_at',
  description: 'Home visits and family visits', nameTemplate: '{number}',
  fields: [
    pick('type', 'Visit type', 'foster_visit_type', { required: true }), ref('home_id', 'Home', 'foster_home'), ref('placement_id', 'Placement', 'foster_placement'), ref('member_id', 'Member', 'member'), pick('status', 'Status', 'foster_visit_status', { required: true, default: 'planned' }),
    datetime('start_at', 'Start', { required: true }), datetime('end_at', 'End'), user('worker_id', 'Social worker', { required: true, default: '$me' }), text('place', 'Location', { required: true }), text('present', 'People present', { visibleWhen: { field: 'status', in: ['held'] } }), pick('supervision', 'Supervision', 'foster_supervision', { visibleWhen: { field: 'type', in: ['parent', 'sibling', 'other_family'] } }),
    area('summary', 'Summary', { visibleWhen: { field: 'status', in: ['held'] } }), area('concerns', 'Concerns', { visibleWhen: { field: 'status', in: ['held'] } }), area('resolution', 'How concerns were resolved', { visibleWhen: { field: 'status', in: ['held'] } }), bool('copy_given', 'Copy given to the family', { visibleWhen: { field: 'status', in: ['held'] } }), text('missed_reason', 'Reason', { visibleWhen: { field: 'status', in: ['missed', 'cancelled'] } }),
    ref('event_id', 'Calendar entry', 'calendar_event', { readOnly: true }),
  ],
  sections: [{ key: 'main', label: 'Visit', columns: 2, fields: ['type', 'status', 'home_id', 'placement_id', 'member_id', 'start_at', 'end_at', 'worker_id', 'place', 'supervision', 'present', 'summary', 'concerns', 'resolution', 'copy_given', 'missed_reason'] }],
  listColumns: ['number', 'type', 'start_at', 'status', 'worker_id', 'place'], defaultSort: { field: 'start_at', dir: 'desc' },
  // A visit about a child is part of the child's record and follows the caseload; a visit about the home follows the home.
  rowFilter: (ctx, p) => { const home = withHome(ctx, p); return home ? `(t.member_id is not null or ${home})` : null; },
  hooks: { beforeSave: async (ctx, next, existing) => { if (!existing) await assertFosterOn(ctx); const { checkVisit } = await import('../modules/foster/checks.js'); await checkVisit(ctx, next, existing); }, beforeDelete: (_ctx, r) => { if (r.status === 'held') throw badRequest('You can’t delete a completed visit. It’s part of the record.'); } },
});

defineObject({
  key: 'foster_hearing', taggable: true, label: 'Hearing', plural: 'Hearings', group: 'foster', icon: 'bank', phi: true, hidden: true, noClone: true, dateField: 'at',
  description: 'Court hearings', nameTemplate: '{type} {at}',
  fields: [
    ref('member_id', 'Member', 'member', { required: true }), ref('placement_id', 'Placement', 'foster_placement'), pick('type', 'Hearing type', 'foster_hearing_type', { required: true }), datetime('at', 'Date and time', { required: true }), text('court', 'Court'), text('department', 'Department'), text('court_case', 'Court case number'), user('worker_id', 'Social worker', { required: true, default: '$me' }),
    pick('status', 'Status', 'foster_hearing_status', { required: true, default: 'scheduled' }), area('orders', 'Orders', { visibleWhen: { field: 'status', in: ['held', 'continued'] } }), date('next_on', 'Next hearing date', { visibleWhen: { field: 'status', in: ['held', 'continued'] } }), ref('event_id', 'Calendar entry', 'calendar_event', { readOnly: true }),
  ],
  sections: [{ key: 'main', label: 'Hearing', columns: 2, fields: ['member_id', 'placement_id', 'type', 'at', 'court', 'department', 'court_case', 'worker_id', 'status', 'orders', 'next_on'] }],
  listColumns: ['type', 'at', 'status', 'court', 'worker_id', 'next_on'], defaultSort: { field: 'at', dir: 'desc' }, hooks: { beforeSave: (ctx, _next, existing) => (existing ? undefined : assertFosterOn(ctx)) },
});

defineObject({
  key: 'foster_sibling', label: 'Sibling', plural: 'Siblings', group: 'foster', icon: 'team', phi: true, hidden: true, noClone: true,
  description: 'Brothers and sisters of a child in care', nameField: 'name',
  fields: [
    ref('member_id', 'Member', 'member', { required: true }), ref('sibling_id', 'Sibling on file', 'member', { help: 'When the sibling is also a member here.' }), text('name', 'Name', { required: true, searchable: true }), date('date_of_birth', 'Date of birth'),
    pick('together', 'Placed together', 'foster_together', { required: true }), bool('keep_together', 'Must be placed together'), text('lives_at', 'Where they live'), area('apart_reason', 'Reason placed apart', { visibleWhen: { field: 'together', in: ['no'] } }), area('contact_plan', 'Contact plan'),
  ],
  sections: [{ key: 'main', label: 'Sibling', columns: 2, fields: ['member_id', 'sibling_id', 'name', 'date_of_birth', 'together', 'keep_together', 'lives_at', 'apart_reason', 'contact_plan'] }], listColumns: ['name', 'date_of_birth', 'together', 'keep_together', 'lives_at'],
  hooks: { beforeSave: async (ctx, next, existing) => {
    if (!existing) await assertFosterOn(ctx);
    if (isTrue(next, existing, 'sibling_id') && isTrue(next, existing, 'sibling_id') === isTrue(next, existing, 'member_id')) throw badRequest('Choose the sibling, not the member.');
    if (isTrue(next, existing, 'together') === 'no' && !isTrue(next, existing, 'apart_reason')) throw badRequest('Reason placed apart is required.');
  } },
});

// ----- Money -----
defineObject({
  key: 'foster_rate', label: 'Placement rate', plural: 'Placement rates', group: 'foster', icon: 'dollar', hidden: true, writePermission: 'foster.pay', dateField: 'effective_from',
  description: 'What a county pays for a placement and what the family receives', nameField: 'name',
  fields: [
    text('name', 'Rate name', { required: true, searchable: true }), pick('home_type', 'Home type', 'foster_home_type'), ref('placing_agency_id', 'Placement agency', 'organization'), text('level_of_care', 'Level of care'), pick('unit', 'Rate per', 'foster_rate_unit', { required: true, default: 'month' }),
    money('county_amount', 'County pays', { required: true, min: 0 }), money('family_amount', 'Family receives', { required: true, min: 0 }), text('family_more_reason', 'Reason the family receives more', { help: 'Only when the family receives more than the county pays.' }), date('effective_from', 'Effective from', { required: true }), date('effective_to', 'Effective to'), text('source', 'Source', { required: true, help: 'The rate letter or contract, with its date.' }), date('confirmed_on', 'Confirmed date', { readOnly: true }), user('confirmed_by', 'Confirmed by', { readOnly: true }), user('amounts_by', 'Amounts entered by', { readOnly: true }),
  ],
  sections: [{ key: 'main', label: 'Rate', columns: 2, fields: ['name', 'home_type', 'placing_agency_id', 'level_of_care', 'unit', 'county_amount', 'family_amount', 'family_more_reason', 'effective_from', 'effective_to', 'source'] }],
  listColumns: ['name', 'unit', 'county_amount', 'family_amount', 'effective_from', 'effective_to', 'confirmed_on'], defaultSort: { field: 'effective_from', dir: 'desc' },
  hooks: { beforeSave: async (ctx, next, existing) => {
    if (!existing) await assertFosterOn(ctx);
    const to = isTrue(next, existing, 'effective_to'); if (to && String(to).slice(0, 10) < String(isTrue(next, existing, 'effective_from')).slice(0, 10)) throw badRequest('Effective to cannot be before effective from.');
    const more = Math.round((Number(isTrue(next, existing, 'family_amount')) - Number(isTrue(next, existing, 'county_amount'))) * 100) / 100;
    if (!isSystemWrite(next) && more > 0 && !String(isTrue(next, existing, 'family_more_reason') ?? '').trim()) throw fieldError('family_more_reason', `The family receives $${more.toFixed(2)} more than the county pays. Correct the amounts, or enter the reason.`);
    // Changing an amount takes back the confirmation: another person checks the new one against its source.
    if (!isSystemWrite(next) && (!existing || ['county_amount', 'family_amount', 'unit', 'effective_from', 'source'].some((k) => next[k] !== undefined && String(next[k] ?? '') !== String(existing[k] ?? '')))) { next.confirmed_on = null; next.confirmed_by = null; next.amounts_by = ctx.userId; }
  } },
});

defineObject({
  key: 'foster_statement', label: 'Placement statement', plural: 'Placement statements', group: 'foster', icon: 'dollar', numberPrefix: 'PS', hidden: true, noClone: true, route: '/foster-care/statements', dateField: 'period_from',
  description: 'Monthly county statements and family payments', nameTemplate: '{number}',
  fields: [
    pick('kind', 'Statement type', 'foster_statement_kind', { required: true, readOnly: true }), ref('organization_id', 'Placement agency', 'organization', { readOnly: true }), ref('home_id', 'Home', 'foster_home', { readOnly: true }), date('period_from', 'From', { readOnly: true }), date('period_to', 'To', { readOnly: true }),
    pick('status', 'Status', 'foster_statement_status', { required: true, default: 'draft', readOnly: true }), num('days', 'Days', { readOnly: true }), money('total', 'Total', { readOnly: true }), user('prepared_by', 'Prepared by', { readOnly: true }), user('approved_by', 'Approved by', { readOnly: true }), date('approved_on', 'Approved date', { readOnly: true }),
    date('sent_on', 'Sent date', { readOnly: true }), date('paid_on', 'Paid date', { readOnly: true }), money('paid_amount', 'Amount paid', { readOnly: true }), money('balance', 'Still to pay', { readOnly: true }), json('payments', 'Payments', { readOnly: true }), text('reference', 'Payment reference', { readOnly: true }), text('void_reason', 'Void reason', { readOnly: true }), json('lines', 'Lines', { readOnly: true }), json('steps', 'Steps', { readOnly: true }),
  ],
  sections: [{ key: 'main', label: 'Statement', columns: 2, fields: ['kind', 'organization_id', 'home_id', 'period_from', 'period_to', 'days', 'total', 'prepared_by', 'approved_by', 'approved_on', 'sent_on', 'paid_on', 'paid_amount', 'balance', 'reference', 'void_reason'] }],
  listColumns: ['number', 'kind', 'organization_id', 'home_id', 'period_from', 'days', 'total', 'balance', 'status'], defaultSort: { field: 'period_from', dir: 'desc' },
  ownAccessRule: true, rowFilter: (ctx) => (ctx.can('foster.pay') || ctx.can('foster.manage') ? null : 'false'),
  hooks: { beforeSave: (_ctx, next) => { if (!isSystemWrite(next)) throw badRequest('Prepare statements from the Payments tab.'); }, beforeDelete: kept('statement', 'Void it instead.') },
});

// Lists used only by steps.
list('foster_update_reason', 'Update reason', [c('due', '24-month update'), c('change', 'Significant change in the home'), c('moved', 'The family moved')], true);
list('foster_end_type', 'Reason approval ended', [c('surrendered', 'Surrendered by the family'), c('forfeited', 'Forfeited'), c('rescinded', 'Rescinded by the agency')], true);
list('foster_plan_decision', 'Review decision', [c('keep', 'Keep or change the plan'), c('dismiss', 'Dismiss the plan')], true);
