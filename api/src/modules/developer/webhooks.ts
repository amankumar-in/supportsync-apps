// Webhooks: an agency gives a web address and the events it wants, and hears of each one. A call holds the event, the record type, the record's ID and the time. It is signed,
// tried again with growing pauses when the other system does not take it, listed with every try, and can be sent again by hand. An address that keeps failing is paused and
// the administrators are told. Precedent: Stripe's webhook endpoints (signature with a time, retries, rolling the secret, resending).
import { createHmac, randomBytes } from 'node:crypto';
import { request as httpsRequest } from 'node:https';
import { query } from '../../db/client.js';
import { across, inAgency } from '../../db/scope.js';
import { dayIn } from '../../lib/agency-date.js';
import { now } from '../../lib/clock.js';
import type { AgencyRow, Ctx } from '../../lib/context.js';
import { conflict, fieldError, notFound } from '../../lib/errors.js';
import { publicHttps, publicLookup } from '../../lib/public-address.js';
import { audit } from '../../platform/audit.js';
import { getRecord } from '../../platform/engine.js';
import { recordSetupChange, registerSetupItem } from '../../platform/setup-history.js';
import { agencyKey, seal, unseal } from '../migration/agency-key.js';
import { notifyMany, registerNotificationEvent } from '../messaging/notify.js';
import { reachesOutside } from '../platform-console/outside.js';
import { baaState } from '../workflow/destinations.js';
import { eventAboutMember, eventKnown, EVENTS, forgetListeners, objectsOf } from './events.js';
import { LIMITS } from './versions.js';

registerSetupItem({ kind: 'webhook', label: 'Webhook', permission: 'setup.integrations' });
registerNotificationEvent({ key: 'webhook.paused', group: 'Administration', label: 'A webhook is paused because its address does not answer', defaults: { email: 'instant' } });

/** The pauses before each new try, in minutes: nine tries in about three days. */
export const PAUSES = [1, 5, 30, 120, 360, 720, 1440, 1440] as const;
const TIMEOUT_MS = 10_000; const AT_ONCE = 20;
export interface WebhookRow { id: string; agency_id: string; name: string; url: string; organization_id: string | null; own_system: boolean; events: string[]; state: 'on' | 'paused'; paused_why: string | null; created_by: string; created_by_name: string; created_at: Date; updated_at: Date; last_ok_at: Date | null; failing_since: Date | null; old_until: Date | null }
const COLUMNS = 'id, agency_id, name, url, organization_id, own_system, events, state, paused_why, created_by, created_by_name, created_at, updated_at, last_ok_at, failing_since, old_until';
export async function webhookOf(ctx: Ctx, id: string): Promise<WebhookRow> { const [w] = await query<WebhookRow>(`select ${COLUMNS} from api_webhook where agency_id = $1 and id = $2 and deleted_at is null`, [ctx.agency.id, id]); if (!w) throw notFound('Webhook'); return w; }
export const webhooksOf = (agencyId: string) => query<WebhookRow & { organization: string | null; waiting: number; failed: number }>(
  `select ${COLUMNS.split(', ').map((c) => `w.${c}`).join(', ')}, (select o.name from o_organization o where o.agency_id = w.agency_id and o.id = w.organization_id) as organization, (select count(*)::int from api_delivery d where d.webhook_id = w.id and d.state = 'waiting') as waiting, (select count(*)::int from api_delivery d where d.webhook_id = w.id and d.state = 'failed') as failed
   from api_webhook w where w.agency_id = $1 and w.deleted_at is null order by w.name`, [agencyId]);

const newSecret = () => `whsec_${randomBytes(32).toString('base64url')}`;
const kept = async (agencyId: string, secret: string) => seal(await agencyKey(agencyId), Buffer.from(secret)); const opened = async (agencyId: string, sealed: Buffer) => unseal(await agencyKey(agencyId), sealed).toString();
/** t=<unix seconds>,v1=<HMAC-SHA256 of "t.body">. While a secret is being changed there are two v1, one for each. */
export function signatureOf(secrets: string[], body: string, at: Date): string { const t = Math.floor(at.getTime() / 1000); return [`t=${t}`, ...secrets.map((s) => `v1=${createHmac('sha256', s).update(`${t}.${body}`).digest('hex')}`)].join(','); }

