// Billing and revenue cycle. Importing this file switches on automatic charge capture: when a
// billable note is signed its charge is created, and held charges are checked again when the fact
// that blocked them changes.
import { moduleOn } from '../platform-console/holdings.js';
import { inAgency } from '../../db/scope.js';
import { onRecordEvent } from '../../platform/engine.js';
import { onBillingRecordEvent } from './lines.js';
import './agency-checks.js';
import './claim-hand.js';
import './batch-work.js';
import './claim-record.js';
import './claim-attachments.js';
import './claim-invoice.js';
import './charge-work.js';
import './coding-releases.js';
import './retro-changes.js';
import { every, once } from '../../lib/jobs.js';

let started = false;
export function startBilling(): void {
  if (started) return;
  started = true;
  onRecordEvent((event) => onBillingRecordEvent(event));
  // Scheduled batch eligibility for unbilled charges (agencies that switched it on). One server at a time, by database lock.
  if (process.env.NODE_ENV !== 'test' && !['1', 'true', 'yes', 'on'].includes(String(process.env.DISABLE_JOBS ?? '').toLowerCase())) {
    once(() => { void runBillingJobs(); }, 60_000);
    every(() => { void runBillingJobs(); }, 30 * 60_000);
  }
}

async function runBillingJobs(): Promise<void> {
  try {
    const { query } = await import('../../db/client.js'); const { onOneServer } = await import('../../db/locks.js');
    const { systemCtx } = await import('../workflow/store.js');
    const { runScheduledUnbilledEligibility } = await import('./eligibility-batch.js');
    await onOneServer('billing', async () => {
      const agencies = await query<{ id: string }>(`select id from agency where coalesce(settings->'billing'->>'unbilledEligibility', 'off') <> 'off' and ${moduleOn('id', 'eligibility')}`);
      for (const a of agencies) await inAgency(a.id, async () => runScheduledUnbilledEligibility(await systemCtx(a.id)));
      const { refusedFileClaims } = await import('./inbound.js');
      for (const a of await query<{ id: string }>(`select id from agency where ${moduleOn('id', 'billing')}`)) await inAgency(a.id, async () => refusedFileClaims(await systemCtx(a.id))).catch((e: Error) => console.error('Claims of refused files could not be returned', a.id, e.name));
      const { runChargeUpkeep } = await import('./charge-work.js');
      for (const a of await query<{ id: string }>(`select id from agency where ${moduleOn('id', 'billing')}`)) await inAgency(a.id, async () => runChargeUpkeep(await systemCtx(a.id))).catch((e: Error) => console.error('Charge upkeep failed', a.id, e));
      const { tellEndingContracts } = await import('./contract-ending.js');
      for (const a of await query<{ id: string }>(`select id from agency where ${moduleOn('id', 'billing')}`)) await inAgency(a.id, async () => tellEndingContracts(await systemCtx(a.id))).catch((e: Error) => console.error('Notices of ending contracts failed', a.id, e));
      const { runStatusChecks } = await import('./status-inquiry.js');
      for (const a of await query<{ id: string }>(`select id from agency where (settings->'billing'->>'statusCheckAfterDays') is not null and ${moduleOn('id', 'billing')}`)) await inAgency(a.id, async () => runStatusChecks(await systemCtx(a.id))).catch((e: Error) => console.error('Claim status checks failed', a.id, e));
      // Last days on follow-up items, late payers and overpayments close to their return date.
      await (await import('./denials.js')).runAlertsEverywhere();
    });
  } catch (error) { console.error('Billing job failed', error); }
}
startBilling();

export * as lines from './lines.js';
export * as claims from './claims.js';
export * as posting from './posting.js';
export * as inbound from './inbound.js';
export * as reports from './reports.js';
export * as denials from './denials.js';
