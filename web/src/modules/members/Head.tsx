// The head of a member's record. Under the name, at every size: date of birth, allergies, and what must not be missed (safety, an
// interpreter, alerts from screenings, a recent hospital stay). Beside it: tasks, a contact, a note. Everything else is in the menu.
import { useQueryClient } from '@tanstack/react-query';
import { Button, Popover } from 'antd';
import { useContext, useState } from 'react';
import { Link } from 'react-router';
import { agencyToday, formatDate, formatPhone } from '../../lib/format';
import { phoneNotes } from '../../lib/phone-note';
import { count } from '../eligibility/shared';
import { useMeta } from '../../lib/meta';
import { useRecord } from '../../lib/records';
import type { RecordRow } from '../../lib/types';
import { RecordForm } from '../../platform/RecordForm';
import { Icon } from '../../ui/Icon';
import { Kept } from '../../ui/Frame';
import { Status, TitleMark, type Situation } from '../../ui/Page';
import { useSize } from '../../ui/size';
import { useChart } from '../clinical/api';
import type { RecordHead } from '../registry';
import { MemberTodos } from '../tasks/MemberTodos';
import { useCase } from './case';
import { MemberCoverageFacts } from './CoverageFacts';
import { AddStickyNote, MemberPhoto, useAlerts } from './ChartNotes';
import { ContactDialog } from './ContactDialog';
import { MemberSummary } from './MemberSummary';

/** Full years on a day. */
export const yearsOld = (born: string, today: string) => Number(today.slice(0, 4)) - Number(born.slice(0, 4)) - (today.slice(5, 10) < born.slice(5, 10) ? 1 : 0);
/** Young children are read in years, months and days. */
export function ageWords(born: string, today: string, years: number | null) {
  if (years === null) return '';
  if (years >= 6) return count(years, 'year');
  const a = new Date(`${born.slice(0, 10)}T00:00:00Z`); const b = new Date(`${today}T00:00:00Z`);
  let months = (b.getUTCFullYear() - a.getUTCFullYear()) * 12 + b.getUTCMonth() - a.getUTCMonth();
  if (b.getUTCDate() < a.getUTCDate()) months -= 1;
  const from = new Date(Date.UTC(a.getUTCFullYear(), a.getUTCMonth() + months, a.getUTCDate()));
  const days = Math.max(0, Math.round((b.getTime() - from.getTime()) / 86_400_000));
  return [months >= 12 && count(Math.floor(months / 12), 'year'), months % 12 > 0 && count(months % 12, 'month'), count(days, 'day')].filter(Boolean).join(', ');
}

/** A flag a form sets is a short code such as fall_risk. */
const words = (code: string) => { const t = code.replace(/_/g, ' '); return t.charAt(0).toUpperCase() + t.slice(1); };

/** The member in the top bar while the page is scrolled: name, age and date of birth, allergies, a safety hold, language, plan and program. Nothing of a sensitive case. */
function KeptMember({ member }: { member: RecordRow }) {
  const { option, can } = useMeta(); const allergies = useChart(can('allergy.view') ? member.id : undefined).data?.allergies; const born = member.date_of_birth ? String(member.date_of_birth) : null; const name = [member.preferred_name || member.first_name, member.last_name].filter(Boolean).join(' ') || String(member._name ?? '');
  const language = member.spoken_language ? option('language', member.spoken_language)?.label ?? null : null; const plan = [member.primary_payer, member.programs].filter(Boolean).join(', ');
  return (
    <Kept>
      <strong>{name}</strong>{born && <span>{ageWords(born, agencyToday(), yearsOld(born, agencyToday()))}, born {formatDate(born)}</span>}
      {allergies && (allergies.list.length > 0 ? <span className="is-alert">Allergies: {allergies.list.slice(0, 3).map((x) => String(x.allergen)).join(', ')}{allergies.list.length > 3 ? ` and ${allergies.list.length - 3} more` : ''}</span> : <span>{allergies.noKnownAllergies ? 'No known allergies' : 'Allergies not recorded'}</span>)}
      {Boolean(member.safety_hold) && <span className="is-alert">Safety hold</span>}
      {Boolean(language || member.interpreter_needed) && <span>{[language, member.interpreter_needed ? 'interpreter' : null].filter(Boolean).join(', ')}</span>}
      {plan && <span className="is-last">{plan}</span>}
    </Kept>
  );
}

/** What can harm somebody: a critical or high alert of a screening (suicide risk, violence at home). */
const harms = (f: { severity?: string | null }) => f.severity === 'critical' || f.severity === 'high';

