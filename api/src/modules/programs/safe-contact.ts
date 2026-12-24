// The safety check of a participant's contact details in a domestic violence group: staff ask the participant which numbers, emails and addresses are safe to use.
// The answer counts for 30 days and only for what was on file when it was given: a detail that is added or changed later was never asked about, so the check is out of date
// at once, for that detail and for the person (PROG-227). It is worked out from the records themselves, so no way of saving a number goes around it.
import { z } from 'zod';
import { query } from '../../db/client.js';
import { addDays, agencyToday, dayIn } from '../../lib/agency-date.js';
import { now } from '../../lib/clock.js';
import type { Ctx } from '../../lib/context.js';
import { conflict, notFound } from '../../lib/errors.js';
import { count } from '../../lib/words.js';
import { defineAction, fieldError } from '../../platform/actions.js';
import { audit } from '../../platform/audit.js';
import { registerDdl } from '../../platform/ddl.js';
import { getRecord, onRecordEvent } from '../../platform/engine.js';
import { closeTask, createTask } from '../clinical/common.js';
import { addressPlaces, detailsOf, isOwn, isProfessional, keyOf, ownPlaces, type Detail } from './reach.js';
import { DV } from './services-list.js';

registerDdl(
  `create table if not exists safe_contact_check (
     id uuid primary key default gen_random_uuid(), agency_id uuid not null references agency(id) on delete cascade, member_id uuid not null, referral_id uuid not null, contacts jsonb not null, note text, on_date date not null, made_by text not null, made_by_name text not null, made_at timestamptz not null)`,
  `create index if not exists safe_contact_check_member on safe_contact_check (agency_id, member_id, made_at desc)`,
);
export const SAFE_DAYS = 30;
/** What people outside the group read. It gives nothing away. */
const CHECK_FIRST = 'Contact details need a safety check first.'; const NOT_THIS = 'This contact detail must not be used. Choose another one.';
export type Why = 'never' | 'expired' | 'changed' | 'none_safe';
interface Check { contacts: Array<{ key: string; safe: boolean }>; note: string | null; on: string; by: string; by_name: string }
export interface Standing { /** The referral has closed: nothing has to be checked any more, but a detail the person called unsafe stays unsafe. */ ended: boolean; referral_id: string; owner_id: string | null; episode_id: string | null; check: Check | null; details: Array<Detail & { safe: boolean | null }>; why: Why | null }

/** How the check stands for a person referred for a domestic violence group, from the day the referral arrives. Null: they have none, and nothing here applies. */
export async function standing(agencyId: string, memberId: string, today: string): Promise<Standing | null> {
  const [r] = await query<{ id: string; owner_id: string | null; episode_id: string | null; ended: boolean }>(`select id, owner_id, episode_id, status = 'closed' as ended from o_county_authorization where agency_id = $1 and member_id = $2 and service = any($3::text[]) and status in ('active', 'received', 'closed') and deleted_at is null order by status = 'active' desc, status = 'received' desc, received_at desc limit 1`, [agencyId, memberId, DV]); if (!r) return null;
  const [check] = await query<Check>(`select contacts, note, to_char(on_date, 'YYYY-MM-DD') as on, made_by as by, made_by_name as by_name from safe_contact_check where agency_id = $1 and member_id = $2 order by made_at desc limit 1`, [agencyId, memberId]);
  const details = (await detailsOf(agencyId, memberId)).map((d) => ({ ...d, safe: check?.contacts.find((c) => c.key === d.key)?.safe ?? null }));
  const why: Why | null = r.ended ? null : !check ? 'never' : check.on < addDays(today, -SAFE_DAYS) ? 'expired' : details.some((d) => d.safe === null) ? 'changed' : details.length && !details.some((d) => d.safe) ? 'none_safe' : null;
  return { ended: r.ended, referral_id: r.id, owner_id: r.owner_id, episode_id: r.episode_id, check: check ?? null, details, why };
}

/** Why the person may not be reached now, or not at this number, email or address. Every message, call and visit asks this first. */
export async function safeContactProblem(agencyId: string, memberId: string, today: string, at?: string | null): Promise<string | null> {
  const s = await standing(agencyId, memberId, today); if (!s) return null; if (s.why) return s.why === 'none_safe' ? NOT_THIS : CHECK_FIRST;
  return at && s.check?.contacts.find((c) => c.key === keyOf(at))?.safe === false ? NOT_THIS : null;
}

