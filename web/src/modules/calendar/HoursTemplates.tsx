// Saved weeks of working hours: make one, change it, apply it to many people at once.
import { DeleteOutlined, PlusOutlined } from '@ant-design/icons';
import { App, Button, Checkbox, Empty, Form, Input, InputNumber, List, Modal, Space, Typography } from 'antd';
import { useState } from 'react';
import { act } from '../cards/data';
import { cal, errorText, useCalContext } from './api';
import { BlockLimits } from './BlockLimits';
import { hoursSummary } from './settings/common';
import { DayPicker, HoursEditor, hoursProblem, StaffSelect } from './shared';
import type { Day } from './time';
import type { AvailabilityResult, WeekHours } from './types';

type Template = NonNullable<AvailabilityResult['templates']>[number];
const WEEK: WeekHours = Object.fromEntries(['mon', 'tue', 'wed', 'thu', 'fri'].map((d) => [d, [{ start: '09:00', end: '17:00' }]]));

export function HoursTemplates({ templates, onClose, onChanged }: { templates: Template[]; onClose: () => void; onChanged: () => void }) {
  const { format } = useCalContext();
  const { message, modal } = App.useApp();
  const [editing, setEditing] = useState<Template | 'new' | null>(null);
  const [applying, setApplying] = useState<Template | null>(null);
  if (editing) return <EditTemplate template={editing === 'new' ? null : editing} onClose={() => setEditing(null)} onSaved={() => { setEditing(null); onChanged(); }} />;
  if (applying) return <ApplyTemplate template={applying} onClose={() => setApplying(null)} onApplied={() => { onChanged(); onClose(); }} />;
  const remove = (t: Template) => modal.confirm({ title: `Delete ${t.name}?`, content: 'People keep the hours they already have.', okText: 'Delete', okButtonProps: { danger: true }, onOk: async () => { try { await act('delete_hours_template', { id: t.id }); onChanged(); } catch (e) { void message.error(errorText(e)); } } });
  return (
    <Modal open title="Working hours templates" width={640} onCancel={onClose} destroyOnHidden footer={<Button icon={<PlusOutlined />} onClick={() => setEditing('new')}>New template</Button>}>
      {!templates.length ? <Empty description="No templates" /> : (
        <List dataSource={templates} rowKey="id" renderItem={(t) => (
          <List.Item actions={[<Button key="a" type="primary" size="small" onClick={() => setApplying(t)}>Apply</Button>, <Button key="e" size="small" onClick={() => setEditing(t)}>Edit</Button>, <Button key="d" size="small" type="text" danger icon={<DeleteOutlined />} aria-label={`Delete ${t.name}`} onClick={() => remove(t)} />]}>
            <List.Item.Meta title={t.name} description={hoursSummary(t.hours, format)} />
          </List.Item>
        )} />
      )}
    </Modal>
  );
}

function EditTemplate({ template, onClose, onSaved }: { template: Template | null; onClose: () => void; onSaved: () => void }) {
  const { boot, format } = useCalContext();
  const { message } = App.useApp();
  const [name, setName] = useState(template?.name ?? '');
  const [hours, setHours] = useState<WeekHours>(template?.hours ?? WEEK);
  const [perDay, setPerDay] = useState<number | null>(template?.max_per_day ?? null);
  const [perWeek, setPerWeek] = useState<number | null>(template?.max_per_week ?? null);
  const [tried, setTried] = useState(false);
  const [busy, setBusy] = useState(false);
  const problem = hoursProblem(hours);
  const save = async () => {
    setTried(true);
    if (!name.trim() || problem) return;
    setBusy(true);
    try { await act('save_hours_template', { ...(template ? { id: template.id } : {}), name: name.trim(), hours, max_per_day: perDay, max_per_week: perWeek }); void message.success('Template saved'); onSaved(); }
    catch (e) { void message.error(errorText(e)); } finally { setBusy(false); }
  };
  return (
    <Modal open title={template ? 'Edit template' : 'New template'} width={880} okText="Save" okButtonProps={{ loading: busy }} onCancel={onClose} onOk={() => void save()} destroyOnHidden>
      <Form layout="vertical" requiredMark={false}>
        <Form.Item label="Name" htmlFor="tpl-name" validateStatus={tried && !name.trim() ? 'error' : undefined} help={tried && !name.trim() ? 'Name is required.' : undefined}><Input id="tpl-name" value={name} maxLength={80} onChange={(e) => setName(e.target.value)} /></Form.Item>
        <Space size={16} wrap>
          <Form.Item label="Maximum per day" htmlFor="tpl-day"><InputNumber id="tpl-day" min={1} max={50} placeholder="No limit" value={perDay} onChange={setPerDay} /></Form.Item>
          <Form.Item label="Maximum per week" htmlFor="tpl-week"><InputNumber id="tpl-week" min={1} max={200} placeholder="No limit" value={perWeek} onChange={setPerWeek} /></Form.Item>
        </Space>
      </Form>
      <HoursEditor value={hours} onChange={setHours} format={format} weekStart={boot?.settings.week_start ?? 0} extra={(block, change) => <BlockLimits block={block} onChange={change} />} />
      {problem && <Typography.Text type="danger">{problem}</Typography.Text>}
    </Modal>
  );
}

function ApplyTemplate({ template, onClose, onApplied }: { template: Template; onClose: () => void; onApplied: () => void }) {
  const { format } = useCalContext();
  const { message } = App.useApp();
  const [staff, setStaff] = useState<string[]>([]);
  const [from, setFrom] = useState<Day | null>(null);
  const [replace, setReplace] = useState(true);
  const [busy, setBusy] = useState(false);
  const apply = async () => {
    setBusy(true);
    try { await cal('/api/calendar/availability/apply-template', { json: { template_id: template.id, staff_ids: staff, effective_from: from, replace } }); void message.success(`Applied to ${staff.length} ${staff.length === 1 ? 'person' : 'people'}`); onApplied(); }
    catch (e) { void message.error(errorText(e)); } finally { setBusy(false); }
  };
  return (
    <Modal open title={`Apply ${template.name}`} okText="Apply" okButtonProps={{ disabled: !staff.length, loading: busy }} onCancel={onClose} onOk={() => void apply()} destroyOnHidden>
      <Typography.Paragraph type="secondary">{hoursSummary(template.hours, format)}</Typography.Paragraph>
      <Form layout="vertical">
        <Form.Item label="Staff" htmlFor="apply-staff"><StaffSelect id="apply-staff" multiple value={staff} onChange={(v: never) => setStaff(v)} placeholder="Select staff" /></Form.Item>
        <Form.Item label="Starts" htmlFor="apply-from"><DayPicker id="apply-from" ariaLabel="Starts" allowClear placeholder="Now" value={from} onChange={setFrom} /></Form.Item>
        <Checkbox checked={replace} onChange={(e) => setReplace(e.target.checked)}>Replace the hours they have now</Checkbox>
      </Form>
    </Modal>
  );
}
