// What an administrator does under Admin, API: keys, webhooks with their deliveries, usage, and the reference. The privacy officer reaches the same page to decide about keys
// that reach records about members. Precedents: Stripe's Developers area (API keys, Webhooks, Logs, Events) and Salesforce's API usage page.
import { z } from 'zod';
import { query } from '../../db/client.js';
import { addDays, agencyToday } from '../../lib/agency-date.js';
import type { Ctx } from '../../lib/context.js';
import { conflict, forbidden, notFound } from '../../lib/errors.js';
import { defineAction, fieldError } from '../../platform/actions.js';
import { agencyObjects } from '../../platform/engine.js';
import { reachesOutside } from '../platform-console/outside.js';
import { isFictionalOnly } from '../platform-console/tenant-info.js';
import { baaState } from '../workflow/destinations.js';
import { notOffered, offered, type Scopes } from './catalog.js';
import { eventTypes } from './feed.js';
import { changeKey, createKey, decideKey, endKey, explorerKey, keysOf, mayDecide, renewKey } from './keys.js';
import { apiBase, openapi } from './openapi.js';
import { API_VERSION, CHANGES, LIMITS, POLICY, VERSIONS } from './versions.js';
import { deleteWebhook, deliveries, deliveryOf, rollSecret, saveWebhook, sendAgain, sendTest, switchWebhook, webhookOf, webhooksOf } from './webhooks.js';

const manage = ['setup.integrations'];
const manages = (ctx: Ctx) => ctx.can('setup.integrations'); const decides = (ctx: Ctx) => ctx.can('privacy.grant_sensitive');
const assertSees = (ctx: Ctx) => { if (!manages(ctx) && !decides(ctx)) throw forbidden(); };
const KEY = z.uuid('API key is required.').describe('The API key.'); const HOOK = z.uuid('Webhook is required.').describe('The webhook.'); const HOURS = z.number().int().min(0).max(168).describe('How many hours the old secret goes on working, 0 to 168. 0 stops it at once.');
const why = (what: string) => z.string().trim().min(3, `${what} is required.`).max(500);

defineAction({
  name: 'show_api', title: 'Show API keys', effect: 'read', permission: [], description: 'The agency’s API keys with what each may read or change, who made and approved it and when it was last used, the record types the API offers, and the limits.', input: z.object({}),
  run: async (ctx) => {
    assertSees(ctx); const [keys, all, objects] = [await keysOf(ctx.agency.id), await offered(ctx.agency), await agencyObjects(ctx.agency.id)];
    return {
      base: apiBase(), version: API_VERSION, can_manage: manages(ctx), can_decide: decides(ctx), practice: isFictionalOnly(ctx.agency), limits: LIMITS, changes: CHANGES, versions: VERSIONS, policy: POLICY,
      keys: await Promise.all(keys.map(async (k) => ({ ...k, may_decide: (k.state === 'waiting' || Boolean(k.asked)) && mayDecide(ctx, k), agreement: k.organization_id ? await baaState(ctx.agency.id, k.organization_id, agencyToday(ctx)) : null }))),
      record_types: [...all].map(([key, x]) => ({ key, label: x.object.label, plural: x.object.plural, group: x.object.group, member: x.member, write: x.write, why: x.why })),
      not_offered: objects.flatMap((o) => { const reason = notOffered(o); return reason ? [{ plural: o.plural, reason }] : []; }).sort((a, b) => a.plural.localeCompare(b.plural)),
    };
  },
});
const SCOPES = z.object({ records: z.record(z.string(), z.enum(['read', 'write'])).describe('Record types, each with read or write.'), load: z.boolean().default(false), extract: z.boolean().default(false), amounts: z.boolean().default(false) })
  .describe('records: what it reads or changes. load: many records in one job. extract: complete extracts, each approved by the privacy officer. amounts: rates and billed amounts.');
