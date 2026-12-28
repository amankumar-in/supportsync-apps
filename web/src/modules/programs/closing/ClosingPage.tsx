// Closing a case (flow phase 14), one page from the graduation review to the close. Each part shows what is recorded and opens the question behind it; what is missing stands once, beside
// the page, and leads to its place. Nothing here tells a plan anything, and no reason is filled in for the person.
// Precedent: discharge and case-closure checklists in case management systems (one ordered page, a second person's sign-off). Looked at on Mobbin on 2026-12-28: Deel's offboarding (the steps beside the
// work, the next one lit).
import { useQuery, useQueryClient } from '@tanstack/react-query';
import { App, Button, Checkbox, Skeleton } from 'antd';
import { useEffect, useState, type ReactNode } from 'react';
import { Link, useLocation, useNavigate, useParams } from 'react-router';
import { api } from '../../../lib/api';
import { count, formatDate, formatDateTime } from '../../../lib/format';
import { memberAddress, memberWay } from '../../../lib/member-places';
import { useMeta } from '../../../lib/meta';
import { useRecord } from '../../../lib/records';
import { useWayBack } from '../../../lib/way-back';
import { Band, Finished, Path, Rows, type PathStep, type RowItem } from '../../../ui/Cards';
import { Icon } from '../../../ui/Icon';
import { Columns, Facts, Fold, Folds, Head, MoreActions, Nothing, Page, Panel, Status, type Tone } from '../../../ui/Page';
import { useSize } from '../../../ui/size';
import { DocumentPage, useDocumentPen } from '../../../ui/document/pen';
import { act } from '../../cards/data';
import { MemberLink } from '../../clinical/shared';
import { MemberFacts } from '../../members/Head';
import { Amendments } from '../case/Amendments';
import '../../../styles/member-papers.css';
import { coded, days, enrolledIn, loopLabel, reasonLabel, sent, sentence, type OutReferral, type Part, type Task, type View } from './data';
import { DecideDialog, DiscussionDialog, EndDialog, HandoffDialog, PlanNoticeDialog, ReasonsDialog, ReferralDialog, ResponseDialog, ReturnDialog, SendDialog, ShortNoticeDialog, StopDialog, TaskDialog } from './dialogs';

type Open = 'decide' | 'end' | 'reasons' | 'discussion' | 'handoff' | 'send' | 'return' | 'stop' | 'short' | 'response' | 'notice' | { task: Task; action: 'reassign' | 'cancel' | 'done' } | { referral: OutReferral; action: 'close' | 'hand_over' };
const STAGE: Record<string, Tone> = { closing: 'warn', closed: 'none', enrolled: 'good' };
const RESPONSE: Record<string, [Tone, string]> = { accepted: ['good', 'Accepted'], asked_for_more: ['warn', 'More information requested'], not_accepted: ['bad', 'Not accepted'] };

/** `flat`: rows with buttons of their own, which stand under their words on a phone. */
const Block = ({ part, title, extra, children, flat }: { part: Part; title: string; extra?: ReactNode; children: ReactNode; flat?: boolean }) => <div id={part} className="cs-anchor"><Panel className={flat ? 'mpp-rows' : undefined} title={title} extra={extra}>{children}</Panel></div>;

