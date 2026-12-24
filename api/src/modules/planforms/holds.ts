// Holds on a plan form. When the product finds facts that disagree, a fact it cannot do without, or a plan it has not
// verified, it holds that one form: it says exactly what is waiting and what will clear it, and makes a task for a
// named person. A hold never stops notes, tasks, outreach or any other form. Only a person clears a hold, saying how
// the cause was resolved; no rule, schedule or automatic step can.
import { audit } from '../../platform/audit.js';
import { query } from '../../db/client.js';
import { now } from '../../lib/clock.js';
import { addDays, agencyToday } from '../../lib/agency-date.js';
import type { Ctx } from '../../lib/context.js';
import { badRequest, conflict, notFound, logFailure } from '../../lib/errors.js';
import { registerDdl } from '../../platform/ddl.js';
import type { RecordRow } from '../../platform/types.js';
import { closeTask, createTask } from '../clinical/common.js';
import { noAgreement, refusal, type Subject } from './facts.js';
import type { RuleFinding } from './form-rules.js';
import type { FormDef } from './maps.js';

registerDdl(
  `create table if not exists form_hold (
     id uuid primary key default gen_random_uuid(), agency_id uuid not null, plan_form_id uuid not null, episode_id uuid, member_id uuid, form_title text not null,
     code text not null, reason text not null, clears_when text not null, owner_id text, task_id uuid, opened_at timestamptz not null, opened_by text,
     cleared_at timestamptz, cleared_by text, cleared_by_name text, cleared_how text)`,
  `create index if not exists form_hold_form_idx on form_hold (plan_form_id)`,
  `create index if not exists form_hold_episode_idx on form_hold (agency_id, episode_id)`,
);

export interface HoldReason { code: 'conflicting_facts' | 'unknown_age' | 'unverified_plan' | 'missing_fact' | 'form_rule'; reason: string; clears: string }
export interface HoldRow {
  id: string; agency_id: string; plan_form_id: string; episode_id: string | null; member_id: string | null; form_title: string; code: string; reason: string; clears_when: string; owner_id: string | null; task_id: string | null;
  opened_at: Date; opened_by: string | null; cleared_at: Date | null; cleared_by: string | null; cleared_by_name: string | null; cleared_how: string | null;
}

/** Why this form cannot go forward right now, each in plain words with what is waiting and what will clear it. */
export function holdReasons(subject: Subject, form: FormDef, conflicts: Array<{ label: string; message: string }>, rules: RuleFinding[] = []): HoldReason[] {
  const out: HoldReason[] = [];
  for (const r of rules) if (r.level === 'hold') out.push({ code: 'form_rule', reason: r.message, clears: 'Correct it on the form.' });
  if (conflicts.length) out.push({ code: 'conflicting_facts', reason: `Records disagree about: ${conflicts.map((c) => c.label || c.message).join(', ')}.`, clears: 'Correct the wrong record so they match.' });
  const no = refusal(subject, form);
  if (no && subject.age === null && form.age) out.push({ code: 'unknown_age', reason: 'The date of birth is not recorded, so the adult and child forms cannot be told apart.', clears: 'Record the member’s date of birth.' });
  else if (no) out.push({ code: 'missing_fact', reason: no, clears: 'Record what is missing on the case, then come back to this form.' });
  const agreed = noAgreement(subject, form); if (agreed && !no) out.push({ code: 'missing_fact', reason: agreed, clears: 'Record the member’s answer on the referral.' });
  if (subject.member && !subject.identity.ok) out.push({ code: 'unverified_plan', reason: `Coverage with this plan is not verified: ${subject.identity.why}`, clears: 'Run an eligibility check that shows active coverage with this plan, or confirm the member’s identity on the referral.' });
  return out;
}

export const openHolds = (formId: string) => query<HoldRow>(`select * from form_hold where plan_form_id = $1 and cleared_at is null order by opened_at`, [formId]);

/** A hold left this long goes to the backup and then the supervisor, like any late task (ELIG-091). */
async function agingDate(ctx: Ctx): Promise<string> {
  const [a] = await query<{ days: string | null }>(`select settings #>> '{eligibility,agingDays}' as days from agency where id = $1`, [ctx.agency.id]);
  return addDays(agencyToday(ctx), Number(a?.days) >= 1 ? Number(a?.days) : 3);
}

