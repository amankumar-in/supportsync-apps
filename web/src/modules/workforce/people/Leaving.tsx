// Staff › one person › Leaving: the last day, who takes over, what is still open, equipment to return and the steps, with who does each and by when.
// Precedent: BambooHR offboarding (tasks and assets of one person on one page) and the transfer of ownership of Google Workspace.
import { App, Button, Form, Modal, Typography } from 'antd';
import { useQuery } from '@tanstack/react-query';
import { useState } from 'react';
import { Link } from 'react-router';
import { act } from '../../../lib/act';
import { agencyToday, formatDate, formatNumber } from '../../../lib/format';
import { useSaveRecord } from '../../../lib/records';
import { DataTable } from '../../../platform/DataTable';
import { DateInput, UserInput } from '../../../platform/FieldInput';
import { Lead, MoreActions, Notice, Section, Status } from '../../../ui/Page';
import { Loading, useActions, usePick } from './helpers';
import { count, useWorkforceRefresh } from './shared';

interface Item { key: string; label: string; path: string; n: number; can_move: boolean; advice: string | null }
interface Step { id: string; subject: string; status: string; due_date: string | null; assignee: string | null; done: boolean; canceled: boolean }
interface Equipment { id: string; name: string; type: string | null; asset_number: string | null; issued_on: string | null }
export interface Offboarding {
  run: { id: string; last_day: string; takeover_id: string | null; takeover: string | null } | null; today: string; signed_out: boolean; can_change: boolean;
  work: Item[]; equipment: Equipment[]; enrollments: Array<{ id: string; payer: string | null }>; steps: Step[];
}
export const useOffboarding = (userId: string, enabled: boolean) => useQuery({ queryKey: ['workforce', 'offboarding', userId], queryFn: () => act<Offboarding>('get_offboarding', { user_id: userId }), enabled });

