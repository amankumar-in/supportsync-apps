// Every kind of box of the app in every place it can stand, for e2e/boxes.mjs. It is served by the development server only; the build does not take it.
// "Saved" is what would reach the server: window.saved gets every value that is sent off.
import '@fontsource-variable/hanken-grotesk';
import 'antd/dist/reset.css';
import '../src/styles/tokens.css';
import '../src/styles/app.css';
import { QueryClient, QueryClientProvider } from '@tanstack/react-query';
import { Button, Form, Input, InputNumber, Modal, Select, Table } from 'antd';
import dayjs from 'dayjs';
import { useState } from 'react';
import { createRoot } from 'react-dom/client';
import { BrowserRouter } from 'react-router';
import { DateInput, TimeInput } from '../src/platform/FieldInput';
import { DatePicker } from '../src/platform/pickers';
import { DayPicker } from '../src/modules/calendar/shared';
import { Typed } from '../src/platform/Typed';

declare global { interface Window { saved: unknown[]; show: (place: string, kind: string, start?: unknown) => void } }
type BoxProps = { id?: string; value?: unknown; onChange?: (v: unknown) => void };
const Range = ({ value, onChange }: BoxProps) => {
  const pair = (value as [string, string] | null) ?? null;
  return <DatePicker.RangePicker aria-label="box" format={['MMM D, YYYY', 'MM/DD/YYYY', 'MMDDYYYY']} value={pair ? [dayjs(pair[0]), dayjs(pair[1])] : null} onChange={(d) => onChange?.(d?.[0] && d[1] ? [d[0].format('YYYY-MM-DD'), d[1].format('YYYY-MM-DD')] : null)} />;
};
function Box({ kind, ...p }: BoxProps & { kind: string }) {
  const num = p as { value?: number; onChange?: (v: unknown) => void; id?: string };
  switch (kind) {
    case 'whole': return <InputNumber {...num} aria-label="box" min={0} precision={0} />;
    case 'decimal': return <InputNumber {...num} aria-label="box" min={0} precision={1} />;
    case 'amount': return <InputNumber {...num} aria-label="box" prefix="$" min={0} precision={2} />;
    case 'left': return <InputNumber {...num} aria-label="box" prefix="$" min={0.01} max={20} precision={2} />;
    case 'weekday': return <DayPicker ariaLabel="box" min="2026-12-01" value={(p.value as string) ?? null} onChange={p.onChange} />;
    case 'choice': return <Select {...(p as object)} aria-label="box" allowClear showSearch={{ optionFilterProp: 'label' }} value={(p.value as string) ?? null} onChange={(v: string) => p.onChange?.(v)} options={[{ value: 'a', label: 'Alpha' }, { value: 'b', label: 'Beta' }]} />;
    case 'percent': return <InputNumber {...num} aria-label="box" min={0} max={100} suffix="%" />;
    case 'date': return <DateInput {...(p as object)} aria-label="box" max="today" value={p.value as string} onChange={p.onChange} />;
    case 'datetime': return <DateInput {...(p as object)} aria-label="box" showTime max="today" value={p.value as string} onChange={p.onChange} />;
    case 'time': return <TimeInput {...(p as object)} value={p.value as string} onChange={p.onChange as never} />;
    case 'range': return <Range {...p} />;
    default: return <Typed {...(p as object)} kind={kind} aria-label="box" value={p.value as string} onChange={p.onChange} />;
  }
}
const save = (v: unknown) => window.saved.push(v === undefined ? null : v);

type PlaceProps = { kind: string; start?: unknown };
function InForm({ kind, start }: PlaceProps) {
  return <Form initialValues={{ v: start }} layout="vertical" onFinish={(v: { v: unknown }) => save(v.v)}><Form.Item name="v" label="Value"><Box kind={kind} /></Form.Item><Input aria-label="next" /><Button type="primary" htmlType="submit" id="save">Save</Button></Form>;
}
// A form that shows something worked out from the box, as a payment or a charge does: it is drawn again at every key.
function Watched({ kind, start }: PlaceProps) {
  const [form] = Form.useForm<{ v: unknown }>(); const now = Form.useWatch('v', form);
  return <Form form={form} initialValues={{ v: start }} layout="vertical" onFinish={(v) => save(v.v)}><Form.Item name="v" label="Value"><Box kind={kind} /></Form.Item><p>{JSON.stringify(now ?? null)}</p><Input aria-label="next" /><Button type="primary" htmlType="submit" id="save">Save</Button></Form>;
}
function Outside({ kind, start }: PlaceProps) {
  const [v, setV] = useState<unknown>(start ?? null);
  return <div><Box kind={kind} value={v} onChange={setV} /><Input aria-label="next" /><Button type="primary" id="save" onClick={() => save(v)}>Save</Button></div>;
}
function Row({ kind, start }: PlaceProps) {
  const [v, setV] = useState<unknown>(start ?? null);
  return <div><Table rowKey="id" pagination={false} dataSource={[{ id: 1 }]} columns={[{ title: 'Value', key: 'v', render: () => <Box kind={kind} value={v} onChange={setV} /> }]} /><Input aria-label="next" /><Button type="primary" id="save" onClick={() => save(v)}>Save</Button></div>;
}
function Self({ kind, start }: PlaceProps) {
  const [v, setV] = useState<unknown>(start ?? null);
  return <div data-saves-itself><Box kind={kind} value={v} onChange={(n) => { setV(n); save(n); }} /><Input aria-label="next" /></div>;
}
function Dialog({ kind, start }: PlaceProps) {
  const [form] = Form.useForm<{ v: unknown }>();
  return <Modal open title="Dialog" okText="Save" okButtonProps={{ id: 'save' }} transitionName="" maskTransitionName="" onOk={() => void form.validateFields().then((v) => save(v.v), () => undefined)}><Form form={form} initialValues={{ v: start }} layout="vertical"><Form.Item name="v" label="Value"><Box kind={kind} /></Form.Item><Input aria-label="next" /></Form></Modal>;
}
const PLACES: Record<string, (p: PlaceProps) => React.ReactNode> = { form: InForm, watched: Watched, outside: Outside, row: Row, self: Self, dialog: Dialog };
function Page() {
  const [at, setAt] = useState<{ place: string; kind: string; start?: unknown; n: number } | null>(null);
  window.show = (place, kind, start) => { window.saved = []; setAt((was) => ({ place, kind, start, n: (was?.n ?? 0) + 1 })); };
  const Place = at ? PLACES[at.place]! : null;
  return <><h1>Elsewhere</h1>{at && Place && <div key={at.n} data-n={at.n}><Place kind={at.kind} start={at.start} /></div>}</>;
}
createRoot(document.getElementById('root')!).render(<QueryClientProvider client={new QueryClient()}><BrowserRouter><Page /></BrowserRouter></QueryClientProvider>);
