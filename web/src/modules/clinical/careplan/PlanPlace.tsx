// The care plan on the member's page, to read at once: how it stands with its one next step, the goals and who does what for them, who agreed, where it was sent, and what else hangs on it.
// The words are written on the plan's own page (PlanView.tsx), one press away. Looked at on Mobbin on 2026-12-28: Navan's trip page (the next thing large, the rest as rows under it).
import { App, Button, Dropdown, Progress, type MenuProps } from 'antd';
import { useState, type ReactNode } from 'react';
import { Link, useNavigate } from 'react-router';
import { dueWords, formatDate, formatDateTime, formatPhone } from '../../../lib/format';
import { useMeta } from '../../../lib/meta';
import { quoted } from '../../../lib/quote';
import { filesItem, historyItem } from '../../../platform/FieldValue';
import { Band, Rows, type RowItem } from '../../../ui/Cards';
import { Icon, type IconName } from '../../../ui/Icon';
import { MoreActions, Panel, Status, type Tone } from '../../../ui/Page';
import { cPost, useToday } from '../api';
import { CallCareTeam } from '../CareTeamContact';
import { SignatureLines } from '../MemberSignature';
import { usePickLabel } from '../shared';
import { useSize } from '../../../ui/size';
import { useTopics } from '../../members/NextBand';
import type { AssessmentState } from './assessment-state';
import { ActionDrawer } from './Editors';
import { gathered, isOpenGoal, overdue, responsibleText, SHARED_WAYS, type ActionRow, type GoalRow, type PlanView, type TeamRow } from './data';
import { usePlanActs, usePlanRun, type PlanActs, type Run } from './PlanActs';
import { useParticipation } from './PlanFoot';
import { useFunds } from './PlanWork';
import '../../../styles/careplan.css';
import '../../../styles/member-plan-notes.css';

const GOAL_TONE: Record<string, Tone> = { met: 'good', in_progress: 'info', partly_met: 'info', on_hold: 'warn', not_met: 'warn' };

