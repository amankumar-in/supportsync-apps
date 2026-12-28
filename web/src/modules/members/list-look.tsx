// The list of members, and the same list by case, as a page of cards (registerListLook). A care manager reads three things of each person: who, what to do next, and when they last spoke and meet again.
// Precedents, looked at on Mobbin: Attio's and HubSpot's lists of people (views with counts, one search, the next step beside the name).
import { useQuery } from '@tanstack/react-query';
import { Button } from 'antd';
import dayjs from 'dayjs';
import { useMemo, useState, type ReactNode } from 'react';
import { Link } from 'react-router';
import { later } from '../../lib/ahead';
import { agencyToday, dayIn, dueWords, formatDate, zoned } from '../../lib/format';
import { memberAddress } from '../../lib/member-places';
import { useMeta } from '../../lib/meta';
import { hideName, usePrivacy } from '../../lib/privacy';
import { listEvery, useAggregate, useInvalidateRecords, useRecords } from '../../lib/records';
import type { Filter, FilterSet, Meta, RecordRow } from '../../lib/types';
import { Icon } from '../../ui/Icon';
import { useSize } from '../../ui/size';
import { PlaceHelp } from '../help/PlaceHelp';
import { registerListLook, type ListLook, type LookPick, type LookView } from '../registry';
import { useNextStep } from './next-step';
import '../../styles/member-list.css';

const ContactDialog = later(() => import('./ContactDialog'), 'ContactDialog', true); const NewMember = later(() => import('./NewMember'), 'NewMember', true);
const OPEN_TASK: Filter = { field: 'status', op: 'in', value: ['open', 'in_progress', 'waiting'] }; const NO_ONE = '00000000-0000-4000-8000-000000000000';
/** Somebody whose day is their own members: their list starts with them, and "Late" and "Not reached yet" are about them. The filter "Care manager" says so and can be taken off. */
const cares = (meta: Meta) => [meta.role.key, meta.role.based_on].includes('care_manager');
const mine = (meta: Meta): Filter[] => (cares(meta) ? [{ field: 'care_manager_id', op: 'in', value: ['me'] }] : []);
const NOT_REACHED: Filter[] = [{ field: 'stage', op: 'in', value: ['referral', 'outreach'] }, { field: 'last_contact', op: 'is_empty' }];

/** Members named by other records: whose tasks are late, whose case nobody was reached for. */
function useMembersOf(object: string, filters: Filter[], on: boolean) {
  const q = useAggregate(object, { filters, groupBy: ['member_id'] }, on); const ids = useMemo(() => (q.data ? q.data.rows.flatMap((r) => (r.groups[0] ? [r.groups[0]] : [])) : null), [q.data]);
  return { ids: on ? ids : [], retry: q.isError ? () => void q.refetch() : undefined };
}
function useMemberViews(): LookView[] {
  const { can, meta } = useMeta(); const today = agencyToday(); const late = useMembersOf('task', [OPEN_TASK, { field: 'due_date', op: 'lt', value: today }, { field: 'member_id', op: 'is_not_empty' }], can('task.view')); const fresh = useMembersOf('episode', NOT_REACHED, can('episode.view'));
  const lateIds = late.ids; const freshIds = fresh.ids; const failed = Boolean(late.retry); const failed2 = Boolean(fresh.retry); const again = late.retry; const again2 = fresh.retry;
  return useMemo(() => {
    const own = mine(meta); const lateWork: FilterSet[] | null = lateIds && [{ match: 'or', filters: [{ field: 'contact_overdue_days', op: 'gt', value: 0 }, ...(lateIds.length ? [{ field: 'id', op: 'in' as const, value: lateIds }] : [])] }];
    return [
      { id: 'late', name: 'Late', config: { filters: own }, always: lateWork, retry: failed ? again : undefined },
      { id: 'not_reached', name: 'Not reached yet', config: { filters: own }, always: freshIds && [{ filters: [{ field: 'id', op: 'in', value: freshIds.length ? freshIds : [NO_ONE] }] }], retry: failed2 ? again2 : undefined },
    ];
    // eslint-disable-next-line react-hooks/exhaustive-deps -- a new way to ask again is not a new view
  }, [meta, lateIds, freshIds, failed, failed2]);
}
function useCaseViews(): LookView[] {
  const { meta } = useMeta(); const today = agencyToday();
  return useMemo(() => [
    // The filter Stage says that closed cases are left out, and brings them back.
    { id: 'mine', name: 'My cases', config: { filters: [{ field: 'cared_by', op: 'in', value: ['me'] }, { field: 'stage', op: 'in', value: ['referral', 'outreach', 'enrolled', 'closing'] }] } },
    { id: 'late', name: 'Late', config: { filters: mine(meta) }, always: [{ match: 'or', filters: [{ field: 'contact_overdue_days', op: 'gt', value: 0 }, { field: 'next_task_due', op: 'lt', value: today }] }, { filters: [{ field: 'stage', op: 'ne', value: 'closed' }] }] },
    { id: 'not_reached', name: 'Not reached yet', config: { filters: [...mine(meta), ...NOT_REACHED] } },
  ], [meta, today]);
}
const CHIPS: ListLook['chips'] = [{ view: 'mine', label: 'My members', none: 'No members in your care yet' }, { view: 'late', label: 'Late', late: true, none: 'Nothing is late' }, { view: 'not_reached', label: 'Not reached yet', none: 'Everyone was reached' }, { view: 'recent', label: 'New this week', none: 'Nobody new this week' }, { view: 'all', label: 'Everyone' }];

