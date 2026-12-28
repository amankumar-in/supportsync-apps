// After a form was finished, signed, approved or sent back: what it was, the one thing that usually comes next, other likely steps, and the way back to the member. Nobody is left on the form
// they just signed. Precedent, looked at on Mobbin on 2026-12-28: Wise's and Dropbox Sign's last screens (what happened, one next step, a quiet way out).
import { useQuery } from '@tanstack/react-query';
import { Button } from 'antd';
import { useState, type ReactNode } from 'react';
import { Link } from 'react-router';
import { count } from '../../../lib/format';
import { memberAddress } from '../../../lib/member-places';
import { useMeta } from '../../../lib/meta';
import { listRecords } from '../../../lib/records';
import { Band, Finished, type RowItem } from '../../../ui/Cards';
import { Icon, type IconName } from '../../../ui/Icon';
import type { ResponseView } from '../api';
import { NewReferralDrawer } from '../referrals/NewReferral';
import { useAfterAssessment, useSigners } from './assessment-data';
import { useAssignments } from './MemberForms';

export type How = 'completed' | 'checked' | 'signed' | 'approved' | 'returned';
interface Props { how: How; /** Follow-up tasks that the answers made. */ tasks: number; view: ResponseView; name: string; /** What the member is called. */ called: string; score: string | null; /** The form counts only with a signature. */ asksSignature: boolean; back: { to: string }; onRead: () => void; onSend: () => Promise<void>; sending: boolean }
const WHOLE: Record<string, { key: string; name: string } | undefined> = { phq2: { key: 'phq9', name: 'PHQ-9' } };
const icon = (name: IconName) => <Icon name={name} size={24} />;

