// Working a county referral from arrival to closing: the queue, the one next step of each referral, the county's document read into a draft, and the three moments of the first
// contact, each entered by a person and never filled from another (PROG-207, PROG-208, PROG-210).
import { z } from 'zod';
import { query } from '../../db/client.js';
import { addDays, agencyToday, dayIn } from '../../lib/agency-date.js';
import { now } from '../../lib/clock.js';
import type { Ctx } from '../../lib/context.js';
import { badRequest, conflict } from '../../lib/errors.js';
import { count, usDay } from '../../lib/words.js';
import { defineAction, fieldError } from '../../platform/actions.js';
import { createRecord, getRecord, onRecordEvent, updateRecord } from '../../platform/engine.js';
import type { RecordRow } from '../../platform/types.js';
import { closeTask, createTask } from '../clinical/common.js';
import { countyLedger } from './county.js';
import { askSafeContact, standing } from './safe-contact.js';
import { DV, planService, servicesOf } from './services-list.js';

const SYS = { system: true } as const; const iso = (v: unknown) => (v ? String(v instanceof Date ? v.toISOString() : v).slice(0, 10) : null);
export type StepKey = 'verify' | 'safety' | 'version' | 'contact' | 'reach' | 'book' | 'attendance' | 'units' | 'answer' | 'extend' | 'close';
export interface CountyStep { key: StepKey; title: string; detail: string | null; action: string; due: string | null; late: boolean; link?: string }

/** The one thing to do now. The list, the page and the assistant give the same answer. */
export async function countyStep(ctx: Ctx, r: RecordRow | Record<string, any>, today: string): Promise<CountyStep | null> {
  const step = (key: StepKey, title: string, action: string, detail: string | null = null, due: string | null = null, link?: string): CountyStep => ({ key, title, action, detail, due, late: Boolean(due && due < today), ...(link ? { link } : {}) });
  const contactDue = iso(r.contact_due); const bookingDue = iso(r.booking_due);
  if (r.status === 'received') return step('verify', 'Verify the referral', 'Verify', r.document_id ? 'Compare the service, people, dates and units with the county’s document.' : 'Attach the county’s document first, and then compare it.', contactDue);
  if (r.status !== 'active') return null;
  if (r.member_id && DV.includes(String(r.service))) {
    const s = await standing(ctx.agency.id, String(r.member_id), today);
    if (s?.why) return step('safety', 'Check how to reach the participant safely', 'Record check', { never: 'Ask which phone numbers, emails and addresses are safe to use.', expired: 'The last check is more than 30 days old.', changed: 'A contact detail was added or changed after the last check.', none_safe: 'No contact detail on file is safe to use.' }[s.why]);
  }
  const [next] = await query<{ id: string; version: number }>(`select id, version from o_county_authorization where agency_id = $1 and previous_id = $2 and status = 'received' and deleted_at is null`, [ctx.agency.id, r.id]);
  if (next) return step('version', `Verify version ${next.version}`, 'Open version', 'The county sent a later authorization. This version stays in use until the new one is verified.', null, `/county-referrals/${next.id}`);
  if (!r.first_attempt_at) return step('contact', 'Contact the participant', 'Record contact', null, contactDue);
  if (!r.reached_at) return step('reach', 'Reach the participant', 'Record contact', 'An attempt is recorded, and no one was reached yet.', contactDue);
  if (!r.booked_at) return step('book', 'Book the first session', 'Record booking', null, bookingDue);
  const { sessions } = await countyLedger(ctx, String(r.id)); const unmarked = sessions.filter((x) => !x.attendance); const open = sessions.filter((x) => x.attendance && x.units === null).length;
  if (unmarked.length) return step('attendance', `Mark the attendance of ${count(unmarked.length, 'session')}`, 'Open session', `The first one was on ${usDay(unmarked[0]!.on)}. Units are based on attendance.`, null, `/calendar?event=${unmarked[0]!.event_id}`);
  if (open) return step('units', `Set the units of ${count(open, 'session')}`, 'Set as suggested', 'Attendance is marked. Enter the units used in each session and whether it goes on the invoice.', null, '#sessions');
  if (r.extension_status === 'requested') return step('answer', 'Record the county’s answer', 'Record answer', `Extension requested on ${usDay(iso(r.extension_requested_on)!)}.`);
  const left = Number(r.units ?? 0) - Number(r.units_used ?? 0); const end = iso(r.end_date)!;
  if (left <= 0 || end < today) return step('close', 'Close the referral or request an extension', 'Close referral', left <= 0 ? 'All authorized units are used.' : `The authorization ended on ${usDay(end)}.`);
  if (left <= 2 || end <= addDays(today, 14)) return step('extend', left <= 2 ? `${count(left, 'unit')} left` : `Ends on ${usDay(end)}`, 'Request extension', 'If the participant needs more, ask the county before the authorization runs out.');
  return null;
}

