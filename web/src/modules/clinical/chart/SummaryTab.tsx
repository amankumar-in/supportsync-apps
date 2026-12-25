// What a care manager reads before a visit, on one page: alerts, problems, medications, allergies, the latest readings, screening results, consents, stays,
// the next appointment and the last notes, each leading to its own part. Precedent: the snapshot of a chart in Epic.
import { useQuery } from '@tanstack/react-query';
import { Skeleton } from 'antd';
import type { ReactNode } from 'react';
import { Link } from 'react-router';
import { api } from '../../../lib/api';
import { agencyToday, formatDate, formatDateTime } from '../../../lib/format';
import { useMeta } from '../../../lib/meta';
import type { RecordRow } from '../../../lib/types';
import { Notice, Section, Status } from '../../../ui/Page';
import { AuthorizationState } from '../../members/AuthorizationHead';
import { useChart } from '../api';
import { LoadError, PickTag } from '../shared';
import '../../../styles/health-record.css';

/** A flag a form sets is a short code such as fall_risk. */
const flagWords = (code: string) => { const t = code.replace(/_/g, ' '); return t.charAt(0).toUpperCase() + t.slice(1); };
const all = (to: string) => <Link to={to}>All</Link>;
const Lines = ({ rows, none }: { rows: Array<{ key: string; what: ReactNode; more?: ReactNode; tag?: ReactNode; to?: string }>; none: string }) => (rows.length ? <ul className="hr-lines">{rows.map((r) => <li key={r.key}><span>{r.to ? <Link to={r.to}>{r.what}</Link> : <b>{r.what}</b>}{r.more && <small>{r.more}</small>}</span>{r.tag}</li>)}</ul> : <p className="hr-none">{none}</p>);

