// Go-live checklist, two-organization sign-off, production switch and reopening for one cell. Pure: no database.
// Ported from the research go-live record (golive/golive.py). The record is append-only and hash-chained (SHA-256).
import { createHash } from 'node:crypto';

/** Same formula as the console audit trail's chainHash (access.ts), kept here so the rules run without a database. */
export const linkHash = (prev: string | null, body: string) => createHash('sha256').update(`${prev ?? ''}\n${body}`).digest('hex');

export class Refused extends Error {}

export type GoLiveStatus = 'in_progress' | 'approved' | 'reopened';
export const STATUS_LABEL: Record<GoLiveStatus, string> = { in_progress: 'In progress', approved: 'Approved for go-live', reopened: 'Reopened' };
export const HOLD_STATEMENT = 'Production stays on hold until a person switches it on.';

export interface Check { itemId: string; by: string; byId?: string | null; at: string; evidenceRef: string }
export interface Approval { userId: string; name: string; at: string }
export interface ChainEntry { body: string; prevHash: string | null; hash: string }
export interface GoLiveState {
  status: GoLiveStatus;
  production: 'hold' | 'on';
  checks: Record<string, Check>;
  approvals: { agency?: Approval; supportsync?: Approval };
  lastHash: string | null;
}
export const newState = (): GoLiveState => ({ status: 'in_progress', production: 'hold', checks: {}, approvals: {}, lastHash: null });

export interface AgencyApprover { userId: string; accountName: string; typedName: string; isPlatformAdmin: boolean; mayApproveForAgency: boolean }
export interface SupportSyncApprover { userId: string; accountName: string; typedName: string; isOperator: boolean; holdsApproveKey: boolean }

const same = (a: string, b: string) => a.trim().replace(/\s+/g, ' ').toLowerCase() === b.trim().replace(/\s+/g, ' ').toLowerCase();
export const openItems = (itemIds: string[], checks: Record<string, Check>) => itemIds.filter((id) => !checks[id]);

/** Everything that stops a sign-off, in plain words. An empty list means the cell can be approved. */
export function signOffRefusals(input: {
  itemIds: string[]; checks: Record<string, Check>; level: number;
  agency: { userId: string; name: string; isPlatformAdmin: boolean } | null;
  supportsync: { userId: string; name: string; isOperator: boolean; holdsApproveKey: boolean } | null;
  date: string | null;
}): string[] {
  const out: string[] = [];
  const open = openItems(input.itemIds, input.checks);
  if (open.length) out.push(`Checklist items still open: ${open.join(', ')}.`);
  if (input.level < 3) out.push(`This health plan is at readiness level ${input.level}. Sign-off needs level 3 (contract, approved way to send and named portal users).`);
  if (!input.agency?.name.trim()) out.push('The agency’s approver has not typed their name.');
  if (!input.supportsync?.name.trim()) out.push('SupportSync’s approver has not typed their name.');
  if (!input.date) out.push('The sign-off date is missing.');
  if (input.agency?.isPlatformAdmin) out.push('The agency-side approver belongs to SupportSync. One approver must be from the agency.');
  if (input.supportsync && !(input.supportsync.isOperator && input.supportsync.holdsApproveKey)) out.push('The SupportSync approver is not an Operator with permission to approve go-live.');
  if (input.agency && input.supportsync && (input.agency.userId === input.supportsync.userId || same(input.agency.name, input.supportsync.name))) out.push('Both approvers are the same person. The approvers must be two different people, one from the agency and one from SupportSync.');
  return out;
}

/**
 * The go-live record of one cell. Each method either changes the state and appends one entry to the chain,
 * or throws Refused with the reason. Nothing is ever removed from the chain.
 */
export class GoLiveRecord {
  /** Entries added since this object was made (the store writes them). */
  readonly appended: ChainEntry[] = [];
  constructor(public state: GoLiveState, private readonly itemIds: string[], private readonly hash: (prev: string | null, body: string) => string = linkHash) {}

  private log(event: Record<string, unknown>): void {
    const body = JSON.stringify(event);
    const entry = { body, prevHash: this.state.lastHash, hash: this.hash(this.state.lastHash, body) };
    this.appended.push(entry);
    this.state.lastHash = entry.hash;
  }

  check(input: { itemId: string; by: string; byId?: string | null; at: string; evidenceRef: string }): Check {
    if (!this.itemIds.includes(input.itemId)) throw new Refused(`"${input.itemId}" is not an item on the go-live checklist.`);
    if (!input.by?.trim() || !input.at?.trim() || !input.evidenceRef?.trim()) throw new Refused('Record who checked it, when, and the evidence reference (a document or test-run ID).');
    if (this.state.status === 'approved') throw new Refused('This health plan is approved for go-live. Reopen it before changing the checklist.');
    const check = { itemId: input.itemId, by: input.by.trim(), byId: input.byId ?? null, at: input.at, evidenceRef: input.evidenceRef.trim() };
    this.state.checks[input.itemId] = check;
    this.log({ kind: 'check', item: check.itemId, by: check.by, at: check.at, evidence: check.evidenceRef });
    return check;
  }

