// Emergency access: a staff member opens the record of one member outside their caseload for 24 hours, with a reason.
// Their supervisor and the privacy officer are told at once, and a supervisor reviews each use within one business day.
// Precedent: Epic Break-the-Glass. Rule: 45 CFR 164.312(a)(2)(ii). It never opens restricted records the role may not see.
import { matchKey } from '../../db/tags.js';
import { reachOf } from '../../platform/staff-roles.js';
import { z } from 'zod';
import { query } from '../../db/client.js';
import { agencyToday } from '../../lib/agency-date.js';
import { now } from '../../lib/clock.js';
import type { Ctx } from '../../lib/context.js';
import { conflict, forbidden, notFound } from '../../lib/errors.js';
import { defineAction, fieldError } from '../../platform/actions.js';
import { audit } from '../../platform/audit.js';
import { createRecord, picklistOptions, visibleIds } from '../../platform/engine.js';
import { registerDdl } from '../../platform/ddl.js';
import { nextBusinessDay } from '../foster/placements.js';
import { closeTask, createTask, notify, supervisorOf } from '../clinical/common.js';
import { officerFor } from '../compliance/settings.js';
import { systemCtxFor } from '../workflow/store.js';

export const EMERGENCY_HOURS = 24;
// Roles made before this module get the permission once. An agency that takes it away later keeps its choice.
registerDdl(`with todo as (insert into startup_step (key, agency_id) select 'emergency_access', id from agency on conflict do nothing returning agency_id)
  update role set permissions = array_append(permissions, 'phi.break_glass') where agency_id in (select agency_id from todo) and system and key in ('care_manager', 'clinician') and not 'phi.break_glass' = any(permissions)`);

interface Row { id: string; member_id: string; user_id: string; reason: string; details: string | null; started_at: Date; expires_at: Date; ended_at: Date | null; review_due: string | null; reviewed_by: string | null; reviewed_at: Date | null; outcome: string | null; review_note: string | null }
/** Audit entries on the member's record. */
const OPENED = `a.object = 'member' and a.record_id = e.member_id::text and a.action <> 'emergency_access'`;
/** People who see every member review the uses. */
const reviews = (ctx: Ctx) => ctx.can('phi.break_glass') && reachOf(ctx, 'member') === 'all';
const mayStart = (ctx: Ctx) => { if (reachOf(ctx, 'member') === 'all') throw conflict('Your role already opens every member.'); };
const log = (ctx: Ctx, memberId: string, action: string, summary: string, reason?: string) => audit({ agencyId: ctx.agency.id, userId: ctx.user.id, userName: ctx.user.name, action, object: 'member', recordId: memberId, summary, reason, ip: ctx.ip, userAgent: ctx.userAgent });

defineAction({
  name: 'find_emergency_member', title: 'Find a member for emergency access', effect: 'read', permission: ['phi.break_glass'],
  description: 'Finds one member outside your caseload by exact details: Medi-Cal number or member number, or last name with date of birth. Every search is logged.',
  input: z.object({
    number: z.string().trim().max(40).optional().describe('Medi-Cal number (CIN) or member number, exact.'), last_name: z.string().trim().max(80).optional().describe('Last name, exact. Needs the date of birth.'), date_of_birth: z.iso.date().optional().describe('Date of birth. Needs the last name.'),
  }),
  run: async (ctx, i) => {
    mayStart(ctx);
    if (!i.number && !i.last_name) throw fieldError('last_name', 'Last name is required.');
    if (!i.number && !i.date_of_birth) throw fieldError('date_of_birth', 'Date of birth is required.');
    const rows = await query<{ id: string; number: string; name: string; date_of_birth: string }>(
      `select id, number, concat_ws(' ', first_name, last_name) as name, date_of_birth::text from o_member where agency_id = $1 and deleted_at is null and ${i.number ? '(cin__match = $3 or upper(number) = upper($2))' : 'lower(last_name) = lower($2) and date_of_birth = $3::date'} limit 5`,
      i.number ? [ctx.agency.id, i.number, matchKey(ctx.agency.id, 'cin', i.number)] : [ctx.agency.id, i.last_name, i.date_of_birth]);
    await audit({ agencyId: ctx.agency.id, userId: ctx.user.id, userName: ctx.user.name, action: 'search', object: 'member', summary: `Searched for emergency access (${rows.length} found)`, ip: ctx.ip, userAgent: ctx.userAgent });
    const open = await visibleIds(ctx, 'member', rows.map((r) => r.id));
    return { members: rows.map((r) => ({ ...r, already_open: open.has(r.id) })) };
  },
});

