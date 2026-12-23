// Closing an agency, step by step: the agency is told, its open work is known, its last full export is in its hands, somebody recorded how long the
// records are kept and by whom, its connections are cut, and only then nobody can sign in. Nothing is deleted here. Precedents: Google Workspace
// subscription end (export first), Okta deactivate before delete. Research: CONS-207 to CONS-211, 45 CFR 164.504(e)(2)(ii)(J) for the end of an agreement.
import { query } from '../../../db/client.js';
import { dayIn } from '../../../lib/agency-date.js';
import { now } from '../../../lib/clock.js';
import { badRequest, notFound } from '../../../lib/errors.js';
import { usDay } from '../../../lib/words.js';
import { registerDdl } from '../../../platform/ddl.js';
import { consoleAudit } from '../access.js';
import { endingOf, OUTCOME_KEYS } from '../endings.js';
import { loadAgency, patchPlatformInfo, platformInfo } from '../tenant-info.js';
registerDdl(`create table if not exists pc_closing (id uuid primary key default gen_random_uuid(), agency_id uuid not null references agency(id) on delete cascade, reason text not null, reference text, last_day date not null, state text not null default 'open', started_at timestamptz not null, started_by_name text not null, read_only_at timestamptz,
  export_id uuid, export_to text, export_at timestamptz, export_by_name text, keep_text text, keep_until date, keep_reference text, keep_by_name text, keep_at timestamptz, cut jsonb, cut_at timestamptz, cut_by_name text, ended_at timestamptz, ended_by_name text, stop_reason text)`, `create unique index if not exists pc_closing_open_idx on pc_closing (agency_id) where state = 'open'`);
const COLUMNS = `c.*, to_char(c.last_day, 'YYYY-MM-DD') as last_day, to_char(c.keep_until, 'YYYY-MM-DD') as keep_until`;
const openOne = async (agencyId) => { const [c] = await query(`select ${COLUMNS} from pc_closing c where agency_id = $1 and state = 'open'`, [agencyId]); if (!c)
    throw notFound('Closing'); return c; };
async function tell(agencyId, title, body) { const people = await query(`select distinct m.user_id from membership m join role r on r.id = m.role_id where m.agency_id = $1 and m.status = 'active' and r.key in ('agency_admin', 'privacy_officer')`, [agencyId]); const { notifyMany } = await import('../../messaging/notify.js'); await notifyMany(agencyId, people.map((p) => p.user_id), { kind: 'warning', title, body, link: '/admin/data-export' }); }
/** Ways in and out that are cut: each is told by kind and count. A thing that was already off is not counted. */
const CUT = [
    ['Connected apps', `update fhir_app set status = 'disabled', disabled_at = $2 where agency_id = $1 and disabled_at is null`], ['App sign-ins', `update fhir_token set revoked_at = $2, revoked_reason = 'The agency closed' where agency_id = $1 and revoked_at is null`], ['Calendar connections', `delete from calendar_connection where agency_id = $1 and $2::timestamptz is not null`],
    ['Payer and plan connections', `update o_exchange_connection set status = 'inactive', updated_at = $2 where agency_id = $1 and deleted_at is null and coalesce(status, 'active') <> 'inactive'`], ['Open staff invitations', `update invitation set revoked_at = $2 where agency_id = $1 and accepted_at is null and revoked_at is null`], ['Open member invitations', `update portal_invite set revoked_at = $2 where agency_id = $1 and used_at is null and revoked_at is null`], ['Record sharing codes', `update share_code set cancelled_at = $2 where agency_id = $1 and cancelled_at is null`], ['Booking links', `delete from calendar_booking_link where agency_id = $1 and used_at is null and $2::timestamptz is not null`],
];
export async function closingOf(agencyId) {
    const history = await query(`select ${COLUMNS} from pc_closing c where agency_id = $1 order by started_at desc`, [agencyId]);
    const current = history.find((c) => c.state === 'open') ?? null;
    const open = [];
    if (current)
        for (const m of OUTCOME_KEYS) {
            const e = await endingOf(agencyId, m);
            if (e.open.length)
                open.push({ module: e.name, open: e.open });
        }
    const exports = current ? await query(`select id, requested_name, finished_at, expires_at, parts from data_export where agency_id = $1 and kind = 'agency' and group_id is null and state in ('ready', 'expired') and requested_at >= $2 and parts @> array['records', 'documents', 'health', 'audit'] order by finished_at desc`, [agencyId, current.started_at]) : [];
    return { current, history: history.filter((c) => c !== current), open, exports, blocks: current ? await blocks(current) : [] };
}
/** What must be done before access ends for good, in words. */
async function blocks(c) { const a = await loadAgency(c.agency_id); const out = []; if (c.last_day >= dayIn(a.timezone))
    out.push(`The last day is ${usDay(c.last_day)}.`); if (!c.export_at)
    out.push('The final export is not confirmed.'); if (!c.keep_at)
    out.push('The instruction on keeping records is not recorded.'); if (!c.cut_at)
    out.push('Connections are not cut.'); return out; }