function About({ member }: { member: RecordRow }) {
  const { option, can, personName } = useMeta();
  const current = useCase(member.id).data; const ep = current?.episode; const episode = useRecord('episode', ep && can('episode.view') ? ep.id : undefined).data;
  const phone = member.phone ? String(member.phone) : null; const notes = phoneNotes(member, 'phone');
  const manager = ep?.care_manager_id ?? (member.care_manager_id as string | null);
  const allowed = can('diagnosis.view') || can('allergy.view') || can('medication.view');
  const chart = useChart(allowed ? String(member.id) : undefined).data;
  const label = (list: string, v: unknown) => (v ? option(list, v)?.label ?? String(v) : null);
  const age = chart?.member.age ?? null; const allergies = chart?.allergies;
  const safety = (member.safety_flags as string[] | null | undefined) ?? []; const primary = chart?.problems.primary;
  const stage = ep ? label('episode_stage', ep.stage) : null; const speaks = [member.spoken_language && member.spoken_language !== 'english' ? label('language', member.spoken_language) : null, member.interpreter_needed ? 'interpreter' : null].filter(Boolean).join(', ');
  // Three lines, each of its own kind (athenaOne's chart banner, Attio's record on a phone): who this is, how to reach and talk with them, and what can harm somebody.
  // Only harm is red, in plain words and said once; work that waits stands in the notice under the head, not here.
  const talk = safety.filter((f) => TALK.includes(f)).map((f) => (label('safety_flag', f) ?? words(f)).toLowerCase());
  const harm = [
    member.safety_hold ? 'Safety hold' : null,
    ...safety.filter((f) => !TALK.includes(f)).map((f) => label('safety_flag', f) ?? words(f)),
    ...(chart?.flags ?? []).filter(harms).map((f) => f.label ?? words(f.flag ?? f.key ?? '')),
    allergies && allergies.list.length > 0 ? `Allergies: ${allergies.list.slice(0, 3).map((a) => String(a.allergen)).join(', ')}${allergies.list.length > 3 ? ` and ${allergies.list.length - 3} more` : ''}` : null,
  ].filter((x): x is string => Boolean(x));
  const rules = reachRules(member);
  return (
    <div className="mh" role="group" aria-label="Member summary">
      <KeptMember member={member} />
      <p className="mh-id">
        {ep && <span className="mh-case"><b>{String(episode?._labels?.program_id ?? 'Case')}</b>{stage ? `, ${stage.toLowerCase()}` : ''}</span>}
        {member.date_of_birth ? <span>{age !== null ? <>{ageWords(String(member.date_of_birth), agencyToday(), age)}<span className="mh-born">, born {formatDate(member.date_of_birth)}</span></> : `Born ${formatDate(member.date_of_birth)}`}</span> : <span>No date of birth</span>}
        {Boolean(member.number) && <span className="mh-more">{String(member.number)}</span>}
        {[label('sex_at_birth', member.sex_at_birth), label('pronouns', member.pronouns)].filter(Boolean).map((x) => <span key={x} className="mh-more">{x}</span>)}
        {primary && <span className="mh-more">{[primary.code, primary.description].filter(Boolean).join(' ')}</span>}
      </p>
      <p className="mh-id">
        {phone ? <span><a href={`tel:${phone}`} data-dial={String(member.id)}>{formatPhone(phone)}</a>{notes.length > 0 && <b className="mh-note">{notes.join(', ')}</b>}</span> : <span>No phone</span>}
        {speaks && <span>{speaks}</span>}
        {talk.filter((t) => !(member.interpreter_needed && t.startsWith('interpreter'))).map((t) => <span key={t}>{t}</span>)}
        {Boolean(member.written_language && member.written_language !== (member.spoken_language ?? 'english')) && <span className="mh-more">Reads {label('language', member.written_language)}</span>}
        {Boolean(member.preferred_contact || member.best_time) && <span>Best reached {[member.preferred_contact ? `by ${label('contact_method', member.preferred_contact)?.toLowerCase()}` : null, member.best_time ? String(member.best_time) : null].filter(Boolean).join(', ')}</span>}
        {allergies && allergies.list.length === 0 && <span>{allergies.noKnownAllergies ? 'No known allergies' : 'Allergies not recorded'}</span>}
        {Boolean(member.date_of_birth) && age !== null && <span className="mh-born-apart">Born {formatDate(member.date_of_birth)}</span>}
        {!ep && manager && <span>Care manager {personName(manager)}</span>}
      </p>
      {harm.length > 0 && (
        <Popover trigger="click" placement="bottomLeft" content={
          <div className="mh-harm">
            <ul>
              {Boolean(member.safety_hold) && <li><b>Safety hold</b>Contact details do not change on the member website while it stands.</li>}
              {safety.filter((f) => !TALK.includes(f)).map((f) => <li key={f}><b>{label('safety_flag', f) ?? words(f)}</b></li>)}
              {(chart?.flags ?? []).filter(harms).map((f, i) => <li key={i}><b>{f.label ?? words(f.flag ?? f.key ?? '')}</b>{f.message ?? f.form_name}</li>)}
              {allergies?.list.map((a, i) => <li key={`a${i}`}><b>{String(a.allergen)}</b>{a.reaction ? String(a.reaction) : 'Allergy'}</li>)}
            </ul>
            {rules && <p>{rules}</p>}
            <Link to={`/o/member/${member.id}?tab=details`}>Safety section</Link>
          </div>
        }>
          <button type="button" className="mh-danger" aria-label={`Safety: ${harm.join(', ')}. Show details`}><Icon name="warning" />{harm.map((h) => <span key={h}>{h}</span>)}</button>
        </Popover>
      )}
    </div>
  );
}

