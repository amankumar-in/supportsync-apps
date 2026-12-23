// One person's time card for a pay period. Follows BambooHR's timesheet: a line per day with its entries and hours, the totals, and
// submit or approve at the top. A day opens in a panel, where entries are added, corrected or voided and every change is listed.
import { ArrowLeftOutlined, PlusOutlined } from '@ant-design/icons';
import { useQuery } from '@tanstack/react-query';
import { Alert, App, Button, Checkbox, Drawer, Dropdown, Empty, Form, Input, Modal, Radio, Segmented, Tag, Timeline, Typography } from 'antd';
import { TimePicker } from '../../platform/pickers';
import dayjs, { type Dayjs } from 'dayjs';
import { useState } from 'react';
import { toAgencyWall } from '../../lib/agencyTime';
import { api } from '../../lib/api';
import { formatClock, formatDate, formatDateTime } from '../../lib/format';
import { useMeta } from '../../lib/meta';
import { DataTable } from '../../platform/DataTable';
import { PicklistInput } from '../../platform/FieldInput';
import { errorText, Loading, useActions, usePick } from '../workforce/people/helpers';
import { PeriodNav, StateTag } from './shared';
import { addDay, at, hm, mealText, type CardView, type Day, type Entry } from './types';

const span = (e: { start_at?: string | null; end_at?: string | null }) => `${formatClock(e.start_at)} – ${e.end_at ? formatClock(e.end_at) : 'now'}`;
const has = (d: Day) => d.entries.length > 0 || d.off.length > 0;

export function TimeCard({ userId, period, onPeriod, onBack }: { userId?: string; period: string | null; onPeriod: (day: string) => void; onBack?: () => void }) {
  const q = useQuery({ queryKey: ['time', 'card', userId ?? 'me', period], queryFn: () => api<CardView>(`/api/time/card?${new URLSearchParams({ ...(userId ? { user: userId } : {}), ...(period ? { period } : {}) }).toString()}`) });
  return <Loading query={q}>{(v) => <Card view={v} onPeriod={onPeriod} onBack={onBack} />}</Loading>;
}

