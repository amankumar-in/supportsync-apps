import { matchKey } from '../../db/tags.js';
import { hasRole, holdersOf } from '../../platform/by-role.js';
import { z } from 'zod';
import { defineAction } from '../../platform/actions.js';
// The shared referral inbox (research CM-S03, CM-010; flow steps a_inbox, b_ident, b_elem, b_assign in
// docs/ehr-flow.md). Every entry route (the plan's member file, a portal, a hospital, a call) ends here as one
// referral with a received time, a primary owner and a backup owner. People claim, assign, ask for missing
// information, mark duplicates, accept (which opens the case) or decline. A referral nobody opens within the
// agency's time goes to the backup and the supervisors, with a message that names no member.
import { splitAddress, stateOfZip } from '../../lib/address.js';
import { addDays, agencyToday, todayAt } from '../../lib/agency-date.js';
import { count } from '../../lib/words.js';
import { query } from '../../db/client.js';
import { inAgency, openTags } from '../../db/scope.js';
import { now } from '../../lib/clock.js';
import type { Ctx } from '../../lib/context.js';
import { badRequest, conflict, forbidden, HttpError, ifMissing, logFailure } from '../../lib/errors.js';
import { serviceOfCase } from '../programs/services.js';
import { dualPlan } from '../casework/care-rules.js';
import { withCareTeam } from '../casework/engine.js';
import { ECM_TYPES } from '../casework/program-rules.js';
import { closeTask, createTask, openReview } from '../clinical/common.js';
import { assertKeepsWaitlist } from '../casework/care-rules.js';
import { createRecord, getRecord, listRecords, onRecordEvent, updateRecord } from '../../platform/engine.js';
import { chosenMember } from '../../platform/lookup-purposes.js';
import type { RecordRow } from '../../platform/types.js';
import { audit } from '../../platform/audit.js';
import { openCoverage, resolveCoverage } from '../billing/lines.js';
import { notify } from '../messaging/notify.js';
import { supervisorsOn } from '../workforce/supervision.js';
import { memberCandidates } from '../../routes/crm.js';
import { answersForSql, mainPayerSql, finishedSql, currentSql } from '../eligibility/latest.js';
import { assertAssignable } from '../workforce/checks.js';
import { ecmAsked, isMinor, missingElements, programTypes, referralType } from './elements.js';
import { approvedStaff } from '../../platform/sensitive.js';
import { restrictedReferrals, whoMayHear } from './restricted.js';
export { missingElements };

export type View = 'open' | 'new' | 'mine' | 'backup' | 'waiting' | 'waitlist' | 'duplicates' | 'late' | 'decided' | 'all';
// A status the agency adds is open work until it is one of the three decisions.
const CLOSED = ['converted', 'declined', 'duplicate'];
const isOpen = (status: unknown) => !CLOSED.includes(String(status));

export interface IntakeSettings { notOpenedHours: number | null; staleDays: number; assignDays: number }
export const intakeSettings = (ctx: Pick<Ctx, 'agency'>): IntakeSettings => {
  const raw = (ctx.agency.settings as { intake?: Partial<IntakeSettings> } | null)?.intake ?? {};
  const hours = Number(raw.notOpenedHours);
  // The research leaves the time to the agency; until it sets one, one working day is used and the screen says so.
  const days = Number(raw.staleDays);
  // How long a status may stand before its owner is reminded is the agency's choice; a month is a default no plan has confirmed.
  // Time to name a lead care manager: the agency's own setting, not a plan deadline (MEMB-161).
  const assign = Number(raw.assignDays);
  return { notOpenedHours: Number.isFinite(hours) && hours > 0 ? hours : 24, staleDays: Number.isFinite(days) && days > 0 ? days : 30, assignDays: Number.isFinite(assign) && assign > 0 ? assign : 5 };
};

/** Other open referrals or members that look like the same person (same CIN, or same last name and birth date). */
async function duplicateMap(ctx: Ctx, rows: RecordRow[]): Promise<Map<string, Array<{ object: 'referral' | 'member'; id: string; number: string | null; name: string; why: string }>>> {
  const out = new Map<string, Array<{ object: 'referral' | 'member'; id: string; number: string | null; name: string; why: string }>>();
  const open = rows.filter((r) => isOpen(r.status));
  if (!open.length) return out;
  const cins = open.map((r) => String(r.person_cin ?? '').toUpperCase()).filter(Boolean); const cinKeys = (field: string) => cins.map((c) => matchKey(ctx.agency.id, field, c));
  const keys = open.filter((r) => r.person_last_name && r.person_dob).map((r) => `${String(r.person_last_name).toLowerCase()}|${String(r.person_dob).slice(0, 10)}`);
  // Somebody who has a restricted referral open also hears of another one to such a program about the same person. For an ordinary referral nothing is said.
  const closed = open.some((r) => r.sensitive_tags) ? (await restrictedReferrals(ctx)).filter((c) => isOpen(c.status)) : [];
  const [refs, members] = await Promise.all([
    query<{ id: string; number: string; first: string | null; last: string | null; cin: string | null; dob: string | null; member_id: string | null; service: string | null }>(
      `select id, number, service_key as service, person_first_name as first, person_last_name as last, person_cin as cin, to_char(person_dob, 'YYYY-MM-DD') as dob, member_id from o_referral
        where agency_id = $1 and deleted_at is null and status <> all($2::text[]) and (person_cin__match = any($3::text[]) or lower(person_last_name) || '|' || to_char(person_dob, 'YYYY-MM-DD') = any($4::text[]))`,
      [ctx.agency.id, CLOSED, cinKeys('person_cin'), keys]),
    query<{ id: string; number: string; first: string | null; last: string | null; cin: string | null; dob: string | null }>(
      `select id, number, first_name as first, last_name as last, cin, to_char(date_of_birth, 'YYYY-MM-DD') as dob from o_member
        where agency_id = $1 and deleted_at is null and (cin__match = any($2::text[]) or lower(last_name) || '|' || to_char(date_of_birth, 'YYYY-MM-DD') = any($3::text[]))`,
      [ctx.agency.id, cinKeys('cin'), keys]),
  ]);
  for (const r of open) {
    const cin = String(r.person_cin ?? '').toUpperCase();
    const key = r.person_last_name && r.person_dob ? `${String(r.person_last_name).toLowerCase()}|${String(r.person_dob).slice(0, 10)}` : null;
    const why = (c: string | null, d: string | null, l: string | null) => (cin && c?.toUpperCase() === cin ? 'Same Medi-Cal ID' : key && `${String(l ?? '').toLowerCase()}|${d}` === key ? 'Same last name and birth date' : null);
    const found: Array<{ object: 'referral' | 'member'; id: string; number: string | null; name: string; why: string }> = [];
    for (const o of refs) {
      // Two services asked for in one request are two referrals, not one twice.
      if (o.id === r.id || (r.service_key && o.service && o.service !== r.service_key)) continue;
      const w = why(o.cin, o.dob, o.last);
      if (w) found.push({ object: 'referral', id: o.id, number: o.number, name: [o.first, o.last].filter(Boolean).join(' '), why: w });
    }
    for (const c of r.sensitive_tags ? closed : []) {
      if (c.id === r.id || found.some((f) => f.id === c.id)) continue;
      const w = why(String(c.person_cin ?? '').toUpperCase() || null, c.person_dob ? String(c.person_dob).slice(0, 10) : null, c.person_last_name as string | null);
      if (w) found.push({ object: 'referral', id: c.id, number: String(c.number), name: 'Restricted referral', why: w });
    }
    for (const m of members) {
      if (m.id === r.member_id) continue;
      const w = why(m.cin, m.dob, m.last);
      if (w) found.push({ object: 'member', id: m.id, number: m.number, name: [m.first, m.last].filter(Boolean).join(' '), why: w });
    }
    if (found.length) out.set(String(r.id), found);
  }
  return out;
}