defineAction({
  name: 'start_emergency_access', title: 'Open a record in an emergency', effect: 'change', permission: ['phi.break_glass'],
  description: `Opens one member’s record for ${EMERGENCY_HOURS} hours to a staff member who is not on the care team. Their supervisor and the privacy officer are told at once. Restricted records stay closed.`,
  input: z.object({ member_id: z.uuid('Member is required.').describe('The member, from find_emergency_member.'), reason: z.string().min(1, 'Reason is required.').describe('A value of the picklist emergency_access_reason.'), details: z.string().trim().min(10, 'Describe the need in at least 10 characters.').max(1000).describe('What is happening and why the record is needed now.') }),
  run: async (ctx, i) => {
    mayStart(ctx);
    const reasons = await picklistOptions(ctx.agency.id, 'emergency_access_reason');
    const reason = reasons.find((o) => o.value === i.reason && o.active !== false); if (!reason) throw fieldError('reason', 'Choose a reason from the list.');
    if (!(await query(`select 1 from o_member where id = $1 and agency_id = $2 and deleted_at is null`, [i.member_id, ctx.agency.id])).length) throw notFound('Member');
    if ((await visibleIds(ctx, 'member', [i.member_id])).has(i.member_id)) throw conflict('You can already open this member.');
    const at = now(); const expires = new Date(at.getTime() + EMERGENCY_HOURS * 3_600_000);
    const due = await nextBusinessDay(ctx);
    const [row] = await query<Row>(`insert into emergency_access (agency_id, member_id, user_id, reason, details, started_at, expires_at, review_due) values ($1,$2,$3,$4,$5,$6,$7,$8) returning *`, [ctx.agency.id, i.member_id, ctx.user.id, i.reason, i.details, at, expires, due]);
    await log(ctx, i.member_id, 'emergency_access', `Emergency access started: ${reason.label}`, i.details);
    const system = await systemCtxFor(ctx.agency); const link = '/compliance?tab=emergency-access';
    const officer = await officerFor(ctx.agency.id, [ctx.user.id]); const reviewer = (await supervisorOf(system, ctx.user.id)) ?? officer;
    if (reviewer) await createTask(system, { subject: `Review emergency access by ${ctx.user.name}`, short: 'Review the emergency access', about: ctx.user.name, assignee_id: reviewer, due_date: due, source: 'Compliance', source_key: `emergency_access:${row!.id}:review`, priority: 'high' });
    for (const to of new Set([reviewer, officer])) if (to) await notify(system, to, `${ctx.user.name} used emergency access`, 'Open it to see the reason and what was opened.', link);
    return { access: row };
  },
});

defineAction({
  name: 'end_emergency_access', title: 'End emergency access', effect: 'change', permission: ['phi.break_glass'], description: 'Closes an emergency access before its 24 hours are over. A person ends their own; a reviewer can end anyone’s.',
  input: z.object({ access_id: z.uuid('Emergency access is required.').describe('The emergency access.') }),
  run: async (ctx, i) => {
    const row = await one(ctx, i.access_id);
    if (row.user_id !== ctx.user.id && !reviews(ctx)) throw forbidden();
    const [ended] = await query<Row>(`update emergency_access set ended_at = $2 where id = $1 and ended_at is null and expires_at > $2 returning *`, [row.id, now()]);
    if (!ended) throw conflict('This emergency access has already ended.');
    await log(ctx, row.member_id, 'emergency_access', 'Emergency access ended');
    return { access: ended };
  },
});
async function one(ctx: Ctx, id: string): Promise<Row> {
  const [row] = await query<Row>(`select * from emergency_access where id = $1 and agency_id = $2`, [id, ctx.agency.id]);
  if (!row) throw notFound('Emergency access'); return row;
}

