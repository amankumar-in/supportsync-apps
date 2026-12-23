// Measures for this member: what is assigned to them on a schedule, and each measure over time with care plan versions and transitions marked.
import { useQuery } from '@tanstack/react-query';
import { App, Button, Card, Form, InputNumber, Modal, Radio, Select, Typography } from 'antd';
import { useState } from 'react';
import { formatDate } from '../../../lib/format';
import { useMeta } from '../../../lib/meta';
import { listRecords } from '../../../lib/records';
import { Chart, type ChartPoint } from '../../../ui/Chart';
import { act } from '../../cards/data';
import { errorText, useClinical, type FormRow } from '../api';

interface Trends { measures: Array<{ formKey: string; name: string; points: Array<{ id: string; on: string; score: number; band: string | null; reported: boolean }> }>; events: Array<{ on: string; kind: 'care_plan' | 'transition'; label: string }> }
const MARKS = { care_plan: 'Care plan version', transition: 'Transition' } as const;
const day = (on: string) => Math.round(Date.parse(`${on}T00:00:00Z`) / 86_400_000);
const dayWords = (n: number) => formatDate(new Date(n * 86_400_000).toISOString().slice(0, 10));

export function MeasuresCard({ memberId }: { memberId: string }) {
  const { can } = useMeta();
  const { message } = App.useApp();
  const [open, setOpen] = useState(false);
  const [form] = Form.useForm();
  const trends = useClinical<Trends>(['measures', memberId], `/members/${memberId}/measures`);
  const assigned = useQuery({ queryKey: ['records', 'measure_assignment', 'member', memberId], queryFn: () => listRecords('measure_assignment', { filters: [{ field: 'member_id', op: 'eq', value: memberId }, { field: 'active', op: 'eq', value: true }], pageSize: 50 }), enabled: can('measure_assignment.view') });
  const forms = useClinical<{ forms: FormRow[] }>(['forms', 'startable'], open ? '/forms?status=published' : null);
  const rows = assigned.data?.records ?? [];
  const measures = trends.data?.measures ?? [];
  const may = can('form_response.create');
  const run = async (name: string, input: Record<string, unknown>, done: string) => { try { await act(name, input); await assigned.refetch(); void message.success(done); setOpen(false); } catch (e) { void message.error(errorText(e)); } };
  return (
    <Card size="small" title="Measures" className="ss-gap-bottom" extra={may && <Button size="small" onClick={() => { form.resetFields(); setOpen(true); }}>Assign measure</Button>}>
      {rows.map((a) => (
        <div key={String(a.id)} className="cl-score-row">
          <span><strong>{(a._labels as Record<string, string> | undefined)?.form_id ?? 'Measure'}</strong> · {a.every_days ? `every ${String(a.every_days)} days` : 'once'}{a.next_on ? ` · next ${formatDate(String(a.next_on))}` : ''}{a.sent_on ? ` · sent ${formatDate(String(a.sent_on))}` : ''}</span>
          {may && <Button size="small" onClick={() => void run('stop_measure', { assignment_id: a.id }, 'Measure stopped')}>Stop</Button>}
        </div>
      ))}
      {!measures.length && !rows.length && <Typography.Text type="secondary">No measures</Typography.Text>}
      {measures.map((m) => {
        const first = m.points[0]!.on;
        const events = (trends.data?.events ?? []).filter((e) => e.on >= first);
        const points: ChartPoint[] = [
          ...m.points.map((p) => ({ x: p.id, across: day(p.on), y: p.score, series: m.name })),
          ...events.map((e, i) => ({ x: `${e.kind}-${i}`, across: day(e.on), y: 0, series: MARKS[e.kind] })),
        ];
        const last = m.points[m.points.length - 1]!;
        return (
          <section key={m.formKey}>
            <Typography.Title level={5}>{m.name}</Typography.Title>
            <Typography.Text type="secondary">{last.score}{last.band ? ` · ${last.band}` : ''} · {formatDate(last.on)}{last.reported ? ' · Member-reported' : ''}</Typography.Text>
            <Chart kind="scatter" height={200} points={points} axes={['Date', 'Score']} acrossWords={dayWords} words={(v) => String(v)} short={(v) => String(v)} whole />
            {events.length > 0 && <Typography.Paragraph type="secondary" className="cl-muted">{events.map((e) => `${formatDate(e.on)} ${e.label}`).join(' · ')}</Typography.Paragraph>}
          </section>
        );
      })}
      <Modal open={open} title="Assign measure" okText="Assign measure" onCancel={() => setOpen(false)} destroyOnHidden onOk={async () => { const v = await form.validateFields(); await run('assign_measure', { member_id: memberId, ...v }, 'Measure assigned'); }}>
        <Form form={form} layout="vertical" requiredMark={false} initialValues={{ channel: 'none' }}>
          <Form.Item name="form_id" label="Measure" rules={[{ required: true, message: 'Measure is required.' }]}>
            <Select showSearch={{ optionFilterProp: 'label' }} loading={forms.isLoading} placeholder="Select measure" options={(forms.data?.forms ?? []).filter((f) => f.status === 'published' && (f.who_may_fill ?? []).includes('member') && !(f.license_confirm_needed && !f.license_confirmed_at)).map((f) => ({ value: f.id, label: f.name }))} />
          </Form.Item>
          <Form.Item name="every_days" label="Every (days)" extra="Leave empty to assign once."><InputNumber min={1} max={365} precision={0} /></Form.Item>
          <Form.Item name="remind_days" label="Remind after (days)" extra="Leave empty for no reminder."><InputNumber min={1} max={60} precision={0} /></Form.Item>
          <Form.Item name="channel" label="Reminder method"><Radio.Group optionType="button" options={[{ value: 'none', label: 'Member website only' }, { value: 'email', label: 'Email' }, { value: 'sms', label: 'Text message' }]} /></Form.Item>
        </Form>
      </Modal>
    </Card>
  );
}
