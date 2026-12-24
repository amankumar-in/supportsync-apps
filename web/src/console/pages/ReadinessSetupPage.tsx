// What every agency's readiness is measured against: each plan's forms, the statewide parts, the checklist and the questions.
import { Button, Checkbox, Col, Drawer, Form, Input, Modal, Row, Select, Space, Switch, Tabs, Typography } from 'antd';
import { useState } from 'react';
import type { Question } from '../../onboarding/types';
import { formatDate } from '../../lib/format';
import { DataTable } from '../../platform/DataTable';
import { useConsole } from '../api';
import { PageHead, Problem, QueryState } from '../bits';
import { useSave } from '../useSave';
import { Page, Status as Tag } from '../../ui/Page';
import { Icon } from '../../ui/Icon';
import { Added } from './AddedRegistry';

interface KnownForm { id: string; title: string; mapped: boolean; confirmedBy: string | null }
interface Research { key: string; planId: string; program: string; status: 'not_researched' | 'partial' | 'complete'; forms: KnownForm[]; note?: string | null }
interface Item { id: string; area: string; item: string; owner: 'agency' | 'supportsync' | 'both'; evidence: string }
interface Setup { statewide: Record<string, { label: string; built: boolean; by: string | null; at: string | null; note: string | null }>; research: Research[]; checklist: Item[]; questions: Question[]; sections: string[]; types: Question['type'][]; plans: Array<{ id: string; name: string; shortName: string }>; programs: Array<{ key: string; name: string }> }

const RESEARCH = { not_researched: 'Not researched', partial: 'In progress', complete: 'Complete' };
const TYPES: Record<Question['type'], string> = { text: 'Text', list: 'List', yes_no: 'Yes or no', yes_no_unsure: 'Yes, no or not sure', per_plan: 'One answer per health plan', file: 'Documents', number: 'Number', table: 'Table' };
const OWNERS = [{ value: 'agency', label: 'Agency' }, { value: 'supportsync', label: 'SupportSync' }, { value: 'both', label: 'Both' }];

export function ReadinessSetupPage() {
  const query = useConsole<Setup>(['readiness-setup'], '/api/console/readiness/setup');
  return (
    <Page>
      <PageHead title="Readiness setup" />
      <QueryState query={query}>
        {(d) => <Tabs items={[
          { key: 'forms', label: 'Health plan forms', children: <Forms d={d} /> }, { key: 'statewide', label: 'Statewide parts', children: <Statewide d={d} /> },
          { key: 'checklist', label: 'Go-live checklist', children: <Checklist key={JSON.stringify(d.checklist)} initial={d.checklist} /> }, { key: 'questions', label: 'Questionnaire', children: <Questions d={d} /> }, { key: 'added', label: 'Added plans and programs', children: <Added /> },
        ]} />}
      </QueryState>
    </Page>
  );
}

function Forms({ d }: { d: Setup }) {
  const [program, setProgram] = useState(d.programs[0]!.key);
  const [open, setOpen] = useState<Research | null>(null);
  const rows = d.plans.map((p) => d.research.find((r) => r.planId === p.id && r.program === program) ?? { key: `${p.id}|${program}`, planId: p.id, program, status: 'not_researched' as const, forms: [] });
  const plan = (id: string) => d.plans.find((p) => p.id === id)!;
  return (
    <>
      <Select className="pc-filter ss-gap-bottom" value={program} onChange={setProgram} aria-label="Program" options={d.programs.map((p) => ({ value: p.key, label: p.name }))} />
      <DataTable<Research> rowKey="key" size="middle" pagination={false} dataSource={rows} opens={{ run: setOpen }} columns={[
        { title: 'Health plan', render: (_, r) => plan(r.planId).name }, { title: 'Form research', render: (_, r) => <Tag tone={r.status === 'complete' ? 'good' : r.status === 'partial' ? 'info' : 'none'}>{RESEARCH[r.status]}</Tag> },
        { title: 'Forms mapped', render: (_, r) => (r.forms.length ? `${r.forms.filter((f) => f.mapped).length} of ${r.forms.length}` : '') }, { title: 'Forms confirmed', render: (_, r) => (r.forms.length ? `${r.forms.filter((f) => f.confirmedBy).length} of ${r.forms.length}` : '') },
      ]} />
      {open && <ResearchDrawer key={open.key} value={open} title={`${plan(open.planId).shortName} · ${d.programs.find((p) => p.key === open.program)!.name}`} onClose={() => setOpen(null)} />}
    </>
  );
}