defineAction({
  name: 'list_county_referrals', title: 'View county referrals', effect: 'read', permission: ['county_authorization.view'], description: 'County referrals with their units, dates and the one next step of each. Domestic violence groups are listed only to people who may see them.',
  input: z.object({ tab: z.enum(['verify', 'active', 'closed']).default('active').describe('Waiting to be verified, in use, or finished.'), q: z.string().trim().max(120).optional().describe('Name, referral number or client number.'), service: z.string().max(60).nullish().describe('One authorized service.'), mine: z.boolean().optional().describe('Only the ones this person owns.'), page: z.number().int().min(1).default(1).describe('Page, 50 at a time.') }),
  run: async (ctx, i) => {
    const today = agencyToday(ctx); const { listRecords } = await import('../../platform/engine.js');
    // The engine decides which rows this person may see; the counts and the queue only narrow them.
    const base = [...(i.service ? [{ field: 'service', op: 'eq', value: i.service }] : []), ...(i.mine ? [{ field: 'owner_id', op: 'eq', value: ctx.user.id }] : [])]; const states = { verify: ['received'], active: ['active'], closed: ['closed', 'superseded'] };
    const ask = (tab: keyof typeof states, page: number, pageSize: number) => listRecords(ctx, 'county_authorization', { q: i.q || undefined, filters: [...base, { field: 'status', op: 'in', value: states[tab] }], sort: tab === 'closed' ? [{ field: 'updated_at', dir: 'desc' }] : [{ field: tab === 'verify' ? 'received_at' : 'end_date', dir: 'asc' }], page, pageSize } as never) as Promise<{ records: RecordRow[]; total: number }>;
    const [rows, ...totals] = await Promise.all([ask(i.tab, i.page, 50), ...(['verify', 'active', 'closed'] as const).map((t) => ask(t, 1, 1))]);
    const lines = await Promise.all(rows.records.map(async (r) => ({ id: r.id, number: r.number, member: (r._labels as Record<string, string> | undefined)?.member_id ?? null, service: planService(r.service)?.label ?? String(r.service), county: (r._labels as Record<string, string> | undefined)?.payer_id ?? null, referral_number: r.referral_number, received: dayIn(ctx.agency.timezone, new Date(String(r.received_at))), end_date: iso(r.end_date), units: Number(r.units ?? 0), used: Number(r.units_used ?? 0), version: Number(r.version ?? 1), status: r.status, step: await countyStep(ctx, r, today) })));
    return { rows: lines, total: rows.total, counts: { verify: totals[0]!.total, active: totals[1]!.total, closed: totals[2]!.total }, can_add: ctx.can('county_authorization.create'), services: servicesOf('capts').filter((s) => ctx.can('dv.roster') || !DV.includes(s.key)).map((s) => ({ value: s.key, label: s.label })) };
  },
});

// ---------- The county's document ----------

// The county's letter is filed with the referral it came with. It is not filed under one member: a letter for two parents belongs to both of their referrals.
onRecordEvent(async ({ ctx, object, record, changes, type }) => {
  if (object === 'county_authorization' && record.document_id && (type === 'created' || changes.document_id)) await query(`insert into doc_link (agency_id, document_id, object, record_id, created_by, created_at) values ($1, $2, 'county_authorization', $3, $4, $5) on conflict do nothing`, [ctx.agency.id, record.document_id, record.id, ctx.user.id, now()]);
});

