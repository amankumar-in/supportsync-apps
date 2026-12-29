// "Add coverage" on a member's page (design/member-pages, add coverage): the plan, the number on the card, the dates, who pays when, a photo of each side, and a check with the plan after saving.
// Every other field stands behind "All fields". Precedent: the insurance panel of a patient in athenaOne.
import { App, Button, Checkbox, Drawer, Form, Input, Radio, Upload } from 'antd';
import { useState } from 'react';
import { api, ApiError } from '../../lib/api';
import type { RecordRow } from '../../lib/types';
import { DateInput, LookupInput } from '../../platform/FieldInput';
import { Ways } from '../../ui/Actions';
import { Icon } from '../../ui/Icon';
import { useSize } from '../../ui/size';
import { sendPhotos } from '../cards/data';
import { errorText } from './shared';
import '../../styles/coverage-member.css';

interface Values { payer_id?: string; member_number_text?: string; effective_date?: string; end_date?: string; rank: number }

export function AddCoveragePanel({ memberId, nextRank, mayPhoto, mayCheck, onAllFields, onClose, onSaved }: {
  memberId: string; nextRank: number; mayPhoto: boolean; mayCheck: boolean; onAllFields: () => void; onClose: () => void;
  /** The saved coverage, the photos that were read from it, and whether to ask the plan now. */ onSaved: (coverage: RecordRow, scanId: string | null, check: boolean) => void;
}) {
  const { message, modal } = App.useApp(); const phone = useSize() === 'phone'; const [form] = Form.useForm<Values>(); const [busy, setBusy] = useState(false); const [check, setCheck] = useState(mayCheck);
  const [front, setFront] = useState<File | null>(null); const [back, setBack] = useState<File | null>(null);
  const back_ = () => { if (form.isFieldsTouched() || front || back) modal.confirm({ title: 'Discard changes?', okText: 'Discard', cancelText: 'Keep editing', onOk: onClose }); else onClose(); };
  const save = async () => {
    const v = await form.validateFields().then((x) => x, () => null); if (!v) return;
    if (back && !front) { void message.error('Add the front of the card too.'); return; }
    setBusy(true);
    try {
      const made = await api<RecordRow>('/api/o/coverage', { json: { member_id: memberId, ...Object.fromEntries(Object.entries(v).filter(([, x]) => x !== undefined && x !== null && x !== '')) } });
      let scan: string | null = null;
      // The coverage is saved by now: a photo that does not go through is said, and nothing is entered twice.
      if (front) { try { scan = await sendPhotos({ kind: 'insurance', memberId, coverageId: made.id, front, back }); } catch (e) { void message.error(errorText(e, 'The coverage is saved. The photo could not be added.')); } }
      void message.success('Coverage added'); onSaved(made, scan, check);
    } catch (e) {
      const fields = e instanceof ApiError ? e.fields : [];
      if (fields.length) form.setFields(fields.map((f) => ({ name: f.path as keyof Values, errors: [f.message] })));
      void message.error(errorText(e, 'This was not saved.'));
    } finally { setBusy(false); }
  };
  const photo = (words: string, file: File | null, set: (f: File | null) => void) => (
    <Upload accept="image/*" showUploadList={false} maxCount={1} beforeUpload={(f) => { set(f); return false; }}>
      <button type="button" className={file ? 'cv-photo is-there' : 'cv-photo'}><Icon name={file ? 'check' : 'camera'} />{words}</button>
    </Upload>
  );
  return (
    <Drawer open rootClassName="sec-panel" placement={phone ? 'bottom' : 'right'} size={phone ? '86%' : 500} onClose={back_} title="Add coverage" footer={<div className="sec-foot"><Button onClick={back_}>Cancel</Button><Button type="primary" loading={busy} onClick={() => void save()}>Add coverage</Button></div>}>
      <Form form={form} layout="vertical" requiredMark={false} initialValues={{ rank: nextRank }} onFinish={() => void save()}>
        <Form.Item name="payer_id" label="Plan" rules={[{ required: true, message: 'Plan is required.' }]}><LookupInput object="payer" aria-label="Plan" /></Form.Item>
        <Form.Item name="member_number_text" label="Member ID"><Input autoComplete="off" spellCheck={false} /></Form.Item>
        <div className="cv-pair">
          <Form.Item name="effective_date" label="Since"><DateInput what="Since" /></Form.Item>
          <Form.Item name="end_date" label="Until"><DateInput what="Until" /></Form.Item>
        </div>
        <Form.Item name="rank" label="Pays"><Radio.Group className="sec-pick" optionType="button" options={[{ value: 1, label: 'First' }, { value: 2, label: 'Second' }, { value: 3, label: 'Third' }]} /></Form.Item>
        {mayPhoto && <Form.Item label="Photo of the card"><div className="cv-pair">{photo('Front', front, setFront)}{photo('Back', back, setBack)}</div></Form.Item>}
        {mayCheck && <Checkbox className="cv-check" checked={check} onChange={(e) => setCheck(e.target.checked)}>Check with the plan after saving</Checkbox>}
      </Form>
      <div className="cv-more"><Ways items={[{ key: 'all', label: 'All fields', run: onAllFields }]} /></div>
    </Drawer>
  );
}
