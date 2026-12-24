// Lists of the billing screens that are worked out and not records of one type, as CSV, Excel or PDF: open balances, member accounts and expected charges.
// Each is made by the function of its screen, so it shows what the person may see, and the export is in the audit trail.
import { count } from '../../lib/words.js';
import { assertExport } from '../../platform/record-rights.js';
import { z } from 'zod';
import { agencyToday } from '../../lib/agency-date.js';
import type { Ctx } from '../../lib/context.js';
import { forbidden } from '../../lib/errors.js';
import { runAction } from '../../platform/actions.js';
import { audit } from '../../platform/audit.js';
import { CONTENT_TYPES, listAs, type ExportFormat } from '../reports/export.js';
import { memberAccounts } from './member-billing.js';
import { hideRates } from './rates-hidden.js';

/** The answer the screen gets: without amounts for a role that does not show them. */
const answer = async (ctx: Ctx, name: string, asked: unknown) => hideRates(async () => ctx, await runAction(ctx, name, asked));
type Column<T> = [string, string, (row: T) => unknown];
interface ListFile { title: string; key: string; table: (ctx: Ctx, asked: Record<string, unknown>) => Promise<{ header: string[]; types: string[]; rows: unknown[][] }> }
const table = <T>(rows: T[], columns: Array<Column<T>>) => ({ header: columns.map((c) => c[0]), types: columns.map((c) => c[1]), rows: rows.map((r) => columns.map((c) => c[2](r))) });

interface Balance { number: string; member_name: string; payer_name: string | null; claim_number: string | null; service_date: string; service_code: string | null; charge: number | null; balance: number | null; self_pay: boolean; age_days: number }
interface Visit { start: string; member: string; member_number: string; code: string | null; modifiers: string[]; units: number | null; payer: string | null; site: string | null; charge: number | null; expected: number | null; missing: string | null }

export const LIST_FILES: Record<string, ListFile> = {
  'open-balances': { title: 'Open balances', key: 'service_line', table: async (ctx, asked) => {
    const { balances } = (await answer(ctx, 'list_open_balances', asked)) as { balances: Balance[] };
    return table(balances, [['Member', 'text', (r) => r.member_name], ['Charge number', 'text', (r) => r.number], ['Service date', 'date', (r) => r.service_date], ['Service', 'text', (r) => r.service_code], ['Age in days', 'number', (r) => r.age_days], ['Owed by', 'text', (r) => (r.self_pay ? 'Member' : r.payer_name)], ['Claim', 'text', (r) => r.claim_number], ['Charge', 'currency', (r) => r.charge], ['Balance', 'currency', (r) => r.balance]]);
  } },
  'member-accounts': { title: 'Member accounts', key: 'member', table: async (ctx) => {
    const { accounts } = await memberAccounts(ctx);
    return table(accounts, [['Member', 'text', (r) => r.name], ['Member number', 'text', (r) => r.number], ['Charges', 'number', (r) => r.charges], ['Oldest charge in days', 'number', (r) => (r.charges ? r.oldest_days : null)], ['Prior system', 'currency', (r) => r.prior_total], ['Credit', 'currency', (r) => r.unapplied_credit], ['Balance due', 'currency', (r) => r.owes]]);
  } },
  'expected-charges': { title: 'Expected charges', key: 'calendar_event', table: async (ctx, asked) => {
    const { visits } = (await answer(ctx, 'get_expected_charges', asked)) as { visits: Visit[] };
    return table(visits, [['Visit', 'datetime', (v) => v.start], ['Member', 'text', (v) => v.member], ['Member number', 'text', (v) => v.member_number], ['Service', 'text', (v) => [v.code, ...v.modifiers].filter(Boolean).join(' ')], ['Units', 'number', (v) => v.units], ['Payer', 'text', (v) => v.payer], ['Site', 'text', (v) => v.site], ['Charge', 'currency', (v) => v.charge], ['Expected payment', 'currency', (v) => v.expected], ['Missing', 'text', (v) => v.missing]]);
  } },
};

export async function listFile(ctx: Ctx, list: string, body: unknown): Promise<{ buffer: Buffer; fileName: string; contentType: string }> {
  assertExport(ctx, 'service_line');
  const { format, ...asked } = z.object({ format: z.enum(['csv', 'xlsx', 'pdf']) }).loose().parse(body ?? {}); const what = LIST_FILES[list]!;
  const t = await what.table(ctx, asked); const phi = t.rows.length > 0;
  const buffer = await listAs({ title: what.title, ...t, phi, agencyName: ctx.agency.name, preparedBy: ctx.user.name, timezone: ctx.agency.timezone }, format as ExportFormat);
  await audit({ agencyId: ctx.agency.id, userId: ctx.user.id, userName: ctx.user.name, action: 'export', rows: t.rows.length, object: what.key, summary: `Exported ${count(t.rows.length, 'row')} of ${what.title.toLowerCase()} as ${format === 'xlsx' ? 'Excel' : format.toUpperCase()}`, ip: ctx.ip, userAgent: ctx.userAgent });
  return { buffer, fileName: `${list}${phi ? '-PHI' : ''}-${agencyToday(ctx)}.${format}`, contentType: CONTENT_TYPES[format as ExportFormat] };
}
