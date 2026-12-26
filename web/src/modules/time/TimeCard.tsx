// One person's time card for a pay period. Follows BambooHR's timesheet: a line per day with its entries and hours, the totals, and
// submit or approve at the top. A day opens in a panel, where entries are added, corrected or voided and every change is listed.
import { useQuery } from '@tanstack/react-query';
import { App, Button, Checkbox, Drawer, Form, Input, Modal, Radio, Timeline } from 'antd';
import { TimePicker } from '../../platform/pickers';
import dayjs, { type Dayjs } from 'dayjs';
import { useState } from 'react';
import { Link } from 'react-router';
import { toAgencyWall } from '../../lib/agencyTime';
import { api } from '../../lib/api';
import { formatClock, formatDate, formatDateTime } from '../../lib/format';
import { useMeta } from '../../lib/meta';
import { DataTable } from '../../platform/DataTable';
import { Facts, Fold, Folds, MoreActions, Notice, Status } from '../../ui/Page';
import { errorText, Loading, useActions, usePick } from '../workforce/people/helpers';
import { PeriodNav, StateTag } from './shared';
import { Icon } from '../../ui/Icon';
import { useSize } from '../../ui/size';
import { addDay, at, hm, mealText, type CardView, type Day, type Entry, type Visits } from './types';

const span = (e: { start_at?: string | null; end_at?: string | null }) => `${formatClock(e.start_at)} to ${e.end_at ? formatClock(e.end_at) : 'now'}`;
/** “9:00 AM to 5:00 PM (8h)”: whoever approves sees how long, not only when. */
export const spanWithLength = (from?: string | null, to?: string | null) => `${formatClock(from)} to ${formatClock(to)}${from && to ? ` (${hm((Date.parse(to) - Date.parse(from)) / 60_000)})` : ''}`;
/** “2 visits, 9:00 AM to 11:30 AM”. */
const visitsText = (v: Visits) => `${v.count} ${v.count === 1 ? 'visit' : 'visits'}, ${formatClock(v.start)} to ${formatClock(v.end)}`;
const has = (d: Day) => d.entries.length > 0 || d.off.length > 0;

export function TimeCard({ userId, period, onPeriod, onBack }: { userId?: string; period: string | null; onPeriod: (day: string) => void; onBack?: () => void }) {
  const q = useQuery({ queryKey: ['time', 'card', userId ?? 'me', period], queryFn: () => api<CardView>(`/api/time/card?${new URLSearchParams({ ...(userId ? { user: userId } : {}), ...(period ? { period } : {}) }).toString()}`) });
  return <Loading query={q}>{(v) => <Card view={v} onPeriod={onPeriod} onBack={onBack} />}</Loading>;
}

