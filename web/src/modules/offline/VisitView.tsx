// One visit kept on the device: who, where, what to know before the door opens, and what can be written there. Precedent: Epic Rover.
import { Button } from 'antd';
import { Link } from 'react-router';
import { formatClock, formatDate, formatPhone, zoned } from '../../lib/format';
import type { OfflineState, Visit } from '../../lib/offline';
import { Facts, Head, MoreActions, Notice, Section, Status, Who } from '../../ui/Page';
import { KIND, isOf, keptOf, labelIn, type Kept } from './data';
import { AddPhoto, FillForm, LogAttempt, WriteNote, draftOf } from './Write';
import { allergyName, allergyWords } from '../../lib/allergy-words';

export type Doing = 'note' | 'outreach' | 'photo' | `form:${string}`;
export const whenOf = (k: Kept) => `${zoned(k.start_at).format('ddd, MMM D')}, ${formatClock(k.start_at)} to ${formatClock(k.end_at)}`;
const TITLE = { note: 'Note', outreach: 'Outreach attempt', photo: 'Photo' };

export function VisitView({ visit, state, alone, doing, open, onBack, onRemove }: { visit: Visit; state: OfflineState; alone: boolean; doing: Doing | null; open: (d: Doing | null) => void; onBack: () => void; onRemove: () => void }) {
  const k = keptOf(visit);
  if (k.check_online) return <><Head title="Visit" about={<span>{whenOf(k)}</span>} back={{ label: 'Offline work', onBack }} actions={<Button onClick={onRemove}>Remove from this device</Button>} /><Notice of={[{ tone: 'warn', title: k.check_online, why: 'Nothing about this member is kept on the device.' }]} /></>;
  const m = k.member; const formId = doing?.startsWith('form:') ? doing.slice(5) : null; const flags = m.safety_flags.map((f) => labelIn(k.options.safety_flag, f)).filter((x): x is string => Boolean(x));
  const allergies = k.allergies ? { known: k.allergies.length > 0, words: k.allergies.length ? `Allergies: ${allergyWords(k.allergies, k.allergies.length)}` : 'No allergies on file' } : null;
  const who = <Who name={doing ? m.name : undefined} born={m.date_of_birth ? formatDate(m.date_of_birth) : null} allergies={allergies} alerts={flags} />;
  if (doing) {
    const done = () => open(null); const title = formId ? k.forms.find((f) => f.id === formId)?.name ?? 'Form' : TITLE[doing as keyof typeof TITLE];
    return <><Head title={title} tab={formId ? 'Form' : title} about={who} back={{ label: 'Visit', onBack: done }} />{doing === 'note' ? <WriteNote kept={k} onDone={done} /> : doing === 'outreach' ? <LogAttempt kept={k} onDone={done} /> : doing === 'photo' ? <AddPhoto kept={k} onDone={done} /> : <FillForm kept={k} formId={formId!} onDone={done} />}</>;
  }
  const phone = (n: string | null, no: boolean) => (n ? <>{no ? formatPhone(n) : <a href={`tel:${n}`}>{formatPhone(n)}</a>}{no && <> <Status tone="bad">Do not call</Status></>}</> : null); const lines = (v: string[] | string | null) => (Array.isArray(v) ? v.join(', ') : v);
  const mine = state.waiting.filter((w) => isOf(w, k) || w.data.member_id === m.id); const sent = state.sent.filter((w) => isOf(w, k)); const noted = Boolean(draftOf(k, 'note'));
  const list = (title: string, rows: Array<{ id: string; main: string | null; more?: string | null }> | null) => rows && <Section title={title} count={rows.length || undefined}>{rows.length ? <ul className="of-lines">{rows.map((r) => <li key={r.id}><b>{r.main}</b>{r.more && <span>{r.more}</span>}</li>)}</ul> : <p className="of-none">None on file</p>}</Section>;
  return (
    <>
      <Head title={m.name} tab="Visit" about={who} back={{ label: 'Offline work', onBack }} actions={<>
        <MoreActions items={[...k.forms.map((f) => ({ key: f.id, label: `${draftOf(k, 'form', f.id) ? 'Continue' : 'Fill in'} ${f.name}`, onClick: () => open(`form:${f.id}`) })), ...(k.may.photo ? [{ key: 'photo', label: 'Add photo', onClick: () => open('photo') }] : []), { type: 'divider' as const }, { key: 'remove', label: 'Remove from this device', onClick: onRemove }]}>
          {k.may.outreach && <Button onClick={() => open('outreach')}>Log outreach attempt</Button>}
        </MoreActions>
        {k.may.note && <Button type="primary" onClick={() => open('note')}>{noted ? 'Continue note' : 'Write note'}</Button>}
      </>} />
      {m.safety_notes && <Notice of={[{ tone: 'warn', title: 'Safety', why: m.safety_notes }]} />}
      <Facts items={[
        ['Visit', <>{whenOf(k)}</>], k.title && ['Title', k.title], [m.address || !k.location ? 'Address' : 'Location', k.location ?? lines(m.address) ?? m.address_why ?? 'Not on file'], (k.location_notes || m.location_notes) && ['Location notes', [k.location_notes, m.location_notes].filter(Boolean).join(' ')],
        ['Phone', phone(m.phone, m.phone_no_calls) ?? m.phone_why ?? 'Not on file'], m.phone_alt && ['Other phone', phone(m.phone_alt, m.phone_alt_no_calls)], ['Voicemail', m.ok_voicemail ? 'Agreed' : 'Not agreed'],
        m.preferred_name && ['Preferred name', m.preferred_name], m.pronouns && ['Pronouns', m.pronouns], m.language && ['Language', m.language], k.interpreter_needed && ['Interpreter', 'Needed'], ['Kept until', <>{zoned(visit.expiresAt).format('ddd, MMM D')}, {formatClock(visit.expiresAt)}</>],
      ]} />
      {mine.length + sent.length > 0 && <Section title="Written on this device" count={mine.length + sent.length}><ul className="of-lines">{mine.map((w) => <li key={w.id}><b>{KIND[w.kind]}</b><span>{formatClock(w.madeAt)}, {w.sending && state.syncing ? 'sending' : 'not sent yet'}</span></li>)}{sent.map((w) => <li key={w.id}><b>{alone || w.kind !== 'note' || !w.record_id ? KIND[w.kind] : <Link to={`/notes/${w.record_id}`}>{KIND[w.kind]}</Link>}</b><span>{formatClock(w.madeAt)}, sent</span></li>)}</ul></Section>}
      {list('Medications', k.medications?.map((x) => ({ id: x.id, main: x.name, more: [x.dose, x.frequency].filter(Boolean).join(', ') })) ?? null)}
      {list('Allergies', k.allergies?.length ? k.allergies.map((x) => ({ id: x.id, main: allergyName(x), more: x.reaction })) : null)}
      {list('Care plan goals', k.goals?.map((x) => ({ id: x.id, main: x.goal, more: x.target_date ? `By ${formatDate(x.target_date)}` : null })) ?? null)}
    </>
  );
}
