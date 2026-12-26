// The head of a member's record. Under the name, at every size: date of birth, allergies, and what must not be missed (safety, an
// interpreter, alerts from screenings, a recent hospital stay). Beside it: tasks, a contact, a note. Everything else is in the menu.
import { useQueryClient } from '@tanstack/react-query';
import { Button, Popover, Tooltip } from 'antd';
import { useContext, useState } from 'react';
import { Link } from 'react-router';
import { agencyToday, formatDate, formatPhone } from '../../lib/format';
import { count } from '../eligibility/shared';
import { flagWords } from '../clinical/shared';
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
import { later } from '../../lib/ahead';
import { useCase } from './case';
import { MemberCoverageFacts } from './CoverageFacts';
import { Dial } from '../../platform/Dial';
import { AddStickyNote, MemberPhoto, useAlerts } from './ChartNotes';
import { ContactDialog } from './ContactDialog';
import { MemberSummary } from './MemberSummary';
import { allergyName, allergyWords } from '../../lib/allergy-words';

const ChartSearchDrawer = later(() => import('./ChartSearchPage'), 'ChartSearchDrawer', true);
import { useOpenCrisis } from '../crisis/CrisisMark';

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


/** The member in the top bar while the page is scrolled: name, age and date of birth, allergies, a safety hold, language, plan and program. Nothing of a sensitive case. */
function KeptMember({ member }: { member: RecordRow }) {
  const { option, can } = useMeta(); const allergies = useChart(can('allergy.view') ? member.id : undefined).data?.allergies; const born = member.date_of_birth ? String(member.date_of_birth) : null; const name = [member.preferred_name || member.first_name, member.last_name].filter(Boolean).join(' ') || String(member._name ?? '');
  const language = member.spoken_language ? option('language', member.spoken_language)?.label ?? null : null; const plan = [member.primary_payer, member.programs].filter(Boolean).join(', ');
  return (
    <Kept>
      <strong>{name}</strong>{born && <span>{ageWords(born, agencyToday(), yearsOld(born, agencyToday()))}, born {formatDate(born)}</span>}
      {allergies && (allergies.list.length > 0 ? <span className="is-alert">Allergies: {allergyWords(allergies.list)}</span> : <span>{allergies.noKnownAllergies ? 'No known allergies' : 'Allergies not recorded'}</span>)}
      {Boolean(member.safety_hold) && <span className="is-alert">Safety hold</span>}
      {Boolean(language || member.interpreter_needed) && <span>{[language, member.interpreter_needed ? 'interpreter' : null].filter(Boolean).join(', ')}</span>}
      {Boolean(member.written_language && member.written_language !== (member.spoken_language ?? 'english')) && <span>Reading language: {option('language', member.written_language)?.label}</span>}
      {plan && <span className="is-last">{plan}</span>}
    </Kept>
  );
}

/** What can harm somebody: a critical or high alert of a screening (suicide risk, violence at home), and by its name as well: a warning that came without its weight is not a light one. */
const harms = (f: { severity?: string | null; flag?: string; key?: string }) => f.severity === 'critical' || f.severity === 'high' || /suicid|harm_to_others|safety|abuse/.test(f.flag ?? f.key ?? '');
/** What is dangerous always stands, first and in red. */
const Dangers = ({ flags }: { flags: Array<{ flag?: string; key?: string; label?: string; message?: string; form_name?: string; severity?: string }> | undefined }) => (flags ?? []).filter(harms).map((f, i) => <Tooltip key={i} title={f.message ?? f.form_name}><span className="is-alert" tabIndex={0}><Icon name="warning" />{f.label ?? flagWords(f.flag ?? f.key ?? '')}</span></Tooltip>);
/** Who put a safety warning on the member and when. */
const recorded = (at?: { by: string | null; on: string }) => (at ? `Recorded ${formatDate(at.on)}${at.by ? ` by ${at.by}` : ''}` : null);