function Card({ view, onPeriod, onBack }: { view: CardView; onPeriod: (day: string) => void; onBack?: () => void }) {
  const { card, can } = view; const act = useActions(); const { modal } = App.useApp(); const [day, setDay] = useState<string | null>(null); const [ask, setAsk] = useState<'submit' | 'approve' | 'return' | null>(null);
  const body = (extra: object = {}) => ({ period: card.period.start, ...extra });
  const withdraw = () => modal.confirm({ title: 'Withdraw this time card?', content: 'It goes back to open, and you can change it and submit it again.', okText: 'Withdraw', onOk: () => act.save(() => api('/api/time/card/withdraw', { json: body() }), 'Time card withdrawn') });
  const opened = card.days.find((d) => d.day === day); const t = card.totals;
  const notes = (d: Day) => [
    ...(d.missing_out ? [<Tag key="m" color="red" variant="filled">Missing clock-out</Tag>] : []),
    ...d.meals.map((m) => <Tag key={m.meal} color={d.decision ? undefined : 'orange'} variant="filled">{mealText(m)}</Tag>),
    ...(d.meals.length && d.decision?.premium ? [<Tag key="p" variant="filled">Premium owed</Tag>] : []),
    ...view.requests.filter((r) => r.day === d.day && r.status === 'pending').map((r) => <Tag key={r.id} color="gold" variant="filled">Correction requested</Tag>),
  ];
  return (
    <div className="tm-stack">
      <div className="cp-bar">
        <div className="tm-card-head">
          {onBack && <Button type="text" icon={<ArrowLeftOutlined />} aria-label="Back to team" onClick={onBack} />}
          {onBack && <strong>{card.name}</strong>}
          <PeriodNav period={card.period} previous={view.previous} next={view.next} today={view.today} onChange={onPeriod} />
          <StateTag list="time_card_status" value={card.status} />
        </div>
        <div className="tm-actions">
          {can.withdraw && <Button onClick={withdraw}>Withdraw</Button>}
          {can.send_back && <Button onClick={() => setAsk('return')}>Return</Button>}
          {can.reopen && <Button onClick={() => setAsk('return')}>Reopen</Button>}
          {can.approve && <Button type="primary" onClick={() => setAsk('approve')}>Approve</Button>}
          {can.submit && <Button type="primary" disabled={Boolean(view.submit_problem) || !card.days.some(has)} title={view.submit_problem ?? undefined} onClick={() => setAsk('submit')}>Submit</Button>}
        </div>
      </div>
      {card.return_note && card.status === 'returned' && <Alert type="warning" showIcon title="Returned" description={card.return_note} />}
      {view.mine && view.submit_problem && can.submit && card.days.some(has) && <Alert type="info" showIcon title={view.submit_problem} />}
      {view.mine && !view.clock && <Alert type="info" showIcon title="The time clock is off for you. A time card manager turns it on." />}
      {card.reopened && !view.mine && <Alert type="warning" showIcon title="This card changed after it was in a payroll file. Approve it again and make a new file." />}
      <dl className="tm-totals">
        <div><dt>Hours worked</dt><dd>{hm(t.worked)}</dd></div><div><dt>Regular</dt><dd>{hm(t.regular)}</dd></div><div><dt>Overtime</dt><dd>{hm(t.overtime)}</dd></div>{t.double > 0 && <div><dt>Double time</dt><dd>{hm(t.double)}</dd></div>}
        {t.off > 0 && <div><dt>Time off and holidays</dt><dd>{hm(t.off)}</dd></div>}{t.premiums > 0 && <div><dt>Meal period premiums</dt><dd>{t.premiums}</dd></div>}
        <div><dt>{card.status === 'approved' ? 'Approved by' : 'Approver'}</dt><dd>{(card.status === 'approved' ? card.approved_by : view.approver) ?? 'None'}</dd></div>
      </dl>
      <DataTable<Day> rowKey="day" size="middle" pagination={false} dataSource={card.days} opens={{ run: (d) => setDay(d.day), when: (d) => d.day <= view.today || has(d) }} scroll={{ x: 'max-content' }} rowClassName={(d) => (d.day === view.today ? 'tm-today' : '')}
        columns={[
          { title: 'Date', key: 'd', render: (_, d) => <strong>{dayjs(d.day).format('ddd, MMM D')}</strong> },
          { title: 'Time', key: 'e', render: (_, d) => <Entries day={d} /> },
          { title: 'Regular', key: 'r', align: 'right', render: (_, d) => (d.minutes ? hm(d.hours.regular) : '') },
          { title: 'Overtime', key: 'o', align: 'right', render: (_, d) => (d.hours.overtime ? hm(d.hours.overtime) : '') },
          { title: 'Double time', key: 'x', align: 'right', responsive: ['lg'], render: (_, d) => (d.hours.double ? hm(d.hours.double) : '') },
          { title: 'Notes', key: 'n', render: (_, d) => <span className="tm-tags">{notes(d)}</span> },
        ]} />
      {opened && <DayPanel view={view} day={opened} onClose={() => setDay(null)} />}
      {ask && <Ask kind={ask} view={view} onClose={() => setAsk(null)} />}
    </div>
  );
}
function Entries({ day }: { day: Day }) {
  const pick = usePick();
  return (
    <span className="tm-entries">
      {day.entries.map((e) => <span key={e.id} className={e.kind === 'meal' ? 'tm-meal' : undefined}>{span(e)}{e.kind === 'meal' ? ' · Meal period' : e.place ? ` · ${pick('time_place', e.place)}` : ''}</span>)}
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
      <Typography.Paragraph>{view.mine ? '' : `${card.name} · `}{formatDate(card.period.start)} – {formatDate(card.period.end)} · {hm(card.totals.worked)} worked{card.totals.overtime ? `, ${hm(card.totals.overtime)} overtime` : ''}</Typography.Paragraph>
      <Form form={form} layout="vertical" onFinish={(v) => void send(v as never)}>
        {problem && <Alert type="error" showIcon title={problem} className="ss-gap-bottom" />}
        {kind === 'submit' ? <Form.Item name="confirmed" valuePropName="checked" rules={[{ validator: (_, v) => (v ? Promise.resolve() : Promise.reject(new Error('Confirm that your time is complete and correct.'))) }]}><Checkbox>My time is complete and correct</Checkbox></Form.Item>
          : <Form.Item name="note" label={kind === 'approve' ? (unsent ? 'Reason for approving a card that was not submitted' : 'Comments (optional)') : 'Comments'} rules={kind === 'return' || unsent ? [{ required: true, whitespace: true, message: kind === 'return' ? 'Comments is required.' : 'Reason is required.' }] : []}><Input.TextArea rows={3} maxLength={500} /></Form.Item>}
      </Form>
    </Modal>
  );
}

