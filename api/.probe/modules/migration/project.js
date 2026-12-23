// The project itself: who approved it, who is let in, who signs, the change of system and the end of the copies.
// Four owners sign from their own accounts; SupportSync's staff never sign for an agency. Research: digest 03 §3.16, PL-230 to PL-232, MIG-04.
import { query } from '../../db/client.js';
import { addDays, dayOfValue } from '../../lib/agency-date.js';
import { now } from '../../lib/clock.js';
import { assertCan } from '../../lib/context.js';
import { badRequest, conflict, forbidden, notFound } from '../../lib/errors.js';
import { audit } from '../../platform/audit.js';
import { isValidTimeZone } from '../scheduling/tz.js';
import { platformInfo } from '../platform-console/tenant-info.js';
import { destroyStaged, forgetTable, refreshCategories } from './files.js';
import { latestMapping } from './mapping.js';
import { takeSnapshot } from './reconcile.js';
import { CATEGORIES, DEFAULTS, loadProject, log, openProject, reach, SLOTS, slotsOf, STAGES, usDay } from './tables.js';
const note = (ctx, p, summary) => audit({ agencyId: ctx.agency.id, userId: ctx.user.id, userName: ctx.user.name, action: 'migration', object: 'migration', recordId: p.id, recordLabel: p.name, summary, ip: ctx.ip, userAgent: ctx.userAgent });
const isStaff = async (agencyId, id) => (await query(`select 1 from membership where agency_id = $1 and user_id = $2 and status = 'active'`, [agencyId, id])).length > 0;
const isOperator = async (id) => (await query(`select 1 from platform_admin where user_id = $1`, [id])).length > 0;
const CHECKLIST = [['old_read_only', 'Prior system set to read-only'], ['final_delta', 'Final changes imported'], ['open_items', 'Open items from the prior system reviewed'], ['fallback_readers', 'Fallback readers named'], ['staff_start', 'Start date sent to staff']];
const JOBS = [['schedule', 'Schedule'], ['document', 'Document'], ['amend', 'Amend'], ['supervise', 'Supervise'], ['report', 'Report'], ['bill', 'Bill'], ['reconcile', 'Reconcile']];
export async function createProject(ctx, input) {
    assertCan(ctx, 'setup.agency');
    assertCan(ctx, 'data.import');
    const zone = input.source_zone || ctx.agency.timezone;
    if (!isValidTimeZone(zone))
        throw badRequest('Time zone of the prior system: choose one from the list.');
    const lead = input.lead_id ?? ctx.user.id;
    if (!(await isStaff(ctx.agency.id, lead)))
        throw badRequest('Migration lead: choose a person in this agency.');
    if (input.kind === 'real')
        throw badRequest('Start with fictional data. Real data is turned on after the approval and the agreement are on file.');
    const { oneProject } = await import('./run.js');
    await oneProject(ctx.agency.id, input.source_system);
    const at = now();
    const [p] = await query(`insert into mig_project (agency_id, name, source_system, source_zone, kind, cutover_on, lead_id, settings, created_by_name, created_at, updated_at) values ($1,$2,$3,$4,'fictional',$5,$6,$7,$8,$9,$9) returning id`, [ctx.agency.id, input.name.trim(), input.source_system.trim(), zone, input.cutover_on ?? null, lead, JSON.stringify(DEFAULTS), ctx.user.name, at]);
    await query(`insert into mig_person (project_id, user_id, state, asked_by_name, asked_at) values ($1,$2,'asked',$3,$4)`, [p.id, lead, ctx.user.name, at]);
    for (const [kind, list] of [['checklist', CHECKLIST], ['job', JOBS]])
        for (const [i, [key, label]] of list.entries())
            await query(`insert into mig_check (project_id, kind, key, label, position) values ($1,$2,$3,$4,$5)`, [p.id, kind, key, label, i]);
    if (input.template_id) {
        const [t] = await query(`select content from mig_template where id = $1`, [input.template_id]);
        if (!t)
            throw notFound('Template');
        await query(`insert into mig_mapping (project_id, version, content, author_name, created_at) values ($1,1,$2,$3,$4)`, [p.id, JSON.stringify({ sheets: t.content.sheets }), ctx.user.name, at]);
        for (const [c, reason] of Object.entries(t.content.categories ?? {}))
            if (!['restricted', 'consents'].includes(c))
                await query(`insert into mig_category (project_id, category, state, reason, decided_by_name, decided_at) values ($1,$2,'na',$3,$4,$5)`, [p.id, c, reason, ctx.user.name, at]);
    }
    await refreshCategories(p.id);
    await note(ctx, { id: p.id, name: input.name }, 'Created a migration');
    await log(ctx, p.id, 'create', null);
    return p;
}
/** Approval, the right to export, approvers, dates and settings. Turning on real data has its own conditions. */
export async function changeProject(ctx, id, patch) {
    assertCan(ctx, 'setup.agency');
    const p = await loadProject(ctx.agency.id, id);
    if (p.closed_at)
        throw conflict('This migration is closed.');
    const said = [];
    let { approval, export_right: right, approvers, settings, kind, lead_id: lead } = p;
    const at = now();
    if (patch.approval !== undefined) {
        if (patch.approval && !(patch.approval.by_name.trim() && patch.approval.reference.trim()))
            throw badRequest('Approved by and Reference are required.');
        approval = patch.approval ? { ...patch.approval, recorded_by: ctx.user.name, recorded_at: at.toISOString() } : null;
        said.push(approval ? 'approval recorded' : 'approval removed');
    }
    if (patch.export_right !== undefined) {
        right = patch.export_right ? { by_name: ctx.user.name, at: at.toISOString() } : null;
        said.push(right ? 'right to export confirmed' : 'right to export withdrawn');
    }
    if (patch.approvers) {
        approvers = { ...approvers };
        for (const [slot, user] of Object.entries(patch.approvers)) {
            if (!user) {
                delete approvers[slot];
                continue;
            }
            if (!(await isStaff(p.agency_id, user)))
                throw badRequest(`${SLOTS[slot]} approver: choose a person in this agency.`);
            if (await isOperator(user))
                throw badRequest('SupportSync staff cannot approve for the agency.');
            approvers[slot] = user;
        }
        const list = Object.values(approvers);
        const allowed = (patch.settings?.one_person_two_slots ?? settings.one_person_two_slots)?.trim();
        if (new Set(list).size < list.length && !allowed)
            throw badRequest('One person cannot hold two approvals. The agency owner can record an exception with a reason.');
        if (list.includes(patch.lead_id ?? lead) && !allowed)
            throw badRequest('The migration lead cannot approve the lead’s own work. Name another person, or the agency owner records an exception with a reason.');
        said.push('approvers changed');
    }
    if (patch.settings) {
        if (patch.settings.one_person_two_slots !== undefined && approvers.owner !== ctx.user.id)
            throw forbidden('Only the agency owner approver records this exception.');
        const s = { ...settings, ...patch.settings };
        if (s.strong_key.length && !s.strong_key.some((k) => ['cin', 'mbi', 'ssn', 'plan_member_id'].includes(k)))
            throw badRequest('Automatic match needs an ID number. A name and a birth date are not enough.');
        if (s.disposal_days < 1)
            throw badRequest('Days until the copies are destroyed is required.');
        settings = s;
        said.push('settings changed');
    }
    if (patch.kind && patch.kind !== kind) {
        if (patch.kind === 'real') {
            if (!approval || !right)
                throw badRequest('Record the written approval and the right to export first.');
            if (!platformInfo(ctx.agency).baaReference)
                throw badRequest('A signed business associate agreement must be on file before real data is used.');
            if (!approvers.privacy)
                throw badRequest('Name the privacy approver first.');
        }
        else if ((await query(`select 1 from mig_file where project_id = $1 limit 1`, [p.id])).length)
            throw conflict('Files are already in staging.');
        kind = patch.kind;
        said.push(kind === 'real' ? 'real data turned on' : 'set to fictional data');
    }
    if (patch.lead_id && patch.lead_id !== lead) {
        if (!(await isStaff(p.agency_id, patch.lead_id)))
            throw badRequest('Migration lead: choose a person in this agency.');
        lead = patch.lead_id;
        if (Object.values(approvers).includes(lead) && !(settings.one_person_two_slots ?? '').trim())
            throw badRequest('The migration lead cannot approve the lead’s own work. Name another person, or the agency owner records an exception with a reason.');
        await ask(p, lead, ctx);
        said.push('migration lead changed');
    }
    if (patch.source_zone && !isValidTimeZone(patch.source_zone))
        throw badRequest('Time zone of the prior system: choose one from the list.');
    await query(`update mig_project set name = $2, cutover_on = $3, source_zone = $4, approval = $5, export_right = $6, approvers = $7, settings = $8, kind = $9, lead_id = $10, updated_at = $11 where id = $1`, [p.id, patch.name?.trim() || p.name, patch.cutover_on === undefined ? p.cutover_on : patch.cutover_on, patch.source_zone ?? p.source_zone, approval ? JSON.stringify(approval) : null, right ? JSON.stringify(right) : null, JSON.stringify(approvers), JSON.stringify(settings), kind, lead, at]);
    if (said.length) {
        await note(ctx, p, `Changed a migration: ${said.join(', ')}`);
        await log(ctx, p.id, 'change', said.join(', '));
    }
}
// ---------- People ----------
async function ask(p, userId, ctx) { await query(`insert into mig_person (project_id, user_id, state, asked_by_name, asked_at) values ($1,$2,'asked',$3,$4) on conflict (project_id, user_id) do update set state = case when mig_person.state = 'approved' then 'approved' else 'asked' end, asked_by_name = excluded.asked_by_name, asked_at = excluded.asked_at`, [p.id, userId, ctx.user.name, now()]); if (p.approvers.privacy) {
    const { notifyMany } = await import('../messaging/notify.js');
    await notifyMany(p.agency_id, [p.approvers.privacy], { kind: 'info', title: 'A person needs your approval for a migration', body: null, link: `/migrations/${p.id}?tab=people` });
} }
export async function askPerson(ctx, id, userId) { const p = await openProject(ctx, id, { lead: true }); if (!(await isStaff(p.agency_id, userId)))
    throw badRequest('Staff: choose a person in this agency.'); await ask(p, userId, ctx); await log(ctx, p.id, 'ask_person', null); }
