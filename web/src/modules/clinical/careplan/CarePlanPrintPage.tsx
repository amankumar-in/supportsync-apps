// The member's copy of the care plan, in plain language, laid out for paper (/care-plans/:id/print). Precedent: the care plan given to a patient
// from the chart (Epic's After Visit Summary): one card for each goal, its steps to tick, who does what, whom to call, and where to sign.
// What is written for staff (a goal's "For staff", what was found in the record) is never on this paper.
import { Button, Typography } from 'antd';
import { useParams } from 'react-router';
import { quoted } from '../../../lib/quote';
import { firstName, toYou } from '../../../lib/to-you';
import { agencyToday, formatDate, formatPhone } from '../../../lib/format';
import { useMeta } from '../../../lib/meta';
import { useOnMember } from '../../../lib/on-member';
import { Icon } from '../../../ui/Icon';
import { Back, Nothing, Page } from '../../../ui/Page';
import { Letterhead, LoadError, usePickLabel } from '../shared';
import { usePlan, type ActionRow, type GoalRow, type Objective, underSteps } from './data';
import '../../../styles/careplan-print.css';

const mine = (a: ActionRow) => a.responsible_type === 'member';
/** A note of the assistant about the record itself is for staff, never for the member. */
const STAFF_ONLY = /\bno diagnosis\b|\bdiagnosis\b.{0,30}\bnot (?:on file|recorded)\b/i;
const forMember = (text: string) => text.split(/(?<=[.!?])\s+/).filter((x) => !STAFF_ONLY.test(x)).join(' ');
const same = (a?: string | null, b?: string | null) => (a ?? '').trim().toLowerCase() === (b ?? '').trim().toLowerCase();
const nowrap = (text: string) => <span className="cpp-nowrap">{text}</span>;
/** A day of the coming months needs no year. */
const short = (d: string) => { const far = Math.abs(Date.parse(d.slice(0, 10)) - Date.parse(agencyToday())) > 300 * 86_400_000; return far ? formatDate(d) : formatDate(d).replace(/, \d{4}$/, ''); };

