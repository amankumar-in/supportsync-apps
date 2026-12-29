// What a care manager reads before a visit, on one page: alerts, allergies, conditions, medicines, the latest readings, stays, screening results, the next visit, the last notes and what
// is open, each leading to its place. It opens alone from the end of the health record, and is printed or shared from here. Precedent: the snapshot of a chart in Epic.
import { useQuery } from '@tanstack/react-query';
import { Button, Skeleton } from 'antd';
import { useState } from 'react';
import { Link } from 'react-router';
import { api } from '../../../lib/api';
import { agencyToday, dueWords, formatDate, formatDateTime } from '../../../lib/format';
import { memberAddress, type MemberPlace } from '../../../lib/member-places';
import { useMeta } from '../../../lib/meta';
import type { RecordRow } from '../../../lib/types';
import { PlaceActions } from '../../../platform/Places';
import { Rows, type RowItem } from '../../../ui/Cards';
import { Icon } from '../../../ui/Icon';
import { Nothing, Notice, Panel, Status } from '../../../ui/Page';
import { ShareSummary } from '../../health-exchange/ShareSummary';
import { AuthorizationState } from '../../members/AuthorizationHead';
import { errorText, useChart } from '../api';
import { flagWords } from '../shared';
import { ADHERENCE, Mark } from './kit';

const FULL = 8;
/** One part of the summary: at most a few rows, and the place where all of it is kept. */
function Part({ title, to, rows, none, count }: { title: string; to: string; rows: RowItem[]; none: string; count?: number }) {
  return <Panel title={title} count={count} extra={<Link to={to}>Open</Link>}>{rows.length ? <Rows label={title} items={rows} /> : <p className="mhl-none">{none}</p>}</Panel>;
}

