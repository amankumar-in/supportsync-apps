// Measures for this member: what is assigned to them on a schedule, and each measure over time with care plan versions and transitions marked.
import { useQuery } from '@tanstack/react-query';
import { App, Button, Form, InputNumber, Modal, Radio, Select } from 'antd';
import { LeftOut } from '../../../platform/LeftOut';
import { formatDate } from '../../../lib/format';
import { useMeta } from '../../../lib/meta';
import { listRecords } from '../../../lib/records';
import { DataTable } from '../../../platform/DataTable';
import { Section } from '../../../ui/Page';
import { TimeChart } from '../../../ui/TimeChart';
import { act } from '../../cards/data';
import { errorText, useClinical, type FormRow } from '../api';
import '../../../styles/assessment.css';

interface Trends { measures: Array<{ formKey: string; name: string; points: Array<{ id: string; on: string; score: number; band: string | null; reported: boolean }> }>; events: Array<{ on: string; kind: 'care_plan' | 'transition'; label: string }> }
type Assignment = Record<string, unknown> & { id: string };

export function MeasuresCard({ memberId, assigning, onAssigned }: { memberId: string; assigning: boolean; onAssigned: () => void }) {
  const { can } = useMeta();
  const { message } = App.useApp();
  const [form] = Form.useForm();
  const trends = useClinical<Trends>(['measures', memberId], `/members/${memberId}/measures`);
  const assigned = useQuery({ queryKey: ['records', 'measure_assignment', 'member', memberId], queryFn: () => listRecords('measure_assignment', { filters: [{ field: 'member_id', op: 'eq', value: memberId }, { field: 'active', op: 'eq', value: true }], pageSize: 50 }), enabled: can('measure_assignment.view') });
  const forms = useClinical<{ forms: FormRow[] }>(['forms', assigning ? 'startable' : 'closed'], assigning ? '/forms?status=published' : null);
  const rows = (assigned.data?.records ?? []) as unknown as Assignment[];
  const measures = trends.data?.measures ?? [];
  const may = can('form_response.create');
  const close = () => { form.resetFields(); onAssigned(); };
  const run = async (name: string, input: Record<string, unknown>, done: string) => { try { await act(name, input); await assigned.refetch(); void message.success(done); close(); } catch (e) { void message.error(errorText(e)); } };
  return (
    <>
      {(rows.length > 0 || measures.length > 0) && (
        <Section title="Measures">
          {rows.length > 0 && <DataTable<Assignment> rowKey="id" opens={null} dataSource={rows} pagination={false} cards={['Next']}
            columns={[
              { title: 'Measure', key: 'm', render: (_, a) => <strong>{(a._labels as Record<string, string> | undefined)?.form_id ?? 'Measure'}</strong> },
              { title: 'Frequency', key: 'h', render: (_, a) => (a.every_days ? `Every ${String(a.every_days)} days` : 'Once') },
              { title: 'Next', key: 'n', render: (_, a) => (a.next_on ? formatDate(String(a.next_on)) : '') },
              { title: 'Sent', key: 's', render: (_, a) => (a.sent_on ? formatDate(String(a.sent_on)) : '') },
              { title: '', key: 'a', align: 'right', render: (_, a) => may && <Button size="small" onClick={() => void run('stop_measure', { assignment_id: a.id }, 'Measure stopped')}>Stop</Button> },
            ]} />}
          {measures.length > 0 && <LeftOut />}
          {measures.map((m) => {
            const last = m.points[m.points.length - 1]!;
            return (
              <div key={m.formKey} className="rs-measure">
                <h3>{m.name}</h3>
                <p>{last.score}{last.band ? ` · ${last.band}` : ''} · {formatDate(last.on)}{last.reported ? ' · Member-reported' : ''}</p>
                {new Set(m.points.map((p) => p.on)).size > 1 && <TimeChart label={`${m.name} over time`} whole lines={[{ name: m.name, points: m.points.map((p) => ({ on: p.on, value: p.score, means: p.band })) }]} events={trends.data?.events.map((e) => ({ on: e.on, label: e.label })) ?? []} />}
              </div>
            );
          })}
        </Section>
      )}
      <Modal open={assigning} title="Assign measure" okText="Assign measure" onCancel={close} destroyOnHidden onOk={async () => { const v = await form.validateFields(); await run('assign_measure', { member_id: memberId, ...v }, 'Measure assigned'); }}>
        <Form form={form} layout="vertical" requiredMark={false} initialValues={{ channel: 'none' }}>
          <Form.Item name="form_id" label="Measure" rules={[{ required: true, message: 'Measure is required.' }]}>
            <Select showSearch={{ optionFilterProp: 'label' }} loading={forms.isLoading} placeholder="Select measure" options={(forms.data?.forms ?? []).filter((f) => f.status === 'published' && (f.who_may_fill ?? []).includes('member') && !(f.license_confirm_needed && !f.license_confirmed_at)).map((f) => ({ value: f.id, label: f.name }))} />
          </Form.Item>
          <Form.Item name="every_days" label="Every (days)" extra="Leave empty to assign once."><InputNumber min={1} max={365} precision={0} /></Form.Item>
          <Form.Item name="remind_days" label="Remind after (days)" extra="Leave empty for no reminder."><InputNumber min={1} max={60} precision={0} /></Form.Item>
          <Form.Item name="channel" label="Reminder method"><Radio.Group optionType="button" options={[{ value: 'none', label: 'Member website only' }, { value: 'email', label: 'Email' }, { value: 'sms', label: 'Text message' }]} /></Form.Item>
        </Form>
      </Modal>
    </>
  );
}
