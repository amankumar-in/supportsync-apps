import { describe, expect, it } from 'vitest';
import {
  activeSigners, canSignNow, hashCode, hashToken, MAX_IDENTITY_ATTEMPTS, newCode, newToken, newlyActive, requestStatus, tokenMatches, tokenProblem,
  type SignerStatus, type SignerTurn, type TokenContext,
} from '../../src/modules/documents/signing.js';
import { buildZip, uniqueNames } from '../../src/modules/documents/zip.js';

const s = (id: string, position: number, status: SignerStatus = 'sent'): SignerTurn => ({ id, position, status });

describe('signing order', () => {
  it('lets only the first unsigned position act when signing in order', () => {
    const signers = [s('member', 1), s('helper', 2), s('staff', 3)];
    expect(activeSigners(signers, 'sequential')).toEqual(['member']);
    expect(canSignNow(signers, 'sequential', 'helper')).toBe(false);
    expect(canSignNow(signers, 'sequential', 'staff')).toBe(false);
  });

  it('moves to the next position once the one before has signed', () => {
    const signers = [s('member', 1, 'signed'), s('helper', 2, 'viewed'), s('staff', 3, 'waiting')];
    expect(activeSigners(signers, 'sequential')).toEqual(['helper']);
    expect(activeSigners([s('member', 1, 'signed'), s('helper', 2, 'signed'), s('staff', 3, 'waiting')], 'sequential')).toEqual(['staff']);
  });

  it('lets people who share a position sign in any order, before later positions', () => {
    const signers = [s('parent1', 1), s('parent2', 1), s('staff', 2)];
    expect(activeSigners(signers, 'sequential').sort()).toEqual(['parent1', 'parent2']);
    expect(activeSigners([s('parent1', 1, 'signed'), s('parent2', 1), s('staff', 2)], 'sequential')).toEqual(['parent2']);
    expect(activeSigners([s('parent1', 1, 'signed'), s('parent2', 1, 'signed'), s('staff', 2)], 'sequential')).toEqual(['staff']);
  });

  it('does not depend on the order the signers are listed in, or on gaps in the numbers', () => {
    expect(activeSigners([s('c', 30), s('a', 5), s('b', 12)], 'sequential')).toEqual(['a']);
  });

  it('lets everyone act at once when signing at the same time', () => {
    const signers = [s('member', 1), s('helper', 2, 'signed'), s('staff', 3, 'waiting')];
    expect(activeSigners(signers, 'parallel')).toEqual(['member', 'staff']);
  });

  it('lets nobody act after a decline or when everyone has signed', () => {
    expect(activeSigners([s('member', 1, 'declined'), s('staff', 2)], 'sequential')).toEqual([]);
    expect(activeSigners([s('member', 1, 'signed'), s('staff', 2, 'declined')], 'parallel')).toEqual([]);
    expect(activeSigners([s('member', 1, 'signed'), s('staff', 2, 'signed')], 'sequential')).toEqual([]);
    expect(activeSigners([], 'sequential')).toEqual([]);
  });

  it('names who to notify after a signature', () => {
    const before = [s('member', 1), s('helper', 2, 'waiting'), s('staff', 2, 'waiting')];
    const after = [s('member', 1, 'signed'), s('helper', 2, 'waiting'), s('staff', 2, 'waiting')];
    expect(newlyActive(before, after, 'sequential').sort()).toEqual(['helper', 'staff']);
    expect(newlyActive(before, after, 'parallel')).toEqual([]);
  });

  it('works out the request status from its signers', () => {
    expect(requestStatus([s('a', 1), s('b', 2, 'waiting')], 'sent')).toBe('sent');
    expect(requestStatus([s('a', 1, 'viewed'), s('b', 2, 'waiting')], 'sent')).toBe('viewed');
    expect(requestStatus([s('a', 1, 'signed'), s('b', 2, 'viewed')], 'viewed')).toBe('partly_signed');
    expect(requestStatus([s('a', 1, 'signed'), s('b', 2, 'signed')], 'partly_signed')).toBe('completed');
    expect(requestStatus([s('a', 1, 'signed'), s('b', 2, 'declined')], 'partly_signed')).toBe('declined');
  });

  it('never moves a draft, cancelled or expired request by itself', () => {
    const all = [s('a', 1, 'signed'), s('b', 2, 'signed')];
    expect(requestStatus(all, 'draft')).toBe('draft');
    expect(requestStatus(all, 'voided')).toBe('voided');
    expect(requestStatus(all, 'expired')).toBe('expired');
  });
});