/** Opens a hold, with its task, for each reason that has none yet. It never clears one: that is a person's step. */
export async function syncHolds(ctx: Ctx, record: RecordRow, form: FormDef, subject: Subject, reasons: HoldReason[]): Promise<HoldRow[]> {
  const open = await openHolds(String(record.id));
  for (const r of reasons) {
    if (open.some((h) => h.code === r.code)) continue;
    const owner = String(subject.episode?.care_manager_id ?? record.created_by ?? ctx.user.id);
    const task = await createTask(ctx, {
      subject: `Form on hold: ${form.title}`.slice(0, 200), lines: [['Why it’s on hold', r.reason], ['To clear it', r.clears], 'Only this form is on hold. Other work continues.'],
      assignee_id: owner, due_date: await agingDate(ctx), member_id: subject.member ? String(subject.member.id) : null, episode_id: subject.episode ? String(subject.episode.id) : null, type: 'follow_up', priority: 'high', source: 'Form hold', source_key: `form_hold:${String(record.id)}:${r.code}`,
    }).catch(logFailure('Task for a form hold'));
    if (r.code === 'unverified_plan') {
      // Billing decides about the billing line in billing; nothing is released from the hold's own task (TASK-200).
      const [biller] = await query<{ user_id: string }>(`select s.user_id from membership s join role o on o.id = s.role_id where s.agency_id = $1 and s.status = 'active' and o.key = 'billing_specialist' order by s.user_id limit 1`, [ctx.agency.id]);
      if (biller) await createTask(ctx, {
        subject: `Check billing: coverage not verified for ${form.title}`.slice(0, 200), description: r.reason, assignee_id: biller.user_id, member_id: subject.member ? String(subject.member.id) : null,
        episode_id: subject.episode ? String(subject.episode.id) : null, type: 'follow_up', source: 'Form hold', source_key: `form_hold_billing:${String(record.id)}`,
      }).catch(logFailure('Billing follow-up for a form hold'));
    }
    const [row] = await query<HoldRow>(
      `insert into form_hold (agency_id, plan_form_id, episode_id, member_id, form_title, code, reason, clears_when, owner_id, task_id, opened_at, opened_by) values ($1,$2,$3,$4,$5,$6,$7,$8,$9,$10,$11,$12) returning *`,
      [ctx.agency.id, record.id, subject.episode?.id ?? record.episode_id ?? null, subject.member?.id ?? record.member_id ?? null, form.title, r.code, r.reason, r.clears, owner, task?.id ?? null, now(), ctx.user.id]);
    await audit({ agencyId: ctx.agency.id, userId: ctx.user.id, userName: ctx.user.name, action: 'activity', object: 'plan_form', recordId: String(record.id), recordLabel: '', summary: `Hold opened: ${r.reason}` });
    open.push(row!);
  }
  return open;
}

/** A person clears a hold, saying how the cause was resolved. Refused while the cause is still there. */
export async function clearHold(ctx: Ctx, holdId: string, how: string, stillThere: (hold: HoldRow) => Promise<boolean>): Promise<HoldRow> {
  const [hold] = await query<HoldRow>(`select * from form_hold where id = $1 and agency_id = $2`, [holdId, ctx.agency.id]);
  if (!hold) throw notFound('Hold');
  if (hold.cleared_at) return hold;
  const text = how.trim().slice(0, 1000);
  if (!text) throw badRequest('Resolution is required.');
  if (await stillThere(hold)) throw conflict(`The cause isn’t resolved: ${hold.reason} ${hold.clears_when}`);
  const [done] = await query<HoldRow>(`update form_hold set cleared_at = $2, cleared_by = $3, cleared_by_name = $4, cleared_how = $5 where id = $1 and cleared_at is null returning *`, [hold.id, now(), ctx.user.id, ctx.user.name, text]);
  await audit({ agencyId: ctx.agency.id, userId: ctx.user.id, userName: ctx.user.name, action: 'activity', object: 'plan_form', recordId: String(hold.plan_form_id), recordLabel: '', summary: `Hold cleared: ${text}` });
  await closeTask(ctx, `form_hold:${hold.plan_form_id}:${hold.code}`).catch(logFailure('Closing the task of a form hold'));
  return done ?? hold;
}

/** A case's holds, open first, with reason, owner, age and how each was cleared. */
export async function holdsForEpisode(agencyId: string, episodeId: string) {
  const rows = await query<HoldRow & { owner_name: string | null }>(
    `select h.*, u.name as owner_name from form_hold h left join "user" u on u.id = h.owner_id where h.agency_id = $1 and h.episode_id = $2 order by (h.cleared_at is null) desc, h.opened_at desc limit 200`, [agencyId, episodeId]);
  const at = now().getTime();
  return rows.map((h) => ({
    id: h.id, formId: h.plan_form_id, formTitle: h.form_title, code: h.code, reason: h.reason, clearsWhen: h.clears_when, owner: h.owner_name, openedAt: h.opened_at, days: Math.floor(((h.cleared_at?.getTime() ?? at) - h.opened_at.getTime()) / 86_400_000),
    cleared: h.cleared_at ? { at: h.cleared_at, by: h.cleared_by_name, how: h.cleared_how } : null,
  }));
}
