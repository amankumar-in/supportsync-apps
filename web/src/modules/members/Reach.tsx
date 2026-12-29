// "Reaching {name}" on a member's "Details and family": how to reach the person, in one short list a person reads, and the panel that changes it. What is empty is not shown, except what every record
// needs: a phone, an address and the language say "Not asked yet". Every single field, filled or not, is under "All fields". Precedents on Mobbin: a customer of Shopify, a person in Attio.
import { App, Button, Drawer, Form, Input, Radio } from 'antd';
import { useState, type ReactNode } from 'react';
import { useQueryClient } from '@tanstack/react-query';
import { api } from '../../lib/api';
import { errorText } from '../documents/api';
import { agencyToday, formatDate, formatPhone } from '../../lib/format';
import { useMeta } from '../../lib/meta';
import type { RecordRow } from '../../lib/types';
import { FieldInput } from '../../platform/FieldInput';
import { RecordForm } from '../../platform/RecordForm';
import { Ways } from '../../ui/Actions';
import { Icon } from '../../ui/Icon';
import { Panel } from '../../ui/Page';
import { useSize } from '../../ui/size';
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

/** The fields of the panel, in the order of the drawing: two that belong together stand side by side. A field this person may not see or change is left out. */
const ASKED: Array<Array<[key: string, words: string]>> = [
  [['phone', 'Phone'], ['best_time', 'Best time']], [['ok_voicemail', 'Voicemail'], ['ok_text', 'Texts']], [['email', 'Email']], [['spoken_language', 'Language'], ['written_language', 'Letters in']],
  [['street', 'Home'], ['unit', 'Unit']], [['city', 'City'], ['state', 'State'], ['zip', 'ZIP']], [['lives_until', 'Lives there until'], ['housing_status', 'Housing']], [['lives_until_note', 'Why they have to leave']], [['location_notes', 'Way in']],
];

function ReachPanel({ member, name, onClose, onAll }: { member: RecordRow; name: string; onClose: () => void; onAll: () => void }) {
  const { field } = useMeta(); const { message } = App.useApp(); const client = useQueryClient(); const [form] = Form.useForm<Record<string, unknown>>(); const phone = useSize() === 'phone'; const [busy, setBusy] = useState(false);
  const rows = ASKED.map((r) => r.filter(([k]) => field('member', k) && !member._masked?.includes(k))).filter((r) => r.length);
  const start = Object.fromEntries(rows.flat().map(([k]) => [k, member[k] ?? null]));
  const save = async () => {
    if (!(await form.validateFields().then(() => true, () => false))) return;
    const now = form.getFieldsValue(true) as Record<string, unknown>; const changed = Object.fromEntries(Object.entries(now).filter(([k, v]) => String(v ?? '') !== String(start[k] ?? '')).map(([k, v]) => [k, v ?? null]));
    if (!Object.keys(changed).length) { onClose(); return; }
    setBusy(true);
    try { await api(`/api/o/member/${member.id}`, { method: 'PATCH', json: changed }); void message.success('Saved'); await client.invalidateQueries(); onClose(); }
    catch (e) { void message.error(errorText(e)); }
    finally { setBusy(false); }
  };
  return (
    <Drawer open rootClassName="sec-panel dp-panel" placement={phone ? 'bottom' : 'right'} size={phone ? '86%' : 500} title={`Reaching ${name}`} onClose={onClose}
      footer={<div className="sec-foot"><Button onClick={onClose}>Cancel</Button><Button type="primary" loading={busy} onClick={() => void save()}>Save</Button></div>}>
      <Form form={form} layout="vertical" component="div" initialValues={start} requiredMark={false}>
        {rows.map((r) => <div key={r[0]![0]} className={`dp-fields is-${r[0]![0] === 'street' && r.length === 2 ? 'home' : r.length}`}>{r.map(([k, words]) => (
          <Form.Item key={k} name={k} label={words}>{k === 'ok_voicemail' || k === 'ok_text' ? <Radio.Group className="sec-pick" optionType="button" options={[{ value: true, label: 'OK' }, { value: false, label: 'No' }]} /> : <FieldInput field={field('member', k)!} />}</Form.Item>
        ))}</div>)}
      </Form>
      <Ways items={[{ key: 'all', label: 'All fields', run: onAll }]} />
    </Drawer>
  );
}

