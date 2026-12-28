// How long an agency has been in onboarding and whom each day waited for: SupportSync, the agency, or somebody outside such as a health plan or the agency's lawyer. The open step that was due first
// holds a day. The history is written by the database whenever a step changes, whoever changes it. Precedents: Rocketlane's and GuideCX's time-to-live reports, and Zendesk's "waiting on requester" clock.
import { query } from '../../../db/client.js';
import { DEFAULT_ZONE, addDays, dayIn } from '../../../lib/agency-date.js';
import { now } from '../../../lib/clock.js';
import { count, usDay } from '../../../lib/words.js';
import { registerDdl } from '../../../platform/ddl.js';
import '../onboarding/projects.js';
import { isOpen, type TaskStatus } from '../onboarding/template.js';
import { OTHER_STEPS, type Party } from './setup-plan.js';

const others = OTHER_STEPS.map((k) => `'${k.replace(/[^a-z0-9_]/g, '')}'`).join(',');
registerDdl(
  `create table if not exists pc_step_wait (id uuid primary key default gen_random_uuid(), agency_id uuid not null references agency(id) on delete cascade, project_id uuid not null, task_id uuid, title text, party text not null, from_at timestamptz not null, to_at timestamptz)`,
  `create index if not exists pc_step_wait_project_idx on pc_step_wait (project_id, from_at)`,
  `create unique index if not exists pc_step_wait_open_idx on pc_step_wait (project_id) where to_at is null`,
  // Who holds the project from this moment. The moment is always given by the application, whose clock is corrected. Nothing is written while the same step holds it.
  `create or replace function pc_note_wait(project uuid, moment timestamptz) returns void language plpgsql as $f$
   declare p record; t record; w record; who text;
   begin
     if moment is null then return; end if;
     select id, agency_id, status into p from ob_project where id = project; if not found then return; end if;
     select x.id, x.title, case when x.key in (${others}) then 'other' when x.side = 'client' then 'agency' else 'supportsync' end as party into t from ob_task x
       where x.project_id = project and x.required and x.status in ('not_started', 'in_progress') order by x.due_on nulls last, x.stage_position, x.position limit 1;
     who := case when p.status = 'on_hold' then 'hold' when p.status = 'complete' or t.id is null then 'none' else t.party end;
     select * into w from pc_step_wait where project_id = project and to_at is null;
     if found then
       if w.party = who and (who in ('hold', 'none') or w.task_id = t.id) then return; end if;
       if w.from_at >= moment then update pc_step_wait set party = who, task_id = case when who in ('hold', 'none') then null else t.id end, title = case when who in ('hold', 'none') then null else t.title end where id = w.id; return; end if;
       update pc_step_wait set to_at = moment where id = w.id;
     elsif who = 'none' then return;
     end if;
     -- Two people may save a step at the same moment. The one who comes second leaves the line of the first: the clock must never stop somebody from saving a step.
     insert into pc_step_wait (agency_id, project_id, task_id, title, party, from_at) values (p.agency_id, project, case when who in ('hold', 'none') then null else t.id end, case when who in ('hold', 'none') then null else t.title end, who, moment)
       on conflict (project_id) where to_at is null do nothing;
   end $f$`,
  `create or replace function pc_step_changed() returns trigger language plpgsql as $f$ begin perform pc_note_wait(new.project_id, new.updated_at); return null; end $f$`,
  `drop trigger if exists pc_step_changed on ob_task`, `create trigger pc_step_changed after insert or update of status, due_on, side, required on ob_task for each row execute function pc_step_changed()`,
);