export function Leaving({ userId, name, query }: { userId: string; name: string; query: ReturnType<typeof useOffboarding> }) {
  const pick = usePick(); const actions = useActions(); const giveBack = useSaveRecord('staff_equipment'); const { modal } = App.useApp(); const refresh = useWorkforceRefresh();
  const [changing, setChanging] = useState(false); const [busy, setBusy] = useState<string | null>(null); const [stayed, setStayed] = useState<string[]>([]);
  const run = async (key: string, work: () => Promise<unknown>, done: string | ((r: never) => string)) => { setBusy(key); const ok = await actions.save(work, done); setBusy(null); if (ok) refresh(); return ok; };
  return (
    <Loading query={query}>
      {(d) => {
        if (!d.run) return null; const r = d.run; const movable = d.work.filter((x) => x.can_move); const live = d.steps.filter((s) => !s.canceled); const open = live.filter((s) => !s.done);
        const cancel = () => modal.confirm({ title: `Cancel offboarding of ${name}?`, content: 'The last day is removed and open steps are canceled. Work already handed over stays with its new owner.', okText: 'Cancel offboarding', cancelText: 'Keep', onOk: () => run('cancel', () => act('cancel_offboarding', { user_id: userId }), 'Offboarding canceled') });
        const hand = () => run('hand', () => act<{ moved: number; not_moved: Array<{ label: string; reason: string; n: number }> }>('hand_over_staff_work', { from_user_id: userId, to_user_id: r.takeover_id }).then((x) => { setStayed(x.not_moved.map((n) => `${n.label} (${n.n}): ${n.reason}`)); return x; }), (x: { moved: number }) => `${formatNumber(x.moved)} handed over to ${r.takeover}`);
        return (
          <div className="wf-stack l-flex l-col l-g16">
            <Lead icon="calendar" title={d.signed_out ? `Left on ${formatDate(r.last_day)}` : `Last day: ${formatDate(r.last_day)}`}
              actions={d.can_change ? <>{!d.signed_out && <MoreActions items={[{ key: 'cancel', label: 'Cancel offboarding', danger: true, onClick: cancel }]} />}{!d.signed_out && <Button onClick={() => setChanging(true)}>Change</Button>}</> : undefined}>
              {r.takeover ? <>Work goes to <Link to={`/workforce/staff/${r.takeover_id}`}>{r.takeover}</Link>.</> : 'Nobody is chosen to take over the work.'} {d.signed_out ? 'Sign-in has ended.' : 'Sign-in ends after the last day.'}
            </Lead>
            {stayed.length > 0 && <Notice of={[{ tone: 'warn', title: 'Not handed over', why: <ul className="wf-org">{stayed.map((s) => <li key={s}>{s}</li>)}</ul> }]} />}
            <Section title="Open work" extra={r.takeover_id && movable.length ? <Button loading={busy === 'hand'} onClick={() => void hand()}>Hand over to {r.takeover}</Button> : undefined}>
              <DataTable<Item> opens={{ to: (x) => x.path }} rowKey="key" size="small" pagination={false} dataSource={d.work} locale={{ emptyText: 'No open work' }} cards={['Open', 'Next step']} columns={[
                { title: 'Work', key: 'l', render: (_, x) => <b>{x.label}</b> }, { title: 'Open', key: 'n', align: 'right', render: (_, x) => formatNumber(x.n) }, { title: 'Next step', key: 'a', render: (_, x) => x.advice ?? (x.can_move ? 'Hand over' : '') },
              ]} />
            </Section>
            <Section title="Equipment to return">
              <DataTable<Equipment> opens={{ to: (x) => `/o/staff_equipment/${x.id}` }} rowKey="id" size="small" pagination={false} dataSource={d.equipment} locale={{ emptyText: 'No equipment to return' }} cards={['Type', 'Asset or serial number']} columns={[
                { title: 'Item', key: 'n', render: (_, x) => <b>{x.name}</b> }, { title: 'Type', key: 't', render: (_, x) => pick('wf_equipment_type', x.type) }, { title: 'Asset or serial number', dataIndex: 'asset_number' }, { title: 'Issued', key: 'i', render: (_, x) => formatDate(x.issued_on) },
                { title: '', key: 'x', align: 'right', render: (_, x) => <Button size="small" loading={busy === x.id} onClick={() => void run(x.id, () => giveBack.mutateAsync({ id: x.id, values: { returned_on: agencyToday() } }), `${x.name} returned`)}>Returned</Button> },
              ]} />
            </Section>
            {d.enrollments.length > 0 && <Section title="Payer enrollments to end">
              <DataTable opens={{ to: (x) => `/o/payer_enrollment/${x.id}` }} rowKey="id" size="small" pagination={false} dataSource={d.enrollments} cards={[]} columns={[{ title: 'Payer', key: 'p', render: (_, x) => <b>{x.payer}</b> }]} />
            </Section>}
            <Section title="Steps" extra={<Typography.Text type="secondary">{live.length - open.length} of {count(live.length, 'step')} done</Typography.Text>}>
              <DataTable<Step> opens={{ to: (x) => `/o/task/${x.id}` }} rowKey="id" size="small" pagination={false} dataSource={live} locale={{ emptyText: 'No steps' }} cards={['Owner', 'Due date', 'Status']} columns={[
                { title: 'Step', key: 's', render: (_, x) => <b>{x.subject}</b> }, { title: 'Owner', key: 'o', render: (_, x) => x.assignee ?? 'Not assigned' },
                { title: 'Due date', key: 'd', render: (_, x) => (x.due_date && x.due_date < d.today && !x.done ? <Status tone="bad">{formatDate(x.due_date)}</Status> : formatDate(x.due_date)) },
                { title: 'Status', key: 't', render: (_, x) => <Status tone={x.done ? 'good' : 'none'}>{pick('task_status', x.status)}</Status> },
              ]} />
            </Section>
            {changing && <Change userId={userId} run={r} onClose={() => setChanging(false)} />}
          </div>
        );
      }}
    </Loading>
  );
}

function Change({ userId, run, onClose }: { userId: string; run: NonNullable<Offboarding['run']>; onClose: () => void }) {
  const actions = useActions(); const refresh = useWorkforceRefresh(); const [form] = Form.useForm<{ last_day: string; takeover_id?: string }>(); const [busy, setBusy] = useState(false);
  return (
    <Modal open title="Change offboarding" okText="Save" confirmLoading={busy} onCancel={onClose} destroyOnHidden
      onOk={() => void form.validateFields().then(async (v) => { setBusy(true); const ok = await actions.save(() => act('change_offboarding', { user_id: userId, last_day: v.last_day, takeover_id: v.takeover_id ?? null }), 'Offboarding changed'); setBusy(false); if (ok) { refresh(); onClose(); } }).catch(() => null)}>
      <Form form={form} layout="vertical" initialValues={{ last_day: run.last_day, takeover_id: run.takeover_id ?? undefined }}>
        <Form.Item name="last_day" label="Last day" rules={[{ required: true, message: 'Last day is required.' }]}><DateInput disabledDate={(day) => day.format('YYYY-MM-DD') < agencyToday()} /></Form.Item>
        <Form.Item name="takeover_id" label="Takes over the work"><UserInput /></Form.Item>
      </Form>
    </Modal>
  );
}
