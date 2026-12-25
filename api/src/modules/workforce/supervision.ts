// Supervision as one record. A session the supervisor signs adds its own approved hours, so nobody types them twice; an approved entry is corrected by a
// new version with a reason; and what a trainee sent for review waits for the supervisor of record, or for the substitute recorded for those days.
import { lateTaskSql } from '../tasks/standing.js';
import { taggedKit } from '../../lib/tagged-kit.js';
import { z } from 'zod';
import { atOnce, query } from '../../db/client.js';
import { agencyToday } from '../../lib/agency-date.js';
import { now } from '../../lib/clock.js';
import type { Ctx } from '../../lib/context.js';
import { badRequest, forbidden } from '../../lib/errors.js';
import { count } from '../../lib/words.js';
import { defineAction, fieldError } from '../../platform/actions.js';
import { audit } from '../../platform/audit.js';
import { registerDdl } from '../../platform/ddl.js';
import { createRecord, getRecord, updateRecord } from '../../platform/engine.js';
import { getPicklist } from '../../platform/registry.js';
import { addDays, dayOf, readableDay } from './logic.js';
import { INTERNAL } from './objects-people.js';
import { loadWorkforceSettings } from './settings.js';

type Row = Record<string, unknown>;
const own = (values: Row) => ({ ...values, [INTERNAL]: true });
const SYS = { system: true } as const;
const round = (n: number) => Math.round(n * 100) / 100;

// One approved entry for each signed session, however often it is saved.
registerDdl(`create unique index if not exists supervision_hours_one_per_session on o_supervision_hours (agency_id, supervision_session_id) where deleted_at is null and from_session and status = 'approved'`);

// ---------- Who supervises ----------

const CURRENT = `deleted_at is null and start_date <= $3::date and (end_date is null or end_date >= $3::date)`;
interface Assigned { id: string; supervisor_id: string; is_primary: boolean | null; is_substitute: boolean | null }
export const supervisorsOn = async (agencyId: string, superviseeId: string, day: string): Promise<Assigned[]> => await query<Assigned>(
  `select id, supervisor_id, is_primary, is_substitute from o_supervision_assignment where agency_id = $1 and supervisee_id = $2 and ${CURRENT} order by coalesce(is_substitute, false) desc, is_primary is not false desc, start_date desc`, [agencyId, superviseeId, day]);

/** Who a person's work goes to on a day: a substitute first, then the primary supervisor of record. Empty for people without one. */
export const holderOn = async (agencyId: string, superviseeId: string, day: string): Promise<string | null> => (await supervisorsOn(agencyId, superviseeId, day))[0]?.supervisor_id ?? null;

/** What a trainee wrote is approved by their supervisor of record or the substitute of that day, and by nobody else. Other staff follow the agency's own reviewers. */
export async function assertSupervises(ctx: Ctx, superviseeId: string | null | undefined, reviewerId = ctx.user.id): Promise<void> {
  if (!superviseeId) return;
  const [m] = await query<{ key: string }>(`select case when 'trainee' = any(held_role_keys(m.agency_id, m.user_id)) then 'trainee' else coalesce(r.based_on, r.key) end as key from membership m join role r on r.id = m.role_id where m.agency_id = $1 and m.user_id = $2`, [ctx.agency.id, superviseeId]); if (m?.key !== 'trainee') return;
  const current = await supervisorsOn(ctx.agency.id, superviseeId, agencyToday(ctx));
  const allowed = current.length ? current.map((a) => a.supervisor_id) : (await query<{ id: string | null }>(`select supervisor_user_id as id from staff_account where agency_id = $1 and user_id = $2`, [ctx.agency.id, superviseeId])).map((r) => r.id);
  if (!allowed.includes(reviewerId)) throw forbidden('Only the trainee’s supervisor of record, or a substitute recorded for today, can approve this.');
}

