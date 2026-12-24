// Everything the agency holds about one member, as files. Precedent: Epic's Export Record (45 CFR 170.315(b)(10)).
import { Button, Form, Input } from 'antd';
import { useState } from 'react';
import { useNavigate } from 'react-router';
import { act } from '../../lib/act';
import type { RecordRow } from '../../lib/types';
import { Icon } from '../../ui/Icon';
import { Ask } from '../programs/Ask';
import { SentToFields, sentTo } from './SentToFields';

export function ExportMember({ member }: { member: RecordRow }) {
  const [open, setOpen] = useState(false); const navigate = useNavigate();
  return (
    <>
      <Button icon={<Icon name="export" />} onClick={() => setOpen(true)}>Export health information</Button>
      {open && (
        <Ask title="Export health information" ok="Export" done="Export started" onClose={() => setOpen(false)} initial={{ where: 'agency' }} run={async (v) => { await act('export_member_record', { member_id: member.id, reason: v.reason, ...sentTo(v) }); void navigate('/admin/data-export'); }}>
          <Form.Item name="reason" label="Reason" rules={[{ required: true, whitespace: true, min: 5, message: 'Reason is required.' }]}><Input.TextArea rows={2} maxLength={500} /></Form.Item>
          <SentToFields />
        </Ask>
      )}
    </>
  );
}