function DayPanel({ view, day, onClose }: { view: CardView; day: Day; onClose: () => void }) {
  const { can, card, history } = view; const pick = usePick(); const act = useActions(); const [edit, setEdit] = useState<{ entry: Entry | null } | null>(null); const [voiding, setVoiding] = useState<Entry | null>(null); const [commenting, setCommenting] = useState<Entry | null>(null); const [meal, setMeal] = useState(false);
  const change = can.edit || can.request; const voided = view.voided.filter((e) => e.day === day.day); const ids = new Set([...day.entries, ...voided].map((e) => e.id)); const requests = view.requests.filter((r) => r.day === day.day);
  const events = [
    ...history.changes.filter((c) => ids.has(c.entry_id)).map((c) => ({ at: c.at, by: c.by_name, title: c.action === 'add' ? 'Added' : c.action === 'void' ? 'Voided' : 'Changed', text: c.action === 'change' ? `${span(c.before!)} to ${span(c.after!)}` : span((c.after ?? c.before)!), note: c.reason })),
    ...history.comments.filter((c) => ids.has(c.entry_id)).map((c) => ({ at: c.at, by: c.by_name, title: 'Comment', text: c.text, note: null as string | null })),
    ...requests.filter((r) => r.status === 'declined').map((r) => ({ at: '', by: r.decided_by_name ?? '', title: 'Correction denied', text: r.reason, note: r.note })),
  ].sort((a, b) => b.at.localeCompare(a.at));
  return (
    <Drawer open size="large" onClose={onClose} title={dayjs(day.day).format('dddd, MMMM D, YYYY')} extra={change && day.day <= view.today ? <Button type="primary" icon={<PlusOutlined />} onClick={() => setEdit({ entry: null })}>{can.edit ? 'Add time' : 'Request time'}</Button> : null}>
      <div className="tm-stack">
        {requests.filter((r) => r.status === 'pending').map((r) => (
          <Alert key={r.id} type="warning" showIcon title={`Correction waiting for ${view.mine ? view.approver ?? 'an approver' : 'a decision'}`} description={`${r.action === 'void' ? 'Void an entry' : `${r.action === 'add' ? 'Add' : 'Change to'} ${span(r)}`}. ${r.reason}`}
            action={view.mine ? <Button size="small" onClick={() => void act.save(() => api(`/api/time/requests/${r.id}/withdraw`, { json: {} }), 'Request withdrawn')}>Withdraw</Button> : <span className="tm-actions"><DecideCorrection id={r.id} /></span>} />
        ))}
        {day.meals.length > 0 && (
          <Alert type={day.decision ? 'info' : 'warning'} showIcon title={day.meals.map(mealText).join(', ')} description={day.decision ? `${day.decision.premium ? 'Premium owed' : 'Premium not owed'}, decided by ${day.decision.by_name}${day.decision.note ? `. ${day.decision.note}` : ''}` : undefined}
            action={can.decide ? <Button size="small" onClick={() => setMeal(true)}>{day.decision ? 'Change' : 'Decide premium'}</Button> : null} />
        )}
        <DataTable<Entry> rowKey="id" size="middle" pagination={false} dataSource={[...day.entries, ...voided]} opens={{ run: (e) => setEdit({ entry: e }), when: (e) => change && e.status === 'closed' }} rowClassName={(e) => (e.status === 'void' ? 'tm-void' : '')} locale={{ emptyText: 'No time entries' }} scroll={{ x: 'max-content' }}
          columns={[
            { title: 'Time', key: 't', render: (_, e) => <strong>{span(e)}</strong> }, { title: 'Type', key: 'k', render: (_, e) => pick('time_kind', e.kind) }, { title: 'Length', key: 'l', align: 'right', render: (_, e) => (e.end_at ? hm((Date.parse(e.end_at) - Date.parse(e.start_at)) / 60_000) : '') },
            { title: 'Location', key: 'p', render: (_, e) => pick('time_place', e.place) }, { title: 'Source', key: 's', render: (_, e) => (e.status === 'void' ? 'Voided' : pick('time_source', e.source)) },
            { title: '', key: 'a', align: 'right', render: (_, e) => (e.status === 'void' ? null : <Dropdown trigger={['click']} menu={{ items: [...(change && e.status === 'closed' ? [{ key: 'e', label: can.edit ? 'Edit' : 'Request a correction', onClick: () => setEdit({ entry: e }) }] : []), { key: 'c', label: 'Add comment', onClick: () => setCommenting(e) }, ...(change ? [{ key: 'v', label: can.edit ? 'Void' : 'Request to void', danger: true, onClick: () => setVoiding(e) }] : [])] }}><Button type="text" size="small" aria-label="More actions">…</Button></Dropdown>) },
          ]} />
        <section><Typography.Title level={5}>History</Typography.Title>
          {events.length === 0 ? <Empty image={null} description="No changes or comments" /> : <Timeline items={events.map((e, i) => ({ key: i, content: <div><strong>{e.title}</strong> {e.text}<div className="tm-muted">{[e.note, e.by, e.at && formatDateTime(e.at)].filter(Boolean).join(' · ')}</div></div> }))} />}
        </section>
      </div>
      {edit && <EntryDialog view={view} day={day} entry={edit.entry} onClose={() => setEdit(null)} />}
      {voiding && <Reason title={can.edit ? 'Void this entry?' : 'Request to void this entry'} text={`${span(voiding)}. It stays in the history and no longer counts.`} ok={can.edit ? 'Void' : 'Send request'} danger={can.edit} label="Reason" onClose={() => setVoiding(null)} send={(reason) => api('/api/time/entries', { json: { action: 'void', entry_id: voiding.id, user_id: card.user_id, day: day.day, reason } })} />}
      {commenting && <Reason title="Add comment" ok="Add" label="Comment" onClose={() => setCommenting(null)} send={(text) => api(`/api/time/entries/${commenting.id}/comments`, { json: { text } })} />}
      {meal && <MealDialog day={day} userId={card.user_id} onClose={() => setMeal(false)} />}
    </Drawer>
  );
}