const hoursSince = (iso: unknown) => (iso ? (now().getTime() - new Date(String(iso)).getTime()) / 3_600_000 : 0);

/** One page of the inbox: rows for the chosen view, with counts for every view (shown beside each name). */
export async function inbox(ctx: Ctx, input: { view?: View; q?: string; programId?: string | null }) {
  const view: View = input.view ?? 'new';
  const settings = intakeSettings(ctx);
  const filters = [{ field: 'direction', op: 'ne' as const, value: 'out' }, ...(input.programId ? [{ field: 'program_id', op: 'eq' as const, value: input.programId }] : [])];
  const { records } = await listRecords(ctx, 'referral', { q: input.q, filters, pageSize: 5000, sort: [{ field: 'received_at', dir: 'desc' }] });
  const dupes = await duplicateMap(ctx, records);
  const sources = new Map((await query<{ id: string; name: string }>(`select id, name from o_organization where agency_id = $1 and id = any($2::uuid[])`,
    [ctx.agency.id, records.map((r) => r.source_organization_id).filter(Boolean)])).map((o) => [o.id, o.name]));
  const today = agencyToday(ctx);
  const places = await waitlistPositions(ctx.agency.id);
  const types = await programTypes(query, ctx.agency.id, records.map((r) => r.program_id));
  const rows = records.map((r) => {
    const open = isOpen(r.status);
    const ageHours = hoursSince(r.received_at);
    const ackLate = open && !r.acknowledged_at && Boolean(r.acknowledge_by) && String(r.acknowledge_by).slice(0, 10) < today;
    const notOpened = open && !r.opened_at && settings.notOpenedHours !== null && ageHours > settings.notOpenedHours;
    return {
      id: String(r.id), number: r.number, status: r.status, urgency: r.urgency, origin: r.origin, program_id: r.program_id, payer_id: r.payer_id, source_name: sources.get(String(r.source_organization_id)) ?? null,
      name: [r.person_first_name, r.person_last_name].filter(Boolean).join(' ') || 'Name not given', dob: r.person_dob ?? null, member_id: r.member_id ?? null,
      received_at: r.received_at, age_hours: Math.round(ageHours), owner_id: r.owner_id ?? null, backup_owner_id: r.backup_owner_id ?? null,
      acknowledge_by: r.acknowledge_by ?? null, acknowledged_at: r.acknowledged_at ?? null, decision_due: r.decision_due ?? null, opened_at: r.opened_at ?? null,
      episode_id: r.episode_id ?? null, place: places.get(String(r.id)) ?? null, missing: open ? missingElements(r, types.get(String(r.program_id))).length : 0, duplicates: dupes.get(String(r.id)) ?? [], late: ackLate || notOpened, not_opened: notOpened, ack_late: ackLate,
    };
  });
  const me = ctx.user.id;
  const inView: Record<View, (r: (typeof rows)[number]) => boolean> = {
    open: (r) => isOpen(r.status),
    new: (r) => isOpen(r.status) && !r.owner_id,
    mine: (r) => isOpen(r.status) && r.owner_id === me,
    backup: (r) => isOpen(r.status) && r.backup_owner_id === me,
    waiting: (r) => r.status === 'waiting',
    waitlist: (r) => r.status === 'waitlisted',
    duplicates: (r) => isOpen(r.status) && r.duplicates.length > 0,
    late: (r) => r.late,
    decided: (r) => !isOpen(r.status),
    all: () => true,
  };
  const counts = Object.fromEntries((Object.keys(inView) as View[]).map((v) => [v, rows.filter(inView[v]).length])) as Record<View, number>;
  // Work on restricted referrals that this person may open: which one, since when, by when and whose. A search or a program would tell more, so it leaves them out.
  const closed = input.q?.trim() || input.programId ? [] : (await restrictedReferrals(ctx)).filter((r) => isOpen(r.status)).map((r) => ({
    id: r.id, number: r.number, status: r.status, received_at: r.received_at, acknowledge_by: r.acknowledge_by ?? null, acknowledged_at: r.acknowledged_at ?? null, decision_due: r.decision_due ?? null, owner_id: r.owner_id ?? null, backup_owner_id: r.backup_owner_id ?? null,
    late: (!r.acknowledged_at && Boolean(r.acknowledge_by) && String(r.acknowledge_by).slice(0, 10) < today) || (!r.opened_at && settings.notOpenedHours !== null && hoursSince(r.received_at) > settings.notOpenedHours),
  }));
  return { view, counts, rows: rows.filter(inView[view]), settings, restricted: closed };
}

async function referralFor(ctx: Ctx, id: string, mode: 'view' | 'edit' = 'edit'): Promise<RecordRow> {
  const r = await getRecord(ctx, 'referral', id);
  if (mode === 'edit' && !ctx.can('referral.edit')) throw forbidden('Your role can’t work on referrals.');
  return r;
}

/** Words that also stand in the audit trail, where they are not closed with the referral. */
const openWords = (r: RecordRow, words: string | null | undefined) => (r.sensitive_tags ? null : words?.trim() || null);
async function log(ctx: Ctx, referral: RecordRow, summary: string) {
  await audit({ agencyId: ctx.agency.id, userId: ctx.user.id, userName: ctx.user.name, action: 'update', object: 'referral', recordId: String(referral.id), recordLabel: String(referral.number ?? ''), summary });
}

