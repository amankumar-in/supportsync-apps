// A new county referral: the county's document first. Its values are read into the form, and a person verifies them against the document on the referral's page.
import { useQuery } from '@tanstack/react-query';
import { Alert, App, Button, Drawer, Form, Space } from 'antd';
import { useEffect, useState } from 'react';
import { listRecords } from '../../lib/records';
import { LookupInput, UserInput } from '../../platform/FieldInput';
import { useMeta } from '../../lib/meta';
import { act } from '../cards/data';
import { DocumentField } from './DocumentField';
import { AuthorizedFields, OriginFields } from './ReferralFields';
import { readCountyDocument } from './types';

const count = (n: number) => `${n} ${n === 1 ? 'value' : 'values'}`;
export function NewReferral({ services, member, onClose, onSaved }: { services: Array<{ value: string; label: string }>; member?: { id: string; name: string }; onClose: () => void; onSaved: (id: string) => void }) {
  const [form] = Form.useForm(); const { message, modal } = App.useApp(); const { meta } = useMeta(); const [doc, setDoc] = useState<{ id: string; name?: string } | null>(null); const [reading, setReading] = useState(false); const [read, setRead] = useState<{ found: number; problem: string | null } | null>(null); const [busy, setBusy] = useState(false); const [problem, setProblem] = useState<string | null>(null); const [dirty, setDirty] = useState(false);
  // With one county program and one county, both are filled in.
  const setup = useQuery({ queryKey: ['county', 'setup'], queryFn: async () => { const [p, c] = await Promise.all([listRecords('program', { filters: [{ field: 'type', op: 'eq', value: 'capts' }], pageSize: 2 }), listRecords('payer', { filters: [{ field: 'type', op: 'eq', value: 'county' }], pageSize: 2 })]); return { program: p.records, county: c.records }; } });
  useEffect(() => { const s = setup.data; if (!s) return; if (s.program.length === 1 && !form.getFieldValue('program_id')) form.setFieldValue('program_id', s.program[0]!.id); if (s.county.length === 1 && !form.getFieldValue('payer_id')) form.setFieldValue('payer_id', s.county[0]!.id); }, [setup.data, form]);
  const attach = async (id: string | null, name?: string) => {
    setDoc(id ? { id, name } : null); setRead(null); setDirty(true); if (!id) return; setReading(true);
    try { const r = await readCountyDocument(id); const empty = Object.fromEntries(Object.entries(r.values).filter(([k]) => { const v = form.getFieldValue(k); return v === undefined || v === null || v === ''; })); form.setFieldsValue(empty); setRead({ found: Object.keys(empty).length, problem: r.problem }); }
    catch (e) { setRead({ found: 0, problem: e instanceof Error ? e.message : 'The document could not be read.' }); } finally { setReading(false); }
  };
  const save = async () => {
    const v = await form.validateFields().catch(() => null); if (!v) return; setBusy(true); setProblem(null);
    try { const r = await act<{ id: string; number: string }>('add_county_referral', { ...v, document_id: doc?.id ?? null, drafted: Boolean(read?.found) }); void message.success(`${r.number} added`); onSaved(r.id); }
    catch (e) { setProblem(e instanceof Error ? e.message : 'The referral could not be saved. Try again.'); setBusy(false); }
  };
  const close = () => (dirty ? modal.confirm({ title: 'Discard this referral?', content: 'What you typed is not saved.', okText: 'Discard', cancelText: 'Keep editing', onOk: onClose }) : onClose());
  return (
    <Drawer open title="New county referral" size={640} className="ss-form-drawer" onClose={close} footer={<div className="l-flex l-end"><Space><Button onClick={close}>Cancel</Button><Button type="primary" loading={busy} disabled={reading} onClick={() => void save()}>Add referral</Button></Space></div>}>
      <Form form={form} layout="vertical" requiredMark={false} scrollToFirstError onValuesChange={() => setDirty(true)} initialValues={{ received_at: new Date().toISOString(), owner_id: meta.user.id, member_id: member?.id }}>
        <Form.Item label="County’s document" extra={reading ? 'Reading the document…' : read?.found ? `${count(read.found)} read from the document. Verify them on the next page.` : read ? read.problem ?? 'No values could be read. Type them from the document.' : undefined}><DocumentField value={doc?.id} name={doc?.name} onChange={(id, name) => void attach(id, name)} /></Form.Item>
        <div className="cy-pair"><Form.Item name="program_id" label="Program" rules={[{ required: true, message: 'Program is required.' }]}><LookupInput object="program" initialLabel={setup.data?.program[0]?._name as string | undefined} filters={[{ field: 'type', op: 'eq', value: 'capts' }]} /></Form.Item><Form.Item name="payer_id" label="County" rules={[{ required: true, message: 'County is required.' }]}><LookupInput object="payer" initialLabel={setup.data?.county[0]?._name as string | undefined} filters={[{ field: 'type', op: 'eq', value: 'county' }]} /></Form.Item></div>
        <AuthorizedFields services={services} /><OriginFields member={member?.name} />
        <Form.Item name="owner_id" label="Owner"><UserInput /></Form.Item>
      </Form>
      {problem && <Alert type="error" showIcon title={problem} />}
    </Drawer>
  );
}
