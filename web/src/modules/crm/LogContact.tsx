// Logs a call, email, visit or any other contact with a lead or partner: how it went, and when to try again. The next step becomes a task.
import { useQuery } from '@tanstack/react-query';
import { App, Button, Drawer, Form, Input, InputNumber, Select } from 'antd';
import { useEffect, useState } from 'react';
import { ApiError, api } from '../../lib/api';
import { formatPhone } from '../../lib/format';
import { useMeta } from '../../lib/meta';
import { listRecords, useInvalidateRecords, useRecord } from '../../lib/records';
import type { RecordRow } from '../../lib/types';
import { DateInput } from '../../platform/FieldInput';
import { Choose, searchBox } from '../../ui/Choose';
import { Facts, Notice } from '../../ui/Page';

const TYPES = [{ value: 'call', label: 'Call' }, { value: 'email', label: 'Email' }, { value: 'sms', label: 'Text' }, { value: 'meeting', label: 'Meeting' }, { value: 'visit', label: 'Visit' }, { value: 'presentation', label: 'Presentation' }, { value: 'letter', label: 'Letter' }];
const WAYS = ['call', 'email', 'sms', 'letter']; const IN_PERSON = ['meeting', 'visit', 'presentation'];
/** Which results make sense for which way; the rest of the list stays out of the choice. */
const RESULTS: Record<string, string[]> = { call: ['reached', 'reached_helper', 'left_message', 'no_answer', 'wrong_number', 'declined', 'booked'], email: ['reached', 'declined', 'booked'], sms: ['reached', 'declined', 'booked'], letter: ['reached', 'declined', 'booked'], meeting: ['reached', 'booked', 'declined'], visit: ['reached', 'reached_helper', 'not_home', 'declined', 'booked'], presentation: ['reached', 'booked'] };
interface Values { type: string; direction?: string; outcome?: string; minutes?: number | null; occurredAt?: string; subject?: string; body?: string; next_on?: string | null; also?: string[] }

/** The records around this one that the same entry can stand on. */
function useAround(object: string, record: RecordRow | undefined) {
  const { can, object: getObject } = useMeta();
  return useQuery({
    queryKey: ['crm-around', object, record?.id], enabled: Boolean(record), queryFn: async () => {
      const found: Array<{ object: string; id: string; name: string }> = []; const labels = record!._labels ?? {}; const org = object === 'organization' ? record!.id : (record!.organization_id as string | null); const contact = object === 'contact' ? record!.id : (record!.contact_id as string | null);
      if (org && object !== 'organization') found.push({ object: 'organization', id: org, name: labels.organization_id ?? 'Organization' });
      for (const kind of ['contact', 'opportunity'] as const) if (org && can(`${kind}.view`)) for (const r of (await listRecords(kind, { filters: [{ field: 'organization_id', op: 'eq', value: org }], pageSize: 50 })).records) if (r.id !== record!.id) found.push({ object: kind, id: r.id, name: String(r._name ?? '') });
      if (contact && object !== 'contact' && !found.some((f) => f.id === contact)) found.push({ object: 'contact', id: contact, name: labels.contact_id ?? 'Contact' });
      return found.map((f) => ({ ...f, kind: getObject(f.object)?.label ?? '' }));
    },
  });
}

