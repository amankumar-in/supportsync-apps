import { describe, expect, it } from 'vitest';
import { normalizeRouting as normalize, routeVisitor, routingProblem, type Routing } from '../../src/modules/scheduling/booking-routing.js';
import { DEFAULT_TEMPLATE, projectHealth, templateProblem } from '../../src/modules/platform-console/onboarding/template.js';

const normalizeRouting = (raw: unknown) => normalize(raw) as Routing;
const DEMO = '11111111-1111-4111-8111-111111111111'; const CALL = '22222222-2222-4222-8222-222222222222';
const questions = [
  { key: 'kind', label: 'Kind', type: 'dropdown', required: true, options: ['Agency', 'Consultant', 'Member'], before: true },
  { key: 'programs', label: 'Programs', type: 'multiselect', required: false, options: ['ECM', 'Doula'], before: true },
  { key: 'late', label: 'Later', type: 'text', required: false },
] as Parameters<typeof routingProblem>[1];

describe('sending a visitor to the right place', () => {
  const routing = normalizeRouting({ rules: [
    { when: [{ question: 'kind', in: ['Member'] }], go: { to: 'contact' } },
    { when: [{ question: 'kind', in: ['Agency'] }, { question: 'programs', in: ['ECM'] }], match: 'all', go: { to: 'type', appointment_type_id: DEMO } },
    { when: [{ question: 'kind', in: ['Consultant'] }, { question: 'programs', in: ['Doula'] }], match: 'any', go: { to: 'type', appointment_type_id: CALL } },
  ], otherwise: { to: 'any' } });
  it('uses the first rule that fits, and the rest when none does', () => {
    expect(routeVisitor(routing, { kind: 'Member' })).toEqual({ to: 'contact' });
    expect(routeVisitor(routing, { kind: 'Agency', programs: ['Doula', 'ECM'] })).toEqual({ to: 'type', appointment_type_id: DEMO });
    expect(routeVisitor(routing, { kind: 'Agency', programs: ['Doula'] })).toEqual({ to: 'type', appointment_type_id: CALL });
    expect(routeVisitor(routing, { kind: 'Agency' })).toEqual({ to: 'any' });
    expect(routeVisitor(normalizeRouting(null), {})).toEqual({ to: 'any' });
  });
  it('refuses a rule that could never work', () => {
    expect(routingProblem(routing, questions, [DEMO, CALL])).toBeNull();
    expect(routingProblem(routing, questions, [DEMO])).toBeTruthy();
    expect(routingProblem(normalizeRouting({ rules: [{ when: [{ question: 'late', in: ['x'] }], go: { to: 'contact' } }], otherwise: { to: 'any' } }), questions, [DEMO])).toBeTruthy();
    expect(routingProblem(normalizeRouting({ rules: [{ when: [{ question: 'kind', in: ['Nobody'] }], go: { to: 'contact' } }], otherwise: { to: 'any' } }), questions, [DEMO])).toBeTruthy();
  });
});

describe('onboarding plan', () => {
  const task = (status: 'not_started' | 'done', due_on: string | null) => ({ status, due_on });
  it('is late after a week, or once the go-live date has passed', () => {
    expect(projectHealth([task('not_started', '2026-12-20')], '2027-01-20', '2026-12-20')).toBe('on_track');
    expect(projectHealth([task('not_started', '2026-12-19')], '2027-01-20', '2026-12-20')).toBe('at_risk');
    expect(projectHealth([task('not_started', '2026-12-12')], '2027-01-20', '2026-12-20')).toBe('late');
    expect(projectHealth([task('not_started', '2027-01-30')], '2026-12-19', '2026-12-20')).toBe('late');
    expect(projectHealth([task('done', '2026-12-01')], '2027-01-20', '2026-12-20')).toBe('on_track');
  });
  it('has a standard template that can be saved, and refuses a broken one', () => {
    expect(templateProblem(DEFAULT_TEMPLATE)).toBeNull();
    expect(templateProblem([])).toBeTruthy();
    expect(templateProblem([{ key: 'a', name: 'A', tasks: [{ key: 'x', title: 'X', side: 'client', day: 400 }] }])).toMatch(/due day/);
  });
});