defineAction({
  name: 'list_emergency_access', title: 'List emergency access', effect: 'read', permission: ['phi.break_glass'], description: 'Uses of emergency access, newest first, with what was opened. A reviewer sees every use; others see their own.',
  input: z.object({ status: z.enum(['open', 'to_review', 'reviewed', 'all']).default('all').describe('open: still running. to_review: waiting for review. reviewed: decided.'), member_id: z.uuid().optional().describe('Only this member.') }),
  run: async (ctx, i) => {
    const params: unknown[] = [ctx.agency.id, now()]; let where = '';
    if (!reviews(ctx)) { params.push(ctx.user.id); where += ` and e.user_id = $${params.length}`; }
    if (i.member_id) { params.push(i.member_id); where += ` and e.member_id = $${params.length}`; }
    if (i.status === 'open') where += ' and e.ended_at is null and e.expires_at > $2';
    if (i.status === 'to_review') where += ' and e.reviewed_at is null'; if (i.status === 'reviewed') where += ' and e.reviewed_at is not null';
    return { can_review: reviews(ctx), uses: await query(
      `select e.*, e.review_due::text, concat_ws(' ', m.first_name, m.last_name) as member_name, u.name as user_name, r.name as reviewed_by_name, (e.ended_at is null and e.expires_at > $2) as open,
              (select count(*)::int from audit_log a where a.agency_id = e.agency_id and a.user_id = e.user_id and a.at between e.started_at and coalesce(e.ended_at, e.expires_at) and ${OPENED}) as opened
         from emergency_access e join o_member m on m.id = e.member_id left join "user" u on u.id = e.user_id left join "user" r on r.id = e.reviewed_by where e.agency_id = $1 ${where} order by e.started_at desc limit 300`, params) };
  },
});

defineAction({
  name: 'review_emergency_access', title: 'Review emergency access', effect: 'change', permission: ['phi.break_glass'],
  description: 'Records whether a use was appropriate. add_to_team also puts the person on the member’s care team, so that they keep access. Nobody reviews their own use.',
  input: z.object({ access_id: z.uuid('Emergency access is required.').describe('The emergency access.'), outcome: z.enum(['appropriate', 'add_to_team', 'not_appropriate'], { error: 'Decision is required.' }).describe('The decision.'), team_role: z.string().optional().describe('With add_to_team: a value of the picklist care_team_role.'), note: z.string().trim().max(1000).optional().describe('Required when it was not appropriate.') }),
  run: async (ctx, i) => {
    const row = await one(ctx, i.access_id);
    if (!reviews(ctx)) throw forbidden('Your role cannot review emergency access.');
    if (row.user_id === ctx.user.id) throw forbidden('Another person must review your own access.');
    if (row.reviewed_at) throw conflict('This use has been reviewed.');
    if (i.outcome === 'not_appropriate' && !i.note) throw fieldError('note', 'Reason is required.');
    if (i.outcome === 'add_to_team') {
      if (!(await picklistOptions(ctx.agency.id, 'care_team_role')).some((o) => o.value === i.team_role)) throw fieldError('team_role', 'Care team role is required.');
      const [person] = await query<{ name: string }>(`select name from "user" where id = $1`, [row.user_id]);
      await createRecord(ctx, 'care_team_member', { member_id: row.member_id, user_id: row.user_id, name: person?.name ?? 'Staff', kind: 'internal', role: i.team_role, sharing_basis: 'treatment', active: true, start_date: agencyToday(ctx) }, { system: true });
    }
    const [saved] = await query<Row>(`update emergency_access set reviewed_by = $2, reviewed_at = $3, outcome = $4, review_note = $5, ended_at = case when $4 = 'not_appropriate' and ended_at is null and expires_at > $3 then $3 else ended_at end where id = $1 returning *`, [row.id, ctx.user.id, now(), i.outcome, i.note ?? null]);
    await closeTask(ctx, `emergency_access:${row.id}:review`);
    await log(ctx, row.member_id, 'emergency_access', `Emergency access reviewed: ${{ appropriate: 'appropriate', add_to_team: 'added to the care team', not_appropriate: 'not appropriate' }[i.outcome]}`, i.note);
    return { access: saved };
  },
});
