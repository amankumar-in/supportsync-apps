// The short form of each part of a person's record, on the tab that holds it (platform/TabParts.tsx): the few newest or most urgent rows, the one action that
// part is for, and the way to all of it. Precedents: Elation's chart summary and the overview lists of Healthie.
import { useQuery } from '@tanstack/react-query';
import { Button } from 'antd';
import { useState } from 'react';
import { useNavigate } from 'react-router';
import { agencyToday, dueWords, formatDate } from '../../lib/format';
import { useMeta } from '../../lib/meta';
import { useRecords } from '../../lib/records';
import type { RecordRow } from '../../lib/types';
import { RecordForm } from '../../platform/RecordForm';
import { Glance, type GlanceRow } from '../../platform/TabParts';
import { Status } from '../../ui/Page';
import { useMemberEpisodes } from '../clinical/api';
import { useListCase } from './ListCase';
import { useEpisodePlans, usePlan } from '../clinical/careplan/data';
import { StateTag } from '../clinical/referrals/ReferralViews';
import { NewReferralDrawer } from '../clinical/referrals/NewReferral';
import { useMemberReferrals } from '../clinical/referrals/data';
import { NOT_IN_CHART } from '../clinical/notes/data';
import { StartFormModal } from '../clinical/forms/StartForm';
import { OWN_FORM, StartCard } from '../clinical/interview/StartCard';
import { getAssessmentSource } from '../planforms/api';
import type { ResponseRow } from '../clinical/api';

type Props = { record: RecordRow; all: string };
const year = () => agencyToday().slice(0, 4);
const day = (d: unknown) => (d ? formatDate(String(d)).replace(new RegExp(`, ${year()}$`), '') : '');
const byMember = (member: RecordRow) => [{ field: 'member_id', op: 'eq' as const, value: member.id }];

export function CarePlanGlance({ record, all }: Props) {
  const { can, option } = useMeta(); const go = useNavigate();
  const episodes = useMemberEpisodes(can('care_plan.view') ? record.id : undefined);
  const chosen = useListCase(record.id);
  const episode = (chosen ? (episodes.data ?? []).find((e) => e.id === chosen) : undefined) ?? (episodes.data ?? []).find((e) => e.stage !== 'closed') ?? episodes.data?.[0];
  const plans = useEpisodePlans(episode?.id);
  const planId = plans.data?.draft?.id ?? plans.data?.current?.id ?? plans.data?.plans[0]?.id;
  const plan = usePlan(planId);
  if (!can('care_plan.view')) return null;
  const p = plan.data?.plan;
  const rows: GlanceRow[] = (plan.data?.goals ?? []).map((g) => ({ key: g.id, to: all, what: g.goal, who: option('goal_status', g.status)?.label, end: g.target_date ? day(g.target_date) : undefined }));
  const state = p ? option('care_plan_status', p.status)?.label : null;
  const unsigned = p?.status === 'active' && !p.member_signed_at && !p.member_declined_signature;
  return <Glance name="care plan" title={<>Care plan{state && <> <Status tone={p!.status === 'active' ? 'good' : p!.status === 'returned' ? 'warn' : 'none'}>{state}</Status></>}{unsigned && <> <Status tone="warn">Member has not signed</Status></>}</>}
    all={all} loading={episodes.isLoading || (Boolean(episode) && plans.isLoading) || (Boolean(planId) && plan.isLoading)} rows={rows} empty={p ? 'No goals yet' : 'No care plan'}
    action={!p && can('care_plan.create') && episode && <Button type="link" size="small" onClick={() => void go(`/care-plans/start?episode=${episode.id}`)}>Create care plan</Button>} />;
}

export function NotesGlance({ record, all }: Props) {
  const { can, option, personName } = useMeta(); const go = useNavigate();
  const q = useRecords('note', { filters: [...byMember(record), { field: 'status', op: 'not_in', value: NOT_IN_CHART }], sort: [{ field: 'service_date', dir: 'desc' }], pageSize: 4 }, can('note.view'));
  if (!can('note.view')) return null;
  const rows: GlanceRow[] = (q.data?.records ?? []).map((n) => ({ key: n.id, to: `/notes/${n.id}`, what: option('note_type', String(n.type))?.label ?? 'Note', who: <>{personName(n.author_id)}{n.status !== 'signed' && <> <Status tone="warn">{option('note_status', String(n.status))?.label ?? String(n.status)}</Status></>}</>, end: day(n.service_date) }));
  return <Glance name="notes" title="Notes" all={all} loading={q.isLoading} rows={rows} total={q.data?.total} empty="No notes" action={can('note.create') && <Button type="link" size="small" onClick={() => void go(`/notes/new?member=${record.id}`)}>New note</Button>} />;
}

