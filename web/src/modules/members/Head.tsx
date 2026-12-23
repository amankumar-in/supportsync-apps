// The head of a member's record. Under the name, at every size: date of birth, allergies, and what must not be missed (safety, an
// interpreter, alerts from screenings, a recent hospital stay). Beside it: tasks, a contact, a note. Everything else is in the menu.
import { useQueryClient } from '@tanstack/react-query';
import { Button, Tooltip } from 'antd';
import { useState } from 'react';
import { Link } from 'react-router';
import { formatDate } from '../../lib/format';
import { useMeta } from '../../lib/meta';
import { useRecord } from '../../lib/records';
import type { RecordRow } from '../../lib/types';
import { RecordForm } from '../../platform/RecordForm';
import { Icon } from '../../ui/Icon';
import { Status } from '../../ui/Page';
import { useChart } from '../clinical/api';
import type { RecordHead } from '../registry';
import { MemberTodos } from '../tasks/MemberTodos';
import { useCase } from './case';
import { AddStickyNote, MemberPhoto } from './ChartNotes';
import { ContactDialog } from './ContactDialog';

/** A flag a form sets is a short code such as fall_risk. */
const words = (code: string) => { const t = code.replace(/_/g, ' '); return t.charAt(0).toUpperCase() + t.slice(1); };

function About({ member }: { member: RecordRow }) {
  const { option, can } = useMeta();
  const allowed = can('diagnosis.view') || can('allergy.view') || can('medication.view');
  const chart = useChart(allowed ? String(member.id) : undefined).data;
  const label = (list: string, v: unknown) => (v ? option(list, v)?.label ?? String(v) : null);
  const age = chart?.member.age ?? null; const allergies = chart?.allergies;
  const stay = chart?.transitions.find((t) => !t.follow_up_done_on && t.discharge_date);
  const safety = (member.safety_flags as string[] | null | undefined) ?? []; const primary = chart?.problems.primary;
  return (
    <span className="pg-who" role="group" aria-label="Member summary">
      {member.date_of_birth ? <span>Born {formatDate(member.date_of_birth)}{age !== null && `, ${age} ${age === 1 ? 'year' : 'years'}`}</span> : <span>No date of birth</span>}
      {allergies && (allergies.list.length > 0
        ? <Tooltip title={allergies.list.map((a) => `${a.allergen}${a.reaction ? ` (${a.reaction})` : ''}`).join(', ')}><span className="is-alert" tabIndex={0}>Allergies: {allergies.list.slice(0, 3).map((a) => String(a.allergen)).join(', ')}{allergies.list.length > 3 ? ` and ${allergies.list.length - 3} more` : ''}</span></Tooltip>
        : <span>{allergies.noKnownAllergies ? 'No known allergies' : 'Allergies not recorded'}</span>)}
      {Boolean(member.safety_hold) && <Tooltip title={String(member.safety_notes ?? 'No messages are sent to this member.')}><span className="is-alert" tabIndex={0}><Icon name="shield" />Safety hold</span></Tooltip>}
      {safety.map((f) => <span key={f} className="is-alert"><Icon name="warning" />{label('safety_flag', f) ?? words(f)}</span>)}
      {(chart?.flags ?? []).slice(0, 3).map((f, i) => <Tooltip key={i} title={f.message ?? f.form_name}><span className={f.severity === 'critical' ? 'is-alert' : 'is-warn'} tabIndex={0}><Icon name="warning" />{f.label ?? words(f.flag ?? f.key ?? '')}</span></Tooltip>)}
      {stay && <span className="is-warn"><Icon name="late" />Hospital follow-up due{stay.follow_up_due ? ` ${formatDate(stay.follow_up_due)}` : ''}</span>}
      {Boolean(member.interpreter_needed) && <span>{member.spoken_language ? `${label('language', member.spoken_language)}, interpreter` : 'Interpreter needed'}</span>}
      {[label('sex_at_birth', member.sex_at_birth), label('pronouns', member.pronouns)].filter(Boolean).map((x) => <span key={x}>{x}</span>)}
      {primary && <span>{[primary.code, primary.description].filter(Boolean).join(' ')}</span>}
    </span>
  );
}

/** Date of birth, allergies and a safety hold, for a screen that is about a member but is not the record: a conversation, a visit. */
export function MemberFacts({ id }: { id: string }) {
  const { can } = useMeta(); const member = useRecord('member', can('member.view') ? id : undefined).data; const chart = useChart(can('allergy.view') ? id : undefined).data; if (!member) return null;
  const a = chart?.allergies;
  return <span className="pg-who">{member.date_of_birth ? <span>Born {formatDate(member.date_of_birth)}</span> : null}{a && <span className={a.list.length ? 'is-alert' : undefined}>{a.list.length ? `Allergies: ${a.list.slice(0, 2).map((x) => String(x.allergen)).join(', ')}${a.list.length > 2 ? ` and ${a.list.length - 2} more` : ''}` : a.noKnownAllergies ? 'No known allergies' : 'Allergies not recorded'}</span>}</span>;
}

function Buttons({ member }: { member: RecordRow }) {
  const { can } = useMeta(); const client = useQueryClient(); const ep = useCase(member.id).data?.episode;
  // A workflow step opens the log here with ?contact=1.
  const [contact, setContact] = useState(() => new URLSearchParams(window.location.search).get('contact') === '1');
  return (
    <>
      <MemberTodos memberId={member.id} memberName={String(member.first_name ?? member._name ?? 'this member')} />
      {can('outreach_attempt.view') && <Button icon={<Icon name="phone" />} aria-label="Log contact" onClick={() => setContact(true)}><span className="pg-word">Log contact</span></Button>}
      <Link className="pg-grow" to={`/notes/new?member=${member.id}${ep ? `&episode=${ep.id}` : ''}`}><Button icon={<Icon name="note" />}>New note</Button></Link>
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
      {can('transition_event.create') && <Button icon={<Icon name="swap" />} onClick={() => setForm({ object: 'transition_event', defaults: { member_id: member.id }, title: 'Record transition' })}>Record transition</Button>}
      {ep && ['enrolled', 'outreach'].includes(ep.stage) && can('episode.edit') && <Link to={`/closing/${ep.id}`}><Button icon={<Icon name="flag" />}>{ep.enrolled_on ? 'Graduation review' : 'Close case'}</Button></Link>}
      {ep && ['closing', 'closed'].includes(ep.stage) && <Link to={`/closing/${ep.id}`}><Button icon={<Icon name="flag" />}>{ep.stage === 'closing' ? 'Continue closing' : 'Closing summary'}</Button></Link>}
      <AddStickyNote memberId={member.id} />
      {form && <RecordForm object={form.object} open defaults={form.defaults} title={form.title} onClose={() => setForm(null)} onSaved={() => { setForm(null); void client.invalidateQueries({ queryKey: ['case', member.id] }); }} />}
    </>
  );
}

function Standing({ member }: { member: RecordRow }) {
  const { option } = useMeta(); if (!member.status) return null;
  return <Status tone={member.status === 'active' ? 'good' : 'none'}>{option('member_status', member.status)?.label ?? String(member.status)}</Status>;
}
const Photo = ({ member }: { member: RecordRow }) => <MemberPhoto member={member} canEdit={useMeta().can('member.edit')} />;

export const memberHead = (member: RecordRow): RecordHead => ({
  photo: <Photo member={member} />, status: <Standing member={member} />, about: <About member={member} />, buttons: <Buttons member={member} />, folded: <Folded member={member} />,
});
