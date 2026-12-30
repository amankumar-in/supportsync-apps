// Packets: the forms and consents given together, in order, and when they are assigned by themselves. Precedent: Phreesia's intake packets.
import { App, Button, Checkbox, Drawer, Form, Input, InputNumber, Select } from 'antd';
import { useState } from 'react';
import { useQuery } from '@tanstack/react-query';
import { useForms } from '../../consents/data';
import { api } from '../../../lib/api';
import { useMeta } from '../../../lib/meta';
import { listRecords } from '../../../lib/records';
import { DataTable } from '../../../platform/DataTable';
import { Icon } from '../../../ui/Icon';
import { Nothing, Status } from '../../../ui/Page';
import { errorText, useClinical, type FormRow } from '../api';
import { Loadable } from '../shared';
import { usePackets, type Packet } from './Assign';
import '../../../styles/clinical.css';

type Item = Packet['items'][number];

/** The packets, as a tab of Forms (`builder/FormLibraryPage.tsx`), which holds the button for a new one. It was a page of its own until 2026-12-26. */
export function Packets({ adding, onAdded, onNew }: { adding: boolean; onAdded: () => void; /** The first packet is started from the middle of the empty list. */ onNew?: () => void }) {
  const { can } = useMeta();
  const q = usePackets();
  const [chosen, setOpen] = useState<Packet | null>(null); const open = adding ? 'new' as const : chosen; const close = () => { setOpen(null); onAdded(); };
  const build = can('forms.build');
  const when = (p: Packet) => [p.triggers?.case_opened ? 'When a case opens' : '', p.triggers?.every_days ? `Every ${p.triggers.every_days} days` : '', p.schedule?.points?.length ? `At ${p.schedule.points.map((x) => x.label).join(', ')}` : ''].filter(Boolean).join(' · ') || 'By hand';
  return (
    <>
      <Loadable query={q}>
        {(d) => d.packets.length === 0 ? <Nothing title="No packets" action={onNew && <Button type="primary" onClick={onNew}>New packet</Button>}>A packet gives several forms and consents together, in order.</Nothing> : <DataTable<Packet> opens={build ? { run: (p) => setOpen(p) } : null} rowKey="id" dataSource={d.packets} pagination={false} locale={{ emptyText: 'No packets' }} cards={['Status', 'Assigned']}
          columns={[
            { title: 'Packet', key: 'name', render: (_, p) => <b>{p.name}</b> },
            { title: 'Forms and consents', key: 'items', render: (_, p) => p.names.join(', ') },
            { title: 'Assigned', key: 'when', render: (_, p) => when(p) },
            { title: 'Status', key: 'status', render: (_, p) => <Status tone={p.status === 'active' ? 'good' : 'none'}>{p.status === 'active' ? 'Active' : 'Retired'}</Status> },
          ]} />}
      </Loadable>
      {open !== null && <PacketForm packet={open === 'new' ? null : open} onDone={() => { close(); void q.refetch(); }} onClose={close} />}
    </>
  );
}

