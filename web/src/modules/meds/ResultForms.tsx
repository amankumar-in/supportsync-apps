// Entering a result and reviewing it. Precedent: Epic Results Review (values with flags, then a comment and what the patient sees).
import { App, Button, Drawer, Form, Input, Upload } from 'antd';
import { useState } from 'react';
import { api } from '../../lib/api';
import { agencyToday } from '../../lib/format';
import { useMeta } from '../../lib/meta';
import { DateInput, PicklistInput, UserInput } from '../../platform/FieldInput';
import { uploadFile } from '../documents/api';
import { Choose } from '../../ui/Choose';
import { Icon } from '../../ui/Icon';
import { Notice } from '../../ui/Page';
import { problem } from './parts';
import { labelOf, type Item, type OrderDetail } from './types';

const need = (label: string) => [{ required: true, message: `${label} is required.` }];
const useDiscard = (dirty: boolean, onClose: () => void) => { const { modal } = App.useApp(); return () => (dirty ? void modal.confirm({ title: 'Discard changes?', okText: 'Discard', okButtonProps: { danger: true }, cancelText: 'Keep editing', onOk: onClose }) : onClose()); };

export function ResultDrawer({ detail: d, onClose }: { detail: OrderDetail; onClose: () => void }) {
  const r = d.record; const { can } = useMeta(); const { message } = App.useApp(); const [form] = Form.useForm(); const [busy, setBusy] = useState(false); const [dirty, setDirty] = useState(false); const [failed, setFailed] = useState<string | null>(null); const again = ['final', 'corrected', 'completed'].includes(String(r.status)); const poc = r.type === 'point_of_care'; const imaging = r.type === 'imaging';
  const now = d.results.filter((x) => !x.replaced_by_id); const lines = again ? now.map((x) => ({ test_name: x.test_name, value: x.value, unit: x.unit, reference_range: x.reference_range, flag: x.flag })) : d.result_lines ?? ((r.items as Item[] | null) ?? []).map((i) => ({ test_name: i.name, loinc_code: i.loinc_code, unit: i.unit, reference_range: i.reference_range }));
  const save = async (v: Record<string, unknown>) => { setBusy(true); setFailed(null); try { await api(`/api/orders/${r.id}/results`, { json: v }); void message.success('Result saved'); onClose(); } catch (e) { setFailed(problem(e)); document.querySelector('.md-drawer .ant-drawer-body')?.scrollTo({ top: 0 }); } finally { setBusy(false); } };
  const close = useDiscard(dirty, onClose);
  const choices = again ? ['corrected'] : r.status === 'partial' ? ['partial', 'final', 'corrected'] : ['partial', 'final']; const words: Record<string, string> = { partial: 'Partial', final: 'Final', corrected: 'Corrected' };
  return (
    <Drawer open size={960} rootClassName="md-drawer" className="ss-form-drawer" title={again ? 'Enter corrected result' : 'Enter result'} onClose={close} footer={<div className="md-foot"><Button onClick={close}>Cancel</Button><Button type="primary" loading={busy} onClick={() => form.submit()}>Save result</Button></div>}>
      <Form form={form} layout="vertical" scrollToFirstError onValuesChange={() => setDirty(true)} onFinish={(v) => void save(v as Record<string, unknown>)} initialValues={{ lines, status: again ? 'corrected' : 'final', resulted_on: agencyToday(), lab_name: r.performer_name ?? undefined }}>
        <Notice of={[failed && { tone: 'bad', title: failed }]} />
        {!imaging && <p className="md-quiet">Copy values and flags exactly as the lab reported them.</p>}
        <Form.List name="lines">{(rows, { add, remove }) => <>{rows.map((x) => <div key={x.key} className={imaging ? 'md-result is-words' : 'md-result'}>
          <Form.Item name={[x.name, 'loinc_code']} hidden><Input /></Form.Item><Form.Item name={[x.name, 'test_name']} label="Test" rules={need('Test')}><Input maxLength={200} /></Form.Item><Form.Item name={[x.name, 'value']} label="Result" rules={need('Result')}>{imaging ? <Input.TextArea autoSize={{ minRows: 3 }} maxLength={2000} /> : <Input maxLength={2000} />}</Form.Item>
          {!imaging && <><Form.Item name={[x.name, 'unit']} label="Unit"><Input maxLength={40} /></Form.Item><Form.Item name={[x.name, 'reference_range']} label="Reference range"><Input maxLength={80} /></Form.Item></>}<Form.Item name={[x.name, 'flag']} label="Flag" rules={need('Flag')}><PicklistInput picklist="lab_flag" /></Form.Item>{rows.length > 1 && <Button type="text" className="md-remove" aria-label="Remove test" icon={<Icon name="close" />} onClick={() => remove(x.name)} />}
        </div>)}<Button icon={<Icon name="plus" />} onClick={() => add({})}>Add test</Button></>}</Form.List>
        <div className="md-two ss-gap-top">
          <Form.Item name="status" label="Status" rules={need('Status')}><Choose label="Status" options={choices.map((value) => ({ value, label: words[value]! }))} /></Form.Item><Form.Item name="resulted_on" label="Result date" rules={need('Result date')}><DateInput what="Result date" max="today" /></Form.Item><Form.Item name="collected_on" label="Collection date"><DateInput /></Form.Item>
          {poc ? <><Form.Item name="lot_number" label="Test kit lot" rules={need('Test kit lot')}><Input maxLength={60} /></Form.Item><Form.Item name="kit_expires_on" label="Test kit expiration date" rules={need('Test kit expiration date')}><DateInput /></Form.Item></> : <Form.Item name="lab_name" label="Lab"><Input maxLength={160} /></Form.Item>}
        </div>
        <Form.Item name="notes" label="Notes"><Input.TextArea autoSize={{ minRows: 2 }} maxLength={2000} /></Form.Item>
        {can('document.create') && <Form.Item name="document_id" label={imaging ? 'Report' : 'Lab report'}><Report order={r} /></Form.Item>}
      </Form>
    </Drawer>
  );
}

