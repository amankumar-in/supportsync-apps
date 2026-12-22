// Screening a visitor before a booking page shows any times: some questions come first, and the page's rules send the
// person to one kind of appointment, to all of them, or to a request that staff answer. No database, so it can be tested alone.

export interface BookingQuestion { key: string; label: string; type: string; required: boolean; options?: string[]; /** Asked before the times are shown. */ before?: boolean }
export interface RoutingRule { when: Array<{ question: string; in: string[] }>; match?: 'all' | 'any'; go: Destination }
export type Destination = { to: 'any' } | { to: 'type'; appointment_type_id: string } | { to: 'contact' };
export interface Routing { rules: RoutingRule[]; otherwise: Destination }

export const answerValues = (value: unknown): string[] =>
  value === true ? ['Yes'] : value === false ? ['No'] : Array.isArray(value) ? value.map(String) : value === null || value === undefined || value === '' ? [] : [String(value)];

/** The first rule that fits decides. Without a rule that fits, the page's own "otherwise" does. */
export function routeVisitor(routing: Routing | null | undefined, answers: Record<string, unknown>): Destination {
  for (const rule of routing?.rules ?? []) {
    if (!rule.when.length) continue;
    const fits = (c: { question: string; in: string[] }) => answerValues(answers[c.question]).some((v) => c.in.includes(v));
    if (rule.match === 'any' ? rule.when.some(fits) : rule.when.every(fits)) return rule.go;
  }
  return routing?.otherwise ?? { to: 'any' };
}

/** Checks a page's rules before they are saved. Returns the reason they cannot be, or null. */
export function routingProblem(routing: Routing, questions: BookingQuestion[], typeIds: string[]): string | null {
  const first = new Map(questions.filter((q) => q.before).map((q) => [q.key, q]));
  const badType = (d: Destination) => d.to === 'type' && !typeIds.includes(d.appointment_type_id);
  for (const [i, rule] of routing.rules.entries()) {
    if (!rule.when.length) return `Rule ${i + 1} needs a question and at least one answer.`;
    for (const c of rule.when) {
      const q = first.get(c.question);
      if (!q) return `Rule ${i + 1} uses a question that is not asked before the times are shown.`;
      if (!c.in.length) return `Rule ${i + 1} needs at least one answer for "${q.label}".`;
      const gone = q.options?.length ? c.in.find((v) => !q.options!.includes(v)) : undefined;
      if (gone) return `Rule ${i + 1} uses the answer "${gone}", which "${q.label}" no longer offers.`;
    }
    if (badType(rule.go)) return `Rule ${i + 1} sends people to an appointment type that is not on this page.`;
  }
  return badType(routing.otherwise) ? 'The last rule sends people to an appointment type that is not on this page.' : null;
}

const destination = (raw: unknown): Destination => {
  const d = (raw ?? {}) as { to?: string; appointment_type_id?: unknown };
  return d.to === 'contact' ? { to: 'contact' } : d.to === 'type' ? { to: 'type', appointment_type_id: String(d.appointment_type_id ?? '') } : { to: 'any' };
};
/** Reads stored or submitted rules into the one shape the rest of the code uses. */
export function normalizeRouting(raw: unknown): Routing | null {
  if (!raw || typeof raw !== 'object') return null;
  const r = raw as { rules?: unknown; otherwise?: unknown };
  const rules = (Array.isArray(r.rules) ? r.rules : []).slice(0, 30).map((x) => {
    const rule = x as { when?: unknown; match?: string; go?: unknown };
    return {
      when: (Array.isArray(rule.when) ? rule.when : []).slice(0, 10).map((c) => ({ question: String((c as { question?: unknown }).question ?? ''), in: (Array.isArray((c as { in?: unknown }).in) ? (c as { in: unknown[] }).in : []).map(String) })),
      match: rule.match === 'any' ? 'any' as const : 'all' as const, go: destination(rule.go),
    };
  });
  return { rules, otherwise: destination(r.otherwise) };
}