export interface WebhookInput { name: string; url: string; organization_id?: string | null; own_system?: boolean; events: string[] }
async function mayHear(agency: AgencyRow, w: Pick<WebhookRow, 'organization_id' | 'own_system' | 'events'>): Promise<string | null> {
  if (w.own_system || !w.events.some(eventAboutMember)) return null; return (await baaState(agency.id, w.organization_id, dayIn(agency.timezone, now()))).current ? null : 'No business associate agreement with its organization is in effect.';
}
const said = async (ctx: Ctx, w: WebhookRow) => ({ Name: w.name, 'Web address': w.url, 'Run by': w.own_system ? 'The agency' : w.organization_id ? (await query<{ name: string }>(`select name from o_organization where agency_id = $1 and id = $2`, [ctx.agency.id, w.organization_id]))[0]?.name ?? '' : '', Events: w.events.join(', '), On: w.state === 'on' ? 'Yes' : 'No' });
export async function saveWebhook(ctx: Ctx, id: string | null, i: WebhookInput): Promise<{ webhook: WebhookRow; secret: string | null }> {
  const name = i.name.trim(); if (!name) throw fieldError('name', 'Name is required.'); const url = publicHttps(i.url); if (!url) throw fieldError('url', 'Web address: enter a public address that starts with https://.');
  const events = [...new Set(i.events)]; if (!events.length) throw fieldError('events', 'Choose at least one event.'); const odd = events.find((e) => !eventKnown(e)); if (odd) throw fieldError('events', `“${odd}” is not an event.`);
  const own = i.own_system === true; if (!own && !i.organization_id) throw fieldError('organization_id', 'Organization is required.'); if (!own) await getRecord(ctx, 'organization', i.organization_id!);
  const before = id ? await webhookOf(ctx, id) : null; const to = { organization_id: own ? null : i.organization_id!, own_system: own, events }; const no = await mayHear(ctx.agency, to); if (no) throw fieldError('organization_id', `Organization: ${no.charAt(0).toLowerCase()}${no.slice(1, -1)}, so it cannot hear of records about members.`);
  if ((await query(`select 1 from api_webhook where agency_id = $1 and deleted_at is null and lower(url) = lower($2) and id is distinct from $3`, [ctx.agency.id, url, id])).length) throw fieldError('url', 'Another webhook has this address. Add the events there.');
  const secret = before ? null : newSecret(); const v = [ctx.agency.id, name, url, to.organization_id, own, events, now()];
  const [w] = before ? await query<WebhookRow>(`update api_webhook set name = $2, url = $3, organization_id = $4, own_system = $5, events = $6, updated_at = $7 where agency_id = $1 and id = $8 returning ${COLUMNS}`, [...v, id])
    : await query<WebhookRow>(`insert into api_webhook (agency_id, name, url, organization_id, own_system, events, created_at, updated_at, secret, created_by, created_by_name) values ($1,$2,$3,$4,$5,$6,$7,$7,$8,$9,$10) returning ${COLUMNS}`, [...v, await kept(ctx.agency.id, secret!), ctx.user.id, ctx.user.name]);
  await recordSetupChange(ctx, { kind: 'webhook', item: w!.id, label: name, before: before ? await said(ctx, before) : null, after: await said(ctx, w!) }); forgetListeners(ctx.agency.id); return { webhook: w!, secret };
}
export async function rollSecret(ctx: Ctx, id: string, hours: number): Promise<string> {
  const w = await webhookOf(ctx, id); const secret = newSecret(); const ends = hours ? new Date(now().getTime() + hours * 3_600_000) : null;
  await query(`update api_webhook set old_secret = case when $3::timestamptz is null then null else secret end, old_until = $3, secret = $2, updated_at = $4 where id = $1`, [id, await kept(ctx.agency.id, secret), ends, now()]);
  await audit({ agencyId: ctx.agency.id, userId: ctx.user.id, userName: ctx.user.name, action: 'update', object: 'webhook', recordId: id, recordLabel: w.name, summary: 'Made a new signing secret for a webhook', ip: ctx.ip, userAgent: ctx.userAgent }); return secret;
}
export async function switchWebhook(ctx: Ctx, id: string, on: boolean): Promise<WebhookRow> {
  const before = await webhookOf(ctx, id); const [w] = await query<WebhookRow>(`update api_webhook set state = $2, paused_why = $3, failing_since = null, updated_at = $4 where id = $1 returning ${COLUMNS}`, [id, on ? 'on' : 'paused', on ? null : `Paused by ${ctx.user.name}`, now()]);
  // What happened meanwhile goes out now, oldest first.
  if (on) await query(`update api_delivery set next_at = $2 where webhook_id = $1 and state = 'waiting'`, [id, now()]); await recordSetupChange(ctx, { kind: 'webhook', item: id, label: w!.name, before: await said(ctx, before), after: await said(ctx, w!) }); return w!;
}
export async function deleteWebhook(ctx: Ctx, id: string): Promise<void> {
  const w = await webhookOf(ctx, id); await query(`update api_webhook set deleted_at = $2, secret = '', old_secret = null where id = $1`, [id, now()]); await query(`update api_delivery set state = 'stopped', next_at = null, finished_at = $2 where webhook_id = $1 and state = 'waiting'`, [id, now()]);
  await recordSetupChange(ctx, { kind: 'webhook', item: id, label: w.name, before: await said(ctx, w), after: null }); forgetListeners(ctx.agency.id);
}

