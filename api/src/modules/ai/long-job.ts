// A longer piece of AI writing, shared by every such job: it runs on the server to its end whether or not the person stays, anyone can see that it runs,
// and when it ends somebody who was not watching hears of it through the app's own notifications (a toast while the app is open, the bell otherwise).
// The work itself lives in the server's memory, and a line in ai_job says that it runs. A server that restarts stops beating for its lines, and the
// next one tells their people that the writing stopped, with a way to try again. What was saved stays.
import { z } from 'zod';
import { query } from '../../db/client.js';
import { inAgency } from '../../db/scope.js';
import { now } from '../../lib/clock.js';
import type { Ctx } from '../../lib/context.js';
import { every, inBackground } from '../../lib/jobs.js';
import { defineAction } from '../../platform/actions.js';
import { registerDdl } from '../../platform/ddl.js';
import { openSql } from '../../platform/engine.js';
import { calledNameSql } from '../../platform/member-name.js';
import { registerNoticeNamer } from '../messaging/notice-list.js';
import { registerNotificationEvent } from '../messaging/notify.js';
import { notifyUsers } from '../scheduling/notify.js';

registerNotificationEvent({ key: 'ai.writing', group: 'AI', label: 'AI writing I asked for is ready, or could not be finished', defaults: { push: false } });

registerDdl(
  `create table if not exists ai_job (
     agency_id uuid not null references agency(id) on delete cascade, key text not null, owner_id text not null, what text not null, link text not null, again text not null, beat_at timestamptz not null,
     primary key (agency_id, key))`,
);

/** Who asked and when they last looked at the page where the writing shows. */
interface Job { agency: string; owner: string; what: string; link: string; since: number; seen: number }
const jobs = new Map<string, Job>();
/** A page that shows the writing asks every second and a half while it is in front. */
const AWAY_AFTER = 6_000;

export interface Started { key: string; /** What is written, with no name and no health detail: notifications carry neither. */ what: string; /** Where it shows. */ link: string; /** Added to the link so that the page tries again. */ again: string }

/** Runs `work` to its end. `work` answers with how much it wrote. */
export function longJob(ctx: Ctx, i: Started, work: () => Promise<number>): Promise<number> {
  const job: Job = { agency: ctx.agency.id, owner: `${ctx.agency.id}:${ctx.user.id}`, what: i.what, link: i.link, since: now().getTime(), seen: now().getTime() };
  jobs.set(i.key, job);
  const begun = async () => {
    await query(`insert into ai_job (agency_id, key, owner_id, what, link, again, beat_at) values ($1,$2,$3,$4,$5,$6,$7)
      on conflict (agency_id, key) do update set owner_id = excluded.owner_id, what = excluded.what, link = excluded.link, again = excluded.again, beat_at = excluded.beat_at`,
      [ctx.agency.id, i.key, ctx.user.id, i.what, i.link, i.again, now()]);
    // What was told about an earlier run is old news while this one writes.
    await query(`update notification set read_at = $4 where agency_id = $1 and user_id = $2 and kind in ('ai_ready', 'ai_failed') and read_at is null and split_part(link, '?', 1) = $3`,
      [ctx.agency.id, ctx.user.id, i.link.split('?')[0], now()]);
  };
  const end = async (made: number | null) => {
    // Stopped by the person, or started again since: nothing to tell.
    if (jobs.get(i.key) !== job) return; jobs.delete(i.key); await forget(ctx.agency.id, i.key);
    if (now().getTime() - job.seen < AWAY_AFTER) return;
    await notifyUsers(ctx.agency.id, [ctx.user.id], made === null
      ? { kind: 'ai_failed', event: 'ai.writing', title: `${i.what} could not be finished`, body: 'What had arrived is kept.', link: `${i.link}${i.again}` }
      : { kind: 'ai_ready', event: 'ai.writing', title: made ? `${i.what}: ready` : `${i.what}: nothing to suggest`, body: null, link: i.link }).catch((e) => console.error('AI: could not tell that writing ended', e));
  };
  const run = begun().catch((e) => console.error('AI: could not note that writing runs', e)).then(work).then(async (made) => { await end(made); return made; }, async (e) => { await end(null); throw e; });
  // A server that is replaced lets it finish first.
  inBackground(run.catch(() => undefined));
  return run;
}
export const lookedAt = (key: string): void => { const j = jobs.get(key); if (j) j.seen = now().getTime(); };
export const dropJob = async (agencyId: string, key: string): Promise<void> => { jobs.delete(key); await forget(agencyId, key); };
const forget = async (agencyId: string, key: string): Promise<void> => {
  await query(`delete from ai_job where agency_id = $1 and key = $2`, [agencyId, key]).catch((e) => console.error('AI: could not take a finished writing off the list', e));
};

const BEAT = 10_000; const SILENT = 45_000;
/** Beats for the writing of this server, and tells whose writing lost its server. */
export async function watchJobs(): Promise<void> {
  for (const a of await query<{ id: string }>(`select id from agency`)) await inAgency(a.id, async () => {
    const mine = [...jobs].filter(([, j]) => j.agency === a.id).map(([key]) => key);
    if (mine.length) await query(`update ai_job set beat_at = $3 where agency_id = $1 and key = any($2::text[])`, [a.id, mine, now()]);
    const lost = await query<{ owner_id: string; what: string; link: string; again: string }>(`delete from ai_job where agency_id = $1 and beat_at < $2 returning owner_id, what, link, again`, [a.id, new Date(now().getTime() - SILENT)]);
    for (const j of lost) await notifyUsers(a.id, [j.owner_id], { kind: 'ai_failed', event: 'ai.writing', title: `${j.what} could not be finished`, body: 'The server restarted. What had arrived is kept.', link: `${j.link}${j.again}` });
  }).catch((e) => console.error('AI: could not look after running writing', e));
}
every(watchJobs, BEAT);

// The screen says whose the writing is; the stored notice gives only the plan's number (it may also leave by email).
registerNoticeNamer(async (ctx, rows) => {
  const about = rows.flatMap((row) => { const id = row.kind.startsWith('ai_') ? /^\/care-plans\/([0-9a-f-]{36})/.exec(row.link ?? '')?.[1] : undefined; return id ? [{ row, id }] : []; });
  if (!about.length) return;
  const p: unknown[] = [ctx.agency.id, about.map((x) => x.id)];
  const found = await query<{ id: string; name: string | null }>(`select c.id::text as id, ${calledNameSql('m')} as name from o_care_plan c join o_member m on m.id = c.member_id and m.agency_id = c.agency_id
    where c.agency_id = $1 and c.id = any($2::uuid[]) and ${openSql(ctx, 'member', 'm.id', (v) => `$${p.push(v)}`)}`, p);
  for (const x of about) x.row.member = found.find((f) => f.id === x.id)?.name ?? undefined;
});

defineAction({
  name: 'list_ai_jobs', title: 'What the AI is writing for me', effect: 'read', permission: [], description: 'The longer pieces of writing that the AI is working on for this person right now.',
  input: z.object({}),
  run: async (ctx) => ({ jobs: [...jobs.values()].filter((j) => j.owner === `${ctx.agency.id}:${ctx.user.id}`).map((j) => ({ what: j.what, link: j.link, seconds: Math.max(0, Math.round((now().getTime() - j.since) / 1000)) })) }),
});