/** How the plan stands and the one thing to do now: coral when this person can do it, pale when somebody else has it or nothing waits. */
function Standing({ view, name, acts, page, today, over, dots }: { view: PlanView; name: string; acts: PlanActs; page: string; today: string; /** What this is and how it stands, over the title. */ over: ReactNode; /** What else can be done with the plan. */ dots: ReactNode }) {
  const { plan } = view; const { personName, meta } = useMeta(); const n = view.goals.length; const goals = n === 1 ? '1 goal' : `${n} goals`; const { may, soon, signature } = acts;
  const go = (words: string, to = page) => <Link to={to}><Button type="primary">{words}</Button></Link>; const sign = <Button type="primary" onClick={acts.sign}>{signature.mayAsk ? 'Ask for signature' : 'Record signature'}</Button>;
  const mark = (icon: IconName) => <Icon name={icon} size={24} />;
  const author = plan.submitted_by ?? plan.author_id;
  if (plan.status === 'returned') {
    const mine = meta.user.id === author; const said = <>{plan.return_comment ? quoted(plan.return_comment) : null}</>;
    return mine && view.can.edit ? <Band over={over} mark={mark('undo')} title={`${plan.returned_by ? personName(plan.returned_by) : 'The reviewer'} asks for changes`} actions={<>{dots}{go('Change the plan')}</>}>{said}</Band> : <Band over={over} calm mark={mark('undo')} title={`Returned to ${personName(author)} for changes`} actions={<>{dots}<Link to={page}><Button>Open the plan</Button></Link></>}>{said}</Band>;
  }
  if (plan.status === 'draft') {
    if (!view.can.edit) return <Band over={over} calm mark={mark('edit')} title="The plan is still a draft" actions={<>{dots}<Link to={page}><Button>Read the draft</Button></Link></>}>{personName(plan.author_id)} is writing it. {goals} so far.</Band>;
    return <Band over={over} mark={mark('send')} title="The plan is ready for approval" actions={<>{dots}<Link to={page}><Button>Read it once more</Button></Link><Button type="primary" onClick={() => acts.open('submit')}>Submit for approval</Button></>}>{goals}, nothing missing. {view.head.reviewer ? `${view.head.reviewer} approves it.` : 'A supervisor approves it.'}</Band>;
  }
  if (plan.status === 'in_review') {
    const since = plan.submitted_at ? `${personName(plan.submitted_by)} sent it on ${formatDateTime(plan.submitted_at)}.` : null;
    if (view.can.approve) return <Band over={over} mark={mark('seal')} title={`${name}’s care plan waits for approval`} actions={<>{dots}{go('Read and approve')}</>}>{since}</Band>;
    return <Band over={over} calm mark={mark('clock')} title={plan.reviewer_id ? `Waiting for ${personName(plan.reviewer_id)} to approve` : 'Waiting for a supervisor to approve'} actions={<>{dots}{may.sign && <Button onClick={acts.sign}>{signature.mayAsk ? 'Ask for signature' : 'Record signature'}</Button>}</>}>{since}{may.sign ? ` Meanwhile ${name} can sign it.` : ''}</Band>;
  }
  if (plan.status === 'active') {
    const until = view.review.due ? `Review it by ${formatDate(view.review.due)}.` : 'It has no review date yet.'; const later = plan.start_date && String(plan.start_date).slice(0, 10) > today ? `It starts on ${formatDate(plan.start_date)}. ` : '';
    if (may.review && (view.review.overdue || soon)) return <Band over={over} mark={mark(view.review.overdue ? 'late' : 'clock')} title={`Go over the plan with ${name}`} actions={<>{dots}<Button type="primary" onClick={() => void acts.recordReview()}>Record review</Button></>}>{view.review.overdue ? <span className="is-late">The review was due {formatDate(view.review.due)}.</span> : `The review is due ${formatDate(view.review.due)}.`} Record it, or start a new version when something changed.</Band>;
    if (may.sign) return <Band over={over} mark={mark('signature')} title={`Get ${name}’s signature`} actions={<>{dots}{sign}</>}>{later}The plan is approved. {name} has not signed it yet.</Band>;
    if (may.summary && !plan.summary_shared_at) return <Band over={over} mark={mark('send')} title={`Give ${name} the plan`} actions={<>{dots}<Button type="primary" onClick={() => acts.open('summary')}>Send summary</Button></>}>{later}A short summary goes to the member website. {until}</Band>;
    return <Band over={over} calm mark={mark('ok')} title="The plan is in effect" actions={<>{dots}<Link to={page}><Button>Open the plan</Button></Link></>}>{later}{until}{signature.waiting ? ` Waiting for ${signature.waiting.name} to sign.` : ''}{acts.next ? <> <Link to={`/care-plans/${acts.next.id}`}>Version {acts.next.version}</Link> is being written.</> : null}</Band>;
  }
  return null;
}

