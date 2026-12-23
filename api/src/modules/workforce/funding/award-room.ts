// Whether a cost fits an award: its date inside the grant period, its amount inside what is left of the budget line and of the award (BILL-263).
// Spending entries, imported spending and services charged to the grant all use up the same budget, so every way in asks here.
import type { HookContext } from '../../../platform/types.js';

type Q = HookContext['query'];
const usd = (v: number) => v.toLocaleString('en-US', { style: 'currency', currency: 'USD' });
const usDate = (iso: string) => `${iso.slice(5, 7)}/${iso.slice(8, 10)}/${iso.slice(0, 4)}`;
export interface Cost { date?: string | null; amount: number; budgetLineId?: string | null; /** The entry being changed: its old amount does not count. */ except?: string | null; /** Amounts of the same import that come before this one. */ also?: Array<{ budgetLineId: string | null; amount: number }> }

/** What was spent and charged, by budget line. */
export const usedSql = `select e.budget_line_id, e.amount, e.id from o_grant_expense e where e.agency_id = $1 and e.grant_id = $2 and e.deleted_at is null
  union all select a.budget_line_id, a.amount, a.id from o_grant_allocation a where a.agency_id = $1 and a.grant_id = $2 and a.deleted_at is null and a.removed_at is null and a.kind = 'charged_to'`;

/** The plain reason a cost cannot go on this grant, or null. Money coming back (a minus amount) always fits. */
export async function awardProblem(q: Q, agencyId: string, grantId: string, cost: Cost): Promise<{ field: 'date' | 'amount' | 'budget_line_id'; message: string } | null> {
  const [g] = await q<{ from: string | null; to: string | null; award: number | null }>(`select period_start::text as from, period_end::text as to, award_amount::float as award from o_grant where agency_id = $1 and id = $2 and deleted_at is null`, [agencyId, grantId]); if (!g) return null;
  const day = cost.date?.slice(0, 10);
  if (day && g.from && day < g.from) return { field: 'date', message: `The grant period starts on ${usDate(g.from)}.` };
  if (day && g.to && day > g.to) return { field: 'date', message: `The grant period ended on ${usDate(g.to)}.` };
  if (!(cost.amount > 0)) return null;
  const lines = await q<{ id: string; name: string; budgeted: number }>(`select id, name, coalesce(budgeted, 0)::float as budgeted from o_grant_budget_line where agency_id = $1 and grant_id = $2 and deleted_at is null`, [agencyId, grantId]);
  const line = lines.find((l) => l.id === cost.budgetLineId); if (lines.length && !line) return { field: 'budget_line_id', message: cost.budgetLineId ? 'Select a budget line of this grant.' : 'Budget line is required.' };
  const used = [...(await q<{ budget_line_id: string | null; amount: number | null; id: string }>(usedSql, [agencyId, grantId])).filter((u) => u.id !== cost.except).map((u) => ({ budgetLineId: u.budget_line_id, amount: Number(u.amount ?? 0) })), ...(cost.also ?? [])];
  const left = (budget: number, of: typeof used) => Math.round((budget - of.reduce((n, u) => n + u.amount, 0)) * 100) / 100; const say = (what: string, rest: number) => ({ field: 'amount' as const, message: rest > 0 ? `${what[0]!.toUpperCase()}${what.slice(1)} has ${usd(rest)} left.` : `Nothing is left of ${what}.` });
  if (line) { const rest = left(line.budgeted, used.filter((u) => u.budgetLineId === line.id)); if (cost.amount > rest) return say(`the budget line ${line.name}`, rest); }
  if (g.award !== null && g.award > 0) { const rest = left(g.award, used); if (cost.amount > rest) return say('the award', rest); }
  return null;
}