/** A restricted referral can stand with somebody who may not open it, for example since before anybody was approved. Then whoever may open it takes it over. */
const ownerOpens = async (ctx: Ctx, r: RecordRow): Promise<boolean> => !r.sensitive_tags || (await approvedStaff(ctx.agency.id, r.sensitive_tags as string[], agencyToday(ctx))).has(String(r.owner_id));

export async function claim(ctx: Ctx, id: string) {
  const r = await referralFor(ctx, id);
  if (!isOpen(r.status)) throw badRequest('This referral is already decided.');
  if (r.owner_id && r.owner_id !== ctx.user.id && await ownerOpens(ctx, r)) throw conflict('Someone else already owns this referral. Ask them, or a supervisor can reassign it.');
  const at = now().toISOString();
  return updateRecord(ctx, 'referral', id, { owner_id: ctx.user.id, status: r.status === 'new' ? 'in_review' : r.status, acknowledged_at: r.acknowledged_at ?? at, opened_at: r.opened_at ?? at }, { reason: 'Claimed from the referral inbox' });
}

export async function assign(ctx: Ctx, id: string, input: { ownerId?: string | null; backupOwnerId?: string | null }) {
  const r = await referralFor(ctx, id);
  if (input.ownerId && input.ownerId === input.backupOwnerId) throw badRequest('The backup owner must be a different person from the owner.');
  const patch: Record<string, unknown> = {};
  if (input.ownerId !== undefined) patch.owner_id = input.ownerId;
  if (input.backupOwnerId !== undefined) patch.backup_owner_id = input.backupOwnerId;
  if (r.status === 'new' && patch.owner_id) patch.status = 'in_review';
  const saved = await updateRecord(ctx, 'referral', id, patch, { reason: 'Assigned from the referral inbox' });
  for (const [userId, role] of [[input.ownerId, 'owner'], [input.backupOwnerId, 'backup owner']] as const) {
    if (userId && userId !== ctx.user.id) await notify(ctx.agency.id, userId, { event: 'referral.assigned', kind: 'action', title: `You are the ${role} of a referral`, body: 'Open it to review it. The referral is in your inbox.', link: `/referrals/${id}` });
  }
  return saved;
}

export async function markOpened(ctx: Ctx, referral: RecordRow) {
  if (referral.opened_at || !isOpen(referral.status) || !ctx.can('referral.edit')) return;
  await query(`update o_referral set opened_at = $2 where id = $1 and opened_at is null`, [referral.id, now()]);
}

export async function markDuplicate(ctx: Ctx, id: string, input: { ofReferralId?: string | null; memberId?: string | null; note?: string | null }) {
  const r = await referralFor(ctx, id);
  if (!isOpen(r.status)) throw badRequest('This referral is already decided.');
  if (!input.ofReferralId && !input.memberId) throw badRequest('Select the referral or member this duplicates.');
  if (input.ofReferralId === id) throw badRequest('A referral cannot duplicate itself.');
  const other = input.ofReferralId ? (await restrictedReferrals(ctx)).find((c) => c.id === input.ofReferralId) ?? (await getRecord(ctx, 'referral', input.ofReferralId)) : null;
  if (input.memberId && r.member_id) await chosenMember(ctx, input.memberId, 'referral', id); // Otherwise the save below checks and logs it.
  // The repeated one may be closed: this person may open it, and has not. The referral gets its tags then.
  const wider = other && ((other.sensitive_tags as string[] | null) ?? []).some((t) => !((r.sensitive_tags as string[] | null) ?? []).includes(t)); const beside = r.sensitive_tags && other?.sensitive_tags;
  const save = () => updateRecord(ctx, 'referral', id, {
    status: 'duplicate', duplicate_of_id: input.ofReferralId ?? null, ...(input.memberId && !r.member_id ? { member_id: input.memberId } : {}),
    notes: [r.notes, input.note ? `Duplicate: ${input.note}` : null].filter(Boolean).join('\n') || null,
  }, { reason: 'Marked as a duplicate from the referral inbox', ...(wider || beside ? { system: true } : {}) });
  const saved = wider || beside ? await openTags('inherit', save) : await save();
  await log(ctx, r, `Marked as a duplicate${openWords(saved, input.note) ? `: ${input.note}` : ''}`);
  return saved;
}

/** Asks for missing information: the referral waits, and a task to follow up goes to its owner. */
export async function requestInformation(ctx: Ctx, id: string, input: { what: string; dueDate?: string | null }) {
  const r = await referralFor(ctx, id);
  if (!isOpen(r.status)) throw badRequest('This referral is already decided.');
  const what = input.what.trim();
  if (!what) throw badRequest('Enter what’s missing.');
  const owner = r.owner_id && await ownerOpens(ctx, r) ? r.owner_id : ctx.user.id;
  const saved = await updateRecord(ctx, 'referral', id, { status: 'waiting', owner_id: owner, opened_at: r.opened_at ?? now().toISOString() }, { reason: 'Waiting on information' });
  await createRecord(ctx, 'task', {
    subject: `Get missing referral information${r.referrer_name ? ` from ${String(r.referrer_name)}` : ''}: ${what.slice(0, 120)}`, type: 'follow_up', priority: r.urgency === 'expedited' ? 'high' : 'normal', status: 'open',
    assignee_id: owner, referral_id: id, member_id: r.member_id ?? null, due_date: input.dueDate ?? null,
    description: `Ask ${r.referrer_name ? String(r.referrer_name) : 'the referrer'}${r.referrer_phone ? ` (${String(r.referrer_phone)})` : r.referrer_email ? ` (${String(r.referrer_email)})` : ''} for: ${what}`, source: 'person',
  }, { reason: 'Referral pending information' });
  await closeTask(ctx, `referral:${id}:missing`); // the person's own request takes over from the one the product made
  await log(ctx, r, `Asked for information${openWords(r, what) ? `: ${what}` : ''}`);
  return saved;
}

