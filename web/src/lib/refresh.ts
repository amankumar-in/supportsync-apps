// After anything is changed, every panel on the page reloads, so none shows what was true before. Requests that only
// read, that save a draft while someone types, or that say who is writing (asked every few seconds) are left out.
// An action's first word says whether it only reads; api/test/web-refresh.test.ts holds this list against every action there is.
import type { QueryClient } from '@tanstack/react-query';

const CHANGED = 'supportsync:changed';
const READS = /\/(query|aggregate|lookup|check|preview|options|read|presence|typing|draft|entries|run|test|ecm-summary|signal|heartbeat)$|^\/api\/auth\/|^\/api\/actions\/(?!(read_card|propose_appointment_time|check_import|check_lead_eligibility)$)((get|list|find|read|search|show|check|compare|preview|propose|suggest|write|reconcile|verify)_|(hold|release)_pen$|(care_plan_thread|assessment_findings)$)/;

export function announceChange(path: string, method: string) {
  if (method === 'GET' || READS.test(path.split('?')[0]!)) return;
  window.dispatchEvent(new Event(CHANGED));
}

/** Something changed on the server that this tab did not send itself. */
export const announceChanged = () => { window.dispatchEvent(new Event(CHANGED)); };

export function refreshOnChange(client: QueryClient) {
  let timer: number | undefined;
  window.addEventListener(CHANGED, () => {
    window.clearTimeout(timer);
    timer = window.setTimeout(() => void client.invalidateQueries(), 150);
  });
}