function Card({ view, onPeriod, onBack }: { view: CardView; onPeriod: (day: string) => void; onBack?: () => void }) {
  const { card, can } = view; const act = useActions(); const { modal } = App.useApp(); const [day, setDay] = useState<string | null>(null); const [adding, setAdding] = useState<Day | null>(null); const [ask, setAsk] = useState<'submit' | 'approve' | 'return' | null>(null);
  const body = (extra: object = {}) => ({ period: card.period.start, ...extra });
  const withdraw = () => modal.confirm({ title: 'Withdraw this time card?', content: 'It goes back to open, and you can change it and submit it again.', okText: 'Withdraw', onOk: () => act.save(() => api('/api/time/card/withdraw', { json: body() }), 'Time card withdrawn') });
  const opened = card.days.find((d) => d.day === day); const t = card.totals;
  const change = can.edit || can.request; const phone = useSize() === 'phone'; const [all, setAll] = useState(false);
  const missing = change ? card.days.filter((d) => view.visits[d.day] && !d.off.length && !view.requests.some((q) => q.day === d.day && q.status === 'pending')) : [];
  // On a phone the card opens at this week, with every other day that has something on it.
  const week = dayjs(view.today).startOf('week'); const quiet = (d: Day) => !has(d) && !view.visits[d.day] && !view.requests.some((q) => q.day === d.day); const near = (d: Day) => !quiet(d) || (dayjs(d.day) >= week && dayjs(d.day) < week.add(7, 'day'));
  const rows = phone && !all ? card.days.filter(near) : card.days;
  const notes = (d: Day) => [
    ...(d.missing_out ? [<Status key="m" tone="bad">Missing clock-out</Status>] : []), ...(d.both ? [<Status key="b" tone="bad">Time off and hours on one day</Status>] : []), ...d.meals.map((m) => <Status key={m.meal} tone={d.decision ? 'none' : 'warn'}>{mealText(m)}</Status>), ...(d.meals.length && d.decision?.premium ? [<Status key="p" tone="none">Premium owed</Status>] : []),
    ...view.requests.filter((r) => r.day === d.day && r.status === 'pending').map((r) => <Status key={r.id} tone="info">Waiting for approval</Status>),
  ];
  return (
    <div className="tm-stack l-flex l-col l-g16 l-min0">
      <div className="cp-bar">
        <div className="tm-card-head">
          {onBack && <><Button icon={<Icon name="back" />} aria-label="Back to team" onClick={onBack} /><strong>{card.name}</strong></>}
          <PeriodNav period={card.period} previous={view.previous} next={view.next} today={view.today} onChange={onPeriod} />
          <StateTag list="time_card_status" value={card.status} />
        </div>
        <div className="tm-actions">
          {can.withdraw && <Button onClick={withdraw}>Withdraw</Button>}
          {can.send_back && <Button onClick={() => setAsk('return')}>Return</Button>}
          {can.reopen && <Button onClick={() => setAsk('return')}>Reopen</Button>}
          {can.approve && <Button type="primary" onClick={() => setAsk('approve')}>Approve</Button>}
          {can.submit && <Button type="primary" disabled={Boolean(view.submit_problem) || !card.days.some(has)} onClick={() => setAsk('submit')}>Submit</Button>}
        </div>
      </div>
      <Notice of={[
        ...missing.map((d) => ({ tone: 'warn' as const, title: `${dayjs(d.day).format('dddd, MMM D')}: ${view.visits[d.day]!.count === 1 ? '1 visit' : `${view.visits[d.day]!.count} visits`}, ${d.entries.length ? 'outside worked hours' : 'no hours'}`, why: `${formatClock(view.visits[d.day]!.start)} to ${formatClock(view.visits[d.day]!.end)}`, action: <Button size="small" onClick={() => setAdding(d)}>Add hours</Button> })),
        card.return_note && card.status === 'returned' && { tone: 'warn', title: 'Returned', why: card.return_note },
        card.reopened && !view.mine && { tone: 'warn', title: 'This card changed after it was in a payroll file', why: 'Approve it again and make a new file.' },
        view.mine && view.submit_problem && can.submit && card.days.some(has) && { tone: 'info', title: view.submit_problem },
        !view.mine && can.approve && view.not_split > 0 && { tone: 'info', title: `${hm(view.not_split)} not split by funding source`, why: 'On approval these hours go into staff time as “Not assigned”, under the agency’s own funds.' },
      ]} />
      <Facts items={[
        ['Hours worked', hm(t.worked)], t.overtime + t.double > 0 && ['Regular', hm(t.regular)], t.overtime > 0 && ['Overtime', hm(t.overtime)], t.double > 0 && ['Double time', hm(t.double)], t.off > 0 && ['Time off and holidays', hm(t.off)], t.premiums > 0 && ['Meal period premiums', t.premiums],
        [card.status === 'approved' ? 'Approved by' : 'Approver', (card.status === 'approved' ? card.approved_by : view.approver) ?? 'None'],
      ]} />
      <DataTable<Day> rowKey="day" size="middle" pagination={false} dataSource={rows} opens={{ run: (d) => setDay(d.day), when: (d) => d.day <= view.today || has(d) }} cards={['Time', 'Regular', 'Notes']} rowClassName={(d) => (d.day === view.today ? 'tm-today' : quiet(d) ? 'tm-quiet' : '')}
        columns={[
          { title: 'Date', key: 'd', render: (_, d) => <strong>{dayjs(d.day).format('ddd, MMM D')}</strong> },
          { title: 'Time', key: 'e', render: (_, d) => { const v = view.visits[d.day]; return has(d) ? <Entries day={d} /> : !v ? null : <span className="tm-visits">{visitsText(v)}</span>; } },
          { title: 'Regular', key: 'r', align: 'right', render: (_, d) => (d.minutes ? hm(d.hours.regular) : '') },
          ...(t.overtime ? [{ title: 'Overtime', key: 'o', align: 'right' as const, render: (_: unknown, d: Day) => (d.hours.overtime ? hm(d.hours.overtime) : '') }] : []), ...(t.double ? [{ title: 'Double time', key: 'x', align: 'right' as const, render: (_: unknown, d: Day) => (d.hours.double ? hm(d.hours.double) : '') }] : []),
          { title: 'Notes', key: 'n', render: (_, d) => { const x = notes(d); return x.length ? <span className="tm-tags">{x}</span> : null; } },
        ]} />
      {phone && rows.length + (all ? 1 : 0) !== card.days.length && <Button type="text" onClick={() => setAll(!all)}>{all ? 'Show this week' : 'Show all days'}</Button>}
      {opened && <DayPanel view={view} day={opened} onClose={() => setDay(null)} />}
      {adding && <EntryDialog view={view} day={adding} entry={null} visits={view.visits[adding.day]} onClose={() => setAdding(null)} />}
      {ask && <Ask kind={ask} view={view} onClose={() => setAsk(null)} />}
    </div>
  );
}
function Entries({ day }: { day: Day }) {
  const pick = usePick();
  return (
    <span className="tm-entries">
      {day.entries.map((e, i) => <span key={e.id} className={e.kind === 'meal' ? 'l-quiet' : undefined}>{span(e)}{e.kind === 'meal' ? ' · Meal period' : ''}{i < day.entries.length - 1 && <i className="tm-sep">,</i>}</span>)}
      {day.off.map((o, i) => <span key={`o${i}`}>{o.kind === 'holiday' ? 'Holiday' : pick('time_off_type', o.type)} · {hm(o.minutes)}</span>)}
    </span>
  );
}

