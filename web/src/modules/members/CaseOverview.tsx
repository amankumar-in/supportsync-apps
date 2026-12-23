// Case overview (research CM-S06): the member's case on one screen, in the order staff act on it. The stage tracker
// with what the next stage still needs (the gates the records enforce), the workflow step and next three tasks; then
// the last contacts and every hold with its reason; then consent, authorizations, coverage and the care team. Three
// columns on a desktop, one on a phone. Actions: log an attempt, new note, new task, refer out, record a transition,
// start closing.
import { CheckCircleFilled, ExclamationCircleOutlined, PhoneOutlined, PlusOutlined } from '@ant-design/icons';
import { useQuery, useQueryClient } from '@tanstack/react-query';
import { Alert, App, Button, Empty, Skeleton, Space, Steps, Tag, Typography } from 'antd';
import { useState } from 'react';
import { Link } from 'react-router';
import { api } from '../../lib/api';
import { formatDate, formatDateTime } from '../../lib/format';
import { useMeta } from '../../lib/meta';
import type { RecordRow } from '../../lib/types';
import { RecordForm } from '../../platform/RecordForm';
import { act } from '../cards/data';
import { BenefitCard } from '../benefits/BenefitCard';
import { CareGaps } from '../quality/CareGaps';
import { FormHoldsCard } from '../planforms/FormHoldsCard';
import { PlanFormsCard } from '../planforms/PlanFormsCard';
import { AuthorizationCard } from './AuthorizationCard';
import { ContactDialog } from './ContactDialog';
import '../../styles/members.css';

interface Overview {
  member: { id: string; name: string; status: string; care_manager_id: string | null };
  episode: null | { id: string; number: string; stage: string; engagement_status: string | null; assessment_done?: string | null; care_plan_done?: string | null; care_manager_id: string | null; backup_care_manager_id: string | null; supervisor_id: string | null; enrolled_on: string | null; outreach_attempts: number; outreach_attempts_required: number | null; last_contact_on: string | null; next_contact_due: string | null; assessment_due: string | null; care_plan_due: string | null; populations: string[] };
  stages: Array<{ key: string; label: string; state: 'done' | 'current' | 'todo' }>;
  next: { stage: string; needs: string[] } | null;
  steps: Array<{ title: string; owner_id: string | null; due_date: string | null }>;
  tasks: { rows: Array<{ id: string; subject: string; due_date: string | null; assignee_id: string | null; priority: string | null }>; total: number };
  consent: { ascmi: { id: string; status: string; signed_on: string | null; expires_on: string | null; type: string } | null; releases: number };
  authorizations: { service: null | { id: string; number: string; status: string; start_date: string | null; end_date: string | null; units_authorized: number | null; units_used: number | null; plan_reference: string | null }; outreach: null | { id: string; number: string; status: string; start_date: string | null; end_date: string | null; plan_reference: string | null } };
  coverage: { active: boolean | null; run_at: string; payer: string | null } | null;
  contacts: Array<{ kind: 'attempt' | 'note'; id: string; date: string; method: string | null; outcome: string | null; by: string | null; number?: string }>;
  team: Array<{ id: string; name: string | null; user_id: string | null; role: string | null; organization: string | null; phone: string | null }>;
  holds: Array<{ kind: string; reason: string; link: string | null }>;
  today: string;
}