function ResearchDrawer({ value, title, onClose }: { value: Research; title: string; onClose: () => void }) {
  const [form] = Form.useForm();
  const { save, busy, problem } = useSave();
  const submit = async (v: Record<string, unknown>) => { if (await save('/api/console/readiness/research', 'PUT', { planId: value.planId, program: value.program, status: v.status, note: v.note || null, reason: v.reason || null, forms: ((v.forms as Array<Record<string, unknown>> | undefined) ?? []).map((f) => ({ id: f.id, title: f.title, mapped: f.mapped === true, confirmed: f.confirmed === true })) }, 'Forms saved')) onClose(); };
  return (
    <Drawer open size={680} title={title} onClose={onClose} extra={<Button type="primary" loading={busy} onClick={() => form.submit()}>Save</Button>}>
      <Problem error={problem} />
      <Form form={form} layout="vertical" onFinish={(v) => void submit(v)} initialValues={{ status: value.status, note: value.note ?? '', forms: value.forms.map((f) => ({ ...f, confirmed: Boolean(f.confirmedBy) })) }}>
        <Form.Item name="status" label="Form research" required><Select options={Object.entries(RESEARCH).map(([v, label]) => ({ value: v, label }))} /></Form.Item>
        <Form.List name="forms">
          {(fields, { add, remove }) => (
            <>
              {fields.map((f) => (
                <Row key={f.key} gutter={8}>
                  <Col xs={24} md={6}><Form.Item name={[f.name, 'id']} rules={[{ required: true, message: 'Form ID is required.' }]}><Input placeholder="Form ID" aria-label="Form ID" maxLength={60} /></Form.Item></Col>
                  <Col xs={24} md={9}><Form.Item name={[f.name, 'title']} rules={[{ required: true, message: 'Title is required.' }]}><Input placeholder="Title" aria-label="Title" maxLength={200} /></Form.Item></Col>
                  <Col xs={10} md={4}><Form.Item name={[f.name, 'mapped']} valuePropName="checked"><Checkbox>Mapped</Checkbox></Form.Item></Col>
                  <Col xs={10} md={4}><Form.Item name={[f.name, 'confirmed']} valuePropName="checked"><Checkbox>I confirm</Checkbox></Form.Item></Col>
                  <Col xs={4} md={1}><Button type="text" size="small" icon={<Icon name="trash" />} aria-label="Remove form" onClick={() => remove(f.name)} /></Col>
                </Row>
              ))}
              <Button className="ss-gap-bottom" icon={<Icon name="plus" />} onClick={() => add({ mapped: false, confirmed: false })}>Add form</Button>
            </>
          )}
        </Form.List>
        <Form.Item name="note" label="Note"><Input.TextArea maxLength={2000} autoSize={{ minRows: 2 }} /></Form.Item>
        <Form.Item name="reason" label="Reason for the change"><Input maxLength={1000} /></Form.Item>
      </Form>
    </Drawer>
  );
}