// A value nobody has given stays blank, and the product itself asks for it (MEMB-087): a new referral with gaps gets one task naming who must supply them.
onRecordEvent(async ({ type, ctx, object, record }) => {
  if (object !== 'referral') return;
  const key = `referral:${record.id}:missing`;
  // A deleted referral's task is canceled and unlinked, so that the referred person's name does not stay on a task list.
  if (type === 'deleted') { for (const t of await query<{ id: string }>(`select id from o_task where agency_id = $1 and source_key = $2 and deleted_at is null`, [ctx.agency.id, key])) await updateRecord(ctx, 'task', t.id, { status: 'cancelled', cancel_reason: 'The referral was deleted', referral_id: null }, { system: true }); return; } const gaps = isOpen(record.status) ? missingElements(record) : [];
  if (!gaps.length) { if (type === 'updated') await closeTask(ctx, key); return; }
  if (type !== 'created' || record.status === 'waiting' || !record.owner_id || !await ownerOpens(ctx, record)) return;
  const who = record.referrer_name ? String(record.referrer_name) : 'the referral source';
  const reach = record.referrer_phone ?? record.referrer_email;
  await createTask(ctx, {
    subject: record.sensitive_tags ? `Get missing information for referral ${String(record.number)}` : `Get missing referral information from ${who}`, assignee_id: String(record.owner_id), source: 'system', source_key: key,
    priority: record.urgency === 'expedited' ? 'high' : 'normal', member_id: (record.member_id as string | null) ?? null, links: { referral_id: record.id },
    description: record.sensitive_tags ? null : `Ask ${who}${reach ? ` (${String(reach)})` : ''} for: ${gaps.map((g) => g.label.toLowerCase()).join(', ')}.`,
  });
});

/** The member's most recent eligibility answer, of the referral's plan where there is one. */
async function latestCheck(ctx: Ctx, memberId: string, payerId: unknown) {
  const [c] = await query<{ id: string; active: boolean | null; checked_on: string; payer: string | null }>(
    `select c.id, c.active, to_char(agency_day(c.agency_id, c.run_at), 'YYYY-MM-DD') as checked_on, p.name as payer from o_eligibility_check c left join o_payer p on p.id = c.payer_id
      where c.agency_id = $1 and c.member_id = $2 and c.active is not null and ${finishedSql('c')} order by ${answersForSql('c', `coalesce($3::uuid, ${mainPayerSql('$1', '$2::uuid')})`)} desc, ${currentSql('c')} limit 1`, [ctx.agency.id, memberId, payerId ?? null]);
  return c ?? null;
}

/** Accepts the referral; the case engine opens the episode (and its workflow) for the member and program. */
export interface AcceptInput {
  /** Another program that duplicates ECM: no, yes (named), or to be screened on the case. */
  otherProgram: 'no' | 'yes' | 'later'; otherProgramName?: string | null;
  careManagerId?: string | null; backupCareManagerId?: string | null; eligibilityReason?: string | null;
  /** For a member who may be in a dual eligible special needs plan: how it was confirmed that ECM applies. */ dualConfirmed?: string | null;
}
export async function accept(ctx: Ctx, id: string, input: AcceptInput) {
  const r = await referralFor(ctx, id);
  if (!isOpen(r.status)) throw badRequest('This referral is already decided.');
  const missing = missingElements(r, await referralType(query, ctx.agency.id, r));
  if (missing.length) throw badRequest(`Before accepting, record: ${missing.map((m) => m.label.toLowerCase()).join(', ')}. Or ask for the information.`);
  if (!r.service_key && r.program_id && (await query(`select 1 from o_program where id = $1 and agency_id = $2 and type = 'cs'`, [r.program_id, ctx.agency.id])).length) throw badRequest('Service is required. Choose the Community Supports service on the referral first.');
  if (input.otherProgram === 'yes' && !input.otherProgramName?.trim()) throw badRequest('Name the other program.');
  if (input.careManagerId && input.careManagerId === input.backupCareManagerId) throw badRequest('The backup care manager must be a different person from the lead.');
  const eligibility = r.member_id ? await latestCheck(ctx, String(r.member_id), r.payer_id) : null;
  if (eligibility && eligibility.active === false && !input.eligibilityReason?.trim()) throw badRequest('The last eligibility check found no active coverage. Check again, or enter a reason for accepting.');
  if (input.careManagerId) await assertAssignable(ctx.agency.id, input.careManagerId);
  if (r.program_id && r.member_id) { const [p] = await query<{ type: string }>(`select type from o_program where id = $1 and agency_id = $2`, [r.program_id, ctx.agency.id]); if (p?.type === 'chw') { const a = await serviceOfCase(query, ctx.agency.id, { program_id: r.program_id, payer_id: r.payer_id, member_id: r.member_id, site_id: r.site_id ?? null }, agencyToday(ctx)); if (!a.ok) throw conflict(`This case can’t start: ${a.why}. Refer the member out instead.`); } }
  if (!r.member_id) {
    // Accepting finds or creates the member (flow b_ident): a person decides only when someone on file may be the same.
    await linkMember(ctx, id, { create: true });
  }
  // ECM is never opened beside Complex Care Management: a supervisor gets the question instead (MEMB-135).
  const memberId = String((await getRecord(ctx, 'referral', id)).member_id);
  const [ccm] = await query<{ number: string; id: string }>(`select e.number, e.id from o_episode e join o_program p on p.id = e.program_id and p.agency_id = e.agency_id where e.agency_id = $1 and e.member_id = $2 and e.deleted_at is null and coalesce(e.stage, '') <> 'closed' and p.type = 'ccm'
    and exists (select 1 from o_program want where want.agency_id = e.agency_id and want.id = $3 and want.type = any($4::text[]))`, [ctx.agency.id, memberId, r.program_id ?? null, [...ECM_TYPES]]);
  if (ccm) {
    await openReview(ctx, { type: 'other', object: 'referral', record_id: id, member_id: memberId, episode_id: ccm.id, summary: `ECM was requested while Complex Care Management case ${ccm.number} is open. Decide which program the member stays in.` });
    throw conflict(`The member has an open Complex Care Management case (${ccm.number}). Your supervisor was asked to decide; a member can’t be in both.`);
  }
  // A program for members with both Medicare and Medi-Cal usually gives this care itself: a person confirms with the plan first (PROG-247).
  const dual = await dualPlan(query, ctx.agency.id, memberId, r.program_id); if (dual && !input.dualConfirmed?.trim()) throw new HttpError(409, 'dual_plan', `${dual} Enter who at the plan confirmed ECM, and when.`);
  if (!r.owner_id) await updateRecord(ctx, 'referral', id, { owner_id: ctx.user.id }, { reason: 'Owner set when accepted' });
  await withCareTeam({ lead: input.careManagerId, backup: input.backupCareManagerId }, () => updateRecord(ctx, 'referral', id, { status: 'converted', acknowledged_at: r.acknowledged_at ?? now().toISOString() }, { reason: ['Accepted from the referral inbox', openWords(r, input.eligibilityReason)].filter(Boolean).join(': ').slice(0, 250) }));
  const done = await getRecord(ctx, 'referral', id);
  if (typeof done.episode_id === 'string') {
    // The answers given on acceptance go on the case, so its steps do not ask again.
    const patch: Record<string, unknown> = {
      ...(input.otherProgram === 'later' ? {} : { exclusion_screened_on: agencyToday(ctx), duplicative_program: input.otherProgram === 'yes', duplicative_program_name: input.otherProgram === 'yes' ? input.otherProgramName!.trim() : null }),
      ...(dual ? { dual_confirmation: input.dualConfirmed!.trim() } : {}),
      ...(input.careManagerId ? { care_manager_id: input.careManagerId } : {}), ...(input.backupCareManagerId ? { backup_care_manager_id: input.backupCareManagerId } : {}),
    };
    // The case of a restricted referral is as closed as the referral; these answers still belong on it.
    const answer = () => updateRecord(ctx, 'episode', String(done.episode_id), patch, { system: true, reason: `Answered when referral ${String(done.number)} was accepted` });
    // Another care program is for a person to look at. It never turns the referral away by itself (PROG-203).
    if (input.otherProgram === 'yes') await openReview(ctx, { type: 'other', object: 'episode', record_id: String(done.episode_id), member_id: memberId, episode_id: String(done.episode_id), summary: `The member is also in ${input.otherProgramName!.trim()}. Check whether both can go on together.` });
    if (Object.keys(patch).length) await (r.sensitive_tags ? openTags('inherit', answer) : answer());
  }
  return done;
}