function Ask({ kind, view, onClose }: { kind: 'submit' | 'approve' | 'return'; view: CardView; onClose: () => void }) {
  const [form] = Form.useForm(); const [busy, setBusy] = useState(false); const [problem, setProblem] = useState<string | null>(null); const act = useActions(); const { card } = view;
  const reopen = card.status === 'approved'; const unsent = card.status !== 'submitted';
  const title = kind === 'submit' ? 'Submit time card' : kind === 'approve' ? 'Approve time card' : reopen ? 'Reopen time card' : 'Return time card';
  const send = async (v: { confirmed?: boolean; note?: string }) => {
    setBusy(true); setProblem(null); const period = card.period.start;
    try {
      if (kind === 'submit') await api('/api/time/card/submit', { json: { period, confirmed: v.confirmed === true } }); else if (kind === 'approve') await api('/api/time/card/approve', { json: { period, user_ids: [card.user_id], note: v.note?.trim() || undefined } }); else await api('/api/time/card/return', { json: { period, user_id: card.user_id, note: v.note } });
      void act.message.success(kind === 'submit' ? 'Time card submitted' : kind === 'approve' ? 'Time card approved' : reopen ? 'Time card reopened' : 'Time card returned'); onClose();
    } catch (e) { setProblem(errorText(e)); } finally { setBusy(false); }
  };
  return (
    <Modal open title={title} okText={kind === 'submit' ? 'Submit' : kind === 'approve' ? 'Approve' : reopen ? 'Reopen' : 'Return'} confirmLoading={busy} onCancel={onClose} onOk={() => form.submit()} destroyOnHidden>
      <p>{view.mine ? '' : `${card.name}, `}{formatDate(card.period.start)} to {formatDate(card.period.end)}: {hm(card.totals.worked)} worked{card.totals.overtime ? `, ${hm(card.totals.overtime)} of it overtime` : ''}</p>
      {kind === 'submit' && view.not_split > 0 && <p>{hm(view.not_split)} not split by funding source in <Link to="/workforce/time?tab=staff-time">Staff time</Link>. On approval these hours go in as “Not assigned”.</p>}
      <Form form={form} layout="vertical" onFinish={(v) => void send(v as never)}>
        <Notice of={[problem && { tone: 'bad', title: problem }]} />
        {kind === 'submit' ? <Form.Item name="confirmed" valuePropName="checked" rules={[{ validator: (_, v) => (v ? Promise.resolve() : Promise.reject(new Error('Confirm that your time is complete and correct.'))) }]}><Checkbox>My time is complete and correct</Checkbox></Form.Item>
          : <Form.Item name="note" label={kind === 'approve' ? (unsent ? 'Reason for approving a card that was not submitted' : 'Comments') : 'Comments'} rules={kind === 'return' || unsent ? [{ required: true, whitespace: true, message: kind === 'return' ? 'Comments are required.' : 'Reason is required.' }] : []}><Input.TextArea rows={3} maxLength={500} /></Form.Item>}
      </Form>
    </Modal>
  );
}