// ---------- The log ----------
export interface Delivery { id: string; webhook_id: string; webhook: string; event_id: string; event: string; object: string; record_id: string | null; event_at: Date; state: 'waiting' | 'sent' | 'failed' | 'simulated' | 'stopped'; tries: number; next_at: Date | null; status: number | null; problem: string | null; by_name: string | null; created_at: Date; finished_at: Date | null }
const LINE = `d.id, d.webhook_id, w.name as webhook, d.event_id, d.event, d.object, d.record_id, d.event_at, d.state, d.tries, d.next_at, d.status, d.problem, d.by_name, d.created_at, d.finished_at`;
export async function deliveries(ctx: Ctx, f: { webhook_id?: string | null; state?: string | null; page: number }): Promise<{ deliveries: Delivery[]; total: number }> {
  const where = `d.agency_id = $1 and ($2::uuid is null or d.webhook_id = $2) and ($3::text is null or d.state = $3)`; const p = [ctx.agency.id, f.webhook_id ?? null, f.state ?? null];
  const [rows, [n]] = await Promise.all([query<Delivery>(`select ${LINE} from api_delivery d join api_webhook w on w.id = d.webhook_id where ${where} order by d.created_at desc, d.id limit 50 offset ${(f.page - 1) * 50}`, p), query<{ n: number }>(`select count(*)::int as n from api_delivery d where ${where}`, p)]); return { deliveries: rows, total: n!.n };
}
export async function deliveryOf(ctx: Ctx, id: string) {
  const [d] = await query<Delivery>(`select ${LINE} from api_delivery d join api_webhook w on w.id = d.webhook_id where d.agency_id = $1 and d.id = $2`, [ctx.agency.id, id]); if (!d) throw notFound('Delivery');
  return { ...d, body: bodyOf(d), attempts: await query<{ n: number; at: Date; status: number | null; problem: string | null; ms: number; by_name: string | null }>(`select n, at, status, problem, ms, by_name from api_attempt where delivery_id = $1 order by n desc`, [id]) };
}
/** What travels: the event, the record type, the ID and the time. */
export const bodyOf = (d: Pick<Delivery, 'event_id' | 'event' | 'object' | 'record_id' | 'event_at'>): string => JSON.stringify({ id: d.event_id, event: d.event, record_type: d.object, record_id: d.record_id, at: new Date(d.event_at).toISOString() });
/** The same event once more, at once. The other system knows it by the same event ID. */
export async function sendAgain(ctx: Ctx, ids: string[]): Promise<number> {
  const rows = await query<{ id: string; webhook_id: string }>(`update api_delivery d set state = 'waiting', tries = 0, next_at = $3, problem = null, finished_at = null, by_name = $4 from api_webhook w where d.agency_id = $1 and d.id = any($2::uuid[]) and w.id = d.webhook_id and w.deleted_at is null and d.state <> 'waiting' returning d.id, d.webhook_id`, [ctx.agency.id, ids, now(), ctx.user.name]);
  if (!rows.length) throw conflict('These are already on their way, or their webhook was deleted.'); await audit({ agencyId: ctx.agency.id, userId: ctx.user.id, userName: ctx.user.name, action: 'send', object: 'webhook', recordId: rows[0]!.webhook_id, summary: rows.length === 1 ? 'Sent an event again' : `Sent ${rows.length} events again`, ip: ctx.ip, userAgent: ctx.userAgent });
  for (const r of rows) await deliver(r.id); return rows.length;
}
export async function sendTest(ctx: Ctx, id: string): Promise<Delivery> {
  const w = await webhookOf(ctx, id); const at = now(); const first = w.events[0]!; const object = objectsOf(first)[0]!;
  const [d] = await query<{ id: string }>(`insert into api_delivery (agency_id, webhook_id, event_id, event, object, record_id, event_at, next_at, by_name, created_at) values ($1,$2,gen_random_uuid(),'webhook.test',$3,null,$4,$4,$5,$4) returning id`, [ctx.agency.id, id, object, at, ctx.user.name]);
  // A test is one try: whoever pressed the button sees at once whether it arrived.
  await deliver(d!.id, true); return deliveryOf(ctx, d!.id);
}