/** Moves what waits for review to whoever supervises today: to a substitute while one is recorded, and back when that ends. The item keeps its history. */
export async function moveWaiting(agencyId: string, today: string, superviseeId?: string): Promise<number> {
  const waiting = await query<{ id: string; object: string; type: string; record_id: string; reviewer_id: string; requested_by: string; history: unknown[] | null }>(
    `select r.id, r.object, r.type, r.record_id, r.reviewer_id, r.requested_by, r.history from o_review_item r where r.agency_id = $1 and r.deleted_at is null and r.status = 'pending' and r.reviewer_id is not null and ($2::text is null or r.requested_by = $2)
        and exists (select 1 from o_supervision_assignment a where a.agency_id = r.agency_id and a.supervisee_id = r.requested_by and a.supervisor_id = r.reviewer_id and a.deleted_at is null)`, [agencyId, superviseeId ?? null]);
  let moved = 0; const told = new Set<string>();
  for (const w of waiting) {
    const current = await supervisorsOn(agencyId, w.requested_by, today); const to = current[0]; if (!to || to.supervisor_id === w.reviewer_id) continue;
    // Somebody who still supervises keeps the item, unless a substitute stands in.
    if (!to.is_substitute && current.some((a) => a.supervisor_id === w.reviewer_id && !a.is_substitute)) continue;
    const at = now().toISOString();
    await atOnce(async () => {
      await query(`update o_review_item set reviewer_id = $3, owner_id = $3, history = $4::jsonb, updated_at = $5 where agency_id = $1 and id = $2`, [agencyId, w.id, to.supervisor_id, JSON.stringify([...(w.history ?? []), { at, by: null, by_name: to.is_substitute ? 'Substitute supervisor' : 'Supervisor of record', action: 'reassigned', to: to.supervisor_id }]), at]);
      if (w.object === 'note' && w.type === 'cosign') await query(`update o_note set cosigner_id = $3, updated_at = $4 where agency_id = $1 and id = $2`, [agencyId, w.record_id, to.supervisor_id, at]);
      if (w.object === 'care_plan') await query(`update o_care_plan set reviewer_id = $3, updated_at = $4 where agency_id = $1 and id = $2`, [agencyId, w.record_id, to.supervisor_id, at]);
    });
    await audit({ agencyId, userId: null, userName: 'SupportSync', action: 'update', object: 'review_item', recordId: w.id, summary: to.is_substitute ? 'Moved to the substitute supervisor' : 'Moved to the supervisor of record' });
    moved += 1; told.add(to.supervisor_id);
  }
  const { tell } = await import('./service.js'); for (const u of told) await tell(agencyId, u, 'Reviews moved to you', 'Open your review queue to see them.', '/supervision');
  return moved;
}

defineAction({
  name: 'change_supervisor_of_record', title: 'Change a supervisor of record', effect: 'change', permission: ['supervision_assignment.edit', 'supervision_assignment.create'],
  description: 'Gives a supervisee a new supervisor of record from a day on, or a substitute for a stated period. Reviews that wait move to the new person and keep their history.',
  input: z.object({ supervisee_id: z.string().min(1, 'Supervisee is required.').max(80).describe('Who is supervised.'), supervisor_id: z.string({ error: 'Supervisor is required.' }).min(1, 'Supervisor is required.').max(80).describe('The new supervisor or the substitute.'), kind: z.enum(['new', 'substitute'], { error: 'Type is required.' }).describe('new: replaces the supervisor of record. substitute: stands in until the end date.'),
    start_on: z.iso.date('Start date is required.').describe('First day.'), end_on: z.iso.date().nullish().describe('Last day. Needed for a substitute.'), reason: z.string({ error: 'Reason is required.' }).trim().min(3, 'Reason is required.').max(300).describe('Why it changes.') }),
  run: async (ctx, i) => {
    const today = agencyToday(ctx); if (i.kind === 'substitute' && !i.end_on) throw fieldError('end_on', 'End date is required.'); if (i.end_on && i.end_on < i.start_on) throw fieldError('end_on', 'The end date is before the start date.');
    const [main] = await query<{ id: string; supervisor_id: string; start_date: Date | string }>(`select id, supervisor_id, start_date from o_supervision_assignment where agency_id = $1 and supervisee_id = $2 and ${CURRENT} and is_primary is not false and is_substitute is not true order by start_date desc limit 1`, [ctx.agency.id, i.supervisee_id, i.start_on]);
    if (main?.supervisor_id === i.supervisor_id) throw fieldError('supervisor_id', 'This person is the supervisor of record already.');
    if (i.kind === 'new' && main && dayOf(main.start_date)! >= i.start_on) throw fieldError('start_on', `Choose a day after ${readableDay(dayOf(main.start_date)!)}, when the present supervisor started.`);
    const made = await atOnce(async () => {
      const before = main ? await getRecord(ctx, 'supervision_assignment', main.id, { system: true, audit: false }) : null; const keep = ['supervisee_type', 'supervision_kind', 'required_supervision_hours', 'required_total_hours', 'school_name', 'school_program', 'agreement_document_id', 'agreement_start', 'agreement_end', 'registration_type', 'registration_number'];
      const next = await createRecord(ctx, 'supervision_assignment', { ...Object.fromEntries(keep.map((k) => [k, before?.[k] ?? null])), supervisee_id: i.supervisee_id, supervisor_id: i.supervisor_id, is_primary: i.kind === 'new', is_substitute: i.kind === 'substitute', start_date: i.start_on, end_date: i.end_on ?? (i.kind === 'new' ? dayOf(before?.end_date) : null), change_reason: i.reason });
      if (i.kind === 'new' && main) await updateRecord(ctx, 'supervision_assignment', main.id, { end_date: addDays(i.start_on, -1), change_reason: i.reason });
      return next;
    });
    return { id: made.id, moved: i.start_on <= today ? await moveWaiting(ctx.agency.id, today, i.supervisee_id) : 0 };
  },
});

