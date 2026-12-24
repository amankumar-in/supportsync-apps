// A channel that was connected and is not any more (COMM-275): the inbox names it, and administrators hear once. Precedent: Front's banner "Reconnect".
// What was never connected is no loss: the setup page says so, and nobody is alarmed.
import { z } from 'zod';
import { query } from '../../db/client.js';
import { inAgency } from '../../db/scope.js';
import { now } from '../../lib/clock.js';
import { logFailure } from '../../lib/errors.js';
import { defineAction } from '../../platform/actions.js';
import { registerDdl } from '../../platform/ddl.js';
import { moduleOn } from '../platform-console/holdings.js';
import { reachesOutside } from '../platform-console/outside.js';
import { channelStatus } from './adapters.js';
import { notifyMany } from './notify.js';

registerDdl(`create table if not exists msg_connection (agency_id uuid not null references agency(id) on delete cascade, channel text not null, name text not null, connected boolean not null, since timestamptz not null, why text, primary key (agency_id, channel))`);

export interface Dropped { channel: string; name: string; since: Date; why: string | null }
export const droppedConnections = (agencyId: string) => query<Dropped>(`select channel, name, since, why from msg_connection where agency_id = $1 and not connected order by since`, [agencyId]);

const administrators = async (agencyId: string) => (await query<{ user_id: string }>(`select m.user_id from membership m where m.agency_id = $1 and m.status = 'active' and 'setup.customize' = any(held_permissions(m.agency_id, m.user_id))`, [agencyId])).map((r) => r.user_id);

/** Keeps the last known state of a channel, mailbox or line. A change from connected to lost tells the administrators; a channel that never worked is not kept. */
export async function connectionIs(agencyId: string, channel: string, name: string, connected: boolean, why: string | null = null): Promise<void> {
  const at = now();
  if (connected) { await query(`insert into msg_connection (agency_id, channel, name, connected, since) values ($1,$2,$3,true,$4) on conflict (agency_id, channel) do update set connected = true, name = excluded.name, why = null, since = excluded.since where not msg_connection.connected`, [agencyId, channel, name, at]); return; }
  const lost = await query(`update msg_connection set connected = false, since = $3, why = $4 where agency_id = $1 and channel = $2 and connected returning channel`, [agencyId, channel, at, why]);
  if (lost.length) await notifyMany(agencyId, await administrators(agencyId), { event: 'message.connection', kind: 'message', urgent: true, title: `${name} lost its connection`, body: `${why ?? 'It no longer answers.'} Messages wait or fail until it is connected again.`, link: '/setup/messaging?tab=connections' });
}

const NAMES = { sms: 'Texting', email: 'Email' } as const;
const check = async (agencyId: string) => { for (const channel of ['sms', 'email'] as const) { if (!(await reachesOutside(agencyId, channel === 'sms' ? 'text' : 'email'))) continue; const s = channelStatus(channel); const [refused] = await query(`select 1 from msg_connection where agency_id = $1 and channel = $2 and not connected and why like '%refused%'`, [agencyId, channel]);
  // Keys that the provider refused are back only when a message has gone, or when somebody tries again.
  if (!s.connected) await connectionIs(agencyId, channel, NAMES[channel], false, 'Its keys are missing on the server.'); else if (!refused) await connectionIs(agencyId, channel, NAMES[channel], true); } };

export async function watchConnections(): Promise<void> {
  const agencies = await query<{ id: string }>(`select id from agency where ${moduleOn('id', 'messaging')}`);
  for (const a of agencies) await inAgency(a.id, () => check(a.id)).catch(logFailure('Messaging connections'));
}
/** What the provider said about our keys while it took or refused a message. */
export async function heardFrom(agencyId: string, channel: 'sms' | 'email', result: { ok: boolean; simulated: boolean; error: string | null }): Promise<void> {
  if (result.simulated) return; if (result.ok) return connectionIs(agencyId, channel, NAMES[channel], true); if (/keys? (was|were) refused/.test(result.error ?? '')) await connectionIs(agencyId, channel, NAMES[channel], false, result.error);
}

defineAction({
  name: 'reconnect_channel', title: 'Try the connection again', effect: 'change', permission: ['setup.customize'], description: 'Checks a texting or email connection that was lost. A message that leaves confirms it.',
  input: z.object({ channel: z.string().max(60).describe('sms, email, or the id of a mailbox or line.') }),
  run: async (ctx, i) => {
    const name = i.channel === 'sms' || i.channel === 'email' ? i.channel : null; const s = name ? channelStatus(name) : null;
    if (!s?.connected) return { connected: false, message: s ? `${s.message} SupportSync sets up its keys.` : 'This mailbox or line is not connected. SupportSync sets up the connection.' };
    await connectionIs(ctx.agency.id, i.channel, NAMES[name!], true); return { connected: true, message: `${NAMES[name!]} is connected.` };
  },
});