/** The health plans of the agency, for the filter: a member's plan is a name there, a case's is the record. */
export function usePlans() { const { can } = useMeta(); return useRecords('payer', { sort: [{ field: 'name', dir: 'asc' }], pageSize: 200 }, can('payer.view')).data?.records ?? NONE; }
const NONE: RecordRow[] = [];
function useMemberPicks(): LookPick[] {
  const { can, meta, picklist, object } = useMeta(); const plans = usePlans(); const has = (k: string) => object('member')?.fields.some((f) => f.key === k);
  return [
    ...(can('episode.view') && has('case_stages') ? [{ field: 'case_stages', label: 'Stage', op: 'contains' as const, options: (picklist('episode_stage')?.options ?? []).filter((o) => o.value !== 'closed').map((o) => ({ value: o.value.replace(/^./, (c) => c.toUpperCase()), label: o.label })) }] : []),
    ...(meta.role.record_access !== 'own' ? [people('care_manager_id', meta)] : []),
    ...(plans.length > 1 && has('primary_payer') ? [{ field: 'primary_payer', label: 'Health plan', op: 'in' as const, many: true, options: plans.map((p) => ({ value: String(p._name), label: String(p._name) })) }] : []),
  ];
}
function useCasePicks(): LookPick[] {
  const { meta, picklist } = useMeta(); const plans = usePlans();
  return [
    { field: 'stage', label: 'Stage', op: 'in', many: true, options: (picklist('episode_stage')?.options ?? []).map((o) => ({ value: o.value, label: o.label })) },
    ...(meta.role.record_access !== 'own' ? [people('care_manager_id', meta)] : []),
    ...(plans.length > 1 ? [{ field: 'payer_id', label: 'Health plan', op: 'in' as const, many: true, options: plans.map((p) => ({ value: p.id, label: String(p._name) })) }] : []),
  ];
}
const people = (field: string, meta: Meta): LookPick => ({ field, label: 'Care manager', op: 'in', many: true, options: [{ value: 'me', label: 'Me' }, ...meta.people.filter((u) => u.status === 'active' && u.id !== meta.user.id).map((u) => ({ value: u.id, label: u.name }))] });

/** "Dec 26", with the year only when it is another one. */
const day = (d: unknown) => formatDate(String(d)).replace(new RegExp(`, ${agencyToday().slice(0, 4)}$`), '');
const ago = (d: string) => { const n = dayjs(agencyToday()).diff(dayjs(d.slice(0, 10)), 'day'); return n <= 0 ? 'Today' : n === 1 ? 'Yesterday' : n < 15 ? `${n} days ago` : day(d); };
const Quiet = ({ children }: { children: ReactNode }) => <span className="ss-quiet">{children}</span>;

