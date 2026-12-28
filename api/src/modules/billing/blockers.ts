// What keeps charges from being billed, one entry per problem: a provider whose enrollment with a payer is not active, a case without an authorization, a contract that is not finished. A problem has one owner
// and at most one task, and says how many charges and how much money wait for it, wherever it is shown: Billing home, payer enrollment, the member's case, a person's fixes and their tasks. The checks write one
// line per charge and code (billing_fix); this file says which lines are the same problem. Precedent: the hold buckets of athenahealth's claim worklists, where one fix releases every claim that waits for it.
import { calledNameSql } from '../../platform/member-name.js';
import { taskLines, type Line } from '../../platform/task-lines.js';
import { authorizationToLink } from '../casework/auth-use.js';
import { query } from '../../db/client.js';
import { agencyToday } from '../../lib/agency-date.js';
import type { Ctx } from '../../lib/context.js';
import { count } from '../../lib/words.js';
import { registerDdl } from '../../platform/ddl.js';
import { updateRecord } from '../../platform/engine.js';
import { closeTask, createTask } from '../clinical/common.js';
import { REFERRAL_STEP } from '../tasks/same-work.js';

registerDdl(
  `create table if not exists billing_fix (
     agency_id uuid not null, line_id uuid not null, code text not null, owner_id text, message text not null, line_number text, member_id uuid,
     created_at timestamptz not null default now(), primary key (line_id, code))`,
  `create index if not exists billing_fix_owner on billing_fix (agency_id, owner_id)`,
  `alter table billing_fix add column if not exists problem text`,
  `create index if not exists billing_fix_problem on billing_fix (agency_id, problem)`,
);

export type BlockerKind = 'authorization' | 'enrollment' | 'contract' | 'charge';
const CONTRACT = ['terms_not_confirmed', 'rate_not_set', 'no_contract', 'unit_rule_missing', 'no_filing_rule', 'no_npi_rule', 'billing_provider_not_in_effect'];
/** An authorization that has to be asked for or renewed, one that only has to be linked, and one the plan is deciding. */
const TO_GET = ['no_authorization', 'outside_authorization_dates', 'authorization_units_used_up'], TO_LINK = 'authorization_to_link', WITH_PLAN = 'pending_authorization';

/** Which problem a check found. What belongs to one charge alone is a problem of its own. */
export function problemOf(line: Record<string, unknown>, code: string): string {
  if (code === 'provider_not_enrolled' && line.rendering_user_id && line.payer_id) return `enrollment:${line.rendering_user_id}:${line.payer_id}`;
  if ([...TO_GET, TO_LINK, WITH_PLAN].includes(code) && line.member_id && line.payer_id) return `authorization:${line.episode_id ?? line.member_id}:${line.payer_id}`;
  if (CONTRACT.includes(code)) return line.contract_id ? `contract:${line.contract_id}` : `contract:none:${line.payer_id ?? 'none'}`;
  return `charge:${line.id}`;
}

/** Only charges that are on hold now: a line stays behind when its charge was voided, billed or deleted without another check. */
const FROM = `billing_fix f join o_service_line l on l.id = f.line_id and l.deleted_at is null and l.status = 'held'`;

export interface Blocker { key: string; kind: BlockerKind; title: string; charges: number; amount: number; oldest: string; owner_id: string | null; owner: string | null; member_id: string | null; episode_id: string | null; payer_id: string | null; payer: string | null; user_id: string | null; person: string | null; contract_id: string | null; codes: string[]; /** Nothing to do here: the plan is deciding. */ waits: boolean; /** The authorization on which the held services can be linked now. */ link_to: string | null }
export interface BlockerFilter { keys?: string[]; memberId?: string; userId?: string; ownerId?: string; kind?: BlockerKind }