const DAY = String.raw`(\d{1,2}[/-]\d{1,2}[/-]\d{2,4}|\d{4}-\d{2}-\d{2}|(?:jan|feb|mar|apr|may|jun|jul|aug|sep|oct|nov|dec)[a-z]*\.? \d{1,2},? \d{4})`;
// A PDF gives its lines without breaks, so a value ends where the next label starts.
const NEXT = String.raw`(?=\s{2,}|\n|;|\s+(?:referral|authoriz|client|participant|people|persons|case|social|worker|referring|referred|phone|telephone|tel|fax|e-?mail|address|date|start|end|effective|expir|begin|units?|sessions?|classes|service|program|approved|report|from|agency|department|county|notes?|received|signature|dob|name|for)[a-z’' ]{0,24}[:#]|$)`;
const day = (s: string): string | null => {
  const m = /^(\d{1,2})[/-](\d{1,2})[/-](\d{2,4})$/.exec(s); if (m) { const y = m[3]!.length === 2 ? `20${m[3]}` : m[3]!; const d = `${y}-${m[1]!.padStart(2, '0')}-${m[2]!.padStart(2, '0')}`; return Number.isNaN(Date.parse(d)) ? null : d; }
  if (/^\d{4}-/.test(s)) return s; const t = Date.parse(`${s.replace('.', '')} 12:00 UTC`); return Number.isNaN(t) ? null : new Date(t).toISOString().slice(0, 10);
};
const SERVICE_WORDS: Array<[RegExp, string]> = [[/batterer|accountability|52[- ]week|perpetrator/i, 'dv_accountability'], [/domestic violence|survivor/i, 'dv_survivor'], [/parent(ing)? (class|education|program|group)|parenting/i, 'parenting_class'], [/counsel/i, 'county_counseling']];
/** What a referral letter or form says, by its labels. A value without a label is not guessed: the person reads the document and types it. */
export function readCounty(text: string): Record<string, string | number> {
  const out: Record<string, string | number> = {}; const find = (labels: string, value = `(.{1,120}?)${NEXT}`) => new RegExp(String.raw`(?:^|[\s(])(?:${labels})\s*(?:#|no\.?|number)?\s*[:#]\s*${value}`, 'i').exec(text)?.[1]?.trim() || null;
  const put = (key: string, v: string | number | null) => { if (v !== null && v !== '') out[key] = v; };
  put('referral_number', find('referral|referral number|authorization|authorization number|case', String.raw`([A-Za-z0-9][A-Za-z0-9-]{2,30})`)); put('client_number', find('client|client id|client number|participant id', String.raw`([A-Za-z0-9][A-Za-z0-9-]{2,30})`));
  put('worker_name', find('social worker|case worker|caseworker|worker|referred by|referring worker')); put('worker_phone', find(`worker[’']?s? phone|phone|telephone|tel`, String.raw`(\(?\d{3}\)?[ .-]?\d{3}[ .-]?\d{4})`)); put('worker_email', /[\w.+-]+@[\w-]+(?:\.[\w-]+)+/.exec(text)?.[0] ?? null);
  put('people', find('authorized (?:people|persons|participants)|participants?|people|for')); put('source', find('from|agency|department')); put('reporting', find('reporting(?: instructions)?|reports?'));
  const units = find('(?:authorized |approved )?(?:units|sessions|classes)(?: authorized| approved)?', String.raw`(\d{1,3})\b`); put('units', units ? Number(units) : null);
  const span = new RegExp(String.raw`${DAY}\s*(?:to|through|thru|-|–|until)\s*${DAY}`, 'i').exec(text); const start = day(find('start(?: date)?|effective(?: date)?|begin(?:s|ning)?(?: date)?', DAY) ?? span?.[1] ?? ''); const end = day(find('end(?: date)?|expir(?:es|ation)(?: date)?', DAY) ?? span?.[2] ?? ''); put('start_date', start); put('end_date', end);
  const named = find('(?:authorized )?service'); const service = SERVICE_WORDS.find(([re]) => re.test(named ?? text))?.[1]; if (service) out.service = service; return out;
}
defineAction({
  name: 'read_county_document', title: 'Read county document', effect: 'read', permission: ['county_authorization.create', 'document.view'], description: 'Reads a county’s referral document and proposes the values for a new county referral. Nothing is saved, and a person verifies every value against the document.',
  input: z.object({ document_id: z.uuid('Document is required.').describe('The county’s document.') }),
  run: async (ctx, i) => {
    const { runAction } = await import('../../platform/actions.js'); const read = (await runAction(ctx, 'read_document_text', { document_id: i.document_id })) as { text: string; problem?: string }; const values = read.text ? readCounty(read.text) : {};
    if (!ctx.can('dv.roster') && DV.includes(String(values.service))) delete values.service; return { values, found: Object.keys(values).length, problem: read.problem ?? null };
  },
});

