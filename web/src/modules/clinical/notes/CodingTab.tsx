// Billing codes signed notes without reading them: diagnosis and social need codes, and a check of the units (CLIN-027, 030).
// Precedent: the coding queue of practice management systems, where the coder sees the encounter's facts and no narrative.
import { useQuery, useQueryClient } from '@tanstack/react-query';
import { App, Button, Checkbox, Drawer, Form, Select, Skeleton, Space } from 'antd';
import { useState } from 'react';
import { ApiError } from '../../../lib/api';
import { formatDate } from '../../../lib/format';
import { DataTable } from '../../../platform/DataTable';
import { Facts, Nothing, Notice, Status } from '../../../ui/Page';
import { act } from '../../cards/data';
import { errorText } from '../api';
import { usePickLabel } from '../shared';
import { formatMinutes } from './data';

interface Listed { id: string; number: string; member: string; service_date: string; type: string; author: string | null; service_code: string | null; diagnosis_code: string | null; billing_diagnosis_codes: string[] | null; coded_at: string | null }
interface Coding {
  note: Listed & { date_of_birth: string; duration_minutes: number | null; start_time: string | null; end_time: string | null; place_of_service: string | null; modifiers: string | null; social_need_codes: string[] | null; units_confirmed_at: string | null };
  units: { units: number | null; label: string; confirmed: boolean; modifiers: string[] };
}

export function CodingTab() {
  const [open, setOpen] = useState<Listed | null>(null); const label = usePickLabel();
  const list = useQuery({ queryKey: ['notes-to-code'], queryFn: () => act<{ notes: Listed[] }>('list_notes_to_code', {}) });
  if (list.error) return <Nothing title="Could not load notes" action={<Button onClick={() => void list.refetch()}>Try again</Button>} />;
  if (!list.isPending && !list.data?.notes.length) return <Nothing title="No notes to code" />;
  return (
    <>
      <DataTable<Listed> locale={{ emptyText: 'No notes to code' }} opens={{ run: setOpen }} rowKey="id" size="middle" loading={list.isPending} dataSource={list.data?.notes ?? []} pagination={{ pageSize: 25, hideOnSinglePage: true }} scroll={{ x: 'max-content' }} cards={['Date of service', 'Code']}
        columns={[
          { title: 'Member', key: 'member', render: (_, n) => <div className="nt-name"><strong>{n.member}</strong><span>{n.number}</span></div> },
          { title: 'Date of service', key: 'date', render: (_, n) => formatDate(n.service_date) },
          { title: 'Type', key: 'type', render: (_, n) => label('note_type', n.type) },
          { title: 'Author', dataIndex: 'author' },
          { title: 'Code', key: 'code', render: (_, n) => n.service_code ?? '—' },
          { title: 'Status', key: 'status', render: (_, n) => (n.diagnosis_code || n.billing_diagnosis_codes?.length ? <Status tone="warn">Units to confirm</Status> : <Status tone="warn">No diagnosis</Status>) },
        ]} />
      {open && <CodeNote id={open.id} onClose={() => setOpen(null)} />}
    </>
  );
}

function CodeNote({ id, onClose }: { id: string; onClose: () => void }) {
  const q = useQuery({ queryKey: ['note-coding', id], queryFn: () => act<Coding>('get_note_coding', { note_id: id }) });
  const client = useQueryClient(); const { message } = App.useApp(); const label = usePickLabel(); const [form] = Form.useForm(); const [busy, setBusy] = useState(false); const [problem, setProblem] = useState<string | null>(null);
  const save = async (v: { diagnosis_codes: string[]; social_need_codes?: string[]; confirm_units?: boolean }) => {
    setBusy(true); setProblem(null);
    try {
      await act('code_note', { note_id: id, diagnosis_codes: v.diagnosis_codes, social_need_codes: v.social_need_codes ?? [], confirm_units: Boolean(v.confirm_units) });
      await client.invalidateQueries({ queryKey: ['notes-to-code'] }); client.removeQueries({ queryKey: ['note-coding', id] }); void message.success('Codes saved'); onClose();
    } catch (e) {
      const field = e instanceof ApiError ? e.fields[0]?.path : undefined;
      if (field === 'diagnosis_codes' || field === 'social_need_codes') form.setFields([{ name: field, errors: [errorText(e)] }]); else setProblem(errorText(e));
    } finally { setBusy(false); }
  };
  const n = q.data?.note; const units = q.data?.units;
  return (
    <Drawer open onClose={onClose} size={640} rootClassName="ss-form-drawer" title="Code note"
      footer={<Space className="ss-modal-actions"><Button onClick={onClose}>Cancel</Button><Button type="primary" loading={busy} disabled={!n} onClick={() => form.submit()}>Save codes</Button></Space>}>
      {q.error ? <Nothing title={errorText(q.error)} /> : !n || !units ? <Skeleton active /> : (
        <>
          <Facts items={[
            ['Member', `${n.member}, born ${formatDate(n.date_of_birth)}`], ['Note', `${n.number} · ${label('note_type', n.type)}`], ['Date of service', formatDate(n.service_date)],
            ['Duration', formatMinutes(n.duration_minutes) || '—'], ['Place of service', label('place_of_service', n.place_of_service) || '—'], ['Author', n.author ?? '—'],
            ['Procedure code', [n.service_code, n.modifiers].filter(Boolean).join(' ') || '—'], ['Units', <>{units.units ?? '—'}<div>{units.label}</div></>],
            n.diagnosis_code ? ['Author’s diagnosis code', n.diagnosis_code] : null,
          ]} />
          <Form form={form} layout="vertical" onFinish={(v) => void save(v)} initialValues={{ diagnosis_codes: n.billing_diagnosis_codes ?? (n.diagnosis_code ? [n.diagnosis_code] : []), social_need_codes: n.social_need_codes ?? [], confirm_units: Boolean(n.units_confirmed_at) }}>
            <Form.Item name="diagnosis_codes" label="Diagnosis codes" extra="The first code is primary." rules={[{ required: true, message: 'Diagnosis codes are required.' }]}><Select mode="tags" tokenSeparators={[',', ' ']} open={false} suffixIcon={null} placeholder="E11.9" /></Form.Item>
            <Form.Item name="social_need_codes" label="Social need codes"><Select mode="tags" tokenSeparators={[',', ' ']} open={false} suffixIcon={null} placeholder="Z59.0" /></Form.Item>
            {units.units !== null && <Form.Item name="confirm_units" valuePropName="checked"><Checkbox>I checked the units against the plan’s rule</Checkbox></Form.Item>}
          </Form>
          <Notice of={[problem && { tone: 'bad', title: problem }]} />
        </>
      )}
    </Drawer>
  );
}
