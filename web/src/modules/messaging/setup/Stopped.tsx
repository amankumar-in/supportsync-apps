// Who gets nothing from us any more, and whose messages go to spam.
import { useQuery } from '@tanstack/react-query';
import { App, Button, Form, Input, Modal } from 'antd';
import { useState } from 'react';
import { formatDateTime, formatPhone } from '../../../lib/format';
import { useMeta } from '../../../lib/meta';
import { DataTable } from '../../../platform/DataTable';
import { Choose } from '../../../ui/Choose';
import { Notice, Section } from '../../../ui/Page';
import { act } from '../../cards/data';
import { errorText, OPT_OUT_METHODS } from '../data';
import type { SettingsData } from './data';

interface Blocked { channel: 'sms' | 'email'; address: string; created_at: string; blocked_by: string | null }
const shown = (channel: string, address: string) => (channel === 'sms' ? formatPhone(address) : address);
const how = (o: SettingsData['optOuts'][number]) => (o.source === 'staff' ? `${OPT_OUT_METHODS[o.method ?? ''] ?? 'Told staff verbally'}${o.by_name ? `, recorded by ${o.by_name}` : ''}` : o.source === 'link' ? 'Link in an email' : `Replied ${o.keyword ?? 'STOP'}`);

function BlockDialog({ onClose, onDone }: { onClose: () => void; onDone: () => Promise<unknown> }) {
  const [form] = Form.useForm<{ channel: 'sms' | 'email'; address: string }>(); const { message } = App.useApp(); const [busy, setBusy] = useState(false); const [problem, setProblem] = useState<string | null>(null); const channel = Form.useWatch('channel', form) ?? 'sms'; const label = channel === 'sms' ? 'Phone number' : 'Email address';
  const save = async (v: { channel: string; address: string }) => { setBusy(true); setProblem(null); try { await act('block_sender', v); void message.success('Sender blocked'); await onDone(); onClose(); } catch (e) { setProblem(errorText(e)); } finally { setBusy(false); } };
  return (
    <Modal open title="Block a sender" okText="Block sender" confirmLoading={busy} onOk={() => form.submit()} onCancel={onClose} width={480} destroyOnHidden>
      <Notice of={[problem && { tone: 'bad', title: problem }]} />
      <Form form={form} layout="vertical" initialValues={{ channel: 'sms' }} onFinish={(v) => void save(v)}><Form.Item name="channel" label="Channel" required><Choose options={[{ value: 'sms', label: 'Text message' }, { value: 'email', label: 'Email' }]} /></Form.Item><Form.Item name="address" label={label} rules={[{ required: true, whitespace: true, message: `${label} is required.` }]}><Input maxLength={160} inputMode={channel === 'sms' ? 'tel' : 'email'} autoComplete="off" /></Form.Item></Form>
    </Modal>
  );
}
export function Stopped({ data }: { data: SettingsData }) {
  const { can } = useMeta(); const { message } = App.useApp(); const blocked = useQuery({ queryKey: ['messaging', 'blocked'], enabled: can('conversation.view'), queryFn: () => act<{ senders: Blocked[] }>('list_blocked_senders', {}) }); const [adding, setAdding] = useState(false); const edit = can('conversation.edit');
  const unblock = async (b: Blocked) => { try { await act('unblock_sender', { channel: b.channel, address: b.address }); void message.success('Sender unblocked'); await blocked.refetch(); } catch (e) { void message.error(errorText(e)); } };
  return (
    <>
      <Section title="Opted out" count={data.optOuts.length || undefined}>
        <DataTable className="pg-rows" opens={null} rowKey={(o) => `${o.channel}:${o.address}`} dataSource={data.optOuts} pagination={{ pageSize: 20, hideOnSinglePage: true }} scroll={{ x: 'max-content' }} locale={{ emptyText: 'No opt-outs' }} columns={[{ title: 'Number or address', dataIndex: 'address', render: (v: string, o) => <strong>{shown(o.channel, v)}</strong> }, { title: 'No more', dataIndex: 'channel', render: (v: string) => (v === 'sms' ? 'Texts' : 'Email') }, { title: 'How', render: (_, o) => how(o) }, { title: 'Since', dataIndex: 'opted_out_at', render: (v: string) => formatDateTime(v) }]} />
      </Section>
      <Section title="Blocked senders" count={blocked.data?.senders.length || undefined} extra={edit && <Button size="small" onClick={() => setAdding(true)}>Block a sender</Button>}>
        {blocked.error ? <p className="msg-late">Blocked senders could not load.</p> : <DataTable<Blocked> className="pg-rows" opens={null} rowKey={(b) => `${b.channel}:${b.address}`} loading={blocked.isLoading} dataSource={blocked.data?.senders ?? []} pagination={{ pageSize: 20, hideOnSinglePage: true }} scroll={{ x: 'max-content' }} locale={{ emptyText: 'No blocked senders' }} columns={[
          { title: 'Number or address', dataIndex: 'address', render: (v: string, b) => <strong>{shown(b.channel, v)}</strong> }, { title: 'Blocked by', dataIndex: 'blocked_by', render: (v: string | null) => v ?? 'Not recorded' }, { title: 'Since', dataIndex: 'created_at', render: (v: string) => formatDateTime(v) }, ...(edit ? [{ title: '', key: 'do', render: (_: unknown, b: Blocked) => <Button size="small" onClick={() => void unblock(b)}>Unblock</Button> }] : []),
        ]} />}
      </Section>
      {adding && <BlockDialog onClose={() => setAdding(false)} onDone={() => blocked.refetch()} />}
    </>
  );
}