// ---------- Sending ----------
export interface Answer { status: number }
type Transport = (url: string, body: string, headers: Record<string, string>) => Promise<Answer>;
const overHttps: Transport = (url, body, headers) => new Promise((done, fail) => {
  const r = httpsRequest(url, { method: 'POST', headers: { ...headers, 'content-length': String(Buffer.byteLength(body)) }, lookup: publicLookup, timeout: TIMEOUT_MS, signal: AbortSignal.timeout(TIMEOUT_MS) }, (res) => { res.resume(); res.on('end', () => done({ status: res.statusCode ?? 0 })); res.on('error', fail); });
  r.on('timeout', () => r.destroy(Object.assign(new Error('timeout'), { code: 'ETIMEDOUT' }))); r.on('error', fail); r.end(body);
});
let transport: Transport = overHttps; /** For tests, which answer in place of the other system. */ export const setTransport = (t: Transport | null): void => { transport = t ?? overHttps; };
function whyNot(status: number | null, error: unknown): string {
  if (status !== null) return status >= 300 && status < 400 ? `Answered with a redirect (${status}). Enter the address it leads to.` : status === 404 || status === 410 ? `Nothing is at this address (${status}).` : [401, 403].includes(status) ? `Refused the call (${status}).` : status === 429 ? 'Was too busy (429).' : status >= 500 ? `Had a fault of its own (${status}).` : `Did not accept the call (${status}).`;
  const e = error as { code?: string; name?: string }; if (e.code === 'EPRIVATE') return 'The address leads into a private network.'; if (e.code === 'ENOTFOUND' || e.code === 'EAI_AGAIN') return 'The name of the address was not found.'; if (e.code === 'ETIMEDOUT' || e.name === 'TimeoutError' || e.name === 'AbortError') return 'Did not answer within 10 seconds.';
  return /CERT|TLS|SSL|SELF_SIGNED/.test(e.code ?? '') ? 'Its security certificate is not valid.' : 'Could not be reached.';
}
type Due = Pick<Delivery, 'id' | 'webhook_id' | 'event_id' | 'event' | 'object' | 'record_id' | 'event_at' | 'tries'> & { agency: AgencyRow; hook: { id: string; name: string; url: string; state: string; organization_id: string | null; own_system: boolean; events: string[]; failing_since: string | null }; secret: Buffer; old_secret: Buffer | null; old_until: Date | null; by_name: string | null };
/** One try. The row is taken first, so that two servers never send the same one at the same time. */
export async function deliver(id: string, once = false): Promise<void> {
  const at = now();
  const [d] = await query<Due>(`update api_delivery d set lease_until = $2 from api_webhook w, agency a where d.id = $1 and d.state = 'waiting' and (d.lease_until is null or d.lease_until < $3) and w.id = d.webhook_id and w.deleted_at is null and a.id = d.agency_id
    returning d.id, d.webhook_id, d.event_id, d.event, d.object, d.record_id, d.event_at, d.tries, d.by_name, row_to_json(a) as agency, json_build_object('id', w.id, 'name', w.name, 'url', w.url, 'state', w.state, 'organization_id', w.organization_id, 'own_system', w.own_system, 'events', w.events, 'failing_since', w.failing_since) as hook, w.secret, w.old_secret, w.old_until`, [id, new Date(at.getTime() + 60_000), at]);
  if (!d) return; const n = d.tries + 1; const agencyId = d.agency.id;
  const end = (state: Delivery['state'], problem: string | null, status: number | null = null) => query(`update api_delivery set state = $2, problem = $3, status = $4, tries = $5, next_at = null, lease_until = null, finished_at = $6 where id = $1`, [id, state, problem, status, n, now()]);
  const stop = await mayHear(d.agency, d.hook); if (stop) { await end('stopped', stop); return; }
  if (!(await reachesOutside(agencyId, 'webhook'))) { await end('simulated', null); return; }
  const body = bodyOf(d); const secrets = [await opened(agencyId, d.secret), ...(d.old_secret && d.old_until && new Date(d.old_until) > at ? [await opened(agencyId, d.old_secret)] : [])]; let status: number | null = null; let error: unknown = null; const from = Date.now();
  try { status = (await transport(d.hook.url, body, { 'content-type': 'application/json', 'user-agent': 'SupportSync-Webhooks/1', 'supportsync-event': d.event, 'supportsync-delivery': d.id, 'supportsync-signature': signatureOf(secrets, body, at) })).status; } catch (e) { error = e; }
  const ok = status !== null && status >= 200 && status < 300; const problem = ok ? null : whyNot(status, error);
  await query(`insert into api_attempt (agency_id, delivery_id, n, at, status, problem, ms, by_name) values ($1,$2,(select count(*) + 1 from api_attempt where delivery_id = $2),$3,$4,$5,$6,$7)`, [agencyId, id, at, status, problem, Math.min(Date.now() - from, 600_000), n === 1 ? d.by_name : null]);
  if (ok) { await end('sent', null, status); await query(`update api_webhook set last_ok_at = $2, failing_since = null where id = $1`, [d.webhook_id, at]); return; }
  const pause = once ? undefined : PAUSES[n - 1]; if (d.event !== 'webhook.test') await query(`update api_webhook set failing_since = coalesce(failing_since, $2) where id = $1`, [d.webhook_id, at]);
  // Each pause is a little longer or shorter by chance, so that a system that comes back is not met by everything at once.
  if (pause !== undefined) { await query(`update api_delivery set tries = $2, status = $3, problem = $4, next_at = $5, lease_until = null where id = $1`, [id, n, status, problem, new Date(at.getTime() + pause * 60_000 * (0.9 + Math.random() * 0.2))]); return; }
  await end('failed', problem, status); if (!once) await pauseFailing(d);
}
/** The last try of an event failed and nothing arrived since the first one: the address is paused, its events wait, and the people who can repair it hear of it once. */
async function pauseFailing(d: Due): Promise<void> {
  const [w] = await query<{ name: string }>(`update api_webhook set state = 'paused', paused_why = 'Its address did not take any event for three days' where id = $1 and state = 'on' and (last_ok_at is null or last_ok_at < $2) returning name`, [d.webhook_id, d.event_at]); if (!w) return;
  const people = await query<{ user_id: string }>(`select m.user_id from membership m where m.agency_id = $1 and m.status = 'active' and 'setup.integrations' = any(held_permissions(m.agency_id, m.user_id))`, [d.agency.id]);
  await notifyMany(d.agency.id, people.map((p) => p.user_id), { event: 'webhook.paused', title: `The webhook “${w.name}” is paused`, body: 'Its address did not take any event for three days. New events wait until you turn it on again.', link: '/admin/api?tab=webhooks' });
}

