// What happens to work in progress when a module ends. Records stay and can be read and exported; background work of the module stops;
// what was still open is counted, shown before the change is confirmed, and given to the agency's administrators as a task on the day
// it ends. Work the agency must still finish by law or contract stays possible until it is done. Nothing stops in silence. Research: CONS-134, CONS-202 to CONS-207.
import { query } from '../../db/client.js';
import { dayIn } from '../../lib/agency-date.js';
import { now } from '../../lib/clock.js';
import { registerDdl } from '../../platform/ddl.js';
import { tableOf } from '../../platform/ddl.js';
import { audit } from '../../platform/audit.js';
import { allObjects } from '../../platform/registry.js';
import { catalogEntry, MODULE_CATALOG } from './entitlements.js';
import { holding, moduleOfObject } from './holdings.js';
registerDdl(`create table if not exists pc_ending (agency_id uuid not null references agency(id) on delete cascade, module text not null, ended_on date not null, open jsonb not null, told_at timestamptz not null, primary key (agency_id, module))`, `create table if not exists pc_package_request (id uuid primary key default gen_random_uuid(), agency_id uuid not null references agency(id) on delete cascade, text text not null, asked_by_name text not null, asked_at timestamptz not null, done_at timestamptz, done_by_name text, answer text)`);
const o_ = (label, path, table, where, more = {}) => ({ label, path, table: `o_${table}`, where, ...more });
const must = { duty: true };
/** Plan files whose period had begun: due, and not sent. */
const planFilesDue = async (agencyId, last) => { const [{ calendar }, { systemCtx }] = await Promise.all([import('../../routes/exchange.js'), import('../workflow/store.js')]); const ctx = await systemCtx(agencyId); const items = (await calendar(ctx, dayIn(ctx.agency.timezone))); return items.filter((i) => i.direction === 'outbound' && i.state !== 'done' && (!last || String(i.periodStart ?? '') <= last)).length; };
const OUTCOME = {
    crm: { stays: 'Leads, opportunities and campaigns stay readable. Organizations and contacts keep working.', stops: 'Lead forms close.', open: [o_('open leads', '/o/lead', 'lead', `result = 'open'`), o_('open opportunities', '/o/opportunity', 'opportunity', `result = 'open'`), o_('campaigns running', '/o/campaign', 'campaign', `status in ('planned', 'active')`)] },
    scheduling: { stays: 'Booked appointments stay and can be completed, moved or canceled. Their reminders go out.', stops: 'No new appointments. Booking pages close.', open: [o_('appointments booked', '/calendar', 'calendar_event', `kind = 'appointment' and rrule is null and start_at > :now and status in ('requested', 'scheduled', 'confirmed')`, must), o_('past appointments without an outcome', '/calendar', 'calendar_event', `kind = 'appointment' and rrule is null and start_at <= :now and status in ('requested', 'scheduled', 'confirmed', 'checked_in', 'in_session')`, must), o_('repeating appointments', '/calendar', 'calendar_event', `kind = 'appointment' and rrule is not null and series_id is null and (series_until is null or series_until > :now)`), o_('appointment requests to answer', '/o/appointment_request', 'appointment_request', `status in ('open', 'proposed')`, must), o_('people on the waitlist', '/o/waitlist_entry', 'waitlist_entry', `status in ('waiting', 'offered')`)] },
    clinical: { stays: 'Notes, assessments, care plans and medications stay readable. State deadlines after a hospital stay and medication passes go on while they are open.', stops: 'No new care plans, orders or referrals out.', open: [o_('notes not signed', '/clinical/notes', 'note', `status in ('draft', 'pending_cosign')`, must), o_('assessments and forms not finished', '/o/form_response', 'form_response', `status = 'draft'`), o_('care plans waiting for approval', '/o/care_plan', 'care_plan', `status = 'in_review'`, must), o_('care plans in draft', '/o/care_plan', 'care_plan', `status in ('draft', 'returned')`), o_('hospital stays being followed', '/o/transition_event', 'transition_event', `status = 'open'`, must), o_('medication orders in effect', '/o/med_order', 'med_order', `status in ('unsigned', 'unchecked', 'active', 'held')`, must), o_('orders without a final result', '/o/clinical_order', 'clinical_order', `status not in ('completed', 'cancelled')`, must), o_('outgoing referrals not closed', '/o/referral_out', 'referral_out', `closed_on is null and coalesce(loop_status, '') <> 'loop_closed'`, must)] },
    documents: { stays: 'Documents stay readable and can be downloaded. Documents out for signature can be signed.', stops: 'No new templates or signature requests.', open: [o_('signature requests waiting', '/o/signature_request', 'signature_request', `status in ('sent', 'viewed', 'partly_signed')`, must), o_('health plan forms not finished', '/o/plan_form', 'plan_form', `status in ('draft', 'finalized')`, must), o_('health plan forms waiting for the plan', '/o/plan_form', 'plan_form', `status = 'sent'`, must)] },
    messaging: { stays: 'Conversations stay readable, and open ones can be answered. Reminders of booked appointments go out.', stops: 'No new conversations. Scheduled broadcasts are canceled.', open: [o_('conversations waiting for a reply', '/inbox', 'conversation', `status <> 'closed' and merged_into_id is null and waiting_since is not null`, must), o_('conversations open', '/inbox', 'conversation', `status <> 'closed' and merged_into_id is null`), o_('broadcasts scheduled', '/messages', 'broadcast', `status in ('scheduled', 'sending')`)] },
    eligibility: { stays: 'Coverage and authorizations stay readable. Requests already sent can be followed to the decision.', stops: 'No eligibility checks and no new requests. Reminders before an authorization ends stop.', open: [o_('authorization requests not decided', '/authorizations', 'authorization', `status in ('draft', 'proposed', 'submitted', 'pended')`, must), o_('authorizations in effect', '/authorizations', 'authorization', `status in ('approved', 'partial') and (end_date is null or end_date >= :today)`), o_('coverage changes to review', '/o/coverage_change', 'coverage_change', `status = 'open'`, must), o_('services without an authorization', '/o/auth_flag', 'auth_flag', `state = 'open'`, must)] },
    billing: { stays: 'Charges, claims and remittances stay readable. Services up to the last day can be billed, followed and paid.', stops: 'No billing of later services. No new payment plans. Automatic payments stop.', open: [
            o_('charges not billed', '/billing/charges', 'service_line', `claim_id is null and status in ('ready', 'held')`, { duty: true, day: 'service_date' }), o_('claims not sent', '/billing/claims', 'claim', `status in ('draft', 'approved')`, must), o_('claims waiting for the payer', '/billing/claims', 'claim', `status in ('submitted', 'accepted')`, must), o_('claims rejected or processed and not closed', '/billing/claims', 'claim', `status in ('rejected', 'adjudicated')`, must), o_('denials and other claim follow-up', '/o/work_item', 'work_item', `status not in ('resolved', 'written_off')`, must),
            o_('remittances not posted or reconciled', '/o/remittance', 'remittance', `status <> 'reconciled'`, must), o_('payment batches not posted', '/o/payment_batch', 'payment_batch', `status = 'open'`, must), o_('overpayments to return', '/o/overpayment_case', 'overpayment_case', `status in ('open', 'confirmed', 'notice_sent')`, must), o_('statements ready to send', '/o/member_statement', 'member_statement', `status = 'ready'`), o_('payment plans running', '/billing/member-accounts', 'payment_plan', `status = 'active'`)
        ] },
    exchange: { stays: 'Files received and sent stay readable. Files due for periods up to the last day can be made and sent, with their reminders.', stops: 'No files for later periods.', open: [{ label: 'plan files due and not sent', path: '/exchange', duty: true, count: planFilesDue }, o_('files made or corrected and not sent', '/exchange', 'exchange_file', `direction = 'outbound' and status in ('draft', 'awaiting_approval', 'approved', 'generated', 'rejected')`, must), o_('files sent and not confirmed by the plan', '/exchange', 'exchange_file', `direction = 'outbound' and status = 'sent'`, must), o_('files received and not applied', '/exchange', 'exchange_file', `direction = 'inbound' and status in ('received', 'checked')`, must)] },
    workflow: { stays: 'Workflows already running finish, with their steps, approvals and deadlines.', stops: 'No new workflow starts. Automation rules stop.', open: [{ label: 'workflows running', path: '/setup/workflows', table: 'wf_instance', where: `status = 'active'`, duty: true, soft: false, day: 'started_at' }, { label: 'approvals waiting', path: '/setup/approvals', table: 'approval_request', where: `status = 'pending'`, duty: true, soft: false, day: 'submitted_at' }, { label: 'automation rules on', path: '/setup/automation', table: 'auto_rule', where: 'enabled' }] },
    reports: { stays: 'Saved reports stay. Reports required by a plan, the state or the federal government can still be prepared, approved and sent.', stops: 'Scheduled reports stop.', open: [{ label: 'required reports not sent', path: '/reports/required', table: 'required_report_period', where: `status <> 'sent'`, soft: false, day: 'period_start' }, { label: 'scheduled reports', path: '/reports/schedules', table: 'report_schedule', where: 'paused = false' }] },
    portal: { stays: 'Members’ records stay with the agency. Members ask staff for their records.', stops: 'The member website closes for this agency’s members.', open: [{ label: 'members with an account', path: '/o/member', table: 'portal_account', where: 'closed_at is null', soft: false }, o_('members waiting for an answer to a message', '/inbox', 'conversation', `status <> 'closed' and merged_into_id is null and waiting_since is not null and exists (select 1 from msg_message x where x.thread_id = o_conversation.id and x.channel = 'secure' and x.direction = 'in' and x.deleted_at is null)`), { label: 'to-dos with members', path: '/o/member', table: 'portal_todo', where: `status not in ('verified', 'cancelled')`, soft: false }, { label: 'records requests from members', path: '/compliance', table: 'portal_records_request', where: `status = 'received'`, soft: false }] },
    compliance: { stays: 'Policies and their signatures stay readable. Incidents, grievances, records requests, corrective actions, compliance duties and legal holds keep working.', stops: 'No new policies.', open: [o_('incidents open', '/compliance', 'incident_report', `status <> 'closed'`), o_('grievances open', '/compliance', 'grievance', `status <> 'closed'`), o_('privacy incidents open', '/compliance', 'privacy_incident', `stage <> 'closed' and practice is not true`), o_('records requests open', '/compliance', 'records_request', `status not in ('completed', 'denied', 'withdrawn')`), o_('corrective actions open', '/compliance', 'corrective_action', `status in ('open', 'done')`), o_('compliance duties overdue', '/compliance', 'compliance_duty', `active and next_due < :today`), o_('policies in draft', '/compliance', 'policy', `status = 'draft'`)] },
    workforce: { stays: 'Time cards, credentials, training and grants stay readable. Hours and expenses up to the last day can be corrected and approved.', stops: 'No new grants, courses or checklists.', open: [o_('time cards not approved', '/time', 'time_card', `coalesce(status, '') <> 'approved'`, { duty: true, day: 'period_start' }), o_('expenses not approved', '/time', 'staff_expense', `status in ('draft', 'submitted', 'returned')`, must), o_('time off requests to answer', '/o/time_off_request', 'time_off_request', `decided_at is null and coalesce(status, '') not in ('cancelled', 'withdrawn')`, must), o_('grant deliverables due', '/o/grant_deliverable', 'grant_deliverable', `delivered_on is null and coalesce(status, '') not in ('done', 'delivered', 'accepted', 'cancelled')`, must)] },
    foster: { stays: 'Homes, placements and statements stay readable. Children in placement keep their visits, hearings, checks and reminders until each placement ends.', stops: 'No new placement requests, placements or homes.', open: [o_('placements now', '/foster', 'foster_placement', `status in ('planned', 'placed') and end_on is null`, must), o_('placement requests open', '/foster', 'foster_request', `status in ('open', 'accepted')`, must), o_('home applications open', '/foster', 'foster_home', `status = 'applicant'`), o_('placement statements not paid', '/foster', 'foster_statement', `status in ('draft', 'approved', 'sent')`, must)] },
    'forms.statewide_prefill': { stays: 'Forms already filled stay readable.', stops: 'Statewide forms open empty.', open: [] },
    assistant: { stays: 'Earlier conversations stay with the person who had them.', stops: 'The assistant, writing help and prepared drafts stop.', open: [{ label: 'prepared drafts not used', path: '/', table: 'ai_draft', where: `status = 'ready' and decided_at is null`, soft: false }] },
    telehealth: { stays: 'Recordings and transcripts stay readable.', stops: 'No new video visits or recordings.', open: [{ label: 'video visits without an outcome', path: '/calendar', table: 'video_visit', where: `ended_at is not null and outcome is null`, soft: false }] },
};
/** How many of one kind are open. With a last day, only what was there by then. A count that cannot be read is an error, never "none". */
async function openOf(agencyId, x, last) {
    if (x.count)
        return x.count(agencyId, last);
    const values = [agencyId];
    let where = `(${x.where})`;
    if (where.includes(':now')) {
        values.push(now());
        where = where.replaceAll(':now', `$${values.length}::timestamptz`);
    }
    if (where.includes(':today')) {
        values.push(now());
        where = where.replaceAll(':today', `agency_day($1, $${values.length}::timestamptz)`);
    }
    if (last) {
        values.push(last);
        const day = x.day ?? 'created_at';
        where += ` and ${/_at$/.test(day) ? `agency_day($1, ${day})` : day} <= $${values.length}::date`;
    }
    const [r] = await query(`select count(*)::int as n from ${x.table} where agency_id = $1${x.soft === false ? '' : ' and deleted_at is null'} and ${where}`, values);
    return r.n;
}
/** What a module leaves behind in one agency, by kind. */
export async function endingOf(agencyId, module) {
    const o = OUTCOME[module];
    const open = [];
    for (const x of o?.open ?? []) {
        const n = await openOf(agencyId, x, null);
        if (n)
            open.push({ label: x.label, path: x.path, n, duty: Boolean(x.duty) });
    }
    return { module, name: catalogEntry(module)?.name ?? module, stays: o?.stays ?? '', stops: o?.stops ?? '', open };
}
/** The duties of an ended module that were there on its last day and are not finished. */
export async function dutiesLeft(agencyId, module, last) { let n = 0; for (const x of OUTCOME[module]?.open ?? [])
    if (x.duty)
        n += await openOf(agencyId, x, last); return n; }
