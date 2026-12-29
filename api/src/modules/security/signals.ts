// Signals for the privacy officer: a person opens far more restricted records than they usually do, exports many records, signs in
// from a new country, or keeps failing the identity check. A signal states facts about work with records. It opens no incident, stops nobody
// and names no member; the privacy officer decides. Precedent: the access alerts in Imprivata FairWarning. Rule: 45 CFR 164.308(a)(1)(ii)(D).
import { z } from 'zod';
import { countryKnown, onLockedOut, onNewCountry } from '../../auth/events.js';
import { query, queryAs } from '../../db/client.js';
import { inAgency } from '../../db/scope.js';
import { addDays, dayIn } from '../../lib/agency-date.js';
import { now } from '../../lib/clock.js';
import { conflict, notFound } from '../../lib/errors.js';
import { defineAction, fieldError } from '../../platform/actions.js';
import { audit, watchAudit } from '../../platform/audit.js';
import { registerDdl } from '../../platform/ddl.js';
import { getRecord, picklistOptions, updateRecord } from '../../platform/engine.js';
import { getObject } from '../../platform/registry.js';
import { notify } from '../clinical/common.js';
import { openDetectedIncident } from '../compliance/privacy.js';
import { officerFor, settingsFor } from '../compliance/settings.js';
import { systemCtx } from '../workflow/store.js';

registerDdl(
  `create table if not exists privacy_signal (id uuid primary key default gen_random_uuid(), agency_id uuid not null references agency(id) on delete cascade, user_id text not null, kind text not null, first_at timestamptz not null, last_at timestamptz not null,
     facts jsonb not null, reviewed_at timestamptz, reviewed_by text, outcome text, note text, incident_id uuid)`,
  `create unique index if not exists privacy_signal_open_idx on privacy_signal (agency_id, user_id, kind) where reviewed_at is null`,
  `create index if not exists privacy_signal_at_idx on privacy_signal (agency_id, last_at desc)`,
);

export const KINDS = {
  restricted_opens: 'Many restricted records opened', bulk_export: 'Large export', new_country: 'Sign-in from a new country', wrong_entries: 'Repeated failed identity checks', unusual_hours: 'Records opened at an unusual hour', failed_sign_ins: 'Repeated failed sign-ins', own_record: 'Own member record asked for', vip_record: 'VIP record opened', restricted_matches: 'Repeated order attempts that match restricted information',
} as const;
type Kind = keyof typeof KINDS;
interface Fact { name: string; value: string | number }
interface Signal { id: string; user_id: string; kind: Kind; first_at: Date; last_at: Date; facts: Fact[]; reviewed_at: Date | null; reviewed_by: string | null; outcome: string | null; note: string | null; incident_id: string | null }

/** Keeps one open signal per person and kind; what is noticed again brings it up to date. The officer is told once, and never about themselves. */
async function raise(agencyId: string, userId: string, kind: Kind, facts: Fact[]): Promise<void> {
  if (!(await query(`select 1 from membership where agency_id = $1 and user_id = $2 and status = 'active'`, [agencyId, userId])).length) return;
  const [made] = await query<{ fresh: boolean }>(
    `insert into privacy_signal (agency_id, user_id, kind, first_at, last_at, facts) values ($1,$2,$3,$4,$4,$5) on conflict (agency_id, user_id, kind) where reviewed_at is null
     do update set last_at = excluded.last_at, facts = excluded.facts returning (xmax = 0) as fresh`, [agencyId, userId, kind, now(), JSON.stringify(facts)]);
  if (made?.fresh) await notify(await systemCtx(agencyId), await officerFor(agencyId, [userId]), 'A privacy signal needs your review', 'Open it for details.', '/compliance?tab=signals');
}

const DAYS = 28;
/** The start of what is counted: the agency's day, or the last review on it, so that a reviewed signal does not come back for the same work. */
const SINCE = `greatest(($3::date::timestamp at time zone $4), coalesce((select max(reviewed_at) from privacy_signal where agency_id = $1 and user_id = $2 and kind = $5), '-infinity'::timestamptz))`;
const zoneOf = async (agencyId: string) => (await query<{ timezone: string }>(`select timezone from agency where id = $1`, [agencyId]))[0]!.timezone;