function DayPanel({ view, day, onClose }: { view: CardView; day: Day; onClose: () => void }) {
  const { can, card, history } = view; const pick = usePick(); const act = useActions(); const [edit, setEdit] = useState<{ entry: Entry | null } | null>(null); const [voiding, setVoiding] = useState<Entry | null>(null); const [commenting, setCommenting] = useState<Entry | null>(null); const [meal, setMeal] = useState(false);
  const change = can.edit || can.request; const voided = view.voided.filter((e) => e.day === day.day); const ids = new Set([...day.entries, ...voided].map((e) => e.id)); const requests = view.requests.filter((r) => r.day === day.day);
  const events = [
    ...history.changes.filter((c) => ids.has(c.entry_id)).map((c) => ({ at: c.at, by: c.by_name, title: c.action === 'add' ? 'Added' : c.action === 'void' ? 'Removed' : 'Changed', text: c.action === 'change' ? `${span(c.before!)} to ${span(c.after!)}` : span((c.after ?? c.before)!), note: c.reason })),
    ...history.comments.filter((c) => ids.has(c.entry_id)).map((c) => ({ at: c.at, by: c.by_name, title: 'Comment', text: c.text, note: null as string | null })),
    ...requests.filter((r) => r.status === 'declined').map((r) => ({ at: '', by: r.decided_by_name ?? '', title: 'Denied', text: r.reason, note: r.note })),
  ].sort((a, b) => b.at.localeCompare(a.at));
  return (
    <Drawer open size={960} onClose={onClose} title={dayjs(day.day).format('dddd, MMMM D, YYYY')} extra={change && day.day <= view.today ? <Button onClick={() => setEdit({ entry: null })}>Add hours</Button> : null}>
      <div className="tm-stack l-flex l-col l-g16 l-min0">
        <Notice of={[
          ...requests.filter((r) => r.status === 'pending').map((r) => ({ tone: 'warn' as const, title: view.mine ? `Hours waiting for ${view.approver ?? 'an approver'}` : 'Hours waiting for approval', why: `${r.action === 'void' ? 'Remove hours' : `${r.action === 'add' ? 'Add' : 'Change to'} ${spanWithLength(r.start_at, r.end_at)}`}. ${r.reason}`, action: view.mine ? <Button size="small" onClick={() => void act.save(() => api(`/api/time/requests/${r.id}/withdraw`, { json: {} }), 'Request withdrawn')}>Withdraw</Button> : <span className="tm-actions"><DecideCorrection id={r.id} /></span> })),
          day.meals.length > 0 && { tone: day.decision ? 'info' : 'warn', title: day.meals.map(mealText).join(', '), why: day.decision ? `${day.decision.premium ? 'Premium owed' : 'Premium not owed'}, decided by ${day.decision.by_name}${day.decision.note ? `. ${day.decision.note}` : ''}` : undefined, action: can.decide ? <Button size="small" onClick={() => setMeal(true)}>{day.decision ? 'Change' : 'Decide premium'}</Button> : undefined },
        ]} />
        <DataTable<Entry> rowKey="id" size="middle" pagination={false} dataSource={[...day.entries, ...voided]} opens={{ run: (e) => setEdit({ entry: e }), when: (e) => change && e.status === 'closed' }} cards={['Length', 'Source']} rowClassName={(e) => (e.status === 'void' ? 'tm-void' : '')} locale={{ emptyText: view.visits[day.day] ? `No hours. ${visitsText(view.visits[day.day]!)}` : 'No hours' }}
          columns={[
            { title: 'Time', key: 't', render: (_, e) => <strong>{span(e)}{e.kind === 'meal' ? ', meal period' : ''}</strong> }, { title: 'Length', key: 'l', align: 'right', render: (_, e) => (e.end_at ? hm((Date.parse(e.end_at) - Date.parse(e.start_at)) / 60_000) : '') }, { title: 'Source', key: 's', render: (_, e) => (e.status === 'void' ? 'Removed' : pick('time_source', e.source)) },
            { title: <span className="ss-sr-only">Actions</span>, key: 'a', align: 'right', render: (_, e) => (e.status === 'void' ? null : <span onClick={(x) => x.stopPropagation()}><MoreActions label={`Actions for ${span(e)}`} items={[...(change && e.status === 'closed' ? [{ key: 'e', label: 'Change hours', onClick: () => setEdit({ entry: e }) }] : []), { key: 'c', label: 'Add comment', onClick: () => setCommenting(e) }, ...(change ? [{ key: 'v', label: 'Remove hours', danger: true, onClick: () => setVoiding(e) }] : [])]} /></span>) },
          ]} />
        {events.length > 0 && <Folds><Fold title="History" open summary={`${events.length} ${events.length === 1 ? 'change or comment' : 'changes and comments'}`}><Timeline items={events.map((e, i) => ({ key: i, color: 'gray', content: <div><strong>{e.title}</strong> {e.text}<div className="l-quiet">{[e.note, e.by, e.at && formatDateTime(e.at)].filter(Boolean).join(' · ')}</div></div> }))} /></Fold></Folds>}
      </div>
      {edit && <EntryDialog view={view} day={day} entry={edit.entry} onClose={() => setEdit(null)} />}
      {voiding && <Reason title="Remove these hours?" text={`${span(voiding)}. It stays in the history and no longer counts.`} ok="Remove hours" danger={can.edit} label="Reason" onClose={() => setVoiding(null)} send={(reason) => api('/api/time/entries', { json: { action: 'void', entry_id: voiding.id, user_id: card.user_id, day: day.day, reason } })} />}
      {commenting && <Reason title="Add comment" ok="Add" label="Comment" onClose={() => setCommenting(null)} send={(text) => api(`/api/time/entries/${commenting.id}/comments`, { json: { text } })} />}
      {meal && <MealDialog day={day} userId={card.user_id} onClose={() => setMeal(false)} />}
    </Drawer>
  );
}