/** A referral whose case is already there, as in a new agency's made-up records: nobody is asked anything. */
export const acceptedWithCase = (ctx: Ctx, id: string, episodeId: string) => updateRecord(ctx, 'referral', id, { status: 'converted', episode_id: episodeId }, { system: true });

export async function decline(ctx: Ctx, id: string, input: { reason: string; outcome?: 'declined' | 'referred_elsewhere' | 'unable_to_contact' }) {
  const r = await referralFor(ctx, id);
  if (!isOpen(r.status)) throw badRequest('This referral is already decided.');
  if (!input.reason.trim()) throw badRequest('Decline reason is required. The referrer and the plan are told the reason.');
  return updateRecord(ctx, 'referral', id, { status: 'declined', decline_reason: input.reason.trim(), decision_outcome: input.outcome ?? 'declined', waitlist_priority: null, waitlisted_on: null, acknowledged_at: r.acknowledged_at ?? now().toISOString() }, { system: true, reason: 'Decided in the referral inbox' });
}

/** What the referral already holds goes onto the member, so nobody retypes it (flow b_elem to b_elig): empty member
 *  fields are filled (never overwritten), and the payer and Medi-Cal ID open the coverage the eligibility check needs. */
export async function carryToMember(ctx: Ctx, r: RecordRow, memberId: string): Promise<void> {
  const member = await getRecord(ctx, 'member', memberId, { system: true });
  const fill: Record<string, unknown> = {};
  const at = splitAddress(r.person_address);
  const pairs: Array<[string, unknown]> = [['phone', r.person_phone === '0000000000' ? null : r.person_phone], ['cin', r.person_cin], ['spoken_language', r.person_language], ['date_of_birth', r.person_dob], ['street', at.street], ['unit', at.unit], ['city', at.city], ['state', at.state ?? stateOfZip(at.zip)], ['zip', at.zip], ['county', r.person_county]];
  for (const [field, value] of pairs) if (value && !member[field]) fill[field] = value;
  if (Object.keys(fill).length) await updateRecord(ctx, 'member', memberId, fill, { system: true, reason: `From referral ${String(r.number)}` }).catch(logFailure('Details of a referral on the member'));
  // The documents that came with the referral now also belong to the member.
  await query(
    `update o_document d set member_id = $3 where d.agency_id = $1 and d.member_id is null and d.deleted_at is null
        and exists (select 1 from doc_link l where l.document_id = d.id and l.object = 'referral' and l.record_id = $2)`, [ctx.agency.id, r.id, memberId]);
  if (r.payer_id) {
    if (!(await openCoverage(ctx, memberId, String(r.payer_id), agencyToday(ctx)))) await createRecord(ctx, 'coverage', { member_id: memberId, payer_id: r.payer_id, rank: 1, member_number_text: r.person_cin ?? member.cin ?? null }, { system: true, reason: `From referral ${String(r.number)}` }).catch(logFailure('Details of a referral on the member'));
  }
}

/** Creates the member from the referral's details, or links an existing member, so the referral can be accepted. */
export interface MemberMatch {
  /** This person may link it now; otherwise a supervisor compares the two first. */ mayLink?: boolean;
  id: string; number: string; name: string; date_of_birth: string | null; cin: string | null; phone: string | null; city: string | null; status: string | null;
  score: number; reasons: string[]; strong: boolean; same: { name: boolean; dob: boolean; cin: boolean; phone: boolean };
}

/** People already on file who may be the person on this referral (flow b_ident), strongest first. Nothing is merged or
 *  linked here: a person looks at them and decides. Strong means the Medi-Cal ID, or the name and birth date, agree. */
export async function memberMatches(ctx: Ctx, r: RecordRow): Promise<MemberMatch[]> {
  if (r.member_id || !ctx.can('member.view')) return [];
  const found = await memberCandidates(ctx, { first_name: r.person_first_name, last_name: r.person_last_name, date_of_birth: r.person_dob, cin: r.person_cin, phone: r.person_phone });
  const differs = new Set(Array.isArray(r.not_same_ids) ? (r.not_same_ids as string[]) : []);
  if (!found.length || found.every((f) => differs.has(f.id))) return [];
  const rows = await query<{ id: string; number: string; first_name: string | null; last_name: string | null; dob: string | null; cin: string | null; phone: string | null; city: string | null; status: string | null }>(
    `select id, number, first_name, last_name, to_char(date_of_birth, 'YYYY-MM-DD') as dob, cin, phone, city, status from o_member where agency_id = $1 and id = any($2::uuid[])`, [ctx.agency.id, found.map((f) => f.id).filter((x) => !differs.has(x))]);
  const by = new Map(rows.map((m) => [m.id, m]));
  const flat = (v: unknown) => String(v ?? '').trim().toLowerCase().replace(/[^a-z0-9]/g, '');
  const digits = (v: unknown) => String(v ?? '').replace(/\D/g, '').slice(-10);
  return found.filter((f) => by.has(f.id)).map((f) => {
    const m = by.get(f.id)!;
    const same = {
      name: Boolean(r.person_last_name) && flat(m.first_name) === flat(r.person_first_name) && flat(m.last_name) === flat(r.person_last_name),
      dob: Boolean(r.person_dob) && m.dob === String(r.person_dob instanceof Date ? r.person_dob.toISOString() : r.person_dob).slice(0, 10),
      cin: Boolean(r.person_cin) && flat(m.cin) === flat(r.person_cin), phone: digits(r.person_phone).length === 10 && digits(m.phone) === digits(r.person_phone),
    };
    return { id: m.id, number: m.number, name: [m.first_name, m.last_name].filter(Boolean).join(' '), date_of_birth: m.dob, cin: f.open || same.cin ? m.cin : null, phone: f.open || same.phone ? m.phone : null, city: f.open ? m.city : null, status: m.status, score: f.score, reasons: f.reasons, strong: same.cin || f.score >= 85, same };
  }).map((m) => ({ ...m, mayLink: mayDecideMatch(ctx) || certain(m, r) }));
}

