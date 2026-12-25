// A new order matched something restricted that the person may not open (meds/chart-check.ts). Two narrow ways lead to that one entry, for that person
// and that order: a medical emergency, which opens it at once and tells the privacy officer, and a request the privacy officer decides. Neither opens
// the chart, a tag or anything else; emergency access (emergency-access.ts) stays as it is.
// Precedent: Epic Break-the-Glass. The written record follows 42 CFR 2.51(c), read on 2026-12-23: the person it was disclosed to and their health care
// facility, who disclosed it, date and time, and the nature of the emergency; (a)(1) asks that the member's written consent cannot be obtained.
// For counsel: whether opening an entry by the person themself counts as made by the agency, and whether this record is part of the member's own copy.
import { z } from 'zod';
import { query } from '../../db/client.js';
import { openTags } from '../../db/scope.js';
import { agencyToday } from '../../lib/agency-date.js';
import { now } from '../../lib/clock.js';
import type { Ctx } from '../../lib/context.js';
import { badRequest, conflict, forbidden, notFound } from '../../lib/errors.js';
import { defineAction, fieldError } from '../../platform/actions.js';
import { audit } from '../../platform/audit.js';
import { getRecord, picklistOptions } from '../../platform/engine.js';
import { assistantScope } from '../assistant/scope.js';
import { closeTask, createTask, notify, said, type Said } from '../clinical/common.js';
import { openDetectedIncident } from '../compliance/privacy.js';
import { officerFor } from '../compliance/settings.js';
import { nextBusinessDay } from '../foster/placements.js';
import { systemCtxFor } from '../workflow/store.js';

const LINK = '/compliance?tab=restricted-access'; const WAIT_HOURS = 24;
interface Match { id: string; member_id: string; user_id: string; day: string; matches: Array<{ object: string; id: string }>; object: string | null; record_id: string | null }
interface Opening { id: string; member_id: string; match_id: string; user_id: string; user_name: string; affiliation: string | null; kind: 'emergency' | 'request'; need: string; no_consent: string | null; created_at: Date; disclosed_by: string | null; disclosed_at: Date | null; closes_at: Date | null; decision: string | null; decided_by: string | null; decided_at: Date | null; note: string | null; incident_id: string | null }
export interface MatchSettings { emergency: boolean; minutes: number }
export async function matchSettings(agencyId: string): Promise<MatchSettings> {
  const [row] = await query<{ s: Partial<MatchSettings> | null }>(`select settings->'restricted_match' as s from agency where id = $1`, [agencyId]);
  return { emergency: row?.s?.emergency === true, minutes: Number(row?.s?.minutes ?? 60) };
}
const byAPerson = () => { if (assistantScope()) throw forbidden('The assistant can’t open restricted information. Open it yourself.'); };
const orders = (ctx: Ctx) => ctx.can('med_order.create') || ctx.can('rx.prescribe');
const log = (ctx: Ctx, memberId: string, summary: string, reason?: string, restricted = false) => audit({ agencyId: ctx.agency.id, userId: ctx.user.id, userName: ctx.user.name, action: 'restricted_opening', object: 'member', recordId: memberId, summary, reason, restricted, ip: ctx.ip, userAgent: ctx.userAgent });

/** The person's own match of today. An older one is found again when the medication is entered again. */
async function matchOf(ctx: Ctx, id: string): Promise<Match> {
  const [m] = await query<Match>(`select id, member_id, user_id, day::text, matches, object, record_id from restricted_match where id = $1 and agency_id = $2 and user_id = $3`, [id, ctx.agency.id, ctx.user.id]);
  if (!m) throw notFound('Warning'); await getRecord(ctx, 'member', m.member_id);
  if (m.day !== agencyToday(ctx)) throw conflict('This warning is from an earlier day. Enter the medication again.'); return m;
}
/** Open now, or approved and not used yet. */
const usable = (o: Opening | null): boolean => Boolean(o && (o.closes_at ? new Date(o.closes_at) > now() : o.decision === 'approved' && new Date(o.decided_at!).getTime() + WAIT_HOURS * 3_600_000 > now().getTime()));
/** What counts for a match: an opening that can be used, else the last thing asked. */
const latest = async (matchId: string): Promise<Opening | null> => { const all = await query<Opening>(`select * from restricted_opening where match_id = $1 order by created_at desc`, [matchId]); return all.find(usable) ?? all.find((o) => o.kind === 'request' && !o.decision) ?? all[0] ?? null; };
/** Who decides: the privacy officer or the backup, else a person whose role may. Never the person who asks. */
async function decider(ctx: Ctx): Promise<string | null> {
  const people = new Set((await query<{ user_id: string }>(`select m.user_id from membership m join role r on r.id = m.role_id where m.agency_id = $1 and m.status = 'active' and 'privacy.grant_sensitive' = any(held_permissions(m.agency_id, m.user_id)) and m.user_id <> $2 order by m.created_at`, [ctx.agency.id, ctx.user.id])).map((p) => p.user_id));
  const officer = await officerFor(ctx.agency.id, [ctx.user.id]); return officer && people.has(officer) ? officer : [...people][0] ?? null;
}
/** The privacy officer gets a task and a notice without a name in it. */
async function tell(ctx: Ctx, o: { id: string }, words: Said, title: string): Promise<void> {
  const system = await systemCtxFor(ctx.agency); const to = await decider(ctx); if (!to) return;
  await createTask(system, { ...said(words), assignee_id: to, due_date: await nextBusinessDay(ctx), source: 'Compliance', source_key: `restricted_opening:${o.id}:decide`, priority: 'high' });
  await notify(system, to, title, 'Open it to see the details.', LINK);
}