export async function decidePerson(ctx, id, userId, allow) {
    const p = await openProject(ctx, id, { slot: 'privacy' });
    if (allow && userId === ctx.user.id)
        throw forbidden('Another person must approve your own access.');
    const rows = await query(`update mig_person set state = $3, decided_by_name = $4, decided_at = $5 where project_id = $1 and user_id = $2 returning 1`, [p.id, userId, allow ? 'approved' : 'removed', ctx.user.name, now()]);
    if (!rows.length)
        throw notFound('Person');
    await log(ctx, p.id, allow ? 'approve_person' : 'remove_person', null);
    await note(ctx, p, allow ? 'Let a person into a migration' : 'Removed a person from a migration');
}
// ---------- Billing history ----------
export async function setBilling(ctx, id, patch) {
    const p = await openProject(ctx, id, { slot: 'billing' });
    const b = { ...p.billing };
    if (patch.legacy_on !== undefined) {
        b.legacy_on = patch.legacy_on;
        b.approved_by = patch.legacy_on ? ctx.user.name : null;
        b.approved_at = patch.legacy_on ? now().toISOString() : null;
    }
    if (patch.totals)
        b.totals = patch.totals;
    if (patch.as_of !== undefined)
        b.as_of = patch.as_of;
    if (patch.explain) {
        if (!patch.explain.text.trim())
            throw badRequest('Explanation is required.');
        b.explained = { ...b.explained, [`${patch.explain.payer.trim().toLowerCase()}|${patch.explain.bucket}`]: `${patch.explain.text.trim()} (${ctx.user.name})` };
    }
    if (patch.bills_before)
        b.bills_before = patch.bills_before;
    await query(`update mig_project set billing = $2, updated_at = $3 where id = $1`, [p.id, JSON.stringify(b), now()]);
    await log(ctx, p.id, 'billing', Object.keys(patch).join(', '));
    await note(ctx, p, 'Changed the billing part of a migration');
}
/** Why a service dated before the change of system gets no claim here: the agency said the prior system bills it. Null when it may be billed. */
export async function billedInPriorSystem(agencyId, payerId, serviceDate) { if (!payerId)
    return null; const [p] = await query(`select source_system, cutover_on from mig_project where agency_id = $1 and cutover_on is not null and $3::date < cutover_on and billing->'bills_before'->>$2 = 'prior' order by cutover_on desc limit 1`, [agencyId, payerId, serviceDate]); return p ? `Services before the change of system are billed in ${p.source_system} for this payer.` : null; }