export function Done({ how, tasks, view, name, called, score, asksSignature, back, onRead, onSend, sending }: Props) {
  const { can } = useMeta(); const r = view.response; const id = r.member_id; const episode = r.episode_id; const assessment = r.category === 'assessment'; const clinician = Boolean((r as { clinician_signs?: boolean }).clinician_signs); const [refer, setRefer] = useState(false); const signers = useSigners(id, r.status !== 'completed'); const about = `member=${id}${episode ? `&episode=${episode}` : ''}`;
  const leads = useAfterAssessment(id, episode, assessment && how !== 'returned');
  const needs = useQuery({ queryKey: ['records', 'identified_need', 'response', r.id], enabled: can('identified_need.view'), queryFn: () => listRecords('identified_need', { filters: [{ field: 'response_id', op: 'eq', value: r.id }, { field: 'status', op: 'eq', value: 'identified' }], pageSize: 20 }) }).data?.records ?? [];
  const other = (useAssignments(id).data?.assignments ?? []).filter((a) => a.status === 'open').flatMap((a) => a.items).find((i) => i.response_id && i.response_id !== r.id && i.state !== 'done'); const flagged = (r.alerts ?? []).length > 0; const refers = can('referral_out.create'); const danger = !['approved', 'returned'].includes(how) && (r.alerts ?? []).some((a) => a.flag === 'suicide_risk');
  const what = name.charAt(0).toUpperCase() + name.slice(1); const title = how === 'returned' ? 'Sent back for changes' : how === 'approved' ? (clinician ? 'Assessment signed as the clinician' : `${assessment ? 'Assessment' : what} approved`) : how === 'checked' ? `${what} is checked` : how === 'signed' ? (assessment ? 'Assessment signed' : `${what} signed`) : assessment ? 'Assessment finished' : `${what} is finished`;

  const signs = r.status === 'completed' && asksSignature;
  // A short screen that came out positive asks for the whole form.
  const whole = flagged && can('form_response.create') ? WHOLE[String(r.form_key)] : undefined;
  let next: ReactNode = null; let noteIsNext = false; const toNote = !assessment && how !== 'approved' && how !== 'returned' && can('note.create');
  if (how === 'returned') next = null;
  // Somebody may be in danger: that comes before a referral, a note or the care plan.
  else if (danger) next = <Band mark={icon('harm')} title={`Is ${called} safe now?`} actions={<Link to={memberAddress(id, 'tasks')}><Button type="primary">Open the safety task</Button></Link>}>Follow the crisis protocol above first. A task was made for it.</Band>;
  else if (signs) next = <Band calm mark={icon('signature')} title="It still needs a signature">{signers} can sign it.</Band>;
  else if (assessment && r.review_status === 'pending') next = <Band calm mark={icon('clock')} title={!clinician ? 'A reviewer looks at it now' : view.clinician && !view.clinician.licensed ? 'No licensed clinician can open this case' : `${view.clinician?.name ?? 'The clinician'} signs it next`} actions={clinician && view.clinician && !view.clinician.licensed ? <Link to={memberAddress(id)}><Button>Open the care team</Button></Link> : !clinician && can('care_plan.create') && episode ? <Link to={`/care-plans/start?${about}`}><Button>Start the care plan</Button></Link> : undefined}>{clinician ? 'The care plan starts after that.' : `${signers} can approve it. The care plan need not wait.`}</Band>;
  else if (assessment && leads.send && r.review_status !== 'approved' && can('form_response.edit')) next = <Band mark={icon('next')} title={clinician ? 'Send it to the clinician' : 'Send it for review'} actions={<Button type="primary" loading={sending} onClick={() => void onSend()}>{clinician ? 'Send to the clinician' : 'Send for review'}</Button>}>{clinician ? 'A licensed clinician signs it too.' : 'It counts once a reviewer approved it.'}</Band>;
  else if (assessment && leads.plan) next = <Band calm={how === 'approved'} mark={icon('target')} title={how === 'approved' ? 'The care plan can start' : leads.plan.title} actions={<Link to={leads.plan.to}><Button type={how === 'approved' ? 'default' : 'primary'}>{leads.plan.words}</Button></Link>}>It starts from the needs in these answers.</Band>;
  else if (whole) next = <Band mark={icon('assessment')} title={`Go on with the ${whole.name}`} actions={<Link to={`${memberAddress(id, 'assessments')}&start=${whole.key}${episode ? `&episode=${episode}` : ''}`}><Button type="primary">Start the {whole.name}</Button></Link>}>The short screen is positive, so all its questions are asked.</Band>;
  else if (!assessment && refers && (needs.length > 0 || (flagged && r.category === 'instrument'))) next = <Band mark={icon('referrals')} title={`Refer ${called} for what was found`} actions={<Button type="primary" onClick={() => setRefer(true)}>Start a referral</Button>}>The result goes with it.</Band>;
  else if (other) next = <Band mark={icon('assessment')} title={`Go on with ${other.name}`} actions={<Link to={`/forms/responses/${other.response_id!}`}><Button type="primary">Open the form</Button></Link>}>It was asked for too.</Band>;
  else if (toNote) { noteIsNext = true; next = <Band mark={icon('note')} title="Write the note for this contact" actions={<Link to={`/notes/new?${about}`}><Button type="primary">Write the note</Button></Link>}>The result stands in {called}’s record already.</Band>; }

  const others: Array<RowItem | false> = [
    tasks > 0 && { key: 'tasks', icon: 'tasks', title: `${count(tasks, 'follow-up task')} added`, note: 'The answers asked for it', to: memberAddress(id, 'tasks') },
    danger && !assessment && refers && { key: 'refer', icon: 'referrals', title: `Refer ${called} for what was found`, note: 'The result goes with it', onClick: () => setRefer(true) },
    assessment && needs.length > 0 && { key: 'needs', icon: 'heart', title: `Refer for the needs that were found (${needs.length})`, note: needs.slice(0, 3).map((n) => String(n.detail ?? '')).filter(Boolean).join('. ') || undefined, to: memberAddress(id, 'assessments') },
    !['returned', 'approved'].includes(how) && !noteIsNext && can('note.create') && { key: 'note', icon: 'note', title: 'Write the note for this contact', to: `/notes/new?${about}` },
    !['returned', 'approved'].includes(how) && can('calendar_event.create') && { key: 'visit', icon: 'calendar', title: 'Book the next visit', to: `${memberAddress(id, 'visits')}&add=visit` },
    ['returned', 'approved'].includes(how) && can('review_item.view') && { key: 'queue', icon: 'list', title: 'Go on with the next review', to: '/supervision' },
    { key: 'read', icon: 'file', tone: 'none', title: r.status === 'draft' ? 'Read the form' : r.status === 'completed' ? 'Read the answers' : assessment ? 'Read the signed assessment' : 'Read the signed form', onClick: onRead },
  ];
  return (
    <>
      <Finished title={title} next={next} others={others.filter((x): x is RowItem => Boolean(x))} back={<Link to={back.to}>Back to {called}’s assessments</Link>}>
        {how === 'returned' ? `It is open again, with your words, for the person who wrote it.` : <>{score} {tasks === 0 && !score ? `${called}’s answers are saved${r.status === 'completed' ? '' : ' and locked'}.` : null}</>}
      </Finished>
      {refer && <NewReferralDrawer open member={{ id, name: r._labels?.member_id ?? called }} from={{ screeningId: r.id, episodeId: episode }} onClose={() => setRefer(false)} />}
    </>
  );
}