function PacketForm({ packet, onDone, onClose }: { packet: Packet | null; onDone: () => void; onClose: () => void }) {
  const { message, modal } = App.useApp();
  const [form] = Form.useForm();
  const [items, setItems] = useState<Item[]>(packet?.items ?? []);
  const [points, setPoints] = useState(packet?.schedule?.points ?? []);
  const [busy, setBusy] = useState(false);
  const forms = useClinical<{ forms: FormRow[] }>(['forms', 'startable'], '/forms?status=published');
  const consents = useForms();
  const programs = useQuery({ queryKey: ['records', 'program', 'all'], queryFn: () => listRecords('program', { pageSize: 100 }) });
  const names = new Map<string, string>([...(forms.data?.forms ?? []).map((f) => [f.id, f.name] as const), ...(consents.data?.forms ?? []).map((c) => [c.key, c.name] as const)]);
  const has = new Set(items.map((i) => i.form_id ?? i.consent_key));
  const add = (value: string) => { const [kind, id] = value.split(':'); setItems([...items, kind === 'form' ? { kind: 'form', form_id: id, required: true } : { kind: 'consent', consent_key: id, required: true }]); };
  const move = (i: number, by: number) => { const next = [...items]; const [x] = next.splice(i, 1); next.splice(i + by, 0, x!); setItems(next); };
  const save = async (v: { name: string; description?: string; program_id?: string; due_days?: number; reminder_days?: number; case_opened?: boolean; every_days?: number }, status: 'active' | 'retired' = (packet?.status as 'active' | 'retired') ?? 'active') => {
    setBusy(true);
    try {
      await api('/api/actions/save_form_packet', { json: { ...(packet ? { id: packet.id } : {}), name: v.name, description: v.description ?? null, items, program_id: v.program_id ?? null, due_days: v.due_days ?? null, reminder_days: v.reminder_days ?? null, triggers: { case_opened: Boolean(v.case_opened), every_days: v.every_days ?? null }, schedule: points.length ? { points } : null, status } });
      void message.success(status === 'retired' ? 'Packet retired' : 'Packet saved'); onDone();
    } catch (e) { void message.error(errorText(e)); }
    finally { setBusy(false); }
  };
  const footer = (
    <div className="cl-foot">
        {packet && <Button className="cl-foot-left" onClick={() => { if (packet.status === 'retired') { void save(form.getFieldsValue(true), 'active'); return; } modal.confirm({ title: 'Retire packet?', content: 'It is no longer assigned. What was already assigned stays.', okText: 'Retire', okButtonProps: { danger: true }, onOk: () => save(form.getFieldsValue(true), 'retired') }); }}>{packet.status === 'retired' ? 'Reactivate' : 'Retire'}</Button>}
        <Button onClick={onClose}>Cancel</Button><Button type="primary" loading={busy} disabled={!items.length} onClick={() => form.submit()}>Save packet</Button>
    </div>
  );
  return (
    <Drawer title={packet ? 'Edit packet' : 'New packet'} open onClose={onClose} size={640} destroyOnHidden className="ss-form-drawer" footer={footer}>
    <Form form={form} layout="vertical" requiredMark={false} onFinish={(v) => void save(v)}
      initialValues={{ name: packet?.name, description: packet?.description ?? undefined, program_id: packet?.program_id ?? undefined, due_days: packet?.due_days ?? undefined, reminder_days: packet?.reminder_days ?? undefined, case_opened: packet?.triggers?.case_opened, every_days: packet?.triggers?.every_days ?? undefined }}>
      <Form.Item name="name" label="Packet name" rules={[{ required: true, message: 'Packet name is required.' }]}><Input maxLength={200} /></Form.Item>
      <Form.Item name="description" label="Description"><Input.TextArea autoSize={{ minRows: 2, maxRows: 4 }} maxLength={2000} /></Form.Item>
      <Form.Item label="Forms and consents" required>
        <ol className="cl-packet">
          {items.map((item, i) => (
            <li key={item.form_id ?? item.consent_key}>
              <span>{names.get(item.form_id ?? item.consent_key ?? '') ?? '…'}</span>
              <Checkbox checked={item.required} onChange={(e) => setItems(items.map((x, j) => (j === i ? { ...x, required: e.target.checked } : x)))}>Required</Checkbox>
              <Button type="text" icon={<Icon name="up" />} aria-label="Move up" disabled={i === 0} onClick={() => move(i, -1)} />
              <Button type="text" icon={<Icon name="down" />} aria-label="Move down" disabled={i === items.length - 1} onClick={() => move(i, 1)} />
              <Button type="text" icon={<Icon name="trash" />} aria-label="Remove" onClick={() => setItems(items.filter((_, j) => j !== i))} />
            </li>
          ))}
        </ol>
        <Select aria-label="Add a form or consent" placeholder="Add a form or consent" value={null} showSearch={{ optionFilterProp: 'label' }} onChange={(v: string | null) => { if (v) add(v); }}
          options={[{ label: 'Forms', options: (forms.data?.forms ?? []).filter((f) => f.status === 'published' && f.category !== 'note_template' && !has.has(f.id)).map((f) => ({ value: `form:${f.id}`, label: f.name })) }, { label: 'Consents', options: (consents.data?.forms ?? []).filter((c) => c.active && !has.has(c.key)).map((c) => ({ value: `consent:${c.key}`, label: c.name })) }]} />
      </Form.Item>
      <Form.Item name="program_id" label="Program"><Select allowClear placeholder="All programs" options={(programs.data?.records ?? []).map((p) => ({ value: p.id, label: String(p.name) }))} /></Form.Item>
      <h3 className="clb-subhead">When it is assigned</h3>
      <div className="clb-days">
        <Form.Item name="due_days" label="Due after (days)"><InputNumber min={0} max={365} className="cl-days" placeholder="None" /></Form.Item>
        <Form.Item name="reminder_days" label="Remind every (days)"><InputNumber min={1} max={90} className="cl-days" placeholder="None" /></Form.Item>
      </div>
      <Form.Item name="case_opened" valuePropName="checked"><Checkbox>Assign when a case opens</Checkbox></Form.Item>
      <Form.Item name="every_days" label="Assign again every (days)"><InputNumber min={7} max={730} className="cl-days" placeholder="Never" /></Form.Item>
      <Form.Item label="Repeat at these months">
        {points.map((p, i) => (
          <div key={i} className="cl-pair">
            <Input aria-label={`Time point ${i + 1} name`} value={p.label} maxLength={60} onChange={(e) => setPoints(points.map((x, j) => (j === i ? { ...x, label: e.target.value } : x)))} />
            <InputNumber aria-label={`Time point ${i + 1} months`} min={0} max={120} suffix="months" value={p.months} onChange={(months) => setPoints(points.map((x, j) => (j === i ? { ...x, months: months ?? 0 } : x)))} />
            <Button type="text" icon={<Icon name="trash" />} aria-label="Remove time point" onClick={() => setPoints(points.filter((_, j) => j !== i))} />
          </div>
        ))}
        <Button className="cl-flush" type="link" icon={<Icon name="plus" />} onClick={() => setPoints([...points, { label: points.length ? `${points.at(-1)!.months + 3} months` : 'Intake', months: points.length ? points.at(-1)!.months + 3 : 0 }])}>Add time point</Button>
      </Form.Item>
    </Form>
    </Drawer>
  );
}
