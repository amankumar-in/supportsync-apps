// Whether texts and email of an agency really leave. The server's keys are one half of the answer (adapters.ts), the agency the other: one with fictional records only reaches nobody, whatever is
// connected, and a connection that the provider refused is lost until it works again. Admin, Integrations, Texting and email, the composer, broadcasts and the metrics all ask here.
import { query } from '../../db/client.js';
import { reachesOutside } from '../platform-console/outside.js';
import { type ChannelStatus, channelStatus } from './adapters.js';

export type { ChannelStatus };
export async function channelOf(agencyId: string, channel: 'sms' | 'email'): Promise<ChannelStatus> {
  const s = channelStatus(channel); const word = channel === 'sms' ? 'Texting' : 'Email'; if (s.mode !== 'live') return s;
  if (!(await reachesOutside(agencyId, channel === 'sms' ? 'text' : 'email'))) return { ...s, connected: false, mode: 'simulator', message: `${word} is simulated in this agency. Messages reach no one.` };
  const [lost] = await query<{ why: string | null }>(`select why from msg_connection where agency_id = $1 and channel = $2 and not connected`, [agencyId, channel]);
  return lost ? { ...s, connected: false, message: `${word} lost its connection. ${lost.why ?? 'It no longer answers.'}` } : s;
}
/** Whether an email of this agency really arrives. Where it does not, a screen hands over the link instead of saying that one was emailed. */
export const emailArrives = async (agencyId: string) => (await channelOf(agencyId, 'email').then((c) => c.connected && c.mode === 'live'));
export const channelsOf = (agencyId: string) => Promise.all([channelOf(agencyId, 'sms'), channelOf(agencyId, 'email')]);
