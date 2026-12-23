// The agency's own choices for plan data files: who must approve, how sure a match must be, and how
// its dropdown values line up with the statewide codes. Defaults come from schemas/crosswalks.json.
import { dayIn } from '../../lib/agency-date.js';
import { query } from '../../db/client.js';
import { now } from '../../lib/clock.js';
import crosswalks from './schemas/crosswalks.json' with { type: 'json' };
export const defaultSettings = () => ({ requireSecondApprover: true, reviewScore: 60, taskAssigneeId: null, staff: {}, csServiceByProgram: {}, repeatReferralStatus: {}, ackDays: {}, crosswalks: structuredClone(crosswalks) });
export async function getSettings(agencyId) {
    const [row] = await query(`select settings from exchange_settings where agency_id = $1`, [agencyId]);
    const base = defaultSettings();
    const saved = row?.settings ?? {};
    return { ...base, ...saved, staff: saved.staff ?? {}, csServiceByProgram: saved.csServiceByProgram ?? {}, repeatReferralStatus: saved.repeatReferralStatus ?? {}, ackDays: saved.ackDays ?? {}, crosswalks: { ...base.crosswalks, ...(saved.crosswalks ?? {}) } };
}
export async function saveSettings(ctx, patch) {
    const next = { ...(await getSettings(ctx.agency.id)), ...patch };
    await query(`insert into exchange_settings (agency_id, settings, updated_at, updated_by) values ($1, $2, $3, $4)
     on conflict (agency_id) do update set settings = excluded.settings, updated_at = excluded.updated_at, updated_by = excluded.updated_by`, [ctx.agency.id, JSON.stringify(next), now(), ctx.user.id]);
    return next;
}
/** Adds a line to a file's history. */
export async function logEvent(ctx, fileId, action, summary, detail = {}) {
    await query(`insert into exchange_event (agency_id, file_id, at, user_id, user_name, action, summary, detail) values ($1,$2,$3,$4,$5,$6,$7,$8)`, [ctx.agency.id, fileId, now(), ctx.user.id, ctx.user.name, action, summary, JSON.stringify(detail)]);
}
export const todayIn = dayIn;
