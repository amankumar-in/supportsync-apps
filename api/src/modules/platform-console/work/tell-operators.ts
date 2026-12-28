// Emails to Operators about work of their own in the console: a document that ends, a playbook that began by itself. They leave from SupportSync's own workspace, like the
// reminders of Upkeep, and only to people who are still Operators. Precedent: PagerDuty, which tells the owner of a task and nobody else.
import { query } from '../../../db/client.js';
import { DEFAULT_ZONE, dayIn } from '../../../lib/agency-date.js';
import { now } from '../../../lib/clock.js';
import { badRequest } from '../../../lib/errors.js';
import { button, mailIn } from '../../messaging/mail.js';
import { publicBaseUrl } from '../../scheduling/access.js';

/** Operators who work for all agencies, or also those of one agency. An account that ended is left out. */
export const operatorsFor = (agencyId: string | null = null) => query<{ value: string; label: string }>(
  `select u.id as value, u.name as label from platform_admin a join "user" u on u.id = a.user_id left join pc_operator o on o.user_id = a.user_id where (o.scope_agency_id is null or o.scope_agency_id = $2::uuid) and (o.ends_on is null or o.ends_on >= $1) order by u.name`, [dayIn(DEFAULT_ZONE), agencyId]);
export async function assertOperator(id: string | null | undefined, agencyId: string | null = null): Promise<void> { if (id && !(await operatorsFor(agencyId)).some((p) => p.value === id)) throw badRequest('Choose an Operator from the list.'); }

export async function mailOperators(ids: Array<string | null | undefined>, title: string, text: string, open: { label: string; path: string }): Promise<number> {
  const wanted = [...new Set(ids.filter((x): x is string => Boolean(x)))]; if (!wanted.length) return 0;
  const [company] = await query<{ id: string }>(`select id from agency where settings->'platform'->>'company' = 'true' limit 1`); if (!company) return 0;
  const people = await query<{ email: string }>(`select u.email from platform_admin a join "user" u on u.id = a.user_id left join pc_operator o on o.user_id = a.user_id where a.user_id = any($1::text[]) and (o.ends_on is null or o.ends_on >= $2)`, [wanted, dayIn(DEFAULT_ZONE)]);
  const { queueOutbox } = await import('../../scheduling/tables.js');
  for (const p of people) await queueOutbox({ agencyId: company.id, channel: 'email', to: p.email, kind: 'operator_alert', meta: { staff: true }, at: now(), subject: `SupportSync: ${title}`, body: mailIn('en', title, text, button(open.label, `${publicBaseUrl()}${open.path}`)) });
  return people.length;
}