function Statewide({ d }: { d: Setup }) {
  const { save, busy, problem } = useSave();
  return (
    <>
      <Problem error={problem} />
      <DataTable rowKey="key" size="middle" pagination={false} opens={null} dataSource={Object.entries(d.statewide).map(([key, v]) => ({ key, ...v }))} columns={[
        { title: 'Part', dataIndex: 'label' }, { title: 'Built', width: 100, render: (_, r) => <Switch checked={r.built} disabled={busy} aria-label={`${r.label} built`} onChange={(built) => void save(`/api/console/readiness/statewide/${r.key}`, 'PUT', { built }, 'Saved')} /> },
        { title: 'Recorded by', responsive: ['md'], render: (_, r) => (r.by ? `${r.by}, ${formatDate(r.at)}` : '') },
      ]} />
    </>
  );
}

function Checklist({ initial }: { initial: Item[] }) {
  const [items, setItems] = useState(initial);
  const [open, setOpen] = useState<number | 'new' | null>(null);
  const { save, busy, problem } = useSave();
  const [form] = Form.useForm();
  const value = typeof open === 'number' ? items[open] : null;
  const dirty = items !== initial;
  return (
    <>
      <Space className="ss-gap-bottom"><Button icon={<Icon name="plus" />} onClick={() => setOpen('new')}>Add item</Button><Button type="primary" disabled={!dirty} loading={busy} onClick={() => void save('/api/console/readiness/checklist', 'PUT', { items }, 'Checklist saved')}>Save checklist</Button></Space>
      <Problem error={problem} />
      <DataTable<Item> rowKey="id" size="middle" pagination={false} dataSource={items} opens={{ run: (r) => setOpen(items.indexOf(r)) }} columns={[
        { title: 'ID', dataIndex: 'id', width: 80 }, { title: 'Area', dataIndex: 'area', width: 150, responsive: ['md'] }, { title: 'Item', dataIndex: 'item' }, { title: 'Owner', width: 130, render: (_, r) => OWNERS.find((o) => o.value === r.owner)?.label }, { title: 'Evidence', dataIndex: 'evidence', responsive: ['lg'] },
      ]} />
      <Modal open={open !== null} title={value ? value.id : 'Add item'} okText="Done" onCancel={() => setOpen(null)} onOk={() => form.submit()} destroyOnHidden footer={(footer) => <Space>{value && <Button danger onClick={() => { setItems(items.filter((i) => i !== value)); setOpen(null); }}>Remove</Button>}{footer}</Space>}>
        <Form form={form} layout="vertical" preserve={false} initialValues={value ?? { owner: 'agency' }} onFinish={(v: Item) => { setItems(value ? items.map((i) => (i === value ? { ...value, ...v } : i)) : [...items, v]); setOpen(null); }}>
          {!value && <Form.Item name="id" label="ID" rules={[{ required: true, message: 'ID is required.' }, { validator: (_, v) => (items.some((i) => i.id === v) ? Promise.reject(new Error('This ID is already used.')) : Promise.resolve()) }]}><Input maxLength={20} /></Form.Item>}
          <Form.Item name="area" label="Area" rules={[{ required: true, message: 'Area is required.' }]}><Input maxLength={60} /></Form.Item>
          <Form.Item name="item" label="Item" rules={[{ required: true, message: 'Item is required.' }]}><Input.TextArea maxLength={400} autoSize={{ minRows: 2 }} /></Form.Item>
          <Form.Item name="owner" label="Owner" required><Select options={OWNERS} /></Form.Item>
          <Form.Item name="evidence" label="Evidence" rules={[{ required: true, message: 'Evidence is required.' }]}><Input maxLength={200} /></Form.Item>
        </Form>
      </Modal>
    </>
  );
}