/** The member's plan, once the plan has verified it; the referral's plan is taken from there (MEMB-089). */
async function verifiedPlan(ctx: Ctx, memberId: string): Promise<string | null> {
  const cover = await resolveCoverage(ctx, memberId, agencyToday(ctx));
  return cover?.plan_verified_on ? String(cover.payer_id) : null;
}

/** The question put to a supervisor is answered. */
async function matchDecided(ctx: Ctx, id: string): Promise<void> {
  for (const t of await query<{ source_key: string }>(`select source_key from o_task where agency_id = $1 and referral_id = $2 and source_key like $3 and status not in ('done', 'cancelled') and deleted_at is null`, [ctx.agency.id, id, `referral:${id}:match:%`])) await closeTask(ctx, t.source_key);
}
/** Certain: the Medi-Cal ID agrees, or the name, birth date and phone all do and no other ID speaks against it. Everything else a supervisor decides (PROG-047). */
export const certain = (m: Pick<MemberMatch, 'same' | 'cin'>, r: RecordRow): boolean => m.same.cin || (m.same.name && m.same.dob && m.same.phone && !(r.person_cin && m.cin));
export const mayDecideMatch = (ctx: Ctx): boolean => ctx.user.id.startsWith('system') || hasRole(ctx, 'supervisor', 'agency_admin');
export async function linkMember(ctx: Ctx, id: string, input: { memberId?: string | null; create?: boolean; notSamePerson?: boolean; reason?: string | null }) {
  const r = await referralFor(ctx, id);
  if (input.memberId) {
    await chosenMember(ctx, input.memberId, 'referral', id);
    if (!mayDecideMatch(ctx) && !(await memberMatches(ctx, r)).some((m) => m.id === input.memberId && certain(m, r))) throw new HttpError(409, 'uncertain_match', 'These details do not prove that it is the same person. A supervisor compares them and links the referral.');
    await carryToMember(ctx, r, input.memberId);
    const planId = await verifiedPlan(ctx, input.memberId); await matchDecided(ctx, id);
    return updateRecord(ctx, 'referral', id, { ...(planId ? { payer_id: planId } : {}), member_id: input.memberId, identity_confirmed_at: now().toISOString(), identity_confirmed_how: `${ctx.user.name} selected the existing member` }, { system: true, reason: 'Member linked from the referral' });
  }
  if (!input.create) throw badRequest('Choose a member or create one.');
  if (!r.person_first_name || !r.person_last_name || !r.person_dob) throw badRequest('A member needs a first name, last name and date of birth. Record them on the referral first.');
  // Nobody is made twice: when someone on file may be this person, a person must say they are not, and why when the
  // match is strong.
  const matches = await memberMatches(ctx, r);
  const strong = matches.filter((m) => m.strong);
  if (matches.some((m) => m.same.cin)) throw badRequest(`${matches.find((m) => m.same.cin)!.name} (${matches.find((m) => m.same.cin)!.number}) already has this Medi-Cal ID. Link the referral to that member, or correct the ID.`);
  if (matches.length && !input.notSamePerson) throw badRequest(`${matches.length === 1 ? 'Someone on file may be' : `${matches.length} people on file may be`} this person: ${matches.slice(0, 4).map((m) => `${m.name} (${m.number}), ${m.reasons.join(', ').toLowerCase()}`).join('; ')}. Choose the member, or confirm that none of them is the same person.`);
  if (strong.length && !mayDecideMatch(ctx)) throw new HttpError(409, 'uncertain_match', 'A close match is on file. A supervisor compares the two and decides whether this is a new person.');
  if (strong.length && !input.reason?.trim()) throw badRequest('Explain why this is a different person from the close match.');
  const how = matches.length ? `${ctx.user.name} confirmed a new person after looking at ${matches.length} possible ${matches.length === 1 ? 'match' : 'matches'}${input.reason?.trim() ? `: ${input.reason.trim()}` : ''}` : `${ctx.user.name} confirmed a new person (no matches found)`;
  const member = await createRecord(ctx, 'member', {
    first_name: r.person_first_name, last_name: r.person_last_name, date_of_birth: r.person_dob, cin: r.person_cin ?? null, phone: r.person_phone ?? null,
    county: r.person_county ?? null, spoken_language: r.person_language ?? null, written_language: r.person_language ?? null, status: 'prospect',
  }, { reason: `Created from referral ${String(r.number)}`, decided: true });
  await carryToMember(ctx, r, String(member.id));
  await matchDecided(ctx, id);
  return updateRecord(ctx, 'referral', id, { member_id: member.id, ...(matches.length ? { not_same_ids: [...new Set([...(Array.isArray(r.not_same_ids) ? (r.not_same_ids as string[]) : []), ...matches.map((m) => m.id)])] } : {}), identity_confirmed_at: now().toISOString(), identity_confirmed_how: how.slice(0, 500) }, { system: true, reason: 'Member created from the referral' });
}

/** Detail for the referral page (CM-S04): the record, what is missing by section, possible duplicates, and the
 *  values as the plan sent them (with the file they came in) beside the values on the member record. */