export function AssessmentsGlance({ record, all }: Props) {
  const { can, option } = useMeta(); const [start, setStart] = useState(false);
  const q = useRecords('form_response', { filters: byMember(record), sort: [{ field: 'created_at', dir: 'desc' }], pageSize: 3 }, can('form_response.view'));
  // Where the agency has its own comprehensive assessment, the card with its next step stands here too (interview/StartCard.tsx).
  const released = can('release.own_assessment') && can('form_response.view');
  const source = useQuery({ queryKey: ['assessment-source', record.id], queryFn: () => getAssessmentSource({ memberId: record.id }), enabled: released });
  const held = useRecords('form_response', { filters: [...byMember(record), { field: 'form_key', op: 'eq', value: OWN_FORM }], sort: [{ field: 'created_at', dir: 'desc' }], pageSize: 10 }, released);
  if (!can('form_response.view')) return null;
  const own = source.data?.choice && source.data.episodeId ? source.data : null;
  const card = own && held.data ? own : null;
  const rows: GlanceRow[] = (q.data?.records ?? []).filter((r) => !card || r.form_key !== OWN_FORM).map((r) => ({ key: r.id, to: `/forms/responses/${r.id}`, what: String(r.form_name ?? r._name ?? 'Form'), who: [option('form_response_status', String(r.status))?.label, r.score_band ? String(r.score_band) : null].filter(Boolean).join(', '), end: day(r.administered_on ?? r.due_date) }));
  return (
    <>
      {card && <StartCard memberId={record.id} source={card} rows={held.data!.records as unknown as ResponseRow[]} />}
      <Glance more name="assessments" title="Assessments" all={all} loading={q.isLoading} rows={rows} total={card ? undefined : q.data?.total} empty={card ? 'No other assessments' : 'No assessments'} action={can('form_response.create') && <Button type="link" size="small" onClick={() => setStart(true)}>Start form</Button>} />
      {start && <StartFormModal open memberId={record.id} memberName={record._name as string | undefined} onClose={() => setStart(false)} />}
    </>
  );
}

const OPEN_TASK = ['open', 'in_progress', 'waiting'];
export function TasksGlance({ record, all }: Props) {
  const { can, personName } = useMeta(); const [adding, setAdding] = useState(false); const today = agencyToday();
  const q = useRecords('task', { filters: [...byMember(record), { field: 'status', op: 'in', value: OPEN_TASK }], sort: [{ field: 'due_date', dir: 'asc' }], pageSize: 5 }, can('task.view'));
  if (!can('task.view')) return null;
  const rows: GlanceRow[] = (q.data?.records ?? []).map((t) => { const due = t.due_date ? dueWords(String(t.due_date), today) : null; return { key: t.id, to: `/tasks?task=${t.id}`, what: String(t.subject), who: t.assignee_id ? personName(t.assignee_id) : 'Unassigned', end: due?.words, look: due?.look }; });
  return (
    <>
      <Glance name="tasks" title="Open tasks" count={q.data?.total} all={all} loading={q.isLoading} rows={rows} total={q.data?.total} empty="No open tasks" action={can('task.create') && <Button type="link" size="small" onClick={() => setAdding(true)}>Add task</Button>} />
      {adding && <RecordForm object="task" open title="New task" defaults={{ member_id: record.id, status: 'open' }} defaultLabels={{ member_id: String(record._name ?? '') }} onClose={() => setAdding(false)} onSaved={() => setAdding(false)} />}
    </>
  );
}

export function ReferralsOutGlance({ record, all }: Props) {
  const { can, option } = useMeta(); const [creating, setCreating] = useState(false);
  const q = useMemberReferrals(can('referral_out.view') ? record.id : undefined);
  if (!can('referral_out.view')) return null;
  const open = (q.data ?? []).filter((r) => !r.closed_on);
  const rows: GlanceRow[] = open.slice(0, 3).map((r) => ({ key: r.id, to: `/referrals-out/${r.id}`, what: option('referral_out_service', String(r.service))?.label ?? 'Referral', who: <>{String(r.organization_name ?? '')} <StateTag r={r} /></>, end: day(r.sent_on) }));
  return (
    <>
      <Glance name="referrals" title="Outgoing referrals" count={open.length} all={all} loading={q.isLoading} rows={rows} total={q.data?.length} empty="No open referrals" action={can('referral_out.create') && <Button type="link" size="small" onClick={() => setCreating(true)}>New referral</Button>} />
      {creating && <NewReferralDrawer open onClose={() => setCreating(false)} member={{ id: record.id, name: String(record._name ?? '') }} />}
    </>
  );
}

