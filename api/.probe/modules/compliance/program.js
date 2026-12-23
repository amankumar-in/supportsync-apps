// The compliance program: corrective actions, recurring duties, policies and their acknowledgments, legal holds, the
// retention schedule and access reviews.
import { agencyToday } from '../../lib/agency-date.js';
import { now } from '../../lib/clock.js';
import { badRequest, conflict, forbidden } from '../../lib/errors.js';
import { query } from '../../db/client.js';
import { getRecord } from '../../platform/engine.js';
import { area, date } from '../../objects/helpers.js';
import { closeTask, createTask, notify, sysCreate, sysUpdate } from '../clinical/common.js';
import { manages, tell } from './flow.js';
import { nextDuty } from './rules.js';
import { officerFor } from './settings.js';
const must = (ok, what) => { if (!ok)
    throw forbidden(what); };
const officer = (ctx) => must(manages(ctx), 'Your role cannot do this.');
// ---------- Corrective actions ----------
export const actionSteps = [
    {
        key: 'done', label: 'Mark done', primary: true, open: (r, ctx) => r.status === 'open' && (r.assignee_id === ctx.user.id || manages(ctx)), asks: (_r, ctx) => [{ ...date('done_on', 'Completed date', { required: true, max: 0 }), initial: agencyToday(ctx) }, { ...area('evidence', 'Evidence of completion', { required: true }), rows: 4 }],
        run: async (ctx, r, v) => { await closeTask(ctx, `corrective_action:${r.id}:do`); const who = await officerFor(ctx.agency.id, [r.assignee_id]); await notify(ctx, who, 'A compliance item needs your attention', 'Open it to see what is needed.', '/compliance?tab=program&list=corrective_action'); return { patch: { ...v, status: 'done' } }; },
    },
    {
        key: 'verify', label: 'Verify', primary: true, open: (r, ctx) => r.status === 'done' && manages(ctx) && r.assignee_id !== ctx.user.id, asks: () => [area('verify_note', 'Verification note', { required: true })],
        run: async (ctx, _r, v) => ({ patch: { ...v, status: 'verified', verified_by: ctx.user.id, verified_on: agencyToday(ctx) } }),
    },
    {
        key: 'reopen', label: 'Return to open', open: (r, ctx) => r.status === 'done' && manages(ctx), asks: () => [area('reason', 'Reason', { required: true })],
        run: async (ctx, r, v) => { await actionTask(ctx, r); return { patch: { status: 'open', done_on: null }, note: String(v.reason) }; },
    },
    { key: 'cancel', label: 'Cancel', open: (r, ctx) => r.status === 'open' && manages(ctx), asks: () => [area('reason', 'Reason', { required: true })], run: async (ctx, r, v) => { await closeTask(ctx, `corrective_action:${r.id}:do`); return { patch: { status: 'cancelled', verify_note: v.reason } }; } },
];
export async function actionTask(ctx, r) {
    await createTask(ctx, { subject: `Complete corrective action ${r.number}`, assignee_id: r.assignee_id, due_date: r.due_on ?? null, source: 'Compliance', source_key: `corrective_action:${r.id}:do`, priority: 'high' });
}
// ---------- Duties ----------
export async function completeDuty(ctx, id, input) {
    const r = await getRecord(ctx, 'compliance_duty', id);
    must(manages(ctx) || r.assignee_id === ctx.user.id, 'This duty is assigned to another person.');
    if (input.done_on > agencyToday(ctx))
        throw badRequest('Completed date cannot be in the future.');
    const due = String(r.next_due).slice(0, 10);
    const next = nextDuty(due, String(r.frequency), input.done_on);
    await closeTask(ctx, `compliance_duty:${id}:${due}`);
    const line = { due, done_on: input.done_on, by: ctx.user.name, note: input.note?.trim() || null, late: input.done_on > due };
    return sysUpdate(ctx, 'compliance_duty', id, { last_done_on: input.done_on, completions: [line, ...(r.completions ?? [])], ...(next ? { next_due: next } : { active: false }) }, 'Duty completed');
}
// ---------- Policies ----------
export async function publishPolicy(ctx, id, input) {
    officer(ctx);
    const r = await getRecord(ctx, 'policy', id);
    if (!r.document_id)
        throw badRequest('Attach the policy document first.');
    if (r.assignee_id === ctx.user.id && (await query(`select 1 from membership m join role x on x.id = m.role_id where m.agency_id = $1 and m.status = 'active' and m.user_id <> $2 and 'compliance.manage' = any(x.permissions) limit 1`, [ctx.agency.id, ctx.user.id])).length)
        throw badRequest('Another person must approve a policy you own.');
    const version = r.status === 'draft' && !r.effective_on ? 1 : input.reack ? Number(r.version ?? 1) + 1 : Number(r.version ?? 1);
    const saved = await sysUpdate(ctx, 'policy', id, { status: 'active', version, effective_on: input.effective_on, approved_by: ctx.user.id }, 'Policy approved');
    if (r.needs_ack && input.reack)
        for (const p of await query(`select user_id from membership where agency_id = $1 and status = 'active'`, [ctx.agency.id])) {
            await createTask(ctx, { subject: `Read and acknowledge policy ${r.number}`, assignee_id: p.user_id, due_date: null, source: 'Compliance', source_key: `policy:${id}:${version}:${p.user_id}` });
        }
    return saved;
}
export async function acknowledgePolicy(ctx, id) {
    const r = await getRecord(ctx, 'policy', id);
    if (r.status !== 'active')
        throw badRequest('This policy is not in effect.');
    await query(`insert into policy_ack (agency_id, policy_id, version, user_id, user_name, at) values ($1,$2,$3,$4,$5,$6) on conflict do nothing`, [ctx.agency.id, id, String(r.version), ctx.user.id, ctx.user.name, now()]);
    await closeTask(ctx, `policy:${id}:${r.version}:${ctx.user.id}`);
    return { ok: true };
}
export async function policyAcks(ctx, id) {
    const r = await getRecord(ctx, 'policy', id);
    const rows = await query(`select m.user_id, u.name, a.at from membership m join "user" u on u.id = m.user_id left join policy_ack a on a.agency_id = m.agency_id and a.policy_id = $2 and a.version = $3 and a.user_id = m.user_id where m.agency_id = $1 and m.status = 'active' order by u.name`, [ctx.agency.id, id, String(r.version)]);
    const mine = rows.find((x) => x.user_id === ctx.user.id)?.at ?? null;
    return { version: r.version, mine, people: manages(ctx) ? rows : [] };
}
export async function retirePolicy(ctx, id) {
    officer(ctx);
    const r = await getRecord(ctx, 'policy', id);
    for (const t of await query(`select source_key from o_task where agency_id = $1 and starts_with(source_key, $2) and deleted_at is null and status not in ('done','cancelled')`, [ctx.agency.id, `policy:${id}:`]))
        await closeTask(ctx, t.source_key);
    return sysUpdate(ctx, 'policy', id, { status: 'retired' }, `Policy ${r.number} retired`);
}
// ---------- Legal holds ----------
export async function placeHold(ctx, input) {
    must(ctx.can('compliance.legal_hold'), 'Your role cannot place a legal hold.');
    return sysCreate(ctx, 'legal_hold', { matter: input.matter, member_id: input.member_id ?? null, reason: input.reason, placed_on: agencyToday(ctx), placed_by: ctx.user.id });
}
export async function releaseHold(ctx, id, reason) {
    must(ctx.can('compliance.legal_hold'), 'Your role cannot release a legal hold.');
    const r = await getRecord(ctx, 'legal_hold', id);
    if (r.released_on)
        throw conflict('This legal hold was already released.');
    return sysUpdate(ctx, 'legal_hold', id, { released_on: agencyToday(ctx), released_by: ctx.user.id, release_reason: reason }, reason);
}
// ---------- Retention ----------
export const STARTER_RETENTION = [
    { record_kind: 'Member service records', years: 10, counted_from: 'Latest of contract end, audit completion or date of service', requirement_source: 'Proposed: confirm with counsel and the health plan contract' },
    { record_kind: 'Audit trail and disclosure log', years: 6, counted_from: 'Date of the entry', requirement_source: '45 CFR 164.316(b)(2)(i)' },
    { record_kind: 'Compliance records: incidents, grievances, policies', years: 6, counted_from: 'Date closed or last in effect', requirement_source: '45 CFR 164.316(b)(2)(i)' },
];
export async function addStarterRetention(ctx) {
    officer(ctx);
    let added = 0;
    for (const rule of STARTER_RETENTION) {
        if ((await query(`select 1 from o_retention_rule where agency_id = $1 and record_kind = $2 and deleted_at is null`, [ctx.agency.id, rule.record_kind])).length)
            continue;
        await sysCreate(ctx, 'retention_rule', { ...rule });
        added += 1;
    }
    return { added };
}
export async function approveRetention(ctx, id) {
    officer(ctx);
    const r = await getRecord(ctx, 'retention_rule', id);
    if (r.approved_on)
        throw conflict('This rule is already approved.');
    if (r.updated_by === ctx.user.id)
        throw badRequest('You wrote this rule, so another person must approve it.');
    return sysUpdate(ctx, 'retention_rule', id, { approved_by: ctx.user.id, approved_on: agencyToday(ctx) }, 'Retention rule approved');
}
export async function startAccessReview(ctx) {
    must(ctx.can('privacy.access_review'), 'Your role cannot review staff access.');
    if ((await query(`select 1 from o_access_review where agency_id = $1 and deleted_at is null and signed_at is null`, [ctx.agency.id])).length)
        throw conflict('An access review is already open.');
    const rows = await query(`select m.user_id, u.name, r.name as role, r.permissions, (select max(s.updated_at) from session s where s.user_id = m.user_id) as last_seen from membership m join "user" u on u.id = m.user_id join role r on r.id = m.role_id where m.agency_id = $1 and m.status = 'active' order by u.name`, [ctx.agency.id]);
    const watched = ['phi.sensitive', 'phi.break_glass', 'data.export', 'compliance.manage', 'audit.view'];
    const people = rows.map((p) => ({ user_id: p.user_id, name: p.name, role: p.role, special: watched.filter((w) => p.permissions.includes(w)), last_seen: p.last_seen?.toISOString() ?? null, decision: null, note: null }));
    return sysCreate(ctx, 'access_review', { started_on: agencyToday(ctx), reviewer_id: ctx.user.id, people, people_count: people.length, change_count: 0 });
}
export async function decideAccess(ctx, id, userId, decision, note) {
    const r = await getRecord(ctx, 'access_review', id);
    if (r.signed_at)
        throw conflict('This access review is signed.');
    if (userId === ctx.user.id)
        throw badRequest('Another person must review your own access.');
    if (decision === 'change' && !note?.trim())
        throw badRequest('Say what must change.');
    const people = r.people.map((p) => (p.user_id === userId ? { ...p, decision, note: note?.trim() || null } : p));
    return sysUpdate(ctx, 'access_review', id, { people, change_count: people.filter((p) => p.decision === 'change').length }, 'Access reviewed');
}
export async function signAccessReview(ctx, id) {
    must(ctx.can('privacy.access_review'), 'Your role cannot sign an access review.');
    const r = await getRecord(ctx, 'access_review', id);
    const people = r.people;
    if (r.signed_at)
        throw conflict('This access review is signed.');
    const left = people.filter((p) => !p.decision && p.user_id !== ctx.user.id).length;
    if (left)
        throw badRequest(`Decide on everyone first (${left} left).`);
    const [admin] = await query(`select m.user_id from membership m join role x on x.id = m.role_id where m.agency_id = $1 and m.status = 'active' and x.key = 'agency_admin' order by m.created_at limit 1`, [ctx.agency.id]);
    for (const p of people.filter((x) => x.decision === 'change'))
        await createTask(ctx, { subject: `Change access for ${p.name}`, assignee_id: admin?.user_id ?? ctx.user.id, due_date: null, source: 'Compliance', source_key: `access_review:${id}:${p.user_id}`, priority: 'high' });
    return sysUpdate(ctx, 'access_review', id, { signed_at: now().toISOString(), signer_name: ctx.user.name }, 'Access review signed');
}
void tell;
