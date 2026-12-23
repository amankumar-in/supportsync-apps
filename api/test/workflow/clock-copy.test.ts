// What a person may do with a deadline that rests on somebody else's rule. Every name here is fictional.
import { describe, expect, it, vi } from 'vitest';
// The rules stand beside the server's settings, which have to be there as they load.
vi.hoisted(() => Object.assign(process.env, { DATABASE_URL: process.env.TEST_DATABASE_URL ?? 'postgres://localhost/none', BETTER_AUTH_SECRET: 'test-only-secret-0123456789-0123456789', BETTER_AUTH_URL: 'http://localhost:3100', NODE_ENV: 'test' }));
import { refusals } from '../../src/modules/workflow/guard.js';
import type { ClockDef, WorkflowBody } from '../../src/modules/workflow/types.js';

const clock = (over: Partial<ClockDef>): ClockDef => ({ key: 'c', name: 'ZZTEST decision', label: 'PLAN', confirmed: true, amount: 5, unit: 'days', direction: 'after', anchor: { type: 'start' }, text: 'ZZTEST plan letter', ...over } as ClockDef);
const body = (c: ClockDef): WorkflowBody => ({ phases: [], lanes: [], steps: [], clocks: [c], responsibilities: [], start: [] } as unknown as WorkflowBody);

describe('deadlines that are not the agency’s to move', () => {
  for (const label of ['LAW', 'PLAN'] as const) {
    it(`lets a ${label} deadline be made stricter, never longer or removed (TASK-135)`, () => {
      const standard = body(clock({ label }));
      expect(refusals(body(clock({ label, amount: 3 })), standard)).toEqual([]);
      expect(refusals(body(clock({ label, amount: 9 })), standard).map((r) => r.id)).toEqual(['clock:c:longer']);
      expect(refusals({ ...standard, clocks: [] }, standard).map((r) => r.id)).toEqual(['clock:c:removed']);
      expect(refusals(body(clock({ label: 'AGENCY' })), standard).map((r) => r.id)).toContain('clock:c:source');
    });
  }
  it('leaves an agency’s own setting to the agency', () => {
    expect(refusals(body(clock({ label: 'AGENCY', amount: 30 })), body(clock({ label: 'AGENCY' })))).toEqual([]);
  });
  it('copies a workflow for another plan with nothing confirmed (TASK-138)', async () => {
    // The copy is made in the web app, whose shared code looks for the browser's store as it loads.
    vi.stubGlobal('localStorage', { getItem: () => null, setItem: () => {}, removeItem: () => {} });
    vi.stubGlobal('sessionStorage', { getItem: () => null, setItem: () => {}, removeItem: () => {} });
    vi.stubGlobal('window', { addEventListener: () => {}, location: { pathname: '/', search: '' }, localStorage: { getItem: () => null }, matchMedia: () => ({ matches: false, addEventListener: () => {} }) });
    const { unconfirmCopy } = await import(new URL('../../../web/src/modules/workflow/builder/files.ts', import.meta.url).pathname) as { unconfirmCopy: (b: WorkflowBody) => WorkflowBody };
    const copy = unconfirmCopy(body(clock({ confirmationNote: 'Contract section 4' })));
    expect(copy.clocks).toMatchObject([{ confirmed: false, confirmationNote: undefined }]);
  });
});