/** The problems that hold charges, the one with most money first. Who may see money and names is the caller's to decide. */
export async function blockers(ctx: Ctx, filter: BlockerFilter = {}): Promise<Blocker[]> {
  const rows = await query<Omit<Blocker, 'kind' | 'title' | 'waits' | 'link_to'> & { contract: string | null; message: string }>(
    `select f.problem as key, count(distinct l.id)::int as charges, (select sum(x.charge) from o_service_line x where x.id = any(array_agg(distinct l.id)))::float as amount, to_char(min(l.service_date), 'YYYY-MM-DD') as oldest, (array_agg(f.owner_id order by f.created_at) filter (where f.owner_id is not null))[1] as owner_id,
            (array_agg(l.member_id))[1] as member_id, (array_agg(l.episode_id))[1] as episode_id, (array_agg(l.payer_id))[1] as payer_id, (array_agg(l.rendering_user_id))[1] as user_id, (array_agg(l.contract_id))[1] as contract_id,
            array_agg(distinct f.code) as codes, (array_agg(f.message order by f.created_at))[1] as message,
            (select u.name from "user" u where u.id = (array_agg(f.owner_id order by f.created_at) filter (where f.owner_id is not null))[1]) as owner,
            (select coalesce(p.short_name, p.name) from o_payer p where p.id = (array_agg(l.payer_id))[1]) as payer, (select u.name from "user" u where u.id = (array_agg(l.rendering_user_id))[1]) as person,
            (select c.name from o_payer_contract c where c.id = (array_agg(l.contract_id))[1]) as contract
       from ${FROM}
      where f.agency_id = $1 and f.problem is not null and ($2::text[] is null or f.problem = any($2::text[])) and ($3::uuid is null or l.member_id = $3::uuid) and ($4::text is null or (f.problem like 'enrollment:%' and l.rendering_user_id = $4)) and ($5::text is null or f.owner_id = $5) and ($6::text is null or split_part(f.problem, ':', 1) = $6)
      group by f.problem order by 3 desc nulls last, 1`, [ctx.agency.id, filter.keys ?? null, filter.memberId ?? null, filter.userId ?? null, filter.ownerId ?? null, filter.kind ?? null]);
  return Promise.all(rows.map(async ({ contract, message, ...r }) => {
    const kind = r.key.split(':')[0] as BlockerKind; const { payer, person } = r; const plan = payer ?? 'the payer'; const ask = r.codes.some((c) => TO_GET.includes(c));
    const title = kind === 'authorization' ? (ask ? `Get an authorization from ${plan}` : r.codes.includes(TO_LINK) ? `Link services to the authorization from ${plan}` : `${plan} is deciding on the authorization`)
      : kind === 'enrollment' ? `Complete ${person ?? 'the provider'}’s enrollment with ${plan}` : kind === 'contract' ? `Finish the payer contract setup for ${contract ?? plan}` : message;
    return { ...r, amount: r.amount ?? 0, kind, title, waits: kind === 'authorization' && !ask && !r.codes.includes(TO_LINK),
      link_to: kind === 'authorization' && !ask && r.codes.includes(TO_LINK) && r.member_id && r.payer_id ? await authorizationToLink(ctx, r.member_id, r.payer_id) : null };
  }));
}
export const held = (n: number): string => `${count(n, 'charge')} on hold`;