/** The lab's own report, filed with the order and its member. A restricted order's report is restricted too. */
function Report({ order: r, value, onChange }: { order: OrderDetail['record']; value?: string | null; onChange?: (value: string | null) => void }) {
  const { message } = App.useApp(); const [busy, setBusy] = useState(false); const [name, setName] = useState<string | null>(null);
  const add = async (file: File) => {
    setBusy(true);
    try {
      const [first] = (await uploadFile('/api/documents/upload', file, { on_duplicate: 'keep_both', kind: 'lab_report', object: 'clinical_order', record_id: String(r.id), member_id: String(r.member_id), description: `Report for order ${String(r.number)}`, ...(r.sensitive === true ? { sensitive: 'true' } : {}) }, () => undefined).done).results ?? [];
      if (!first?.document?.id) throw new Error(first?.message ?? 'The file could not be uploaded.');
      setName(file.name); onChange?.(first.document.id);
    } catch (e) { void message.error(e instanceof Error ? e.message : 'The file could not be uploaded.'); } finally { setBusy(false); }
  };
  return value && name
    ? <div className="md-report l-mid l-flex l-g8"><Icon name="file" /><span>{name}</span><Button type="text" aria-label="Remove report" icon={<Icon name="close" />} onClick={() => { setName(null); onChange?.(null); }} /></div>
    : <Upload showUploadList={false} maxCount={1} beforeUpload={(f) => { void add(f); return false; }}><Button icon={<Icon name="upload" />} loading={busy}>Attach report</Button></Upload>;
}

export function ReviewDrawer({ detail: d, onClose }: { detail: OrderDetail; onClose: () => void }) {
  const r = d.record; const { message } = App.useApp(); const [form] = Form.useForm(); const [busy, setBusy] = useState(false); const [dirty, setDirty] = useState(false); const [failed, setFailed] = useState<string | null>(null); const v = (Form.useWatch([], form) ?? {}) as Record<string, unknown>; const by = d.outside && !d.signs;
  const waiting = d.results.filter((x) => !x.replaced_by_id && x.review === 'needed'); const restricted = waiting.some((x) => x.sensitive);
  const save = async (x: Record<string, unknown>) => { setBusy(true); setFailed(null); try { await api(`/api/orders/${r.id}/review`, { json: { ...x, release: x.release === 'yes' } }); void message.success('Result reviewed'); onClose(); } catch (e) { setFailed(problem(e)); document.querySelector('.md-drawer .ant-drawer-body')?.scrollTo({ top: 0 }); } finally { setBusy(false); } };
  const close = useDiscard(dirty, onClose);
  return (
    <Drawer open size={640} rootClassName="md-drawer" className="ss-form-drawer" title={by ? 'Record provider review' : 'Review result'} onClose={close} footer={<div className="md-foot"><Button onClick={close}>Cancel</Button><Button type="primary" loading={busy} onClick={() => form.submit()}>{by ? 'Save review' : 'Mark as reviewed'}</Button></div>}>
      <Form form={form} layout="vertical" scrollToFirstError onValuesChange={() => setDirty(true)} initialValues={{ release: restricted ? undefined : 'yes', outside_provider: by ? r.ordering_name : undefined, follow_up_by: r.responsible_id }} onFinish={(x) => void save(x as Record<string, unknown>)}>
        <Notice of={[failed && { tone: 'bad', title: failed }]} />
        <ul className="md-values">{waiting.map((x) => <li key={x.id}><b>{x.test_name}</b><span className={x.flag === 'critical' ? 'md-bad' : undefined}>{[x.value, x.unit].filter(Boolean).join(' ')}{x.flag !== 'normal' && x.flag !== 'unknown' ? ` · ${x.flag.charAt(0).toUpperCase()}${x.flag.slice(1)}` : ''}</span>{x.reference_range && <small>Reference range {x.reference_range}</small>}</li>)}</ul>
        {by && <Form.Item name="outside_provider" label="Reviewed by" rules={need('Reviewed by')}><Input maxLength={160} /></Form.Item>}<Form.Item name="comment" label="Comment for staff"><Input.TextArea autoSize={{ minRows: 3 }} maxLength={2000} /></Form.Item>
        <Form.Item name="release" label="Share with the member" rules={need('Share with the member')} extra={restricted ? 'This result is restricted, so it is shared only when you choose Yes.' : undefined}><Choose label="Share with the member" options={[{ value: 'yes', label: 'Yes' }, { value: 'no', label: 'No' }]} /></Form.Item>
        {v.release === 'yes' && <Form.Item name="member_comment" label={`Message to ${labelOf(r, 'member_id') || 'the member'}`}><Input.TextArea autoSize={{ minRows: 2 }} maxLength={1000} /></Form.Item>}
        {v.release === 'no' && <Form.Item name="withheld_reason" label="Reason for not sharing" rules={need('Reason for not sharing')}><Input maxLength={500} /></Form.Item>}
        <Form.Item name="follow_up" label="Follow-up task"><Input maxLength={200} placeholder="Call the member about the result" /></Form.Item>{Boolean(v.follow_up) && <div className="md-two"><Form.Item name="follow_up_by" label="Assigned to" rules={need('Assigned to')}><UserInput /></Form.Item><Form.Item name="follow_up_due" label="Due"><DateInput /></Form.Item></div>}
      </Form>
    </Drawer>
  );
}
