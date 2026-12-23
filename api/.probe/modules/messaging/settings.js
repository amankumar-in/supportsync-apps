// The agency's own communication settings (kept in agency.settings.messaging) and each person's settings.
import { memberLink } from '../portal/links.js';
import { query } from '../../db/client.js';
import { now } from '../../lib/clock.js';
export const DEFAULT_SETTINGS = {
    quietStart: '19:00', quietEnd: '09:00', capPerDay: 1, capPerWeek: 3, capsConfirmed: false, givenTopics: ['appointments', 'care_notices', 'conversation'], freeTextSms: false, requireVerified: true, maxSmsLength: 320,
    responseTargetMinutes: null, helpPhone: null, secureLink: null, smsNumber: null, inboundEmail: null, autoCloseDays: null, defaultLanguage: 'english',
};
export function messagingSettings(agency) {
    const saved = (agency.settings ?? {}).messaging;
    const merged = { ...DEFAULT_SETTINGS, displayName: agency.name, helpPhone: agency.phone ?? null, ...(saved ?? {}) };
    return { ...merged, secureLink: merged.secureLink || (agency.slug ? memberLink({ slug: agency.slug }, '/messages') : null), displayName: (merged.displayName || agency.name).trim() };
}
export async function saveMessagingSettings(agencyId, patch) {
    await query(`update agency set settings = jsonb_set(coalesce(settings, '{}'::jsonb), '{messaging}', coalesce(settings->'messaging', '{}'::jsonb) || $2::jsonb), updated_at = $3 where id = $1`, [agencyId, JSON.stringify(patch), now()]);
}
export async function loadAgency(agencyId) {
    const rows = await query(`select * from agency where id = $1`, [agencyId]);
    return rows[0] ?? null;
}
const emptyNotify = () => ({ events: {}, digestHour: 8, quietStart: null, quietEnd: null, pausedUntil: null });
export async function userSetting(agencyId, userId) {
    const rows = await query(`select signature, out_of_office, notify, digest_sent_at, push_subscriptions from msg_user_setting where agency_id = $1 and user_id = $2`, [agencyId, userId]);
    const row = rows[0];
    return {
        signature: row?.signature ?? null, out_of_office: { from: null, until: null, ...(row?.out_of_office ?? {}) }, notify: { ...emptyNotify(), ...(row?.notify ?? {}), events: { ...(row?.notify?.events ?? {}) } },
        digest_sent_at: row?.digest_sent_at ?? null, push_subscriptions: row?.push_subscriptions ?? [],
    };
}
export async function saveUserSetting(agencyId, userId, patch) {
    const current = await userSetting(agencyId, userId);
    const next = { ...current, ...patch };
    await query(`insert into msg_user_setting (agency_id, user_id, signature, out_of_office, notify, push_subscriptions, updated_at) values ($1,$2,$3,$4,$5,$6,$7)
     on conflict (agency_id, user_id) do update set signature = excluded.signature, out_of_office = excluded.out_of_office, notify = excluded.notify, push_subscriptions = excluded.push_subscriptions, updated_at = excluded.updated_at`, [agencyId, userId, next.signature, JSON.stringify(next.out_of_office ?? {}), JSON.stringify(next.notify), JSON.stringify(next.push_subscriptions ?? []), now()]);
    return next;
}