/** A member's own balance or credit as it stood in the prior system. It is shown beside our charges and is never added to them. */
export async function priorBalances(agencyId, memberId) { return query(`select i.id, i.number, i.amount::float as amount, to_char(i.service_date, 'YYYY-MM-DD') as service_date, i.reference, (select p.source_system from mig_record m join mig_project p on p.id = m.project_id where m.record_id = i.id limit 1) as source_system, i.status from o_legacy_open_item i where i.agency_id = $1 and i.member_id = $2 and i.type = 'balance' and i.payer_id is null and i.legacy_claim_id is null and i.deleted_at is null and i.status <> 'resolved' order by i.service_date nulls last, i.number`, [agencyId, memberId]); }
/** Claims already sent from the prior system for the same member, date, code, modifiers and staff. */
export async function priorClaims(agencyId, c) { return query(`select id, number, payer_claim_number from o_legacy_claim where agency_id = $1 and deleted_at is null and member_id = $2 and service_date = $3::date and upper(service_code) = upper($4) and (select coalesce(array_agg(upper(m) order by upper(m)), '{}') from unnest(coalesce(modifiers, '{}')) m) = (select coalesce(array_agg(upper(m) order by upper(m)), '{}') from unnest($5::text[]) m) and (rendering_user_id is null or $6::text is null or rendering_user_id = $6) and status <> 'void'`, [agencyId, c.member_id, c.service_date, c.service_code, c.modifiers, c.rendering_user_id]); }
// ---------- Exceptions ----------
/** The approver whose field a critical exception belongs to. The agency owner may decide on any of them. */
const BY_KEY = [[/^category:(restricted|consents)$|privacy|virus/, 'privacy'], [/^category:billing$/, 'billing']];
export function mustDecide(p, userId, key) { const slot = BY_KEY.find(([r]) => r.test(key))?.[1] ?? 'clinical'; const mine = slotsOf(p, userId); if (!mine.includes(slot) && !mine.includes('owner'))
    throw forbidden(`The ${SLOTS[slot].toLowerCase()} approver or the agency owner decides on this.`); }