async function manyOpens(agencyId: string, userId: string): Promise<void> {
  const s = await settingsFor(agencyId); const zone = await zoneOf(agencyId); const today = dayIn(zone, now());
  const [n] = await query<{ opened: number }>(`select count(distinct (object, record_id))::int as opened from audit_log where agency_id = $1 and user_id = $2 and restricted and at >= ${SINCE}`, [agencyId, userId, today, zone, 'restricted_opens']);
  if (!n || n.opened < s.signal_opens) return;
  const [usual] = await query<{ usual: number | null }>(
    `select avg(n)::float as usual from (select count(distinct (object, record_id)) as n from audit_log where agency_id = $1 and user_id = $2 and restricted and at >= ($3::date::timestamp at time zone $5) and at < ($4::date::timestamp at time zone $5) group by (at at time zone $5)::date) d`,
    [agencyId, userId, addDays(today, -DAYS), today, zone]);
  if (n.opened < (usual?.usual ?? 0) * s.signal_times) return;
  await raise(agencyId, userId, 'restricted_opens', [{ name: 'Restricted records opened that day', value: n.opened }, { name: 'Usual number in a day', value: Math.round((usual?.usual ?? 0) * 10) / 10 }]);
}

async function manyExported(agencyId: string, userId: string, whole: boolean): Promise<void> {
  const s = await settingsFor(agencyId); const zone = await zoneOf(agencyId);
  const [n] = await query<{ rows: number; files: number }>(`select coalesce(sum(rows), 0)::int as rows, count(*)::int as files from audit_log where agency_id = $1 and user_id = $2 and rows is not null and at >= ${SINCE}`, [agencyId, userId, dayIn(zone, now()), zone, 'bulk_export']);
  if (!whole && (!n || n.rows < s.signal_rows)) return;
  await raise(agencyId, userId, 'bulk_export', [...(whole ? [{ name: 'Whole data file', value: 'Downloaded' }] : []), { name: 'Records exported that day', value: n?.rows ?? 0 }, { name: 'Files that day', value: (n?.files ?? 0) + (whole ? 1 : 0) }]);
}

/** Different medications typed for one member that met something restricted: by trying names, a person could find out what it is. */
async function manyMatches(agencyId: string, userId: string): Promise<void> {
  const s = await settingsFor(agencyId); const zone = await zoneOf(agencyId);
  const [n] = await query<{ tried: number }>(`select count(*)::int as tried from restricted_match where agency_id = $1 and user_id = $2 and first_at >= ${SINCE} group by member_id order by 1 desc limit 1`, [agencyId, userId, dayIn(zone, now()), zone, 'restricted_matches']);
  if (n && n.tried >= s.signal_matches) await raise(agencyId, userId, 'restricted_matches', [{ name: 'Medication attempts for one member that day', value: n.tried }]);
}

/** Hours of the day in which each person opened records in the last weeks, worked out once a day per person. */
const usualHours = new Map<string, { day: string; hours: Set<number> | null }>();
/** Below this many days of work nobody knows yet what is usual. */
const ENOUGH_DAYS = 10;
async function atOddHour(agencyId: string, userId: string): Promise<void> {
  const zone = await zoneOf(agencyId); const at = now(); const day = dayIn(zone, at); const key = `${agencyId} ${userId}`; let known = usualHours.get(key);
  if (known?.day !== day) {
    const rows = await query<{ hour: number; days: number }>(`select h.hour, (select count(distinct (at at time zone $5)::date)::int from audit_log where agency_id = $1 and user_id = $2 and action = 'view' and at >= ($3::date::timestamp at time zone $5) and at < ($4::date::timestamp at time zone $5)) as days
       from (select distinct extract(hour from at at time zone $5)::int as hour from audit_log where agency_id = $1 and user_id = $2 and action = 'view' and at >= ($3::date::timestamp at time zone $5) and at < ($4::date::timestamp at time zone $5)) h`, [agencyId, userId, addDays(day, -DAYS), day, zone]);
    known = { day, hours: rows.length && rows[0]!.days >= ENOUGH_DAYS ? new Set(rows.map((r) => r.hour)) : null }; usualHours.set(key, known);
  }
  if (!known.hours) return; const hour = Number(new Intl.DateTimeFormat('en-US', { timeZone: zone, hour: 'numeric', hourCycle: 'h23' }).format(at));
  // An hour beside a usual one is an early start or a late end.
  if ([hour - 1, hour, hour + 1].some((h) => known.hours!.has((h + 24) % 24))) return;
  const [n] = await query<{ opened: number }>(`select count(distinct (object, record_id))::int as opened from audit_log where agency_id = $1 and user_id = $2 and action = 'view' and at >= ${SINCE}`, [agencyId, userId, day, zone, 'unusual_hours']);
  const usual = [...known.hours].sort((a, b) => a - b); const clock = (h: number) => `${h % 12 || 12} ${h % 24 < 12 ? 'AM' : 'PM'}`;
  await raise(agencyId, userId, 'unusual_hours', [{ name: 'Usually opens records', value: `${clock(usual[0]!)} to ${clock(usual[usual.length - 1]! + 1)}` }, { name: 'Time', value: new Intl.DateTimeFormat('en-US', { timeZone: zone, hour: 'numeric', minute: '2-digit' }).format(at) }, { name: 'Records opened that day', value: n?.opened ?? 0 }]);
}

