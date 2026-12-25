// The head of a member's record. Under the name, at every size: date of birth, allergies, and what must not be missed (safety, an
// interpreter, alerts from screenings, a recent hospital stay). Beside it: tasks, a contact, a note. Everything else is in the menu.
import { useQueryClient } from '@tanstack/react-query';
import { Button, Tooltip } from 'antd';
import { useState, type ReactElement } from 'react';
import { Link } from 'react-router';
import { agencyToday, formatDate, formatPhone } from '../../lib/format';
import { phoneNotes } from '../../lib/phone-note';
import { count } from '../eligibility/shared';
import { flagWords } from '../clinical/shared';
import { useMeta } from '../../lib/meta';
import { useRecord } from '../../lib/records';
import type { RecordRow } from '../../lib/types';
import { RecordForm } from '../../platform/RecordForm';
import { Icon } from '../../ui/Icon';
import { Kept } from '../../ui/Frame';
import { Status } from '../../ui/Page';
import { useChart } from '../clinical/api';
import type { RecordHead } from '../registry';
import { MemberTodos } from '../tasks/MemberTodos';
import { later } from '../../lib/ahead';
import { useCase, useHolds } from './case';
import { MemberCoverageFacts } from './CoverageFacts';
import { AddStickyNote, MemberPhoto, useAlerts } from './ChartNotes';
import { ContactDialog } from './ContactDialog';
import { MemberSummary } from './MemberSummary';
import { allergyName, allergyWords } from '../../lib/allergy-words';

const ChartSearchDrawer = later(() => import('./ChartSearchPage'), 'ChartSearchDrawer', true);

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


/** The member in one line while the page is scrolled: name, age, language, plan and program, and flags that say nothing about health or a sensitive case. */
function KeptMember({ member }: { member: RecordRow }) {
  const { option } = useMeta(); const born = member.date_of_birth ? String(member.date_of_birth) : null; const name = [member.preferred_name || member.first_name, member.last_name].filter(Boolean).join(' ') || String(member._name ?? '');
  const language = member.spoken_language ? option('language', member.spoken_language)?.label ?? null : null; const plan = [member.primary_payer, member.programs].filter(Boolean).join(', ');
  return (
    <Kept>
      <strong>{name}</strong>{born && <span>{ageWords(born, agencyToday(), yearsOld(born, agencyToday()))}</span>}
      {Boolean(member.safety_hold) && <span className="is-alert">Safety hold</span>}
      {Boolean(language || member.interpreter_needed) && <span>{[language, member.interpreter_needed ? 'interpreter' : null].filter(Boolean).join(', ')}</span>}
      {Boolean(member.written_language && member.written_language !== (member.spoken_language ?? 'english')) && <span>Reading language: {option('language', member.written_language)?.label}</span>}
      {plan && <span className="is-last">{plan}</span>}
    </Kept>
  );
}

interface Warning { flag?: string; key?: string; label?: string; message?: string; form_name?: string; severity?: string }
/** About somebody's safety, by its name as well: a warning that came without its weight is not a light one. */
const isDanger = (f: Warning) => f.severity === 'critical' || f.severity === 'high' || /suicid|harm_to_others|safety|abuse/.test(f.flag ?? f.key ?? '');
const warningWords = (f: Warning) => f.label ?? flagWords(f.flag ?? f.key ?? '');
/** What is dangerous always stands, first and in red. */
const Dangers = ({ flags }: { flags: Warning[] | undefined }) => (flags ?? []).filter(isDanger).map((f, i) => <Tooltip key={i} title={f.message ?? f.form_name}><span className="is-alert" tabIndex={0}><Icon name="warning" />{warningWords(f)}</span></Tooltip>);
/** The others: two of them, and how many more. */
function OtherWarnings({ flags }: { flags: Warning[] | undefined }) {
  const all = (flags ?? []).filter((f) => !isDanger(f)); const rest = all.slice(2);
  return <>{all.slice(0, 2).map((f, i) => <Tooltip key={i} title={f.message ?? f.form_name}><span className="is-warn" tabIndex={0}><Icon name="warning" />{warningWords(f)}</span></Tooltip>)}{rest.length > 0 && <Tooltip title={rest.map(warningWords).join(', ')}><span className="is-warn" tabIndex={0} aria-label={`More warnings: ${rest.map(warningWords).join(', ')}`}>+{rest.length}</span></Tooltip>}</>;
}