export async function decideException(ctx, id, exceptionId, input) {
    const p = await openProject(ctx, id);
    const [e] = await query(`select critical, key from mig_exception where id = $1 and project_id = $2`, [exceptionId, p.id]);
    if (!e)
        throw notFound('Exception');
    if (input.owner_id && !(await isStaff(p.agency_id, input.owner_id)))
        throw badRequest('Owner: choose a person in this agency.');
    if (input.decision !== undefined && e.critical)
        mustDecide(p, ctx.user.id, e.key);
    if (input.decision !== undefined && input.decision !== null && !input.decision.trim())
        throw badRequest('Decision is required.');
    await query(`update mig_exception set owner_id = coalesce($2, owner_id), decision = case when $3 then $4 else decision end, state = case when $3 then case when $4::text is null then 'open' else 'closed' end else state end, decided_by_name = case when $3 and $4::text is not null then $5 when $3 then null else decided_by_name end, decided_at = case when $3 then $6 else decided_at end where id = $1`, [exceptionId, input.owner_id ?? null, input.decision !== undefined, input.decision?.trim() ?? null, ctx.user.name, now()]);
    await log(ctx, p.id, 'exception', input.decision ?? 'Owner changed');
}
// ---------- Sign-off ----------
/** Everything that stops the four signatures, in words. */
export async function signOffBlocks(p, waveId, slot) {
    const out = [];
    const missing = Object.keys(SLOTS).filter((s) => !p.approvers[s]);
    if (missing.length)
        out.push(`No approver for ${missing.map((s) => SLOTS[s].toLowerCase()).join(', ')}.`);
    const [run] = await query(`select max(finished_at) as at from mig_run where project_id = $1 and mode <> 'dry' and status = 'done' and ($2::uuid is null or wave_id = $2)`, [p.id, waveId]);
    if (!run?.at)
        return [...out, 'Nothing has been imported yet.'];
    if ((await query(`select 1 from mig_run where project_id = $1 and status in ('running', 'paused', 'undoing')`, [p.id])).length)
        out.push('A run is in progress.');
    const [snap] = await query(`select * from mig_snapshot where project_id = $1 and ($2::uuid is null or wave_id = $2) order by number desc limit 1`, [p.id, waveId]);
    if (!snap)
        out.push('No reconciliation report is saved.');
    else if (new Date(snap.made_at) < new Date(run.at))
        out.push('The reconciliation report is older than the last import. Save a new one.');
    for (const c of await query(`select category from mig_category c where project_id = $1 and state = 'missing' and not exists (select 1 from mig_exception e where e.project_id = $1 and e.key = 'category:' || c.category and e.state = 'closed' and e.owner_id is not null)`, [p.id]))
        out.push(`${CATEGORIES[c.category]}: missing, with no owner and decision.`);
    for (const e of await query(`select title, owner_id from mig_exception where project_id = $1 and state = 'open' and key not like 'category:%'`, [p.id]))
        out.push(`${e.title}${e.owner_id ? '' : ', without an owner'}.`);
    const [q] = await query(`select count(*)::int as n from mig_item where project_id = $1 and critical and (state = 'open' or (state = 'decided' and decision->>'do' = 'export'))`, [p.id]);
    if (q.n)
        out.push(`${q.n} critical review ${q.n === 1 ? 'item is' : 'items are'} open.`);
    const later = (await query(`select 1 from mig_item where project_id = $1 and state = 'decided' and decision->>'do' <> 'export' and decided_at > $2`, [p.id, run.at])).length;
    if (later)
        out.push('Decisions were made after the last import. Run it again.');
    const r = snap?.data.report;
    if (r) {
        const gaps = r.types.filter((t) => t.gap !== 0);
        if (gaps.length)
            out.push(`Counts do not add up for ${gaps.map((t) => t.label.toLowerCase()).join(', ')}.`);
        if (r.originals.missing.length + r.originals.changed.length)
            out.push('Some originals are missing or changed.');
        if ((!slot || slot === 'billing') && p.billing.legacy_on && r.money.some((m) => m.difference && !m.explanation && !p.billing.explained[`${m.payer.trim().toLowerCase()}|${m.bucket}`]))
            out.push('A difference in the balances is not explained.');
    }
    for (const s of slot ? [slot] : Object.keys(SLOTS)) {
        const [x] = await query(`select count(*) filter (where result is null)::int as open, count(*) filter (where result = 'fail')::int as failed, count(*)::int as n from mig_sample where project_id = $1 and slot = $2`, [p.id, s]);
        if (!x.n)
            out.push(`${SLOTS[s]}: no sample was drawn.`);
        else if (x.open || x.failed)
            out.push(`${SLOTS[s]}: ${x.open} samples to check, ${x.failed} failed.`);
    }
    const nogo = await query(`select label from mig_check where project_id = $1 and state = 'no_go'`, [p.id]);
    if (nogo.length)
        out.push(`Not supported yet: ${nogo.map((x) => x.label.toLowerCase()).join(', ')}.`);
    return out;
}
/** One approver signs from their own account. The fourth signature completes it. */
export async function signOff(ctx, id, slot, typedName, waveId = null) {
    const p = await openProject(ctx, id, { slot });
    if (await isOperator(ctx.user.id))
        throw forbidden('SupportSync staff cannot sign for the agency.');
    if (typedName.trim().toLowerCase() !== ctx.user.name.trim().toLowerCase())
        throw badRequest('Type your own name exactly as it appears on your account.');
    const stop = await signOffBlocks(p, waveId, slot);
    if (stop.length)
        throw badRequest(stop.slice(0, 6).join(' '));
    const signed = await query(`select slot, user_id from mig_signoff where project_id = $1 and withdrawn_at is null and coalesce(wave_id::text, '') = coalesce($2, '')`, [p.id, waveId]);
    if (signed.some((s) => s.slot === slot))
        throw conflict('This approval is already signed.');
    if (signed.some((s) => s.user_id === ctx.user.id) && !p.settings.one_person_two_slots)
        throw badRequest('You already signed another approval.');
    const [snap] = await query(`select * from mig_snapshot where project_id = $1 and ($2::uuid is null or wave_id = $2) order by number desc limit 1`, [p.id, waveId]);
    const m = await latestMapping(p.id, true);
    await query(`insert into mig_signoff (project_id, wave_id, slot, user_id, user_name, snapshot_id, evidence, exception_reason, at) values ($1,$2,$3,$4,$5,$6,$7,$8,$9)`, [p.id, waveId, slot, ctx.user.id, ctx.user.name, snap.id, JSON.stringify({ report: snap.number, report_hash: snap.hash, mapping_version: m?.version, exceptions: snap.data.exceptions.length, files: snap.data.manifest.length }), p.settings.one_person_two_slots, now()]);
    await note(ctx, p, `Signed a migration (${SLOTS[slot]})`);
    await log(ctx, p.id, 'sign', SLOTS[slot]);
    const complete = new Set([...signed.map((s) => s.slot), slot]).size === Object.keys(SLOTS).length;
    if (complete && !waveId) {
        await query(`update mig_project set signed_off_at = $2 where id = $1`, [p.id, now()]);
        await reach(p.id, 'signed_off');
    }
    return { complete };
}
// ---------- The change of system ----------
export async function setCheck(ctx, id, checkId, patch) {
    const p = await openProject(ctx, id);
    const [c] = await query(`select kind, owner_id from mig_check where id = $1 and project_id = $2`, [checkId, p.id]);
    if (!c)
        throw notFound('Checklist item');
    const daily = c.kind === 'parallel';
    const owner = daily && patch.state ? ctx.user.id : patch.owner_id === undefined ? c.owner_id : patch.owner_id;
    if (patch.state && patch.state !== 'open') {
        if (daily ? !['passed', 'failed'].includes(patch.state) : c.kind === 'job' ? !['passed', 'failed', 'no_go'].includes(patch.state) : patch.state !== 'done')
            throw badRequest('This result does not fit this item.');
        if (!owner)
            throw badRequest(`${c.kind === 'job' ? 'Tester' : 'Owner'} is required.`);
        if (c.kind === 'job' && owner !== ctx.user.id)
            throw forbidden('The named tester records the result.');
        if (['failed', 'no_go'].includes(patch.state) && !patch.comments?.trim())
            throw badRequest('Comments are required.');
    }
    await query(`update mig_check set state = coalesce($2, state), owner_id = $3, due_on = case when $4 then $5::date else due_on end, label = coalesce($6, label), comments = case when $7 then $8 else comments end, by_name = case when $2::text is null then by_name when $2 = 'open' then null else $9 end, at = case when $2::text is null then at when $2 = 'open' then null else $10 end where id = $1`, [checkId, patch.state ?? null, owner, patch.due_on !== undefined, patch.due_on ?? null, patch.label?.trim() || null, patch.comments !== undefined, patch.comments?.trim() || null, ctx.user.name, now()]);
    await log(ctx, p.id, 'check', patch.state ?? 'changed');
}
export async function addCheck(ctx, id, label) { const p = await openProject(ctx, id, { lead: true }); if (!label.trim())
    throw badRequest('Item is required.'); await query(`insert into mig_check (project_id, kind, key, label, position) values ($1,'checklist',gen_random_uuid()::text,$2,(select coalesce(max(position), 0) + 1 from mig_check where project_id = $1 and kind = 'checklist'))`, [p.id, label.trim().slice(0, 200)]); }