/** Everything that is due, of all agencies. Several servers can do this together: each takes other rows. */
export async function sendDue(): Promise<number> {
  const due = await across('jobs', () => query<{ id: string; agency_id: string }>(`select id, agency_id from (select d.id, d.agency_id, d.next_at, row_number() over (partition by d.webhook_id order by d.next_at) as place from api_delivery d join api_webhook w on w.id = d.webhook_id where d.state = 'waiting' and d.next_at <= $1 and (d.lease_until is null or d.lease_until < $1) and w.state = 'on' and w.deleted_at is null) x where place <= 25 order by next_at limit 200`, [now()]));
  for (let i = 0; i < due.length; i += AT_ONCE) await Promise.all(due.slice(i, i + AT_ONCE).map((d) => inAgency(d.agency_id, () => deliver(d.id)).catch((e: Error) => console.error('A webhook delivery failed', d.id, e.message)))); return due.length;
}
/** Old lines go: calls and events after 30 days, counted minutes after an hour, replies to repeated requests after a day. */
export async function tidy(): Promise<void> {
  const at = now().getTime(); const days = (n: number) => new Date(at - n * 86_400_000);
  await across('jobs', async () => {
    await query(`delete from api_minute where minute < $1`, [new Date(at - 3_600_000)]); await query(`delete from api_once where at < $1`, [days(1)]); await query(`delete from api_call where at < $1`, [days(LIMITS.callDays)]); await query(`delete from api_event where at < $1`, [days(LIMITS.eventDays)]);
    await query(`delete from api_delivery where created_at < $1`, [days(LIMITS.eventDays)]); await query(`delete from api_job where finished_at < $1`, [days(LIMITS.callDays)]);
  });
}
export const eventGroups = EVENTS;
