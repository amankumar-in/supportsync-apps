// Figures about messages with members: counts and times only, never a name, a number or a word of a message.
// Conversations that carry a sensitive tag are not counted: a query without the tag's permission does not see them.
import { query } from '../../db/client.js';
import { now } from '../../lib/clock.js';
import type { Ctx } from '../../lib/context.js';
import { forbidden } from '../../lib/errors.js';

export async function messageFigures(ctx: Ctx, days: number) {
  if (!ctx.can('messaging.members') || !ctx.can('conversation.view')) throw forbidden('Your role cannot see figures about messages with members.');
  const values = [ctx.agency.id, new Date(now().getTime() - days * 86_400_000)];
  const median = (from: string, to: string) => `percentile_cont(0.5) within group (order by extract(epoch from (${to} - ${from})) / 60)`;
  const [opened] = await query<{ messages: number; opened: number; minutes: number | null }>(
    `select count(*)::int as messages, count(staff_opened_at)::int as opened, ${median('created_at', 'staff_opened_at')} as minutes
     from msg_message where agency_id = $1 and direction = 'in' and created_at >= $2 and deleted_at is null`, values);
  const [escalated] = await query<{ n: number }>(
    `select count(distinct thread_id)::int as n from msg_message where agency_id = $1 and channel = 'event' and created_at >= $2 and body like 'The reply target for this conversation has passed.%'`, values);
  // Every text to a person, from a conversation, a broadcast or a reminder: what left is in the outbox. A simulated one reached nobody and is counted beside them. Texts to staff and codes are left out.
  const [texts] = await query<{ sent: number; simulated: number; numbers: number }>(
    `select count(*) filter (where not sim)::int as sent, count(*) filter (where sim)::int as simulated, count(distinct address)::int as numbers from (
       select coalesce(to_address, "to") as address, coalesce(meta ->> 'simulated' = 'true', false) as sim from outbox_message
        where agency_id = $1 and channel = 'sms' and sent_at >= $2 and status in ('sent', 'delivered') and coalesce(meta ->> 'staff', '') <> 'true' and coalesce(meta ->> 'secret', '') <> 'true') x`, values);
  // By the kind of rule that stopped it: the sentence of a reason can name the member, and a wait (quiet hours) is no stop.
  const blocked = await query<{ reason: string; n: number }>(
    `select coalesce(c.label, 'Another reason') as reason, count(*)::int as n from msg_block_log b
       left join lateral (select x->>'label' as label from jsonb_array_elements(b.checks) as x where x->>'passed' = 'false' and x->>'effect' = 'block') c on true
     where b.agency_id = $1 and b.channel = 'sms' and b.outcome = 'blocked' and b.created_at >= $2 group by 1 order by 2 desc, 1`, values);
  const [held] = await query<{ n: number }>(`select count(*)::int as n from msg_block_log where agency_id = $1 and channel = 'sms' and outcome = 'blocked' and created_at >= $2`, values);
  const [stops] = await query<{ n: number; numbers: number; minutes: number | null; longest: number | null }>(
    `select count(*)::int as n, count(distinct address)::int as numbers, ${median('created_at', 'applied_at')} as minutes, max(extract(epoch from (applied_at - created_at)) / 60) as longest
     from msg_consent_log where agency_id = $1 and channel = 'sms' and action = 'stop' and created_at >= $2`, values);
  const round = (v: number | null | undefined) => (v === null || v === undefined ? null : Math.round(Number(v)));
  return {
    days,
    received: opened!.messages, opened: opened!.opened, minutes_to_open: round(opened!.minutes), escalated: escalated!.n,
    texts_sent: texts!.sent, texts_simulated: texts!.simulated, texts_blocked: held!.n, blocked_reasons: blocked,
    opt_outs: stops!.n, opt_out_percent: texts!.numbers ? Math.round((stops!.numbers / texts!.numbers) * 1000) / 10 : null,
    stop_minutes: round(stops!.minutes), stop_longest: round(stops!.longest),
  };
}
