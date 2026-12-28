// The form of a rule change, for a new one and for editing. Precedent: the plan form library's edition form.
import { Button, Drawer, Form, Input, Select } from 'antd';
import { COUNTY_OPTIONS } from './rule-change-counties';
import { Choose, searchBox } from '../../ui/Choose';
import { useOptions } from '../api';
import { Problem } from '../bits';
import { DayInput } from '../DayInput';
import { useSave } from '../useSave';

export interface ChangeValues { title: string; what: string; was: string | null; becomes: string | null; publisher: string; source_title: string; source_link: string | null; effective_on: string | null; effective_note: string | null; certainty: 'document' | 'excerpt'; review: 'rules' | 'clinical'; programs: string[]; plans: string[]; counties: string[] }
const need = (label: string) => [{ required: true, whitespace: true, message: `${label} is required.` }];

export function ChangeDrawer({ id, start, watchId, again, onClose, onSaved }: { id?: string; start: Partial<ChangeValues>; watchId?: string; /** It was confirmed, and an edit takes that back. */ again?: boolean; onClose: () => void; onSaved?: (id: string) => void }) {
  const { save, busy, problem } = useSave(); const [form] = Form.useForm<ChangeValues>(); const options = useOptions().data; const plans = options?.plans ?? []; const programs = options?.programs ?? [];
  const submit = async (v: ChangeValues) => { const done = await save<{ id?: string }>(id ? `/api/console/rule-changes/${id}` : '/api/console/rule-changes', id ? 'PUT' : 'POST', { ...v, ...(watchId ? { watch_id: watchId } : {}) }, 'Change saved'); if (done) { onClose(); if (done.id) onSaved?.(done.id); } };
  return (
    <Drawer open size={640} className="ss-form-drawer" title={id ? 'Edit change' : 'Add a change'} onClose={onClose} footer={<div className="ss-drawer-footer"><Button onClick={onClose}>Cancel</Button><Button data-saves type="primary" loading={busy} onClick={() => form.submit()}>Save change</Button></div>}>
      <Problem error={problem} />{again && <p className="pc-quiet">After an edit it has to be confirmed again.</p>}
      <Form form={form} layout="vertical" initialValues={{ certainty: 'excerpt', review: 'rules', programs: [], plans: [], counties: [], ...start }} onFinish={(v) => void submit(v)}>
        <Form.Item name="title" label="Title" rules={need('Title')}><Input maxLength={200} /></Form.Item>
        <Form.Item name="what" label="What changes" rules={need('What changes')}><Input.TextArea rows={3} maxLength={2000} /></Form.Item>
        <div className="pc-two"><Form.Item name="was" label="Before"><Input.TextArea rows={2} maxLength={1000} /></Form.Item><Form.Item name="becomes" label="After"><Input.TextArea rows={2} maxLength={1000} /></Form.Item></div>
        <div className="pc-two"><Form.Item name="effective_on" label="Takes effect"><DayInput /></Form.Item><Form.Item name="effective_note" label="Note on the date"><Input maxLength={500} /></Form.Item></div>
        <div className="pc-two"><Form.Item name="publisher" label="Publisher" rules={need('Publisher')}><Input maxLength={120} /></Form.Item><Form.Item name="source_title" label="Source" rules={need('Source')}><Input maxLength={300} /></Form.Item></div>
        <Form.Item name="source_link" label="Link" rules={[{ type: 'url', message: 'Enter a web address.' }]}><Input maxLength={600} inputMode="url" /></Form.Item>
        <Form.Item name="certainty" label="How sure" rules={need('How sure')}><Choose options={[{ value: 'document', label: 'Read in the document' }, { value: 'excerpt', label: 'Read only in an excerpt' }]} /></Form.Item>
        <Form.Item name="review" label="Review"><Choose options={[{ value: 'rules', label: 'Rules' }, { value: 'clinical', label: 'Clinical content' }]} /></Form.Item>
        <Form.Item name="programs" label="Programs" extra="Empty means all"><Select mode="multiple" showSearch={searchBox(programs.length)} options={programs} placeholder="All programs" /></Form.Item>
        <Form.Item name="plans" label="Health plans" extra="Empty means all"><Select mode="multiple" showSearch={searchBox(plans.length)} options={plans} placeholder="All health plans" /></Form.Item>
        <Form.Item name="counties" label="Counties" extra="Empty means all"><Select mode="multiple" showSearch={searchBox(COUNTY_OPTIONS.length)} options={COUNTY_OPTIONS} placeholder="All counties" /></Form.Item>
      </Form>
    </Drawer>
  );
}