function Questions({ d }: { d: Setup }) {
  const [open, setOpen] = useState<Question | 'new' | null>(null);
  return (
    <>
      <Button className="ss-gap-bottom" icon={<Icon name="plus" />} onClick={() => setOpen('new')}>Add question</Button>
      <DataTable<Question> rowKey="id" size="middle" pagination={false} dataSource={d.questions} opens={{ run: setOpen }} columns={[
        { title: 'Section', dataIndex: 'section', width: 140 }, { title: 'Question', dataIndex: 'text' }, { title: 'Answer', width: 190, responsive: ['lg'], render: (_, q) => TYPES[q.type] },
        { title: 'Required', width: 100, responsive: ['md'], render: (_, q) => (q.required ? 'Yes' : 'No') }, { title: 'Needed before go-live', width: 180, responsive: ['md'], render: (_, q) => (q.blocksGoLive ? 'Yes' : 'No') },
      ]} />
      {open && <QuestionDrawer key={open === 'new' ? 'new' : open.id} value={open === 'new' ? null : open} d={d} onClose={() => setOpen(null)} />}
    </>
  );
}

function QuestionDrawer({ value, d, onClose }: { value: Question | null; d: Setup; onClose: () => void }) {
  const [form] = Form.useForm();
  const [removing, setRemoving] = useState(false);
  const [reason, setReason] = useState('');
  const { save, busy, problem } = useSave();
  const standard = value?.standard === true;
  const type = Form.useWatch('type', form) as string | undefined;
  const submit = async (v: Record<string, unknown>) => { const body = standard ? { text: v.text, why: v.why ?? '' } : { ...v, why: v.why ?? '', required: v.required === true, blocksGoLive: v.blocksGoLive === true }; if (await save(value ? `/api/console/readiness/questions/${value.id}` : '/api/console/readiness/questions', value ? 'PUT' : 'POST', body, 'Question saved')) onClose(); };
  return (
    <Drawer open size={560} title={value ? `Question ${value.id}` : 'Add question'} onClose={onClose} extra={<Space>{value && !standard && <Button danger onClick={() => setRemoving(true)}>Remove</Button>}<Button type="primary" loading={busy} onClick={() => form.submit()}>Save</Button></Space>}>
      <Problem error={problem} />
      <Form form={form} layout="vertical" onFinish={(v) => void submit(v)} initialValues={value ? { ...value, options: value.options?.map((o) => o.label) ?? [] } : { section: d.sections[0], type: 'text', required: true, blocksGoLive: false }}>
        <Form.Item name="text" label="Question" rules={[{ required: true, whitespace: true, message: 'Question is required.' }]}><Input.TextArea maxLength={400} autoSize={{ minRows: 2 }} /></Form.Item>
        <Form.Item name="why" label="Reason for asking"><Input.TextArea maxLength={400} autoSize={{ minRows: 2 }} /></Form.Item>
        {!standard && <>
          <Form.Item name="section" label="Section" required><Select options={d.sections.map((s) => ({ value: s, label: s }))} /></Form.Item>
          <Form.Item name="type" label="Answer" required><Select options={d.types.filter((t) => t !== 'table').map((t) => ({ value: t, label: TYPES[t] }))} /></Form.Item>
          {type === 'list' && <Form.Item name="options" label="Choices" rules={[{ required: true, message: 'Choices are required.' }]}><Select mode="tags" /></Form.Item>}
          <Space><Form.Item name="required" valuePropName="checked" noStyle><Checkbox>Required</Checkbox></Form.Item><Form.Item name="blocksGoLive" valuePropName="checked" noStyle><Checkbox>Needed before go-live</Checkbox></Form.Item></Space>
        </>}
        {standard && <Typography.Text type="secondary">{value!.section} · {TYPES[value!.type]}</Typography.Text>}
      </Form>
      <Modal open={removing} title="Remove question" okText="Remove" okButtonProps={{ danger: true, disabled: !reason.trim() }} onCancel={() => setRemoving(false)} onOk={async () => { if (await save(`/api/console/readiness/questions/${value!.id}`, 'DELETE', { reason }, 'Question removed')) onClose(); }}>
        <label htmlFor="pc-remove-reason">Reason</label><Input id="pc-remove-reason" value={reason} maxLength={500} onChange={(e) => setReason(e.target.value)} />
      </Modal>
    </Drawer>
  );
}