/** Only what matters for the order: name, amount, how it is taken, since when and by whom. Not why, and nothing else of the chart. */
const ENTRY: Record<string, string> = {
  medication: `select name, dose as amount, concat_ws(', ', nullif(route, ''), nullif(frequency, '')) as directions, status, start_date::text as since, prescriber from o_medication`,
  med_order: `select name, strength as amount, directions, status, agency_day(agency_id, start_at)::text as since, prescriber_name as prescriber from o_med_order`,
  prescription: `select name, strength as amount, directions, status, written_on::text as since, prescriber_name as prescriber from o_prescription`,
};
const KIND: Record<string, string> = { medication: 'Medication list', med_order: 'Medication order', prescription: 'Prescription' };
async function entries(ctx: Ctx, m: Match) {
  const out = [];
  for (const t of m.matches) {
    const [r] = await openTags('medication check', () => query<{ name: string; amount: string | null; directions: string | null; status: string; since: string | null; prescriber: string | null }>(`${ENTRY[t.object]!} where id = $1 and agency_id = $2 and member_id = $3 and deleted_at is null`, [t.id, ctx.agency.id, m.member_id])); if (!r) continue;
    await audit({ agencyId: ctx.agency.id, userId: ctx.user.id, userName: ctx.user.name, action: 'view', object: t.object, recordId: t.id, summary: 'Opened for one order', restricted: true, ip: ctx.ip, userAgent: ctx.userAgent });
    out.push({ kind: KIND[t.object]!, ...r });
  }
  return out;
}

defineAction({
  name: 'get_restricted_match', title: 'View options for a restricted match', effect: 'read', permission: ['member.view'],
  description: 'For your own warning that restricted information matters for an order: whether a medical emergency can open it, and how your request stands. It does not show what is restricted.',
  input: z.object({ match_id: z.uuid().describe('The warning, from the check of the new order.') }),
  run: async (ctx, i) => {
    const m = await matchOf(ctx, i.match_id); const o = await latest(m.id); const s = await matchSettings(ctx.agency.id);
    return { emergency: s.emergency && orders(ctx), minutes: s.minutes, facility: ctx.agency.name, can_open: usable(o), waiting: o?.kind === 'request' && !o.decision, refused: o?.decision === 'refused' ? { note: o.note } : null };
  },
});

defineAction({
  name: 'open_restricted_match', title: 'Open the matching entry in a medical emergency', effect: 'final', permission: ['member.view'],
  description: 'Opens only the entry that matters for this order, only to the person who orders, in a medical emergency. The privacy officer is told at once and the disclosure is recorded (42 CFR 2.51).',
  input: z.object({
    match_id: z.uuid().describe('The warning, from the check of the new order.'), nature: z.string({ error: 'Nature of the emergency is required.' }).trim().min(10, 'Describe the emergency in at least 10 characters.').max(1000).describe('The nature of the emergency.'),
    no_consent: z.string({ error: 'Enter why the member’s written consent can’t be obtained.' }).trim().min(5, 'Enter why the member’s written consent can’t be obtained.').max(500).describe('Why the member’s written consent cannot be obtained now.'),
    affiliation: z.string({ error: 'Your health care facility is required.' }).trim().min(2, 'Your health care facility is required.').max(200).describe('The health care facility of the person who orders.'),
  }),
  run: async (ctx, i) => {
    byAPerson(); const s = await matchSettings(ctx.agency.id); if (!orders(ctx)) throw forbidden('Only a prescriber or ordering provider can open this.');
    if (!s.emergency) throw forbidden('Your agency has not turned this on. Ask the privacy officer.');
    const m = await matchOf(ctx, i.match_id); if (usable(await latest(m.id))) throw conflict('This entry is already open to you.');
    const at = now();
    const [o] = await query<Opening>(`insert into restricted_opening (agency_id, member_id, match_id, user_id, user_name, affiliation, kind, need, no_consent, created_at, disclosed_by, disclosed_at, closes_at) values ($1,$2,$3,$4,$5,$6,'emergency',$7,$8,$9,$4,$9,$10) returning *`,
      [ctx.agency.id, m.member_id, m.id, ctx.user.id, ctx.user.name, i.affiliation, i.nature, i.no_consent, at, new Date(at.getTime() + s.minutes * 60_000)]);
    await log(ctx, m.member_id, 'One restricted entry opened in a medical emergency', i.nature, true);
    await tell(ctx, o!, [`Review the emergency access by ${ctx.user.name}`, 'Review the emergency access'], `${ctx.user.name} opened restricted information in a medical emergency`);
    return { closes_at: o!.closes_at, entries: await entries(ctx, m) };
  },
});