export function SummaryTab({ member }: { member: RecordRow }) {
  const { can, option, personName } = useMeta(); const memberId = String(member.id); const chart = useChart(memberId);
  const notes = useQuery({ queryKey: ['records', 'note', 'summary', memberId], enabled: can('note.view'), queryFn: () => api<{ records: RecordRow[] }>('/api/o/note/query', { json: { filters: [{ field: 'member_id', op: 'eq', value: memberId }], sort: [{ field: 'service_date', dir: 'desc' }], pageSize: 5 } }).then((r) => r.records) });
  const about = (object: string, filters: Array<Record<string, unknown>>, sort: string) => ({ queryKey: ['records', object, 'summary', memberId], enabled: can(`${object}.view`), queryFn: () => api<{ records: RecordRow[]; total: number }>(`/api/o/${object}/query`, { json: { filters: [{ field: 'member_id', op: 'eq', value: memberId }, ...filters], sort: [{ field: sort, dir: 'asc' }], pageSize: 5 } }) });
  const tasks = useQuery(about('task', [{ field: 'status', op: 'not_in', value: ['done', 'cancelled'] }], 'due_date')); const plans = useQuery(about('care_plan', [{ field: 'status', op: 'not_in', value: ['superseded', 'closed'] }], 'review_due'));
  const auths = useQuery(about('authorization', [{ field: 'status', op: 'in', value: ['approved', 'partial', 'submitted', 'pended', 'proposed'] }], 'end_date')); const today = agencyToday();
  const visits = useQuery({ queryKey: ['cal', 'member-appointments', memberId], enabled: can('calendar_event.view'), queryFn: () => api<{ next: Record<string, unknown> | null }>(`/api/calendar/members/${memberId}/appointments`) });
  if (chart.error) return <LoadError error={chart.error} onRetry={() => void chart.refetch()} />; if (!chart.data) return <Skeleton active paragraph={{ rows: 10 }} />;
  const c = chart.data; const v = c.vitals.latest; const flags = v ? c.vitals.readings[v.id]?.flags ?? {} : {}; const next = visits.data?.next; const word = (list: string, value: unknown) => option(list, value)?.label ?? String(value ?? '');
  const asked = (part: string) => (c.none[part] ? `None reported, recorded by ${c.none[part].by}, ${formatDate(c.none[part].on)}` : 'Not asked');
  const reading = (label: string, value: unknown, flag?: 'low' | 'high') => (value === null || value === undefined ? [] : [{ key: label, what: label, more: String(value), tag: flag ? <Status tone="warn">{flag === 'high' ? 'High' : 'Low'}</Status> : null }]);
  return (
    <div className="hr">
      <Notice of={c.flags.map((f) => ({ tone: f.severity === 'high' || f.severity === 'critical' ? 'bad' as const : 'warn' as const, title: f.message ?? f.label ?? flagWords(f.flag ?? ''), why: [f.form_name ?? f.from, f.on && formatDate(f.on)].filter(Boolean).map(String).join(', ') }))} />
      <div className="hr-two">
        <Section title="Problems" extra={all('?tab=chart-health&section=problems')}><Lines none={c.problems.resolved.length ? 'No active problems' : asked('problems')} rows={c.problems.active.slice(0, 8).map((p) => ({ key: p.id, what: String(p.description ?? ''), more: String(p.code ?? ''), tag: p.is_primary ? <Status tone="info">Primary</Status> : null }))} /></Section>
        <Section title="Medications" extra={all('?tab=chart-health&section=medications')}><Lines none={c.medications.none ? `Takes no medication, recorded by ${c.medications.none.by}, ${formatDate(c.medications.none.on)}` : 'No medications recorded'} rows={c.medications.active.slice(0, 8).map((m) => ({ key: m.id, what: String(m.name ?? ''), more: [m.dose, m.frequency].filter(Boolean).map(String).join(', '), tag: <PickTag list="med_adherence" value={m.adherence} /> }))} /></Section>
        <Section title="Allergies" extra={all('?tab=chart-health&section=allergies')}><Lines none={c.allergies.noKnownAllergies ? `No known allergies${c.allergies.reviewed ? `, ${c.allergies.reviewed.by ? `recorded by ${personName(c.allergies.reviewed.by)}, ` : ''}${formatDate(c.allergies.reviewed.on)}` : ''}` : 'Allergies not recorded'} rows={c.allergies.list.map((a) => ({ key: a.id, what: String(a.allergen ?? ''), more: String(a.reaction ?? ''), tag: <PickTag list="allergy_severity" value={a.severity} /> }))} /></Section>
        <Section title={v ? `Vital signs, ${formatDate(v.taken_at)}` : 'Vital signs'} extra={all('?tab=chart-health&section=vitals')}><Lines none="No vital signs" rows={v ? [...(v.systolic ? reading('Blood pressure', `${String(v.systolic)}/${String(v.diastolic ?? '?')}`, flags.systolic ?? flags.diastolic) : []), ...reading('Pulse', v.pulse, flags.pulse), ...reading('Temperature', v.temperature_f, flags.temperature_f), ...reading('Weight', v.weight_lb ? `${String(v.weight_lb)} lb` : null), ...reading('BMI', v.bmi), ...reading('A1c', v.a1c ? `${String(v.a1c)}%` : null)] : []} /></Section>
        <Section title="Screening results" extra={all('?tab=chart-assessments')}><Lines none="No screening results" rows={c.screenings.slice(0, 6).map((s) => ({ key: s.id, to: `/forms/responses/${s.id}`, what: s.form_name, more: [formatDate(s.administered_on), s.total_score, s.practice_mode ? 'practice only' : s.total_score === ('Restricted' as unknown) ? null : s.score_band].filter((x) => x !== null && x !== undefined && x !== '').map(String).join(', ') }))} /></Section>
        <Section title="Recent notes" extra={all('?tab=chart-notes')}><Lines none="No notes" rows={(notes.data ?? []).map((n) => ({ key: n.id, to: `/notes/${n.id}`, what: word('note_type', n.type), more: formatDate(n.service_date), tag: <PickTag list="note_status" value={n.status} /> }))} /></Section>
        <Section title="Next appointment" extra={all('?tab=appointments')}><Lines none="No appointment" rows={next ? [{ key: 'n', what: formatDateTime(next.start_at), more: [next.title, (next._labels as Record<string, string> | undefined)?.staff_id].filter(Boolean).map(String).join(', ') }] : []} /></Section>
        {can('task.view') && <Section title="Open tasks" count={tasks.data?.total || undefined} extra={all('?tab=rel-task-member_id')}><Lines none="No open tasks" rows={(tasks.data?.records ?? []).map((t) => ({ key: t.id, to: `/o/task/${t.id}`, what: String(t.subject ?? ''), more: [t._labels?.assignee_id, t.due_date ? `due ${formatDate(t.due_date)}` : null].filter(Boolean).join(', '), tag: t.due_date && String(t.due_date).slice(0, 10) < today ? <Status tone="bad">Overdue</Status> : null }))} /></Section>}
        {can('care_plan.view') && <Section title="Care plans" extra={all('?tab=chart-care-plan')}><Lines none="No care plan" rows={(plans.data?.records ?? []).map((p) => ({ key: p.id, to: `/care-plans/${p.id}`, what: [p._labels?.episode_id, String(p.number)].filter(Boolean).join(', '), more: p.review_due ? `Review due ${formatDate(p.review_due)}` : undefined, tag: <PickTag list="care_plan_status" value={p.status} /> }))} /></Section>}
        {can('authorization.view') && <Section title="Authorizations" extra={all('?tab=rel-authorization-member_id')}><Lines none="No authorizations" rows={(auths.data?.records ?? []).map((a) => ({ key: a.id, to: `/o/authorization/${a.id}`, what: [word('auth_type', a.type), String(a.number)].filter(Boolean).join(', '), more: [a.start_date && a.end_date ? `${formatDate(a.start_date)} to ${formatDate(a.end_date)}` : null, a.units_authorized ? `${String(a.units_used ?? 0)} of ${String(a.units_authorized)} units used` : null].filter(Boolean).join(', '), tag: <AuthorizationState authorization={a} /> }))} /></Section>}
        <Section title="Hospital, ED and facility stays" extra={all('?tab=chart-health&section=stays')}><Lines none={asked('stays')} rows={c.transitions.slice(0, 4).map((t) => ({ key: t.id, to: `/clinical/hospital-follow-ups/${t.id}`, what: word('transition_type', t.type), more: [t.facility, formatDate(t.admit_date), t.discharge_date ? `to ${formatDate(t.discharge_date)}` : null].filter(Boolean).map(String).join(', ') }))} /></Section>
        <Section title="Consents" extra={all('?tab=chart-consents')}><Lines none="No consents" rows={c.consents.slice(0, 6).map((k) => ({ key: k.id, what: word('consent_type', k.type), more: k.expires_on ? `Expires ${formatDate(k.expires_on)}` : k.signed_on ? `Signed ${formatDate(k.signed_on)}` : undefined, tag: <PickTag list="consent_status" value={k.status} /> }))} /></Section>
      </div>
    </div>
  );
}