// ---------- A session adds its hours ----------

const categoryOf = (format: unknown) => (['group', 'case_conference'].includes(String(format)) ? 'group_supervision' : 'individual_supervision');

/** What is missing before a session can count. Asked before the signature, so a locked note never lacks its hours. */
export async function assertCountable(ctx: Ctx, s: Row): Promise<void> {
  if (!s.counts_toward_hours) return;
  if (Number(s.duration_minutes ?? 0) < 15) throw badRequest('Enter the duration before signing. A session that counts toward hours lasts at least 15 minutes.');
  const day = dayOf(s.session_date)!;
  if (!(await supervisorsOn(ctx.agency.id, String(s.supervisee_id), day)).some((a) => a.supervisor_id === s.supervisor_id)) throw badRequest(`You were not a supervisor of record on ${readableDay(day)}, so this session can’t count toward hours. Turn off “Counts toward hours”, or ask who manages staff to add you.`);
}

/** Adds the approved hours of a signed session. The same supervision logged by the supervisee is taken over instead of counted twice. */
export async function countSession(ctx: Ctx, s: Row): Promise<string | null> {
  if (!s.signed_at || !s.counts_toward_hours) return null; const hours = round(Number(s.duration_minutes ?? 0) / 60); const day = dayOf(s.session_date)!; if (hours < 0.25) return null;
  const a = [ctx.agency.id, s.id]; const [have] = await query<{ id: string }>(`select id from o_supervision_hours where agency_id = $1 and supervision_session_id = $2 and from_session and deleted_at is null limit 1`, a); if (have) return have.id;
  const values = { user_id: s.supervisee_id, date: day, category: categoryOf(s.format), hours, supervisor_id: s.supervisor_id, format: s.format ?? null, supervision_session_id: s.id, from_session: true, status: 'approved', approved_by: s.supervisor_id, approved_at: s.signed_at, return_note: null };
  const [typed] = await query<{ id: string }>(`select id from o_supervision_hours where agency_id = $1 and user_id = $2 and date = $3::date and category = $4 and supervisor_id = $5 and deleted_at is null and from_session is not true and corrects_id is null and (status in ('draft', 'submitted', 'returned') or (status = 'approved' and hours = $6)) order by status = 'approved' desc, created_at limit 1`,
    [ctx.agency.id, s.supervisee_id, day, values.category, s.supervisor_id, hours]);
  if (typed) return (await updateRecord(ctx, 'supervision_hours', typed.id, own(values), SYS)).id as string;
  return (await createRecord(ctx, 'supervision_hours', own(values), SYS)).id as string;
}