export function ReachCard({ member }: { member: RecordRow }) {
  const { can, option } = useMeta(); const [open, setOpen] = useState<null | 'short' | 'all'>(null); const speaks = useSpeaks(member); const m = member; const s = (v: unknown) => (v ? String(v) : ''); const label = (list: string, v: unknown) => (v ? option(list, v)?.label ?? String(v) : '');
  const name = String(m.preferred_name || m.first_name || 'this member'); const masked = (k: string) => Boolean(m._masked?.includes(k));
  // Voicemail and texts in one line: both fine, or what is fine first and what is not after it. Nothing is said about what nobody asked.
  const voice = m.ok_voicemail === true ? true : m.ok_voicemail === false ? false : null; const text = m.ok_text === false || m.unsafe_to_text === true ? false : m.ok_text === true ? true : null;
  const contact = voice && text ? 'Both are OK' : voice === false && text === false ? 'No voicemail, no texts' : [voice === true && 'voicemail OK', text === true && 'texts OK', voice === false && 'no voicemail', text === false && 'no texts'].filter(Boolean).join(', ').replace(/^./, (c) => c.toUpperCase());
  const best = [s(m.best_time), m.preferred_contact ? `by ${label('contact_method', m.preferred_contact).toLowerCase()}` : null].filter(Boolean).join(', ');
  const line = [s(m.street), s(m.unit)].filter(Boolean).join(' '); const town = [s(m.city), [s(m.state), s(m.zip)].filter(Boolean).join(' ')].filter(Boolean).join(', ');
  const address = masked('street') ? 'Confidential' : m.no_fixed_address === true ? 'No fixed address' : [line, town].filter(Boolean).join(', ') || NONE;
  const find = [s(m.location_notes), s(m.location_times), m.location_ask_for && `Ask for ${s(m.location_ask_for)}`].filter(Boolean).join('. ');
  const reads = m.written_language && m.written_language !== (m.spoken_language ?? 'english') ? `Reads ${label('language', m.written_language)}` : null; const flags = ((m.safety_flags as string[] | null | undefined) ?? []).map((f) => label('safety_flag', f)); const quiet = m.quiet_start && m.quiet_end ? `No messages from ${formatClockTime(s(m.quiet_start))} to ${formatClockTime(s(m.quiet_end))}` : null;
  // A day to leave the home, with the few words about why. Said only when one of the two is on file.
  const until = m.lives_until ? s(m.lives_until).slice(0, 10) : null; const leaving = s(m.lives_until_note); const over = Boolean(until && until < agencyToday());
  const untilWords = until ? `${over ? 'Was to live there until' : 'Lives there until'} ${formatDate(until)}` : null;
  const dial = (v: unknown) => <a href={`tel:${s(v)}`} data-dial={String(m.id)}>{formatPhone(v)}</a>;
  return (
    <Panel title={`Reaching ${name}`} extra={can('member.edit') && <Button type="link" onClick={() => setOpen('short')}>Edit</Button>}>
      <FactList of={[
        Boolean(m.safe_phone) && ['Safe number', dial(m.safe_phone), 'Call this one'],
        ['Phone', masked('phone') ? 'Confidential' : m.phone ? <>{m.phone_no_calls || m.safe_phone ? formatPhone(m.phone) : dial(m.phone)}{best ? `, ${best.toLowerCase()}` : ''}</> : NONE, m.phone_no_calls === true ? 'Do not call' : quiet, m.phone_no_calls === true ? 'is-late' : undefined],
        Boolean(m.phone_alt) && ['Other phone', formatPhone(m.phone_alt), m.phone_alt_no_calls ? 'Do not call' : undefined],
        Boolean(!m.phone && (best || quiet)) && ['Best reached', best || 'Any time', quiet],
        Boolean(contact) && ['Voicemail, texts', contact],
        Boolean(m.email || m.email_declined) && ['Email', m.email_declined ? 'None' : s(m.email), m.email && m.ok_email === false ? 'No emails' : undefined],
        ['Language', speaks ?? NONE, reads],
        ['Home', address, (m.mail_returned_on || m.confidential_address === true) ? <>{m.mail_returned_on ? <span className="is-late">Mail came back on {formatDate(s(m.mail_returned_on))}</span> : null}{m.confidential_address === true && <span className="mpp-acts"><ConfidentialAddressActions member={member} /></span>}</> : undefined],
        Boolean(find) && ['Way in', find],
        Boolean(m.safety_hold || flags.length || (m.safety_notes && !masked('safety_notes'))) && ['Safety', m.safety_hold ? `Safety hold: ${holdWays(member)}` : flags.join(', ') || 'Read the notes', [m.safety_hold ? flags.join(', ') : null, masked('safety_notes') ? null : s(m.safety_notes)].filter(Boolean).join('. '), m.safety_hold ? 'is-late' : undefined],
      ]} />
      {(untilWords || leaving) && <div className="dp-leave"><Icon name="home" size={20} /><div><b>{leaving || untilWords}</b>{leaving && untilWords && <span>{untilWords}</span>}</div></div>}
      {open === 'short' && <ReachPanel member={member} name={name} onClose={() => setOpen(null)} onAll={() => setOpen('all')} />}
      <RecordForm object="member" open={open === 'all'} record={member} focus="phone" onClose={() => setOpen(null)} />
    </Panel>
  );
}