export async function removeCheck(ctx, id, checkId) { const p = await openProject(ctx, id, { lead: true }); const rows = await query(`delete from mig_check where id = $1 and project_id = $2 and kind = 'checklist' and key not in (${CHECKLIST.map((_, i) => `$${i + 3}`).join(',')}) returning 1`, [checkId, p.id, ...CHECKLIST.map(([k]) => k)]); if (!rows.length)
    throw badRequest('This item belongs to every change of system.'); }
/** Read-only access to the prior system for a named person after the change. The agency owner approves it; it ends by itself when the prior system is retired. */
export async function saveFallback(ctx, id, userId, until) {
    const p = await openProject(ctx, id, { slot: 'owner' });
    if (p.closed_at)
        throw conflict('This migration is closed.');
    if (!(await isStaff(p.agency_id, userId)))
        throw badRequest('Staff: choose a person in this agency.');
    if (until < dayOfValue(ctx.agency.timezone, now()))
        throw badRequest('Until: choose a day that is not past.');
    await query(`update mig_fallback set ended_at = $3, ended_by_name = $4 where project_id = $1 and user_id = $2 and ended_at is null`, [p.id, userId, now(), ctx.user.name]);
    await query(`insert into mig_fallback (project_id, user_id, until, approved_by_name, approved_at) values ($1,$2,$3,$4,$5)`, [p.id, userId, until, ctx.user.name, now()]);
    await log(ctx, p.id, 'fallback', `Read access until ${until}`);
    await note(ctx, p, 'Approved read access to the prior system');
}
export async function endFallback(ctx, id, fallbackId) { const p = await openProject(ctx, id, { slot: 'owner' }); const rows = await query(`update mig_fallback set ended_at = $3, ended_by_name = $4 where id = $1 and project_id = $2 and ended_at is null returning 1`, [fallbackId, p.id, now(), ctx.user.name]); if (!rows.length)
    throw notFound('Access'); await log(ctx, p.id, 'fallback', 'Ended'); }