export async function detail(ctx: Ctx, id: string) {
  const r = await referralFor(ctx, id, 'view');
  await markOpened(ctx, r);
  const dupes = (await duplicateMap(ctx, [r])).get(id) ?? [];
  const member = r.member_id ? await getRecord(ctx, 'member', String(r.member_id)).catch(ifMissing(null)) : null;
  const source = await query<{ file_id: string; number: string; created_at: string; row_index: number; raw: Record<string, string> }>(
    `select f.id as file_id, f.number, f.created_at, fr.row_index, fr.raw from exchange_record_link l join o_exchange_file f on f.id = l.file_id
       left join exchange_file_row fr on fr.file_id = f.id and fr.member_id = $3
      where l.agency_id = $1 and l.object = 'referral' and l.record_id = $2 order by fr.row_index limit 1`, [ctx.agency.id, id, r.member_id ?? null]);
  const planValues = r.member_id ? await query<{ field: string; value: string }>(`select field, value from exchange_plan_value where agency_id = $1 and member_id = $2`, [ctx.agency.id, r.member_id]) : [];
  // Values that disagree between the referral and the member record, shown side by side for a person to resolve.
  const pairs: Array<[string, string, string]> = [['person_first_name', 'first_name', 'First name'], ['person_last_name', 'last_name', 'Last name'], ['person_dob', 'date_of_birth', 'Date of birth'], ['person_cin', 'cin', 'Medi-Cal ID'], ['person_phone', 'phone', 'Phone'], ['person_county', 'county', 'County'], ['person_language', 'spoken_language', 'Language']];
  const norm = (v: unknown) => { const t = String(v ?? '').trim().toLowerCase(); return /^\d{4}-\d{2}-\d{2}/.test(t) ? t.slice(0, 10) : t.replace(/[^a-z0-9]/g, ''); };
  const conflicts = member ? pairs.filter(([a, b]) => r[a] && member[b] && norm(r[a]) !== norm(member[b])).map(([a, b, label]) => ({ field: a, memberField: b, label, referral: r[a], member: member[b] })) : [];
  const type = await referralType(query, ctx.agency.id, r); const ecm = ecmAsked(type);
  return {
    planVerified: member ? (await verifiedPlan(ctx, String(member.id))) === r.payer_id : null,
    ackSource: r.acknowledge_by && r.payer_id ? await (async () => { const [p] = await query<{ name: string; days: number | null; ref: string | null }>(`select name, ack_window_days as days, ack_window_ref as ref from o_payer where id = $1 and agency_id = $2`, [r.payer_id, ctx.agency.id]); return p?.days ? `${p.days} days after it was received, ${p.ref ? p.ref : `as set for ${p.name}. Not confirmed`}` : null; })() : null,
    // Who was asked to compare an uncertain match (PROG-047).
    matchAsked: r.member_id ? null : (await query<{ name: string | null }>(`select u.name from o_task t left join "user" u on u.id = t.assignee_id where t.agency_id = $1 and t.referral_id = $2 and t.source_key like $3 and t.status not in ('done', 'cancelled') and t.deleted_at is null limit 1`, [ctx.agency.id, id, `referral:${id}:match:%`]))[0] ?? null, mayDecideMatch: mayDecideMatch(ctx),
    /** Whether the ECM questions belong on this referral: no for a program of another kind. */ ecm,
    referral: r, missing: missingElements(r, type), duplicates: dupes, matches: await memberMatches(ctx, r), member: member ? { id: member.id, number: member.number, name: [member.first_name, member.last_name].filter(Boolean).join(' '), status: member.status } : null,
    source: source[0] ? { fileId: source[0].file_id, fileNumber: source[0].number, receivedAt: source[0].created_at, row: source[0].row_index + 1, raw: source[0].raw ?? {} } : null,
    planValues: Object.fromEntries(planValues.map((p) => [p.field, p.value])), conflicts, settings: { ...intakeSettings(ctx), notEligibleReport: ((ctx.agency.settings as { eligibility?: { notEligibleReport?: string } } | null)?.eligibility?.notEligibleReport || null) },
    eligibility: member && ctx.can('eligibility_check.view') ? await latestCheck(ctx, String(member.id), r.payer_id) : null, minor: isMinor(r.person_dob), dual: member && isOpen(r.status) ? await dualPlan(query, ctx.agency.id, String(member.id), r.program_id) : null,
    careTeam: member ? { care_manager_id: member.care_manager_id ?? null, backup_care_manager_id: member.backup_care_manager_id ?? null } : null,
  };
}

/** Referrals nobody opened in time go to the backup owner and the supervisors, once, with no member details. */
export async function escalateUnopened(): Promise<number> {
  const agencies = await query<{ id: string; settings: Record<string, unknown> | null }>(`select id, settings from agency where status <> 'suspended'`);
  let sent = 0;
  for (const agency of agencies) await inAgency(agency.id, async () => {
    const { notOpenedHours: hours, staleDays, assignDays } = intakeSettings({ agency } as unknown as Ctx);
    // Once for each case, to its supervisor or the first one.
    const today = await todayAt(query, agency.id);
    const unassigned = await query<{ id: string; supervisor_id: string | null; tags: string[] | null }>(
      `update o_episode e set assign_reminded_at = $2 from o_referral r where r.agency_id = e.agency_id and r.id = e.referral_id and e.agency_id = $1 and e.deleted_at is null and e.care_manager_id is null
          and e.assign_reminded_at is null and e.stage in ('referral', 'outreach') and agency_day($1, r.received_at) <= agency_day($1, $2::timestamptz) - $3::int returning e.id, e.supervisor_id, e.sensitive_tags as tags`, [agency.id, now(), assignDays]);
    if (unassigned.length) {
      const [first] = await holdersOf(agency.id, 'supervisor');
      for (const e of unassigned) {
        const [to] = await whoMayHear(agency.id, e.tags, [e.supervisor_id ?? first?.user_id].filter((x): x is string => Boolean(x)), today); if (!to) continue;
        await notify(agency.id, to, { event: 'referral.not_assigned', kind: 'warning', title: `A case has had no care manager for ${count(assignDays, 'day')} after its referral`, body: 'This is your agency’s own setting, not a plan deadline.', link: `/o/episode/${e.id}` });
        sent++;
      }
    }
    const stale = await query<{ id: string; owner_id: string; tags: string[] | null }>(
      `update o_referral set status_reminded_at = $3 where agency_id = $1 and deleted_at is null and status <> all($2::text[]) and status_reminded_at is null and owner_id is not null
          and coalesce(direction, 'in') <> 'out' and coalesce(status_date, agency_day($1, received_at)) <= agency_day($1, $3::timestamptz) - $4::int returning id, owner_id, sensitive_tags as tags`,
      [agency.id, CLOSED, now(), staleDays]);
    for (const r of stale) for (const to of await whoMayHear(agency.id, r.tags, [r.owner_id], today)) {
      await notify(agency.id, to, { event: 'referral.status_stale', kind: 'warning', title: `A referral has had the same status for ${count(staleDays, 'day')}`, body: 'Open it and update the status.', link: `/referrals/${r.id}` });
      sent++;
    }
    if (!hours) return;
    const late = await query<{ id: string; backup_owner_id: string | null; owner_id: string | null; tags: string[] | null }>(
      `update o_referral set escalated_at = $3 where agency_id = $1 and deleted_at is null and status <> all($2::text[]) and opened_at is null and escalated_at is null
          and coalesce(direction, 'in') <> 'out' and received_at < $3::timestamptz - ($4 || ' hours')::interval returning id, backup_owner_id, owner_id, sensitive_tags as tags`,
      [agency.id, CLOSED, now(), String(hours)]);
    if (!late.length) return;
    const supervisors = await holdersOf(agency.id, 'supervisor');
    for (const r of late) {
      // The roles the referral's program names come before the agency's supervisors.
      const own = await query<{ user_id: string }>(`select m.user_id from o_referral f join o_program p on p.agency_id = f.agency_id and p.id = f.program_id join membership m on m.agency_id = f.agency_id and m.status = 'active' and p.supervisor_role_ids ? m.role_id::text where f.agency_id = $1 and f.id = $2`, [agency.id, r.id]);
      const people = new Set([r.backup_owner_id, ...(own.length ? own : supervisors).map((s) => s.user_id)].filter((x): x is string => Boolean(x)));
      for (const userId of await whoMayHear(agency.id, r.tags, [...people], today)) {
        await notify(agency.id, userId, { event: 'referral.not_opened', kind: 'warning', title: `A referral has not been opened in ${count(hours, 'hour')}`, body: 'Open the referral inbox to see it.', link: r.tags ? `/referrals/${r.id}` : `/referrals?view=late` });
        sent++;
      }
    }
  });
  return sent;
}

