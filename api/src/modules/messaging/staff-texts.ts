// Text alerts to staff (COMM-248): a mobile number the person confirmed with a code, chosen per kind of event. The text says only that something waits.
// Precedent: PagerDuty and Slack, where a phone gets alerts only after a code from it was typed in.
import { createHmac, randomInt, timingSafeEqual } from 'node:crypto';
import { z } from 'zod';
import { query } from '../../db/client.js';
import { env } from '../../env.js';
import { now } from '../../lib/clock.js';
import { badRequest } from '../../lib/errors.js';
import { defineAction, fieldError } from '../../platform/actions.js';
import { audit } from '../../platform/audit.js';
import { registerDdl } from '../../platform/ddl.js';
import { reachesOutside } from '../platform-console/outside.js';
import { channelStatus } from './adapters.js';
import { normalizeAddress } from './people.js';
import { messagingSettings } from './settings.js';
import './tables.js';

registerDdl(`alter table msg_user_setting add column if not exists alert_phone text`, `alter table msg_user_setting add column if not exists alert_phone_at timestamptz`,
  `alter table msg_user_setting add column if not exists alert_code jsonb`);

const LASTS = 10 * 60_000; const TRIES = 5; const BETWEEN = 10 * 60_000; const PER_DAY = 20;
const seal = (userId: string, phone: string, code: string) => createHmac('sha256', env.BETTER_AUTH_SECRET).update(`${userId}|${phone}|${code}`).digest('hex');
const same = (a: string, b: string) => a.length === b.length && timingSafeEqual(Buffer.from(a), Buffer.from(b));
interface Code { phone: string; hash: string; until: string; tries: number; sent: string[] }

export async function alertPhone(agencyId: string, userId: string): Promise<{ phone: string | null; waiting: string | null; optedOut: boolean }> {
  const [s] = await query<{ alert_phone: string | null; alert_code: Code | null; out: boolean }>(`select s.alert_phone, s.alert_code, exists (select 1 from msg_optout o where o.agency_id = s.agency_id and o.channel = 'sms' and o.address = s.alert_phone) as out from msg_user_setting s where s.agency_id = $1 and s.user_id = $2`, [agencyId, userId]);
  return { phone: s?.alert_phone ?? null, waiting: s?.alert_code && new Date(s.alert_code.until) > now() ? s.alert_code.phone : null, optedOut: s?.out ?? false };
}

const queue = (agencyId: string, userId: string, to: string, body: string, kind: string, secret = false) => query(`insert into outbox_message (agency_id, channel, "to", to_address, body, status, user_id, kind, meta, created_at) values ($1,'sms',$2,$2,$3,'queued',$4,$5,$6,$7)`,
  [agencyId, to, body, userId, kind, JSON.stringify({ staff: true, ...(secret ? { secret: true } : {}) }), now()]);

/** Tells one member of staff by text that something waits. At most one text in ten minutes, so that a busy hour is not twenty texts. An opt-out by STOP holds here too. */
export async function textStaff(agencyId: string, userId: string, name: string): Promise<boolean> {
  const { phone, optedOut } = await alertPhone(agencyId, userId); if (!phone || optedOut) return false; const at = now();
  const [sent] = await query<{ last: Date | null; n: number }>(`select max(created_at) as last, count(*)::int as n from outbox_message where agency_id = $1 and user_id = $2 and kind = 'staff_alert' and created_at > $3`, [agencyId, userId, new Date(at.getTime() - 86400_000)]);
  if (sent && (sent.n >= PER_DAY || (sent.last && at.getTime() - new Date(sent.last).getTime() < BETWEEN))) return false;
  await queue(agencyId, userId, phone, `${name}: You have a new alert in SupportSync. Sign in to review. Reply STOP to opt out.`, 'staff_alert'); return true;
}

