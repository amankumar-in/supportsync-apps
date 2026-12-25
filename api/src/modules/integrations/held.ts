// Work that waits while SupportSync has an outside service off (PLAT-228): what a person was about to send, or a call an automation rule was about to make. It goes out by itself
// when the service is back, once, as the person who asked for it and with what they may do by then. Precedents: Salesforce Outbound Messages (queue and retry), Workato's paused jobs.
import { z } from 'zod';
import { query } from '../../db/client.js';
import { inAgency } from '../../db/scope.js';
import { now } from '../../lib/clock.js';
import type { Ctx } from '../../lib/context.js';
import { badRequest, HttpError, notFound } from '../../lib/errors.js';
import { every } from '../../lib/jobs.js';
import { actionNamed, defineAction, runAction } from '../../platform/actions.js';
import { audit } from '../../platform/audit.js';
import { registerDdl } from '../../platform/ddl.js';
import { notifyMany, registerNotificationEvent } from '../messaging/notify.js';
import { INSTEAD, offNow, switchedOff, SWITCHES, type SwitchKey } from '../platform-console/switches.js';
import { ctxForUser } from '../reports/store.js';
import { forgetOldCalls } from './repeated-calls.js';

registerDdl(
  `create table if not exists held_send (id uuid primary key default gen_random_uuid(), agency_id uuid not null references agency(id) on delete cascade, switch text not null, action text not null, input jsonb not null, what text not null, user_id text not null, user_name text not null, state text not null default 'waiting', asked_at timestamptz not null, done_at timestamptz, error text)`,
  `create index if not exists held_send_waiting on held_send (agency_id, state)`,
  `create unique index if not exists held_send_once on held_send (agency_id, action, user_id, md5(input::text)) where state = 'waiting'`,
);
registerNotificationEvent({ key: 'integration.held', group: 'Administration', label: 'Something that waited for a paused service was sent, or could not be sent', defaults: { email: 'off' } });
/** After this many days nobody can say any more whether it should still go. */
export const HELD_DAYS = 7;

/** Sends that are not an action of a person. */
const senders = new Map<string, (agencyId: string, input: Record<string, unknown>, userId: string) => Promise<void>>();
export const registerHeldSender = (name: string, run: (agencyId: string, input: Record<string, unknown>, userId: string) => Promise<void>): void => { senders.set(name, run); };

export async function hold(who: { agencyId: string; userId: string; userName: string }, i: { key: SwitchKey; action: string; input: Record<string, unknown>; what: string }): Promise<string> {
  const [row] = await query<{ id: string }>(`insert into held_send (agency_id, switch, action, input, what, user_id, user_name, asked_at) values ($1,$2,$3,$4,$5,$6,$7,$8) on conflict do nothing returning id`, [who.agencyId, i.key, i.action, JSON.stringify(i.input), i.what.slice(0, 200), who.userId, who.userName, now()]);
  if (row) return row.id; const [same] = await query<{ id: string }>(`select id from held_send where agency_id = $1 and action = $2 and user_id = $3 and input = $4::jsonb and state = 'waiting'`, [who.agencyId, i.action, who.userId, JSON.stringify(i.input)]); return same!.id;
}

/** Sends what waited for a service that is back. Each is taken before it runs, so that it never goes twice; one that was cut off is not tried again by itself. */
export async function releaseHeld(agencyId: string): Promise<number> {
  const old = new Date(now().getTime() - HELD_DAYS * 86_400_000); let sent = 0;
  const rows = await query<{ id: string; switch: SwitchKey; action: string; input: Record<string, unknown>; what: string; user_id: string; asked_at: Date }>(`select id, switch, action, input, what, user_id, asked_at from held_send where agency_id = $1 and state = 'waiting' order by asked_at limit 200`, [agencyId]);
  const end = async (r: { id: string; what: string; user_id: string }, state: 'sent' | 'failed' | 'expired', error: string | null) => {
    await query(`update held_send set state = $2, done_at = $3, error = $4, input = '{}' where id = $1`, [r.id, state, now(), error?.slice(0, 300) ?? null]);
    if (r.user_id) await notifyMany(agencyId, [r.user_id], { event: 'integration.held', kind: 'integration', title: state === 'sent' ? `${r.what}: sent` : `${r.what}: not sent`, body: state === 'sent' ? 'It waited for a paused service.' : error ?? '', link: null });
  };
  for (const r of rows) {
    if (new Date(r.asked_at) < old) { await end(r, 'expired', `It waited more than ${HELD_DAYS} days. Send it again if it is still needed.`); continue; }
    if (await switchedOff(r.switch, agencyId) ?? await switchedOff('read_only', agencyId)) continue;
    if (!(await query(`update held_send set state = 'sending' where id = $1 and state = 'waiting' returning 1`, [r.id])).length) continue;
    try {
      const own = senders.get(r.action);
      if (own) await own(agencyId, r.input, r.user_id); else { const ctx = await ctxForUser(agencyId, r.user_id); if (!ctx) throw badRequest('The person who asked for it no longer has access.'); await runAction(ctx, r.action, r.input); }
      await end(r, 'sent', null); sent++;
    } catch (e) {
      // It was switched off again in the meantime: it goes on waiting.
      if (e instanceof HttpError && e.code === 'switched_off') await query(`update held_send set state = 'waiting' where id = $1`, [r.id]); else await end(r, 'failed', e instanceof HttpError ? e.message : 'It could not be sent.');
    }
  }
  return sent;
}
let started = false;
export function startHeldSends(log: { error: (o: object, m: string) => void }): void {
  if (started) return; started = true; every(() => (async () => {
    for (const a of await query<{ id: string }>(`select distinct h.agency_id as id from held_send h join agency a on a.id = h.agency_id where h.state = 'waiting' and a.status = 'active'`)) await inAgency(a.id, () => releaseHeld(a.id)); await forgetOldCalls();
  })().catch((e: Error) => log.error({ error: e.message }, 'Waiting sends failed')), 60_000);
}

