// The address of somebody who must not be found: it stands on no page. Whoever may see it says why, reads it in a window and closes the window; the look is in the
// audit trail. Precedent: Break-the-Glass in Epic.
import { useQueryClient } from '@tanstack/react-query';
import { App, Button, Form, Input, Modal } from 'antd';
import { useState } from 'react';
import { act } from '../../lib/act';
import type { RecordRow } from '../../lib/types';
import { useMeta } from '../../lib/meta';
import { Icon } from '../../ui/Icon';
import { Facts } from '../../ui/Page';
import { Ask } from '../programs/Ask';

const MAY = 'address.reveal';
interface Shown { address: string | null; no_fixed_address: boolean; notes: string[]; others: Array<{ name: string | null; address: string }> }
const Reason = () => <Form.Item name="reason" label="Why you need it" rules={[{ required: true, whitespace: true, message: 'Why you need it is required.' }]}><Input.TextArea rows={2} maxLength={500} showCount placeholder="Example: Home visit today at 2:00 PM" /></Form.Item>;

/** Asks why, then shows the address once. Nothing of it stays on the page behind. */
export function ShowAddress({ memberId, onClose }: { memberId: string; onClose: () => void }) {
  const [form] = Form.useForm<{ reason: string }>(); const { message } = App.useApp(); const [shown, setShown] = useState<Shown | null>(null); const [busy, setBusy] = useState(false);
  const show = async () => {
    const v = await form.validateFields().catch(() => null); if (!v) return; setBusy(true);
    try { setShown(await act<Shown>('show_confidential_address', { member_id: memberId, ...v })); } catch (e) { void message.error((e as Error).message); } finally { setBusy(false); }
  };
  return (
    <Modal open title="Confidential address" width={480} destroyOnHidden onCancel={onClose} okText={shown ? 'Close' : 'Show address'} cancelButtonProps={shown ? { hidden: true } : undefined} okButtonProps={{ loading: busy }} onOk={() => (shown ? onClose() : void show())}>
      {shown ? <Facts items={[['Address', shown.address ?? (shown.no_fixed_address ? 'No fixed address' : 'Not on file')], ...(shown.notes.length ? [['Finding the place', shown.notes.join(' ')] as [string, string]] : []), ...shown.others.map((o): [string, string] => [o.name ?? 'Another address', o.address])]} />
        : <Form form={form} layout="vertical"><p>The privacy officer can see that you opened it, and why.</p><Reason /></Form>}
    </Modal>
  );
}

export function ConfidentialAddressActions({ member }: { member: RecordRow }) {
  const { can } = useMeta(); const client = useQueryClient(); const [open, setOpen] = useState<'show' | 'change' | null>(null); const close = () => setOpen(null);
  if (member.confidential_address !== true || !can(MAY)) return null;
  return (
    <>
      <Button icon={<Icon name="lock" />} onClick={() => setOpen('show')}>Show confidential address</Button>
      <Button icon={<Icon name="edit" />} onClick={() => setOpen('change')}>Change confidential address</Button>
      {open === 'show' && <ShowAddress memberId={member.id} onClose={close} />}
      {open === 'change' && (
        <Ask title="Change confidential address" ok="Save address" done="Address saved" onClose={close} initial={{ state: 'CA' }} run={async (v) => { await act('change_confidential_address', { member_id: member.id, ...v }); await client.invalidateQueries(); }}>
          <Form.Item name="street" label="Street" rules={[{ required: true, whitespace: true, message: 'Street is required.' }]}><Input maxLength={200} autoComplete="off" /></Form.Item>
          <Form.Item name="unit" label="Apartment or unit"><Input maxLength={60} autoComplete="off" /></Form.Item>
          <Form.Item name="city" label="City" rules={[{ required: true, whitespace: true, message: 'City is required.' }]}><Input maxLength={80} autoComplete="off" /></Form.Item>
          <Form.Item name="state" label="State" rules={[{ required: true, len: 2, message: 'State: two letters.' }]}><Input maxLength={2} autoComplete="off" /></Form.Item>
          <Form.Item name="zip" label="ZIP code" rules={[{ required: true, pattern: /^\d{5}(-\d{4})?$/, message: 'ZIP code: five digits.' }]}><Input maxLength={10} inputMode="numeric" autoComplete="off" /></Form.Item>
          <Form.Item name="location_notes" label="Notes on finding the place"><Input.TextArea rows={2} maxLength={500} /></Form.Item>
          <Form.Item name="reason" label="Why it changes" rules={[{ required: true, whitespace: true, message: 'Why it changes is required.' }]}><Input maxLength={500} placeholder="Example: Moved to another shelter" /></Form.Item>
        </Ask>
      )}
    </>
  );
}