export async function startClosing(o, agencyId, input) {
    const a = await loadAgency(agencyId);
    if (platformInfo(a).company)
        throw badRequest('This is SupportSync’s own workspace.');
    if (a.status === 'closed')
        throw badRequest('This agency is closed.');
    if (input.last_day < dayIn(a.timezone))
        throw badRequest('The last day has passed.');
    const made = await query(`insert into pc_closing (agency_id, reason, reference, last_day, started_at, started_by_name) values ($1,$2,$3,$4,$5,$6) on conflict do nothing returning 1`, [agencyId, input.reason.trim(), input.reference?.trim() || null, input.last_day, now(), o.user.name]);
    if (!made.length)
        throw badRequest('This agency is being closed already.');
    await consoleAudit(o, { action: 'closing.start', area: 'tenants', agencyId, summary: `Started to close ${a.name}. Last day: ${input.last_day}.`, reason: input.reason, agencySummary: `Your agency’s last working day in SupportSync is ${input.last_day}.` });
    await tell(agencyId, `Your agency’s last day in SupportSync is ${usDay(input.last_day)}`, 'Until then everything works. After it, records can be read and exported. Take a full export of your records.');
}
export async function changeClosing(o, agencyId, input) { const c = await openOne(agencyId); const a = await loadAgency(agencyId); if (c.read_only_at)
    throw badRequest('The last day has passed. Stop the closing to give access back.'); if (input.last_day < dayIn(a.timezone))
    throw badRequest('The last day has passed.'); await query(`update pc_closing set last_day = $2 where id = $1`, [c.id, input.last_day]); await consoleAudit(o, { action: 'closing.date', area: 'tenants', agencyId, summary: `The last day of ${a.name} is ${input.last_day}.`, before: c.last_day, after: input.last_day, reason: input.reason, agencySummary: `Your agency’s last working day is now ${input.last_day}.` }); await tell(agencyId, `Your agency’s last day is now ${usDay(input.last_day)}`, 'Until then everything works.'); }
export async function stopClosing(o, agencyId, reason) { const c = await openOne(agencyId); const a = await loadAgency(agencyId); await query(`update pc_closing set state = 'stopped', stop_reason = $2, ended_at = $3, ended_by_name = $4 where id = $1`, [c.id, reason.trim(), now(), o.user.name]); if (c.read_only_at) {
    await query(`update agency set status = 'active', updated_at = $2 where id = $1`, [agencyId, now()]);
    await patchPlatformInfo(agencyId, { suspendedReason: null });
} await consoleAudit(o, { action: 'closing.stop', area: 'tenants', agencyId, summary: `${a.name} is not closed.${c.cut_at ? ' Connections that were cut stay cut.' : ''}`, reason, agencySummary: 'Your agency is not closed. Everything works again.' }); await tell(agencyId, 'Your agency stays open', c.cut_at ? 'Connections to other systems must be set up again.' : 'Everything works as before.'); }
export async function confirmExport(o, agencyId, input) { const c = await openOne(agencyId); const { exports } = await closingOf(agencyId); if (!exports.some((e) => e.id === input.export_id))
    throw badRequest('Choose a finished full export with records, documents, health records and the audit log, made after the closing started.'); await query(`update pc_closing set export_id = $2, export_to = $3, export_at = $4, export_by_name = $5 where id = $1`, [c.id, input.export_id, input.to.trim(), now(), o.user.name]); await consoleAudit(o, { action: 'closing.export', area: 'tenants', agencyId, summary: 'The agency confirmed that it has its final full export.', after: input, agencySummary: `Your final full export was handed over. Confirmed by ${input.to.trim()}.` }); }