/** Somebody opened the record of a VIP, or their own as a member: the same email address, the same phone and last name, or their own sign-in to the member website (PLAT-137).
 *  The signal says how often, never whose record: the audit trail shows that to the privacy officer. */
async function whoseRecord(agencyId: string, userId: string, object: string, recordId: string, refused: boolean): Promise<void> {
  if (!/^[0-9a-f-]{36}$/i.test(recordId)) return; const def = getObject(object); if (object !== 'member' && !def?.fields.some((f) => f.key === 'member_id' && f.ref === 'member')) return;
  const [m] = await query<{ vip: boolean; own: boolean }>(`select coalesce(m.vip, false) as vip, (lower(m.email) = lower(u.email) or (lower(m.last_name) = lower(split_part(u.name, ' ', -1)) and right(regexp_replace(m.phone, '\\D', '', 'g'), 10) = right(regexp_replace(s.phone, '\\D', '', 'g'), 10) and length(regexp_replace(s.phone, '\\D', '', 'g')) >= 10)
      or exists (select 1 from portal_account p where p.agency_id = $1 and p.user_id = $2 and (p.member_id = m.id or exists (select 1 from portal_grant g where g.agency_id = $1 and g.account_id = p.id and g.member_id = m.id and g.revoked_at is null)))) is true as own
     from o_member m join "user" u on u.id = $2 left join staff_account s on s.agency_id = $1 and s.user_id = $2 where m.agency_id = $1 and m.id = ${object === 'member' ? '$3::uuid' : `(select r.member_id from o_${object} r where r.agency_id = $1 and r.id = $3::uuid)`}`, [agencyId, userId, recordId]);
  if (m?.own) await seenAgain(agencyId, userId, 'own_record'); if (m?.vip && !refused) await seenAgain(agencyId, userId, 'vip_record');
}
async function seenAgain(agencyId: string, userId: string, kind: 'own_record' | 'vip_record'): Promise<void> {
  const [open] = await query<{ n: number }>(`select coalesce((facts->0->>'value')::int, 0) as n from privacy_signal where agency_id = $1 and user_id = $2 and kind = $3 and reviewed_at is null`, [agencyId, userId, kind]);
  await raise(agencyId, userId, kind, [{ name: 'Pages opened', value: (open?.n ?? 0) + 1 }]);
}

watchAudit(async (e) => {
  if (!e.agencyId || !e.userId) return;
  if ((e.action === 'view' || e.action === 'refused') && e.object && e.recordId) await whoseRecord(e.agencyId, e.userId, e.object, e.recordId, e.action === 'refused' || e.outcome === 'refused');
  if (e.action === 'view' && e.recordId && e.outcome !== 'refused') await atOddHour(e.agencyId, e.userId);
  if (e.action === 'restricted_match' && e.object === 'member') await manyMatches(e.agencyId, e.userId);
  if (e.restricted) await manyOpens(e.agencyId, e.userId);
  if (e.rows === 'all' || (e.rows && e.rows > 0)) await manyExported(e.agencyId, e.userId, e.rows === 'all');
});

const countryName = (code: string) => (code === 'T1' ? 'Tor network' : new Intl.DisplayNames(['en'], { type: 'region' }).of(code) ?? code);
onNewCountry(async (userId, country, before) => {
  const agencies = await queryAs<{ agency_id: string }>('sign-in', `select agency_id from membership where user_id = $1 and status = 'active'`, [userId]);
  for (const a of agencies) await inAgency(a.agency_id, () => raise(a.agency_id, userId, 'new_country', [{ name: 'Country', value: countryName(country) }, { name: 'Countries before', value: before.map(countryName).sort().join(', ') }]));
});

onLockedOut(async (userId) => {
  for (const a of await queryAs<{ agency_id: string }>('sign-in', `select agency_id from membership where user_id = $1 and status = 'active'`, [userId])) await inAgency(a.agency_id, async () => {
    const [n] = await queryAs<{ n: number }>('sign-in', `select count(*)::int as n from auth_event where user_id = $1 and outcome in ('failed', 'locked') and at >= $2`, [userId, new Date(now().getTime() - 86_400_000)]);
    await raise(a.agency_id, userId, 'failed_sign_ins', [{ name: 'Failed sign-ins in 24 hours', value: n?.n ?? 0 }]); });
});

/** Too many wrong passwords or PINs where the person has to confirm who they are. */
export const wrongEntries = (agencyId: string, userId: string, tries: number) => raise(agencyId, userId, 'wrong_entries', [{ name: 'Wrong entries in a row', value: tries }]);