/** Sessions signed before they added their hours themselves. */
export async function countSignedSessions(): Promise<void> {
  const { systemCtx } = await import('../workflow/store.js');
  const old = await query<Row & { agency_id: string }>(`select s.* from o_supervision_session s where s.deleted_at is null and s.signed_at is not null and s.counts_toward_hours and coalesce(s.duration_minutes, 0) >= 15 and not exists (select 1 from o_supervision_hours h where h.agency_id = s.agency_id and h.supervision_session_id = s.id and h.from_session and h.deleted_at is null) order by s.agency_id`);
  let ctx: Ctx | null = null; for (const s of old) { if (ctx?.agency.id !== s.agency_id) ctx = await systemCtx(s.agency_id); await countSession(ctx!, s); }
}

// ---------- Corrections ----------

/** A new version of an approved entry. The supervisee's waits for approval; the supervisor who approves it anyway corrects it at once. The earlier version stays readable. */
export async function correctHours(ctx: Ctx, id: string, i: { date: string; hours: number; reason: string }) {
  const old = await getRecord(ctx, 'supervision_hours', id, SYS); const settings = await loadWorkforceSettings(ctx.agency.id); const mine = old.user_id === ctx.user.id; const day = dayOf(old.date)!;
  const supervises = !mine && (await supervisorsOn(ctx.agency.id, String(old.user_id), day)).some((a) => a.supervisor_id === ctx.user.id) && (!settings.supervisionCategories.includes(String(old.category)) || old.supervisor_id === ctx.user.id);
  if (!mine && !supervises) throw forbidden('Only the supervisee, or the supervisor who gave this supervision, can correct it.');
  if (old.status !== 'approved') throw badRequest('Only approved hours can be corrected. Edit this entry instead.');
  if (i.date > agencyToday(ctx)) throw fieldError('date', 'The date can’t be in the future.');
  if (i.date === day && i.hours === Number(old.hours)) throw fieldError('hours', 'Change the date or the hours.');
  if ((await query(`select 1 from o_supervision_hours where agency_id = $1 and corrects_id = $2 and deleted_at is null and status in ('submitted', 'returned', 'draft')`, [ctx.agency.id, id])).length) throw badRequest('A correction of this entry is already waiting.');
  const next = await atOnce(async () => {
    const base = { user_id: old.user_id, category: old.category, supervisor_id: old.supervisor_id ?? null, format: old.format ?? null, supervision_session_id: old.supervision_session_id ?? null, from_session: old.from_session ?? false, notes: old.notes ?? null, date: i.date, hours: i.hours, corrects_id: id, version: Number(old.version ?? 1) + 1, correction_reason: i.reason };
    if (mine) return await createRecord(ctx, 'supervision_hours', own({ ...base, status: 'submitted' }), SYS);
    await updateRecord(ctx, 'supervision_hours', id, own({ status: 'corrected' }), { ...SYS, reason: i.reason });
    return await createRecord(ctx, 'supervision_hours', own({ ...base, status: 'approved', approved_by: ctx.user.id, approved_at: now().toISOString() }), SYS);
  });
  const { tell } = await import('./service.js'); const words = `${readableDay(day)}: ${Number(old.hours)} to ${count(i.hours, 'hour')}`;
  if (mine) { const to = (old.supervisor_id as string | null) ?? (await holderOn(ctx.agency.id, ctx.user.id, i.date)); await tell(ctx.agency.id, to, 'Corrected hours pending your approval', `${ctx.user.name}, ${words}`, '/supervision?tab=hours'); }
  else await tell(ctx.agency.id, String(old.user_id), 'Your hours were corrected', words, '/supervision?tab=hours');
  return { id: next.id, status: next.status };
}

/** Approving a correction retires the version before it. */
export async function retireCorrected(ctx: Ctx, correctsId: string, reason: string | null) { await updateRecord(ctx, 'supervision_hours', correctsId, own({ status: 'corrected' }), { ...SYS, reason: reason ?? 'Corrected' }); }

// ---------- The limit of supervisees ----------