const KEY_INPUT = {
  name: z.string().trim().max(80).describe('Name of the key, such as the system that uses it.'), purpose: z.string().trim().max(500).describe('What it is for.'), organization_id: z.uuid().nullish().describe('The organization that runs the other system. Empty when the agency runs it.'), contact: z.string().trim().max(200).nullish().describe('Whom to call about it.'),
  scopes: SCOPES, networks: z.array(z.string().max(60)).max(20).default([]).describe('IP addresses or ranges it may call from. Empty: from anywhere.'), expires_on: z.iso.date().nullish().describe('Its last day. Empty: until it is ended.'),
};
defineAction({ name: 'create_api_key', title: 'Create API key', effect: 'final', permission: manage, description: 'Makes a key with which another system reads or changes the agency’s records. A key that reaches records about members works only after the privacy officer approved it. The secret is shown once.', input: z.object(KEY_INPUT),
  run: async (ctx, i) => { const { key, secret } = await createKey(ctx, { ...i, scopes: i.scopes as Scopes }); return { id: key.id, name: key.name, state: key.state, secret }; } });
defineAction({ name: 'change_api_key', title: 'Change API key', effect: 'final', permission: manage, description: 'Changes the name, access, addresses or last day of a key. More access to records about members waits for the privacy officer; until then the key keeps the access it has.', input: z.object({ id: KEY, ...KEY_INPUT }),
  run: async (ctx, { id, ...i }) => { const k = await changeKey(ctx, id, { ...i, scopes: i.scopes as Scopes }); return { id, state: k.state, waits: Boolean(k.asked) }; } });
defineAction({ name: 'decide_api_key', title: 'Approve or decline API key', effect: 'final', permission: ['privacy.grant_sensitive'], description: 'Approves or declines a key that reaches records about members, or more access for one. Nobody decides about a key they made.',
  input: z.object({ id: KEY, approve: z.boolean().describe('true approves, false declines.'), reason: z.string().trim().max(500).nullish().describe('Why it is declined.') }), run: async (ctx, i) => { const k = await decideKey(ctx, i.id, i.approve, i.reason ?? null); return { id: k.id, state: k.state }; } });
defineAction({ name: 'renew_api_key', title: 'Renew API key', effect: 'final', permission: manage, description: 'Makes a new secret for a key. The old one goes on working for the chosen time.', input: z.object({ id: KEY, hours: HOURS }), run: async (ctx, i) => { const { key, secret } = await renewKey(ctx, i.id, i.hours); return { id: key.id, name: key.name, secret }; } });
defineAction({ name: 'end_api_key', title: 'End API key', effect: 'final', permission: [], description: 'Ends a key at once. It cannot be turned on again.', input: z.object({ id: KEY, reason: why('Reason').describe('Why it is ended.') }), run: async (ctx, i) => { assertSees(ctx); await endKey(ctx, i.id, i.reason); return { id: i.id, state: 'ended' }; } });