defineAction({
  name: 'wait_to_send', title: 'Send when the service is back', effect: 'final', permission: [], description: 'While SupportSync has a service such as fax off: keeps what you were about to send, and sends it by itself, once, when the service is back on. After seven days it is not sent any more.',
  input: z.object({ action: z.string().max(80).describe('The action that was refused because the service is paused.'), input: z.record(z.string(), z.unknown()).describe('The same input as in that action.') }),
  run: async (ctx, i) => {
    const a = actionNamed(i.action); if (!a?.waits) throw badRequest('This cannot wait. Try again when the service is back on.'); for (const p of a.permission) if (!ctx.can(p)) throw notFound('Action'); const input = a.input.parse(i.input) as Record<string, unknown>;
    const off = (await offNow(ctx.agency.id)).find((o) => a.waits === o.key || o.key === 'read_only'); if (!off) throw badRequest('The service is back on. Send it now.');
    const id = await hold({ agencyId: ctx.agency.id, userId: ctx.user.id, userName: ctx.user.name }, { key: off.key, action: a.name, input, what: a.title });
    await audit({ agencyId: ctx.agency.id, userId: ctx.user.id, userName: ctx.user.name, action: 'integration.hold', summary: `${a.title}: waits until ${SWITCHES[off.key][0].toLowerCase()} is back on`, ip: ctx.ip }); return { id, service: SWITCHES[off.key][0] };
  },
});

const seesAll = (ctx: Ctx) => ctx.can('setup.integrations');
defineAction({
  name: 'list_waiting_sends', title: 'List what waits for a paused service', effect: 'read', permission: [], description: 'What waits for a service that SupportSync has off, and what became of it in the last 30 days. Your own; everybody’s for people who manage integrations.', input: z.object({}),
  run: async (ctx) => ({ sends: await query(`select id, switch, what, user_name, state, asked_at, done_at, error, user_id = $2 as mine from held_send where agency_id = $1 and (user_id = $2 or $3::boolean) and (state = 'waiting' or asked_at > $4) order by state = 'waiting' desc, asked_at desc limit 200`, [ctx.agency.id, ctx.user.id, seesAll(ctx), new Date(now().getTime() - 30 * 86_400_000)]) }),
});
defineAction({
  name: 'cancel_waiting_send', title: 'Cancel a waiting send', effect: 'change', permission: [], description: 'Takes back something that waits for a paused service, so that it is not sent.', input: z.object({ id: z.uuid().describe('From list_waiting_sends.') }),
  run: async (ctx, i) => {
    const [r] = await query<{ what: string }>(`update held_send set state = 'cancelled', done_at = $3, error = $4, input = '{}' where id = $1 and agency_id = $2 and state = 'waiting' and (user_id = $5 or $6::boolean) returning what`, [i.id, ctx.agency.id, now(), `Canceled by ${ctx.user.name}.`, ctx.user.id, seesAll(ctx)]); if (!r) throw notFound('Waiting send');
    await audit({ agencyId: ctx.agency.id, userId: ctx.user.id, userName: ctx.user.name, action: 'integration.hold', summary: `Canceled a waiting send: ${r.what}`, ip: ctx.ip }); return { ok: true };
  },
});
defineAction({
  name: 'list_paused_services', title: 'List paused services', effect: 'read', permission: [], description: 'Which services SupportSync has off for the agency right now, why, and what to do meanwhile.', input: z.object({}),
  run: async (ctx) => ({ paused: (await offNow(ctx.agency.id)).filter((o) => { const p = INSTEAD[o.key].permission; return !p || p.some((x) => ctx.can(x)) || seesAll(ctx); }).map((o) => ({ key: o.key, name: SWITCHES[o.key][0], message: o.message, instead: INSTEAD[o.key].say, to: INSTEAD[o.key].to ?? null })) }),
});
