// A field worker's safety check-in on a visit: start with the minutes expected, check out when done.
import { Icon } from '../../ui/Icon';
import { useQuery, useQueryClient } from '@tanstack/react-query';
import { App, Button, Form, InputNumber, Modal, Select, Space } from 'antd';
import { useState } from 'react';
import { act } from '../../lib/act';
import { formatClock } from '../../lib/format';
import { useMeta } from '../../lib/meta';
import { Section } from '../../ui/Page';

interface View { started_at: string | null; expected_end: string | null; ended_at: string | null; alerted_at: string | null; mine: boolean; supervisor_id: string | null }

/** A running check-in always shows, with its check out, whatever became of the visit: at the expected time somebody is alerted.
 *  `offer` is only about starting one, which makes no sense after the visit. */
export function SafetyCheckIn({ eventId, offer = true, titled }: { eventId: string; offer?: boolean; /** On the visit page it stands as a part with its own name. */ titled?: boolean }) {
  const { message } = App.useApp(); const { meta, personName } = useMeta(); const client = useQueryClient(); const [open, setOpen] = useState(false);
  const key = ['safety-checkin', eventId];
  const q = useQuery({ queryKey: key, queryFn: () => act<View>('get_safety_checkin', { event_id: eventId }) });
  const [form] = Form.useForm<{ minutes: number; backup_id?: string }>();
  const d = q.data; if (!d) return null;
  const running = Boolean(d.started_at && !d.ended_at);
  if (!running && !offer) return null;
  const run = async (name: string, input: Record<string, unknown>, done: string) => {
    try { await act(name, { event_id: eventId, ...input }); void message.success(done); setOpen(false); await client.invalidateQueries({ queryKey: key }); }
    catch (e) { void message.error((e as Error).message); }
  };
  const body = (
    <div className="cal-details-safety">
      {running ? (
        <Space wrap>
          <span>Safety check-in until {formatClock(d.expected_end!)}{d.alerted_at ? ', alert sent' : ''}</span>
          {d.mine && <Button type="primary" onClick={() => void run('end_safety_checkin', {}, 'Checked out')}>Check out safely</Button>}
        </Space>
      ) : <div className="pg-line-do"><Button icon={<Icon name="shield" />} onClick={() => setOpen(true)}>Start safety check-in</Button></div>}
      <Modal open={open} title="Start safety check-in" okText="Start check-in" destroyOnHidden onCancel={() => setOpen(false)}
        onOk={() => void form.validateFields().then((v) => run('start_safety_checkin', { minutes: v.minutes, backup_id: v.backup_id ?? null }, 'Check-in started'))}>
        <Form form={form} layout="vertical" initialValues={{ minutes: 60 }} preserve={false}>
          <Form.Item name="minutes" label="Expected duration (minutes)" rules={[{ required: true, message: 'Minutes are required.' }]}><InputNumber min={5} max={720} precision={0} className="ss-full" /></Form.Item>
          <Form.Item name="backup_id" label={d.supervisor_id ? 'Also alert' : 'Who to alert'} extra={d.supervisor_id ? `${personName(d.supervisor_id)}, your supervisor, is alerted if you do not check out.` : 'You have no supervisor on your staff profile, so choose who is alerted if you do not check out.'}
            rules={d.supervisor_id ? [] : [{ required: true, message: 'Person to alert is required.' }]}>
            <Select allowClear placeholder="Choose a person" showSearch={{ optionFilterProp: 'label' }} options={meta.people.filter((p) => p.status === 'active').map((p) => ({ value: p.id, label: p.name }))} />
          </Form.Item>
        </Form>
      </Modal>
    </div>
  );
  return titled ? <Section title="Safety">{body}</Section> : body;
}