// "Different person" is remembered, so the pair is not offered again; "not sure" keeps both and asks a supervisor to decide (MEMB-108, 109).
defineAction({
  name: 'answer_referral_match', title: 'Answer a possible match on a referral', effect: 'change', permission: ['referral.edit'],
  description: 'Records that a member offered as a match is a different person, or that you are not sure and a supervisor should decide.',
  input: z.object({ referral_id: z.uuid().describe('The referral.'), member_id: z.uuid().describe('The member offered as a match.'), answer: z.enum(['different', 'not_sure']).describe('Your answer.') }),
  run: async (ctx, i) => {
    const r = await referralFor(ctx, i.referral_id);
    if (i.answer === 'different') {
      if (!mayDecideMatch(ctx) && (await memberMatches(ctx, r)).some((m) => m.id === i.member_id && m.strong)) throw new HttpError(409, 'uncertain_match', 'This match is close, so a supervisor decides. Ask a supervisor instead.');
      const ids = [...new Set([...(Array.isArray(r.not_same_ids) ? (r.not_same_ids as string[]) : []), i.member_id])];
      await updateRecord(ctx, 'referral', r.id, { not_same_ids: ids }, { system: true, reason: 'Marked as a different person' });
      return { answered: i.answer };
    }
    const boss = (await supervisorsOn(ctx.agency.id, ctx.user.id, agencyToday(ctx)))[0]?.supervisor_id ?? null;
    // The program of the referral may name who confirms identity; otherwise a supervisor does.
    const [named] = r.program_id ? await query<{ roles: string[] | null }>(`select steward_role_ids as roles from o_program where agency_id = $1 and id = $2`, [ctx.agency.id, r.program_id]) : [];
    const steward = named?.roles?.length ? (await holdersOf(ctx.agency.id, { ids: named.roles }))[0] : undefined;
    const deciders = await holdersOf(ctx.agency.id, ['supervisor', 'agency_admin']); const supervisor = deciders.find((p) => p.user_id === boss) ?? deciders[0];
    if ((await query(`select 1 from o_task where agency_id = $1 and referral_id = $2 and source_key like $3 and status not in ('done', 'cancelled') and deleted_at is null`, [ctx.agency.id, r.id, `referral:${r.id}:match:%`])).length) return { answered: i.answer };
    await createRecord(ctx, 'task', { subject: `Check whether referral ${String(r.number)} matches an existing member`, type: 'follow_up', status: 'open', priority: 'normal', assignee_id: steward?.user_id ?? supervisor?.user_id ?? ctx.user.id, referral_id: r.id, due_date: addDays(agencyToday(ctx), 3), source: 'person', source_key: `referral:${r.id}:match:${i.member_id}` }, { system: true });
    return { answered: i.answer };
  },
});

// A program that is full keeps a referral waiting, highest priority first, then longest waiting (MEMB-152).
defineAction({
  name: 'set_referral_waitlist', title: 'Put a referral on the waitlist or take it off', effect: 'change', permission: ['referral.edit'],
  description: 'A higher priority is served first. Taking it off says why.',
  input: z.object({
    referral_id: z.uuid('Referral is required.').describe('The referral.'),
    priority: z.number().int().min(1).max(100).nullable().describe('1 to 100 to put it on the waitlist, higher first. Empty takes it off.'),
    reason: z.string().trim().min(1, 'Say why.').max(500).describe('Why.'),
  }),
  run: async (ctx, i) => {
    const r = await referralFor(ctx, i.referral_id);
    if (!isOpen(r.status)) throw badRequest('This referral is already decided.');
    const on = i.priority !== null;
    if (!on && r.status !== 'waitlisted') throw badRequest('This referral is not on the waitlist.');
    if (on) await assertKeepsWaitlist(ctx, r.program_id);
    await updateRecord(ctx, 'referral', i.referral_id, { status: on ? 'waitlisted' : 'in_review', waitlist_priority: i.priority, waitlisted_on: on ? r.waitlisted_on ?? agencyToday(ctx) : null }, { system: true, reason: i.reason });
    return { waitlisted: on };
  },
});

/** Where each waiting referral stands in its program's line, from 1. */
export async function waitlistPositions(agencyId: string): Promise<Map<string, number>> {
  const rows = await query<{ id: string; place: string }>(
    `select id, row_number() over (partition by program_id order by waitlist_priority desc nulls last, waitlisted_on, received_at) as place
       from o_referral where agency_id = $1 and deleted_at is null and status = 'waitlisted'`, [agencyId]);
  return new Map(rows.map((r) => [r.id, Number(r.place)]));
}