defineAction({
  name: 'request_restricted_match', title: 'Ask to see the matching entry', effect: 'change', permission: ['member.view'],
  description: 'Asks the privacy officer to open, once, the restricted entry that matters for this order.',
  input: z.object({ match_id: z.uuid().describe('The warning, from the check of the new order.'), need: z.string({ error: 'Reason is required.' }).trim().min(10, 'Describe the need in at least 10 characters.').max(1000).describe('Why the entry is needed for this order.') }),
  run: async (ctx, i) => {
    byAPerson(); const m = await matchOf(ctx, i.match_id); const last = await latest(m.id); if (usable(last)) throw conflict('This entry is already open to you.');
    const [o] = await query<Opening>(`insert into restricted_opening (agency_id, member_id, match_id, user_id, user_name, kind, need, created_at) values ($1,$2,$3,$4,$5,'request',$6,$7) on conflict do nothing returning *`, [ctx.agency.id, m.member_id, m.id, ctx.user.id, ctx.user.name, i.need, now()]);
    if (!o) throw conflict('You have already asked. The privacy officer has not decided yet.');
    if (!(await decider(ctx))) { await query(`delete from restricted_opening where id = $1`, [o.id]); throw badRequest('No one else at your agency can decide about restricted records. Ask an administrator to name a privacy officer.'); }
    await log(ctx, m.member_id, 'Asked to see one restricted entry', i.need);
    await tell(ctx, o, [`Decide whether ${ctx.user.name} may see restricted information`, 'Decide on the access request'], `${ctx.user.name} asks to see restricted information`);
    return { waiting: true };
  },
});

defineAction({
  name: 'show_restricted_match', title: 'Show the opened entry', effect: 'final', permission: ['member.view'], description: 'Shows the restricted entry that was opened for this order. An approved request opens once.',
  input: z.object({ match_id: z.uuid().describe('The warning, from the check of the new order.') }),
  run: async (ctx, i) => {
    byAPerson(); const m = await matchOf(ctx, i.match_id); const o = await latest(m.id); if (!usable(o)) { await log(ctx, m.member_id, 'Refused: a restricted entry was not open to this person'); throw forbidden('This entry is not open to you.'); }
    let closes = o!.closes_at;
    if (!closes) {
      const at = now(); closes = new Date(at.getTime() + (await matchSettings(ctx.agency.id)).minutes * 60_000);
      await query(`update restricted_opening set disclosed_at = $2, disclosed_by = decided_by, closes_at = $3 where id = $1 and closes_at is null`, [o!.id, at, closes]); await log(ctx, m.member_id, 'One restricted entry opened after approval', undefined, true);
    }
    return { closes_at: closes, entries: await entries(ctx, m) };
  },
});

defineAction({
  name: 'list_restricted_openings', title: 'View restricted entry access log', effect: 'read', permission: ['privacy.grant_sensitive'], duty: true,
  description: 'Emergencies to review and requests to decide, newest first, with the record of each disclosure. Your own are not shown.',
  input: z.object({ status: z.enum(['to_decide', 'all']).default('to_decide').describe('to_decide: waiting for you. all: also what was decided.') }),
  run: async (ctx, i) => {
    byAPerson();
    return { settings: await matchSettings(ctx.agency.id), openings: await query(
      `select o.*, concat_ws(' ', m.first_name, m.last_name) as member_name, d.name as decided_by_name, x.name as disclosed_by_name, p.number as incident_number
         from restricted_opening o left join o_member m on m.id = o.member_id left join "user" d on d.id = o.decided_by left join "user" x on x.id = o.disclosed_by left join o_privacy_incident p on p.id = o.incident_id
        where o.agency_id = $1 and o.user_id <> $2 and ($3 or o.decision is null) order by o.created_at desc limit 300`, [ctx.agency.id, ctx.user.id, i.status === 'all']) };
  },
});