defineAction({
  name: 'mark_vip_record', title: 'Mark a VIP record', effect: 'change', permission: ['compliance.manage'], description: 'Marks a member’s record as a VIP record, or takes the mark away. While it is marked, the privacy officer hears of each day on which staff open it.',
  input: z.object({ member_id: z.uuid().describe('The member.'), vip: z.boolean().describe('True marks the record, false takes the mark away.') }),
  run: async (ctx, i) => { await getRecord(ctx, 'member', i.member_id); await updateRecord(ctx, 'member', i.member_id, { vip: i.vip }, { system: true }); return { ok: true }; },
});

defineAction({
  name: 'list_privacy_signals', title: 'List privacy signals', effect: 'read', permission: ['compliance.manage'], duty: true,
  description: 'What the product noticed about access to records: many restricted records opened, large exports, a sign-in from a new country, repeated wrong identity checks, the person’s own record or a VIP record opened. Newest first. Signals about yourself are not shown.',
  input: z.object({ status: z.enum(['to_review', 'all']).default('to_review').describe('to_review: not decided yet. all: also the reviewed ones.') }),
  // Without the country from the network in front of the server, the signal for a new country can never come. That is said, not left silent.
  run: async (ctx, i) => ({ country_known: await countryKnown(ctx.agency.id), signals: (await query<Signal & { user_name: string | null; reviewed_by_name: string | null; incident_number: string | null }>(
    `select s.*, u.name as user_name, r.name as reviewed_by_name, p.number as incident_number from privacy_signal s left join "user" u on u.id = s.user_id left join "user" r on r.id = s.reviewed_by left join o_privacy_incident p on p.id = s.incident_id
      where s.agency_id = $1 and s.user_id <> $2 and ($3 or s.reviewed_at is null) order by s.last_at desc limit 300`, [ctx.agency.id, ctx.user.id, i.status === 'all'])).map((s) => ({ ...s, title: KINDS[s.kind] })) }),
});

defineAction({
  name: 'review_privacy_signal', title: 'Review a privacy signal', effect: 'change', permission: ['compliance.manage'], duty: true,
  description: 'Records what the privacy officer found: explained, or a privacy incident, which is then opened with the facts of the signal. Nobody reviews a signal about themselves.',
  input: z.object({
    signal_id: z.uuid('Signal is required.').describe('The signal.'), outcome: z.enum(['explained', 'incident'], { error: 'Decision is required.' }).describe('explained: the access was in order. incident: open a privacy incident.'),
    category: z.string().optional().describe('With incident: a value of the picklist privacy_category.'), severity: z.enum(['1', '2', '3', '4']).optional().describe('With incident: 1 critical to 4 low.'),
    note: z.string({ error: 'Comments are required.' }).trim().min(1, 'Comments are required.').max(1000).describe('What was checked and found.'),
  }),
  run: async (ctx, i) => {
    const [s] = await query<Signal>(`select * from privacy_signal where id = $1 and agency_id = $2 and user_id <> $3`, [i.signal_id, ctx.agency.id, ctx.user.id]);
    if (!s) throw notFound('Privacy signal'); if (s.reviewed_at) throw conflict('This signal has been reviewed.');
    if (i.outcome === 'incident' && !(await picklistOptions(ctx.agency.id, 'privacy_category')).some((o) => o.value === i.category)) throw fieldError('category', 'Category is required.');
    if (i.outcome === 'incident' && !i.severity) throw fieldError('severity', 'Severity is required.');
    // Taken first, so that two reviewers at the same moment do not both decide.
    const [taken] = await query<Signal>(`update privacy_signal set reviewed_at = $2, reviewed_by = $3, outcome = $4, note = $5 where id = $1 and reviewed_at is null returning *`, [s.id, now(), ctx.user.id, i.outcome, i.note]);
    if (!taken) throw conflict('This signal has been reviewed.');
    let incident: { id: string; number: string } | null = null;
    if (i.outcome === 'incident') {
      try { incident = await openDetectedIncident(ctx.agency.id, { rule: s.kind, rule_name: KINDS[s.kind], severity: i.severity!, category: i.category!, what_happened: `${KINDS[s.kind]}.`, facts: s.facts, user_id: s.user_id, occurred_at: new Date(s.first_at), same: s.id }); }
      catch (error) { await query(`update privacy_signal set reviewed_at = null, reviewed_by = null, outcome = null, note = null where id = $1`, [s.id]); throw error; }
      await query(`update privacy_signal set incident_id = $2 where id = $1`, [s.id, incident.id]);
    }
    await audit({ agencyId: ctx.agency.id, userId: ctx.user.id, userName: ctx.user.name, action: 'privacy_signal_reviewed', object: 'security', recordId: s.id, summary: `Privacy signal reviewed: ${i.outcome === 'incident' ? `incident ${incident!.number}` : 'explained'}`, reason: i.note, ip: ctx.ip, userAgent: ctx.userAgent });
    return { outcome: i.outcome, incident };
  },
});
