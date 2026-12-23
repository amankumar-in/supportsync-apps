// Helpers shared by the clinical workflows: system saves, settings, tasks, notifications,
// the review queue and the facts forms are prefilled from.
import { supervisorFor } from '../workforce/supervisor.js';
import { plainWords, usDays } from '../../lib/words.js';
import { query } from '../../db/client.js';
import { now } from '../../lib/clock.js';
import { badRequest, forbidden } from '../../lib/errors.js';
import { SYSTEM_WRITE } from '../../objects/clinical.js';
import { audit } from '../../platform/audit.js';
import { createRecord, getRecord, updateRecord } from '../../platform/engine.js';
import { addDays, ageOn, dayIn, resolveClinicalSettings, toDay } from './rules.js';
export const settingsOf = (ctx) => resolveClinicalSettings(ctx.agency.settings);
export const todayOf = (ctx) => dayIn(ctx.agency.timezone, now());
/** A save made by a clinical workflow on the user's behalf, after the workflow has checked what the user may do. */
export const sys = (input) => ({ ...input, [SYSTEM_WRITE]: true });
export const sysUpdate = (ctx, object, id, patch, reason) => updateRecord(ctx, object, id, sys(patch), { system: true, reason });
export const sysCreate = (ctx, object, input) => createRecord(ctx, object, sys(input), { system: true });
export const signerOf = (ctx) => ({ id: ctx.user.id, name: ctx.user.name, credentials: ctx.membership.credentials });
/** Restricted records (42 CFR Part 2, minor consent, safety) open only for people with access to sensitive information. */
export function assertMaySee(ctx, record, what = 'record') {
    if (record.sensitive === true && !ctx.can('phi.sensitive'))
        throw forbidden(`This ${what} is restricted. Ask a supervisor or the privacy officer if you need it.`);
}
export const visibleTo = (ctx, records) => (ctx.can('phi.sensitive') ? records : records.filter((r) => r.sensitive !== true));
export async function logEvent(ctx, object, record, action, summary, reason) {
    await audit({ agencyId: ctx.agency.id, userId: ctx.user.id, userName: ctx.user.name, action, object, recordId: record.id, recordLabel: String(record._name ?? ''), summary, reason, ip: ctx.ip, userAgent: ctx.userAgent });
}
/** Creates a task. With a source key, an open task with the same key is reused instead of creating a second one. */
export async function createTask(ctx, input) {
    if (input.source_key) {
        const open = await query(`select id from o_task where agency_id = $1 and source_key = $2 and deleted_at is null and status not in ('done','cancelled') limit 1`, [ctx.agency.id, input.source_key]);
        if (open[0])
            return getRecord(ctx, 'task', open[0].id, { system: true });
    }
    return createRecord(ctx, 'task', {
        subject: usDays(input.subject).slice(0, 250), priority: input.priority ?? 'normal', due_date: input.due_date ?? null, assignee_id: input.assignee_id ?? (ctx.user.id.startsWith('system') ? null : ctx.user.id),
        member_id: input.member_id ?? null, episode_id: input.episode_id ?? null, type: input.type ?? 'follow_up', description: input.description ? usDays(input.description) : null,
        source: input.source, source_key: input.source_key ?? null, status: 'open', ...input.links,
    }, { system: true });
}
export async function closeTask(ctx, sourceKey) {
    const open = await query(`select id from o_task where agency_id = $1 and source_key = $2 and deleted_at is null and status not in ('done','cancelled')`, [ctx.agency.id, sourceKey]);
    for (const task of open)
        await updateRecord(ctx, 'task', task.id, { status: 'done' }, { system: true });
}
/** In-app notification. Text must be neutral: no member name and no health detail. */
export async function notify(ctx, userId, title, body, link) {
    if (!userId || userId === ctx.user.id)
        return;
    [title, body] = [usDays(title), usDays(body)];
    plainWords('A notification', title, body);
    const member = await query(`select 1 from membership where agency_id = $1 and user_id = $2 and status = 'active'`, [ctx.agency.id, userId]);
    if (!member.length)
        return;
    await query(`insert into notification (agency_id, user_id, kind, title, body, link, created_at) values ($1,$2,'action',$3,$4,$5,$6)`, [ctx.agency.id, userId, title, body, link ?? null, now()]);
}
/** The person's supervisor (workforce/supervisor.ts holds the one rule). */
export const supervisorOf = (ctx, userId, episodeId) => supervisorFor(ctx.agency.id, userId, episodeId);
export async function careManagerOf(ctx, episodeId) {
    if (!episodeId)
        return null;
    const rows = await query(`select care_manager_id from o_episode where agency_id = $1 and id = $2`, [ctx.agency.id, episodeId]);
    return rows[0]?.care_manager_id ?? null;
}
export async function taskAssignee(ctx, who, authorId, episodeId) {
    if (who === 'supervisor')
        return (await supervisorOf(ctx, authorId, episodeId)) ?? authorId;
    if (who === 'care_manager')
        return (await careManagerOf(ctx, episodeId)) ?? authorId;
    return authorId;
}
/** The person the agency named for this kind of review, for the case's program first. Never the author, and nobody who has left. */
async function namedReviewer(ctx, input) {
    const lines = settingsOf(ctx).reviewers.filter((l) => l.type === input.type && l.user_id !== ctx.user.id);
    if (!lines.length)
        return null;
    const [e] = input.episode_id ? await query(`select program_id from o_episode where agency_id = $1 and id = $2`, [ctx.agency.id, input.episode_id]) : [];
    for (const line of [...lines.filter((l) => l.program_id && l.program_id === e?.program_id), ...lines.filter((l) => !l.program_id)])
        if ((await query(`select 1 from membership where agency_id = $1 and user_id = $2 and status = 'active'`, [ctx.agency.id, line.user_id])).length)
            return line.user_id;
    return null;
}
/** Puts something in a supervisor's queue. A returned item that is sent again reopens the same item with a new round. */
export async function openReview(ctx, input) {
    const reviewer = input.reviewer_id ?? (await namedReviewer(ctx, input)) ?? (await supervisorOf(ctx, ctx.user.id, input.episode_id));
    if (reviewer === ctx.user.id)
        throw badRequest('You cannot review your own work. Choose another reviewer.');
    const earlier = await query(`select id, status, round, history from o_review_item where agency_id = $1 and object = $2 and record_id = $3 and type = $4 and deleted_at is null order by created_at desc limit 1`, [ctx.agency.id, input.object, input.record_id, input.type]);
    const at = now().toISOString();
    const entry = { at, by: ctx.user.id, by_name: ctx.user.name, action: 'sent' };
    let item;
    if (earlier[0] && ['pending', 'returned'].includes(earlier[0].status)) {
        item = await sysUpdate(ctx, 'review_item', earlier[0].id, {
            status: 'pending', reviewer_id: reviewer, requested_by: ctx.user.id, requested_at: at, decided_at: null, decided_by: null, summary: input.summary,
            round: earlier[0].status === 'returned' ? Number(earlier[0].round ?? 1) + 1 : Number(earlier[0].round ?? 1), history: [...(earlier[0].history ?? []), entry], checklist: input.checklist ?? null,
        });
    }
    else {
        item = await sysCreate(ctx, 'review_item', {
            type: input.type, object: input.object, record_id: input.record_id, summary: input.summary.slice(0, 250), member_id: input.member_id ?? null, episode_id: input.episode_id ?? null,
            requested_by: ctx.user.id, requested_at: at, reviewer_id: reviewer, due_date: input.due_date ?? null, status: 'pending', history: [entry], round: 1, checklist: input.checklist ?? null, owner_id: reviewer ?? ctx.user.id,
        });
    }
    await notify(ctx, reviewer, 'Something is waiting for your review', 'Open your review queue to see it.', '/supervision');
    return item;
}
export async function findReview(ctx, object, recordId, type) {
    const rows = await query(`select id, reviewer_id, status, requested_by, history from o_review_item where agency_id = $1 and object = $2 and record_id = $3 and type = $4 and deleted_at is null order by created_at desc limit 1`, [ctx.agency.id, object, recordId, type]);
    return rows[0] ?? null;
}
/** Records the reviewer's decision on the queue item. An approval is not a signature on a plan form and ticks no attestation. */
export async function closeReview(ctx, object, recordId, type, decision, comment) {
    const item = await findReview(ctx, object, recordId, type);
    if (!item || item.status !== 'pending')
        return;
    const at = now().toISOString();
    await sysUpdate(ctx, 'review_item', item.id, {
        status: decision, decided_at: at, decided_by: ctx.user.id, comment: comment ?? null,
        history: [...(item.history ?? []), { at, by: ctx.user.id, by_name: ctx.user.name, action: decision, comment: comment ?? null }],
    });
    if (decision !== 'cancelled')
        await notify(ctx, item.requested_by, decision === 'approved' ? 'Your work was approved' : 'Your work was returned for changes', 'Open your work list to see it.', '/tasks');
}
// ----- Facts for prefill and for conditions ("$ctx.member.age") -----
export async function formContext(ctx, memberId, episodeId) {
    const member = await getRecord(ctx, 'member', memberId);
    const today = todayOf(ctx);
    const dob = toDay(member.date_of_birth);
    const age = dob ? ageOn(dob, today) : null;
    let episode = null;
    if (episodeId) {
        const e = await getRecord(ctx, 'episode', episodeId);
        if (e.member_id !== memberId)
            throw badRequest('This case belongs to another member.');
        episode = { ...e, program_name: e._labels && e._labels.program_id, care_manager_name: e._labels && e._labels.care_manager_id };
    }
    const safeMember = { ...member, age, full_name: [member.first_name, member.last_name].filter(Boolean).join(' ') };
    delete safeMember.ssn; // never prefilled anywhere
    return {
        member, age,
        facts: {
            member: safeMember, episode: episode ?? {},
            staff: { id: ctx.user.id, name: ctx.user.name, credentials: ctx.membership.credentials, title: ctx.membership.title, email: ctx.user.email },
            agency: { name: ctx.agency.name, legal_name: ctx.agency.legal_name, npi: ctx.agency.npi, phone: ctx.agency.phone, tax_id: ctx.agency.tax_id },
            today,
        },
    };
}
export { addDays };
