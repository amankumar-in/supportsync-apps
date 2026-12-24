// Sends one real secure email from a release, to check the email service end to end. It goes the way a staff member's does: a made-up member, a
// conversation, the sending rules, the outbox the running server sends from. Only a demo or practice agency, and only to the first address in
// MAIL_TEST_RECIPIENTS, so it can reach nobody else.
// Usage: node dist/scripts/send-test-email.js <agency short name>
import '../db/as-script.js';
import { randomBytes } from 'node:crypto';
import '../objects/index.js';
import '../modules/billing/index.js';
import { pool, query } from '../db/client.js';
import { enterAgency } from '../db/scope.js';
import { env } from '../env.js';
import type { AgencyRow, Ctx } from '../lib/context.js';
import { createRecord } from '../platform/engine.js';
import { isFictionalOnly } from '../modules/platform-console/tenant-info.js';
import { createThread, sendMessage, setVerified } from '../modules/messaging/service.js';

async function main(): Promise<string> {
  const to = (env.MAIL_TEST_RECIPIENTS ?? '').split(',')[0]?.trim().toLowerCase();
  if (!to) return 'Set MAIL_TEST_RECIPIENTS first: the test goes to its first address.';
  const [agency] = await query<AgencyRow>(`select * from agency where slug = $1`, [process.argv[2] ?? '']);
  if (!agency) return 'Name a demo or practice agency by its short name, for example: node dist/scripts/send-test-email.js demo-agency';
  if (!isFictionalOnly(agency)) return 'This agency holds real records. Use a demo or practice agency.';
  enterAgency(agency.id);
  const [m] = await query<{ id: string; user_id: string; name: string; email: string; role_id: string; key: string; role: string; record_access: Ctx['role']['record_access']; permissions: string[] }>(
    `select m.id, m.user_id, u.name, u.email, r.id as role_id, r.key, r.name as role, r.record_access, r.permissions from membership m join "user" u on u.id = m.user_id join role r on r.id = m.role_id
      where m.agency_id = $1 and m.status = 'active' and coalesce(r.based_on, r.key) = 'agency_admin' order by m.created_at limit 1`, [agency.id]);
  if (!m) return 'This agency has no administrator to send as.';
  const permissions = new Set(m.permissions);
  const ctx: Ctx = { user: { id: m.user_id, name: m.name, email: m.email }, agency, membership: { id: m.id, role_id: m.role_id, team_id: null, title: null, credentials: null, preferences: {} }, role: { id: m.role_id, key: m.key, name: m.role, record_access: m.record_access }, permissions, can: (p) => permissions.has(p), ip: 'script', userAgent: 'send-test-email' };
  const [known] = await query<{ id: string }>(`select id from o_member where agency_id = $1 and lower(email) = $2 and first_name = 'ZZTEST' and ok_email and deleted_at is null limit 1`, [agency.id, to]);
  const member = known ?? await createRecord(ctx, 'member', { first_name: 'ZZTEST', last_name: 'Mail Check', date_of_birth: '1980-01-01', status: 'active', email: to, ok_email: true });
  await setVerified(ctx, { object: 'member', id: member.id, channel: 'email', verified: true, how: 'Test address set for the server' });
  const thread = await createThread(ctx, { person: { object: 'member', id: member.id }, subject: 'Email check' });
  const password = randomBytes(9).toString('base64url');
  const result = await sendMessage(ctx, thread.id, { channel: 'email', secure: { days: 7, password }, subject: 'Email check', body: 'This is a test of secure email. Nothing needs to be done.' } as never);
  if (result.outcome === 'blocked') return `Not sent. ${result.reasons.join(' ')}`;
  return `Queued for ${to}${result.sendAt ? `, held until ${String(result.sendAt)}` : ''}. The running server sends it within a minute. Password for the page: ${password}`;
}

console.log(await main());
await pool.end();
