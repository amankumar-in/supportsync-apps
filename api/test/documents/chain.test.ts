import { describe, expect, it } from 'vitest';
import { canonical, eventHash, GENESIS, link, verifyChain, type ChainEvent, type StoredEvent } from '../../src/modules/documents/chain.js';

const REQUEST = '11111111-1111-4111-8111-111111111111';
const SIGNER = '22222222-2222-4222-8222-222222222222';
const event = (kind: string, minute: number, body: Record<string, unknown> = {}): ChainEvent => ({ requestId: REQUEST, signerId: kind === 'created' ? null : SIGNER, kind, body, at: `2026-12-20T17:${String(minute).padStart(2, '0')}:00.000Z` });

function build(events: ChainEvent[]): StoredEvent[] {
  const out: StoredEvent[] = [];
  for (const e of events) out.push(link(out[out.length - 1]?.hash ?? GENESIS, e));
  return out;
}
const trail = () => build([
  event('created', 0, { by_name: 'ZZTEST Staff', document_sha256: 'a'.repeat(64) }),
  event('viewed', 1, { ip: '203.0.113.5' }),
  event('consented', 2, { topics_shown: ['paper', 'withdraw'], language: 'en' }),
  event('signed', 3, { method: 'draw', captured_sha256: 'b'.repeat(64) }),
  event('completed', 4, { signed_sha256: 'c'.repeat(64) }),
]);

describe('signing trail hash chain', () => {
  it('verifies an untouched trail', () => {
    expect(verifyChain(trail())).toEqual({ ok: true, checked: 5 });
    expect(verifyChain([])).toEqual({ ok: true, checked: 0 });
  });

  it('starts from the fixed first hash and links each event to the one before', () => {
    const chain = trail();
    expect(chain[0]!.prevHash).toBe(GENESIS);
    for (let i = 1; i < chain.length; i++) expect(chain[i]!.prevHash).toBe(chain[i - 1]!.hash);
    expect(new Set(chain.map((e) => e.hash)).size).toBe(5);
  });

  it('detects a changed event body', () => {
    const chain = trail();
    chain[3] = { ...chain[3]!, body: { ...chain[3]!.body, method: 'type' } };
    const check = verifyChain(chain);
    expect(check.ok).toBe(false);
    expect(check.brokenAt).toBe(3);
  });

  it('detects a changed time, kind or signer', () => {
    for (const change of [{ at: '2026-12-20T17:03:01.000Z' }, { kind: 'declined' }, { signerId: null }]) {
      const chain = trail();
      chain[3] = { ...chain[3]!, ...change };
      expect(verifyChain(chain).ok).toBe(false);
    }
  });

  it('detects a removed event', () => {
    const chain = trail();
    chain.splice(2, 1);
    expect(verifyChain(chain)).toMatchObject({ ok: false, brokenAt: 2 });
  });

  it('detects reordered events', () => {
    const chain = trail();
    [chain[1], chain[2]] = [chain[2]!, chain[1]!];
    expect(verifyChain(chain).ok).toBe(false);
  });

  it('detects an event forged with a recomputed hash but the wrong place in the chain', () => {
    const chain = trail();
    const forged = link(chain[1]!.hash, event('signed', 3, { method: 'type' }));
    chain[3] = forged; // points at event 1, not event 2
    expect(verifyChain(chain)).toMatchObject({ ok: false, brokenAt: 3 });
  });

  it('detects an inserted event even when it is internally consistent', () => {
    const chain = trail();
    chain.splice(4, 0, link(chain[3]!.hash, event('voided', 3, { reason: 'x' })));
    expect(verifyChain(chain)).toMatchObject({ ok: false, brokenAt: 5 });
  });

  it('hashes the same event the same way whatever order its keys are in', () => {
    expect(canonical({ b: 1, a: { d: [1, { z: 1, y: 2 }], c: null } })).toBe(canonical({ a: { c: null, d: [1, { y: 2, z: 1 }] }, b: 1 }));
    const a = eventHash(GENESIS, event('signed', 3, { method: 'draw', ip: '1.2.3.4' }));
    const b = eventHash(GENESIS, event('signed', 3, { ip: '1.2.3.4', method: 'draw' }));
    expect(a).toBe(b);
    expect(a).toMatch(/^[0-9a-f]{64}$/);
  });

  it('gives a different hash for a different previous hash', () => {
    const e = event('signed', 3);
    expect(eventHash(GENESIS, e)).not.toBe(eventHash('f'.repeat(64), e));
  });

  it('can check one request’s slice of a longer chain from the hash it starts at', () => {
    const chain = trail();
    expect(verifyChain(chain.slice(2), chain[2]!.prevHash).ok).toBe(true);
    expect(verifyChain(chain.slice(2)).ok).toBe(false);
  });
});
