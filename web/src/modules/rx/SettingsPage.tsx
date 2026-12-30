// Prescribing in Admin: the vendor contract and business associate agreement that must be on record before anything can be
// prescribed, the monitoring database, the agency's age limit for a weight, and what is not connected or not confirmed.
import { useQuery } from '@tanstack/react-query';
import { App, Button, Form, Input, InputNumber, Skeleton } from 'antd';
import { useState } from 'react';
import { Link } from 'react-router';
import { useMeta } from '../../lib/meta';
import { DateInput } from '../../platform/FieldInput';
import { Head, MoreActions, Nothing, Notice, Page, Section, Status } from '../../ui/Page';
import { act, problem } from './types';
import '../../styles/rx.css';

interface Data { settings: Record<string, unknown> & { on: boolean }; problem: string | null; network: { connected: boolean }; can_edit: boolean }
const KEYS = ['vendor_name', 'vendor_certification', 'contract_signed_on', 'contract_ends_on', 'contract_reference', 'baa_signed_on', 'baa_ends_on', 'baa_reference', 'weight_days', 'pdmp_name', 'pdmp_url'];

const OUTSIDE = ['Electronic sending and cancellation', 'Pharmacy renewal and change messages', 'Pharmacy directory', 'Drug database and interaction checks', 'Formulary, copay, and prior authorization', 'Medication history from pharmacies'];

export function SettingsPage() {
  const { refresh } = useMeta(); const { message, modal } = App.useApp(); const [form] = Form.useForm(); const [busy, setBusy] = useState(false); const [failed, setFailed] = useState<string | null>(null);
  const q = useQuery({ queryKey: ['rx', 'settings'], queryFn: () => act<Data>('get_prescribing_settings') });
  if (q.error && !q.data) return <Page cards parts className="is-setup"><Head title="Prescribing" /><Nothing title="The settings could not be loaded" action={<Button onClick={() => void q.refetch()}>Try again</Button>}>{problem(q.error)}</Nothing></Page>;
  if (!q.data) return <Page cards parts className="is-setup"><Skeleton active /></Page>;
  const d = q.data; const s = d.settings;
  const save = async (on: boolean, done: string) => {
    const values = form.getFieldsValue(true) as Record<string, unknown>; setBusy(true); setFailed(null);
    const input = Object.fromEntries(KEYS.map((k) => [k, values[k] === undefined || values[k] === '' ? null : values[k]]));
    try { await act('save_prescribing_settings', { ...input, on }); await refresh(); await q.refetch(); void message.success(done); } catch (e) { setFailed(problem(e)); } finally { setBusy(false); }
  };
  const off = () => modal.confirm({ title: 'Turn off prescribing?', content: 'No one can prepare or approve prescriptions. Records stay on file.', okText: 'Turn off', onOk: () => save(false, 'Prescribing is off') });
  return (
    <Page cards parts className="is-setup">
      <Head title="Prescribing" tab="Prescribing" status={<Status tone={s.on && !d.problem ? 'good' : 'none'}>{s.on && !d.problem ? 'On' : 'Off'}</Status>}
        actions={!d.can_edit ? undefined : s.on ? <MoreActions items={[{ key: 'off', label: 'Turn off prescribing', danger: true, onClick: off }]} /> : <Button loading={busy} onClick={() => void save(true, 'Prescribing is on')}>Turn on prescribing</Button>}
        save={d.can_edit && <Button type="primary" loading={busy} onClick={() => void save(s.on, 'Settings saved')}>Save</Button>} />
      <Notice of={[failed && { tone: 'bad', title: failed }, !failed && s.on && d.problem && { tone: 'bad', title: 'Prescribing is stopped.', why: d.problem }, !failed && !s.on && { tone: 'info', title: 'To turn on prescribing, record the signed vendor contract and the business associate agreement.' },
        { tone: 'info', title: d.network.connected ? '3 rules to check' : '6 services are not connected, and 3 rules are still to check', details: <div className="rx-open">
          {!d.network.connected && <><b>Not in the app yet</b><p>Until these are connected, staff do them by phone, fax or on paper.</p><ul className="rx-plain l-list">{OUTSIDE.map((x) => <li key={x}>{x}</li>)}</ul></>}
          <b>{s.on ? 'Still to check' : 'Check before you turn it on'}</b><ul className="rx-plain l-list"><li>Controlled substances: the audit or certification that 21 CFR 1311 asks for is not confirmed.</li><li>Ask your counsel whether state law requires electronic sending or a security prescription form.</li><li>Ask your counsel when state law requires a monitoring database check before a prescription.</li></ul>
        </div> }]} />
        <Form form={form} layout="vertical" initialValues={s} disabled={!d.can_edit}>
          <Section title="Vendor contract"><div className="rxd-two">
            <Form.Item name="vendor_name" required label="Vendor"><Input maxLength={160} /></Form.Item><Form.Item name="vendor_certification" required label="Vendor certification"><Input maxLength={300} /></Form.Item>
            <Form.Item name="contract_signed_on" required label="Contract signed"><DateInput /></Form.Item><Form.Item name="contract_ends_on" label="Contract ends"><DateInput /></Form.Item>
          </div><Form.Item name="contract_reference" label="Contract location"><Input maxLength={300} /></Form.Item></Section>
          <Section title="Business associate agreement"><div className="rxd-two">
            <Form.Item name="baa_signed_on" required label="Agreement signed"><DateInput /></Form.Item><Form.Item name="baa_ends_on" label="Agreement ends"><DateInput /></Form.Item>
          </div><Form.Item name="baa_reference" label="Agreement location"><Input maxLength={300} /></Form.Item></Section>
          <Section title="Prescribing rules"><div className="rxd-two">
            <Form.Item name="pdmp_name" label="Monitoring database name"><Input maxLength={80} placeholder="For example, CURES" /></Form.Item><Form.Item name="pdmp_url" label="Monitoring database address"><Input maxLength={300} /></Form.Item>
            <Form.Item name="weight_days" label="Weight expires after"><InputNumber min={1} max={365} suffix="days" className="ss-full" /></Form.Item>
          </div></Section>
        </Form>
      <Section title="Related"><ul className="rx-plain l-list"><li><Link to="/prescriptions?view=access">Controlled substance access</Link></li><li><Link to="/prescriptions/pharmacies">Pharmacies</Link></li></ul></Section>
    </Page>
  );
}
