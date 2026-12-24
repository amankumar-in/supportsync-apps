// A case that waits for a place: onto the program's waitlist with a priority, and off it with a reason (MEMB-152).
import { Button, Form, Input, InputNumber } from 'antd';
import { useState } from 'react';
import { act } from '../../lib/act';
import { useMeta } from '../../lib/meta';
import type { RecordRow } from '../../lib/types';
import { Ask } from '../programs/Ask';

export function Waitlist({ episode }: { episode: RecordRow }) {
  const { can } = useMeta(); const [open, setOpen] = useState(false); const on = Boolean(episode.waitlisted_on);
  if (!can('episode.edit') || !['referral', 'outreach'].includes(String(episode.stage ?? 'referral'))) return null;
  return <>
    <Button onClick={() => setOpen(true)}>{on ? 'Take off the waitlist' : 'Put on the waitlist'}</Button>
    {open && <Ask title={on ? 'Take off the waitlist' : 'Put on the waitlist'} ok={on ? 'Remove' : 'Put on the waitlist'} done={on ? 'Removed from the waitlist' : 'On the waitlist'} onClose={() => setOpen(false)} initial={{ priority: 50 }}
      run={(v) => act('set_episode_waitlist', { episode_id: episode.id, priority: on ? null : v.priority, reason: v.reason })}>
      {!on && <Form.Item name="priority" label="Priority" extra="1 to 100. Higher numbers go first." rules={[{ required: true, message: 'Priority is required.' }]}><InputNumber min={1} max={100} precision={0} className="ss-full" /></Form.Item>}
      <Form.Item name="reason" label="Reason" rules={[{ required: true, whitespace: true, message: 'Reason is required.' }]}><Input.TextArea maxLength={500} autoSize={{ minRows: 2, maxRows: 4 }} /></Form.Item>
    </Ask>}
  </>;
}