const taskKey = (key: string): string => (key.startsWith('contract:') ? `payer_${key}:setup` : `blocker:${key}`);
type Asked = { id: string; subject: string; source_key: string };
/** Work that already asks for the same thing: the step of the workflow, the request after a first service, the one of a streamlined period or a new plan, the renewal, and the follow-up of an enrollment. It then says what waits for it, and the problem gets no second task. */
async function askedElsewhere(ctx: Ctx, b: Pick<Blocker, 'kind' | 'member_id' | 'episode_id' | 'user_id' | 'payer_id'>): Promise<Asked | null> {
  const open = `select t.id, t.subject, t.source_key from o_task t`; const live = `t.agency_id = $1 and t.deleted_at is null and t.status not in ('done', 'cancelled')`;
  if (b.kind === 'authorization') return (await query<Asked>(`${open} where ${live} and t.member_id = $2 and (t.episode_id is null or $3::uuid is null or t.episode_id = $3::uuid) and (t.source_key like 'authorization:%:request' or t.source_key like 'authorization:%:renew' or t.source_key like 'coverage_change:%:authorization' or exists (select 1 from wf_step s where s.agency_id = t.agency_id and s.task_id = t.id and (s.work in ('authorization_request', 'authorization_renewal') or s.step_key = $4))) order by t.due_date nulls last, t.created_at limit 1`, [ctx.agency.id, b.member_id, b.episode_id, REFERRAL_STEP]))[0] ?? null;
  if (b.kind === 'enrollment') return (await query<Asked>(`${open} join o_payer_enrollment e on t.source_key = 'payer_enrollment:' || e.id where ${live} and e.user_id = $2 and e.payer_id = $3 order by t.created_at limit 1`, [ctx.agency.id, b.user_id, b.payer_id]))[0] ?? null;
  return null;
}
/** The open task that asks for what puts this problem right: its own, or the work that already asked for the same thing. */
export async function taskOf(ctx: Ctx, b: Blocker): Promise<string | null> {
  const [own] = await query<{ id: string }>(`select id from o_task where agency_id = $1 and source_key = $2 and deleted_at is null and status not in ('done', 'cancelled') limit 1`, [ctx.agency.id, taskKey(b.key)]);
  return own?.id ?? (await askedElsewhere(ctx, b))?.id ?? null;
}
const WAITING = /: \d[\d,]* charges? on hold$/;
const says = async (ctx: Ctx, task: Asked | { id: string; subject: string }, words: string, lines?: Line[]): Promise<void> => { const subject = words.slice(0, 250); if (task.subject !== subject) await updateRecord(ctx, 'task', task.id, { subject, ...(lines ? { description_rich: taskLines(lines) } : {}) }, { system: true, quiet: true, reason: 'The number of charges on hold changed' }); };
/** The key of such a problem holds the case, or the member when the charge stands on no case. */
const memberOfCase = async (ctx: Ctx, id: string): Promise<string> => (await query<{ member_id: string }>(`select member_id from o_episode where agency_id = $1 and id = $2`, [ctx.agency.id, id]))[0]?.member_id ?? id;
/** Brings the one task of each problem in line with what still waits: made, counted again, or closed. What belongs to a single charge stands together in its owner's list of billing fixes (lines.ts). */
export async function syncBlockers(ctx: Ctx, keys: Iterable<string>): Promise<void> {
  const shared = [...new Set(keys)].filter((k) => !k.startsWith('charge:')); if (!shared.length) return;
  const found = new Map((await blockers(ctx, { keys: shared })).map((b) => [b.key, b]));
  for (const key of shared) {
    const b = found.get(key); const [open] = await query<{ id: string; subject: string }>(`select id, subject from o_task where agency_id = $1 and source_key = $2 and deleted_at is null and status not in ('done', 'cancelled') limit 1`, [ctx.agency.id, taskKey(key)]);
    if (!b || b.waits) {
      if (open) await closeTask(ctx, taskKey(key));
      // Nothing waits any more: the task that said so for this problem loses the words.
      const [kind, episode] = key.split(':'); const other = kind === 'authorization' ? await askedElsewhere(ctx, { kind, member_id: await memberOfCase(ctx, episode!), episode_id: episode!, user_id: null, payer_id: null }) : null;
      if (other && WAITING.test(other.subject)) await says(ctx, other, other.subject.replace(WAITING, '')); continue;
    }
    const other = await askedElsewhere(ctx, b); if (other) { await says(ctx, other, `${other.subject.replace(WAITING, '')}: ${held(b.charges)}`); if (open) await closeTask(ctx, taskKey(key)); continue; }
    const subject = `${b.title}: ${held(b.charges)}`.slice(0, 250);
    // Linking is done on the authorization itself, so the task leads there.
    const lines: Line[] | undefined = b.link_to ? ['The charges are checked again when the services are linked.', { open: 'Link services to the authorization', to: `/o/authorization/${b.link_to}` }] : undefined;
    if (open) { await says(ctx, open, subject, lines); continue; }
    await createTask(ctx, { subject, assignee_id: b.owner_id, ...(b.kind === 'authorization' ? { member_id: b.member_id, episode_id: b.episode_id } : {}), due_date: agencyToday(ctx), priority: b.kind === 'authorization' ? 'normal' : 'high', type: 'to_do', source: 'Billing', source_key: taskKey(key),
      ...(lines ? { lines } : {}), description: b.kind === 'contract' ? 'The charges are checked again when the contract is saved in Billing setup > Payer contracts.' : 'The charges are checked again by themselves when it is recorded.' });
  }
}
/** Every problem of the agency: each day, for a task that was closed or made elsewhere meanwhile. */
export const syncAllBlockers = async (ctx: Ctx): Promise<void> => syncBlockers(ctx, (await blockers(ctx)).map((b) => b.key));
/** What a person has to put right: a problem shared by several charges is one line, with the first of them. */
export async function fixLines(ctx: Ctx, ownerId: string): Promise<Array<Record<string, unknown> & { problem: string; line_id: string; member_id: string | null; charges: number }>> {
  return query(
    `select * from (select distinct on (f.problem, case when f.problem like 'charge:%' then f.code end) f.problem, f.line_id, f.code, f.message, f.line_number, to_char(l.service_date, 'YYYY-MM-DD') as service_date, n.id as note_id, n.number as note_number, n.status as note_status, l.outreach_attempt_id as attempt_id,
            f.created_at as since, l.authorization_id, l.contract_id, l.coverage_id, l.episode_id, l.rendering_user_id, l.member_id, (select ${calledNameSql('m')} from o_member m where m.id = l.member_id) as member_name,
            (select count(distinct o.line_id)::int from billing_fix o join o_service_line x on x.id = o.line_id and x.deleted_at is null and x.status = 'held' where o.agency_id = $1 and o.problem = f.problem) as charges
       from ${FROM} left join o_note n on n.id = l.note_id and n.deleted_at is null
      where f.agency_id = $1 and f.owner_id = $2 and f.problem is not null order by f.problem, case when f.problem like 'charge:%' then f.code end, f.created_at) q order by q.since, q.service_date`, [ctx.agency.id, ownerId]);
}