export function Reason({ title, text, ok, label, danger, onClose, send }: { title: string; text?: string; ok: string; label: string; danger?: boolean; onClose: () => void; send: (reason: string) => Promise<unknown> }) {
  const [form] = Form.useForm(); const [busy, setBusy] = useState(false); const [problem, setProblem] = useState<string | null>(null);
  return (
    <Modal open title={title} okText={ok} okButtonProps={{ danger }} confirmLoading={busy} onCancel={onClose} onOk={() => form.submit()} destroyOnHidden>
      {text && <Typography.Paragraph>{text}</Typography.Paragraph>}{problem && <Alert type="error" showIcon title={problem} className="ss-gap-bottom" />}
      <Form form={form} layout="vertical" onFinish={(v: { reason: string }) => { setBusy(true); setProblem(null); send(v.reason).then(onClose, (e: unknown) => { setProblem(errorText(e)); setBusy(false); }); }}><Form.Item name="reason" label={label} rules={[{ required: true, whitespace: true, message: `${label} is required.` }]}><Input.TextArea rows={3} maxLength={500} /></Form.Item></Form>
    </Modal>
  );
}
export function DecideCorrection({ id }: { id: string }) {
  const act = useActions(); const [deny, setDeny] = useState(false);
  return (
    <>
      <Button size="small" type="primary" onClick={() => void act.save(() => api(`/api/time/requests/${id}/decide`, { json: { approve: true } }), 'Correction approved')}>Approve</Button><Button size="small" danger onClick={() => setDeny(true)}>Deny</Button>
      {deny && <Reason title="Deny this correction?" ok="Deny" danger label="Comments" onClose={() => setDeny(false)} send={(note) => api(`/api/time/requests/${id}/decide`, { json: { approve: false, note } })} />}
    </>
  );
}
function MealDialog({ day, userId, onClose }: { day: Day; userId: string; onClose: () => void }) {
  const [form] = Form.useForm(); const premium = Form.useWatch('premium', form) as boolean | undefined; const [busy, setBusy] = useState(false); const [problem, setProblem] = useState<string | null>(null);
  return (
    <Modal open title="Meal period premium" okText="Save" confirmLoading={busy} onCancel={onClose} onOk={() => form.submit()} destroyOnHidden>
      <Typography.Paragraph>{dayjs(day.day).format('dddd, MMM D')} · {day.meals.map(mealText).join(', ')}</Typography.Paragraph>
      <Form form={form} layout="vertical" initialValues={{ premium: day.decision?.premium, note: day.decision?.note }} onFinish={(v: { premium: boolean; note?: string }) => { setBusy(true); setProblem(null); api('/api/time/card/meal', { json: { user_id: userId, day: day.day, premium: v.premium, note: v.note?.trim() || undefined } }).then(onClose, (e: unknown) => { setProblem(errorText(e)); setBusy(false); }); }}>
        {problem && <Alert type="error" showIcon title={problem} className="ss-gap-bottom" />}
        <Form.Item name="premium" label="One hour of premium pay" rules={[{ required: true, message: 'Choose one.' }]}><Radio.Group options={[{ value: true, label: 'Owed' }, { value: false, label: 'Not owed' }]} /></Form.Item>
        <Form.Item name="note" label={premium === false ? 'Reason' : 'Comments (optional)'} rules={premium === false ? [{ required: true, whitespace: true, message: 'Reason is required.' }] : []}><Input.TextArea rows={2} maxLength={500} /></Form.Item>
      </Form>
    </Modal>
  );
}