export const LIMIT = { persons: 6, source: 'Business and Professions Code 4980.43.4(c)' };
/** People a supervisor sees alone or in pairs who are not fully licensed. Group supervision and staff who are not trainees do not count. */
export async function limitOf(agencyId: string, today: string): Promise<Map<string, number>> {
  const rows = await query<{ supervisor_id: string; n: number }>(`select supervisor_id, count(distinct supervisee_id)::int as n from o_supervision_assignment where agency_id = $1 and deleted_at is null and start_date <= $2::date and (end_date is null or end_date >= $2::date) and coalesce(supervision_kind, 'individual') <> 'group' and coalesce(supervisee_type, '') not in ('not_a_trainee', 'peer_or_chw_in_training') group by 1`, [agencyId, today]);
  return new Map(rows.map((r) => [r.supervisor_id, r.n]));
}

// ---------- The log as a file ----------

async function labelOf(agencyId: string, key: string): Promise<(v: string | null) => string> {
  const [mine] = await query<{ options: Array<{ value: string; label: string }> }>(`select options from picklist_override where agency_id = $1 and key = $2`, [agencyId, key]); const all = [...(mine?.options ?? []), ...(getPicklist(key)?.options ?? [])];
  return (v) => (v ? all.find((o) => o.value === v)?.label ?? v : '');
}
export const NOTICE = 'SupportSync record. Not a Board of Behavioral Sciences form.';
/** One person's log without notes, so that no member can be named in it. */
export async function logFile(ctx: Ctx, userId: string, format: 'csv' | 'pdf', from?: string | null, to?: string | null): Promise<{ body: Buffer | string; type: string; name: string }> {
  const { hoursLog, toCsv } = await import('./service.js'); const rows = (await hoursLog(ctx, userId)).filter((r) => r.status !== 'corrected' && (!from || r.date >= from) && (!to || r.date <= to)).sort((a, b) => a.date.localeCompare(b.date));
  const [who] = await query<{ name: string }>(`select name from "user" where id = $1`, [userId]); const settings = await loadWorkforceSettings(ctx.agency.id);
  const category = await labelOf(ctx.agency.id, 'wf_hours_category'); const shape = await labelOf(ctx.agency.id, 'supervision_format'); const state = await labelOf(ctx.agency.id, 'wf_hours_status');
  const head = ['Date', 'Category', 'Hours', 'Supervisor', 'Format', 'Status']; const lines = rows.map((r) => [readableDay(r.date), category(r.category), String(r.hours), r.supervisor ?? '', shape(r.format), `${r.corrects_id && r.status !== 'approved' ? 'Correction, ' : ''}${state(r.status ?? 'draft')}`]);
  const approved = rows.filter((r) => r.status === 'approved'); const sum = (list: typeof rows) => round(list.reduce((n, r) => n + r.hours, 0));
  const totals: Array<[string, string]> = [['Approved hours', String(sum(approved))], ['Approved supervision hours', String(sum(approved.filter((r) => settings.supervisionCategories.includes(r.category ?? ''))))]];
  const period = from || to ? `${from ? readableDay(from) : 'Start'} to ${readableDay(to ?? agencyToday(ctx))}` : 'All dates';
  await audit({ agencyId: ctx.agency.id, userId: ctx.user.id, userName: ctx.user.name, action: 'workforce.hours_exported', object: 'supervision_hours', recordId: null, recordLabel: who?.name ?? '', summary: `Exported the supervision hours log (${format.toUpperCase()})` });
  const name = `supervision-hours-${agencyToday(ctx)}`;
  if (format === 'csv') return { body: toCsv([[NOTICE], [who?.name ?? ''], [period], [], head, ...lines, [], ...totals]), type: 'text/csv; charset=utf-8', name: `${name}.csv` };
  const body = await new Promise<Buffer>((resolve, reject) => {
    const { doc, tags } = taggedKit({ size: 'LETTER', margin: 54, bufferPages: true, info: { Title: 'Supervision hours', Creator: 'SupportSync' } }); const chunks: Buffer[] = []; doc.on('data', (c: Buffer) => chunks.push(c)); doc.on('end', () => resolve(Buffer.concat(chunks))); doc.on('error', reject);
    doc.font('Helvetica').fontSize(9).fillColor('#475467').text(ctx.agency.name); doc.font('Helvetica-Bold').fontSize(18).fillColor('#101828').text('Supervision hours').font('Helvetica').fontSize(11).text(`${who?.name ?? ''}, ${period}`).moveDown(0.4).font('Helvetica-Bold').fontSize(9).text(NOTICE).moveDown(1);
    const at = [54, 134, 294, 338, 440, 510]; const wide = [76, 156, 36, 98, 66, 60]; const bottom = doc.page.height - 80;
    const line = (cells: string[], bold = false) => {
      doc.font(bold ? 'Helvetica-Bold' : 'Helvetica').fontSize(9).fillColor('#101828'); const h = Math.max(...cells.map((c, n) => doc.heightOfString(c || ' ', { width: wide[n]! }))) + 8;
      if (doc.y + h > bottom) { doc.addPage(); tags.quiet(() => line(head, true)); doc.font(bold ? 'Helvetica-Bold' : 'Helvetica').fontSize(9); }
      const y = doc.y; tags.as('TR', () => cells.forEach((c, n) => tags.as(bold ? 'TH' : 'TD', () => doc.text(c, at[n]!, y + 4, { width: wide[n]!, align: n === 2 ? 'right' : 'left' })))); doc.moveTo(54, y + h).lineTo(558, y + h).lineWidth(0.5).strokeColor('#D0D5DD').stroke(); doc.x = 54; doc.y = y + h;
    };
    tags.now('Table'); line(head, true); for (const l of lines) line(l); if (!lines.length) line(['No hours', '', '', '', '', '']);
    tags.now(null); doc.moveDown(1); for (const [k, v] of totals) doc.font('Helvetica-Bold').fontSize(10).text(`${k}: ${v}`, 54);
    const pages = doc.bufferedPageRange(); for (let p = 0; p < pages.count; p++) { doc.switchToPage(p); doc.page.margins.bottom = 0; tags.quiet(() => doc.font('Helvetica').fontSize(8).fillColor('#475467').text(`${NOTICE} Page ${p + 1} of ${pages.count}`, 54, doc.page.height - 50, { lineBreak: false })); }
    doc.end();
  });
  return { body, type: 'application/pdf', name: `${name}.pdf` };
}

