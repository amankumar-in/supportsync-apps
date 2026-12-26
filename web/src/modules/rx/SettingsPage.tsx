// Prescribing in Admin: the vendor contract and business associate agreement that must be on record before anything can be
// prescribed, the monitoring database, the agency's age limit for a weight, and what is not connected or not confirmed.
import { useQuery } from '@tanstack/react-query';
import { App, Button, Form, Input, InputNumber, Skeleton } from 'antd';
import { useState } from 'react';
import { Link } from 'react-router';
import { useMeta } from '../../lib/meta';
import { DateInput } from '../../platform/FieldInput';
import { Columns, Head, Nothing, Notice, Page, Section, Side, Status } from '../../ui/Page';
import { act, problem } from './types';
import '../../styles/rx.css';

interface Data { settings: Record<string, unknown> & { on: boolean }; problem: string | null; network: { connected: boolean }; can_edit: boolean }
const KEYS = ['vendor_name', 'vendor_certification', 'contract_signed_on', 'contract_ends_on', 'contract_reference', 'baa_signed_on', 'baa_ends_on', 'baa_reference', 'weight_days', 'pdmp_name', 'pdmp_url'];

export function SettingsPage() {
  const { refresh } = useMeta(); const { message, modal } = App.useApp(); const [form] = Form.useForm(); const [busy, setBusy] = useState(false); const [failed, setFailed] = useState<string | null>(null);
  const q = useQuery({ queryKey: ['rx', 'settings'], queryFn: () => act<Data>('get_prescribing_settings') });
  if (q.error && !q.data) return <Page><Head title="Prescribing" /><Nothing title="The settings could not be loaded" action={<Button onClick={() => void q.refetch()}>Try again</Button>}>{problem(q.error)}</Nothing></Page>;
  if (!q.data) return <Page><Skeleton active /></Page>;
  const d = q.data; const s = d.settings;
  const save = async (on: boolean, done: string) => {
    const values = form.getFieldsValue(true) as Record<string, unknown>; setBusy(true); setFailed(null);
    const input = Object.fromEntries(KEYS.map((k) => [k, values[k] === undefined || values[k] === '' ? null : values[k]]));
    try { await act('save_prescribing_settings', { ...input, on }); await refresh(); await q.refetch(); void message.success(done); } catch (e) { setFailed(problem(e)); } finally { setBusy(false); }
  };
  const off = () => modal.confirm({ title: 'Turn off prescribing?', content: 'No one can prepare or approve prescriptions. Records stay on file.', okText: 'Turn off', onOk: () => save(false, 'Prescribing is off') });
  return (
    <Page>
      <Head title="Prescribing" tab="Prescribing" status={<Status tone={s.on && !d.problem ? 'good' : 'none'}>{s.on && !d.problem ? 'On' : 'Off'}</Status>}
        actions={d.can_edit ? <>{s.on ? <Button onClick={off}>Turn off</Button> : <Button data-saves onClick={() => void save(false, 'Settings saved')} loading={busy}>Save</Button>}<Button type="primary" loading={busy} onClick={() => void save(true, s.on ? 'Settings saved' : 'Prescribing is on')}>{s.on ? 'Save' : 'Turn on prescribing'}</Button></> : undefined} />
      <Notice of={[failed && { tone: 'bad', title: failed }, !failed && s.on && d.problem && { tone: 'bad', title: 'Prescribing is stopped.', why: d.problem }, !failed && !s.on && { tone: 'info', title: 'To turn on prescribing, record the signed vendor contract and the business associate agreement.' }]} />
      <Columns side={<>
        {!d.network.connected && <Side title="Not connected"><ul className="rx-plain l-list">{['Electronic sending and cancellation', 'Pharmacy renewal and change messages', 'Pharmacy directory', 'Drug database and interaction checks', 'Formulary, copay, and prior authorization', 'Medication history from pharmacies'].map((x) => <li key={x}>{x}</li>)}</ul></Side>}
        <Side title="Not confirmed"><ul className="rx-plain l-list"><li>Meeting 21 CFR 1311 for controlled substances. There is no third-party audit or certification.</li><li>Whether state law requires electronic sending or a security prescription form.</li><li>Whether state law requires a monitoring database check before a given prescription.</li></ul></Side>
        <Side title="Related"><ul className="rx-plain l-list"><li><Link to="/prescriptions?view=access">Controlled substance access</Link></li><li><Link to="/prescriptions/pharmacies">Pharmacies</Link></li></ul></Side>
      </>}>
        <Form form={form} layout="vertical" initialValues={s} disabled={!d.can_edit}>
          <Section title="Vendor contract"><div className="rxd-two">
            <Form.Item name="vendor_name" required label="Vendor"><Input maxLength={160} /></Form.Item><Form.Item name="vendor_certification" required label="Vendor certification"><Input maxLength={300} /></Form.Item>
            <Form.Item name="contract_signed_on" required label="Contract signed"><DateInput /></Form.Item><Form.Item name="contract_ends_on" label="Contract ends"><DateInput /></Form.Item>
          </div><Form.Item name="contract_reference" label="Contract location"><Input maxLength={300} /></Form.Item></Section>
          <Section title="Business associate agreement"><div className="rxd-two">
            <Form.Item name="baa_signed_on" required label="Agreement signed"><DateInput /></Form.Item><Form.Item name="baa_ends_on" label="Agreement ends"><DateInput /></Form.Item>
          </div><Form.Item name="baa_reference" label="Agreement location"><Input maxLength={300} /></Form.Item></Section>
          <Section title="Prescribing rules"><div className="rxd-two">
            <Form.Item name="pdmp_name" label="Monitoring database name"><Input maxLength={80} placeholder="CURES" /></Form.Item><Form.Item name="pdmp_url" label="Monitoring database address"><Input maxLength={300} /></Form.Item>
            <Form.Item name="weight_days" label="Weight expires after (days)"><InputNumber min={1} max={365} className="ss-full" /></Form.Item>
          </div></Section>
        </Form>
      </Columns>
    </Page>
  );
}