export function Reason({ title, text, ok, label, danger, onClose, send }: { title: string; text?: string; ok: string; label: string; danger?: boolean; onClose: () => void; send: (reason: string) => Promise<unknown> }) {
  const [form] = Form.useForm(); const [busy, setBusy] = useState(false); const [problem, setProblem] = useState<string | null>(null);
  return (
    <Modal open title={title} okText={ok} okButtonProps={{ danger }} confirmLoading={busy} onCancel={onClose} onOk={() => form.submit()} destroyOnHidden>
      {text && <p>{text}</p>}<Notice of={[problem && { tone: 'bad', title: problem }]} />
      <Form form={form} layout="vertical" onFinish={(v: { reason: string }) => { setBusy(true); setProblem(null); send(v.reason).then(onClose, (e: unknown) => { setProblem(errorText(e)); setBusy(false); }); }}><Form.Item name="reason" label={label} rules={[{ required: true, whitespace: true, message: `${label} is required.` }]}><Input.TextArea rows={3} maxLength={500} /></Form.Item></Form>
    </Modal>
  );
}
export function DecideCorrection({ id }: { id: string }) {
  const act = useActions(); const [deny, setDeny] = useState(false);
  return (
    <>
      <Button data-saves size="small" onClick={() => void act.save(() => api(`/api/time/requests/${id}/decide`, { json: { approve: true } }), 'Hours approved')}>Approve</Button><Button size="small" danger onClick={() => setDeny(true)}>Deny</Button>
      {deny && <Reason title="Deny these hours?" ok="Deny" danger label="Comments" onClose={() => setDeny(false)} send={(note) => api(`/api/time/requests/${id}/decide`, { json: { approve: false, note } })} />}
    </>
  );
}
function MealDialog({ day, userId, onClose }: { day: Day; userId: string; onClose: () => void }) {
  const [form] = Form.useForm(); const premium = Form.useWatch('premium', form) as boolean | undefined; const [busy, setBusy] = useState(false); const [problem, setProblem] = useState<string | null>(null);
  return (
    <Modal open title="Meal period premium" okText="Save" confirmLoading={busy} onCancel={onClose} onOk={() => form.submit()} destroyOnHidden>
      <p>{dayjs(day.day).format('dddd, MMM D')} · {day.meals.map(mealText).join(', ')}</p>
      <Form form={form} layout="vertical" initialValues={{ premium: day.decision?.premium, note: day.decision?.note }} onFinish={(v: { premium: boolean; note?: string }) => { setBusy(true); setProblem(null); api('/api/time/card/meal', { json: { user_id: userId, day: day.day, premium: v.premium, note: v.note?.trim() || undefined } }).then(onClose, (e: unknown) => { setProblem(errorText(e)); setBusy(false); }); }}>
        <Notice of={[problem && { tone: 'bad', title: problem }]} />
        <Form.Item name="premium" label="One hour of premium pay" rules={[{ required: true, message: 'Choose one.' }]}><Radio.Group options={[{ value: true, label: 'Owed' }, { value: false, label: 'Not owed' }]} /></Form.Item>
        <Form.Item name="note" label={premium === false ? 'Reason' : 'Comments'} rules={premium === false ? [{ required: true, whitespace: true, message: 'Reason is required.' }] : []}><Input.TextArea rows={2} maxLength={500} /></Form.Item>
      </Form>
    </Modal>
  );
}