/**
 * Asked at the moment a message leaves. A message tied to the member goes only to a detail that was checked and is safe, or to a professional on file: an address nobody can place
 * is treated as the person's. A message tied to nobody (an online booking, a contact outside) is stopped when its address belongs to a member and is not safe.
 */
export async function unsafeAddress(agencyId: string, memberId: string | null, address: string): Promise<{ member_id: string; problem: string } | null> {
  const people = await query<{ member_id: string }>(`select member_id from o_county_authorization where agency_id = $1 and service = any($2::text[]) and status in ('active', 'received') and deleted_at is null and ($3::uuid is null or member_id = $3) and member_id is not null
     union select member_id from safe_contact_check where agency_id = $1 and ($3::uuid is null or member_id = $3) and contacts @> '[{"safe": false}]'`, [agencyId, DV, memberId]); if (!people.length) return null;
  const [agency] = await query<{ timezone: string }>(`select timezone from agency where id = $1`, [agencyId]); if (!agency) return null; const today = dayIn(agency.timezone, now());
  for (const { member_id: id } of people) {
    if (!(await isOwn(agencyId, id, address)) && !(memberId && !(await isProfessional(agencyId, id, address)))) continue;
    const problem = await safeContactProblem(agencyId, id, today, address); if (problem) return { member_id: id, problem };
    // The check is good, but nobody asked about this one: it is on no record, or on one that was deleted.
    const s = await standing(agencyId, id, today); if (s && !s.ended && !s.check?.contacts.some((c) => c.key === keyOf(address))) return { member_id: id, problem: CHECK_FIRST };
  }
  return null;
}

const ASK: Record<Why, string> = {
  never: 'No one has asked the participant which contact details are safe to use.', expired: `The last check is more than ${SAFE_DAYS} days old.`,
  changed: 'A phone number, email or address was added or changed after the last check. Ask the participant whether it is safe to use.', none_safe: 'None of the contact details on file is safe to use. Ask the participant for one that is.',
};
/** Who makes the check: the person holding the referral, else whoever made the last one, else somebody who may see these groups. */
async function checkerOf(agencyId: string, s: Standing, fallback: string | null): Promise<string | null> {
  const may = await query<{ user_id: string }>(`select m.user_id from membership m join role r on r.id = m.role_id where m.agency_id = $1 and m.status = 'active' and held_permissions(m.agency_id, m.user_id) @> array['dv.roster', 'county_authorization.edit'] order by (coalesce(r.based_on, r.key) = 'agency_admin'), m.created_at`, [agencyId]);
  return [s.owner_id, s.check?.by, fallback].find((x) => x && may.some((m) => m.user_id === x)) ?? may[0]?.user_id ?? null;
}
/** Asks for the check when it is needed. One task per referral, closed by the check. */
export async function askSafeContact(ctx: Ctx, memberId: string, fallback: string | null = null): Promise<void> {
  const s = await standing(ctx.agency.id, memberId, agencyToday(ctx)); if (!s?.why) return;
  await createTask(ctx, { subject: 'Check how to reach the participant safely', description: `${ASK[s.why]} No messages are sent until the check is done.`, priority: 'high', assignee_id: await checkerOf(ctx.agency.id, s, fallback), member_id: memberId, episode_id: s.episode_id, due_date: agencyToday(ctx), source: 'County referral', source_key: `county:${s.referral_id}:safe_contact` });
}
/** The same from a place that knows only the agency, such as a message that was stopped. */
export async function askSafeContactFor(agencyId: string, memberId: string): Promise<void> { const { systemCtx } = await import('../workflow/store.js'); await askSafeContact(await systemCtx(agencyId), memberId); }

/** When each person's contact was last checked, for the roster of a domestic violence group. */
export async function safeContacts(ctx: Ctx, memberIds: string[]): Promise<Map<string, { referral_id: string; ok: boolean; on: string | null; why: Why | null; note: string | null }>> {
  const out = new Map<string, { referral_id: string; ok: boolean; on: string | null; why: Why | null; note: string | null }>();
  for (const id of memberIds) { const s = await standing(ctx.agency.id, id, agencyToday(ctx)); if (s) out.set(id, { referral_id: s.referral_id, ok: !s.why, on: s.check?.on ?? null, why: s.why, note: s.check?.note ?? null }); }
  return out;
}