const text = (label: string, max: number) => z.string().trim().min(1, `${label} is required.`).max(max);
defineAction({
  name: 'add_county_referral', title: 'Add county referral', effect: 'change', permission: ['county_authorization.create'], description: 'Records a referral from a county as it arrived. It cannot be used until a person has verified it against the county’s document.',
  input: z.object({
    document_id: z.uuid().nullish().describe('The county’s original document.'), drafted: z.boolean().optional().describe('Whether the values were read from the document.'), member_id: z.uuid().nullish().describe('The member, when already on file.'), program_id: z.uuid('Program is required.').describe('The county program.'), payer_id: z.uuid('County is required.').describe('The county.'),
    service: z.enum(['parenting_class', 'county_counseling', 'dv_survivor', 'dv_accountability'], 'Authorized service is required.').describe('The authorized service.'), source: text('Received from', 160).describe('Department or office that sent it.'), received_at: z.iso.datetime({ offset: true, error: 'Received is required.' }).describe('When it arrived.'),
    referral_number: text('County referral number', 60).describe('The county’s number.'), client_number: z.string().trim().max(60).nullish().describe('The county’s client number.'), worker_name: z.string().trim().max(120).nullish().describe('Referring worker.'), worker_phone: z.string().trim().max(40).nullish().describe('The worker’s phone.'), worker_email: z.string().trim().max(200).nullish().describe('The worker’s email.'),
    people: text('Authorized people', 300).describe('Who may take part, as the county wrote it.'), start_date: z.iso.date('Start date is required.').describe('Start date.'), end_date: z.iso.date('End date is required.').describe('End date.'), units: z.number('Authorized units is required.').min(0).max(999).describe('Authorized units.'), reporting: z.string().trim().max(2000).nullish().describe('What the county wants reported, and when.'), owner_id: z.string().nullish().describe('Who works the referral.'),
  }),
  run: async (ctx, i) => {
    if (DV.includes(i.service) && !ctx.can('dv.roster')) throw fieldError('service', 'Your role does not include these groups.');
    const [same] = await query<{ number: string }>(`select number from o_county_authorization where agency_id = $1 and payer_id = $2 and lower(referral_number) = lower($3) and status in ('received', 'active') and deleted_at is null and ($4 or service <> all($5::text[]))`, [ctx.agency.id, i.payer_id, i.referral_number, ctx.can('dv.roster'), DV]); if (same) throw fieldError('referral_number', `${same.number} already has this number. A later authorization is added there as a new version.`);
    const { drafted, owner_id: owner, ...values } = i; const made = await createRecord(ctx, 'county_authorization', { ...values, drafted: Boolean(drafted && i.document_id), owner_id: owner || ctx.user.id }, { ...SYS, reason: 'County referral received' });
    if (DV.includes(i.service) && i.member_id) await askSafeContact(ctx, i.member_id, ctx.user.id);
    await createTask(ctx, { subject: 'Verify the county referral', short: 'Verify the county referral', lines: [['County referral', String(made.number)]], member_id: i.member_id ?? null, assignee_id: owner || ctx.user.id, due_date: iso(made.contact_due) ?? agencyToday(ctx), source: 'County referral', source_key: `county:${made.id}:verify` }); return { id: made.id, number: made.number };
  },
});