function EntryDialog({ view, day, entry, visits, onClose }: { view: CardView; day: Day; entry: Entry | null; /** The visits of the day, as a start to check. */ visits?: Visits; onClose: () => void }) {
  const { meta } = useMeta(); const tz = meta.agency.timezone; const act = useActions(); const [form] = Form.useForm(); const [busy, setBusy] = useState(false); const [problem, setProblem] = useState<string | null>(null); const direct = view.can.edit;
  const was = { start: entry ? toAgencyWall(entry.start_at, tz) : visits ? toAgencyWall(visits.start, tz) : undefined, end: entry?.end_at ? toAgencyWall(entry.end_at, tz) : visits ? toAgencyWall(visits.end, tz) : undefined };
  const start = Form.useWatch('start', form) as Dayjs | undefined; const end = Form.useWatch('end', form) as Dayjs | undefined; const night = Form.useWatch('night', form) as boolean | undefined; const { modal } = App.useApp();
  // An end before the start is a mistake until the person says the shift ran past midnight.
  const before = Boolean(start && end && end.format('HH:mm') <= start.format('HH:mm')); const next = before && night === true;
  const length = start && end && (!before || next) ? end.hour() * 60 + end.minute() - start.hour() * 60 - start.minute() + (next ? 1440 : 0) : null;
  const ranPast = Boolean(entry?.end_at && toAgencyWall(entry.end_at, tz).format('YYYY-MM-DD') > toAgencyWall(entry.start_at, tz).format('YYYY-MM-DD'));
  const save = async (v: { start: Dayjs; end: Dayjs; reason: string }) => {
    const long = length !== null && length > view.max_hours * 60;
    if (long && !(await new Promise<boolean>((yes) => { modal.confirm({ title: `${hm(length)} in one shift?`, content: `That is longer than the longest shift of ${view.max_hours} hours. Check the start and the end.`, okText: 'The hours are right', cancelText: 'Change them', onOk: () => yes(true), onCancel: () => yes(false) }); }))) return;
    setBusy(true); setProblem(null);
    // A time left as it was keeps its seconds.
    const same = (a: Dayjs, b?: Dayjs) => b?.format('HH:mm') === a.format('HH:mm'); const from = entry && same(v.start, was.start) ? entry.start_at : at(day.day, v.start.format('HH:mm'), tz); const to = entry?.end_at && same(v.end, was.end) && same(v.start, was.start) ? entry.end_at : at(next ? addDay(day.day) : day.day, v.end.format('HH:mm'), tz);
    try {
      const r = await api<{ applied: boolean }>('/api/time/entries', { json: { action: entry ? 'change' : 'add', entry_id: entry?.id, user_id: view.card.user_id, day: day.day, start_at: from, end_at: to, reason: v.reason, ...(long ? { long_ok: true } : {}) } });
      void act.message.success(r.applied ? `${hm(length ?? 0)} saved` : `${hm(length ?? 0)} sent to ${view.approver ?? 'an approver'}`); onClose();
    } catch (e) { setProblem(errorText(e)); } finally { setBusy(false); }
  };
  return (
    <Modal open title={entry ? 'Change hours' : 'Add hours'} okText={direct ? 'Save' : 'Send for approval'} confirmLoading={busy} onCancel={onClose} onOk={() => form.submit()} destroyOnHidden>
      <Form form={form} layout="vertical" initialValues={{ start: was.start, end: was.end, night: ranPast, reason: visits ? `Hours for ${visits.count === 1 ? 'a visit' : `${visits.count} visits`}, not clocked` : undefined }} onFinish={(v) => void save(v as never)}>
        <Notice of={[problem && { tone: 'bad', title: problem }]} />
        <div className="cp-two">
          <Form.Item name="start" label="Start time" rules={[{ required: true, message: 'Start time is required.' }]}><TimePicker use12Hours format="h:mm A" needConfirm={false} className="ss-full" /></Form.Item>
          <Form.Item name="end" label="End time" extra={length !== null ? `${hm(length)}${next ? `, ends ${formatDate(addDay(day.day))}` : ''}` : undefined} dependencies={['start', 'night']} rules={[{ required: true, message: 'End time is required.' }, ({ getFieldValue }) => ({ validator: (_, v: Dayjs | undefined) => { const from = getFieldValue('start') as Dayjs | undefined; return v && from && v.format('HH:mm') <= from.format('HH:mm') && !getFieldValue('night') ? Promise.reject(new Error('The end is before the start.')) : Promise.resolve(); } })]}><TimePicker use12Hours format="h:mm A" needConfirm={false} className="ss-full" /></Form.Item>
        </div>
        {before && <Form.Item name="night" valuePropName="checked"><Checkbox>Ends the next day, {formatDate(addDay(day.day))}</Checkbox></Form.Item>}
        <Form.Item name="reason" label="Reason" rules={[{ required: true, whitespace: true, message: 'Reason is required.' }]}><Input.TextArea rows={2} maxLength={500} /></Form.Item>
      </Form>
    </Modal>
  );
}
