// On a member's page, a trainee is asked to tell the member before anything else, and records the answer (WORK-150, WORK-154).
import { useState } from 'react';
import { useQuery } from '@tanstack/react-query';
import { Alert, App, Button, Form, Modal, Radio } from 'antd';
import { act } from '../../../lib/act';
import { agencyToday } from '../../../lib/format';
import { useMeta } from '../../../lib/meta';
import { DateInput } from '../../../platform/FieldInput';

export function TraineeDisclosure({ memberId }: { memberId: string }) {
  const { meta } = useMeta();
  const trainee = meta.role.trainee === true;
  const { message } = App.useApp();
  const [open, setOpen] = useState(false);
  const [form] = Form.useForm<{ answer: string; disclosed_on: string }>();
  const found = useQuery({ queryKey: ['trainee-disclosure', memberId], enabled: trainee, queryFn: () => act<{ record: { answer: string } | null }>('get_trainee_disclosure', { member_id: memberId }) });
  if (!trainee || !found.data || found.data.record?.answer === 'accepts') return null;
  const save = async () => {
    const values = await form.validateFields();
    try { await act('record_trainee_disclosure', { member_id: memberId, ...values }); setOpen(false); void message.success('Saved'); } catch (e) { void message.error(e instanceof Error ? e.message : 'Could not save.'); }
  };
  return (
    <>
      {found.data.record
        ? <Alert type="warning" showIcon message="This member asked not to work with a trainee" description="Your supervisor reassigns them." />
        : <Alert type="warning" showIcon message="Tell this member that you are a trainee before your first session" action={<Button data-saves onClick={() => setOpen(true)}>Record answer</Button>} />}
      <Modal open={open} title="Member’s answer" okText="Save answer" onOk={() => void save()} onCancel={() => setOpen(false)} destroyOnHidden>
        <Form form={form} layout="vertical" initialValues={{ disclosed_on: agencyToday() }} preserve={false}>
          <Form.Item name="answer" label="Answer" rules={[{ required: true, message: 'Answer is required.' }]}>
            <Radio.Group options={[{ value: 'accepts', label: 'Agrees to work with a trainee' }, { value: 'prefers_not', label: 'Prefers someone else' }]} />
          </Form.Item>
          <Form.Item name="disclosed_on" label="Date told" rules={[{ required: true, message: 'Date told is required.' }]}><DateInput what="Date told" max="today" /></Form.Item>
        </Form>
      </Modal>
    </>
  );
}