export function CaseOverview({ member }: { member: RecordRow }) {
  const { personName, option, can } = useMeta();
  const client = useQueryClient(); const { message } = App.useApp(); const [busy, setBusy] = useState(false);
  const q = useQuery({ queryKey: ['case', member.id], queryFn: () => api<Overview>(`/api/members/${member.id}/case`) });
  const [form, setForm] = useState<null | { object: string; defaults: Record<string, unknown>; title: string }>(null);
  // A workflow step opens the log here with ?contact=1.
  const [contact, setContact] = useState(() => new URLSearchParams(window.location.search).get('contact') === '1');
  if (q.isLoading) return <Skeleton active paragraph={{ rows: 10 }} />;
  if (q.error || !q.data) return <Alert type="error" showIcon title="Case could not be loaded." action={<Button size="small" onClick={() => void q.refetch()}>Retry</Button>} />;
  const d = q.data;
  const ep = d.episode;
  const refresh = () => client.invalidateQueries({ queryKey: ['case', member.id] });
  const base = { member_id: member.id, ...(ep ? { episode_id: ep.id } : {}) };
  const enroll = async () => {
    if (!ep) return; setBusy(true);
    try { const r = await act<{ enrolled_on: string }>('confirm_enrollment', { episode_id: ep.id }); void message.success(`Enrolled on ${formatDate(r.enrolled_on)}.`); await client.invalidateQueries(); }
    catch (e) { void message.error(e instanceof Error ? e.message : 'Enrollment could not be confirmed.'); } finally { setBusy(false); }
  };
  const label = (list: string, v: string | null) => (v ? option(list, v)?.label ?? v : '');

  return (
    <div className="cs">
      <div className="cs-actions">
        <Space wrap>
          {can('outreach_attempt.view') && <Button type={ep?.stage === 'outreach' ? 'primary' : 'default'} icon={<PhoneOutlined />} onClick={() => setContact(true)}>Log outreach attempt</Button>}
          <Link to={`/notes/new?member=${member.id}${ep ? `&episode=${ep.id}` : ''}`}><Button icon={<PlusOutlined />}>New note</Button></Link>
          {can('task.create') && <Button onClick={() => setForm({ object: 'task', defaults: { ...base, status: 'open' }, title: 'New task' })}>New task</Button>}
          <Link to={`/referrals-out?new=1&member=${member.id}${ep ? `&episode=${ep.id}` : ''}`}><Button>Refer out</Button></Link>
          {can('transition_event.create') && <Button onClick={() => setForm({ object: 'transition_event', defaults: { member_id: member.id }, title: 'Record transition' })}>Record transition</Button>}
          {ep && ['enrolled', 'outreach'].includes(ep.stage) && can('episode.edit') && <Link to={`/closing/${ep.id}`}><Button>{ep.enrolled_on ? 'Graduation review' : 'Close case'}</Button></Link>}
          {ep && ['closing', 'closed'].includes(ep.stage) && <Link to={`/closing/${ep.id}`}><Button type={ep.stage === 'closing' ? 'primary' : 'default'}>{ep.stage === 'closing' ? 'Continue closing' : 'Closing summary'}</Button></Link>}
        </Space>
      </div>
      {!ep ? <Alert type="info" showIcon title="No open case" action={<Link to="/referrals"><Button size="small">Referral inbox</Button></Link>} /> : (
        <div className="cs-grid">
          <section className="cs-col" aria-label="Case status">
            <div className="cs-card">
              <div className="cs-card-head"><Typography.Title level={5}>Case <Link to={`/o/episode/${ep.id}`}>{ep.number}</Link></Typography.Title>{ep.engagement_status && <Tag variant="filled">{label('engagement_status', ep.engagement_status)}</Tag>}</div>
              <Steps size="small" orientation="vertical" current={d.stages.findIndex((s) => s.state === 'current')} items={d.stages.map((s) => ({ title: s.label, status: s.state === 'done' ? 'finish' : s.state === 'current' ? 'process' : 'wait' }))} />
              {d.next && (d.next.needs.length ? (
                <div className="cs-needs"><Typography.Text strong>Required before {d.next.stage}:</Typography.Text><ul>{d.next.needs.map((n) => <li key={n}><ExclamationCircleOutlined /> {n}</li>)}</ul></div>
              ) : <div className="cs-ready"><Typography.Text type="success"><CheckCircleFilled /> {d.next.stage === 'enrolled' ? 'Ready to enroll' : `Ready for ${d.next.stage}`}</Typography.Text>{d.next.stage === 'enrolled' && can('episode.edit') && <Button type="primary" size="small" loading={busy} onClick={() => void enroll()}>Confirm enrollment</Button>}</div>)}
              <dl className="cs-facts">
                {ep.stage === 'outreach' && <><dt>Outreach attempts</dt><dd>{ep.outreach_attempts}{ep.outreach_attempts_required ? ` of ${ep.outreach_attempts_required}` : ''}</dd></>}
                {ep.enrolled_on && ['enrolled', 'closing', 'closed'].includes(ep.stage) && <><dt>Enrolled</dt><dd>{formatDate(ep.enrolled_on)}</dd></>}
                <dt>Last contact</dt><dd>{ep.last_contact_on ? formatDate(ep.last_contact_on) : 'None'}</dd>
                {ep.next_contact_due && <><dt>Next contact due</dt><dd className={ep.next_contact_due < d.today ? 'cs-late' : ''}>{formatDate(ep.next_contact_due)}</dd></>}
                {ep.assessment_done ? <><dt>Assessment done</dt><dd>{formatDate(ep.assessment_done)}</dd></> : ep.assessment_due && <><dt>Assessment due</dt><dd className={ep.assessment_due < d.today ? 'cs-late' : ''}>{formatDate(ep.assessment_due)}</dd></>}
                {ep.care_plan_done ? <><dt>Care plan done</dt><dd>{formatDate(ep.care_plan_done)}</dd></> : ep.care_plan_due && <><dt>Care plan due</dt><dd className={ep.care_plan_due < d.today ? 'cs-late' : ''}>{formatDate(ep.care_plan_due)}</dd></>}
              </dl>
            </div>
            <div className="cs-card">
              <Typography.Title level={5}>Tasks</Typography.Title>
              {d.steps.filter((s) => !d.tasks.rows.some((t) => t.subject === s.title)).length > 0 && <div className="cs-steps">{d.steps.filter((s) => !d.tasks.rows.some((t) => t.subject === s.title)).map((s) => <div key={s.title}><Tag color="blue" variant="outlined">Workflow</Tag>{s.title}{s.due_date ? <Typography.Text type="secondary"> · due {formatDate(s.due_date)}</Typography.Text> : null}</div>)}</div>}
              {d.tasks.rows.length ? (
                <ul className="cs-list">{d.tasks.rows.map((t) => <li key={t.id}><Link to={`/tasks?task=${t.id}`}>{t.subject}</Link><Typography.Text type={t.due_date && t.due_date < d.today ? 'danger' : 'secondary'} className="cs-small">{t.due_date ? formatDate(t.due_date) : 'No due date'}{t.assignee_id ? ` · ${personName(t.assignee_id)}` : ' · Unassigned'}</Typography.Text></li>)}</ul>
              ) : <Typography.Text type="secondary">No open tasks</Typography.Text>}
              {d.tasks.total > 3 && <Link to={`/tasks?view=all&member=${member.id}`}>All {d.tasks.total} tasks</Link>}
            </div>
          </section>
          <section className="cs-col" aria-label="Contacts and holds">
            {d.holds.length > 0 && (
              <div className="cs-card cs-card-warn">
                <Typography.Title level={5}>Holds</Typography.Title>
                <ul className="cs-list">{d.holds.map((h) => <li key={h.reason}><Tag color="orange" variant="filled">{h.kind}</Tag>{h.reason}{h.link && <> <Link to={h.link}>Open</Link></>}</li>)}</ul>
              </div>
            )}
            <div className="cs-card">
              <Typography.Title level={5}>Recent contacts</Typography.Title>
              {d.contacts.length ? (
                <ul className="cs-list">{d.contacts.map((c) => (
                  <li key={c.id}>
                    <span>{c.kind === 'note' ? <Link to={`/notes/${c.id}`}>{label('note_type', c.outcome) || 'Note'}</Link> : <>Outreach attempt: {label('outreach_outcome', c.outcome)}</>}{c.method ? ` · ${label(c.kind === 'note' ? 'contact_method' : 'outreach_method', c.method)}` : ''}</span>
                    <Typography.Text type="secondary" className="cs-small">{c.kind === 'attempt' ? formatDateTime(c.date) : formatDate(c.date)}{c.by ? ` · ${personName(c.by)}` : ''}</Typography.Text>
                  </li>
                ))}</ul>
              ) : <Empty image={Empty.PRESENTED_IMAGE_SIMPLE} description="No contacts yet" />}
            </div>
          </section>
          <section className="cs-col" aria-label="Consent, coverage and team">
            <CareGaps memberId={String(member.id)} />
            <div className="cs-card">
              <Typography.Title level={5}>Consent</Typography.Title>
              {d.consent.ascmi ? <div><Tag color={['active', 'expiring'].includes(d.consent.ascmi.status) ? 'green' : d.consent.ascmi.status === 'declined' ? 'orange' : 'default'} variant="filled">{label('consent_status', d.consent.ascmi.status)}</Tag> ASCMI{d.consent.ascmi.signed_on ? `, signed ${formatDate(d.consent.ascmi.signed_on)}` : ''}{d.consent.ascmi.expires_on ? `, expires ${formatDate(d.consent.ascmi.expires_on)}` : ''}</div> : <Typography.Text type="warning">No ASCMI consent on file.</Typography.Text>}
              <Typography.Text type="secondary" className="cs-small">{d.consent.releases} release{d.consent.releases === 1 ? '' : 's'} of information</Typography.Text>
            </div>
            <div className="cs-card">
              <Typography.Title level={5}>Authorizations</Typography.Title>
              {d.authorizations.service ? <div><Link to={`/o/authorization/${d.authorizations.service.id}`}>ECM services</Link> <Tag variant="filled" color={['approved', 'partial'].includes(d.authorizations.service.status) ? 'green' : 'gold'}>{label('auth_status', d.authorizations.service.status)}</Tag><div className="cs-small">{d.authorizations.service.start_date ? `${formatDate(d.authorizations.service.start_date)} to ${formatDate(d.authorizations.service.end_date)}` : 'No dates'}{d.authorizations.service.units_authorized ? ` · ${d.authorizations.service.units_used ?? 0} of ${d.authorizations.service.units_authorized} units used` : ''}{d.authorizations.service.plan_reference ? ` · ${d.authorizations.service.plan_reference}` : ''}</div></div> : <Typography.Text type="warning">No ECM services authorization</Typography.Text>}
              {d.authorizations.outreach && <div className="cs-gap"><Link to={`/o/authorization/${d.authorizations.outreach.id}`}>Outreach</Link> <Tag variant="filled">{label('auth_status', d.authorizations.outreach.status)}</Tag><div className="cs-small">Until {formatDate(d.authorizations.outreach.end_date)}{d.authorizations.outreach.plan_reference ? ` · ${d.authorizations.outreach.plan_reference}` : ''}</div></div>}
            </div>
            <div className="cs-card">
              <Typography.Title level={5}>Coverage</Typography.Title>
              {d.coverage ? <div><Tag color={d.coverage.active ? 'green' : 'red'} variant="filled">{d.coverage.active ? 'Active' : 'Not active'}</Tag> checked {formatDate(d.coverage.run_at)}{d.coverage.payer ? ` with ${d.coverage.payer}` : ''}</div> : <Typography.Text type="warning">Not checked</Typography.Text>}
            </div>
            <div className="cs-card">
              <Typography.Title level={5}>Care team</Typography.Title>
              <ul className="cs-list">
                <li><span>{ep.care_manager_id ? personName(ep.care_manager_id) : <Typography.Text type="warning">Unassigned</Typography.Text>}</span><Typography.Text type="secondary" className="cs-small">Lead Care Manager</Typography.Text></li>
                <li><span>{ep.backup_care_manager_id ? personName(ep.backup_care_manager_id) : <Typography.Text type="secondary">Unassigned</Typography.Text>}</span><Typography.Text type="secondary" className="cs-small">Backup</Typography.Text></li>
                {ep.supervisor_id && <li><span>{personName(ep.supervisor_id)}</span><Typography.Text type="secondary" className="cs-small">Supervisor</Typography.Text></li>}
                {d.team.map((t) => <li key={t.id}><span>{t.user_id ? personName(t.user_id) : t.name}</span><Typography.Text type="secondary" className="cs-small">{[label('care_team_role', t.role), t.organization].filter(Boolean).join(' · ')}</Typography.Text></li>)}
              </ul>
            </div>
          </section>
        </div>
      )}
      {ep && <div className="cs-forms"><BenefitCard memberId={member.id} /></div>}
      {ep && can('authorization.view') && <div className="cs-forms"><AuthorizationCard memberId={member.id} onChanged={() => void refresh()} /></div>}
      {ep && can('plan_form.view') && <div className="cs-forms"><PlanFormsCard subject={{ memberId: member.id, episodeId: ep.id }} /></div>}
      {ep && can('plan_form.view') && <div className="cs-forms"><FormHoldsCard episodeId={String(ep.id)} /></div>}
      {contact && <ContactDialog memberId={member.id} onClose={(logged) => { setContact(false); if (logged) void refresh(); }} />}
      {form && <RecordForm object={form.object} open defaults={form.defaults} title={form.title} onClose={() => setForm(null)} onSaved={() => { setForm(null); void refresh(); }} />}
    </div>
  );
}
