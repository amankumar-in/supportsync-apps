// "Contact" on a member's "Details and family": how to reach the person, in one short list a person reads. What is empty is not shown, except what every record needs: a phone, an address and
// the language say "Not asked yet". Every single field, filled or not, is under "Show all details". Drawn and agreed on 2026-12-28; precedents on Mobbin: a customer of Shopify, a person in Attio.
import { Button } from 'antd';
import { useState, type ReactNode } from 'react';
import { formatDate, formatPhone } from '../../lib/format';
import { useMeta } from '../../lib/meta';
import type { RecordRow } from '../../lib/types';
import { RecordForm } from '../../platform/RecordForm';
import { Panel } from '../../ui/Page';
import { whole } from '../../ui/whole';
import { ConfidentialAddressActions } from './ConfidentialAddress';
import { formatClockTime, holdWays } from './Head';
import { useSpeaks } from './Top';

export type Fact = [string, ReactNode, ReactNode?, 'is-late'?];
/** Label and value on one line, a small line under the value. */
export const FactList = ({ of }: { of: Array<Fact | false | null | undefined> }) => (
  <dl className="pg-facts mp-facts">{of.filter((f): f is Fact => Boolean(f)).map(([label, value, note, look]) => <div key={label}><dt>{label}</dt><dd className={look}>{whole(value)}{note && <small>{whole(note)}</small>}</dd></div>)}</dl>
);
const NONE = <span className="mp-none">Not asked yet</span>;
const and = (a: string[]) => (a.length > 1 ? `${a.slice(0, -1).join(', ')} and ${a.at(-1)}` : a[0]);

export function Reach({ member }: { member: RecordRow }) {
  const { can, option } = useMeta(); const [all, setAll] = useState(false); const speaks = useSpeaks(member); const m = member; const s = (v: unknown) => (v ? String(v) : ''); const label = (list: string, v: unknown) => (v ? option(list, v)?.label ?? String(v) : '');
  const masked = (k: string) => Boolean(m._masked?.includes(k));
  // What may be done with the number, in one sentence: what is fine first, then what is not.
  const fine = [m.ok_text === true && !m.unsafe_to_text && 'texts', m.ok_voicemail === true && 'voicemail'].filter(Boolean) as string[]; const never = [m.phone_no_calls === true && 'Do not call', (m.ok_text === false || m.unsafe_to_text === true) && 'No texts', m.ok_voicemail === false && 'No voicemail'].filter(Boolean) as string[];
  const allowed = [fine.length ? `${and(fine)!.replace(/^./, (c) => c.toUpperCase())} ${fine.length > 1 || fine[0] === 'texts' ? 'are' : 'is'} fine` : null, ...never].filter(Boolean).join('. ');
  const best = [m.preferred_contact ? `By ${label('contact_method', m.preferred_contact).toLowerCase()}` : null, s(m.best_time)].filter(Boolean).join(', ');
  const line = [s(m.street), s(m.unit)].filter(Boolean).join(' '); const town = [s(m.city), [s(m.state), s(m.zip)].filter(Boolean).join(' ')].filter(Boolean).join(', ');
  const find = [s(m.location_notes), s(m.location_times), m.location_ask_for && `Ask for ${s(m.location_ask_for)}`].filter(Boolean).join('. '); const lives = [label('housing_status', m.housing_status), m.household_size && Number(m.household_size) === 1 ? 'lives alone' : m.household_size ? `${s(m.household_size)} in the household` : null].filter(Boolean).join(', ');
  const reads = m.written_language && m.written_language !== (m.spoken_language ?? 'english') ? `Reads ${label('language', m.written_language)}` : null; const flags = ((m.safety_flags as string[] | null | undefined) ?? []).map((f) => label('safety_flag', f)); const quiet = m.quiet_start && m.quiet_end ? `No messages from ${formatClockTime(s(m.quiet_start))} to ${formatClockTime(s(m.quiet_end))}` : null;
  const address = masked('street') ? 'Confidential' : m.no_fixed_address === true ? 'No fixed address' : line || town ? <>{line || <span className="mp-none">Street not asked yet</span>}{town && <><br />{town}</>}</> : NONE;
  return (
    <Panel title="Contact" extra={can('member.edit') && <Button type="link" onClick={() => setAll(true)}>Edit</Button>}>
      <FactList of={[
        Boolean(m.safe_phone) && ['Safe number', <a key="safe" href={`tel:${s(m.safe_phone)}`} data-dial={String(m.id)}>{formatPhone(m.safe_phone)}</a>, 'Call this one'],
        ['Phone', masked('phone') ? 'Confidential' : m.phone ? (m.phone_no_calls || m.safe_phone ? formatPhone(m.phone) : <a key="phone" href={`tel:${s(m.phone)}`} data-dial={String(m.id)}>{formatPhone(m.phone)}</a>) : NONE, m.phone ? allowed : undefined, never.includes('Do not call') ? 'is-late' : undefined],
        Boolean(m.phone_alt) && ['Other phone', formatPhone(m.phone_alt), m.phone_alt_no_calls ? 'Do not call' : undefined],
        Boolean(best || quiet) && ['Best reached', best || 'Any time', quiet],
        Boolean(m.email || m.email_declined) && ['Email', m.email_declined ? 'Has none to give' : s(m.email), m.email && m.ok_email === false ? 'No emails' : undefined],
        ['Address', address, <>{[lives, find].filter(Boolean).join('. ')}{m.mail_returned_on ? <span className="is-late"> Mail came back on {formatDate(s(m.mail_returned_on))}</span> : null}{m.confidential_address === true && <span className="mpp-acts"><ConfidentialAddressActions member={member} /></span>}</>],
        ['Language', speaks ?? NONE, reads],
        Boolean(m.safety_hold || flags.length || (m.safety_notes && !masked('safety_notes'))) && ['Safety', m.safety_hold ? `Safety hold: ${holdWays(member)}` : flags.join(', ') || 'Read the notes', [m.safety_hold ? flags.join(', ') : null, masked('safety_notes') ? null : s(m.safety_notes)].filter(Boolean).join('. '), m.safety_hold ? 'is-late' : undefined],
      ]} />
      <RecordForm object="member" open={all} record={member} focus="phone" onClose={() => setAll(false)} />
    </Panel>
  );
}