export function CarePlanPrintPage() {
  const { id } = useParams();
  const query = usePlan(id);
  const { meta, can, personName } = useMeta();
  const label = usePickLabel(); useOnMember('care_plan', query.data?.plan);
  if (query.isLoading) return <div className="ss-page"><Typography.Text type="secondary">Loading the plan…</Typography.Text></div>;
  if (query.error || !query.data) return <LoadError page error={query.error} onRetry={() => void query.refetch()} />;
  const { plan, goals, team, lead, head } = query.data;
  const back = `/care-plans/${plan.id}`;
  if (!can('feature.print')) return <Page><Back to={back} label="Back" /><Nothing title="Trainees can’t print or export. Ask your supervisor." /></Page>;

  const name = head.member || String(plan._labels?.member_id ?? '');
  const first = firstName(plan._labels?.member_id) || firstName(name);
  // Staff write about the member; their own copy speaks to them.
  const you = (text?: string | null) => forMember(toYou(text, first));
  const title = first ? `${first}’s care plan` : 'My care plan';
  const version = `Version ${plan.version}${plan.approved_at || plan.start_date ? `, ${formatDate(plan.approved_at ?? plan.start_date!)}` : ''}`;
  const watermark = ['draft', 'returned', 'in_review'].includes(plan.status) ? 'DRAFT' : plan.status === 'superseded' ? 'OLDER VERSION' : null;
  const shown = goals.filter((g) => g.status !== 'discontinued' && !g.withheld);
  const people = lead && !team.some((t) => t.name === lead.name) ? [{ id: 'lead', name: lead.name, role: null, kind: 'internal' as const, phone: lead.phone, organization_name: null, _labels: undefined }, ...team] : [...team].sort((a, b) => Number(b.name === lead?.name) - Number(a.name === lead?.name));

  const who = (a: ActionRow) => {
    if (mine(a)) return 'You';
    if (a.responsible_type === 'staff') return a.responsible_user_name ?? (a.responsible_user_id ? personName(a.responsible_user_id) : 'Your care team');
    return a.responsible_name || label('responsible_type', a.responsible_type);
  };
  const actions = (list: ActionRow[]) => list.map((a) => (
    <li key={a.id} className={mine(a) ? 'is-mine' : undefined}>
      <span className="cpp-who">{who(a)}</span>
      <span>{a.frequency ? `${you(a.description).replace(/\.+$/, '')}, ${a.frequency.toLowerCase()}` : you(a.description)}</span>
      <span className="cpp-when">{a.status === 'done' ? '✓ Done' : a.due_date ? nowrap(short(a.due_date)) : ''}</span>
    </li>
  ));
  const step = (o: Objective, under: ActionRow[], n: number) => (
    <div className="cpp-step" key={o.id ?? n}>
      <div className="cpp-stepline">
        <span className={o.status === 'met' ? 'cpp-box is-done' : 'cpp-box'} role="img" aria-label={o.status === 'met' ? 'Done' : 'Not done yet'}>{o.status === 'met' ? '✓' : ''}</span>
        <span>{you(o.text)}</span>
        {o.target_date && nowrap(`By ${short(o.target_date)}`)}
      </div>
      {under.length > 0 && <ul className="cpp-acts">{actions(under)}</ul>}
    </div>
  );
  const goalCard = (goal: GoalRow, index: number) => {
    const open = goal.interventions.filter((a) => a.status !== 'cancelled').sort((a, b) => String(a.due_date ?? '9').localeCompare(String(b.due_date ?? '9')));
    const { under, other } = underSteps(goal.objectives ?? [], open);
    const why = you(goal.problem); const know = you(goal.measurable);
    const stands = !['not_started', 'in_progress'].includes(goal.status) ? label('goal_status', goal.status) : '';
    return (
      <section key={goal.id} className={index % 2 ? 'cpp-card cpp-new' : 'cpp-card'}>
        <div className="cpp-goal">
          <h2>{index + 1}. {you(goal.goal).replace(/\.$/, '')}</h2>
          <div className="cpp-due">{goal.target_date && nowrap(`By ${formatDate(goal.target_date)}`)}{stands && <span>{stands}</span>}</div>
        </div>
        {goal.member_words && !same(goal.member_words, plan.member_words) && <p className="cpp-said">In my words: {quoted(goal.member_words)}</p>}
        {(why || know) && (
          <div className="cpp-two">
            {why && <div><b>Why this matters</b><div>{why}</div></div>}
            {know && <div><b>How we will know it is working</b><div>{know}</div></div>}
          </div>
        )}
        {(goal.objectives ?? []).map((o, n) => step(o, under[n]!, n))}
        {other.length > 0 && <div className="cpp-step"><ul className="cpp-acts">{actions(other)}</ul></div>}
      </section>
    );
  };
  const more = ([['How I like my care', plan.preferences], ['What my team should know and respect', plan.culture], ['My strengths', plan.strengths], ['What makes this hard', plan.barriers], ['I will be ready to finish the program when', plan.graduation]] as const).filter(([, text]) => text);

  const foot = `${meta.agency.name}${meta.agency.phone ? `, ${formatPhone(meta.agency.phone)}` : ''}. Printed ${formatDate(agencyToday())} by ${meta.user.name}. Confidential health information.`;
  // The head of a following sheet and the foot of every sheet stand in the paper's margins, where the browser can write there.
  const css = (words: string) => JSON.stringify(words).replace(/</g, '\\3c ');
  const paper = `@page careplan { @top-left { content: ${css(title)} } @top-right { content: ${css(version)} } @bottom-left { content: ${css(foot)} } @bottom-right { content: counter(page) " of " counter(pages) } }`;
  return (
    <div className="ss-page cl-print-page cpp-page">
      <style>{paper}</style>
      <div className="cl-print-bar cl-no-print">
        <Back to={back} label="Back" />
        <Button type="primary" icon={<Icon name="print" />} onClick={() => window.print()}>Print</Button>
      </div>
      <article className="cl-print-sheet cpp-sheet">
        {watermark && <div className="cl-watermark" aria-label={watermark}>{watermark}</div>}
        <header className="cpp-head"><Letterhead /><span className="cpp-quiet">{version}</span></header>
        <h1 className="cpp-title">{title}</h1>
        {plan.member_words && <p className="cpp-words">{quoted(plan.member_words)}</p>}
        {shown.length ? goalCard(shown[0]!, 0) : <p>No goals are written yet.</p>}
        <div className="cpp-urgent"><b>In an emergency, call 911.</b><div>Crisis line, day and night: call or text 988.</div></div>
        <section className="cpp-team">
          <h2>My team</h2>
          {people.length ? (
            <ul>{people.map((t) => {
              const phone = t.phone || (t.kind === 'internal' ? meta.agency.phone : null);
              return <li key={t.id}><b>{t.name}</b><span>{t.role ? label('care_team_role', t.role) : 'Care manager'}</span><span>{t.kind === 'internal' ? meta.agency.name : t.organization_name || t._labels?.organization_id || ''}</span><b className="cpp-nowrap">{phone ? formatPhone(phone) : ''}</b></li>;
            })}</ul>
          ) : <p>Your care team will be listed here.</p>}
        </section>
        {shown.slice(1).map((g, i) => goalCard(g, i + 1))}
        {more.map(([heading, text]) => <section key={heading} className="cpp-card"><h2>{heading}</h2><p className="l-pre l-any">{you(text)}</p></section>)}
        <section className="cpp-sign">
          <p>{plan.member_participated === false ? 'I can ask to change this plan at any time.' : 'I helped make this plan. I can ask to change it at any time.'}</p>
          {plan.member_signed_at
            ? <p>Signed by {plan.member_signer_name} on {formatDate(plan.member_signed_at)}.</p>
            : <div className="cpp-line"><span>{name}</span><span>Date</span></div>}
          <div className="cpp-line"><span>{lead ? `${lead.name}, care manager` : 'Care manager'}</span><span>Date</span></div>
          {plan.approved_at && <p className="cpp-quiet">Reviewed by {plan.approver_name}{plan.approver_credentials ? `, ${plan.approver_credentials}` : ''} on {formatDate(plan.approved_at)}.</p>}
        </section>
        {meta.agency.branding.printFooter && <p className="cpp-quiet">{meta.agency.branding.printFooter}</p>}
        <footer className={'CSSMarginRule' in window ? 'cl-print-foot cpp-foot is-inmargin' : 'cl-print-foot cpp-foot'}>{foot}</footer>
      </article>
    </div>
  );
}
