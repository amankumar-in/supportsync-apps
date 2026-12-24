// Re-check rules per payer and program (ELIG-086, ELIG-098): how often members are asked about, at what hour, and how long an
// answer counts before a task asks for a new one. As in the leading eligibility products, a rule narrows the agency's defaults.

/** One rule. Without a program it covers every member of the payer. */
export interface RecheckRule {
  id: string; payerId: string; programId: string | null;
  /** 'none' leaves only the interval. 'before_visit' looks every day at the visits of the coming business days. */
  every: 'none' | 'daily' | 'weekly' | 'monthly' | 'before_visit';
  /** Weekly: 0 is Sunday. Monthly: the day of the month. */
  day: number | null; daysBefore: number | null; hour: number;
  /** A check counts this many days. Empty: what the payer or the agency says. */
  intervalDays: number | null; on: boolean;
}

export const EVERY = ['none', 'daily', 'weekly', 'monthly', 'before_visit'] as const;
const int = (v: unknown, min: number, max: number): number | null => (Number.isInteger(v) && (v as number) >= min && (v as number) <= max ? v as number : null);

export function readRules(raw: unknown): RecheckRule[] {
  if (!Array.isArray(raw)) return [];
  return (raw as Array<Record<string, unknown>>).flatMap((r) => {
    const every = EVERY.find((e) => e === r.every);
    if (typeof r.id !== 'string' || typeof r.payerId !== 'string' || !every) return [];
    return [{ id: r.id, payerId: r.payerId, programId: typeof r.programId === 'string' ? r.programId : null, every, day: int(r.day, 0, 28), daysBefore: int(r.daysBefore, 1, 14), hour: int(r.hour, 0, 23) ?? 5, intervalDays: int(r.intervalDays, 1, 365), on: r.on !== false }];
  });
}

/** Whether a rule runs on this day at this hour. */
export function ruleDue(rule: RecheckRule, today: string, hour: number): boolean {
  if (!rule.on || rule.every === 'none' || hour < rule.hour) return false;
  if (rule.every === 'weekly') return new Date(`${today}T00:00:00Z`).getUTCDay() === (rule.day ?? 1);
  if (rule.every === 'monthly') return Number(today.slice(8, 10)) === (rule.day || 1);
  return true;
}

/** The interval for a member of this payer in these programs: the rule for the program, then the rule for the payer. */
export function intervalFor(rules: RecheckRule[], payerId: string, programIds: string[]): number | null {
  const mine = rules.filter((r) => r.on && r.payerId === payerId && r.intervalDays !== null);
  const narrow = mine.filter((r) => r.programId !== null && programIds.includes(r.programId)).map((r) => r.intervalDays!);
  return narrow.length ? Math.min(...narrow) : mine.find((r) => r.programId === null)?.intervalDays ?? null;
}