defineAction({
  name: 'show_api_usage', title: 'Show API usage', effect: 'read', permission: [], description: 'Calls of each API key by day, how many were refused, over the limit or failed on our side, and what each used of the limit.', input: z.object({ days: z.number().int().min(1).max(90).default(30).describe('How many days back.'), key_id: z.uuid().nullish().describe('Only this key.') }),
  run: async (ctx, i) => {
    assertSees(ctx); const today = agencyToday(ctx); const from = addDays(today, 1 - i.days); const p = [ctx.agency.id, from, i.key_id ?? null];
    const sums = `sum(u.calls)::int as calls, sum(u.refused)::int as refused, sum(u.limited)::int as limited, sum(u.failed)::int as failed, sum(u.records)::float8 as records`; const where = `u.agency_id = $1 and u.day >= $2::date and ($3::uuid is null or u.key_id = $3)`;
    const [days, keys, [peak]] = await Promise.all([query(`select u.day::text as day, ${sums} from api_usage u where ${where} group by u.day order by u.day`, p), query(`select k.id, k.name, k.kind, ${sums} from api_usage u join api_key k on k.id = u.key_id where ${where} group by k.id, k.name, k.kind order by calls desc`, p),
      query<{ n: number | null }>(`select max(n) as n from (select count(*)::int as n from api_call c where c.agency_id = $1 and c.at >= $2::date and ($3::uuid is null or c.key_id = $3) group by c.key_id, date_trunc('minute', c.at)) x`, p)]);
    return { from, to: today, days, keys, busiest_minute: peak?.n ?? 0, limits: LIMITS };
  },
});
defineAction({
  name: 'list_api_calls', title: 'List API calls', effect: 'read', permission: [], description: 'Single calls of the last 30 days: when, which key, the address, the answer and how long it took. What was asked or answered is not kept.',
  input: z.object({ key_id: z.uuid().nullish().describe('Only this key.'), problems: z.boolean().default(false).describe('Only calls that were refused or failed.'), request_id: z.string().trim().max(60).nullish().describe('The number of one call.'), page: z.number().int().min(1).default(1).describe('Page, 50 calls each.') }),
  run: async (ctx, i) => {
    assertSees(ctx); const p = [ctx.agency.id, i.key_id ?? null, i.problems, i.request_id || null]; const where = `c.agency_id = $1 and ($2::uuid is null or c.key_id = $2) and (not $3 or c.status >= 400) and ($4::text is null or c.id::text like $4 || '%')`;
    const [calls, [n]] = await Promise.all([query(`select c.id, c.at, c.method, c.path, c.object, c.status, c.code, c.records, c.ms, k.name as key_name from api_call c join api_key k on k.id = c.key_id where ${where} order by c.at desc limit 50 offset ${(i.page - 1) * 50}`, p), query<{ n: number }>(`select count(*)::int as n from api_call c where ${where}`, p)]);
    return { calls, total: n!.n };
  },
});

// ---------- Webhooks ----------
defineAction({ name: 'show_webhooks', title: 'Show webhooks', effect: 'read', permission: manage, description: 'The web addresses that hear of events, with their events, the last delivery and what waits or failed, and every event there is.', input: z.object({}),
  run: async (ctx) => ({ webhooks: await Promise.all((await webhooksOf(ctx.agency.id)).map(async (w) => ({ ...w, agreement: w.organization_id ? await baaState(ctx.agency.id, w.organization_id, agencyToday(ctx)) : null }))), events: await eventTypes(ctx.agency), practice: isFictionalOnly(ctx.agency), sends: await reachesOutside(ctx.agency.id, 'webhook'), days: LIMITS.eventDays }) });
const HOOK_INPUT = { name: z.string().trim().max(80).describe('Name of the webhook.'), url: z.string().trim().max(500).describe('The https address that hears of the events.'), organization_id: z.uuid().nullish().describe('The organization that runs the address.'), own_system: z.boolean().default(false).describe('True when the agency runs the address itself.'), events: z.array(z.string().max(120)).max(500).describe('Events by name, such as eligibility.recorded, member.updated or member.* for every change.') };
const known = async (ctx: Ctx, events: string[]) => { const all = new Set((await eventTypes(ctx.agency)).map((e) => e.event)); const types = await offered(ctx.agency); const odd = events.find((e) => !all.has(e) && !(e.endsWith('.*') && types.has(e.slice(0, -2)))); if (odd) throw fieldError('events', `“${odd}” is not an event of this agency.`); };
defineAction({ name: 'create_webhook', title: 'Create webhook', effect: 'final', permission: manage, description: 'Adds a web address that hears of the chosen events. It gets the event, the record type, the record’s ID and the time, and no details. The signing secret is shown once.', input: z.object(HOOK_INPUT),
  run: async (ctx, i) => { await known(ctx, i.events); const { webhook, secret } = await saveWebhook(ctx, null, i); return { id: webhook.id, name: webhook.name, secret }; } });