export const OUTCOME_KEYS = Object.keys(OUTCOME);
/** Modules that have duties; the same list decides in holdings.ts, and a test compares the two. */
export const DUTY_KEYS = Object.entries(OUTCOME).filter(([, o]) => o.open.some((x) => x.duty)).map(([k]) => k);
/** Modules a change of package takes away. */
export const lostModules = (before, after) => MODULE_CATALOG.filter((m) => m.scope === 'tenant' && !m.neverGated && (!before || before.modules[m.key]?.on) && !after.modules[m.key]?.on).map((m) => m.key);
/** Whether the agency has any record of a module, bought or not: then its records stay readable. */
export async function hasRecords(agencyId, module) { for (const o of allObjects())
    if (moduleOfObject(o.key) === module && (await query(`select 1 from ${tableOf(o)} t where agency_id = $1 and deleted_at is null and (coalesce(created_by, '') not in ('system', 'system-automation') or exists (select 1 from mig_record m where m.agency_id = $1 and m.record_id = t.id)) limit 1`, [agencyId])).length)
        return true; return false; }
/** Once an hour: a module that ended is closed properly, one time, and its open work goes to the administrators. */
export async function runEndings(agencyId) {
    let n = 0;
    const rows = await query(`select id, name, timezone, status, settings from agency where settings->'entitlements' is not null and status <> 'closed' and ($1::uuid is null or id = $1)`, [agencyId ?? null]);
    for (const a of rows) {
        const e = a.settings.entitlements;
        if (e.next && e.next.from <= dayIn(a.timezone)) {
            const { from: _f, ...rest } = e.next;
            a.settings.entitlements = rest;
            await query(`update agency set settings = jsonb_set(settings, '{entitlements}', $2::jsonb) where id = $1`, [a.id, JSON.stringify(rest)]);
        }
    }
    for (const a of rows)
        for (const m of MODULE_CATALOG.filter((x) => x.scope === 'tenant' && !x.neverGated)) {
            const h = holding(a, m.key);
            const [told] = await query(`select 1 from pc_ending where agency_id = $1 and module = $2`, [a.id, m.key]);
            if (h === 'held') {
                if (told)
                    await query(`delete from pc_ending where agency_id = $1 and module = $2`, [a.id, m.key]);
                continue;
            }
            if (h === 'absent')
                continue;
            if (h === 'closing') {
                const last = a.settings.entitlements.modules[m.key].to;
                if (!(await dutiesLeft(a.id, m.key, last))) {
                    const done = dayIn(a.timezone);
                    a.settings.entitlements.modules[m.key].closed = done;
                    await query(`update agency set settings = jsonb_set(settings, array['entitlements', 'modules', $2, 'closed'], to_jsonb($3::text)) where id = $1`, [a.id, m.key, done]);
                    if (told)
                        await audit({ agencyId: a.id, userId: null, userName: 'SupportSync', action: 'setup', summary: `Open work in ${catalogEntry(m.key).name} is finished. Its records can be read and exported.` });
                }
            }
            if (told)
                continue;
            const e = await endingOf(a.id, m.key);
            const made = await query(`insert into pc_ending (agency_id, module, ended_on, open, told_at) values ($1,$2,$3,$4,$5) on conflict do nothing returning 1`, [a.id, m.key, a.settings.entitlements.modules[m.key]?.to ?? dayIn(a.timezone), JSON.stringify(e.open), now()]);
            if (!made.length)
                continue;
            n++;
            if (m.key === 'messaging')
                await query(`update o_broadcast set status = 'cancelled', updated_at = $2 where agency_id = $1 and status in ('scheduled', 'sending') and deleted_at is null`, [a.id, now()]);
            await audit({ agencyId: a.id, userId: null, userName: 'SupportSync', action: 'setup', summary: `${e.name} ended. ${e.stops}` });
            const { systemCtx } = await import('../workflow/store.js');
            const { createTask } = await import('../clinical/common.js');
            const { notifyMany } = await import('../messaging/notify.js');
            const { addDays } = await import('../../lib/agency-date.js');
            const ctx = await systemCtx(a.id);
            const people = await query(`select m.user_id, r.key from membership m join role r on r.id = m.role_id where m.agency_id = $1 and m.status = 'active' and r.key in ('agency_admin', 'privacy_officer') order by m.created_at`, [a.id]);
            const admin = people.find((p) => p.key === 'agency_admin');
            const left = e.open.map((o) => `${o.label} (${o.n})`).join(', ');
            if (admin && e.open.length)
                await createTask(ctx, { subject: `Decide on open work in ${e.name}: ${left}`.slice(0, 240), assignee_id: admin.user_id, due_date: addDays(dayIn(a.timezone), 7), source: 'SupportSync', source_key: `module_end:${m.key}:${dayIn(a.timezone)}`, priority: 'high' });
            await notifyMany(a.id, [...new Set(people.map((p) => p.user_id))], { kind: 'warning', title: `${e.name} ended for your agency`, body: `${e.stays} ${e.stops}`, link: '/setup/package' });
        }
    return n;
}
