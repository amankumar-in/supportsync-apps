// Recording a document that leaves the agency, or faxing it. A member's document needs its recipient, purpose, and the
// kinds of information in it: the sharing check runs and the disclosure is logged.
import { App, Button, Checkbox, Form, Input, Modal, Select } from 'antd';
import { useQuery } from '@tanstack/react-query';
import { useState } from 'react';
import { Link } from 'react-router';
import { ApiError } from '../../../lib/api';
import { useMeta } from '../../../lib/meta';
import { listRecords } from '../../../lib/records';
import { Notice } from '../../../ui/Page';
import { LookupInput } from '../../../platform/FieldInput';
import { useWrongDisclosure } from '../../compliance/useWrongDisclosure';
import { FileField, type ProofFile } from '../../planforms/ProofFields';
import { Part2Notice } from '../../clinical/consents/Part2Notice';
import { act, errorText, type DocumentRow } from '../api';
import { useOverview, useRefreshDocuments } from './data';

const ROUTES = [{ value: 'portal', label: 'Uploaded to a portal' }, { value: 'secure_email', label: 'Secure email' }, { value: 'mail', label: 'Mail' }, { value: 'sftp', label: 'Secure file transfer' }, { value: 'hand', label: 'Hand delivery' }, { value: 'fax', label: 'Fax, sent from another machine' }, { value: 'other', label: 'Other' }];

