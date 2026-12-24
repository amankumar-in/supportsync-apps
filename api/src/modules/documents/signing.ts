// The rules of a signature request that need no database: whose turn it is, what the overall status
// is, and how signing links are made and checked. Kept pure so they can be tested exhaustively.
import { createHash, randomBytes, timingSafeEqual } from 'node:crypto';

/** `skipped`: an answer given before made this person unnecessary. */
export type SignerStatus = 'waiting' | 'sent' | 'viewed' | 'signed' | 'declined' | 'skipped';
export type RequestStatus = 'draft' | 'sent' | 'viewed' | 'partly_signed' | 'completed' | 'declined' | 'expired' | 'voided';
export interface SignerTurn { id: string; position: number; status: SignerStatus; /** Their turn has come, and the days they wait have not passed yet. */ held?: boolean }

const done = (s: SignerTurn) => s.status === 'signed' || s.status === 'skipped';

/**
 * The signers who may act now. In order ("sequential"), that is everyone at the lowest position
 * that still has someone unsigned (people sharing a position sign in any order). All at once
 * ("parallel"), it is everyone who has not signed. Nobody may act after a decline.
 */
export function activeSigners(signers: SignerTurn[], order: 'sequential' | 'parallel'): string[] {
  return atTurn(signers, order).filter((s) => !s.held).map((s) => s.id);
}
/** Whoever stands at the front of the line, also those who still wait some days. */
export function atTurn<T extends SignerTurn>(signers: T[], order: 'sequential' | 'parallel'): T[] {
  if (signers.some((s) => s.status === 'declined')) return [];
  const open = signers.filter((s) => !done(s));
  if (!open.length) return [];
  if (order === 'parallel') return open;
  const next = Math.min(...open.map((s) => s.position));
  return open.filter((s) => s.position === next);
}

export const canSignNow = (signers: SignerTurn[], order: 'sequential' | 'parallel', signerId: string) => activeSigners(signers, order).includes(signerId);

/** The signers who become active because of one signature (the people to notify next). */
export function newlyActive(before: SignerTurn[], after: SignerTurn[], order: 'sequential' | 'parallel'): string[] {
  const was = new Set(activeSigners(before, order));
  return activeSigners(after, order).filter((id) => !was.has(id));
}

/** The request's status worked out from its signers. Voided and expired are set by a person or the clock and win. */
export function requestStatus(signers: SignerTurn[], current: RequestStatus): RequestStatus {
  if (current === 'voided' || current === 'expired' || current === 'draft') return current;
  if (!signers.length) return current;
  if (signers.some((s) => s.status === 'declined')) return 'declined';
  if (signers.every(done)) return 'completed';
  if (signers.some((s) => s.status === 'signed')) return 'partly_signed';
  if (signers.some((s) => s.status === 'viewed')) return 'viewed';
  return 'sent';
}

// ---------- Signing links ----------

/** A link token is shown once, to the signer. Only its hash is stored. */
export function newToken(): { token: string; hash: string } {
  const token = randomBytes(32).toString('base64url');
  return { token, hash: hashToken(token) };
}
export const hashToken = (token: string) => createHash('sha256').update(`sign:${token}`).digest('hex');
export const tokenMatches = (token: string, hash: string) => {
  const a = Buffer.from(hashToken(token), 'hex');
  const b = Buffer.from(hash, 'hex');
  return a.length === b.length && timingSafeEqual(a, b);
};

export type TokenProblem = 'expired' | 'voided' | 'declined' | 'not_your_turn' | 'not_sent' | 'locked';
export interface TokenContext {
  now: Date; tokenExpiresAt: Date | null; requestExpiresAt: Date | null; requestStatus: RequestStatus;
  signerStatus: SignerStatus; isActive: boolean; identityAttempts: number; maxAttempts: number;
}

/**
 * Whether a signing link may be used right now, and if not, why. A link whose own time or whose
 * request's time has passed is expired even if the hourly sweep has not marked the request yet.
 * A signer who already signed may still open the link to get their copy, until the link's own time runs out.
 */
export function tokenProblem(c: TokenContext): TokenProblem | null {
  if (c.requestStatus === 'voided') return 'voided';
  if (c.requestStatus === 'draft') return 'not_sent';
  if (c.signerStatus === 'signed') return c.tokenExpiresAt && c.now.getTime() >= c.tokenExpiresAt.getTime() ? 'expired' : null;
  if (c.requestStatus === 'expired') return 'expired';
  if (c.tokenExpiresAt && c.now.getTime() >= c.tokenExpiresAt.getTime()) return 'expired';
  if (c.requestExpiresAt && c.now.getTime() >= c.requestExpiresAt.getTime()) return 'expired';
  if (c.requestStatus === 'declined' || c.signerStatus === 'declined') return 'declined';
  if (c.identityAttempts >= c.maxAttempts) return 'locked';
  if (!c.isActive) return 'not_your_turn';
  return null;
}

/** A six-digit one-time code. */
export const newCode = () => String(randomBytes(4).readUInt32BE(0) % 1_000_000).padStart(6, '0');
export const hashCode = (signerId: string, code: string) => createHash('sha256').update(`code:${signerId}:${code}`).digest('hex');

/** Explain-before-sign: two wrong answers and the signer cannot go on alone; a staff member must explain. */
export const MAX_CHECK_TRIES = 2;
export const MAX_IDENTITY_ATTEMPTS = 5;