type Holder = Party | 'hold' | 'none';
export interface Wait { party: Holder; title: string | null; from: string; /** The first day that it no longer held, or null while it does. */ to: string | null }
/** Each day belongs to whoever held it at its end, so that the days of all add up to the days that were counted. */
export function splitDays(waits: Wait[], today: string): { agency: number; supportsync: number; other: number; hold: number; counted: number; from: string | null } {
  const out = { agency: 0, supportsync: 0, other: 0, hold: 0, counted: 0, from: waits[0]?.from ?? null }; if (!waits.length) return out;
  for (let d = waits[0]!.from; d < today; d = addDays(d, 1)) { const w = [...waits].reverse().find((x) => x.from <= d); if (!w || w.party === 'none') continue; out[w.party]++; out.counted++; }
  return out;
}
export interface ForecastTask { title: string; status: TaskStatus; due_on: string | null; required: boolean; auto_key: string | null; completed_on: string | null }
/** The start date moves by as many days as its latest step is late. Nothing is guessed: with no late step the agreed date stands. */
export function forecast(p: { status: string; target_on: string | null }, tasks: ForecastTask[], today: string): { on: string | null; late: number; risk: boolean; why: string } {
  const live = tasks.find((t) => t.auto_key === 'production_on'); if (live?.status === 'done') return { on: live.completed_on, late: 0, risk: false, why: 'Production is on.' };
  if (p.status === 'on_hold') return { on: null, late: 0, risk: true, why: 'The plan is on hold.' }; if (!p.target_on) return { on: null, late: 0, risk: false, why: 'No start date is set.' };
  const target = p.target_on; const late = tasks.filter((t) => t.required && isOpen(t.status) && t.due_on && t.due_on < today && t.due_on <= target).map((t) => ({ t, days: Math.round((Date.parse(today) - Date.parse(t.due_on!)) / 86_400_000) })).sort((a, b) => b.days - a.days);
  if (!late.length) return target < today && tasks.some((t) => t.required && isOpen(t.status)) ? { on: null, late: 0, risk: true, why: `${usDay(target)} has passed and production is not on.` } : { on: target, late: 0, risk: false, why: 'No step is late.' };
  return { on: addDays(target, late[0]!.days), late: late[0]!.days, risk: true, why: `“${late[0]!.t.title}” is ${count(late[0]!.days, 'day')} late${late.length > 1 ? `, and ${count(late.length - 1, 'more step')}` : ''}.` };
}

interface ProjectLine { id: string; agency_id: string; agency: string; timezone: string | null; status: string; started_on: string; target_on: string | null; completed_at: Date | null; owner_id: string | null; owner: string | null }
export interface Clock { agencyId: string; agency: string; status: string; startedOn: string; targetOn: string | null; ownerId: string | null; owner: string | null; days: number; split: ReturnType<typeof splitDays>; /** Days before the history began. */ before: number; now: { party: Holder; title: string | null; since: string } | null; forecast: ReturnType<typeof forecast>; waits: Array<Wait & { days: number }> }

/** The clock of one agency, or of every agency in onboarding. Brings the history up to date first, because a removed step or a hold leaves no trace of its own. */
export async function clocks(agencyId: string | null): Promise<Clock[]> {
  const projects = await query<ProjectLine>(`select p.id, p.agency_id, a.name as agency, a.timezone, p.status, p.started_on::text as started_on, p.target_on::text as target_on, p.completed_at, p.owner_id, u.name as owner from ob_project p join agency a on a.id = p.agency_id left join "user" u on u.id = p.owner_id where ($1::uuid is null and p.status <> 'complete' and a.status <> 'closed') or p.agency_id = $1 order by a.name`, [agencyId]);
  if (!projects.length) return []; const ids = projects.map((p) => p.id);
  await query(`select pc_note_wait(x, $2) from unnest($1::uuid[]) x`, [ids, now()]);
  const waits = await query<{ project_id: string; party: Holder; title: string | null; from_at: Date; to_at: Date | null }>(`select project_id, party, title, from_at, to_at from pc_step_wait where project_id = any($1) order by from_at, to_at nulls last`, [ids]);
  const tasks = await query<Omit<ForecastTask, 'completed_on'> & { project_id: string; completed_at: Date | null }>(`select project_id, title, status, due_on::text as due_on, required, auto_key, completed_at from ob_task where project_id = any($1)`, [ids]);
  return projects.map((p) => {
    const zone = p.timezone || DEFAULT_ZONE; const today = p.completed_at ? dayIn(zone, new Date(p.completed_at)) : dayIn(zone, now()); const mine = waits.filter((w) => w.project_id === p.id).map((w): Wait => ({ party: w.party, title: w.title, from: dayIn(zone, new Date(w.from_at)), to: w.to_at ? dayIn(zone, new Date(w.to_at)) : null }));
    const days = Math.max(0, Math.round((Date.parse(today) - Date.parse(p.started_on)) / 86_400_000)); const split = splitDays(mine, today); const last = mine.at(-1);
    return { agencyId: p.agency_id, agency: p.agency, status: p.status, startedOn: p.started_on, targetOn: p.target_on, ownerId: p.owner_id, owner: p.owner, days, split, before: split.from && split.from > p.started_on ? Math.round((Date.parse(split.from) - Date.parse(p.started_on)) / 86_400_000) : 0, now: last && !last.to && last.party !== 'none' ? { party: last.party, title: last.title, since: last.from } : null,
      forecast: forecast(p, tasks.filter((t) => t.project_id === p.id).map((t) => ({ ...t, completed_on: t.completed_at ? dayIn(zone, new Date(t.completed_at)) : null })), today),
      // A step that held the project for less than a day is not worth a line.
      waits: mine.map((w) => ({ ...w, days: Math.round((Date.parse(w.to ?? today) - Date.parse(w.from)) / 86_400_000) })).filter((w) => w.days > 0 && w.party !== 'none').reverse() };
  });
}