function About({ member }: { member: RecordRow }) {
  const { option, can, personName } = useMeta();
  const danger = Boolean(useOpenCrisis(member.id).data?.crisis);
  const current = useCase(member.id).data; const ep = current?.episode; const episode = useRecord('episode', ep && can('episode.view') ? ep.id : undefined).data;
  const manager = ep?.care_manager_id ?? (member.care_manager_id as string | null);
  const allowed = can('diagnosis.view') || can('allergy.view') || can('medication.view');
  const chart = useChart(allowed ? String(member.id) : undefined).data;
  const label = (list: string, v: unknown) => (v ? option(list, v)?.label ?? String(v) : null);
  const age = chart?.member.age ?? null; const allergies = chart?.allergies;
  const safety = (member.safety_flags as string[] | null | undefined) ?? []; const primary = chart?.problems.primary;
  const stage = ep ? label('episode_stage', ep.stage) : null; const speaks = [member.spoken_language && member.spoken_language !== 'english' ? label('language', member.spoken_language) : null, member.interpreter_needed ? 'interpreter' : null].filter(Boolean).join(', ');
  // Three lines, each of its own kind (athenaOne's chart banner, Attio's record on a phone): who this is, how to reach and talk with them, and what can harm somebody.
  // Only harm is red, in plain words and said once; work that waits stands in the notice under the head, not here.
  const talk = safety.filter((f) => TALK.includes(f)).map((f) => (label('safety_flag', f) ?? flagWords(f)).toLowerCase());
  const harm = [
    // While the red line of a person in danger stands, the safety hold is said inside it: one warning above the tabs, not two.
    // What the hold does, in the words of the sending rule (api messaging/rules.ts): a number that can be pressed stands under it.
    member.safety_hold && !danger ? `Safety hold: ${holdWays(member)}, nothing to helpers` : null,
    ...safety.filter((f) => !TALK.includes(f)).map((f) => label('safety_flag', f) ?? flagWords(f)),
    ...(chart?.flags ?? []).filter(harms).map((f) => f.label ?? flagWords(f.flag ?? f.key ?? '')),
    // How it is safe to reach this person stands in the same line, readable without a press: a member can set each of these alone on the member website,
    // and the page must warn also when nothing else does (COMP-160).
    member.unsafe_to_text === true ? 'Unsafe to text' : null,
    member.confidential_address === true ? 'Confidential address' : null,
    // The safe number itself is the number to press in the line above (Dial); here stands only that one is to be used.
    typeof member.safe_phone === 'string' && member.safe_phone ? 'Call the safe number' : null,
    typeof member.quiet_start === 'string' && typeof member.quiet_end === 'string' ? `No messages ${formatClockTime(member.quiet_start)} to ${formatClockTime(member.quiet_end)}` : null,
    member.discreet_notices === true && !member.safety_hold ? 'Discreet notices' : null,
    allergies && allergies.list.length > 0 ? `Allergies: ${allergyWords(allergies.list)}` : null,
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
        {primary && <span className="mh-dx">{[primary.code, primary.description].filter(Boolean).join(' ')}</span>}
      </p>
      <p className="mh-id">
        <Dial of={member} id={String(member.id)} />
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
              {Boolean(member.safety_hold) && <li><b>Safety hold</b>Contact details do not change on the member website while it stands.{recorded(chart?.warnings?.hold) && <small>{recorded(chart?.warnings?.hold)}</small>}</li>}
              {safety.filter((f) => !TALK.includes(f)).map((f) => <li key={f}><b>{label('safety_flag', f) ?? flagWords(f)}</b>{recorded(chart?.warnings?.[f])}</li>)}
              {(chart?.flags ?? []).filter(harms).map((f, i) => <li key={i}><b>{f.label ?? flagWords(f.flag ?? f.key ?? '')}</b>{f.message ?? f.form_name}</li>)}
              {allergies?.list.map((a, i) => <li key={`a${i}`}><b>{allergyName(a)}</b>{a.reaction ? String(a.reaction) : 'Allergy'}{a.created_at ? `, recorded ${formatDate(String(a.created_at).slice(0, 10))}${a._labels?.created_by ? ` by ${a._labels.created_by}` : ''}` : ''}</li>)}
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
/** A time of day as people read it: "9:00 PM" from "21:00:00". */
const formatClockTime = (t: string) => { const [h, m] = t.split(':').map(Number); return `${((h! + 11) % 12) + 1}:${String(m ?? 0).padStart(2, '0')} ${h! < 12 ? 'AM' : 'PM'}`; };
/** What a safety hold leaves of texts and emails: only the channels the member's own answers still allow, so the sentence never says "by text" beside "Unsafe to text". */
function holdWays(member: RecordRow): string {
  const ways = [member.ok_text === true && member.unsafe_to_text !== true && 'text', member.ok_email === true && 'email'].filter((x): x is string => Boolean(x));
  return ways.length ? `only “Please call us” by ${ways.join(' or ')}` : 'no texts or emails';
}

/** How it is safe to reach this member, said before anybody does (COMP-160). */
export function reachRules(member: RecordRow) {
  return [
    typeof member.safe_phone === 'string' && member.safe_phone && `Safe number ${formatPhone(member.safe_phone)}.`,
    member.ok_voicemail === false && 'No voicemail.', member.unsafe_to_text === true && 'Unsafe to text.',
    typeof member.quiet_start === 'string' && typeof member.quiet_end === 'string' && `No messages from ${formatClockTime(member.quiet_start)} to ${formatClockTime(member.quiet_end)}.`,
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
    ...(chart?.flags ?? []).filter((f) => !harms(f)).map((f) => ({ tone: 'warn' as const, title: f.label ?? flagWords(f.flag ?? f.key ?? ''), why: f.message ?? f.form_name })),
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
      {a && <span className={a.list.length ? 'is-alert' : undefined}>{a.list.length ? `Allergies: ${allergyWords(a.list, 2)}` : a.noKnownAllergies ? 'No known allergies' : 'Allergies not recorded'}</span>}
      {Boolean(member.safety_hold) && <span className="is-alert"><Icon name="shield" />Safety hold</span>}
      <Dangers flags={chart?.flags} />
      {alerts.map((n) => <span key={n.id} className="is-alert"><Icon name="warning" />{n.text}</span>)}
      <MemberSummary member={member} />
    </span>
  );
}

function Buttons({ member }: { member: RecordRow }) {
  const { can } = useMeta(); const client = useQueryClient(); const ep = useCase(member.id).data?.episode;
  // A workflow step opens the log here with ?contact=1.
  const contactName = ep && !['referral', 'outreach'].includes(ep.stage) ? 'Log contact' : 'Log outreach attempt';
  const [contact, setContact] = useState(() => new URLSearchParams(window.location.search).get('contact') === '1');
  // The old address of the chart search opens it here with ?find=<words>.
  const [find, setFind] = useState<string | null>(() => { const f = new URLSearchParams(window.location.search).get('find'); return f === null ? null : f === '1' ? '' : f; });
  return (
    <>
      <MemberTodos memberId={member.id} memberName={String(member.first_name ?? member._name ?? 'this member')} />
      {can('outreach_attempt.view') && <Button icon={<Icon name="phone" />} onClick={() => setContact(true)}>{contactName}</Button>}
      {/* The sign for a message stands only where a message may be written: not for a member who takes no texts or for whom a text is unsafe. Messages stays a tab. */}
      {can('conversation.view') && member.unsafe_to_text !== true && member.ok_text !== false && <Link className="mh-talk" to={`/o/member/${member.id}?tab=messages`}><Button icon={<Icon name="chat" />} aria-label="Message" /></Link>}
      {can('note.create') && <Link className="pg-grow" to={`/notes/new?member=${member.id}${ep ? `&episode=${ep.id}` : ''}`}><Button type="primary" icon={<Icon name="note" />}>Write note</Button></Link>}
      <Button className="mh-find" icon={<Icon name="search" />} aria-label="Search chart" title="Search chart" onClick={() => setFind('')} />
      {find !== null && <ChartSearchDrawer id={member.id} first={find} onClose={() => setFind(null)} />}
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
  // Somebody inactive says since when and why, here where it is asked.
  const why = member.status === 'inactive' && member.inactive_reason ? option('member_inactive_reason', String(member.inactive_reason))?.label : null;
  const since = member.status === 'inactive' && member.inactive_on ? ` since ${formatDate(member.inactive_on)}` : '';
  return <Status tone={member.status === 'active' ? 'good' : 'none'}>{option('member_status', member.status)?.label ?? String(member.status)}{since}{why ? `: ${why}` : ''}</Status>;
}
const Photo = ({ member }: { member: RecordRow }) => <MemberPhoto member={member} canEdit={useMeta().can('member.edit')} />;

/** The name as it is said: given name first. Lists keep the family name first, because that is how they are sorted. */
const said = (member: RecordRow) => [member.preferred_name || member.first_name, member.last_name].filter(Boolean).join(' ') || undefined;
export const memberHead = (member: RecordRow): RecordHead => ({
  story: 'timeline',
  title: said(member),
  shown: ['number', 'phone', 'care_manager_id', 'spoken_language', 'written_language', 'interpreter_needed', 'preferred_contact', 'best_time', 'sex_at_birth', 'pronouns', 'safety_flags', 'primary_payer', 'programs', 'case_stages', 'contact_overdue_days'], facts: <MemberCoverageFacts member={member} />, photo: <Photo member={member} />, status: <Standing member={member} />, about: <About member={member} />, buttons: <Buttons member={member} />, folded: <Folded member={member} />,
});