defineAction({
  name: 'send_alert_phone_code', title: 'Send a code to my mobile', effect: 'change', permission: [], description: 'Texts a code to the mobile number that shall get your own text alerts.',
  input: z.object({ phone: z.string().max(40).describe('Your mobile number.') }),
  run: async (ctx, i) => {
    const phone = normalizeAddress('sms', i.phone); if (!phone) throw fieldError('phone', 'Enter a mobile number with its area code.');
    if (channelStatus('sms').mode === 'off') throw badRequest('Texting is not connected, so no code can be sent.');
    if (channelStatus('sms').mode === 'live' && !(await reachesOutside(ctx.agency.id, 'text'))) throw badRequest('Texting is on hold for this agency, so no code can be sent.'); const at = now();
    if ((await query(`select 1 from msg_optout where agency_id = $1 and channel = 'sms' and address = $2`, [ctx.agency.id, phone])).length) throw fieldError('phone', 'This number opted out of texts. Text START from it to the agency’s number first.');
    const [was] = await query<{ alert_code: Code | null }>(`select alert_code from msg_user_setting where agency_id = $1 and user_id = $2`, [ctx.agency.id, ctx.user.id]);
    const sent = (was?.alert_code?.sent ?? []).filter((t) => at.getTime() - new Date(t).getTime() < 60 * 60_000); if (sent.length >= 5) throw badRequest('Five codes were sent in the last hour. Try again later.');
    const code = String(randomInt(0, 1_000_000)).padStart(6, '0'); const until = new Date(at.getTime() + LASTS).toISOString();
    await query(`insert into msg_user_setting (agency_id, user_id, alert_code, updated_at) values ($1,$2,$3,$4) on conflict (agency_id, user_id) do update set alert_code = excluded.alert_code, updated_at = excluded.updated_at`,
      [ctx.agency.id, ctx.user.id, JSON.stringify({ phone, hash: seal(ctx.user.id, phone, code), until, tries: 0, sent: [...sent, at.toISOString()] }), at]);
    await queue(ctx.agency.id, ctx.user.id, phone, `${messagingSettings(ctx.agency).displayName}: Your code is ${code}. It expires in 10 minutes. Do not share it with anyone.`, 'staff_code', true);
    return { phone, until, simulated: channelStatus('sms').mode === 'simulator' };
  },
});
defineAction({
  name: 'confirm_alert_phone', title: 'Confirm my mobile', effect: 'change', permission: [], description: 'Turns text alerts on for your mobile number with the code that was sent to it.',
  input: z.object({ code: z.string().trim().regex(/^\d{6}$/, 'Enter the 6 digits of the code.').describe('The code from the text.') }),
  run: async (ctx, i) => {
    const [row] = await query<{ alert_code: Code | null }>(`update msg_user_setting set alert_code = jsonb_set(alert_code, '{tries}', to_jsonb((alert_code ->> 'tries')::int + 1)) where agency_id = $1 and user_id = $2 and alert_code is not null returning alert_code`, [ctx.agency.id, ctx.user.id]);
    const c = row?.alert_code; if (!c || !c.hash || new Date(c.until) <= now() || c.tries > TRIES) throw fieldError('code', 'This code has expired. Send a new one.');
    if (!same(seal(ctx.user.id, c.phone, i.code), c.hash)) throw fieldError('code', 'This code is not right.');
    await query(`update msg_user_setting set alert_phone = $3, alert_phone_at = $4, alert_code = null where agency_id = $1 and user_id = $2`, [ctx.agency.id, ctx.user.id, c.phone, now()]);
    await audit({ agencyId: ctx.agency.id, userId: ctx.user.id, userName: ctx.user.name, action: 'update', object: 'user', recordId: ctx.user.id, summary: 'Confirmed a mobile number for text alerts' }); return { phone: c.phone };
  },
});
defineAction({
  name: 'remove_alert_phone', title: 'Remove my mobile', effect: 'change', permission: [], description: 'Stops text alerts and forgets your mobile number.', input: z.object({}),
  run: async (ctx) => { await query(`update msg_user_setting set alert_phone = null, alert_phone_at = null, alert_code = null where agency_id = $1 and user_id = $2`, [ctx.agency.id, ctx.user.id]); return { ok: true }; },
});
