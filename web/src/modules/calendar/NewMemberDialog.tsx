// Adds a member from the booking search and comes back to the booking with that member chosen. Someone who may already be on
// file is offered first. The rest of the record is filled in later at intake.
import { useQueryClient } from '@tanstack/react-query';
import { App, Button, Form, Input, List, Modal, Select, Typography } from 'antd';
import { useState } from 'react';
import { api } from '../../lib/api';
import { useMeta } from '../../lib/meta';
import { DateInput } from '../../platform/FieldInput';
import { errorText } from './api';

interface Candidate { id: string; name: string; reasons: string[] }

export function NewMemberDialog({ typed, onClose, onReady }: { typed: string; onClose: () => void; onReady: (id: string, name: string) => void }) {
  const { picklist } = useMeta();
  const { message } = App.useApp();
  const client = useQueryClient();
  const [form] = Form.useForm();
  const [busy, setBusy] = useState(false);
  const [same, setSame] = useState<Candidate[] | null>(null); const [hidden, setHidden] = useState(0);
  const words = /\d/.test(typed) ? [] : typed.trim().split(/\s+/).filter(Boolean);
  const save = async (checked: boolean) => {
    const v = await form.validateFields().catch(() => null);
    if (!v) return;
    const values = Object.fromEntries(Object.entries(v).filter(([, x]) => x !== undefined && x !== null && x !== ''));
    setBusy(true);
    try {
      if (!checked) {
        const { candidates, hidden } = await api<{ candidates: Candidate[]; hidden: number }>('/api/duplicates/check', { json: { object: 'member', values } });
        if (candidates.length || hidden) { setSame(candidates); setHidden(hidden); return; }
      }
      const record = await api<{ id: string }>('/api/o/member', { json: values });
      void client.invalidateQueries({ queryKey: ['cal', 'lookup'] });
      onReady(record.id, `${v.first_name} ${v.last_name}`);
    } catch (e) { void message.error(errorText(e)); } finally { setBusy(false); }
  };
  return (
    <Modal open title="New member" width={520} zIndex={2200} destroyOnHidden onCancel={onClose}
      footer={same ? [<Button key="b" onClick={() => setSame(null)}>Back</Button>, <Button key="s" loading={busy} onClick={() => void save(true)}>Add as a new member</Button>] : [<Button key="c" onClick={onClose}>Cancel</Button>, <Button key="s" type="primary" loading={busy} onClick={() => void save(false)}>Add member</Button>]}>
      {same && (
        <>
          <Typography.Paragraph strong>Possible duplicates</Typography.Paragraph>
          {hidden > 0 && <Typography.Paragraph>{hidden === 1 ? '1 match' : `${hidden} matches`} you don’t have access to. Ask your supervisor to check before you add this member.</Typography.Paragraph>}
          {same.length > 0 && <List dataSource={same} renderItem={(c) => <List.Item actions={[<Button key="u" type="primary" size="small" onClick={() => onReady(c.id, c.name)}>Use this member</Button>]}><List.Item.Meta title={c.name} description={c.reasons.join(' · ')} /></List.Item>} />}
        </>
      )}
      <Form form={form} layout="vertical" requiredMark={false} hidden={Boolean(same)} initialValues={{ first_name: words[0], last_name: words.slice(1).join(' ') || undefined }}>
        <div className="calf-form-row">
          <Form.Item className="calf-grow" name="first_name" label="First name" rules={[{ required: true, message: 'First name is required.' }]}><Input maxLength={80} autoComplete="off" /></Form.Item>
          <Form.Item className="calf-grow" name="last_name" label="Last name" rules={[{ required: true, message: 'Last name is required.' }]}><Input maxLength={80} autoComplete="off" /></Form.Item>
        </div>
        <div className="calf-form-row">
          <Form.Item className="calf-grow" name="date_of_birth" label="Date of birth" rules={[{ required: true, message: 'Date of birth is required.' }]}><DateInput /></Form.Item>
          <Form.Item className="calf-grow" name="phone" label="Phone"><Input maxLength={30} autoComplete="off" /></Form.Item>
        </div>
        <Form.Item name="spoken_language" label="Spoken language"><Select allowClear showSearch={{ optionFilterProp: 'label' }} options={(picklist('language')?.options ?? []).filter((o) => o.active !== false).map((o) => ({ value: o.value, label: o.label }))} /></Form.Item>
      </Form>
    </Modal>
  );
}