export function ContactsGlance({ record, all }: Props) {
  const { can, option, personName } = useMeta(); const go = useNavigate();
  const q = useRecords('outreach_attempt', { filters: byMember(record), sort: [{ field: 'attempted_at', dir: 'desc' }], pageSize: 3 }, can('outreach_attempt.view'));
  if (!can('outreach_attempt.view')) return null;
  const rows: GlanceRow[] = (q.data?.records ?? []).map((c) => ({ key: c.id, to: `/o/outreach_attempt/${c.id}`, what: [option('outreach_method', String(c.method))?.label, option('outreach_outcome', String(c.outcome))?.label?.toLowerCase()].filter(Boolean).join(', ') || 'Contact', who: c.staff_id ? personName(c.staff_id) : '', end: day(c.attempted_at) }));
  return <Glance name="contacts" title="Contacts" all={all} loading={q.isLoading} rows={rows} total={q.data?.total} empty="No contacts logged" action={can('note.create') && <Button type="link" size="small" onClick={() => void go(`/o/member/${record.id}?group=case&contact=1`)}>Log contact</Button>} />;
}

export function ConsentsGlance({ record, all }: Props) {
  const { can, option } = useMeta();
  const q = useRecords('consent', { filters: byMember(record), sort: [{ field: 'created_at', dir: 'desc' }], pageSize: 4 }, can('consent.view'));
  if (!can('consent.view')) return null;
  const rows: GlanceRow[] = (q.data?.records ?? []).map((c) => ({ key: c.id, to: `/o/consent/${c.id}`, what: option('consent_type', String(c.type))?.label ?? String(c._name ?? 'Consent'), who: option('consent_status', String(c.status))?.label, end: c.expires_on ? `Expires ${day(c.expires_on)}` : undefined }));
  return <Glance name="consents and disclosures" title="Consents and disclosures" all={all} loading={q.isLoading} rows={rows} total={q.data?.total} empty="No consents on file" />;
}

export function FamilyGlance({ record, all }: Props) {
  const { can, option } = useMeta();
  const q = useRecords('member_contact', { filters: byMember(record), pageSize: 5 }, can('member_contact.view'));
  if (!can('member_contact.view')) return null;
  const rows: GlanceRow[] = (q.data?.records ?? []).map((c) => ({ key: c.id, to: `/o/member_contact/${c.id}`, what: String(c._name ?? ''), who: [option('relationship', String(c.relationship))?.label, c.phone ? String(c.phone) : null].filter(Boolean).join(', ') }));
  return <Glance name="family and helpers" title="Family and helpers" all={all} loading={q.isLoading} rows={rows} total={q.data?.total} empty="Nobody recorded" />;
}

export function AddressesGlance({ record, all }: Props) {
  const { can } = useMeta();
  const q = useRecords('member_address', { filters: byMember(record), pageSize: 3 }, can('member_address.view'));
  if (!can('member_address.view')) return null;
  const rows: GlanceRow[] = (q.data?.records ?? []).map((a) => ({ key: a.id, to: `/o/member_address/${a.id}`, what: String(a.contact_name || a.city || 'Address'), who: a.confidential ? 'Confidential' : String(a.city ?? ''), end: a.used_until ? `Until ${day(a.used_until)}` : undefined }));
  return <Glance name="addresses" title="Other addresses" all={all} loading={q.isLoading} rows={rows} total={q.data?.total} empty="No other address" />;
}

export function IncomingReferralsGlance({ record, all }: Props) {
  const { can, option } = useMeta();
  const q = useRecords('referral', { filters: byMember(record), sort: [{ field: 'received_at', dir: 'desc' }], pageSize: 3 }, can('referral.view'));
  if (!can('referral.view')) return null;
  const rows: GlanceRow[] = (q.data?.records ?? []).map((r) => ({ key: r.id, to: `/referrals/${r.id}`, what: String(r.number ?? r._name ?? 'Referral'), who: [option('referral_status', String(r.status))?.label, r.referrer_name ? String(r.referrer_name) : null].filter(Boolean).join(', '), end: day(r.received_at) }));
  return <Glance name="referrals" title="How they came to us" all={all} loading={q.isLoading} rows={rows} total={q.data?.total} empty="No incoming referral" />;
}
