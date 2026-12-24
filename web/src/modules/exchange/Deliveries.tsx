// Deliveries of plan files: those that need work across all files, and all of one file. A retry uses the same key, so nothing arrives twice.
// Precedent: the transmission log of the leading clearinghouses: state, tries, next try and an owner on every line.
import { App, Button, Dropdown, Form, Input } from 'antd';
import { useState } from 'react';
import { formatDateTime } from '../../lib/format';
import { DataTable } from '../../platform/DataTable';
import { UserInput } from '../../platform/FieldInput';
import { Choose } from '../../ui/Choose';
import { Icon } from '../../ui/Icon';
import { Nothing, Status, type Tone } from '../../ui/Page';
import { count, errorText, FormDialog, Loaded, required } from '../billing/shared';
import { act } from '../cards/data';
import { useExchangeRefresh, useSends } from './data';
import { FILE_ROUTES, Fingerprint, paths } from './shared';
import type { Options, Send } from './types';

const TONE: Record<Send['state'], Tone> = { sending: 'info', waiting: 'warn', unsure: 'warn', failed: 'bad', sent: 'good', simulated: 'none', lost: 'bad', cancelled: 'none' };
export const SendState = ({ send: s }: { send: Send }) => <Status tone={TONE[s.state]}>{s.state_label}</Status>;

/** What a person can do about a delivery that did not go through by itself. */
export function useSendSteps(options: Options) {
  const { message, modal } = App.useApp(); const refresh = useExchangeRefresh(); const [ask, setAsk] = useState<{ what: 'owner' | 'arrived'; send: Send } | null>(null); const s = ask?.send;
  const retry = (x: Send) => modal.confirm({ title: 'Send this file again?', okText: 'Send', content: `${x.number} to ${x.payer ?? 'the plan'}, ${x.destination ?? FILE_ROUTES[x.route]}.`, onOk: async () => { try { const r = await act<{ state: string; problem: string | null }>('retry_plan_file_send', { send_id: x.id }); if (r.state === 'sent') message.success('File sent'); else message.warning(r.problem ?? 'The file was not sent.'); } catch (e) { message.error(errorText(e)); } refresh(); } });
  const items = (x: Send) => (options.can.send ? [
    x.route === 'sftp' && ['waiting', 'failed', 'lost'].includes(x.state) && { key: 'retry', label: 'Send again', onClick: () => retry(x) },
    (x.state === 'unsure' || (x.state === 'sent' && options.can.manage)) && { key: 'arrived', label: x.state === 'sent' ? 'Report as not received' : 'Record whether it arrived', onClick: () => setAsk({ what: 'arrived', send: x }) },
    ['waiting', 'unsure', 'failed', 'lost'].includes(x.state) && { key: 'owner', label: 'Assign', onClick: () => setAsk({ what: 'owner', send: x }) },
  ].filter((i) => i !== false) : []);
  const dialogs = <>
    {ask?.what === 'owner' && s && <FormDialog<{ user_id: string }> title={`Assign the delivery of ${s.number}`} ok="Assign" initial={{ user_id: s.owner_id ?? undefined }} onClose={() => setAsk(null)} onSave={async (v) => { const r = await act<{ owner: string }>('assign_plan_file_send', { send_id: s.id, user_id: v.user_id }); message.success(`Assigned to ${r.owner}`); refresh(); }}>
      <Form.Item name="user_id" label="Owner" rules={[required('Owner')]}><UserInput /></Form.Item>
    </FormDialog>}
    {ask?.what === 'arrived' && s && <FormDialog<{ arrived: string; note: string }> title={s.state === 'sent' ? `${s.number} was not received` : `Did ${s.number} arrive?`} ok="Record" initial={s.state === 'sent' ? { arrived: 'no' } : {}} onClose={() => setAsk(null)} onSave={async (v) => { await act('settle_plan_file_send', { send_id: s.id, arrived: v.arrived === 'yes', note: v.note }); message.success('Recorded'); refresh(); }}>
      {s.state !== 'sent' && <Form.Item name="arrived" label="The plan has the file" rules={[required('The plan has the file')]}><Choose options={[{ value: 'yes', label: 'Yes' }, { value: 'no', label: 'No' }]} /></Form.Item>}
      {s.state === 'sent' && <Form.Item name="arrived" hidden><Input /></Form.Item>}
      <Form.Item name="note" label="Confirmed by" extra="Who at the plan, how and when." rules={[required('Confirmed by'), { min: 5, message: 'Enter at least 5 characters.' }]}><Input.TextArea autoSize={{ minRows: 2 }} maxLength={500} /></Form.Item>
    </FormDialog>}
  </>;
  return { items, dialogs };
}
export const SendMenu = ({ items, name }: { items: Array<{ key: string; label: string; onClick: () => void }>; name: string }) => (items.length ? <Dropdown trigger={['click']} menu={{ items }}><Button size="small" type="text" icon={<Icon name="more" />} aria-label={`Actions for ${name}`} onClick={(e) => e.stopPropagation()} /></Dropdown> : null);

