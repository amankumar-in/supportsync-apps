// A new line on the problem list: the diagnosis is looked up in the code set of the year, or described in words when there is no code yet.
import { useQuery } from '@tanstack/react-query';
import { App, Checkbox, Drawer, Form, Input, Select, Button } from 'antd';
import { useState } from 'react';
import { api } from '../../../lib/api';
import { useMeta } from '../../../lib/meta';
import { DateInput } from '../../../platform/FieldInput';
import { cGet, errorText } from '../api';

interface Found { code: string; description: string; billable: boolean }
export function AddProblem({ memberId, release, onClose, onSaved }: { memberId: string; release: string; onClose: () => void; onSaved: () => void }) {
  const { picklist } = useMeta(); const { message } = App.useApp(); const [form] = Form.useForm(); const [term, setTerm] = useState(''); const [busy, setBusy] = useState(false); const [picked, setPicked] = useState<Found | null>(null);
  const q = useQuery({ queryKey: ['clinical', 'icd10', term], queryFn: () => cGet<{ results: Found[] }>(`/icd10?q=${encodeURIComponent(term)}&limit=20`), enabled: term.trim().length >= 2 }); const found = q.data?.results ?? [];
  const list = (key: string) => (picklist(key)?.options ?? []).filter((o) => o.active !== false).map((o) => ({ value: o.value, label: o.label }));
  const save = async (v: Record<string, unknown>) => { setBusy(true); try { await api('/api/o/diagnosis', { json: { member_id: memberId, status: 'active', ...v, code: picked?.code ?? null } }); void message.success('Problem added'); onSaved(); } catch (e) { void message.error(errorText(e)); } finally { setBusy(false); } };
  return (
    <Drawer open size={520} className="ss-form-drawer" title="Add problem" onClose={onClose} footer={<div className="hr-foot"><span /><span><Button onClick={onClose}>Cancel</Button><Button type="primary" loading={busy} onClick={() => form.submit()}>Add problem</Button></span></div>}>
      <Form form={form} layout="vertical" initialValues={{ kind: 'diagnosis', source: 'member' }} onFinish={(v) => void save(v)} scrollToFirstError>
        <Form.Item label="Diagnosis" htmlFor="hr-find" extra={release}>
          <Select id="hr-find" allowClear value={picked?.code} placeholder="Search by code or description" showSearch={{ filterOption: false, onSearch: setTerm }} loading={q.isFetching} notFoundContent={term.trim().length < 2 ? null : q.isFetching ? 'Searching…' : 'No matching codes'}
            options={(picked && !found.some((f) => f.code === picked.code) ? [picked, ...found] : found).map((r) => ({ value: r.code, label: `${r.code} ${r.description}${r.billable ? '' : ' (not billable)'}` }))}
            onChange={(code: string | undefined) => { const one = [...found, ...(picked ? [picked] : [])].find((r) => r.code === code) ?? null; setPicked(one); if (one) form.setFieldsValue({ description: one.description }); }} />
        </Form.Item>
        <Form.Item name="description" label="Problem" rules={[{ required: true, whitespace: true, message: 'Problem is required.' }]}><Input maxLength={300} /></Form.Item>
        <Form.Item name="kind" label="Type"><Select options={list('diagnosis_kind')} /></Form.Item>
        <Form.Item name="onset_date" label="Onset date"><DateInput /></Form.Item>
        <Form.Item name="source" label="Source of information"><Select options={list('med_source')} /></Form.Item>
        <Form.Item name="is_primary" valuePropName="checked" noStyle><Checkbox>Primary problem</Checkbox></Form.Item>
        <Form.Item name="sensitive" valuePropName="checked" extra="Seen only by staff with access to restricted records, for example for substance use treatment."><Checkbox>Restricted</Checkbox></Form.Item>
      </Form>
    </Drawer>
  );
}