export function SummaryTab({ member }: { member: RecordRow }) {
  const { can, option, personName } = useMeta(); const memberId = String(member.id); const chart = useChart(memberId); const [sharing, setSharing] = useState(false); const at = (place: MemberPlace, section?: string) => `${memberAddress(memberId, place)}${section ? `&section=${section}` : ''}`;
  const notes = useQuery({ queryKey: ['records', 'note', 'summary', memberId], enabled: can('note.view'), queryFn: () => api<{ records: RecordRow[] }>('/api/o/note/query', { json: { filters: [{ field: 'member_id', op: 'eq', value: memberId }], sort: [{ field: 'service_date', dir: 'desc' }], pageSize: 5 } }).then((r) => r.records) });
  const about = (object: string, filters: Array<Record<string, unknown>>, sort: string) => ({ queryKey: ['records', object, 'summary', memberId], enabled: can(`${object}.view`), queryFn: () => api<{ records: RecordRow[]; total: number }>(`/api/o/${object}/query`, { json: { filters: [{ field: 'member_id', op: 'eq', value: memberId }, ...filters], sort: [{ field: sort, dir: 'asc' }], pageSize: 5 } }) });
  const tasks = useQuery(about('task', [{ field: 'status', op: 'not_in', value: ['done', 'cancelled'] }], 'due_date')); const plans = useQuery(about('care_plan', [{ field: 'status', op: 'not_in', value: ['superseded', 'closed'] }], 'review_due'));
  const auths = useQuery(about('authorization', [{ field: 'status', op: 'in', value: ['approved', 'partial', 'submitted', 'pended', 'proposed'] }], 'end_date')); const today = agencyToday();
  const visits = useQuery({ queryKey: ['cal', 'member-appointments', memberId], enabled: can('calendar_event.view'), queryFn: () => api<{ next: Record<string, unknown> | null }>(`/api/calendar/members/${memberId}/appointments`) });
  if (chart.error && !chart.data) return <Nothing title="The summary could not be loaded" action={<Button onClick={() => void chart.refetch()}>Try again</Button>}>{errorText(chart.error)}</Nothing>; if (!chart.data) return <Skeleton active paragraph={{ rows: 10 }} />;
  const c = chart.data; const v = c.vitals.latest; const flags = v ? c.vitals.readings[v.id]?.flags ?? {} : {}; const next = visits.data?.next; const word = (list: string, value: unknown) => option(list, value)?.label ?? String(value ?? '');
  const asked = (part: string) => (c.none[part] ? `${c.none[part].answer === 'unknown' ? 'Not known' : 'None reported'}, recorded by ${c.none[part].by}, ${formatDate(c.none[part].on)}` : 'Nobody has asked yet');
  const reading = (label: string, value: unknown, flag?: 'low' | 'high'): RowItem[] => (value === null || value === undefined ? [] : [{ key: label, title: <span className="mhl-name">{label}{flag && <Status tone="warn">{flag === 'high' ? 'High' : 'Low'}</Status>}</span>, end: String(value) }]);
  return (
    <>
      <PlaceActions>{can('feature.print') && <Link to={`/o/member/${memberId}/face-sheet`}><Button icon={<Icon name="print" />}>Print face sheet</Button></Link>}{can('disclosure.create') && <Button type="primary" icon={<Icon name="referrals" />} onClick={() => setSharing(true)}>Share health summary</Button>}</PlaceActions>
      <Notice of={c.flags.map((f) => ({ tone: f.severity === 'high' || f.severity === 'critical' ? 'bad' as const : 'warn' as const, title: f.message ?? f.label ?? flagWords(f.flag ?? ''), why: [f.form_name ?? f.from, f.on && formatDate(f.on)].filter(Boolean).map(String).join(', ') }))} />
      <div className="mhl-sheet">
        {can('allergy.view') && <Part title="Allergies" to={at('health', 'allergies')} none={c.allergies.noKnownAllergies ? `No known allergies${c.allergies.reviewed ? `, ${c.allergies.reviewed.by ? `recorded by ${personName(c.allergies.reviewed.by)}, ` : ''}${formatDate(c.allergies.reviewed.on)}` : ''}` : 'Allergies not recorded'} rows={c.allergies.list.map((a) => ({ key: a.id, title: String(a.allergen ?? ''), note: String(a.reaction ?? '') || undefined, end: <Mark list="allergy_severity" value={a.severity === 'unknown' ? null : a.severity} tone={a.severity === 'life_threatening' ? 'bad' : a.severity === 'severe' ? 'warn' : 'none'} /> }))} />}
        {can('diagnosis.view') && <Part title="Conditions" to={at('health', 'problems')} none={c.problems.resolved.length ? 'No conditions now' : asked('problems')} rows={c.problems.active.slice(0, FULL).map((p) => ({ key: p.id, title: <span className="mhl-name">{String(p.description ?? '')}{Boolean(p.is_primary) && <Status tone="info">Main condition</Status>}</span>, note: String(p.code ?? '') || undefined }))} />}
        {can('medication.view') && <Part title="Medicines" to={at('medicines')} none={c.medications.none ? `Takes no medicine, recorded by ${c.medications.none.by}, ${formatDate(c.medications.none.on)}` : 'Medicines not recorded'} rows={c.medications.active.slice(0, FULL).map((m) => ({ key: m.id, title: String(m.name ?? ''), note: [m.dose, m.frequency].filter(Boolean).map(String).join(', ') || undefined, end: ADHERENCE[String(m.adherence)] }))} />}
        {can('vital_sign.view') && <Part title={v ? `Vital signs, ${formatDate(v.taken_at)}` : 'Vital signs'} to={at('health', 'vitals')} none="No vital signs" rows={v ? [...(v.systolic ? reading('Blood pressure', `${String(v.systolic)}/${String(v.diastolic ?? '?')}`, flags.systolic ?? flags.diastolic) : []), ...reading('Pulse', v.pulse, flags.pulse), ...reading('Temperature', v.temperature_f, flags.temperature_f), ...reading('Weight', v.weight_lb ? `${String(v.weight_lb)} lb` : null), ...reading('BMI', v.bmi), ...reading('A1c', v.a1c ? `${String(v.a1c)}%` : null)] : []} />}
        {can('transition_event.view') && <Part title="Hospital stays" to={at('health', 'stays')} none={asked('stays')} rows={c.transitions.slice(0, 4).map((t) => ({ key: t.id, to: `/clinical/hospital-follow-ups/${t.id}`, title: word('transition_type', t.type), note: [t.facility, [...new Set([formatDate(t.admit_date), formatDate(t.discharge_date)].filter(Boolean))].join(' to ')].filter(Boolean).map(String).join(', ') }))} />}
        {can('form_response.view') && <Part title="Screening results" to={at('assessments')} none="No screening results" rows={c.screenings.slice(0, 6).map((s) => ({ key: s.id, to: `/forms/responses/${s.id}`, title: s.form_name, note: [formatDate(s.administered_on), s.total_score, s.practice_mode ? 'practice only' : s.total_score === ('Restricted' as unknown) ? null : s.score_band].filter((x) => x !== null && x !== undefined && x !== '').map(String).join(', ') }))} />}
        {can('calendar_event.view') && <Part title="Next visit" to={at('visits')} none="No visit is booked" rows={next ? [{ key: 'n', title: formatDateTime(next.start_at), note: [next.title, (next._labels as Record<string, string> | undefined)?.staff_id].filter(Boolean).map(String).join(', ') }] : []} />}
        {can('note.view') && <Part title="Last notes" to={at('notes')} none="No notes" rows={(notes.data ?? []).map((n) => ({ key: n.id, to: `/notes/${n.id}`, title: word('note_type', n.type), note: formatDate(n.service_date), end: <Mark list="note_status" value={n.status} /> }))} />}
        {can('task.view') && <Part title="Open tasks" count={tasks.data?.total || undefined} to={at('tasks')} none="No open tasks" rows={(tasks.data?.records ?? []).map((t) => { const w = t.due_date ? dueWords(String(t.due_date).slice(0, 10), today, true) : null; return { key: t.id, to: `/tasks?task=${t.id}`, title: String(t.subject ?? ''), note: t._labels?.assignee_id ?? undefined, end: w?.words, late: w?.look === 'is-late' }; })} />}
        {can('care_plan.view') && <Part title="Care plan" to={at('care-plan')} none="No care plan" rows={(plans.data?.records ?? []).map((p) => ({ key: p.id, to: `/care-plans/${p.id}`, title: [p._labels?.episode_id, String(p.number)].filter(Boolean).join(', '), note: p.review_due ? `Review due ${formatDate(p.review_due)}` : undefined, end: <Mark list="care_plan_status" value={p.status} /> }))} />}
        {can('authorization.view') && <Part title="Authorizations" to={at('authorization')} none="No authorizations" rows={(auths.data?.records ?? []).map((a) => ({ key: a.id, to: `/o/authorization/${a.id}`, title: [word('auth_type', a.type), String(a.number)].filter(Boolean).join(', '), note: [a.start_date && a.end_date ? `${formatDate(a.start_date)} to ${formatDate(a.end_date)}` : null, a.units_authorized ? `${String(a.units_used ?? 0)} of ${String(a.units_authorized)} units used` : null].filter(Boolean).join(', ') || undefined, end: <AuthorizationState authorization={a} /> }))} />}
        {can('consent.view') && <Part title="Consents" to={at('documents')} none="No consents" rows={c.consents.slice(0, 6).map((k) => ({ key: k.id, title: word('consent_type', k.type), note: k.expires_on ? `Expires ${formatDate(k.expires_on)}` : k.signed_on ? `Signed ${formatDate(k.signed_on)}` : undefined, end: <Mark list="consent_status" value={k.status} /> }))} />}
      </div>
      {sharing && <ShareSummary memberId={memberId} onClose={() => setSharing(false)} />}
    </>
  );
}