  /** One approver types their own name in their own session. The second approval completes the sign-off. */
  approve(side: 'agency' | 'supportsync', approver: AgencyApprover | SupportSyncApprover, context: { level: number; at: string }): { approved: boolean } {
    if (this.state.status === 'approved') throw new Refused('This plan and program is already approved for go-live.');
    const open = openItems(this.itemIds, this.state.checks);
    if (open.length) throw new Refused(`Checklist items still open: ${open.join(', ')}.`);
    if (context.level < 3) throw new Refused(`This health plan is at readiness level ${context.level}. Sign-off needs level 3 (contract, approved way to send and named portal users).`);
    if (!approver.typedName?.trim()) throw new Refused('Type your own name to approve.');
    if (!same(approver.typedName, approver.accountName)) throw new Refused('Type your own name exactly as it appears on your account. Nobody can enter a name for someone else.');
    if (side === 'agency') {
      const a = approver as AgencyApprover;
      if (a.isPlatformAdmin) throw new Refused('The agency-side approver cannot be someone from SupportSync. One approver must be from the agency.');
      if (!a.mayApproveForAgency) throw new Refused('Only the person named as the agency’s go-live approver, or an agency administrator, can approve for the agency.');
    } else {
      const s = approver as SupportSyncApprover;
      if (!s.isOperator || !s.holdsApproveKey) throw new Refused('Only an Operator with permission to approve go-live can approve for SupportSync.');
    }
    const other = this.state.approvals[side === 'agency' ? 'supportsync' : 'agency'];
    if (other && (other.userId === approver.userId || same(other.name, approver.typedName))) throw new Refused('The approvers must be two different people, one from the agency and one from SupportSync.');
    this.state.approvals[side] = { userId: approver.userId, name: approver.typedName.trim(), at: context.at };
    this.log({ kind: 'approval', side, name: approver.typedName.trim(), at: context.at });
    const { agency, supportsync } = this.state.approvals;
    if (!agency || !supportsync) return { approved: false };
    this.state.status = 'approved';
    this.state.production = 'hold';
    this.log({ kind: 'sign_off', agencyApprover: agency.name, supportSyncApprover: supportsync.name, at: context.at, status: 'APPROVED_FOR_GO_LIVE', production: HOLD_STATEMENT });
    return { approved: true };
  }

  /** A separate, explicit action by a named person. Refused unless the cell is approved and the agency's BAA is on file. */
  switchOn(input: { by: string; goAheadRef: string; confirmed: boolean; baaReference: string | null; level: number; at: string }): void {
    if (this.state.status !== 'approved') throw new Refused('Production can be turned on only for a plan and program approved for go-live.');
    if (this.state.production === 'on') throw new Refused('Production is already on for this plan and program.');
    if (!input.baaReference?.trim()) throw new Refused('The agency has no business associate agreement on file. Record its reference before switching production on.');
    if (input.level < 3) throw new Refused(`This plan and program is now at readiness level ${input.level}. Production needs level 3.`);
    if (!input.by?.trim() || !input.goAheadRef?.trim()) throw new Refused('Record your name and the reference of the owner’s written go-ahead.');
    if (!input.confirmed) throw new Refused('Confirm that you want to turn on production for this plan and program.');
    this.state.production = 'on';
    this.log({ kind: 'production_on', by: input.by.trim(), goAhead: input.goAheadRef.trim(), at: input.at });
  }

  /** Reopening clears every check and both approvals and returns production to hold. The chain keeps the history. */
  reopen(input: { by: string; reason: string; at: string }): void {
    if (!input.by?.trim() || !input.reason?.trim()) throw new Refused('Name of who is reopening and the reason are required.');
    this.state.status = 'reopened';
    this.state.production = 'hold';
    this.state.checks = {};
    this.state.approvals = {};
    this.log({ kind: 'reopen', by: input.by.trim(), reason: input.reason.trim(), at: input.at });
  }
}

/** Recomputes the chain and reports the first entry (counted from 1) that does not match. */
export function verifyChain(entries: ChainEntry[], hash: (prev: string | null, body: string) => string = linkHash): { intact: boolean; entries: number; brokenAt: number | null } {
  let prev: string | null = null;
  for (let i = 0; i < entries.length; i += 1) {
    const entry = entries[i]!;
    if (entry.prevHash !== prev || entry.hash !== hash(prev, entry.body)) return { intact: false, entries: entries.length, brokenAt: i + 1 };
    prev = entry.hash;
  }
  return { intact: true, entries: entries.length, brokenAt: null };
}

/** Real sending for a cell is allowed only when all of these hold. */
export const cellIsLive = (cell: { status: GoLiveStatus; production: 'hold' | 'on'; level: number }): boolean => cell.status === 'approved' && cell.production === 'on' && cell.level === 3;