/** Flags that say how to talk with or write to a member; they are plain words beside the phone number. Every other flag can harm somebody and stands in the red line. */
const TALK = ['interpreter_needed', 'hearing_or_vision_support', 'do_not_leave_voicemail', 'do_not_send_mail', 'no_fixed_address'];
/** How it is safe to reach this member, said before anybody does (COMP-160). */
export function reachRules(member: RecordRow) {
  return [
    typeof member.safe_phone === 'string' && member.safe_phone && `Safe number ${formatPhone(member.safe_phone)}.`,
    member.ok_voicemail === false && 'No voicemail.', member.unsafe_to_text === true && 'Unsafe to text.',
    typeof member.quiet_start === 'string' && typeof member.quiet_end === 'string' && `No messages from ${member.quiet_start.slice(0, 5)} to ${member.quiet_end.slice(0, 5)}.`,
    member.confidential_address === true && 'The address is confidential: never say it, and never ask why.', member.discreet_notices === true && 'Notices say nothing about care.',
  ].filter(Boolean).join(' ');
}

/** Work on a member that waits for somebody (a missed appointment, an approval that ends, a screening's answer, a stay to follow up): lines of the one notice under the head, never marks in it. */
export function useLookAt(member: RecordRow): Situation[] {
  const { can } = useMeta(); const current = useCase(member.id).data;
  const allowed = can('diagnosis.view') || can('allergy.view') || can('medication.view'); const chart = useChart(allowed ? String(member.id) : undefined).data;
  const stay = chart?.transitions.find((t) => !t.follow_up_done_on && t.discharge_date);
  return [
    ...(current?.alerts ?? []).map((a) => ({ tone: 'warn' as const, title: `${a.text}${a.on ? ` ${formatDate(a.on)}` : ''}`, action: <Link to={a.path}><Button size="small">Open</Button></Link> })),
    ...(Number(member.contact_overdue_days) > 0 ? [{ tone: 'warn' as const, title: `Contact ${count(Number(member.contact_overdue_days), 'day')} late` }] : []),
    ...(stay ? [{ tone: 'warn' as const, title: `Hospital follow-up due${stay.follow_up_due ? ` ${formatDate(stay.follow_up_due)}` : ''}` }] : []),
    ...(chart?.flags ?? []).filter((f) => !harms(f)).map((f) => ({ tone: 'warn' as const, title: f.label ?? words(f.flag ?? f.key ?? ''), why: f.message ?? f.form_name })),
  ];
}

/** Who the member is, for a screen that is about a member but is not the record: a note, a care plan, a form, a visit, a conversation, a claim. Alerts and a safety hold are never folded; the rest is one press away. */
export function MemberFacts({ id }: { id: string }) {
  const { can } = useMeta(); const member = useRecord('member', can('member.view') ? id : undefined).data; const chart = useChart(can('allergy.view') ? id : undefined).data; const alerts = useAlerts(member ? id : undefined); if (!member) return null;
  const a = chart?.allergies; const born = member.date_of_birth ? String(member.date_of_birth) : null; const age = born ? ageWords(born, agencyToday(), yearsOld(born, agencyToday())) : '';
  return (
    <span className="pg-who">
      <KeptMember member={member} />
      {born && <span>Born {formatDate(born)}, {age}</span>}
      {a && <span className={a.list.length ? 'is-alert' : undefined}>{a.list.length ? `Allergies: ${a.list.slice(0, 2).map((x) => String(x.allergen)).join(', ')}${a.list.length > 2 ? ` and ${a.list.length - 2} more` : ''}` : a.noKnownAllergies ? 'No known allergies' : 'Allergies not recorded'}</span>}
      {Boolean(member.safety_hold) && <span className="is-alert"><Icon name="shield" />Safety hold</span>}
      {alerts.map((n) => <span key={n.id} className="is-alert"><Icon name="warning" />{n.text}</span>)}
      <MemberSummary member={member} />
    </span>
  );
}

