// Before anyone can sign in to the console, whoever runs the server can set who gives demos and when, once:
//   DEMO_HOURS="first@example.org,second@example.org; America/Los_Angeles; mon-fri 09:00-12:00,13:00-17:00; sat 10:00-12:00"
// The accounts must exist. It makes the sales workspace when there is none. It does nothing once somebody has set demo hours, and the console's
// Demo hours page changes them as usual. Nothing is guessed: a setting with any part wrong changes nothing.
import { query } from '../../db/client.js';
import { inAgency } from '../../db/scope.js';
import { env } from '../../env.js';
import { now } from '../../lib/clock.js';
import { isValidTimeZone } from '../scheduling/tz.js';
import { consoleAudit, OPERATOR_KEYS, type Operator } from './access.js';
import { companyAgency, ensureCompanyWorkspace, joinCompany } from './sales/company.js';
import type { Hours } from './sales/demos.js';
import { onlySales } from './sales/door.js';

export type DemoHoursResult = 'none' | 'set' | 'done_before' | 'hours_exist' | 'no_account' | 'not_in_sales' | 'not_valid';
const ACTION = 'sales.server_demo_hours';
const DAYS = ['mon', 'tue', 'wed', 'thu', 'fri', 'sat', 'sun'] as const;
const TIME = /^([01]\d|2[0-3]):[0-5]\d$/;

export function readDemoHours(setting: string): { emails: string[]; zone: string; hours: Hours } | null {
  const [who = '', zone = '', ...days] = setting.split(';').map((x) => x.trim()).filter((x, i, all) => x || i < all.length - 1);
  const emails = [...new Set(who.split(',').map((x) => x.trim().toLowerCase()).filter(Boolean))];
  if (!emails.length || !emails.every((e) => /^[^@\s=]+@[^@\s=]+\.[^@\s=]+$/.test(e)) || !isValidTimeZone(zone) || !days.length) return null;
  const hours: Hours = {};
  for (const line of days) {
    const [span = '', times = '', ...more] = line.split(/\s+/); const [from = '', to = from] = span.toLowerCase().split('-');
    const a = DAYS.indexOf(from as (typeof DAYS)[number]); const b = DAYS.indexOf(to as (typeof DAYS)[number]);
    const blocks = times.split(',').map((t) => { const [start = '', end = '', ...rest] = t.split('-'); return !rest.length && TIME.test(start) && TIME.test(end) && start < end ? { start, end } : null; });
    if (more.length || a < 0 || b < a || blocks.length > 4 || blocks.some((x, i) => !x || (i > 0 && blocks[i - 1]!.end > x.start))) return null;
    for (const day of DAYS.slice(a, b + 1)) { if (hours[day]) return null; hours[day] = blocks as Array<{ start: string; end: string }>; }
  }
  return { emails, zone, hours };
}

/** The week that making the sales workspace gives its maker. Nobody chose it, so it does not count as hours that were set. */
const automatic = (hours: unknown): boolean => { const h = (hours ?? {}) as Record<string, Array<{ start: string; end: string }> | undefined>; return DAYS.every((d, i) => (i < 5 ? h[d]?.length === 1 && h[d]![0]!.start === '09:00' && h[d]![0]!.end === '17:00' : !h[d]?.length)); };

export async function demoHoursFromServer(setting = env.DEMO_HOURS): Promise<DemoHoursResult> {
  if (!setting?.trim()) return 'none';
  const read = readDemoHours(setting); if (!read) { console.error('DEMO_HOURS is not valid. Use "account email; time zone; mon-fri 09:00-17:00". Nothing was set.'); return 'not_valid'; }
  const before = await companyAgency();
  if (before && (await query(`select 1 from pc_audit where action = $1 and target = $2 limit 1`, [ACTION, before.id])).length) return 'done_before';
  // Saved on the console's Demo hours page since this workspace was made.
  if (before && (await query(`select 1 from pc_audit where action in ('demo.hours', 'demo.rules') and at >= (select created_at from agency where id = $1) limit 1`, [before.id])).length) return 'hours_exist';
  const people: Array<{ id: string; name: string; email: string; role: string | null; keys: string[] | null }> = [];
  for (const email of read.emails) {
    const [u] = await query<{ id: string; name: string; email: string; role: string | null; keys: string[] | null }>(`select u.id, u.name, u.email, a.role, o.keys from "user" u left join platform_admin a on a.user_id = u.id left join pc_operator o on o.user_id = u.id where lower(u.email) = $1`, [email]);
    if (!u) { console.error('DEMO_HOURS names an account that does not exist. Nothing was set.'); return 'no_account'; }
    people.push(u);
  }
  // Demos are part of our own sales: the setting names who gives them, and never lets anybody in.
  if ((await onlySales(people)).length < people.length) { console.error('DEMO_HOURS names an account without the sales permission of the console. Give it on the Operators page or with OPERATOR_GRANT. Nothing was set.'); return 'not_in_sales'; }
  if (before && (await inAgency(before.id, () => query<{ hours: unknown }>(`select hours from o_staff_availability where agency_id = $1 and deleted_at is null and coalesce(status, 'active') = 'active'`, [before.id]))).some((r) => !automatic(r.hours))) return 'hours_exist';

  const first = people[0]!;
  const operator: Operator = { user: { id: first.id, name: first.name, email: first.email } as Operator['user'], role: 'admin', title: null, keys: new Set(Object.keys(OPERATOR_KEYS)), scopeAgencyId: null, ip: '', userAgent: 'server', can: () => true };
  const companyId = before?.id ?? (await ensureCompanyWorkspace(operator)).id;
  // Each host gets a place in the sales workspace: the run of it for who may change sales settings, the pipeline and calendar otherwise.
  for (const p of people) {
    const [has] = await inAgency(companyId, () => query(`select 1 from membership where agency_id = $1 and user_id = $2 and status = 'active'`, [companyId, p.id]));
    if (!has) await joinCompany(companyId, p.id, p.role === 'admin' || p.keys?.includes('sales.settings') ? 'agency_admin' : 'outreach_marketing');
  }
  await query(`update agency set timezone = $2, updated_at = $3 where id = $1`, [companyId, read.zone, now()]);
  const demos = await import('./sales/demos.js');
  await demos.inSales(operator, async (sales) => {
    for (const p of people) await demos.saveHours(sales, p.id, read.hours);
    await demos.setHosts(sales, people.map((p) => p.id));
  });
  await consoleAudit(null, { action: ACTION, area: 'sales', target: companyId, summary: `Demo hours were set from the server’s configuration, in ${read.zone}, for ${people.map((p) => p.email).join(', ')}.`, after: { hours: read.hours } });
  return 'set';
}