/** What one line of the server asks for, as the act a person does: "Choose a core service", for the goal it belongs to. */
const ACT: Array<[RegExp, string]> = [[/at least one ECM core service/i, 'Choose a core service'], [/add at least one action/i, 'Add a first action'], [/choose the area of need/i, 'Choose the area of need'], [/target date is before/i, 'Set a target date after the start'], [/^Add at least one goal/i, 'Add the first goal'], [/^Member participation/i, 'Say whether the member helped make the plan']];
const actOf = (words: string) => ACT.find(([is]) => is.test(words))?.[1] ?? `${words.charAt(0).toUpperCase()}${words.slice(1).replace(/\.$/, '')}`;
/** A draft is what is left of it: each thing is a row that opens where it is done, and only what somebody has to do elsewhere first has a button (the assessment, assessment-state.ts). */
function Left({ list, assessment, page, over, dots, goals, state }: { goals: number; /** How it stands, where the name stands over it. */ state: ReactNode; list: string[]; assessment: AssessmentState; page: string; over: ReactNode; dots: ReactNode }) {
  const mine = list.filter((w) => !/assessment/i.test(w)); const waits = mine.length < list.length; const [all, setAll] = useState(false); const m = assessment.missing; const topics = useTopics(m?.to); const phone = useSize() === 'phone';
  const rows: RowItem[] = [
    ...(waits && m ? [{ key: 'assessment', title: 'Assessment', note: topics?.done ? `${topics.done} of ${topics.total} parts done` : m.short ?? m.title, actions: m.to ? <Link to={m.to}><Button type="primary">{m.act ?? m.action}</Button></Link> : undefined }] : waits ? [{ key: 'assessment', title: list.find((w) => /assessment/i.test(w))! }] : []),
    ...gathered(mine).map(({ words: w }, i): RowItem => {
      const areas = /^For each area,.*?: (.+?)\.?$/s.exec(w)?.[1]?.split(', ');
      if (areas) return { key: `${i}`, title: areas.length === 1 ? 'Go through the last area of need' : `Go through ${areas.length} more areas of need`, note: areas.length > 3 ? `${areas.slice(0, 3).join(', ')} and others` : areas.join(', '), to: page };
      const named = /^(?:“(.*)”|(\d+ goals)): (.+)$/s.exec(w); return { key: `${i}`, title: actOf(named?.[3] ?? w), note: named?.[1] ? (goals > 1 ? `For the goal “${few(named[1])}”` : undefined) : named?.[2] ? `For ${named[2]}` : undefined, to: page };
    }),
  ];
  const max = 6; const shown = all ? rows : rows.slice(0, max); const left = rows.length === 1 ? '1 thing left to do' : `${rows.length} things left to do`;
  return (
    <section className="mpn-left" aria-label="What is left to do on the care plan">
      <header>{phone ? <div><h2>Care plan</h2><p>{state}. {left}</p></div> : <div><small>{over}</small><h2>{left}</h2></div>}{dots}</header>
      <Rows label="Left to do" items={shown} />{rows.length > max && <Button type="link" className="mpn-more" onClick={() => setAll(!all)}>{all ? 'Show fewer' : `Show all ${rows.length}`}</Button>}
    </section>
  );
}
/** The first words of a goal, enough to tell it from the others. */
const few = (goal: string) => { const w = goal.replace(/[….]+$/, '').split(' '); return w.length > 6 ? `${w.slice(0, 5).join(' ')}…` : w.join(' '); };
/** The goals of a draft in short: what each wants and how it stands. The words are written on the plan's own page. */
function ShortGoals({ view, page }: { view: PlanView; page: string }) {
  const label = usePickLabel(); const add = view.can.edit && <Link to={page}>Add goal</Link>;
  return <Panel title="Goals" count={view.goals.length || undefined} extra={view.goals.length > 0 && add}>{view.goals.length ? <Rows label="Goals" items={view.goals.map((g) => ({ key: g.id, title: g.goal, note: [label('care_domain', g.domain), label('goal_status', g.status).toLowerCase()].filter(Boolean).join(', '), to: page }))} /> : <p className="mb-none">A goal says what {view.head.member ?? 'the member'} wants to change. {add}</p>}</Panel>;
}

