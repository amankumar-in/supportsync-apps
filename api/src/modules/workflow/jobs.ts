// The scheduler: once a minute it completes timers, sends due reminders, escalates overdue steps,
// starts date-based phases and runs time-based automation rules. Every part is safe to run twice
// (each marks what it has done before acting), and a database lock keeps two servers from running
// it at the same moment. Turned off with DISABLE_JOBS=true.
import { pool } from '../../db/client.js';
import { LOCKS } from '../../db/locks.js';
import { env } from '../../env.js';
import { installApprovalLocks } from './approvals.js';
import { tickAutomation } from './automation.js';
import { tickWorkflows } from './runtime.js';
import { ensureWorkflowTables } from './store.js';
import { every, once, type Job } from '../../lib/jobs.js';

const LOCK_KEY = LOCKS.workflows;
let running = false;
let lastFill = 0;
let timer: Job | null = null;

export interface TickResult { ran: boolean; workflows?: Awaited<ReturnType<typeof tickWorkflows>>; automation?: Awaited<ReturnType<typeof tickAutomation>>; error?: string }

/** One pass. With an agency it works on that agency only (used by "run now" in Setup and by tests). */
export async function runJobsOnce(agencyId?: string): Promise<TickResult> {
  if (running) return { ran: false };
  running = true;
  const client = await pool.connect();
  try {
    const locked = await client.query<{ ok: boolean }>('select pg_try_advisory_lock($1) as ok', [LOCK_KEY]);
    if (!locked.rows[0]?.ok) return { ran: false };
    try {
      await ensureWorkflowTables();
      await installApprovalLocks();
      const workflows = await tickWorkflows(agencyId);
      const automation = await tickAutomation(agencyId);
      if (agencyId || Date.now() - lastFill > 3600_000) {
        lastFill = Date.now();
        await (await import('../casework/upkeep.js')).keepRecordsInStep(agencyId);
      }
      return { ran: true, workflows, automation };
    } finally {
      await client.query('select pg_advisory_unlock($1)', [LOCK_KEY]);
    }
  } catch (error) {
    return { ran: false, error: error instanceof Error ? error.message : String(error) };
  } finally {
    client.release();
    running = false;
  }
}

export function startJobs(log: { info: (o: object, m: string) => void; warn: (o: object, m: string) => void }): void {
  if (env.DISABLE_JOBS || env.NODE_ENV === 'test' || timer) return;
  const tick = () =>
    void runJobsOnce().then((result) => {
      if (result.error) log.warn({ err: result.error }, 'Workflow jobs failed');
      else if (result.ran && (result.workflows!.timers || result.workflows!.reminders || result.workflows!.escalations || result.automation!.dateRuns || result.automation!.scheduleRuns || result.automation!.inactivityRuns || result.automation!.resumed)) log.info({ ...result.workflows, ...result.automation }, 'Workflow jobs did work');
    });
  timer = every(tick, 60_000);
  once(tick, 15_000);
  log.info({}, 'Workflow jobs started (every minute)');
}

export function stopJobs(): void {
  if (timer) timer.stop();
  timer = null;
}
