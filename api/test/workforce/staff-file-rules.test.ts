// The staff file, without a database: whose move each thing is, what presses first, and what a supervisor never reads.
import { describe, expect, it } from 'vitest';
import '../../src/objects/index.js';
import { fileItems, nextFor, tally, withoutHealth, type CredentialIn, type DocumentIn } from '../../src/modules/workforce/staff-file-rules.js';
import type { ClearanceItem } from '../../src/modules/workforce/clearance.js';

const today = '2026-12-29'; const need = (key: string, label: string, v: Partial<ClearanceItem> = {}): ClearanceItem => ({ key, label, mode: 'block', health: key === 'tb', ok: false, why: 'Not on file', until: null, override: null, ...v });
const cred = (id: string, type: string, v: Partial<CredentialIn> = {}): CredentialIn => ({ id, type, name: type, expiry_date: null, verification_status: 'verified', document_id: 'd', proof: true, held: null, cleared_to_start: null, return_reason: null, created_on: today, license_type: 'lcsw', license_standing: 'licensed', ...v });
const doc = (id: string, v: Partial<DocumentIn> = {}): DocumentIn => ({ id, title: id, category: 'hiring', document_id: 'd', expires_on: null, status: null, return_reason: null, hr_only: true, created_on: today, ...v });
const file = (v: Partial<Parameters<typeof fileItems>[0]>) => fileItems({ today, lead: 90, clearance: [], credentials: [], documents: [], trainings: [], ...v });

describe('staff file rules', () => {
  it('puts a match first, asks the worker for what only they have, and HR for what HR records', () => {
    const { items } = file({ clearance: [need('license', 'Professional license'), need('background', 'Background check'), need('sam', 'SAM exclusion check', { why: 'Possible match, waiting for review' }), need('oig', 'OIG exclusion check', { ok: true, why: null, until: '2027-01-20' })] });
    expect(items.map((i) => [i.title, i.state, i.move])).toEqual([['SAM exclusion check', 'match', 'hr'], ['Background check', 'missing', 'hr'], ['Professional license', 'missing', 'worker'], ['OIG exclusion check', 'ok', null]]);
    expect(nextFor(items, 'hr')?.title).toBe('SAM exclusion check'); expect(nextFor(items, 'worker')?.title).toBe('Professional license'); expect(tally(items)).toEqual({ review: 2, missing: 1, expiring: 0 });
  });
  it('keeps an old license counting while the new one waits, and drops it once the new one counts', () => {
    const old = cred('old', 'professional_license', { expiry_date: '2027-01-20' });
    const waiting = file({ credentials: [old, cred('new', 'professional_license', { expiry_date: '2029-01-20', verification_status: 'pending' })] });
    expect(waiting.items.map((i) => [i.id, i.state])).toEqual([['new', 'waiting'], ['old', 'ok']]);
    const counted = file({ credentials: [old, cred('new', 'professional_license', { expiry_date: '2029-01-20' })] }); expect(counted.items.map((i) => i.id)).toEqual(['new']); expect(counted.earlier.map((i) => i.id)).toEqual(['old']);
  });
  it('gives what was sent back to the worker with the reason, and an unverified copy to HR', () => {
    const { items } = file({ credentials: [cred('a', 'cpr', { verification_status: 'not_verified', return_reason: 'The date is cut off' }), cred('b', 'drivers_license', { verification_status: 'not_verified' }), cred('c', 'auto_insurance', { verification_status: 'not_verified', proof: false, document_id: null })], documents: [doc('w', { status: 'waiting' })] });
    const of = (id: string) => items.find((i) => i.id === id)!; expect([of('a').move, of('a').words]).toEqual(['worker', 'Sent back: The date is cut off']); expect([of('b').state, of('w').state]).toEqual(['waiting', 'waiting']); expect([of('c').state, of('c').move]).toEqual(['missing', 'worker']);
  });
  it('names no health item to a supervisor, and says nothing once it is on file', () => {
    const open = file({ clearance: [need('tb', 'TB test')] }).items; expect(JSON.stringify(withoutHealth(open))).not.toMatch(/TB|tb_test/); expect(withoutHealth(open)).toHaveLength(1);
    expect(withoutHealth(file({ credentials: [cred('t', 'tb_test')] }).items)).toEqual([]);
  });
});
