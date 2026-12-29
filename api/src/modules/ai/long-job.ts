// A longer piece of AI writing, shared by every such job: it runs on the server to its end whether or not the person stays, anyone can see that it runs,
// and when it ends somebody who was not watching hears of it through the app's own notifications (a toast while the app is open, the bell otherwise).
// A job lives in the server's memory: what it has saved stays, but a restart of the server ends it without a word.
import { z } from 'zod';
import { now } from '../../lib/clock.js';
import type { Ctx } from '../../lib/context.js';
import { inBackground } from '../../lib/jobs.js';
import { defineAction } from '../../platform/actions.js';
import { registerNotificationEvent } from '../messaging/notify.js';
import { notifyUsers } from '../scheduling/notify.js';

registerNotificationEvent({ key: 'ai.writing', group: 'AI', label: 'AI writing I asked for is ready, or could not be finished', defaults: { push: false } });

/** Who asked and when they last looked at the page where the writing shows. */
interface Job { owner: string; what: string; link: string; since: number; seen: number }
const jobs = new Map<string, Job>();
/** A page that shows the writing asks every second and a half while it is in front. */
const AWAY_AFTER = 6_000;

export interface Started { key: string; /** What is written, with no name and no health detail: notifications carry neither. */ what: string; /** Where it shows. */ link: string; /** Added to the link so that the page tries again. */ again: string }

/** Runs `work` to its end. `work` answers with how much it wrote. */
export function longJob(ctx: Ctx, i: Started, work: () => Promise<number>): Promise<number> {
  const job: Job = { owner: `${ctx.agency.id}:${ctx.user.id}`, what: i.what, link: i.link, since: now().getTime(), seen: now().getTime() };
  jobs.set(i.key, job);
  const end = async (made: number | null) => {
    // Stopped by the person, or started again since: nothing to tell.
    if (jobs.get(i.key) !== job) return; jobs.delete(i.key);
    if (now().getTime() - job.seen < AWAY_AFTER) return;
    await notifyUsers(ctx.agency.id, [ctx.user.id], made === null
      ? { kind: 'ai_failed', event: 'ai.writing', title: `${i.what} could not be finished`, body: 'What had arrived is kept.', link: `${i.link}${i.again}` }
      : { kind: 'ai_ready', event: 'ai.writing', title: made ? `${i.what}: ready` : `${i.what}: nothing to suggest`, body: null, link: i.link }).catch((e) => console.error('AI: could not tell that writing ended', e));
  };
  const run = work().then(async (made) => { await end(made); return made; }, async (e) => { await end(null); throw e; });
  // A server that is replaced lets it finish first.
  inBackground(run.catch(() => undefined));
  return run;
}
export const lookedAt = (key: string): void => { const j = jobs.get(key); if (j) j.seen = now().getTime(); };
export const dropJob = (key: string): void => { jobs.delete(key); };

defineAction({
  name: 'list_ai_jobs', title: 'What the AI is writing for me', effect: 'read', permission: [], description: 'The longer pieces of writing that the AI is working on for this person right now.',
  input: z.object({}),
  run: async (ctx) => ({ jobs: [...jobs.values()].filter((j) => j.owner === `${ctx.agency.id}:${ctx.user.id}`).map((j) => ({ what: j.what, link: j.link, seconds: Math.max(0, Math.round((now().getTime() - j.since) / 1000)) })) }),
});