defineAction({
  name: 'decide_restricted_opening', title: 'Decide on a restricted entry access request', effect: 'final', permission: ['privacy.grant_sensitive'], duty: true,
  description: 'Approves or refuses a request, or reviews an emergency: in order, or a privacy incident, which is then opened. Nobody decides about their own.',
  input: z.object({
    opening_id: z.uuid('Opening is required.').describe('The opening.'), decision: z.enum(['approved', 'refused', 'in_order', 'incident'], { error: 'Decision is required.' }).describe('approved or refused for a request. in_order or incident for an emergency.'),
    note: z.string().trim().max(1000).optional().describe('Comments. Required for every decision but an approval.'), category: z.string().optional().describe('With incident: a value of the picklist privacy_category.'), severity: z.enum(['1', '2', '3', '4']).optional().describe('With incident: 1 critical to 4 low.'),
  }),
  run: async (ctx, i) => {
    byAPerson(); const [o] = await query<Opening>(`select * from restricted_opening where id = $1 and agency_id = $2 and user_id <> $3`, [i.opening_id, ctx.agency.id, ctx.user.id]);
    if (!o) throw notFound('Opening'); if (o.decision) throw conflict('This has been decided.');
    if ((o.kind === 'request') !== ['approved', 'refused'].includes(i.decision)) throw fieldError('decision', 'Choose a decision for this entry.');
    if (i.decision !== 'approved' && !i.note) throw fieldError('note', 'Comments are required.');
    if (i.decision === 'incident' && !(await picklistOptions(ctx.agency.id, 'privacy_category')).some((c) => c.value === i.category)) throw fieldError('category', 'Category is required.');
    if (i.decision === 'incident' && !i.severity) throw fieldError('severity', 'Severity is required.');
    const [taken] = await query<Opening>(`update restricted_opening set decision = $2, decided_by = $3, decided_at = $4, note = $5, closes_at = case when $2 = 'incident' and closes_at > $4 then $4 else closes_at end where id = $1 and decision is null returning *`, [o.id, i.decision, ctx.user.id, now(), i.note ?? null]);
    if (!taken) throw conflict('This has been decided.');
    let incident: { id: string; number: string } | null = null;
    if (i.decision === 'incident') {
      const name = 'Restricted information opened in a medical emergency';
      try { incident = await openDetectedIncident(ctx.agency.id, { rule: 'restricted_opening', rule_name: name, severity: i.severity!, category: i.category!, what_happened: `${name}.`, facts: [{ name: 'Staff', value: o.user_name }], user_id: o.user_id, occurred_at: new Date(o.created_at), same: o.id }); }
      catch (error) { await query(`update restricted_opening set decision = null, decided_by = null, decided_at = null, note = null where id = $1`, [o.id]); throw error; }
      await query(`update restricted_opening set incident_id = $2 where id = $1`, [o.id, incident.id]);
    }
    const WORDS = { approved: 'Request to see one restricted entry approved', refused: 'Request to see one restricted entry refused', in_order: 'Emergency access reviewed: no issues', incident: `Emergency opening reviewed: incident ${incident?.number ?? ''}` };
    await log(ctx, o.member_id, WORDS[i.decision], i.note); await closeTask(ctx, `restricted_opening:${o.id}:decide`);
    if (o.kind === 'request') await notify(await systemCtxFor(ctx.agency), o.user_id, i.decision === 'approved' ? 'Your request was approved' : 'Your request was refused', i.decision === 'approved' ? 'Enter the medication again to see the restricted information. You can view it once.' : 'Enter the medication again to see the comments.', `/o/member/${o.member_id}`);
    return { decision: i.decision, incident };
  },
});

defineAction({
  name: 'set_restricted_emergency', title: 'Turn emergency access to restricted information on or off', effect: 'final', permission: ['privacy.grant_sensitive'], description: 'Whether a person who orders can open the one matching restricted entry in a medical emergency, and for how many minutes.',
  input: z.object({ emergency: z.boolean().describe('On or off.'), minutes: z.number().int().min(5).max(240).describe('How long the entry stays open.') }),
  run: async (ctx, i) => {
    byAPerson(); const before = await matchSettings(ctx.agency.id);
    await query(`update agency set settings = jsonb_set(coalesce(settings, '{}'::jsonb), '{restricted_match}', $2::jsonb) where id = $1`, [ctx.agency.id, JSON.stringify(i)]);
    await audit({ agencyId: ctx.agency.id, userId: ctx.user.id, userName: ctx.user.name, action: 'update', object: 'agency', recordId: ctx.agency.id, summary: `Emergency access to restricted information turned ${i.emergency ? 'on' : 'off'}`, changes: { emergency: { from: before.emergency, to: i.emergency }, minutes: { from: before.minutes, to: i.minutes } }, ip: ctx.ip, userAgent: ctx.userAgent });
    return i;
  },
});