/** When each was last spoken with (their open case says it), and the next visit in the calendar. One question each for the rows of the page. */
function useContacts(ids: string[]) {
  const { can } = useMeta(); const cases = can('episode.view'); const calendar = can('calendar_event.view'); const list = [...new Set(ids)]; const today = agencyToday();
  const spoke = useRecords('episode', { filters: [{ field: 'member_id', op: 'in', value: list }, { field: 'stage', op: 'ne', value: 'closed' }], pageSize: 200 }, cases && list.length > 0); const last = new Map<string, string>(); const known = new Set<string>();
  for (const e of spoke.data?.records ?? []) { const m = String(e.member_id); known.add(m); const at = e.last_contact ? dayIn(e.last_contact) : null; if (at && at > (last.get(m) ?? '')) last.set(m, at); }
  const visits = useQuery({ queryKey: ['records', 'calendar_event', 'next-visits', list, today], enabled: calendar && list.length > 0, staleTime: 60_000, queryFn: () => listEvery('calendar_event', { filters: [{ field: 'member_id', op: 'in', value: list }, { field: 'start_at', op: 'gte', value: new Date().toISOString() }, { field: 'status', op: 'in', value: ['requested', 'scheduled', 'confirmed', 'checked_in', 'in_session'] }], sort: [{ field: 'start_at', dir: 'asc' }] }, 500) });
  const next = new Map<string, string>(); for (const v of visits.data?.records ?? []) { const m = String(v.member_id); if (!next.has(m)) next.set(m, String(v.start_at)); }
  return {
    last: cases ? (m: string) => (spoke.isError ? <Quiet>Not loaded</Quiet> : !spoke.data ? null : last.has(m) ? ago(last.get(m)!) : known.has(m) ? <Quiet>Not yet</Quiet> : null) : null,
    visit: calendar ? (m: string) => { const at = next.get(m); return visits.isError ? <Quiet>Not loaded</Quiet> : at ? `${zoned(at).format('ddd')}, ${day(zoned(at).format('YYYY-MM-DD'))}` : null; } : null,
  };
}
function useMemberOwn(rows: RecordRow[]) {
  const ids = rows.map((r) => r.id); const step = useNextStep(ids); const c = useContacts(ids);
  return { step: step && ((r: RecordRow) => step(r.id)), last: c.last && ((r: RecordRow) => c.last!(r.id)), visit: c.visit && ((r: RecordRow) => c.visit!(r.id)) };
}
/** The next task of the case itself, so that two cases of one member do not say the same. */
function useCaseOwn(rows: RecordRow[]) {
  const { can } = useMeta(); const phone = useSize() === 'phone'; const [privacy] = usePrivacy(); const c = useContacts(rows.map((r) => String(r.member_id)));
  const step = (r: RecordRow) => {
    if (!r.next_task) return r.stage === 'closed' ? <Quiet>Closed</Quiet> : null; const due = dueWords(r.next_task_due ? String(r.next_task_due) : null, agencyToday()); const title = privacy ? hideName(String(r.next_task), String(r._labels?.member_id ?? '')) : String(r.next_task);
    const what = <span title={title}>{title}</span>; const when = due.words && <small>{due.words}</small>; const words = phone ? <>{when}{what}</> : <>{what}{when}</>; const look = `ls-next${due.look ? ` ${due.look}` : ''}`;
    return phone || !can('member.view') ? <span className={look}>{words}</span> : <Link to={`${memberAddress(String(r.member_id), 'tasks')}&case=${r.id}`} className={look}>{words}</Link>;
  };
  return { step: can('task.view') ? step : null, visit: c.visit && ((r: RecordRow) => c.visit!(String(r.member_id))) };
}

/** A call and a message from the row. The call opens how and when it is safe to call, the number, and the log of it, over the list. */
function Reach({ member, name, can, noText }: { member: string; name: string; can: (p: string) => boolean; /** They take no texts, or a text is unsafe. */ noText?: boolean }) {
  const [open, setOpen] = useState(false); const invalidate = useInvalidateRecords(); const phone = useSize() === 'phone';
  return (
    <>
      {can('outreach_attempt.create') && <Button type="text" icon={<Icon name="phone" />} aria-label={`Call ${name}`} title="Call or log a contact" onClick={() => setOpen(true)} />}
      {can('conversation.view') && !noText && !phone && <Link to={`${memberAddress(member, 'messages')}&add=message`} aria-label={`Message ${name}`} title="Write a message" className="ant-btn ant-btn-text ant-btn-icon-only lk-link"><Icon name="chat" /></Link>}
      {open && <ContactDialog memberId={member} onClose={(logged) => { setOpen(false); if (logged) invalidate(); }} />}
    </>
  );
}
const menuOf = (id: string, noText: boolean, can: (p: string) => boolean) => [
  can('conversation.view') && !noText && { key: 'message', label: 'Write a message', icon: <Icon name="chat" />, to: `${memberAddress(id, 'messages')}&add=message` },
  can('note.create') && { key: 'note', label: 'Write note', icon: <Icon name="note" />, to: `/notes/new?member=${id}` },
  can('calendar_event.create') && { key: 'visit', label: 'Book visit', icon: <Icon name="calendar" />, to: `${memberAddress(id, 'visits')}&add=visit` },
  can('task.create') && { key: 'task', label: 'Add a task', icon: <Icon name="tasks" />, to: `${memberAddress(id, 'tasks')}&add=task` },
];
const noTexts = (r: RecordRow) => r.unsafe_to_text === true || r.ok_text === false;
/** What a phone says of a person beside the name: how the case stands at the right, under both when and what to do next (after Jobber's rows, looked at on Mobbin), and a last line only where there is more. */
const Under = ({ step, stage, more }: { step: ReactNode; stage: string | null; more: ReactNode[] }) => { const line = more.filter(Boolean); return <><span className="lk-stage">{stage ?? 'No open case'}</span><span className="lk-step">{step ?? <Quiet>Nothing is due</Quiet>}</span>{line.length > 0 && <span className="lk-line">{line.map((x, i) => <span key={i}>{x}</span>)}</span>}</>; };
/** What the search reads as a day: "Sep 9, 2011" as well as 09/09/2011. */
const says = (q: string) => { const t = q.trim(); if (!/^[a-z]{3,9}\.? \d{1,2},? \d{4}$/i.test(t)) return q; const d = dayjs(t.replace('.', '')); return d.isValid() ? d.format('YYYY-MM-DD') : q; };
const SEARCH = 'Name, phone, Medi-Cal ID or birth date';