export async function cutOver(ctx, id, reason = null) {
    const p = await openProject(ctx, id, { slot: 'owner' });
    if (p.cut_over_at)
        throw conflict('The change of system is already recorded.');
    const stop = [];
    if (!p.signed_off_at || !(await signedAll(p.id)))
        stop.push('The four approvals are not complete.');
    const checks = await query(`select kind, label, state from mig_check where project_id = $1`, [p.id]);
    const jobs = checks.filter((c) => c.kind === 'job' && c.state !== 'passed');
    const left = checks.filter((c) => c.kind === 'checklist' && c.state !== 'done');
    if (jobs.length)
        stop.push(`Not passed yet: ${jobs.map((c) => c.label.toLowerCase()).join(', ')}.`);
    if (left.length)
        stop.push(`Checklist: ${left.map((c) => c.label.toLowerCase()).join(', ')}.`);
    const testers = await query(`select distinct owner_id from mig_check where project_id = $1 and kind = 'job'`, [p.id]);
    if (testers.length === 1 && !p.settings.one_person_two_slots?.trim())
        stop.push('One person tested every daily job. Name a second tester, or the agency owner records an exception with a reason.');
    const today = dayOfValue(ctx.agency.timezone, now());
    if (p.cutover_on && p.cutover_on !== today && !reason?.trim())
        stop.push(`The cutover is planned for ${usDay(p.cutover_on)}. Give a reason to record it today.`);
    if (stop.length)
        throw badRequest(stop.join(' '));
    if (p.cutover_on && p.cutover_on !== today) {
        await log(ctx, p.id, 'change', `Cutover date ${p.cutover_on} changed to ${today}: ${reason.trim()}`);
        await note(ctx, p, `Cutover date changed from ${usDay(p.cutover_on)} to ${usDay(today)}: ${reason.trim()}`);
    }
    await query(`update mig_project set cut_over_at = $2, cutover_on = $3::date, updated_at = $2 where id = $1`, [p.id, now(), today]);
    for (let i = 1; i <= (p.settings.parallel_days ?? 0); i++)
        await query(`insert into mig_check (project_id, kind, key, label, position, due_on) values ($1,'parallel',$2,$3,$4,$5) on conflict do nothing`, [p.id, `day-${i}`, `Day ${i}`, i, addDays(dayOfValue(ctx.agency.timezone, now()), i - 1)]);
    await reach(p.id, 'cut_over');
    await note(ctx, p, 'Recorded the change of system');
    await log(ctx, p.id, 'cut_over', null);
}
const signedAll = async (projectId) => (await query(`select distinct slot from mig_signoff where project_id = $1 and withdrawn_at is null`, [projectId])).length === Object.keys(SLOTS).length;
/** The prior system may be switched off: nothing critical open, its records readable here, how long they are kept written down, and the change of system done. */
export async function retire(ctx, id) {
    const p = await openProject(ctx, id, { slot: 'owner' });
    if (p.closed_at)
        throw conflict('This migration is already closed.');
    const stop = [];
    if (!p.cut_over_at)
        stop.push('The change of system is not recorded.');
    if ((await query(`select 1 from mig_exception where project_id = $1 and critical and state = 'open'`, [p.id])).length)
        stop.push('A critical exception is open.');
    if (!p.settings.retention_years)
        stop.push('Years to keep the records is required.');
    const [snap] = await query(`select * from mig_snapshot where project_id = $1 order by number desc limit 1`, [p.id]);
    if (snap?.data.report.originals.missing.length)
        stop.push('Some originals cannot be read here.');
    if (stop.length)
        throw badRequest(stop.join(' '));
    await query(`update mig_project set closed_at = $2, updated_at = $2 where id = $1`, [p.id, now()]);
    await query(`update mig_fallback set ended_at = $2, ended_by_name = $3 where project_id = $1 and ended_at is null`, [p.id, now(), ctx.user.name]);
    await reach(p.id, 'closed');
    await note(ctx, p, 'Prior system may be retired');
    await log(ctx, p.id, 'retire', null);
}
// ---------- Destroying the copies ----------
export function disposalDue(p) { if (!p.signed_off_at)
    return null; const s = p.settings; return s.postponed_to ?? addDays(dayOfValue(p.source_zone, p.signed_off_at), p.settings.disposal_days); }