/** Who put a safety warning on the member and when, on the warning itself (pointer, focus or a tap). */
function Recorded({ at, children }: { at?: { by: string | null; on: string }; children: ReactElement }) {
  return <Tooltip trigger={['hover', 'focus', 'click']} title={at ? `Recorded ${formatDate(at.on)}${at.by ? ` by ${at.by}` : ''}` : undefined}>{children}</Tooltip>;
}

function About({ member }: { member: RecordRow }) {
  const { option, can, personName } = useMeta();
  const current = useCase(member.id).data; const ep = current?.episode; const episode = useRecord('episode', ep && can('episode.view') ? ep.id : undefined).data;
  const phone = member.phone ? String(member.phone) : null; const notes = phoneNotes(member, 'phone');
  const holds = useHolds(member);
  const manager = ep?.care_manager_id ?? (member.care_manager_id as string | null);
  const allowed = can('diagnosis.view') || can('allergy.view') || can('medication.view');
  const chart = useChart(allowed ? String(member.id) : undefined).data;
  const label = (list: string, v: unknown) => (v ? option(list, v)?.label ?? String(v) : null);
  const age = chart?.member.age ?? null; const allergies = chart?.allergies;
  const stay = chart?.transitions.find((t) => !t.follow_up_done_on && t.discharge_date);
  const safety = (member.safety_flags as string[] | null | undefined) ?? []; const primary = chart?.problems.primary;
  return (
    <span className="pg-who" role="group" aria-label="Member summary">
      <KeptMember member={member} />
      {Boolean(member.safety_hold) && <Recorded at={chart?.warnings?.hold}><span className="is-alert" tabIndex={0}><Icon name="shield" />Safety hold</span></Recorded>}
      {safety.map((f) => <Recorded key={f} at={chart?.warnings?.[f]}><span className="is-alert" tabIndex={0}><Icon name="warning" />{label('safety_flag', f) ?? flagWords(f)}</span></Recorded>)}
      <Dangers flags={chart?.flags} />
      {member.date_of_birth ? <span>Born {formatDate(member.date_of_birth)}{age !== null && `, ${ageWords(String(member.date_of_birth), agencyToday(), age)}`}</span> : <span>No date of birth</span>}
      {Boolean(member.number) && <span>{String(member.number)}</span>}
      {phone ? <span className={notes.length ? 'is-alert' : undefined}><a href={`tel:${phone}`} data-dial={String(member.id)}>{formatPhone(phone)}</a>{notes.length > 0 && notes.join(', ')}</span> : <span>No phone</span>}
      {allergies && (allergies.list.length > 0
        ? <Tooltip title={allergies.list.map((a) => `${allergyName(a)}${a.reaction ? ` (${a.reaction})` : ''}${a.created_at ? `, recorded ${formatDate(String(a.created_at).slice(0, 10))}${a._labels?.created_by ? ` by ${a._labels.created_by}` : ''}` : ''}`).join(', ')}><span className="is-alert" tabIndex={0}>Allergies: {allergyWords(allergies.list)}</span></Tooltip>
        : <span>{allergies.noKnownAllergies ? 'No known allergies' : 'Allergies not recorded'}</span>)}
      {Number(member.contact_overdue_days) > 0 && <span className="is-alert">Contact {count(Number(member.contact_overdue_days), 'day')} overdue</span>}
      {current?.alerts?.map((a) => <span key={a.text} className="is-warn"><Icon name="warning" /><Link to={a.path}>{a.text}{a.on ? ` ${formatDate(a.on)}` : ''}</Link></span>)}
      {holds.length > 0 && <Tooltip title={holds.map((h) => h.reason).join(' ')}><span className="is-warn" tabIndex={0}><Icon name="warning" />{count(holds.length, 'hold')}</span></Tooltip>}
      <OtherWarnings flags={chart?.flags} />
      {stay && <span className="is-warn"><Icon name="late" />Hospital follow-up due{stay.follow_up_due ? ` ${formatDate(stay.follow_up_due)}` : ''}</span>}
      {Boolean(member.interpreter_needed || (member.spoken_language && member.spoken_language !== 'english')) && <span>{[member.spoken_language ? label('language', member.spoken_language) : null, member.interpreter_needed ? 'interpreter' : null].filter(Boolean).join(', ') || 'Interpreter needed'}</span>}
      {Boolean(member.written_language && member.written_language !== (member.spoken_language ?? 'english')) && <span>Reading language: {label('language', member.written_language)}</span>}
      {Boolean(member.preferred_contact || member.best_time) && <span>Best time to call: {[member.preferred_contact ? label('contact_method', member.preferred_contact)?.toLowerCase() : null, member.best_time ? String(member.best_time) : null].filter(Boolean).join(', ')}</span>}
      {[label('sex_at_birth', member.sex_at_birth), label('pronouns', member.pronouns)].filter(Boolean).map((x) => <span key={x}>{x}</span>)}
      {ep && <span>{[episode?._labels?.program_id, label('episode_stage', ep.stage)].filter(Boolean).join(', ')}</span>}
      {manager && <span>Care manager {personName(manager)}</span>}
      {primary && <span>{[primary.code, primary.description].filter(Boolean).join(' ')}</span>}
    </span>
  );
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
      {can('outreach_attempt.view') && <Button icon={<Icon name="phone" />} aria-label={contactName} onClick={() => setContact(true)}><span className="pg-word">{contactName}</span></Button>}
      <Button icon={<Icon name="search" />} aria-label="Search chart" onClick={() => setFind('')} />
      <Link className="pg-grow" to={`/notes/new?member=${member.id}${ep ? `&episode=${ep.id}` : ''}`}><Button icon={<Icon name="note" />}>New note</Button></Link>
      {find !== null && <ChartSearchDrawer id={member.id} first={find} onClose={() => setFind(null)} />}
      {contact && <ContactDialog memberId={member.id} onClose={(logged) => { setContact(false); if (logged) void client.invalidateQueries({ queryKey: ['case', member.id] }); }} />}
    </>
  );
}