export function LogContact({ object, id, dialed, onClose }: { object: string; id: string; /** The number was dialed a moment ago: the call starts now. */ dialed?: boolean; onClose: (saved: boolean) => void }) {
  const { picklist, option } = useMeta(); const { message, modal } = App.useApp(); const invalidate = useInvalidateRecords(); const [form] = Form.useForm<Values>(); const [busy, setBusy] = useState(false); const [problem, setProblem] = useState<{ text: string; hold: boolean } | null>(null); const [dirty, setDirty] = useState(false);
  const [begun] = useState(() => new Date().toISOString()); const { data: record } = useRecord(object, id); const around = useAround(object, record); const type = Form.useWatch('type', form) ?? 'call';
  const outcomes = (picklist('outreach_outcome')?.options ?? []).filter((o) => o.active !== false && (RESULTS[type]?.includes(o.counts_as ?? o.value) ?? true));
  useEffect(() => { const now = form.getFieldValue('outcome'); if (now && !outcomes.some((o) => o.value === now)) form.setFieldValue('outcome', undefined); }, [type, form]);
  const close = () => (dirty ? modal.confirm({ title: 'Discard this entry?', content: 'It has not been saved.', okText: 'Discard entry', onOk: () => onClose(false) }) : onClose(false));
  const save = async (hold = false) => {
    let v: Values; try { v = await form.validateFields(); } catch { return; }
    setBusy(true); setProblem(null);
    try {
      await api(`/api/o/${object}/${id}/activity`, { json: { type: v.type, subject: v.subject?.trim() || null, body: v.body?.trim() || null, ...(v.occurredAt ? { occurredAt: v.occurredAt } : {}), meta: { outcome: v.outcome, minutes: v.minutes ?? undefined, ...(WAYS.includes(v.type) ? { direction: v.direction } : {}) }, next_on: v.next_on ?? null, also: (v.also ?? []).map((x) => { const hit = around.data!.find((r) => r.id === x)!; return { object: hit.object, id: x }; }), ...(hold ? { hold: true } : {}) } });
      message.success(hold ? 'Contact logged. The privacy officer reviews the text.' : 'Contact logged'); invalidate(); onClose(true);
    } catch (e) {
      const fields = e instanceof ApiError ? e.fields : []; const known = fields.filter((f) => ['outcome', 'direction', 'minutes', 'next_on'].includes(f.path));
      if (known.length) form.setFields(known.map((f) => ({ name: f.path as keyof Values, errors: [f.message] }))); else setProblem({ text: e instanceof Error ? e.message : 'The contact could not be saved.', hold: fields.some((f) => f.path === 'body') });
    } finally { setBusy(false); }
  };
  const text = (k: string) => (typeof record?.[k] === 'string' && record[k] ? String(record[k]) : null); const phone = text('phone') ?? text('mobile');
  const facts: Array<[string, React.ReactNode] | null> = [phone ? ['Phone', <a key="p" href={`tel:${phone}`}>{formatPhone(phone)}</a>] : null, text('email') ? ['Email', text('email')] : null, text('language') ? ['Language', option('language', record!.language)?.label ?? text('language')] : null, text('best_time') ? ['Best time', text('best_time')] : null, text('contact_instructions') ? ['Instructions', text('contact_instructions')] : null];
  const people = around.data ?? [];
  return (
    <Drawer open title="Log contact" size={640} onClose={close} destroyOnHidden footer={<div className="ss-drawer-footer"><Button onClick={close}>Cancel</Button><Button type="primary" loading={busy} onClick={() => void save()}>Log contact</Button></div>}>
      <Notice of={[problem && { tone: 'bad', title: problem.text, action: problem.hold && <Button size="small" onClick={() => void save(true)}>Ask privacy officer</Button> }, Boolean(record?.do_not_contact) && { tone: 'bad', title: 'Do not contact' }]} />
      {facts.some(Boolean) && <Facts items={facts} />}
      <Form form={form} layout="vertical" className="ss-gap-top" initialValues={{ type: 'call', direction: 'out', ...(dialed ? { occurredAt: begun } : {}) }} onValuesChange={() => setDirty(true)}>
        <Form.Item name="type" label="Type" required><Select showSearch={false} options={TYPES} /></Form.Item>
        {WAYS.includes(type) && <Form.Item name="direction" label="Direction" required><Choose label="Direction" options={[{ value: 'out', label: 'Outgoing' }, { value: 'in', label: 'Incoming' }]} /></Form.Item>}
        <Form.Item name="outcome" label="Outcome" rules={[{ required: true, message: 'Outcome is required.' }]}><Select placeholder="Select" showSearch={searchBox(outcomes.length)} options={outcomes.map((o) => ({ value: o.value, label: o.label }))} /></Form.Item>
        <div className="crm-two">
          <Form.Item name="occurredAt" label="Date and time"><DateInput max="today" showTime placeholder="Now" /></Form.Item>
          {(type === 'call' || IN_PERSON.includes(type)) && <Form.Item name="minutes" label="Minutes"><InputNumber className="ss-full" min={0} max={600} precision={0} /></Form.Item>}
        </div>
        <Form.Item name="subject" label="Subject"><Input maxLength={300} /></Form.Item>
        <Form.Item name="body" label="Notes" extra={object === 'lead' ? undefined : 'Leave out member details'}><Input.TextArea autoSize={{ minRows: 3, maxRows: 12 }} maxLength={50000} /></Form.Item>
        {people.length > 0 && <Form.Item name="also" label="Also show on"><Select mode="multiple" placeholder="Select" showSearch={searchBox(people.length)} options={people.map((r) => ({ value: r.id, label: `${r.name}, ${r.kind.toLowerCase()}` }))} /></Form.Item>}
        <Form.Item name="next_on" label="Next follow-up"><DateInput /></Form.Item>
      </Form>
    </Drawer>
  );
}
