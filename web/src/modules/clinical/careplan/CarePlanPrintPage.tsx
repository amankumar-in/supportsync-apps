// The member's copy of the care plan, in plain language, laid out for paper (/care-plans/:id/print).
import { quoted } from '../../../lib/quote';
import { toYou } from '../../../lib/to-you';
import { Typography } from 'antd';
import { useParams } from 'react-router';
import { formatDate, formatPhone } from '../../../lib/format';
import { useMeta } from '../../../lib/meta';
import { useOnMember } from '../../../lib/on-member';
import { LoadError, PrintPage, usePickLabel } from '../shared';
import { usePlan, type ActionRow, type GoalRow } from './data';

const mine = (a: ActionRow) => a.responsible_type === 'member';

export function CarePlanPrintPage() {
  const { id } = useParams();
  const query = usePlan(id);
  const { meta, personName } = useMeta();
  const label = usePickLabel(); useOnMember('care_plan', query.data?.plan);
  if (query.isLoading) return <div className="ss-page"><Typography.Text type="secondary">Loading the plan…</Typography.Text></div>;
  if (query.error || !query.data) return <LoadError page error={query.error} onRetry={() => void query.refetch()} />;
  const { plan, goals, team } = query.data;
  // Staff write about the member; their own copy speaks to them.
  const you = (text?: string | null) => toYou(text, String(plan._labels?.member_id ?? '').split(' ')[0]);
  const shown = goals.filter((g) => g.status !== 'discontinued' && !g.withheld);
  const who = (a: ActionRow) => (a.responsible_type === 'staff' ? a.responsible_user_name ?? (a.responsible_user_id ? personName(a.responsible_user_id) : 'Your care team') : a.responsible_name || label('responsible_type', a.responsible_type));
  const actionLine = (a: ActionRow, withWho: boolean) => (
    <li key={a.id}>{you(a.description)}{withWho ? ` (${who(a)})` : ''}{a.frequency ? `, ${a.frequency.toLowerCase()}` : ''}{a.due_date ? `, by ${formatDate(a.due_date)}` : ''}{a.status === 'done' ? ' ✓ done' : ''}</li>
  );
  const goalBlock = (goal: GoalRow, index: number) => {
    const open = goal.interventions.filter((a) => a.status !== 'cancelled');
    return (
      <section key={goal.id} className="cl-print-section clp-print-goal">
        <h4>Goal {index + 1}: {you(goal.goal)}</h4>
        {goal.member_words && <p className="clp-print-quote">In my words: {quoted(goal.member_words)}</p>}
        <dl className="l-grid l-g6 l-m0">
          {goal.problem && <div className="cl-print-row"><dt>Why this matters</dt><dd>{you(goal.problem)}</dd></div>}
          {goal.measurable && <div className="cl-print-row"><dt>How we will know it is working</dt><dd>{you(goal.measurable)}</dd></div>}
          {goal.target_date && <div className="cl-print-row"><dt>We hope to get there by</dt><dd>{formatDate(goal.target_date)}</dd></div>}
          <div className="cl-print-row"><dt>Where things are now</dt><dd>{label('goal_status', goal.status)}{goal.progress_pct ? `, about ${Math.round(Number(goal.progress_pct))}% of the way` : ''}</dd></div>
        </dl>
        {(goal.objectives ?? []).length > 0 && <><p className="clp-print-sub">Steps along the way</p><ol className="clp-print-list">{(goal.objectives ?? []).map((o, i) => <li key={i}>{you(o.text)}{o.target_date ? ` (by ${formatDate(o.target_date)})` : ''}</li>)}</ol></>}
        {open.some(mine) && <><p className="clp-print-sub">What I will do</p><ul className="clp-print-list">{open.filter(mine).map((a) => actionLine(a, false))}</ul></>}
        {open.some((a) => !mine(a)) && <><p className="clp-print-sub">What my care team and helpers will do</p><ul className="clp-print-list">{open.filter((a) => !mine(a)).map((a) => actionLine(a, true))}</ul></>}
      </section>
    );
  };
  return (
    <PrintPage
      title="My care plan" back={`/care-plans/${plan.id}`} watermark={['draft', 'returned', 'in_review'].includes(plan.status) ? 'DRAFT' : plan.status === 'superseded' ? 'OLDER VERSION' : null}
      sub={<><span>{plan._labels?.member_id}</span><span>Plan {plan.number}, version {plan.version}</span><span>Started {formatDate(plan.start_date)}</span>{plan.review_due && <span>We will look at it together again by {formatDate(plan.review_due)}</span>}</>}
    >
      <p>This plan was made with you. It lists what you want to work on, what you will do and what your care team will do. You can ask to change it at any time.</p>
      {plan.member_words && <section className="cl-print-section"><h4>What I want</h4><p className="clp-print-quote">{quoted(plan.member_words)}</p></section>}
      {plan.preferences && <section className="cl-print-section"><h4>How I like my care</h4><p className="cl-pre l-any l-pre">{you(plan.preferences)}</p></section>}
      {plan.culture && <section className="cl-print-section"><h4>What my team should know and respect</h4><p className="cl-pre l-any l-pre">{you(plan.culture)}</p></section>}
      {plan.strengths && <section className="cl-print-section"><h4>My strengths</h4><p className="cl-pre l-any l-pre">{you(plan.strengths)}</p></section>}
      {plan.barriers && <section className="cl-print-section"><h4>What makes this hard</h4><p className="cl-pre l-any l-pre">{you(plan.barriers)}</p></section>}
      <Typography.Title level={4} className="clp-print-h">My goals</Typography.Title>
      {shown.length ? shown.map(goalBlock) : <p>No goals are written yet.</p>}
      {plan.graduation && <section className="cl-print-section"><h4>I will be ready to finish the program when</h4><p className="cl-pre l-any l-pre">{you(plan.graduation)}</p></section>}
      <Typography.Title level={4} className="clp-print-h">Who is on my team and how to reach them</Typography.Title>
      {team.length ? (
        <table className="clp-print-table">
          <thead><tr><th scope="col">Name</th><th scope="col">Role</th><th scope="col">Organization</th><th scope="col">Phone</th></tr></thead>
          <tbody>{team.map((t) => <tr key={t.id}><td>{t.name}</td><td>{t.role}</td><td>{t.kind === 'internal' ? meta.agency.name : t.organization_name || t._labels?.organization_id || ''}</td><td>{t.phone ? formatPhone(t.phone) : t.kind === 'internal' && meta.agency.phone ? formatPhone(meta.agency.phone) : ''}</td></tr>)}</tbody>
        </table>
      ) : <p>Your care team will be listed here.</p>}
      {meta.agency.phone && <p>Questions about this plan? Call {meta.agency.name} at {formatPhone(meta.agency.phone)}.</p>}
      <section className="cl-print-section clp-print-sign">
        <h4>Signatures</h4>
        {plan.member_signed_at && <p>Signed by {plan.member_signer_name} on {formatDate(plan.member_signed_at)}.</p>}
        {plan.approved_at && <p>Reviewed by {plan.approver_name}{plan.approver_credentials ? `, ${plan.approver_credentials}` : ''} on {formatDate(plan.approved_at)}.</p>}
        <div className="clp-sign-lines">
          <div className="clp-sign-line"><span>Member or representative</span><span>Date</span></div>
          <div className="clp-sign-line"><span>Care manager</span><span>Date</span></div>
        </div>
      </section>
    </PrintPage>
  );
}