function Folded({ member }: { member: RecordRow }) {
  const { can } = useMeta(); const client = useQueryClient(); const ep = useCase(member.id).data?.episode;
  const [form, setForm] = useState<null | { object: string; defaults: Record<string, unknown>; title: string }>(null);
  const base = { member_id: member.id, ...(ep ? { episode_id: ep.id } : {}) };
  return (
    <>
      {can('task.create') && <Button icon={<Icon name="tasks" />} onClick={() => setForm({ object: 'task', defaults: { ...base, status: 'open' }, title: 'New task' })}>New task</Button>}
      <Link to={`/referrals-out?new=1&member=${member.id}${ep ? `&episode=${ep.id}` : ''}`}><Button icon={<Icon name="referrals" />}>Refer out</Button></Link>
      {can('transition_event.create') && <Button data-saves icon={<Icon name="swap" />} onClick={() => setForm({ object: 'transition_event', defaults: { member_id: member.id }, title: 'Record transition' })}>Record transition</Button>}
      {ep && ['enrolled', 'outreach'].includes(ep.stage) && can('episode.edit') && <Link to={`/closing/${ep.id}`}><Button icon={<Icon name="flag" />}>Close case</Button></Link>}
      {ep && ['closing', 'closed'].includes(ep.stage) && <Link to={`/closing/${ep.id}`}><Button icon={<Icon name="flag" />}>{ep.stage === 'closing' ? 'Continue closing' : 'Closing summary'}</Button></Link>}
      <AddStickyNote memberId={member.id} />
      {form && <RecordForm object={form.object} open defaults={form.defaults} title={form.title} onClose={() => setForm(null)} onSaved={() => { setForm(null); void client.invalidateQueries({ queryKey: ['case', member.id] }); }} />}
    </>
  );
}

function Standing({ member }: { member: RecordRow }) {
  const { option } = useMeta(); if (!member.status) return null;
  // Somebody inactive says since when and why, here where it is asked.
  const why = member.status === 'inactive' && member.inactive_reason ? option('member_inactive_reason', String(member.inactive_reason))?.label : null;
  const since = member.status === 'inactive' && member.inactive_on ? ` since ${formatDate(member.inactive_on)}` : '';
  return <Status tone={member.status === 'active' ? 'good' : 'none'}>{option('member_status', member.status)?.label ?? String(member.status)}{since}{why ? `: ${why}` : ''}</Status>;
}
const Photo = ({ member }: { member: RecordRow }) => <MemberPhoto member={member} canEdit={useMeta().can('member.edit')} />;

export const memberHead = (member: RecordRow): RecordHead => ({
  story: 'timeline',
  shown: ['number', 'phone', 'care_manager_id', 'spoken_language', 'written_language', 'interpreter_needed', 'preferred_contact', 'best_time', 'sex_at_birth', 'pronouns', 'safety_flags', 'primary_payer', 'programs', 'case_stages', 'contact_overdue_days'], facts: <MemberCoverageFacts member={member} />, photo: <Photo member={member} />, status: <Standing member={member} />, about: <About member={member} />, buttons: <Buttons member={member} />, folded: <Folded member={member} />,
});