const MOMENTS = { first_attempt: ['first_attempt_at', 'First attempt'], reached: ['reached_at', 'Reached'], booked: ['booked_at', 'Booked'] } as const;
defineAction({
  name: 'record_county_contact', title: 'Record contact', effect: 'change', permission: ['county_authorization.edit'], description: 'Records when the participant of a county referral was first tried, reached or booked. Each moment is entered on its own; none is filled from another.',
  input: z.object({ id: z.uuid('County referral is required.').describe('The county referral.'), first_attempt_at: z.iso.datetime({ offset: true }).nullish().describe('When the first attempt was made.'), reached_at: z.iso.datetime({ offset: true }).nullish().describe('When the participant was reached.'), booked_at: z.iso.datetime({ offset: true }).nullish().describe('When the first session was booked.') }),
  run: async (ctx, i) => {
    const r = await getRecord(ctx, 'county_authorization', i.id); if (r.status !== 'active') throw conflict('This referral is not active.'); const next: Record<string, string | null> = {};
    for (const [key, label] of Object.values(MOMENTS)) { const v = i[key]; if (v === undefined) continue; if (v && Date.parse(v) > now().getTime() + 60_000) throw fieldError(key, `${label} can’t be in the future.`); if (v && Date.parse(v) < Date.parse(String(r.received_at)) - 60_000) throw fieldError(key, `${label} can’t be before the referral was received.`); next[key] = v ?? null; }
    if (!Object.keys(next).length) throw badRequest('Enter at least one time.'); const at = (k: string) => { const v = k in next ? next[k] : r[k]; return v ? Date.parse(String(v instanceof Date ? v.toISOString() : v)) : null; };
    if (at('reached_at') && at('first_attempt_at') && at('reached_at')! < at('first_attempt_at')!) throw fieldError('reached_at', 'Reached can’t be before First attempt.');
    await updateRecord(ctx, 'county_authorization', r.id, next); if (at('reached_at')) await closeTask(ctx, `county:${r.id}:contact`); if (at('reached_at') && !at('booked_at')) await createTask(ctx, { subject: 'Book the first session of the county referral', short: 'Book the first session', lines: [['County referral', String(r.number)]], member_id: r.member_id as string, episode_id: r.episode_id as string | null, assignee_id: (r.owner_id as string | null) ?? ctx.user.id, due_date: iso(r.booking_due), source: 'County referral', source_key: `county:${r.id}:booking` });
    if (at('booked_at')) await closeTask(ctx, `county:${r.id}:booking`); return { ok: true };
  },
});

/** The group sessions the member is registered for in the next 60 days, with the single dates of a series. */
export async function upcomingSessions(ctx: Ctx, memberId: string | null, programId: unknown) {
  if (!memberId) return []; const from = now(); return (await groupSessions(ctx, memberId, programId, from, new Date(from.getTime() + 60 * 86_400_000))).filter((x) => x.start_at >= from).slice(0, 5).map(({ id, title, start_at }) => ({ id, title, start_at: start_at.toISOString() }));
}
/** The sessions the member was enrolled in from a day until now, each date of a repeating class on its own. A date whose attendance nobody marked is among them. */
export async function heldSessions(ctx: Pick<Ctx, 'agency'>, memberId: string, programId: unknown, from: string) {
  const to = now(); return (await groupSessions(ctx, memberId, programId, new Date(`${from}T00:00:00Z`), to)).filter((x) => x.start_at <= to);
}
async function groupSessions(ctx: Pick<Ctx, 'agency'>, memberId: string, programId: unknown, from: Date, to: Date) {
  const { expandRows, instanceId, loadRows } = await import('../scheduling/events.js');
  const rows = await loadRows(ctx.agency.id, from, to, { where: `t.is_group is true and t.status <> 'cancelled' and (t.program_id is null or t.program_id = $1) and t.roster @> $2::jsonb`, params: [programId, JSON.stringify([{ member_id: memberId, status: 'enrolled' }])] });
  const { instances } = await expandRows(ctx.agency.id, rows, from, to, ctx.agency.timezone);
  return instances.sort((a, b) => a.start.getTime() - b.start.getTime()).map((x) => ({ id: instanceId(x), title: x.row.title, start_at: x.start, entry: (x.row.roster ?? []).find((e) => e.member_id === memberId)! as Record<string, any> }));
}
