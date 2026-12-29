// The figures of a member's Charges and payments place, worked out from the charges alone, so that the headline, its parts, the tabs and the lines can never disagree.
// Always: billed = paid + waiting + not paid + adjusted + written off + the member's part. Counted on charges, so a claim to the next payer does not count twice.
// Pure, so that api/test can hold it to that sum (web-member-money.test.ts).

export interface FigureLine { status: string; claim_id?: string | null; charge?: unknown; paid?: unknown; adjusted?: unknown; written_off?: unknown; patient_responsibility?: unknown; voided_at?: unknown }
export interface FigureClaim { status: string; payer_decision?: string | null; submitted_at?: unknown; voided_at?: unknown }

export const PARTS = ['paid', 'waiting', 'not_paid', 'adjusted', 'written_off', 'member'] as const;
export type Part = (typeof PARTS)[number];
/** The one tab a charge stands under, besides All. */
export type ChargeState = 'waiting' | 'held' | 'unbilled' | 'not_paid' | 'paid' | 'member' | 'other';
export interface Standing { state: ChargeState; billed: boolean; /** Cents. */ amount: number; parts: Record<Part, number>; /** Cents paid above what was billed: told apart, never part of the sum. */ over: number }

const cents = (v: unknown) => Math.round(Number(v ?? 0) * 100) || 0;
export const notPaidClaim = (c: FigureClaim) => c.status === 'rejected' || (c.status === 'adjudicated' && ['denied', 'not_paid'].includes(c.payer_decision ?? ''));

export function standingOf(line: FigureLine, claim?: FigureClaim): Standing {
  const parts: Record<Part, number> = { paid: 0, waiting: 0, not_paid: 0, adjusted: 0, written_off: 0, member: 0 };
  const amount = cents(line.charge);
  const none = (state: ChargeState): Standing => ({ state, billed: false, amount, parts, over: 0 });
  const moved = Boolean(cents(line.paid) || cents(line.adjusted) || cents(line.written_off));
  const sent = Boolean(claim?.submitted_at && !claim.voided_at && !['voided', 'superseded'].includes(claim.status));
  if (!line.claim_id || !(sent || moved)) {
    if (line.status === 'held') return none('held');
    if (line.status === 'denied') return none('not_paid');
    return none(line.status === 'ready' || line.status === 'on_claim' ? 'unbilled' : 'other');
  }
  parts.paid = Math.max(0, cents(line.paid)); parts.adjusted = Math.max(0, cents(line.adjusted)); parts.written_off = Math.max(0, cents(line.written_off));
  let open = amount - parts.paid - parts.adjusted - parts.written_off; const over = Math.max(0, -open);
  for (const k of ['paid', 'adjusted', 'written_off'] as const) { const back = Math.min(parts[k], Math.max(0, -open)); parts[k] -= back; open += back; }
  open = Math.max(0, open);
  parts.member = Math.min(open, Math.max(0, cents(line.patient_responsibility)));
  const refused = line.status === 'denied' || Boolean(claim && (notPaidClaim(claim) || claim.status === 'closed'));
  parts[refused ? 'not_paid' : 'waiting'] = open - parts.member;
  const state: ChargeState = parts.not_paid ? 'not_paid' : parts.waiting ? 'waiting' : parts.member ? 'member' : parts.paid ? 'paid' : 'other';
  return { state, billed: true, amount, parts, over };
}

/** The sums of many charges, in dollars. */
export function figuresOf(all: Standing[]): { billed: number; over: number; parts: Record<Part, number> } {
  const billed = all.filter((s) => s.billed);
  const add = (of: (s: Standing) => number) => billed.reduce((n, s) => n + of(s), 0) / 100;
  return { billed: add((s) => s.amount), over: add((s) => s.over), parts: Object.fromEntries(PARTS.map((k) => [k, add((s) => s.parts[k])])) as Record<Part, number> };
}

/** Why a charge is held, in plain words, where the list's own label is not plain enough. */
export const PLAIN_HOLD: Record<string, string> = {
  coverage_inactive_on_date_of_service: 'No coverage that day', coverage_not_verified: 'Coverage not checked', authorization_to_link: 'Authorization not linked', possible_duplicate: 'May be entered twice',
};