function EntryDialog({ view, day, entry, onClose }: { view: CardView; day: Day; entry: Entry | null; onClose: () => void }) {
  const { meta } = useMeta(); const tz = meta.agency.timezone; const act = useActions(); const [form] = Form.useForm(); const [busy, setBusy] = useState(false); const [problem, setProblem] = useState<string | null>(null); const direct = view.can.edit;
  const was = { start: entry ? toAgencyWall(entry.start_at, tz) : undefined, end: entry?.end_at ? toAgencyWall(entry.end_at, tz) : undefined };
  const start = Form.useWatch('start', form) as Dayjs | undefined; const end = Form.useWatch('end', form) as Dayjs | undefined; const next = Boolean(start && end && end.format('HH:mm') <= start.format('HH:mm'));
  const save = async (v: { kind: string; start: Dayjs; end: Dayjs; place?: string; reason: string }) => {
    setBusy(true); setProblem(null);
    // A time left as it was keeps its seconds.
    const same = (a: Dayjs, b?: Dayjs) => b?.format('HH:mm') === a.format('HH:mm'); const from = entry && same(v.start, was.start) ? entry.start_at : at(day.day, v.start.format('HH:mm'), tz); const to = entry?.end_at && same(v.end, was.end) && same(v.start, was.start) ? entry.end_at : at(next ? addDay(day.day) : day.day, v.end.format('HH:mm'), tz);
    try {
      const r = await api<{ applied: boolean }>('/api/time/entries', { json: { action: entry ? 'change' : 'add', entry_id: entry?.id, user_id: view.card.user_id, day: day.day, kind: v.kind, start_at: from, end_at: to, place: v.place ?? null, reason: v.reason } });
      void act.message.success(r.applied ? 'Time saved' : `Correction sent to ${view.approver ?? 'an approver'}`); onClose();
    } catch (e) { setProblem(errorText(e)); } finally { setBusy(false); }
  };
  return (
    <Modal open title={entry ? (direct ? 'Edit time' : 'Request a correction') : direct ? 'Add time' : 'Request time'} okText={direct ? 'Save' : 'Send request'} confirmLoading={busy} onCancel={onClose} onOk={() => form.submit()} destroyOnHidden>
      <Form form={form} layout="vertical" initialValues={{ kind: entry?.kind ?? 'work', start: was.start, end: was.end, place: entry?.place ?? undefined }} onFinish={(v) => void save(v as never)}>
        {problem && <Alert type="error" showIcon title={problem} className="ss-gap-bottom" />}
        <Form.Item name="kind" label="Type"><Segmented options={[{ value: 'work', label: 'Work' }, { value: 'meal', label: 'Meal period' }]} /></Form.Item>
        <div className="cp-two">
          <Form.Item name="start" label="Start time" rules={[{ required: true, message: 'Start time is required.' }]}><TimePicker use12Hours format="h:mm A" needConfirm={false} className="ss-full" /></Form.Item>
          <Form.Item name="end" label="End time" extra={next ? `Ends ${formatDate(addDay(day.day))}` : undefined} rules={[{ required: true, message: 'End time is required.' }]}><TimePicker use12Hours format="h:mm A" needConfirm={false} className="ss-full" /></Form.Item>
        </div>
        <Form.Item name="place" label="Work location"><PicklistInput picklist="time_place" /></Form.Item>
        <Form.Item name="reason" label="Reason" rules={[{ required: true, whitespace: true, message: 'Reason is required.' }]}><Input.TextArea rows={2} maxLength={500} /></Form.Item>
      </Form>
    </Modal>
  );
}