function Buttons({ member }: { member: RecordRow }) {
  const { can } = useMeta(); const client = useQueryClient(); const ep = useCase(member.id).data?.episode;
  // A workflow step opens the log here with ?contact=1.
  const [contact, setContact] = useState(() => new URLSearchParams(window.location.search).get('contact') === '1');
  return (
    <>
      <MemberTodos memberId={member.id} memberName={String(member.first_name ?? member._name ?? 'this member')} />
      {can('outreach_attempt.view') && <Button icon={<Icon name="phone" />} onClick={() => setContact(true)}>Log contact</Button>}
      {can('conversation.view') && <Link className="mh-talk" to={`/o/member/${member.id}?tab=messages`}><Button icon={<Icon name="chat" />} aria-label="Message" /></Link>}
      {can('note.create') && <Link className="pg-grow" to={`/notes/new?member=${member.id}${ep ? `&episode=${ep.id}` : ''}`}><Button type="primary" icon={<Icon name="note" />}>Write note</Button></Link>}
      {contact && <ContactDialog memberId={member.id} onClose={(logged) => { setContact(false); if (logged) void client.invalidateQueries({ queryKey: ['case', member.id] }); }} />}
    </>
  );
}

function Folded({ member }: { member: RecordRow }) {
  const { can } = useMeta(); const client = useQueryClient(); const ep = useCase(member.id).data?.episode;
  const [form, setForm] = useState<null | { object: string; defaults: Record<string, unknown>; title: string }>(null);
  const base = { member_id: member.id, ...(ep ? { episode_id: ep.id } : {}) };
  // On a phone the top right holds the dots, the call, the message and the note, so the star stands under the dots, as on a list.
  const star = useContext(TitleMark); const phone = useSize() === 'phone';
  return (
    <>
      <Link to={`/o/member/${member.id}/search`}><Button icon={<Icon name="search" />}>Search chart</Button></Link>
      {can('task.create') && <Button icon={<Icon name="tasks" />} onClick={() => setForm({ object: 'task', defaults: { ...base, status: 'open' }, title: 'New task' })}>New task</Button>}
      <Link to={`/referrals-out?new=1&member=${member.id}${ep ? `&episode=${ep.id}` : ''}`}><Button icon={<Icon name="referrals" />}>Refer out</Button></Link>
      {can('transition_event.create') && <Button data-saves icon={<Icon name="swap" />} onClick={() => setForm({ object: 'transition_event', defaults: { member_id: member.id }, title: 'Record transition' })}>Record transition</Button>}
      {ep && ['enrolled', 'outreach'].includes(ep.stage) && can('episode.edit') && <Link to={`/closing/${ep.id}`}><Button icon={<Icon name="flag" />}>Close case</Button></Link>}
      {ep && ['closing', 'closed'].includes(ep.stage) && <Link to={`/closing/${ep.id}`}><Button icon={<Icon name="flag" />}>{ep.stage === 'closing' ? 'Continue closing' : 'Closing summary'}</Button></Link>}
      <AddStickyNote memberId={member.id} />
      {phone && star && <div className="ls-star">{star(String(member._name ?? 'Member'))}<span>Favorite</span></div>}
      {form && <RecordForm object={form.object} open defaults={form.defaults} title={form.title} onClose={() => setForm(null)} onSaved={() => { setForm(null); void client.invalidateQueries({ queryKey: ['case', member.id] }); }} />}
    </>
  );
}

function Standing({ member }: { member: RecordRow }) {
  // An active member with a case says so in the line under the name ("enrolled"); only another state gets the mark.
  const { option } = useMeta(); if (!member.status || (member.status === 'active' && member.case_stages)) return null;
  return <Status tone={member.status === 'active' ? 'good' : 'none'}>{option('member_status', member.status)?.label ?? String(member.status)}</Status>;
}
const Photo = ({ member }: { member: RecordRow }) => <MemberPhoto member={member} canEdit={useMeta().can('member.edit')} />;

/** The name as it is said: given name first. Lists keep the family name first, because that is how they are sorted. */
const said = (member: RecordRow) => [member.preferred_name || member.first_name, member.last_name].filter(Boolean).join(' ') || undefined;
export const memberHead = (member: RecordRow): RecordHead => ({
  title: said(member),
  shown: ['number', 'phone', 'care_manager_id', 'spoken_language', 'written_language', 'interpreter_needed', 'preferred_contact', 'best_time', 'sex_at_birth', 'pronouns', 'safety_flags', 'primary_payer', 'programs', 'case_stages', 'contact_overdue_days'], facts: <MemberCoverageFacts member={member} />, photo: <Photo member={member} />, status: <Standing member={member} />, about: <About member={member} />, buttons: <Buttons member={member} />, folded: <Folded member={member} />,
});
