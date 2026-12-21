// The agency's own choices for transitions: when a follow-up contact is due, how long the owner has to acknowledge,
// and which follow-up tasks are made for each kind of transition. These are agency settings, not plan or state rules.
import { DeleteOutlined, PlusOutlined } from '@ant-design/icons';
import { Alert, App, Button, Collapse, Form, Input, InputNumber, Modal, Select, Skeleton, Tag, Typography } from 'antd';
import { useState } from 'react';
import { useMeta } from '../../../lib/meta';
import { cPatch, errorText, useClinical, useClinicalSettings, useRefreshClinical } from '../api';

interface TemplateTask { subject: string; dueDays: number; priority?: 'normal' | 'high' }
interface Template { defaults: Record<string, TemplateTask[]>; own: Record<string, TemplateTask[]>; ending: string[] }

function Editor({ settings, template, onClose }: { settings: { transitionFollowUpDays: number; transitionAckHours?: number }; template: Template; onClose: () => void }) {
  const { picklist } = useMeta();
  const { message } = App.useApp();
  const refresh = useRefreshClinical();
  const [days, setDays] = useState<number | null>(settings.transitionFollowUpDays);
  const [hours, setHours] = useState<number | null>(settings.transitionAckHours ?? 24);
  const [own, setOwn] = useState<Record<string, TemplateTask[]>>(template.own);
  const [busy, setBusy] = useState(false);
  const [problem, setProblem] = useState<string | null>(null);
  const kinds = (picklist('transition_type')?.options ?? []).filter((o) => o.active !== false);
  const rows = (kind: string) => own[kind] ?? template.defaults[kind] ?? [];
  const change = (kind: string, next: TemplateTask[]) => setOwn((all) => ({ ...all, [kind]: next }));
  const reset = (kind: string) => setOwn((all) => { const { [kind]: _gone, ...rest } = all; return rest; });
  const save = async () => {
    const bad = Object.entries(own).find(([, list]) => list.some((t) => t.subject.trim().length < 3));
    if (bad) { setProblem('Every task needs a few words that say what to do.'); return; }
    setBusy(true); setProblem(null);
    try {
      await cPatch('/settings', { transitionFollowUpDays: days ?? 7, transitionAckHours: hours ?? 24, transitionTasks: Object.fromEntries(Object.entries(own).filter(([, list]) => list.length).map(([k, list]) => [k, list.map((t) => ({ subject: t.subject.trim(), dueDays: t.dueDays, priority: t.priority ?? 'normal' }))])) });
      message.success('Saved. New transitions use these settings.'); refresh(); onClose();
    } catch (e) { setProblem(errorText(e)); }
    finally { setBusy(false); }
  };
  return (
    <Modal open onCancel={onClose} width={820} title="Transition settings" okText="Save" confirmLoading={busy} onOk={() => void save()} destroyOnHidden>
      <Typography.Paragraph type="secondary">These are your agency’s own choices. They are not deadlines set by the state or a plan, and they apply to transitions recorded from now on.</Typography.Paragraph>
      {problem && <Alert className="ss-gap-bottom" type="error" showIcon title={problem} />}
      <Form layout="vertical">
        <div className="clc-form-grid">
          <Form.Item label="A follow-up contact is due within (days)"><InputNumber className="ss-full" min={1} max={60} value={days} onChange={setDays} /></Form.Item>
          <Form.Item label="The owner acknowledges within (hours)" extra="After this it goes to the backup and the supervisors."><InputNumber className="ss-full" min={1} max={168} value={hours} onChange={setHours} /></Form.Item>
        </div>
      </Form>
      <Typography.Title level={5}>Follow-up tasks for each kind of transition</Typography.Title>
      <Typography.Paragraph type="secondary">Each task goes to the transition’s owner, and its backup watches it. Due dates count from the day the transition happened.</Typography.Paragraph>
      <Collapse
        size="small" accordion
        items={kinds.map((k) => ({
          key: k.value,
          label: <span>{k.label} <Typography.Text type="secondary">· {rows(k.value).length} {rows(k.value).length === 1 ? 'task' : 'tasks'}</Typography.Text> {own[k.value] ? <Tag variant="filled" color="blue">Your own</Tag> : <Tag variant="filled">Built in</Tag>}{template.ending.includes(k.value) && <Tag variant="filled" color="gold">May end ECM here</Tag>}</span>,
          children: (
            <div className="cl-stack">
              {rows(k.value).length === 0 && <Typography.Text type="secondary">No tasks of its own. A stay in a hospital or facility gets its tasks at discharge (the follow-up contact and the medication review).</Typography.Text>}
              {rows(k.value).map((t, i) => (
                <div key={i} className="clt-task">
                  <Input aria-label="What to do" value={t.subject} maxLength={200} onChange={(e) => change(k.value, rows(k.value).map((x, j) => (j === i ? { ...x, subject: e.target.value } : x)))} />
                  <InputNumber aria-label="Due after (days)" min={0} max={90} value={t.dueDays} suffix="days" onChange={(v) => change(k.value, rows(k.value).map((x, j) => (j === i ? { ...x, dueDays: v ?? 0 } : x)))} />
                  <Select aria-label="Priority" value={t.priority ?? 'normal'} onChange={(v) => change(k.value, rows(k.value).map((x, j) => (j === i ? { ...x, priority: v } : x)))} options={[{ value: 'normal', label: 'Normal' }, { value: 'high', label: 'High' }]} />
                  <Button type="text" danger icon={<DeleteOutlined />} aria-label="Remove this task" onClick={() => change(k.value, rows(k.value).filter((_, j) => j !== i))} />
                </div>
              ))}
              <div className="cl-row">
                <Button size="small" icon={<PlusOutlined />} disabled={rows(k.value).length >= 10} onClick={() => change(k.value, [...rows(k.value), { subject: '', dueDays: 3, priority: 'normal' }])}>Add a task</Button>
                {own[k.value] && <Button size="small" type="link" onClick={() => reset(k.value)}>Use the built-in list</Button>}
              </div>
            </div>
          ),
        }))}
      />
    </Modal>
  );
}

export function TransitionSettings({ open, onClose }: { open: boolean; onClose: () => void }) {
  const settings = useClinicalSettings();
  const template = useClinical<Template>(['transition-template'], open ? '/transitions/template' : null);
  if (!open) return null;
  if (!settings.data || !template.data) return <Modal open onCancel={onClose} footer={null} title="Transition settings"><Skeleton active paragraph={{ rows: 6 }} /></Modal>;
  return <Editor key={JSON.stringify(template.data.own)} settings={settings.data.settings as never} template={template.data} onClose={onClose} />;
}