export function ClosingPage() {
  const { episodeId } = useParams(); const { message, modal } = App.useApp(); const { option, meta, can } = useMeta(); const client = useQueryClient(); const go = useNavigate(); const { hash } = useLocation(); const beside = ['web', 'tablet'].includes(useSize());
  const q = useQuery({ queryKey: ['closing', episodeId], queryFn: () => api<View>(`/api/episodes/${episodeId}/closing`), enabled: Boolean(episodeId) }); const d = q.data; const c = d?.closing ?? null;
  const member = useRecord('member', d?.episode.member_id).data;
  // Only the parts before the approval are written like a document. After it each step is one answer, and the reviewer's open page must not keep anybody from closing.
  const pen = useDocumentPen('case_closing', c?.id ?? '', Boolean(d?.can.edit && c?.status === 'in_progress'), q.refetch, null);
  const back = useWayBack(d ? memberWay(d.episode.member_id, member?._name as string | undefined, 'story') : { to: '/o/member', label: 'Members' });
  // The steps beside the page are links: a press brings the part into view.
  useEffect(() => { if (hash) document.getElementById(hash.slice(1))?.scrollIntoView({ behavior: 'smooth' }); }, [hash]);
  const [ended, setEnded] = useState(false);
  const [open, setOpen] = useState<Open | null>(null); const [busy, setBusy] = useState<string | null>(null);
  const run = async (key: string, work: () => Promise<unknown>, said: string) => { setBusy(key); try { await work(); await client.invalidateQueries(); if (key === 'close') { setEnded(true); window.scrollTo(0, 0); } else void message.success(said); } catch (e) { void message.error(e instanceof Error ? e.message : 'This could not be saved. Try again.'); } finally { setBusy(null); } };

  if (q.isLoading) return <Page cards><Skeleton active paragraph={{ rows: 12 }} /></Page>;
  if (q.error || !d) return <Page cards><Nothing title="The closing could not be loaded." action={<Button onClick={() => void q.refetch()}>Try again</Button>}>{(q.error as Error | null)?.message}</Nothing></Page>;
  const started = c?.started_from === 'A person started it' ? null : c?.started_from; const on = enrolledIn(d); const at = (path: string, json: Record<string, unknown> = {}) => api(`/api/closings/${c!.id}/${path}`, { json });
  const fresh = !c || ['continued', 'cancelled'].includes(c.status); const deciding = c?.status === 'review'; const steps = c && !fresh && !deciding ? c : null; const closed = d.episode.stage === 'closed';
  const locked = pen.reading || !d.can.edit || !steps || !['in_progress', 'approved'].includes(steps.status); const early = Boolean(steps?.end_date && steps.end_date > d.today); const todo = d.gaps.todo; const mine = c?.review_requested_by === meta.user.id; const wrote = Boolean(c && [c.reasons_by, c.discussion_by, c.end_date_by].includes(meta.user.id));
  const reviews = Boolean(steps?.status === 'awaiting_approval' && d.can.review && !mine);
  const close = () => modal.confirm({ title: 'Close the case?', okText: 'Close the case', content: `The case and its care plan become read-only${d.work.memberTodos ? `, and ${d.work.memberTodos} open member to-${d.work.memberTodos === 1 ? 'do is' : 'dos are'} canceled` : ''}. Later corrections are added as amendments.`, onOk: () => run('close', () => at('close'), 'Case closed') });
  const called = String(member?.preferred_name || member?.first_name || 'the member'); const button = (key: Open, words: string, main = false) => <Button key={words} type={main ? 'primary' : 'default'} disabled={pen.reading} onClick={() => setOpen(key)}>{words}</Button>;
  // The one step this person can take now.
  const next: ReactNode = closed || !d.can.edit && !reviews ? null : fresh ? (on ? null : button('end', 'Start closing', true))
    : deciding ? button('decide', 'Record decision', true)
    : reviews ? <>{button('return', 'Return')}{!wrote && <Button type="primary" loading={busy === 'ok'} onClick={() => void run('ok', () => at('approval', { decision: 'approved' }), 'Closure approved')}>Approve closure</Button>}</>
    : steps?.status === 'in_progress' ? (d.gaps.forApproval.length === 0 ? button('send', steps.review_status === 'returned' ? 'Send again' : 'Send for approval', true) : null)
    : steps?.status === 'approved' ? (d.form.required && !sent(d) ? <Button type="primary" onClick={() => void go(d.form.path)}>{d.form.form ? 'Open discontinuation form' : 'Prepare discontinuation form'}</Button> : todo.some((t) => t.part === 'response') ? button('response', 'Record response', true) : todo.length === 0 && !early ? <Button type="primary" loading={busy === 'close'} disabled={pen.reading} onClick={close}>Close the case</Button> : null) : null;
  const edit = (key: Open, has: boolean, add: string) => !locked && <Button type="link" disabled={pen.reading} onClick={() => setOpen(key)}>{has ? 'Change' : add}</Button>;
  const none = (t: string) => <p className="l-quiet">{t}</p>;

  // The way to the close: every step with whether it is done, the next one lit. A press leads to its part.
  const left = (part: Part) => todo.find((t) => t.part === part); const doing = todo.filter((t) => steps?.status === 'approved' || t.before === 'approval');
  const line = (key: string, title: string, done: boolean, note?: ReactNode) => ({ key, title, done, note, to: steps ? `#${key}` : undefined });
  const way = [
    line('decision', on ? 'Decide whether services end' : 'Decide to close the case', Boolean(c?.decision && !fresh)), line('reasons', 'Reasons', Boolean(steps?.dhcs_reason) && !left('reasons')), line('discussion', `Discussion with ${called}`, Boolean(steps) && !left('discussion')),
    line('handoff', 'Last day and handoff', Boolean(steps) && !left('handoff'), steps?.end_date ? `Services end ${formatDate(steps.end_date)}` : undefined), line('work', 'Open work', Boolean(steps) && !left('work')), ...(d.checklist.length ? [line('checklist', 'Closing checklist', Boolean(steps) && !left('checklist'))] : []),
    line('approval', 'Approval by a second person', steps?.review_status === 'approved', steps?.review_status === 'pending' ? 'With the reviewer' : steps?.review_status === 'returned' ? 'Returned with changes' : undefined),
    ...(d.form.required ? [line('request', 'Request to the health plan', sent(d)), line('response', 'The plan’s response', Boolean(steps?.plan_response || steps?.no_response_reason))] : []), line('close', 'Close the case', closed),
  ].map((x) => (x.key === 'close' || x.key === 'decision' ? { ...x, to: undefined } : x));
  const first = way.findIndex((x) => !x.done); const path: PathStep[] = way.map((x, i) => ({ key: x.key, title: x.title, note: x.note, to: x.to, state: x.done ? 'done' : i === first ? 'now' : 'todo' }));
  const work = !closed && <Panel title="The way to the close" extra={<Status tone="none">{way.filter((x) => x.done).length} of {way.length} done</Status>}><Path label="Steps of the closing" items={path} /></Panel>;
  const goTo = (part: Part) => { if (!locked && ['reasons', 'discussion', 'handoff'].includes(part)) setOpen(part as Open); else document.getElementById(part)?.scrollIntoView({ behavior: 'smooth' }); };
  // What this person does now, once and on top. When it is somebody else's turn, the pale band says whose.
  const now: { title: string; words?: ReactNode; do?: ReactNode; calm?: boolean } | null = closed ? null
    : fresh ? (on ? null : { title: 'Close the case before services began', words: 'You say what happened and choose the reason. A second person approves it.', do: next, calm: !next })
    : deciding ? { title: 'Decide whether services continue or end', words: `Look at the goals below and at what ${called} wants.`, do: next, calm: !next }
    : steps?.status === 'awaiting_approval' ? (reviews ? { title: wrote ? 'Another reviewer approves this closure' : 'This closure waits for your approval', words: wrote ? 'You recorded part of it yourself.' : 'Check the parts below, then approve it or send it back.', do: next, calm: wrote } : { title: 'With the reviewer', words: `${d.approval?.reviewer ? `${d.approval.reviewer} has it. ` : ''}It cannot be changed until the reviewer answers.`, calm: true })
    : next ? (steps?.status === 'approved' && todo.length === 0 ? { title: 'Everything is recorded', words: 'The case can be closed now.', do: next } : steps?.status === 'approved' ? { title: sentence(todo[0]?.text ?? 'One step is left'), do: next } : { title: 'Ready for approval', words: 'Everything the reviewer needs is recorded.', do: next })
    : doing.length ? { title: sentence(doing[0]!.text), words: doing.length > 1 ? `And ${doing.length - 1} more after it.` : undefined, do: d.can.edit && !pen.reading ? <Button type="primary" onClick={() => goTo(doing[0]!.part)}>{!locked && ['reasons', 'discussion', 'handoff'].includes(doing[0]!.part) ? 'Record it' : 'Go there'}</Button> : undefined, calm: !d.can.edit || pen.reading }
    : early ? { title: `The case can be closed from ${formatDate(steps!.end_date)}`, words: 'Until then services go on, and everything stays as it is recorded.', calm: true } : null;
  if (ended && closed) return (
    <Page cards>
      <Head title="Case closing" back={back} />
      <Finished title="The case is closed" next={<Button type="primary" size="large" onClick={() => void go(memberAddress(d.episode.member_id))}>Back to {called}</Button>} others={[
        ...(!d.plan_notice.learned_on && d.can.edit ? [{ key: 'notice', icon: 'mail' as const, title: 'Record the plan’s notice to the member', note: 'Once you learn that it was sent.', onClick: () => { setEnded(false); setOpen('notice'); } }] : []),
        ...(can('referral_out.create') ? [{ key: 'refer', icon: 'referrals' as const, title: 'Refer to another service', to: `/referrals-out?new=1&member=${d.episode.member_id}` }] : []),
        { key: 'read', icon: 'briefcase', title: 'Read the closing', onClick: () => setEnded(false) }, { key: 'files', icon: 'documents', title: 'Documents', to: memberAddress(d.episode.member_id, 'documents') },
      ]}>Closed {formatDate(d.episode.closed_on)}{c?.closed_by_name ? ` by ${c.closed_by_name}` : ''}. The case and its care plan can be read and not changed.</Finished>
    </Page>
  );
  return (
    <DocumentPage pen={pen} me={meta.user.id}><Page cards>
      <Head title="Case closing" back={back} status={<Status tone={STAGE[d.episode.stage] ?? 'info'}>{option('episode_stage', d.episode.stage)?.label ?? d.episode.stage}</Status>}
        about={<span className="pg-who"><MemberLink id={d.episode.member_id} name={member ? [member.preferred_name || member.first_name, member.last_name].filter(Boolean).join(' ') : undefined} /><MemberFacts id={d.episode.member_id} /><span><Link to={`/o/episode/${d.episode.id}`}>Case {d.episode.number}</Link></span></span>}
        actions={<><MoreActions items={!closed && c && !fresh && d.can.edit ? [{ key: 'stop', label: 'Stop closing', danger: true, disabled: pen.reading, onClick: () => setOpen('stop') }] : []} /></>} />
      {now && <div className="mpp-now"><Band calm={now.calm} mark={<Icon name={now.calm ? 'clock' : 'flag'} size={24} />} title={now.title} actions={now.do}>{now.words}</Band></div>}
      <Columns side={<>
        {beside && work}
        <Panel title="Case"><Facts items={[['Enrolled', d.episode.enrolled_on ? formatDate(d.episode.enrolled_on) : 'Never enrolled'], steps?.end_date && !closed && ['Services end', formatDate(steps.end_date)], closed && ['Closed', formatDate(d.episode.closed_on)], closed && c?.closed_by_name && ['Closed by', c.closed_by_name], d.goals.total > 0 && ['Goals met', `${d.goals.met} of ${d.goals.total}`], d.outreach && ['Outreach attempts', `${d.outreach.attempts}${d.outreach.required ? ` of ${d.outreach.required}` : ''}`], d.outreach && ['Last contact', d.outreach.last ? formatDate(d.outreach.last) : 'None']]} /></Panel>
      </>}>
        {!beside && work}
        {fresh && on && !closed && d.can.edit && (
          <Panel title={`Why does the program end for ${called}?`}>
            <Rows items={[
              { key: 'review', icon: 'target', title: 'Goals met, or ready to leave the program', note: 'Starts a graduation review: you look at the goals and decide whether services end.', onClick: () => { if (!busy) void run('start', () => api(`/api/episodes/${episodeId}/closing`, { json: {} }), 'Review started'); } },
              { key: 'end', icon: 'flag', title: 'Another reason', note: 'Moved, lost coverage, does not want services, cannot be reached or died. You record the reason, and no graduation review is needed.', onClick: () => setOpen('end') },
            ]} />
          </Panel>
        )}
        <div id="decision" className="cs-anchor"><Panel title={fresh && on && !closed ? 'Goals of the care plan' : on ? (c?.decision ? 'Decision' : 'Graduation review') : 'Closing decision'}>
          {c?.decision ? <Facts items={[['Decision', <Status key="d" tone={c.decision === 'continue' ? 'good' : 'warn'}>{c.decision === 'continue' ? (on ? 'Continue services' : 'Keep case open') : on ? 'End services' : 'Close case'}</Status>], ['Reason', c.decision_reason], ['Decided', [c.decided_by_name, c.decided_at && formatDateTime(c.decided_at)].filter(Boolean).join(', ')], started && ['Started from', started]]} />
            : none(deciding ? `Not decided yet.${started ? ` Started from: ${started}.` : ''}` : closed ? 'No review is on file.' : on ? 'Services continue until you decide.' : 'Not started.')}
          {!steps && d.goals.list.length > 0 && <Rows label="Goals" items={d.goals.list.map((g) => ({ key: g.id, icon: g.status === 'met' ? 'ok' : 'target', tone: g.status === 'met' ? 'good' : 'none', title: g.goal, end: `${option('goal_status', g.status)?.label ?? g.status}${g.progress_pct !== null && g.status !== 'met' ? `, ${Math.round(g.progress_pct)}%` : ''}` }))} />}
          {d.history.length > 0 && <Folds><Fold title="Earlier reviews" summary={String(d.history.length)}><Rows items={d.history.map((h) => ({ key: h.id, icon: 'history', tone: 'none', title: h.status === 'cancelled' ? 'Stopped' : h.status === 'closed' ? 'Closed' : h.decision === 'continue' ? 'Continued' : 'Decided', note: [h.decided_by_name, h.decision_reason].filter(Boolean).join(': '), end: h.decided_at && formatDate(h.decided_at) }))} /></Fold></Folds>}
        </Panel></div>
        {steps && (
          <>
            <Block part="reasons" title="Reasons" extra={!d.restricted && edit('reasons', Boolean(steps.dhcs_reason), 'Choose reasons')}>
              {steps.dhcs_reason ? <Facts items={[['Reason services end', <>{coded({ code: steps.dhcs_reason, label: reasonLabel(d, steps.dhcs_reason) })}{d.reasons.dhcs.find((r) => r.code === steps.dhcs_reason)?.safety && <small className="pr-sub">Safety closure, reviewed by a supervisor</small>}</>], steps.dhcs_detail && ['Details', steps.dhcs_detail], d.reasons.loopOpen || steps.loop_reason ? ['Closed-loop referral', steps.loop_reason ? coded({ code: steps.loop_reason, label: loopLabel(d, steps.loop_reason) }) : 'Not chosen'] : null, ['Recorded by', steps.reasons_by_name]]} /> : none('Not chosen.')}
              {d.contradictions.length > 0 && !closed && <div className="pr-against"><b>The record does not match this reason.</b>{d.contradictions.map((x) => <span key={x}>{x}</span>)}</div>}
            </Block>
            <Block part="discussion" title="Discussion with the member" extra={edit('discussion', steps.discussed !== null, 'Record discussion')}>
              {steps.discussed ? <Facts items={[['Discussed', formatDate(steps.discussed_on)], ['Discussion notes', steps.discussion_note]]} /> : steps.no_discussion_reason ? <Facts items={[['Discussed', 'No'], ['Reason not discussed', steps.no_discussion_reason]]} /> : none('Not recorded.')}
            </Block>
            <Block part="handoff" title="Last day and handoff" extra={edit('handoff', Boolean(steps.end_date), 'Enter last day and handoff')}>
              {steps.end_date || steps.handoff_note ? <Facts items={[['Services end', steps.end_date ? formatDate(steps.end_date) : 'Not set'], d.episode.disposition && ['Disposition', option('episode_disposition', d.episode.disposition)?.label ?? d.episode.disposition], steps.receiving_service && ['Receiving provider or service', steps.receiving_service], steps.level_of_care && ['Level of care', steps.level_of_care], steps.handoff_note && ['Notes', steps.handoff_note]]} /> : none('Not recorded.')}
              {d.handover && <Facts items={[
                ['Copy of the care plan', d.handover.care_plan ? <Link key="p" to={d.handover.care_plan.path}>{d.handover.care_plan.number}</Link> : 'No approved care plan'], ['Consent to share it', d.handover.consent ? <Link key="c" to={d.handover.consent.path}>Signed{d.handover.consent.signed_on ? ` ${formatDate(d.handover.consent.signed_on)}` : ''}</Link> : <Status key="c" tone="warn">None on file</Status>],
                ['Open referrals to pass on', d.handover.open_referrals], ['Last contact', d.handover.last_contact_on ? formatDate(d.handover.last_contact_on) : 'None'], d.handover.expected_days !== null && ['Change expected within', <>{days(d.handover.expected_days)}<small className="pr-sub">{[d.handover.source, !d.handover.confirmed && 'not confirmed by the plan'].filter(Boolean).join(', ')}</small></>],
              ]} />}
            </Block>
            <Block part="work" title="Open work" flat>
              {d.work.tasks.length + d.work.referrals.length === 0 && none('No open tasks or outgoing referrals.')}
              {(d.work.unbilled ?? 0) > 0 && <p className="pr-sub">{count(d.work.unbilled!, 'service')} of this case {d.work.unbilled === 1 ? 'is' : 'are'} not billed yet{d.work.unbilledHeld ? `, ${d.work.unbilledHeld} on hold` : ''}. Billing finishes them; the case can close. {can('service_line.view') && <Link to={`/billing/charges?member=${d.episode.member_id}`}>Open charges</Link>}</p>}
              {(d.work.visits ?? []).length > 0 && <><p className="pr-sub">{d.closing?.end_date ? `Visits after ${formatDate(d.closing.end_date)}, the last day of services. Cancel them on the calendar, or keep the ones that are still meant.` : 'Visits still on the calendar'}</p><Rows label="Visits" items={d.work.visits!.map((v) => ({ key: v.id, day: v.start_at, title: v.title, note: `${formatDateTime(v.start_at)}${v.repeats ? ', repeats' : ''}`, to: `/calendar?event=${v.id}` }))} /></>}
              {d.work.tasks.length + d.work.referrals.length > 0 && <Rows label="Open tasks and referrals" items={[
                ...d.work.tasks.map((t): RowItem => ({ key: t.id, icon: 'tasks', title: t.subject, note: `${t.assignee ?? 'Unassigned'}${t.due_date ? `, due ${formatDate(t.due_date)}` : ''}`, to: `/tasks?task=${t.id}`, actions: !locked && <><Button size="small" loading={busy === t.id} onClick={() => setOpen({ task: t, action: 'done' })}>Done</Button><MoreActions label={`Actions for ${t.subject}`} items={[{ key: 'r', label: 'Reassign task', onClick: () => setOpen({ task: t, action: 'reassign' }) }, { key: 'c', label: 'Cancel task', danger: true, onClick: () => setOpen({ task: t, action: 'cancel' }) }]} /></> })),
                ...d.work.referrals.map((r): RowItem => { const done = steps.referral_outcomes[r.id]; return { key: r.id, icon: 'referrals', tone: done ? 'good' : 'coral', title: `${r.number} ${option('referral_out_service', r.service ?? '')?.label ?? ''}`, note: done ? `Handed over: ${done.reason}` : r.organization ?? 'Outgoing referral', to: `/referrals-out/${r.id}`, actions: !locked && !done && <><Button size="small" onClick={() => setOpen({ referral: r, action: 'close' })}>Close referral</Button><MoreActions label={`Actions for ${r.number}`} items={[{ key: 'h', label: 'Hand over', onClick: () => setOpen({ referral: r, action: 'hand_over' }) }]} /></> }; }),
              ]} />}
            </Block>
            {d.checklist.length > 0 && <Block part="checklist" title="Closing checklist"><ul className="pr-checks">{d.checklist.map((s) => <li key={s.step}><Checkbox checked={Boolean(s.done)} disabled={locked || busy === s.step} onChange={(e) => void run(s.step, () => act('confirm_closing_step', { closing_id: steps.id, step: s.step, done: e.target.checked }), e.target.checked ? 'Step confirmed' : 'Step cleared')}>{s.step}{s.done && <small className="pr-sub">{s.done.by}, {formatDateTime(s.done.at)}</small>}</Checkbox></li>)}</ul></Block>}
            <Block part="approval" title="Approval">
              {steps.review_status === 'approved' ? <Facts items={[['Approved by', steps.reviewed_by_name], ['Date', formatDateTime(steps.reviewed_at)], steps.review_comment && ['Comment', steps.review_comment]]} />
                : steps.review_status === 'returned' && steps.status === 'in_progress' ? <Facts items={[['Status', <Status key="s" tone="warn">Returned</Status>], ['By', steps.reviewed_by_name], ['Requested changes', steps.review_comment]]} />
                : none(steps.review_status === 'pending' ? (d.approval?.reviewer ? `Waiting for ${d.approval.reviewer}.` : 'Waiting for a reviewer to take it.') : 'A second person approves the closure.')}
            </Block>
            {d.form.notNeeded && <Panel title={`Discontinuation request to ${d.form.plan ?? 'the plan'}`}>{none(`Not needed. ${d.form.notNeeded}`)}</Panel>}
            {d.form.required && (
              <>
                <Block part="request" title={`Discontinuation request to ${d.form.plan ?? 'the plan'}`} extra={d.notice.short && sent(d) && edit('short', Boolean(steps.short_notice_reason), 'Give reason')}>
                  <Facts items={[
                    ['Form', d.form.form ? <><Link to={`/plan-forms/${d.form.form.id}`}>{d.form.form.number}</Link> <Status tone={sent(d) ? 'good' : 'none'}>{d.form.form.answer === 'accepted' ? 'Accepted' : option('plan_form_status', d.form.form.status)?.label}</Status></> : 'Not started'],
                    d.notice.state !== 'no_end_date' && ['Notice', d.notice.state === 'waiting' ? `Send by ${formatDate(d.notice.send_by)}, ${days(d.notice.days)} before services end` : d.notice.state === 'late' ? <Status key="n" tone="bad">{`${days(d.notice.days)} before the end is no longer possible`}</Status> : <>{`Sent ${formatDate(d.form.sentOn)}, ${(d.notice.lead ?? 0) < 0 ? `${days(-d.notice.lead!)} after services ended` : `${days(d.notice.lead ?? 0)} before services end`}`}{d.notice.state === 'sent_short' && <small className="pr-sub">{`The plan asks for ${days(d.notice.days)}`}</small>}</>],
                    steps.short_notice_reason && ['Reason for short notice', steps.short_notice_reason],
                  ]} />
                </Block>
                <Block part="response" title="Plan’s response" extra={sent(d) && edit('response', Boolean(steps.plan_response || steps.no_response_reason), 'Record response')}>
                  {steps.plan_response ? <Facts items={[['Response', <Status key="r" tone={RESPONSE[steps.plan_response]?.[0] ?? 'none'}>{RESPONSE[steps.plan_response]?.[1] ?? steps.plan_response}</Status>], ['Date', formatDate(steps.plan_response_on)], ['How it came', steps.plan_response_source], steps.plan_response_note && ['Note', steps.plan_response_note], ['Recorded by', steps.plan_response_by_name]]} /> : steps.no_response_reason ? <Facts items={[['Response', 'None'], ['Reason for closing without it', steps.no_response_reason]]} /> : none(sent(d) ? 'Waiting for the plan.' : 'The request has not been sent.')}
                </Block>
              </>
            )}
            {(steps.dhcs_reason || closed) && <Panel title="Plan’s notice to the member" extra={d.can.edit && <Button type="link" onClick={() => setOpen('notice')}>{d.plan_notice.learned_on ? 'Change' : 'Record date'}</Button>}>{d.plan_notice.learned_on ? <Facts items={[['Date learned', formatDate(d.plan_notice.learned_on)]]} /> : none(`${d.plan_notice.sender ?? 'The plan'} sends the notice with appeal rights, not the agency.`)}</Panel>}
          </>
        )}
        {closed && <Amendments episodeId={d.episode.id} memberId={d.episode.member_id} rows={d.amendments} />}
      </Columns>
      {open === 'decide' && <DecideDialog d={d} onClose={() => setOpen(null)} />}{open === 'end' && <EndDialog d={d} onClose={() => setOpen(null)} />}{open === 'reasons' && <ReasonsDialog d={d} onClose={() => setOpen(null)} />}{open === 'discussion' && <DiscussionDialog d={d} onClose={() => setOpen(null)} />}{open === 'handoff' && <HandoffDialog d={d} onClose={() => setOpen(null)} />}
      {open === 'send' && <SendDialog d={d} onClose={() => setOpen(null)} />}{open === 'return' && <ReturnDialog d={d} onClose={() => setOpen(null)} />}{open === 'stop' && <StopDialog d={d} onClose={() => setOpen(null)} />}{open === 'short' && <ShortNoticeDialog d={d} onClose={() => setOpen(null)} />}{open === 'response' && <ResponseDialog d={d} onClose={() => setOpen(null)} />}{open === 'notice' && <PlanNoticeDialog d={d} onClose={() => setOpen(null)} />}
      {open && typeof open === 'object' && 'task' in open && <TaskDialog d={d} task={open.task} action={open.action} onClose={() => setOpen(null)} />}{open && typeof open === 'object' && 'referral' in open && <ReferralDialog d={d} referral={open.referral} action={open.action} onClose={() => setOpen(null)} />}
    </Page></DocumentPage>
  );
}
