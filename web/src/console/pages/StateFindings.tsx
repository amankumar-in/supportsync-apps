// What somebody found on a watched page: noting it, and making a state or a fact of it in one step. Precedent: Linear's triage.
import { Button, Drawer, Form, Input, Modal, Select } from 'antd';
import { STATE_NAMES } from '../../lib/us-states';
import { Choose, searchBox } from '../../ui/Choose';
import { Problem } from '../bits';
import { useSave } from '../useSave';
import { need, SURE_LIST } from './state-parts';
import type { Watch } from './WatchDrawer';

export interface Finding { id: string; title: string; what: string; publisher: string; source_title: string; source_link: string | null; found_on: string; certainty: 'document' | 'excerpt'; us_state: string | null; created_by_name: string }
interface Option { value: string; label: string }
const ROOT = '/api/console/states/findings'; const STATES = Object.entries(STATE_NAMES).map(([value, label]) => ({ value, label }));

export function FindingDrawer({ watch, onClose }: { watch: Watch; onClose: () => void }) {
  const { save, busy, problem } = useSave(); const [form] = Form.useForm();
  return (
    <Drawer open size={640} className="ss-form-drawer" title="Note an opening" onClose={onClose} footer={<div className="ss-drawer-footer"><Button onClick={onClose}>Cancel</Button><Button data-saves type="primary" loading={busy} onClick={() => form.submit()}>Save opening</Button></div>}>
      <Problem error={problem} />
      <Form form={form} layout="vertical" initialValues={{ publisher: watch.publisher, source_link: watch.link, us_state: watch.usState }} onFinish={async (v) => { if (await save(ROOT, 'POST', { ...v, watch_id: watch.id }, 'Opening saved')) onClose(); }}>
        <Form.Item name="title" label="Title" rules={need('Title')}><Input maxLength={200} /></Form.Item><Form.Item name="what" label="What was found" rules={need('What was found')}><Input.TextArea rows={3} maxLength={1000} /></Form.Item><Form.Item name="us_state" label="State"><Select allowClear showSearch={searchBox(STATES.length)} options={STATES} placeholder="Select" /></Form.Item>
        <Form.Item name="certainty" label="How sure" rules={need('How sure')}><Choose options={[{ ...SURE_LIST[0]!, value: 'document' as const }, { ...SURE_LIST[1]!, value: 'excerpt' as const }]} /></Form.Item>
        <Form.Item name="source_title" label="Source" rules={need('Source')}><Input maxLength={300} /></Form.Item><Form.Item name="source_link" label="Link" rules={[...need('Link'), { type: 'url', message: 'Enter a web address.' }]}><Input maxLength={600} inputMode="url" /></Form.Item><Form.Item name="publisher" label="Publisher" rules={need('Publisher')}><Input maxLength={120} /></Form.Item>
      </Form>
    </Drawer>
  );
}

/** A state that is on the list gets a fact. One that is not yet on it becomes a new state, with this as its first fact. */
export function UseModal({ finding, listed, others, onClose, onSaved }: { finding: Finding; listed: Option[]; others: Option[]; onClose: () => void; onSaved: (code: string) => void }) {
  const { save, busy, problem } = useSave(); const [form] = Form.useForm(); const known = !finding.us_state || listed.some((s) => s.value === finding.us_state); const as = (Form.useWatch('as', form) as 'state' | 'fact' | undefined) ?? (known ? 'fact' : 'state'); const options = as === 'state' ? others : listed;
  return <Modal open title={finding.title} okText={as === 'state' ? 'Add state' : 'Add fact'} confirmLoading={busy} onCancel={onClose} onOk={() => form.submit()}><Problem error={problem} />
    <Form form={form} layout="vertical" initialValues={{ as: known ? 'fact' : 'state', code: finding.us_state ?? undefined, label: finding.title }} onFinish={async (v) => { const made = await save<{ code: string }>(`${ROOT}/${finding.id}/use`, 'POST', v, v.as === 'state' ? 'State added' : 'Fact added'); if (made) onSaved(made.code); }}>
      <Form.Item name="as" label="Make it"><Choose options={[{ value: 'fact', label: 'A fact' }, { value: 'state', label: 'A new state' }]} onChange={(v) => form.setFieldValue('code', (v === 'state' ? others : listed).some((s) => s.value === finding.us_state) ? finding.us_state : undefined)} /></Form.Item>
      <Form.Item name="code" label="State" rules={need('State')}><Select showSearch={searchBox(options.length)} options={options} placeholder="Select" /></Form.Item>
      {as === 'fact' && <><Form.Item name="program" label="Program" rules={need('Program')}><Input maxLength={120} /></Form.Item><Form.Item name="label" label="Question" rules={need('Question')}><Input maxLength={160} /></Form.Item></>}</Form></Modal>;
}