function Goals({ view, acts, reload, today, page }: { view: PlanView; acts: PlanActs; reload: () => void; today: string; page: string }) {
  const { plan } = view; const { can, personName } = useMeta(); const label = usePickLabel(); const navigate = useNavigate(); const [action, setAction] = useState<ActionRow | null>(null); const live = plan.status === 'active' && can('care_plan_intervention.edit');
  const row = (a: ActionRow): RowItem => {
    const done = a.status === 'done'; const late = !done && overdue(a.due_date, today); const who = responsibleText(a, personName, (v) => label('responsible_type', v));
    return { key: a.id, icon: done ? 'check' : a.responsible_type === 'member' ? 'hand' : a.responsible_type === 'staff' ? 'person' : 'group', tone: done ? 'good' : 'none', title: a.description, note: [who, a.frequency].filter(Boolean).join(', '), late, end: done ? 'Done' : a.due_date ? (late ? `Was due ${formatDate(a.due_date)}` : `By ${formatDate(a.due_date)}`) : a.status === 'in_progress' ? label('intervention_status', a.status) : undefined, ...(live ? { onClick: () => setAction(a) } : a.task_id && can('task.view') ? { to: `/tasks?task=${a.task_id}` } : {}) };
  };
  const menu = (g: GoalRow): NonNullable<MenuProps['items']> => (plan.status !== 'active' || !isOpenGoal(g) ? [] : [
    ...(can('note.create') ? [{ key: 'note', label: 'Write note about it', onClick: () => void navigate(`/notes/new?member=${plan.member_id}&episode=${plan.episode_id}&goal=${g.id}`) }] : []), ...(can('referral_out.create') ? [{ key: 'refer', label: 'Refer out', onClick: () => acts.refer(g) }] : []),
  ]);
  if (!view.goals.length) return <Panel title="Goals"><p className="mb-none">No goals yet. A goal says what {view.head.member ?? 'the member'} wants to change, and who does what for it.</p>{view.can.edit && <Link className="mpn-more" to={page}>Add the first goal</Link>}</Panel>;
  return (
    <Panel title="Goals" count={view.goals.length} extra={<Link to={page}>{view.can.edit ? 'Change' : 'Read the whole plan'}</Link>}>
      <ol className="mpn-goals">{view.goals.map((g) => {
        const pct = Math.round(Number(g.progress_pct ?? 0)); const open = isOpenGoal(g); const late = open && overdue(g.target_date, today); const objectives = g.objectives ?? []; const met = objectives.filter((o) => o.status === 'met').length; const items = menu(g); const actions = g.interventions.filter((a) => a.status !== 'cancelled');
        return (
          <li key={g.id}>
            <div className="mpn-goal">
              <h3>{g.goal}</h3>
              {items.length > 0 && <Dropdown trigger={['click']} placement="bottomRight" menu={{ items }}><Button type="text" icon={<Icon name="more" />} aria-label={`More actions for ${g.goal}`} /></Dropdown>}
              <p><Status tone={GOAL_TONE[g.status] ?? 'none'}>{label('goal_status', g.status)}</Status><span>{label('care_domain', g.domain)}</span>{g.target_date && <span className={late ? 'is-late' : undefined}>{late ? 'Was due' : 'By'} {formatDate(g.target_date)}</span>}{objectives.length > 0 && <span>{met} of {objectives.length} {objectives.length === 1 ? 'objective' : 'objectives'} met</span>}{g.withheld && <span><Icon name="lock" size={12} /> Not in the member’s copy</span>}</p>
              {g.member_words && <blockquote>{quoted(g.member_words)}</blockquote>}
              {(plan.status === 'active' || pct > 0) && <div className="mpn-progress"><Progress percent={pct} showInfo={false} aria-label={`Progress: ${pct} percent`} /><b>{pct}%</b>{acts.may.progress && open && <Button size="small" data-saves onClick={() => acts.progress(g)}>Record progress</Button>}</div>}
            </div>
            {actions.length > 0 ? <Rows label={`Who does what for: ${g.goal}`} items={actions.map(row)} /> : <p className="mb-none">Nobody has a part in this goal yet.</p>}
          </li>);
      })}</ol>
      <ActionDrawer open={Boolean(action)} onClose={() => setAction(null)} onSaved={reload} plan={plan} goals={view.goals} team={view.team} action={action ?? undefined} goalId={action?.goal_id} progressOnly />
    </Panel>
  );
}