/** What a supervisor needs to see about each trainee besides the hours: tasks past due, training that is missing or late, and emergency access in the last 30 days. */
export async function watchOf(agencyId: string, userIds: string[], today: string) {
  if (!userIds.length) return new Map<string, { tasks: number; training: number; emergency: number; disclosures: number; grants: number }>(); const p = [agencyId, userIds, today];
  const n = async (sql: string, params: unknown[] = p) => new Map((await query<{ u: string; n: number }>(sql, params)).map((r) => [r.u, r.n]));
  const [tasks, training, emergency, disclosures, grants] = await Promise.all([
    n(`select assignee_id as u, count(*)::int as n from o_task t where agency_id = $1 and assignee_id = any($2::text[]) and ${lateTaskSql('t', '$3::date')} group by 1`),
    n(`select user_id as u, count(*)::int as n from o_training_assignment where agency_id = $1 and user_id = any($2::text[]) and deleted_at is null and status in ('assigned', 'in_progress') and due_date < $3::date group by 1`),
    n(`select user_id as u, count(*)::int as n from emergency_access where agency_id = $1 and user_id = any($2::text[]) and started_at >= $3 group by 1`, [agencyId, userIds, new Date(now().getTime() - 30 * 86_400_000)]),
    n(`select assignee_id as u, count(*)::int as n from o_task where agency_id = $1 and assignee_id = any($2::text[]) and deleted_at is null and status not in ('done', 'cancelled') and source_key like 'trainee_disclosure:%' group by 1`, [agencyId, userIds]),
    n(`select trainee_id as u, count(*)::int as n from trainee_grant where agency_id = $1 and trainee_id = any($2::text[]) and granted_by is not null and ended_at is null and ends_on >= $3::date group by 1`),
  ]);
  return new Map(userIds.map((u) => [u, { tasks: tasks.get(u) ?? 0, training: training.get(u) ?? 0, emergency: emergency.get(u) ?? 0, disclosures: disclosures.get(u) ?? 0, grants: grants.get(u) ?? 0 }]));
}