export async function postponeDisposal(ctx, id, to, reason) { const p = await openProject(ctx, id, { slot: 'privacy' }); if (!reason.trim())
    throw badRequest('Reason is required.'); const due = disposalDue(p); if (due && to <= due)
    throw badRequest(`The new date must be after ${usDay(due)}.`); await query(`update mig_project set settings = settings || $2::jsonb where id = $1`, [p.id, JSON.stringify({ postponed_to: to })]); await log(ctx, p.id, 'postpone', `${to}: ${reason.trim()}`); await note(ctx, p, `Postponed destroying the staging copies to ${to}: ${reason.trim()}`); }
const held = async (agencyId) => (await query(`select 1 from o_legal_hold where agency_id = $1 and deleted_at is null and released_on is null limit 1`, [agencyId])).length > 0;
/** Destroys the staging copies and the rows kept from them. Imported records and preserved originals stay. */
export async function dispose(p, by) {
    if (await held(p.agency_id))
        throw conflict('A legal hold keeps the staging copies.');
    const files = await query(`select id, name, sha256, size from mig_file where project_id = $1 and state = 'staged'`, [p.id]);
    const at = now();
    const gone = [];
    const written = () => query(`insert into mig_disposal (project_id, at, by_name, method, lines) values ($1,$2,$3,$4,$5)`, [p.id, at, by, 'Encrypted copies deleted from staging with the row values, results and trial runs made from them. Backup copies age out under the backup policy.', JSON.stringify(gone.map((f) => ({ name: f.name, sha256: f.sha256, size: f.size })))]);
    // What is gone is written down also when a later copy could not be deleted.
    try {
        for (const f of files) {
            await destroyStaged(p.agency_id, f.id);
            forgetTable(f.id);
            await query(`update mig_file set state = 'disposed', disposed_at = $2, profile = '{}' where id = $1`, [f.id, at]);
            gone.push(f);
        }
    }
    catch (e) {
        if (gone.length)
            await written();
        throw e;
    }
    await query(`update mig_result set detail = null, before = null where run_id in (select id from mig_run where project_id = $1)`, [p.id]);
    await query(`update mig_item set detail = null, candidates = '[]' where project_id = $1`, [p.id]);
    await written();
    return files.length;
}
export async function disposeNow(ctx, id) { const p = await openProject(ctx, id, { slot: 'privacy' }); if (!p.signed_off_at)
    throw badRequest('The copies are needed until the four approvals are complete.'); const files = await dispose(p, ctx.user.name); await log(ctx, p.id, 'dispose', `${files} files`); await note(ctx, p, `Destroyed ${files} staging copies`); return { files }; }
