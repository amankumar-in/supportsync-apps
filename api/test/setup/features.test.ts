// The order that decides whether a feature can be used, and what may never have a switch.
import { beforeAll, describe, expect, it } from 'vitest';
import { existsSync, readFileSync } from 'node:fs';

describe('feature switches and protected rules', () => {
  beforeAll(async () => { Object.assign(process.env, { DATABASE_URL: process.env.TEST_DATABASE_URL ?? 'postgres://localhost/none', BETTER_AUTH_SECRET: 'test-only-secret-0123456789-0123456789', BETTER_AUTH_URL: 'http://localhost:4310', NODE_ENV: 'test', DISABLE_JOBS: 'true' }); await import('../../src/objects/index.js'); });
  it('stops at the first no, always in the same order', async () => {
    const { decide, ORDER } = await import('../../src/modules/setup/features.js'); expect(ORDER).toEqual(['off_switch', 'package', 'agreement', 'go_live', 'role', 'agency']);
    expect(decide({ agency: 'off', package: 'not bought', role: null })).toMatchObject({ on: false, stopped_by: 'package', message: 'not bought' }); expect(decide({ agency: 'off', role: null, package: null }).stopped_by).toBe('agency'); expect(decide({ role: null, agency: null })).toMatchObject({ on: true, stopped_by: null });
  });
  it('has no switch over anything a member does, a duty or a protection', async () => {
    const { FEATURES, withoutOff } = await import('../../src/platform/features.js'); const { getObject } = await import('../../src/platform/registry.js');
    const never = ['member', 'episode', 'referral', 'note', 'consent', 'document', 'grievance', 'incident_report', 'privacy_incident', 'records_request', 'legal_hold', 'disclosure', 'conversation', 'message', 'signature_request', 'allergy', 'medication', 'med_order', 'safety_plan', 'care_plan', 'task', 'authorization', 'charge', 'claim'];
    for (const f of FEATURES) for (const o of f.objects) { expect(getObject(o), `${f.key}: ${o}`).toBeTruthy(); expect(never, `${f.key} would stop ${o}`).not.toContain(o); }
    // A type that also holds other work is only stopped for the kind that belongs to the feature.
    expect(FEATURES.filter((f) => f.objects.includes('calendar_event')).every((f) => f.when)).toBe(true);
    const can = new Set(['campaign.view', 'campaign.export', 'campaign.print', 'campaign.create', 'campaign.edit', 'member.edit']); withoutOff({ settings: { features: { campaigns: { on: false } } } }, can, new Map()); expect([...can].sort()).toEqual(['campaign.export', 'campaign.print', 'campaign.view', 'member.edit']);
  });
  it('names for every protected rule a test that is really there', async () => {
    const { GUARDRAILS, SOURCES } = await import('../../src/platform/guardrails.js');
    for (const [key, g] of Object.entries(GUARDRAILS)) { const file = new URL(`../${g.test[0]}`, import.meta.url); expect(existsSync(file), `${key}: ${g.test[0]}`).toBe(true); expect(readFileSync(file, 'utf8').includes(g.test[1]), `${key}: “${g.test[1]}”`).toBe(true); expect(SOURCES[g.source]).toBeTruthy(); expect(g.cite.length).toBeGreaterThan(5); }
  });
});