describe('signing links', () => {
  const at = new Date('2026-12-20T18:00:00Z');
  const context = (over: Partial<TokenContext> = {}): TokenContext => ({
    now: at, tokenExpiresAt: new Date('2026-12-27T18:00:00Z'), requestExpiresAt: new Date('2027-01-19T18:00:00Z'), requestStatus: 'sent', signerStatus: 'sent', isActive: true, identityAttempts: 0, maxAttempts: MAX_IDENTITY_ATTEMPTS, ...over,
  });

  it('accepts a link that is in date, for the signer whose turn it is', () => {
    expect(tokenProblem(context())).toBeNull();
    expect(tokenProblem(context({ tokenExpiresAt: null, requestExpiresAt: null }))).toBeNull();
  });

  it('expires at the exact moment the link runs out', () => {
    expect(tokenProblem(context({ tokenExpiresAt: new Date(at.getTime() + 1) }))).toBeNull();
    expect(tokenProblem(context({ tokenExpiresAt: at }))).toBe('expired');
    expect(tokenProblem(context({ tokenExpiresAt: new Date(at.getTime() - 1) }))).toBe('expired');
  });

  it('expires when the request’s own date has passed, even before the hourly sweep marks it', () => {
    expect(tokenProblem(context({ requestExpiresAt: new Date('2026-12-20T17:59:59Z') }))).toBe('expired');
    expect(tokenProblem(context({ requestStatus: 'expired' }))).toBe('expired');
  });

  it('expires a 30-minute in-person link after 30 minutes', () => {
    const issued = new Date('2026-12-20T17:00:00Z');
    const expires = new Date(issued.getTime() + 30 * 60_000);
    expect(tokenProblem(context({ now: new Date('2026-12-20T17:29:59Z'), tokenExpiresAt: expires }))).toBeNull();
    expect(tokenProblem(context({ now: new Date('2026-12-20T17:30:00Z'), tokenExpiresAt: expires }))).toBe('expired');
  });

  it('refuses a cancelled, declined or unsent request, in that order of importance', () => {
    expect(tokenProblem(context({ requestStatus: 'voided', tokenExpiresAt: new Date(0) }))).toBe('voided');
    expect(tokenProblem(context({ requestStatus: 'draft' }))).toBe('not_sent');
    expect(tokenProblem(context({ requestStatus: 'declined' }))).toBe('declined');
    expect(tokenProblem(context({ signerStatus: 'declined' }))).toBe('declined');
  });

  it('refuses a signer whose turn has not come, and locks after too many wrong identity answers', () => {
    expect(tokenProblem(context({ isActive: false }))).toBe('not_your_turn');
    expect(tokenProblem(context({ identityAttempts: MAX_IDENTITY_ATTEMPTS - 1 }))).toBeNull();
    expect(tokenProblem(context({ identityAttempts: MAX_IDENTITY_ATTEMPTS }))).toBe('locked');
  });

  it('lets a signer who already signed come back for their copy until the link runs out, but not after a cancel', () => {
    expect(tokenProblem(context({ signerStatus: 'signed', isActive: false, requestStatus: 'completed', requestExpiresAt: new Date(0) }))).toBeNull();
    expect(tokenProblem(context({ signerStatus: 'signed', requestStatus: 'completed', tokenExpiresAt: at }))).toBe('expired');
    expect(tokenProblem(context({ signerStatus: 'signed', requestStatus: 'voided' }))).toBe('voided');
  });

  it('makes unguessable tokens and stores only their hash', () => {
    const a = newToken();
    const b = newToken();
    expect(a.token).not.toBe(b.token);
    expect(a.token.length).toBeGreaterThanOrEqual(43);
    expect(a.hash).toMatch(/^[0-9a-f]{64}$/);
    expect(a.hash).not.toContain(a.token);
    expect(hashToken(a.token)).toBe(a.hash);
    expect(tokenMatches(a.token, a.hash)).toBe(true);
    expect(tokenMatches(b.token, a.hash)).toBe(false);
    expect(tokenMatches(`${a.token}x`, a.hash)).toBe(false);
  });

  it('makes six-digit codes tied to one signer', () => {
    for (let i = 0; i < 50; i++) expect(newCode()).toMatch(/^\d{6}$/);
    expect(hashCode('signer-1', '123456')).not.toBe(hashCode('signer-2', '123456'));
    expect(hashCode('signer-1', '123456')).toBe(hashCode('signer-1', '123456'));
  });
});

describe('zip download', () => {
  it('keeps same-named files apart', () => {
    expect(uniqueNames(['ID.pdf', 'id.pdf', 'Notes', 'notes', 'ID.pdf'])).toEqual(['ID.pdf', 'id (2).pdf', 'Notes', 'notes (2)', 'ID (3).pdf']);
  });

  it('writes a well-formed archive', () => {
    const zip = buildZip([{ name: 'a.txt', data: Buffer.from('ZZTEST one') }, { name: '../../evil.txt', data: Buffer.from('ZZTEST two') }], new Date('2026-12-20T18:00:00Z'));
    expect(zip.subarray(0, 4)).toEqual(Buffer.from([0x50, 0x4b, 0x03, 0x04]));
    const end = zip.subarray(zip.length - 22);
    expect(end.readUInt32LE(0)).toBe(0x06054b50);
    expect(end.readUInt16LE(10)).toBe(2);
    expect(zip.includes('../')).toBe(false);
    expect(zip.includes('evil.txt')).toBe(true);
  });
});