/** Once an hour: warns the owners ahead of the day, and destroys the copies when it has come. */
export async function disposalUpkeep() {
    for (const row of await query(`select id, agency_id from mig_project p where signed_off_at is not null and exists (select 1 from mig_file f where f.project_id = p.id and f.state = 'staged')`)) {
        const p = await loadProject(row.agency_id, row.id);
        const due = disposalDue(p);
        const today = dayOfValue(p.source_zone, now());
        const lead = p.settings.warn_days ?? 7;
        const { notifyMany } = await import('../messaging/notify.js');
        const people = [...new Set([...Object.values(p.approvers), p.lead_id])];
        if (today >= due) {
            if (await held(p.agency_id))
                continue;
            const n = await dispose(p, 'SupportSync');
            await query(`insert into mig_log (agency_id, project_id, at, user_name, action, detail) values ($1,$2,$3,'SupportSync','dispose',$4)`, [p.agency_id, p.id, now(), `${n} files`]);
            await notifyMany(p.agency_id, people, { kind: 'info', title: 'Staging copies of a migration were destroyed', body: `${n} files`, link: `/migrations/${p.id}` });
        }
        else if (today >= addDays(due, -lead) && !(await query(`select 1 from mig_log where project_id = $1 and action = 'warned' and detail = $2`, [p.id, due])).length) {
            await query(`insert into mig_log (agency_id, project_id, at, user_name, action, detail) values ($1,$2,$3,'SupportSync','warned',$4)`, [p.agency_id, p.id, now(), due]);
            await notifyMany(p.agency_id, people, { kind: 'warning', title: `Staging copies of a migration are destroyed on ${due.slice(5, 7)}/${due.slice(8)}/${due.slice(0, 4)}`, body: null, link: `/migrations/${p.id}?tab=signoff` });
        }
    }
}
// ---------- Templates ----------
export async function saveTemplate(ctx, id, name, notes) {
    const p = await openProject(ctx, id, { lead: true });
    if (!p.signed_off_at)
        throw badRequest('A template can be made once a migration from this system is signed off.');
    const m = await latestMapping(p.id, true);
    if (!m)
        throw badRequest('There is no published mapping.');
    const cats = await query(`select category, reason from mig_category where project_id = $1 and state = 'na'`, [p.id]);
    // Headings and choices only. Words of the file, fallbacks and reasons can hold something about a person, so list words are kept only where they are a list value here.
    const sheets = m.content.sheets.map((s) => ({ ...s, decisions: {}, columns: s.columns.map((c) => ({ column: c.column, field: c.field, ...(c.date_order ? { date_order: c.date_order } : {}), ...(c.join ? { join: c.join, join_with: c.join_with } : {}), ...(c.split_by ? { split_by: c.split_by, split_part: c.split_part } : {}), ...(c.field ? {} : { skip_reason: c.skip_reason ? 'Not imported' : null }) })) }));
    const [t] = await query(`insert into mig_template (source_system, name, content, notes, made_by_name, made_at) values ($1,$2,$3,$4,$5,$6) returning id`, [p.source_system, name.trim(), JSON.stringify({ sheets, categories: Object.fromEntries(cats.map((c) => [c.category, 'Not in this system'])) }), notes?.trim() || null, 'SupportSync', now()]);
    await log(ctx, p.id, 'template', name);
    return t;
}
export { takeSnapshot, STAGES };