export function SendDialog({ doc, mode, onRecord, onClose }: { doc: DocumentRow; mode: 'record' | 'fax'; onRecord: () => void; onClose: () => void }) {
  const { message } = App.useApp();
  const { picklist, can } = useMeta();
  const fax = useOverview().data?.fax;
  const refresh = useRefreshDocuments();
  const [form] = Form.useForm();
  const [busy, setBusy] = useState(false);
  const [problem, setProblem] = useState<string | null>(null); const [refused, setRefused] = useState(false); const wrong = useWrongDisclosure();
  const member = Boolean(doc.member_id);
  const off = mode === 'fax' && fax && !fax.connected;
  const before = useQuery({ queryKey: ['records', 'document_send', 'of', doc.id], enabled: can('document_send.view') && !off, queryFn: () => listRecords('document_send', { filters: [{ field: 'document_id', op: 'eq', value: doc.id }], pageSize: 1 }) });
  const corrections = useQuery({ queryKey: ['document', 'corrections', doc.id], enabled: mode === 'record' && can('document_send.create'), queryFn: () => act<{ corrections: Array<{ number: string; document_id: string | null }> }>('get_document_corrections', { document_id: doc.id }) });
  const options = (list: string) => (picklist(list)?.options ?? []).map((o) => ({ value: o.value, label: o.label }));

  const payer = Form.useWatch('payer_id', form) as string | undefined;
  const save = async (values: Record<string, unknown>) => {
    setBusy(true); setProblem(null);
    try {
      const body = Object.fromEntries(Object.entries({ document_id: doc.id, ...values, proof_document_id: (values.proof_document_id as ProofFile | undefined)?.id }).filter(([, v]) => v !== undefined && v !== ''));
      const result = await act<{ number: string; notice: string | null; without_basis?: string | null }>(mode === 'fax' ? 'fax_document' : 'send_document_outside', body);
      void message.success(`${mode === 'fax' ? 'Fax sent' : 'Submission recorded'}: ${result.number}`);
      await refresh();
      if (result.without_basis) { wrong.ask({ number: result.without_basis, memberId: doc.member_id, mistake: values.purpose === 'mistake' }, onClose); return; }
      onClose();
    } catch (error) { setProblem(errorText(error)); setRefused(mode === 'record' && error instanceof ApiError && error.status === 403 && member); }
    finally { setBusy(false); }
  };
  if (wrong.panel) return wrong.panel(onClose);
  return (
    <Modal open title={mode === 'fax' ? 'Send by fax' : 'Record submission'} width={640} onCancel={onClose} destroyOnHidden
      footer={off ? [<Button key="c" onClick={onClose}>Close</Button>, <Button key="r" type="primary" onClick={onRecord}>Record submission</Button>] : [<Button key="c" onClick={onClose}>Cancel</Button>, <Button key="s" type="primary" loading={busy} onClick={() => form.submit()}>{mode === 'fax' ? 'Send fax' : 'Record submission'}</Button>]}>
      {off ? <p>Fax is not connected. Send it from your fax machine and record it here.</p> : (
        <Form form={form} layout="vertical" onFinish={(v) => void save(v as Record<string, unknown>)}>
          <Notice of={(corrections.data?.corrections ?? []).map((c) => ({ tone: 'warn' as const, title: 'A correction goes with this record', why: <>Send {c.document_id ? <Link to={`/documents?doc=${c.document_id}`} target="_blank">Correction {c.number}</Link> : `Correction ${c.number}`} together with it.</> }))} />
          {problem && <p className="dx-problem" role="alert">{problem}</p>}
          <Form.Item name="recipient" label="Recipient" rules={[{ required: true, whitespace: true, message: 'Recipient is required.' }]}><Input maxLength={200} autoFocus /></Form.Item>
          {mode === 'fax' ? (
            <>
              <Form.Item name="number" required={!payer} label="Fax number" extra="For a health plan, choose it below instead."><Input maxLength={30} inputMode="tel" /></Form.Item>
              <Form.Item name="payer_id" label="Health plan"><LookupInput object="payer" placeholder="Search health plans" /></Form.Item>
            </>
          ) : (
            <>
              <Form.Item name="route" label="Submission method" rules={[{ required: true, message: 'Submission method is required.' }]}><Select options={ROUTES} /></Form.Item>
              <Form.Item name="detail" label="Address or portal"><Input maxLength={300} /></Form.Item>
              <Form.Item name="reference" label="Confirmation number"><Input maxLength={200} /></Form.Item>
              <Form.Item name="proof_document_id" label="Receipt or confirmation"><FileField object={doc.member_id ? 'member' : undefined} record={doc.member_id ?? undefined} label="Select file, such as the fax report" /></Form.Item>
            </>
          )}
          {member && (
            <>
              <Form.Item name="purpose" label="Purpose" rules={[{ required: true, message: 'Purpose is required.' }]}><Select options={options('disclosure_purpose')} /></Form.Item>
              <Form.Item name="categories" label="Information shared" rules={[{ required: true, message: 'Information shared is required.' }]}><Select mode="multiple" options={options('disclosure_category')} optionFilterProp="label" /></Form.Item>
              {mode === 'record' && doc.member_id && <Form.Item noStyle dependencies={['categories', 'required_by_law', 'recipient', 'purpose']}>{({ getFieldValue }) => ((getFieldValue('categories') as string[] | undefined)?.includes('sud_part2') && !(getFieldValue('required_by_law') as string | undefined)?.trim() ? <Form.Item name="part2_notice" valuePropName="value" rules={[{ validator: (_, x) => (x ? Promise.resolve() : Promise.reject(new Error('Confirm that the notice page goes with the document.'))) }]}><Part2Notice memberId={doc.member_id!} recipientName={getFieldValue('recipient') as string | undefined} purpose={getFieldValue('purpose') as string | undefined} /></Form.Item> : null)}</Form.Item>}
              <Form.Item name="required_by_law" label="Required by law" extra="The law or order, only when no consent applies."><Input maxLength={300} /></Form.Item>
            </>
          )}
          {refused && <Form.Item name="already_sent" valuePropName="checked"><Checkbox>The document was already sent</Checkbox></Form.Item>}
          {(before.data?.total ?? 0) > 0 && <Form.Item name="retry_reason" label="Reason for sending again"><Input maxLength={500} /></Form.Item>}
        </Form>
      )}
    </Modal>
  );
}
