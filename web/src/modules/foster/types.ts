import type { RecordRow } from '../../lib/types';
import type { OpenStep } from '../compliance/types';

export type Kind = 'foster_home' | 'foster_request' | 'foster_placement' | 'foster_statement' | 'foster_plan';
export const PATHS: Record<Exclude<Kind, 'foster_plan'>, string> = { foster_home: '/foster-care/homes', foster_request: '/foster-care/requests', foster_placement: '/foster-care/placements', foster_statement: '/foster-care/statements' };
export interface Requirement { id: string; name: string; rule: string; scope: string; basis: string | null; status: string; due_on: string | null; done_on: string | null; expires_on: string | null; reference: string | null; note: string | null; blocks: boolean | null; person_id: string | null; person: string | null; verified_by_name: string | null; needs_reference: boolean }
export interface Match { home_id: string; name: string; county: string | null; open_beds: number; fits: string[]; conflicts: string[]; stops: string[]; score: number }
export interface Offer { id: string; home_id: string; home: string; status: string; asked_at: string; asked_by_name: string | null; answered_at: string | null; decline_reason: string | null; conflicts: string | null; override_reason: string | null; note: string | null }
export interface Line { placement_id: string; placement: string; member: string; case_number: string | null; home: string; month: string; from: string; to: string; days: number; unpaid: number; undecided: number; rate_id: string | null; rate: string | null; unit: string | null; rate_amount: number | null; amount: number; problem: string | null; fix?: { to: string; label: string } | null; adjustment: boolean; note?: string | null }
export interface PlacementRow { id: string; number: string; home?: string; start_on: string | null; end_on: string | null; end_reason?: string | null; status: string; worker?: string | null }
interface Linked { id: string; number: string; name: string | null; status: string }
export interface Detail {
  record: RecordRow; steps: OpenStep[]; manages: boolean; pays: boolean; can_edit: boolean;
  requirements?: Requirement[]; missing?: string[]; placements?: PlacementRow[]; placed?: number; update?: { opens: string; closes: string } | null;
  /** The child, for the title. Empty for a restricted record. */ child?: { name: string | null; age: number | null } | null;
  offers?: Offer[]; from?: Linked | null; placement?: { id: string; number: string; status: string } | null;
  home?: Linked | null; home_name?: string | null; request?: Linked | null; previous?: Linked | null; next_request?: { id: string; number: string; status: string } | null; history?: PlacementRow[];
  payer?: string | null; preparer?: boolean;
}
