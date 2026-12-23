// The door to an outside prescribing network. None is connected: every call here says so, and nothing is ever reported as sent.
// A vendor's adapter replaces `network` once the agency has its contract and business associate agreement.
import { HttpError } from '../../lib/errors.js';
import { beforeLeaving } from '../platform-console/outside.js';

export interface SendRequest { agencyId: string; prescriptionId: string; pharmacy: { name: string; ncpdp_id: string | null }; controlled: boolean }
export interface HistoryLine { name: string; dose: string | null; frequency: string | null; prescriber: string | null; pharmacy: string | null; filled_on: string | null }
export interface DrugWarning { kind: 'interaction' | 'condition' | 'dose'; severity: string; text: string }
export interface Coverage { tier: string | null; copay: number | null; alternatives: string[]; prior_authorization_needed: boolean }
export interface PrescribingNetwork {
  name: string; connected: boolean;
  /** Sends a new prescription in the NCPDP SCRIPT standard and returns the network's reference. */
  send(request: SendRequest): Promise<{ reference: string }>;
  cancel(request: { agencyId: string; reference: string; reason: string }): Promise<void>;
  answerRequest(request: { agencyId: string; reference: string; decision: 'approved' | 'denied' | 'replaced'; reason: string | null }): Promise<void>;
  /**
   * Interaction, drug and condition, and dose range checks from the vendor's drug database. The connection sends the complete list of what the
   * member takes, restricted medications as well: a list with something left out gives a false "no warning". What may be sent, and under which
   * agreement, is decided by counsel before a vendor is connected. An answer about a restricted medication is shown like RESTRICTED_MATCH (meds/chart-check.ts).
   */
  drugWarnings(request: { agencyId: string; memberId: string; name: string }): Promise<DrugWarning[]>;
  coverage(request: { agencyId: string; memberId: string; name: string }): Promise<Coverage>;
  priorAuthorization(request: { agencyId: string; prescriptionId: string }): Promise<{ reference: string }>;
  medicationHistory(request: { agencyId: string; memberId: string }): Promise<HistoryLine[]>;
}
export const notConnected = () => new HttpError(409, 'not_connected', 'The prescribing network is not connected, so this is not available.');
const refuse = async (): Promise<never> => { throw notConnected(); };
export const noNetwork: PrescribingNetwork = { name: 'none', connected: false, send: refuse, cancel: refuse, answerRequest: refuse, drugWarnings: refuse, coverage: refuse, priorAuthorization: refuse, medicationHistory: refuse };

let current: PrescribingNetwork = noNetwork;
export const network = (): PrescribingNetwork => current;
/** Whatever vendor is connected, the last check before anything leaves is here. */
export function setNetwork(next: PrescribingNetwork): void {
  current = next === noNetwork ? noNetwork : {
    ...next,
    send: async (r) => { await beforeLeaving(r.agencyId, 'prescribing'); return next.send(r); },
    cancel: async (r) => { await beforeLeaving(r.agencyId, 'prescribing'); return next.cancel(r); },
    answerRequest: async (r) => { await beforeLeaving(r.agencyId, 'prescribing'); return next.answerRequest(r); },
    drugWarnings: async (r) => { await beforeLeaving(r.agencyId, 'prescribing'); return next.drugWarnings(r); },
    coverage: async (r) => { await beforeLeaving(r.agencyId, 'prescribing'); return next.coverage(r); },
    priorAuthorization: async (r) => { await beforeLeaving(r.agencyId, 'prescribing'); return next.priorAuthorization(r); },
    medicationHistory: async (r) => { await beforeLeaving(r.agencyId, 'prescribing'); return next.medicationHistory(r); },
  };
}