/** Records are kept or destroyed on the agency's written instruction. The date is never guessed. */
export async function recordKeeping(o, agencyId, input) { const c = await openOne(agencyId); await query(`update pc_closing set keep_text = $2, keep_until = $3, keep_reference = $4, keep_by_name = $5, keep_at = $6 where id = $1`, [c.id, input.text.trim(), input.until, input.reference.trim(), o.user.name, now()]); await consoleAudit(o, { action: 'closing.keep', area: 'tenants', agencyId, summary: 'Recorded the agency’s instruction on its records.', after: input, agencySummary: `Your instruction on your records was recorded, reference ${input.reference.trim()}.` }); }
export async function cutConnections(o, agencyId) { const c = await openOne(agencyId); if (!c.read_only_at)
    throw badRequest('Connections are cut after the last day.'); const done = []; for (const [what, sql] of CUT)
    done.push({ what, n: (await query(`${sql} returning 1`, [agencyId, now()])).length }); await patchPlatformInfo(agencyId, { goAhead: null, payerPlans: {} }); await query(`update pc_closing set cut = $2, cut_at = $3, cut_by_name = $4 where id = $1`, [c.id, JSON.stringify(done), now(), o.user.name]); await consoleAudit(o, { action: 'closing.cut', area: 'tenants', agencyId, summary: `Cut the connections: ${done.filter((d) => d.n).map((d) => `${d.what} (${d.n})`).join(', ') || 'none were open'}.`, agencySummary: 'Connections to other systems were cut.' }); return done; }
export async function finishClosing(o, agencyId, confirmName) { const c = await openOne(agencyId); const a = await loadAgency(agencyId); const left = await blocks(c); if (left.length)
    throw badRequest(left.join(' ')); if (confirmName.trim() !== a.name)
    throw badRequest('Type the agency’s name exactly as it is shown.'); await tell(agencyId, 'Your agency’s workspace is closed', 'Ask SupportSync if you need your records.'); await query(`update pc_closing set state = 'closed', ended_at = $2, ended_by_name = $3 where id = $1`, [c.id, now(), o.user.name]); await query(`update agency set status = 'closed', updated_at = $2 where id = $1`, [agencyId, now()]); await consoleAudit(o, { action: 'closing.finish', area: 'tenants', agencyId, summary: `${a.name} is closed. No record was deleted.`, reason: c.reason, agencySummary: 'The workspace is closed. No record was deleted.' }); }
/** On the day after the last day the agency can only read and export. */
export async function runClosings() { let n = 0; for (const c of await query(`select c.id, c.agency_id, to_char(c.last_day, 'YYYY-MM-DD') as last_day, a.timezone, a.name from pc_closing c join agency a on a.id = c.agency_id where c.state = 'open' and c.read_only_at is null`)) {
    if (c.last_day >= dayIn(c.timezone))
        continue;
    await query(`update pc_closing set read_only_at = $2 where id = $1`, [c.id, now()]);
    await patchPlatformInfo(c.agency_id, { suspendedReason: `The last working day was ${usDay(c.last_day)}.` });
    await query(`update agency set status = 'read_only', updated_at = $2 where id = $1`, [c.agency_id, now()]);
    await consoleAudit(null, { action: 'closing.read_only', area: 'tenants', agencyId: c.agency_id, summary: `${c.name} is read-only: its last day was ${c.last_day}.`, agencySummary: 'Records can now be read and exported, not changed.' });
    await tell(c.agency_id, 'Your agency is read-only', 'Records can be read and exported. Take your full export now.');
    n++;
} return n; }