registerListLook('member', {
  help: <PlaceHelp object="member" place="list" />, search: SEARCH, says, chips: CHIPS, useViews: useMemberViews, first: (meta) => (cares(meta) ? 'mine' : 'all'), usePicks: useMemberPicks,
  columns: (meta) => ['number', 'last_name', 'first_name', 'case_stages', ...(cares(meta) ? [] : ['care_manager_id'])],
  own: [{ key: 'step', title: 'What to do next', wide: true }, { key: 'last', title: 'Last contact' }, { key: 'visit', title: 'Next visit' }], useOwn: useMemberOwn,
  under: (r, own) => { const visit = own('visit'); return <Under step={own('step')} stage={r.case_stages ? String(r.case_stages) : null} more={[visit && <>Visit {visit}</>]} />; },
  acts: (r) => <MemberReach row={r} />, menu: (r, can) => menuOf(r.id, noTexts(r), can), create: NewMember,
});
function MemberReach({ row }: { row: RecordRow }) { const { can } = useMeta(); return <Reach member={row.id} name={String(row._name ?? 'this member')} can={can} noText={noTexts(row)} />; }
function CaseReach({ row }: { row: RecordRow }) { const { can } = useMeta(); return can('member.view') && row.member_id ? <Reach member={String(row.member_id)} name={String(row._labels?.member_id ?? 'this member')} can={can} /> : null; }
function CaseUnder({ row, own }: { row: RecordRow; own: (key: string) => ReactNode }) { const { option } = useMeta(); const visit = own('visit'); return <Under step={own('step')} stage={option('episode_stage', String(row.stage))?.label ?? String(row.stage ?? '')} more={[row._labels?.program_id, visit && <>Visit {visit}</>]} />; }

/** A case is found by what people type about its member, or by its own number. */
function useCaseFind(q: string): FilterSet[] | null | undefined {
  const { can } = useMeta(); const words = says(q).trim(); const on = words !== '' && !/^ep-?\d/i.test(words) && can('member.view');
  const found = useQuery({ queryKey: ['records', 'member', 'of-cases', words], enabled: on, staleTime: 30_000, queryFn: () => listEvery('member', { q: words }, 2000).then((r) => r.records.map((m) => m.id)) });
  if (!on || found.isError) return undefined; return found.data ? [{ filters: [{ field: 'member_id', op: 'in', value: found.data.length ? found.data : [NO_ONE] }] }] : null;
}
registerListLook('episode', {
  help: <PlaceHelp object="member" place="list" />, search: SEARCH, useFind: useCaseFind, chips: CHIPS.map((c) => (c.view === 'mine' ? { ...c, label: 'My cases', none: 'No cases in your care yet' } : c.view === 'all' ? { ...c, label: 'All cases' } : c)), useViews: useCaseViews, first: (meta) => (cares(meta) ? 'mine' : 'all'), usePicks: useCasePicks,
  columns: (meta) => ['member_id', 'stage', 'last_contact', 'authorization_ends', 'member_flags', ...(cares(meta) ? [] : ['care_manager_id'])],
  own: [{ key: 'step', title: 'What to do next', wide: true }, { key: 'visit', title: 'Next visit' }], useOwn: useCaseOwn,
  called: { items: 'cases', add: 'New case' }, who: (r) => ({ name: String(r._listed?.member_id ?? r._labels?.member_id ?? r._name ?? 'Case'), note: r._labels?.program_id }),
  under: (r, own) => <CaseUnder row={r} own={own} />, acts: (r) => <CaseReach row={r} />, menu: (r, can) => (can('member.view') && r.member_id ? menuOf(String(r.member_id), false, can) : []),
  opens: (r) => (r.member_id && r._labels?.member_id ? `${memberAddress(String(r.member_id))}?case=${r.id}` : null),
});
