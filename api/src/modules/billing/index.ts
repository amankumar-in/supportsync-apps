// Billing and revenue cycle. Importing this file switches on automatic charge capture: when a
// billable note is signed its charge is created, and held charges are checked again when the fact
// that blocked them changes.
import { onRecordEvent } from '../../platform/engine.js';
import { onBillingRecordEvent } from './lines.js';

let started = false;
export function startBilling(): void {
  if (started) return;
  started = true;
  onRecordEvent((event) => onBillingRecordEvent(event));
}
startBilling();

export * as lines from './lines.js';
export * as claims from './claims.js';
export * as posting from './posting.js';
export * as inbound from './inbound.js';
export * as reports from './reports.js';