export function DeliveryList({ options }: { options: Options }) {
  const query = useSends({ open: true }); const steps = useSendSteps(options);
  return <Loaded query={query} title="Could not load deliveries">{({ sends }) => <>
    <DataTable<Send> rowKey="id" dataSource={sends} scroll={{ x: 'max-content' }} opens={{ to: (s) => paths.file(s.file_id) }} pagination={{ pageSize: 50, hideOnSinglePage: true, showSizeChanger: false }} cards={['Status', 'Health plan', 'Problem', 'Owner']} locale={{ emptyText: <Nothing title="No deliveries need attention" /> }}
      columns={[
        { title: 'File', key: 'f', render: (_, s) => <><b>{s.kind}</b><span className="bl-under">{s.number}</span></> }, { title: 'Health plan', key: 'p', render: (_, s) => s.payer },
        { title: 'Status', key: 's', render: (_, s) => <><SendState send={s} />{s.next_try_at && <span className="bl-under">Next try {formatDateTime(s.next_try_at)}</span>}</> },
        { title: 'Problem', key: 'e', render: (_, s) => <span className="bl-needs">{s.problem}</span> }, { title: 'Tries', key: 't', align: 'right', render: (_, s) => s.tries }, { title: 'Owner', key: 'o', render: (_, s) => s.owner ?? 'Unassigned' },
        { title: <span className="ss-sr-only">Actions</span>, key: 'x', render: (_, s) => <SendMenu items={steps.items(s)} name={s.number} /> },
      ]} />
    {steps.dialogs}
  </>}</Loaded>;
}

/** The deliveries of one file, in its side column. */
export function FileSends({ fileId, options }: { fileId: string; options: Options }) {
  const query = useSends({ file_id: fileId }); const steps = useSendSteps(options);
  return <Loaded query={query} rows={2} title="Could not load deliveries">{({ sends, approvals }) => <>
    {!sends.length && !approvals.length && <p className="ss-quiet">None</p>}
    <ul className="exch-lines">
      {sends.map((s) => <li key={s.id}><span className="bl-row"><SendState send={s} /><SendMenu items={steps.items(s)} name={FILE_ROUTES[s.route]} /></span><span>{s.destination ?? FILE_ROUTES[s.route]}{s.by_hand ? ', manually' : ''}{s.encrypted ? ', encrypted' : ''}</span>
        <span className="ss-quiet">{[s.sent_at && formatDateTime(s.sent_at), s.by, s.reference && `Confirmation ${s.reference}`, s.tries > 1 && count(s.tries, 'try', 'tries'), s.next_try_at && `next try ${formatDateTime(s.next_try_at)}`].filter(Boolean).join(', ')}</span>
        {s.problem && s.state !== 'sent' && <span className="bl-attention">{s.problem}</span>}<span className="ss-quiet">Delivery key <Fingerprint value={s.key} /></span></li>)}
      {approvals.map((a) => <li key={a.at}><span>{FILE_ROUTES[a.route]} approved</span><span className="ss-quiet">{a.by_name}, {formatDateTime(a.at)}: {a.reason}</span></li>)}
    </ul>
    {steps.dialogs}
  </>}</Loaded>;
}