/** Whether the member took part, who signed, who prepared it and who approved it. */
function Agreed({ view, acts, run }: { view: PlanView; acts: PlanActs; run: Run }) {
  const { plan, head } = view; const { personName } = useMeta(); const label = usePickLabel(); const part = useParticipation(view, run); const name = head.member ?? 'The member';
  const signed = Boolean(plan.member_signed_at); const declined = Boolean(plan.member_declined_signature); const how = plan.member_signature_method === 'written' ? 'on paper' : plan.member_signature_method === 'verbal' ? 'spoken' : label('consent_method', plan.member_signature_method).toLowerCase();
  const signButtons = !signed && acts.may.sign ? <MoreActions label="Other ways to sign" items={acts.signature.mayAsk ? [{ key: 'paper', label: 'Record paper or spoken signature', onClick: () => acts.open('record-signature') }] : []}><Button size="small" onClick={acts.sign}>{acts.signature.mayAsk ? 'Ask for signature' : 'Record signature'}</Button></MoreActions> : !signed && declined && acts.may.give ? <Button size="small" onClick={() => acts.open('record-signature')}>Record signature</Button> : undefined;
  const rows: RowItem[] = [
    { key: 'part', icon: part.known ? 'check' : 'group', tone: part.known ? 'good' : 'none', title: part.words ?? 'Whether the member took part is not recorded', note: part.known ? undefined : 'The plan is made with the member', actions: view.can.edit ? <Button size="small" onClick={part.record}>{part.known ? 'Change' : 'Record participation'}</Button> : undefined },
    { key: 'member', icon: signed ? 'check' : 'signature', tone: signed ? 'good' : declined ? 'warn' : 'none', title: signed ? `${plan.member_signer_name ?? name} signed` : declined ? `${name} does not sign` : `${name} has not signed`, actions: signButtons,
      note: signed ? <>{[plan.member_signer_relationship && `For the member (${label('relationship', plan.member_signer_relationship).toLowerCase()})`, `${plan.member_signed_on ? formatDate(plan.member_signed_on) : formatDateTime(plan.member_signed_at)}, ${how}`, plan.member_signature_method === 'written' && !plan.member_signature_file_id && 'no scan on file', plan.member_signature_note].filter(Boolean).join('. ')}{plan.member_signature_file_id && <> <Link to={`/o/document/${plan.member_signature_file_id}`}>Signed paper</Link></>}</> : declined ? [label('signature_decline_reason', plan.member_decline_reason), plan.member_signature_note].filter(Boolean).join('. ') : undefined },
    { key: 'author', icon: plan.submitted_at ? 'check' : 'edit', tone: plan.submitted_at ? 'good' : 'none', title: `${plan.submitted_at ? 'Prepared by' : 'Written by'} ${personName(plan.submitted_by ?? plan.author_id)}`, note: plan.submitted_at ? `Sent for approval ${formatDateTime(plan.submitted_at)}` : 'Not sent for approval yet' },
    { key: 'approver', icon: plan.approved_at ? 'check' : 'seal', tone: plan.approved_at ? 'good' : 'none', title: plan.approved_at ? `Approved by ${plan.approver_name ?? personName(plan.approved_by)}${plan.approver_credentials ? `, ${plan.approver_credentials}` : ''}` : `${plan.reviewer_id ? personName(plan.reviewer_id) : view.head.reviewer ?? 'A supervisor'} has not approved it yet`, note: plan.approved_at ? [formatDateTime(plan.approved_at), plan.approval_comment].filter(Boolean).join('. ') : undefined },
  ];
  return <Panel title="Who agreed"><Rows label="Who agreed" items={rows} />{!signed && acts.signature.waiting && <div className="mpn-waiting"><SignatureLines lines={[acts.signature.waiting]} may={acts.may.give} /></div>}{part.dialog}</Panel>;
}

/** What the member and others were given of this plan, and the ways to give it. */
function Given({ view, acts, run }: { view: PlanView; acts: PlanActs; run: Run }) {
  const { plan, head } = view; const { can } = useMeta(); const name = head.member ?? 'The member';
  const rows: RowItem[] = [
    { key: 'member', icon: plan.summary_shared_at ? 'check' : 'send', tone: plan.summary_shared_at ? 'good' : 'none', title: plan.summary_shared_at ? `${name} has it` : `${name} does not have it yet`, note: plan.summary_shared_at ? `${String(plan.summary_shared_how)}, ${formatDateTime(plan.summary_shared_at)}` : undefined,
      actions: acts.may.give ? <><Dropdown trigger={['click']} placement="bottomRight" menu={{ items: SHARED_WAYS.map((how) => ({ key: how, label: how, onClick: () => void run(() => cPost(`/care-plans/${plan.id}/summary-shared`, { how }), 'Recorded') })) }}><Button data-saves size="small">Record delivery</Button></Dropdown>{acts.may.summary && plan.summary_shared_at && <Button size="small" onClick={() => acts.open('summary')}>Send summary</Button>}</> : undefined },
    ...(can('feature.print') ? [{ key: 'print', icon: 'print' as const, tone: 'none' as const, title: 'Print the member’s copy', note: 'In plain words, without goals that are held back', to: `/care-plans/${plan.id}/print` }] : []),
    ...(view.copy_id ? [{ key: 'pdf', icon: 'file' as const, tone: 'none' as const, title: 'Approved copy (PDF)', note: 'Send it from there to the health plan or the care team, and see where it went', to: `/o/document/${view.copy_id}` }] : []),
  ];
  return <Panel title="Where it was given"><Rows label="Where it was given" items={rows} /></Panel>;
}