defineAction({ name: 'change_webhook', title: 'Change webhook', effect: 'final', permission: manage, description: 'Changes the name, address, organization or events of a webhook.', input: z.object({ id: HOOK, ...HOOK_INPUT }), run: async (ctx, { id, ...i }) => { await known(ctx, i.events); await saveWebhook(ctx, id, i); return { id }; } });
defineAction({ name: 'renew_webhook_secret', title: 'Renew signing secret', effect: 'final', permission: manage, description: 'Makes a new signing secret for a webhook. For the chosen time each event carries both signatures.', input: z.object({ id: HOOK, hours: HOURS }), run: async (ctx, i) => ({ id: i.id, name: (await webhookOf(ctx, i.id)).name, secret: await rollSecret(ctx, i.id, i.hours) }) });
defineAction({ name: 'switch_webhook', title: 'Pause or turn on webhook', effect: 'final', permission: manage, description: 'Pauses a webhook or turns it on again. Events wait while it is paused.', input: z.object({ id: HOOK, on: z.boolean().describe('true turns it on, false pauses it.') }), run: async (ctx, i) => { const w = await switchWebhook(ctx, i.id, i.on); return { id: w.id, state: w.state }; } });
defineAction({ name: 'delete_webhook', title: 'Delete webhook', effect: 'final', permission: manage, description: 'Deletes a webhook. Events that still wait are not sent.', input: z.object({ id: HOOK }), run: async (ctx, i) => { await deleteWebhook(ctx, i.id); return { ok: true }; } });
defineAction({ name: 'test_webhook', title: 'Send test event', effect: 'final', permission: manage, description: 'Sends one test event to the address of a webhook and says at once whether it arrived.', input: z.object({ id: HOOK }), run: async (ctx, i) => { const d = await sendTest(ctx, i.id); return { id: d.id, state: d.state, status: d.status, problem: d.problem }; } });
defineAction({ name: 'list_webhook_deliveries', title: 'List webhook deliveries', effect: 'read', permission: manage, description: 'Events that were sent, are waiting or failed, newest first.',
  input: z.object({ webhook_id: z.uuid().nullish().describe('Only this webhook.'), state: z.enum(['waiting', 'sent', 'failed', 'simulated', 'stopped']).nullish().describe('Only this state.'), page: z.number().int().min(1).default(1).describe('Page, 50 deliveries each.') }), run: (ctx, i) => deliveries(ctx, i) });
defineAction({ name: 'show_webhook_delivery', title: 'Show webhook delivery', effect: 'read', permission: manage, description: 'One delivery with what was sent and every try.', input: z.object({ id: z.uuid().describe('The delivery.') }), run: (ctx, i) => deliveryOf(ctx, i.id) });
defineAction({ name: 'resend_webhook_events', title: 'Send events again', effect: 'final', permission: manage, description: 'Sends chosen events again, or everything that failed at one webhook. The other system sees the same event ID.', input: z.object({ ids: z.array(z.uuid()).max(200).optional().describe('Deliveries to send again.'), failed_of: z.uuid().nullish().describe('A webhook: everything that failed there, up to 200 at a time, oldest first.') }),
  run: async (ctx, i) => {
    const ids = i.failed_of ? (await query<{ id: string }>(`select id from api_delivery where agency_id = $1 and webhook_id = $2 and state = 'failed' and event <> 'webhook.test' order by created_at limit 200`, [ctx.agency.id, (await webhookOf(ctx, i.failed_of)).id])).map((r) => r.id) : i.ids ?? [];
    if (!ids.length) throw i.failed_of ? conflict('Nothing failed at this webhook.') : fieldError('ids', 'Choose at least one delivery.'); return { sent: await sendAgain(ctx, ids) };
  } });

// ---------- Reference ----------
defineAction({ name: 'show_api_reference', title: 'Show API reference', effect: 'read', permission: [], description: 'The description of the API in OpenAPI form: the general part, one record type, or everything.', input: z.object({ record_type: z.string().max(80).nullish().describe('One record type. Empty: only the general part.'), whole: z.boolean().default(false).describe('Every record type, to download.') }),
  run: async (ctx, i) => { assertSees(ctx); const all = await offered(ctx.agency); if (i.record_type && !all.has(i.record_type)) throw notFound('Record type'); return openapi(ctx, all, i.whole ? undefined : i.record_type ? [i.record_type] : []); } });
defineAction({ name: 'open_api_explorer', title: 'Try API requests', effect: 'change', permission: manage, description: 'Makes a key for one hour with which the reference page sends real requests. Only at an agency with made-up records.', input: z.object({}), run: (ctx) => explorerKey(ctx) });