// A detail that was added or changed asks for a new check at once, not only when the next message is stopped.
onRecordEvent(async ({ ctx, type, object, record, changes }) => {
  if (type === 'deleted') return; const fields = [...ownPlaces().filter((p) => p.object === object && !p.professional).map((p) => ({ key: p.column, tie: p.tie })), ...addressPlaces().filter((p) => p.object === object).flatMap((p) => ['street', 'unit', 'city', 'state', 'zip'].map((k) => ({ key: `${p.prefix}${k}`, tie: p.tie })))];
  const hit = fields.find((f) => record[f.key] && (type !== 'updated' || changes[f.key])); const member = hit && (record[hit.tie] as string | null); if (!member) return;
  if ((await standing(ctx.agency.id, member, agencyToday(ctx)))?.why === 'changed') await askSafeContact(ctx, member);
});

const id = z.uuid('County referral is required.').describe('The county referral.');
async function open(ctx: Ctx, referralId: string): Promise<Standing & { member_id: string }> {
  const r = await getRecord(ctx, 'county_authorization', referralId); if (!r.member_id || !DV.includes(String(r.service))) throw notFound('Safety check'); if (r.status === 'superseded') throw conflict('A newer version of this referral is in use.');
  const s = await standing(ctx.agency.id, String(r.member_id), agencyToday(ctx)); if (!s) throw notFound('Safety check'); return { ...s, member_id: String(r.member_id) };
}
defineAction({
  name: 'show_safe_contact', title: 'View safety check', effect: 'read', permission: ['dv.roster', 'county_authorization.view'], description: 'The contact details of a participant of a domestic violence group, each with the participant’s last answer whether it is safe to use, and why a new check is needed.', input: z.object({ id }),
  run: async (ctx, i) => {
    const s = await open(ctx, i.id); return { why: s.why, reason: s.why ? ASK[s.why] : null, ended: s.ended, checked_on: s.check?.on ?? null, checked_by: s.check?.by_name ?? null, valid_until: s.check ? addDays(s.check.on, SAFE_DAYS) : null, note: s.check?.note ?? null,
      // Where a detail stands is named only to people who may open that kind of record.
      details: s.details.map((d) => ({ key: d.key, kind: d.kind, value: d.value, safe: d.safe, places: [...new Set(d.places.map((p) => (!p.object || ctx.can(`${p.object}.view`) ? p.label : 'Another record')))] })) };
  },
});
defineAction({
  name: 'confirm_safe_contact', title: 'Record safety check', effect: 'change', permission: ['dv.roster', 'county_authorization.edit'], description: `Records which contact details the participant said are safe to use. Every detail on file needs the participant’s own answer. The answers count for ${SAFE_DAYS} days, and a detail that is added or changed later needs a new check.`,
  input: z.object({ id, contacts: z.array(z.object({ key: z.string().max(400).describe('The contact detail, as show_safe_contact names it.'), safe: z.boolean().describe('Whether the participant said it is safe to use.') })).max(200).describe('The participant’s answer for each contact detail on file.'), note: z.string().trim().max(300).nullish().describe('What the participant asked for, for example a time of day to call.') }),
  run: async (ctx, i) => {
    const s = await open(ctx, i.id); const left = s.details.filter((d) => !i.contacts.some((c) => c.key === d.key)); if (left.length) throw fieldError('contacts', `Not answered yet: ${left.map((d) => d.value).join('; ')}.`);
    const contacts = s.details.map((d) => ({ key: d.key, safe: i.contacts.find((c) => c.key === d.key)!.safe })); const today = agencyToday(ctx); const safe = contacts.filter((c) => c.safe).length;
    await query(`insert into safe_contact_check (agency_id, member_id, referral_id, contacts, note, on_date, made_by, made_by_name, made_at) values ($1, $2, $3, $4, $5, $6, $7, $8, $9)`, [ctx.agency.id, s.member_id, s.referral_id, JSON.stringify(contacts), i.note || null, today, ctx.user.id, ctx.user.name, now()]);
    await audit({ agencyId: ctx.agency.id, userId: ctx.user.id, userName: ctx.user.name, action: 'update', object: 'county_authorization', recordId: s.referral_id, recordLabel: 'Safety check', summary: `Safety check: ${safe} of ${count(contacts.length, 'contact detail')} safe to use`, ip: ctx.ip, userAgent: ctx.userAgent });
    await closeTask(ctx, `county:${s.referral_id}:safe_contact`); if (contacts.length && !safe) await askSafeContact(ctx, s.member_id, ctx.user.id);
    return { safe, of: contacts.length };
  },
});