function Team({ view }: { view: PlanView }) {
  const label = usePickLabel(); const { can, meta } = useMeta(); const [calling, setCalling] = useState<TeamRow | null>(null); if (!view.team.length) return null;
  const rows = [...view.team].sort((a, b) => Number(b.kind === 'internal') - Number(a.kind === 'internal')).map((t): RowItem => ({ key: t.id, face: t.name, title: t.name, note: [label('care_team_role', t.role), t.kind === 'internal' ? meta.agency.name : t.organization_name || t._labels?.organization_id].filter(Boolean).join(', '),
    actions: <>{t.phone && <a href={`tel:${t.phone}`}>{formatPhone(t.phone)}</a>}{t.kind === 'outside' && can('care_team_member.view') && <Button size="small" onClick={() => setCalling(t)}>Log call</Button>}</> }));
  return <Panel title="Care team" count={rows.length} extra={can('care_team_member.edit') && <Link to={`/care-plans/${view.plan.id}`}>Change</Link>}><Rows label="Care team" items={rows} />{calling && <CallCareTeam person={calling} memberId={view.plan.member_id} onClose={() => setCalling(null)} />}</Panel>;
}

function Money({ view, run, acts }: { view: PlanView; run: Run; acts: PlanActs }) {
  const { lines, dialog } = useFunds({ view, run }); if (!lines.length) return null;
  return <Panel title="Flexible funds" extra={acts.may.funds && <Button type="link" size="small" onClick={() => acts.open('funds')}>Request more</Button>}><Rows label="Flexible funds" items={lines.map((f) => ({ key: f.id, icon: 'billing', tone: 'none', title: f.title, note: <>{[f.about, f.who, f.note].filter(Boolean).join('. ')}{f.receipt && <> <Link to={`/o/document/${f.receipt}`}>Receipt</Link></>}</>, end: f.status, actions: f.acts ?? undefined }))} />{dialog}</Panel>;
}

