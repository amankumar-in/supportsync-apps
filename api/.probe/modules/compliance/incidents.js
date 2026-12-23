// Member incident reports (reporter, supervisor, compliance) and privacy incidents (report to closing), after RLDatix.
import { phoneText } from '../../lib/words.js';
import { agencyToday, dayIn } from '../../lib/agency-date.js';
import { now } from '../../lib/clock.js';
import { badRequest, forbidden } from '../../lib/errors.js';
import { query } from '../../db/client.js';
import { getRecord } from '../../platform/engine.js';
import { area, bool, date, datetime, pick, ref, text, user } from '../../objects/helpers.js';
import { supervisorOf, sysCreate, sysUpdate } from '../clinical/common.js';
import { agencySetup } from '../workflow/store.js';
import { addBusinessDays } from '../workflow/calendar.js';
import { dateOf, fromLocal, parseDate, toLocal } from '../scheduling/tz.js';
import { endAllTasks, endTask, fileLetter, giveTask, manages, openActions, tell } from './flow.js';
import { addWorkingHours, breachDue, LAW, protectedInfoIn } from './rules.js';
import { officerFor, settingsFor } from './settings.js';
import { affectedOf } from './affected.js';
const IR = 'incident_report';
const PI = 'privacy_incident';
const past = { max: 0 };
const yes = (key, label, r, extra = {}) => ({ ...pick(key, label, 'compliance_yes_no', { required: true, ...extra }), initial: r[key] === 'undecided' ? undefined : r[key] });
// ---------- Member incident reports ----------
const compliance = (r, ctx) => manages(ctx) || r.assigned_to === ctx.user.id;
const serious = (r) => ['major', 'critical'].includes(String(r.severity)) || r.type === 'death';
const toPrivacy = (object) => ({
    key: 'privacy', label: 'Open privacy incident', open: (r, ctx) => manages(ctx) && !r.privacy_incident_id && !['draft'].includes(String(r.status)) && object === 'incident_report',
    asks: (r, ctx) => [pick('category', 'Category', 'privacy_category', { required: true }), date('discovered_on', 'Discovery date', { required: true, ...past, initial: agencyToday(ctx) }), area('what_happened', 'What happened', { required: true, help: 'No names, birth dates or ID numbers.' })],
    run: async (ctx, r, v) => {
        const made = await sysCreate(ctx, PI, { ...v, subject_user_id: r.subject_user_id, phi_involved: 'undecided', source: `From ${r.number}` });
        return { patch: { privacy_incident_id: made.id }, note: String(made.number), go: `/compliance/privacy/${made.id}` };
    },
});
export const incidentSteps = [
    {
        key: 'submit', label: 'Submit', primary: true, open: (r, ctx) => ['draft', 'returned'].includes(String(r.status)) && (r.created_by === ctx.user.id || manages(ctx)), warning: 'You cannot change the report after you submit it. You can add an addendum.',
        run: async (ctx, r) => {
            const supervisor = await supervisorOf(ctx, String(r.created_by), r.episode_id);
            const officer = await officerFor(ctx.agency.id, [r.subject_user_id]);
            const direct = !supervisor || supervisor === r.subject_user_id || supervisor === r.created_by;
            const who = direct ? officer : supervisor;
            await endAllTasks(ctx, IR, r.id);
            await giveTask(ctx, IR, r, 'review', 'Review incident report', who, agencyToday(ctx), serious(r) ? 'urgent' : 'high');
            await tell(ctx, who, IR, r.id);
            if (serious(r) && officer !== who)
                await tell(ctx, officer, IR, r.id);
            return { patch: { status: direct ? 'compliance_review' : 'submitted', submitted_at: now().toISOString(), supervisor_id: direct ? null : supervisor, assigned_to: direct || serious(r) ? officer : null, owner_id: who ?? r.owner_id, return_reason: null } };
        },
    },
    {
        key: 'supervisor', label: 'Complete supervisor review', primary: true, open: (r, ctx) => r.status === 'submitted' && (r.supervisor_id === ctx.user.id || manages(ctx)),
        asks: () => [{ ...area('supervisor_note', 'Supervisor review', { required: true }), rows: 5 }],
        run: async (ctx, r, v) => {
            if (r.created_by === ctx.user.id)
                throw badRequest('You cannot review your own report.');
            const officer = r.assigned_to ?? (await officerFor(ctx.agency.id, [r.subject_user_id]));
            await endTask(ctx, IR, r.id, 'review');
            await giveTask(ctx, IR, r, 'compliance', 'Complete compliance review of', officer, null, serious(r) ? 'urgent' : 'normal');
            await tell(ctx, officer, IR, r.id);
            return { patch: { status: 'compliance_review', supervisor_note: v.supervisor_note, supervisor_at: now().toISOString(), supervisor_id: ctx.user.id, assigned_to: officer, owner_id: officer ?? r.owner_id } };
        },
    },
    {
        key: 'outside', label: 'Decide outside reports', primary: true, open: (r, ctx) => r.status === 'compliance_review' && compliance(r, ctx) && (r.outside_report === 'undecided' || r.mandated_report === 'undecided'),
        asks: (r) => [yes('mandated_report', 'Mandated report required (child, elder or dependent adult abuse)', r), yes('outside_report', 'Outside report required (health plan, county, licensing)', r), text('outside_agency', 'Report to', { visibleWhen: { field: 'outside_report', in: ['yes'] }, required: true }), datetime('outside_due', 'Report due', { visibleWhen: { field: 'outside_report', in: ['yes'] } }), text('outside_due_basis', 'Deadline source', { visibleWhen: { field: 'outside_report', in: ['yes'] }, placeholder: 'Contract section or law' })],
        run: async (ctx, r, v) => {
            if (v.outside_report === 'undecided' || v.mandated_report === 'undecided')
                throw badRequest('Choose yes or no.');
            if (v.outside_due && !v.outside_due_basis)
                throw badRequest('Deadline source is required with a due date.');
            if (v.outside_report === 'yes' || v.mandated_report === 'yes')
                await giveTask(ctx, IR, r, 'outside', 'Make the outside report for', r.assigned_to ?? ctx.user.id, v.outside_due ? dayIn(ctx.agency.timezone, new Date(String(v.outside_due))) : null, 'urgent');
            return { patch: v };
        },
    },
    {
        key: 'outside_done', label: 'Record outside report', primary: true, open: (r, ctx) => r.status === 'compliance_review' && compliance(r, ctx) && (r.outside_report === 'yes' || r.mandated_report === 'yes') && !r.outside_reported_at,
        asks: (r) => [{ ...text('outside_agency', 'Reported to', { required: true }), initial: r.outside_agency }, datetime('outside_reported_at', 'Date and time', { required: true, ...past }), text('outside_reference', 'Reference number')],
        run: async (ctx, r, v) => { await endTask(ctx, IR, r.id, 'outside'); return { patch: v }; },
    },
    {
        key: 'close', label: 'Close', primary: true, open: (r, ctx) => r.status === 'compliance_review' && r.created_by !== ctx.user.id && compliance(r, ctx) && r.outside_report !== 'undecided' && r.mandated_report !== 'undecided' && (Boolean(r.outside_reported_at) || (r.outside_report === 'no' && r.mandated_report === 'no')),
        asks: () => [{ ...area('compliance_note', 'Compliance review', { required: true }), rows: 5 }],
        run: async (ctx, r, v) => {
            if (r.created_by === ctx.user.id)
                throw badRequest('You cannot close your own report.');
            const left = await openActions(ctx, 'incident_report_id', r.id);
            if (left)
                throw badRequest(`Finish the open corrective actions first (${left}).`);
            await endAllTasks(ctx, IR, r.id);
            return { patch: { status: 'closed', compliance_note: v.compliance_note, closed_on: agencyToday(ctx) } };
        },
    },
    {
        key: 'return', label: 'Return to reporter', open: (r, ctx) => ['submitted', 'compliance_review'].includes(String(r.status)) && (r.supervisor_id === ctx.user.id || compliance(r, ctx)) && r.created_by !== ctx.user.id, asks: () => [area('return_reason', 'What is missing', { required: true })],
        run: async (ctx, r, v) => { await endAllTasks(ctx, IR, r.id); await giveTask(ctx, IR, r, 'complete', 'Complete incident report', String(r.created_by), agencyToday(ctx)); await tell(ctx, String(r.created_by), IR, r.id); return { patch: { status: 'returned', return_reason: v.return_reason }, note: String(v.return_reason) }; },
    },
    {
        key: 'addendum', label: 'Add addendum', open: (r, ctx) => !['draft', 'returned'].includes(String(r.status)) && (r.created_by === ctx.user.id || r.supervisor_id === ctx.user.id || compliance(r, ctx)), asks: () => [{ ...area('text', 'Addendum', { required: true }), rows: 4 }],
        run: async (ctx, r, v) => ({ patch: { addenda: [...(r.addenda ?? []), { at: now().toISOString(), by_name: ctx.user.name, text: v.text }] } }),
    },
    toPrivacy(IR),
];
export async function onIncident(ctx, r) {
    if (r.status === 'draft')
        await giveTask(ctx, IR, r, 'complete', 'Submit incident report', String(r.created_by), agencyToday(ctx));
}
// ---------- Privacy incidents ----------
const owns = (r, ctx) => manages(ctx);
const noPhi = (r) => r.phi_involved === 'no';
const NOTICE_TO = { hhs: 'Federal regulator (HHS)', state: 'State agency', plan: 'Health plan', media: 'Media', other: 'Other' };
/** Which outside notices a breach needs, from the number of members affected. Only federal rules are applied; the rest are entered. */
export function requiredNotices(affected, noticeDue, discovered) {
    if (!discovered)
        return [];
    const large = affected >= LAW.large_breach;
    const out = [{ to: 'hhs', name: null, required: true, due: large ? noticeDue : `${Number(discovered.slice(0, 4)) + 1}-${isLeap(Number(discovered.slice(0, 4)) + 1) ? '02-29' : '03-01'}`, basis: large ? '500 or more members: with the member notices, 45 CFR 164.408(b)' : 'Under 500 members: 60 days after the end of the year, 45 CFR 164.408(c)' }];
    if (affected > LAW.large_breach)
        out.push({ to: 'media', name: null, required: true, due: noticeDue, basis: 'More than 500 residents of one state, 45 CFR 164.406' });
    return out;
}
const isLeap = (y) => (y % 4 === 0 && y % 100 !== 0) || y % 400 === 0;
export const outsideList = (r, affected) => {
    const saved = r.outside_notices ?? [];
    if (r.decision !== 'breach')
        return saved;
    const need = requiredNotices(affected, r.notice_due, r.discovered_on).map((n) => ({ ...n, ...pickSent(saved.find((s) => s.to === n.to)) }));
    return [...need, ...saved.filter((s) => !need.some((n) => n.to === s.to))];
};
const pickSent = (s) => (s ? { name: s.name, sent_on: s.sent_on, reference: s.reference, by_name: s.by_name } : {});
export const noticeDraft = (ctx, r, name) => `Dear ${name},\n\nWe are writing about something that happened with your information.\n\n## What happened\n[Describe what happened, the date it happened and ${r.discovered_on ? String(r.discovered_on).slice(0, 10) : 'the date'} we found out.]\n\n## What information was involved\n[List the kinds of information.]\n\n## What you can do\n[Steps the member can take to protect themselves.]\n\n## What we are doing\n[What the agency is doing to look into it, reduce harm and stop it from happening again.]\n\n## How to reach us\n${[ctx.agency.phone && `Phone: ${phoneText(ctx.agency.phone)}`, ctx.agency.address?.street && `Address: ${[ctx.agency.address.street, ctx.agency.address.city, ctx.agency.address.state, ctx.agency.address.zip].filter(Boolean).join(', ')}`].filter(Boolean).join('\n') || '[Phone, email or address]'}`;
export const privacySteps = [
    {
        key: 'triage', label: 'Triage', primary: true, open: (r, ctx) => r.stage === 'reported' && owns(r, ctx),
        asks: (r) => [pick('severity', 'Severity', 'privacy_severity', { required: true }), { ...pick('category', 'Category', 'privacy_category', { required: true }), initial: r.category }, yes('phi_involved', 'Member information involved', r), { ...date('discovered_on', 'Discovery date', { help: 'The first day anyone at the agency knew.', ...past }), initial: r.discovered_on }, { ...bool('part2', 'Substance use treatment records (Part 2)'), initial: r.part2 }, { ...ref('vendor_id', 'Vendor', 'organization'), initial: r.vendor_id }, { ...user('subject_user_id', 'Staff member involved'), initial: r.subject_user_id }],
        run: async (ctx, r, v, s) => {
            if (v.phi_involved !== 'no' && !v.discovered_on)
                throw badRequest('Discovery date is required when member information may be involved.');
            if (v.subject_user_id === ctx.user.id)
                throw badRequest('You are the staff member involved. Assign the incident to someone else first.');
            await endTask(ctx, PI, r.id, 'triage');
            await giveTask(ctx, PI, r, 'contain', 'Contain privacy incident', r.assigned_to ?? ctx.user.id, agencyToday(ctx), v.severity === '1' ? 'urgent' : 'high');
            return { patch: { ...v, stage: 'triage', triaged_at: now().toISOString(), notice_due: v.phi_involved === 'no' ? null : breachDue(v.discovered_on, s, null) } };
        },
    },
    {
        key: 'contain', label: 'Record containment', primary: true, open: (r, ctx) => r.stage === 'triage' && owns(r, ctx), asks: (_r, ctx) => [{ ...area('containment', 'Containment', { required: true, help: 'What stopped the exposure.' }), rows: 4 }, date('contained_on', 'Contained date', { required: true, ...past, initial: agencyToday(ctx) })],
        run: async (ctx, r, v, s) => {
            await endTask(ctx, PI, r.id, 'contain');
            if (!noPhi(r))
                await giveTask(ctx, PI, r, 'decide', 'Complete risk assessment for', r.assigned_to ?? ctx.user.id, null, 'high');
            const setup = await agencySetup(ctx.agency.id);
            return { patch: { ...v, stage: 'contained', ongoing: false, review_due: r.severity === '1' ? addBusinessDays(String(v.contained_on), s.review_business_days, setup.calendar) : r.review_due } };
        },
    },
    {
        key: 'assess', label: 'Assess risk', primary: (r) => r.stage === 'contained', open: (r, ctx) => ['contained', 'assessment'].includes(String(r.stage)) && !r.decision && !noPhi(r) && owns(r, ctx),
        asks: (r) => [['risk_information', 'Information involved', 'Information risk'], ['risk_recipient', 'Who received or used it', 'Recipient risk'], ['risk_acquired', 'Whether it was viewed or acquired', 'Acquisition risk'], ['risk_mitigation', 'How far the risk was reduced', 'Remaining risk']].flatMap(([k, l, level]) => [{ ...area(k, l, { required: true }), initial: r[k], rows: 3 }, { ...pick(`${k}_level`, level, 'privacy_risk', { required: true }), initial: r[`${k}_level`] }]),
        run: async (_ctx, _r, v) => ({ patch: { ...v, stage: 'assessment' } }),
    },
    {
        key: 'decide', label: 'Record breach decision', primary: true, open: (r, ctx) => r.stage === 'assessment' && !r.decision && owns(r, ctx), warning: 'The decision cannot be changed after you save it.',
        asks: () => [pick('decision', 'Breach decision', 'privacy_decision', { required: true }), { ...area('decision_reason', 'Decision reason', { required: true }), rows: 4 }],
        run: async (ctx, r, v, s) => {
            await endTask(ctx, PI, r.id, 'decide');
            const breach = v.decision === 'breach';
            const affected = await affectedOf(ctx, r.id);
            if (breach && !affected.length && !r.vendor_id)
                throw badRequest('List the members affected before you record a breach.');
            const who = r.assigned_to ?? ctx.user.id;
            if (breach) {
                for (const [i, a] of (affected.length <= 25 ? affected : []).entries())
                    await giveTask(ctx, PI, r, `notice:${a.id}`, `Send member notice ${i + 1} of ${affected.length} for`, who, r.notice_due, 'high');
                if (affected.length > 25)
                    await giveTask(ctx, PI, r, 'notices', `Send ${affected.length} member notices for`, who, r.notice_due, 'high');
            }
            const setup = await agencySetup(ctx.agency.id);
            return { patch: { ...v, stage: breach ? 'notices' : 'review', decided_by: ctx.user.id, decided_at: now().toISOString(), affected_count: affected.length, review_due: breach || r.severity === '1' ? (r.review_due ?? addBusinessDays(String(r.contained_on), s.review_business_days, setup.calendar)) : null } };
        },
    },
    {
        key: 'outside', label: 'Record outside notice', open: (r, ctx) => ['notices', 'review'].includes(String(r.stage)) && r.decision === 'breach' && owns(r, ctx), warning: 'Records that you sent it. SupportSync does not send it.',
        asks: (_r, ctx) => [pick('to', 'Sent to', 'privacy_notice_to', { required: true }), text('name', 'Name'), date('sent_on', 'Date sent', { required: true, ...past, initial: agencyToday(ctx) }), text('reference', 'Reference number')],
        run: async (ctx, r, v) => {
            const affected = await affectedOf(ctx, r.id);
            const list = outsideList(r, affected.length);
            const at = list.findIndex((n) => n.to === v.to && !n.sent_on);
            const sent = { sent_on: String(v.sent_on), reference: v.reference, name: v.name, by_name: ctx.user.name };
            const next = at >= 0 ? list.map((n, i) => (i === at ? { ...n, ...sent } : n)) : [...list, { to: String(v.to), due: null, basis: '', required: false, ...sent }];
            return { patch: { outside_notices: next }, note: NOTICE_TO[String(v.to)] };
        },
    },
    {
        key: 'delay', label: 'Record law enforcement delay', open: (r, ctx) => r.stage !== 'closed' && !noPhi(r) && Boolean(r.discovered_on) && owns(r, ctx), asks: () => [text('delay_basis', 'Requested by', { required: true, help: 'Agency, person, and whether in writing.' }), date('delay_until', 'Delay until', { required: true })],
        run: async (_ctx, r, v, s) => ({ patch: { ...v, notice_due: breachDue(String(r.discovered_on).slice(0, 10), s, String(v.delay_until)) }, note: String(v.delay_basis) }),
    },
    {
        key: 'review', label: 'Complete post-incident review', primary: true, open: (r, ctx) => ['notices', 'review', 'contained'].includes(String(r.stage)) && !r.reviewed_on && (r.decision !== null || noPhi(r)) && owns(r, ctx),
        asks: () => [{ ...area('root_cause', 'Root cause', { required: true }), rows: 4 }, { ...area('lessons', 'Lessons learned', { required: true }), rows: 4 }],
        run: async (ctx, r, v) => ({ patch: { ...v, reviewed_on: agencyToday(ctx), ...(r.stage === 'contained' ? { stage: 'review' } : {}) } }),
    },
    {
        key: 'close', label: 'Close', primary: true, open: (r, ctx) => owns(r, ctx) && (['notices', 'review'].includes(String(r.stage)) || (noPhi(r) && ['triage', 'contained'].includes(String(r.stage)))),
        run: async (ctx, r) => {
            const missing = [];
            const affected = await affectedOf(ctx, r.id);
            if (!r.contained_on && r.category !== 'attempt_no_access')
                missing.push('containment');
            if (r.decision === 'breach') {
                const unsent = affected.filter((a) => !a.sent_on).length;
                if (unsent)
                    missing.push(`member notices (${unsent})`);
                const outside = outsideList(r, affected.length).filter((n) => n.required && !n.sent_on);
                if (outside.length)
                    missing.push(...outside.map((n) => `notice to ${NOTICE_TO[n.to]}`));
            }
            if ((r.severity === '1' || r.decision === 'breach') && !r.reviewed_on)
                missing.push('post-incident review');
            const left = await openActions(ctx, 'privacy_incident_id', r.id);
            if (left)
                missing.push(`corrective actions (${left})`);
            if (missing.length)
                throw badRequest(`Not ready to close. Missing: ${missing.join(', ')}.`);
            await endAllTasks(ctx, PI, r.id);
            return { patch: { stage: 'closed', closed_on: agencyToday(ctx) } };
        },
    },
    {
        key: 'assign', label: 'Assign owner', open: (r, ctx) => r.stage !== 'closed' && manages(ctx), asks: (r) => [{ ...user('assigned_to', 'Owner', { required: true }), initial: r.assigned_to }],
        run: async (ctx, r, v) => { if (v.assigned_to === r.subject_user_id)
            throw badRequest('The owner cannot be the staff member involved.'); await tell(ctx, v.assigned_to, PI, r.id); if (r.stage === 'reported') {
            await endAllTasks(ctx, PI, r.id);
            await giveTask(ctx, PI, r, 'triage', 'Triage privacy incident', v.assigned_to, agencyToday(ctx), 'urgent');
        } return { patch: { assigned_to: v.assigned_to, owner_id: v.assigned_to } }; },
    },
];
export async function onPrivacyIncident(ctx, r) {
    if (r.reported_at)
        return;
    const s = await settingsFor(ctx.agency.id);
    const setup = await agencySetup(ctx.agency.id);
    const zone = ctx.agency.timezone;
    const at = now();
    const hours = r.ongoing ? s.triage_hours_critical : s.triage_hours_other;
    const local = toLocal(at, zone);
    const due = r.ongoing ? new Date(at.getTime() + hours * 3600_000) : (() => { const w = addWorkingHours(dateOf(local), local.h * 60 + local.mi, hours, setup.calendar); return fromLocal({ ...parseDate(w.day), h: Math.floor(w.minutes / 60), mi: w.minutes % 60 }, zone); })();
    const owner = await officerFor(ctx.agency.id, [r.subject_user_id]);
    await sysUpdate(ctx, PI, r.id, { reported_at: at.toISOString(), triage_due: due.toISOString(), assigned_to: owner, ...(owner ? { owner_id: owner } : {}) });
    await giveTask(ctx, PI, r, 'triage', 'Triage privacy incident', owner, dayIn(zone, due), 'urgent');
    await tell(ctx, owner, PI, r.id);
}
/** "Report a privacy concern", open to everyone who can sign in. The receipt repeats nothing that was typed. */
export async function reportConcern(ctx, input) {
    if (!input.what_happened || !input.category)
        throw badRequest('Category and What happened are required.');
    const found = protectedInfoIn(`${input.what_happened} ${input.done_so_far ?? ''}`);
    if (found)
        throw badRequest(`Remove the ${found}. Describe what happened without names, birth dates or ID numbers.`);
    const made = await sysCreate(ctx, PI, { category: input.category, what_happened: input.what_happened, done_so_far: input.done_so_far ?? null, occurred_on: input.occurred_on ?? null, discovered_on: input.discovered_on ?? agencyToday(ctx), subject_user_id: input.subject_user_id ?? null, phi_involved: input.phi_involved ?? 'undecided', ongoing: input.ongoing === true, source: 'Staff report' });
    return { number: String(made.number) };
}
/** One member's breach notice: written or approved by a person, sent by them, and recorded. */
export async function sendMemberNotice(ctx, incidentId, rowId, input) {
    if (!manages(ctx))
        throw forbidden('Your role cannot send member notices.');
    const r = await getRecord(ctx, PI, incidentId);
    if (r.decision !== 'breach' || r.stage === 'closed')
        throw badRequest('Record the breach decision first.');
    if (input.sent_on > agencyToday(ctx))
        throw badRequest('Date sent cannot be in the future.');
    if (input.letter && /\[[A-Z][^\]]+\]/.test(input.letter))
        throw badRequest('Replace the text in square brackets before you file the letter.');
    const doc = input.letter ? await fileLetter(ctx, PI, r, 'Notice about your information', input.letter) : null;
    const done = await query(`update privacy_affected set method = $4, sent_on = $5, sent_by = $6, sent_by_name = $7, document_id = $8 where id = $1 and incident_id = $2 and agency_id = $3 returning id`, [rowId, incidentId, ctx.agency.id, input.method, input.sent_on, ctx.user.id, ctx.user.name, doc]);
    if (!done.length)
        throw badRequest('This member is not on the list.');
    await endTask(ctx, PI, incidentId, `notice:${rowId}`);
    if (!(await affectedOf(ctx, incidentId)).some((a) => !a.sent_on))
        await endTask(ctx, PI, incidentId, 'notices');
}