export function PlanPlace({ view, name, assessment, reload, current }: { view: PlanView; /** What the member is called. */ name: string; assessment: AssessmentState; reload: () => void; /** The version in effect, when this one is older. */ current: string | null }) {
  const { plan } = view; const { can } = useMeta(); const label = usePickLabel(); const navigate = useNavigate(); const today = useToday(); const page = `/care-plans/${plan.id}`; const run = usePlanRun(reload);  const { message } = App.useApp();
  /* The band says at once how the plan stands now. */ const acts = usePlanActs({ view, run, reload, onOpenPlan: (id) => void navigate(`/care-plans/${id}`), onDone: () => { void message.success('Sent for approval'); } }); const { may } = acts; const old = ['superseded', 'closed'].includes(plan.status);
  const more: Array<RowItem | false> = [
    { key: 'thread', icon: 'link', tone: 'none', title: 'Needs, notes and charges', note: 'What was found, the goal for it, the notes that worked on it and what was billed', onClick: () => acts.open('thread') },
    may.funds && !view.funds.length && { key: 'funds', icon: 'billing', tone: 'none', title: 'Request flexible funds', note: 'Money for something the plan needs and no insurance pays', onClick: () => acts.open('funds') },
    ...view.versions.filter((v) => v.id !== plan.id).map((v): RowItem => ({ key: v.id, icon: 'history', tone: 'none', title: `Version ${v.version}`, note: [v.approved_at ? `Approved ${formatDate(v.approved_at)}${v.superseded_on ? `, replaced ${formatDate(v.superseded_on)}` : ''}` : label('care_plan_status', v.status), v.change_reason].filter(Boolean).join('. '), to: `/care-plans/${v.id}` })),
    view.versions.length > 1 && { key: 'compare', icon: 'swap', tone: 'none', title: 'Compare versions', onClick: () => acts.open('compare') },
  ];
  const [aside, setAside] = useState(false); const standing = plan.status === 'active' && plan.start_date && String(plan.start_date).slice(0, 10) > today ? `Approved, starts ${formatDate(plan.start_date)}` : label('care_plan_status', plan.status);
  const due = view.head.due && plan.status !== 'active' ? dueWords(view.head.due, today) : null; const until = <>{plan.version > 1 ? `, version ${plan.version}` : ''}{due && !old && (due.look === 'is-late' ? <span className="is-late">, {due.words.toLowerCase()}</span> : `, due ${due.words === 'Today' ? 'today' : due.words}`)}</>; const state = <>{standing}{until}</>; const over = <>Care plan, {standing.charAt(0).toLowerCase()}{standing.slice(1)}{until}</>;
  const dots = <MoreActions items={[
    ...(view.can.edit || view.can.approve ? [{ key: 'open', label: <Link to={page}>Open the plan</Link> }] : []), ...(may.version ? [{ key: 'version', label: 'Create new version', onClick: () => void acts.newVersion() }] : []), ...(may.review ? [{ key: 'review', label: 'Record review', onClick: () => void acts.recordReview() }] : []),
    ...(can('feature.print') ? [{ key: 'print', label: <Link to={`${page}/print`}>Print member copy</Link> }] : []), filesItem('care_plan', plan.id), historyItem('care_plan', plan.id),
  ]} />;
  const writing = !old && ['draft', 'returned'].includes(plan.status) && view.can.edit; const left = writing && acts.missing.length > 0;
  return (
    <div className="plc-stack plc-says">
      {(!left || plan.status === 'returned') && (old ? <Band over={over} calm mark={<Icon name="history" size={24} />} title={plan.status === 'closed' ? 'This plan is closed' : 'A newer version is in effect'} actions={<>{dots}{current && current !== plan.id && <Link to={`/care-plans/${current}`}><Button>Open the current version</Button></Link>}</>}>{plan.superseded_on ? `Since ${formatDate(plan.superseded_on)}.` : 'It stays here to read.'}</Band> : <Standing view={view} name={name} acts={acts} page={page} today={today} over={over} dots={dots} />)}
      {writing ? <div className="mo-two"><div className="mo-work">{left && <Left list={acts.missing} assessment={assessment} page={page} over={over} state={state} goals={view.goals.length} dots={plan.status === 'returned' ? null : dots} />}{!left && <Goals view={view} acts={acts} reload={reload} today={today} page={page} />}</div>{left && <aside aria-label="Goals"><ShortGoals view={view} page={page} /></aside>}</div>
        : <Goals view={view} acts={acts} reload={reload} today={today} page={page} />}
      {/* Who agreed, where it was given, who works on it, what it paid and its earlier versions: for the day somebody asks. */}
      <button type="button" className="mpn-aside" aria-expanded={aside} onClick={() => setAside(!aside)}><b>More about this plan</b><span>Who agreed, copies given, the care team{view.versions.length > 1 ? ', versions' : ''}</span><Icon name={aside ? 'up' : 'down'} size={16} /></button>
      {aside && <>
        <Agreed view={view} acts={acts} run={run} />
        {(plan.approved_at || plan.summary_shared_at) && <Given view={view} acts={acts} run={run} />}
        <Team view={view} />
        <Money view={view} run={run} acts={acts} />
        <Panel title="Notes, money and versions"><Rows label="Notes, money and versions" items={more.filter((x): x is RowItem => Boolean(x))} /></Panel>
      </>}
      {acts.windows}
      {!can('care_plan.edit') && <p className="mb-none">Care managers and supervisors change the plan.</p>}
    </div>
  );
}
