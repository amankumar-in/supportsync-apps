// A closed case stays as it was closed. What arrives late, or corrects it, stands beside it with its reason and the person who added it.
import { Button, Form, Input } from 'antd';
import { useState } from 'react';
import { Link } from 'react-router';
import { formatDateTime } from '../../../lib/format';
import { useMeta } from '../../../lib/meta';
import { LookupInput } from '../../../platform/FieldInput';
import { Rows } from '../../../ui/Cards';
import { Nothing, Panel } from '../../../ui/Page';
import { act } from '../../cards/data';
import { Ask } from '../Ask';
import { need } from '../FormPanel';
import type { Amendment } from './data';

export function Amendments({ episodeId, memberId, rows }: { episodeId: string; memberId: string; rows: Amendment[] }) {
  const { can } = useMeta(); const [open, setOpen] = useState(false);
  return (
    <Panel title="Amendments" count={rows.length} extra={can('episode.edit') && <Button type="link" onClick={() => setOpen(true)}>Add amendment</Button>}>
      {rows.length === 0 ? <Nothing title="Nothing was added after the case was closed." /> : <Rows items={rows.map((a) => ({ key: a.id, day: a.at.slice(0, 10), past: true, title: a.text, note: `${a.reason}. ${a.by}, ${formatDateTime(a.at)}`, actions: a.document_id ? <Link to={`/documents?doc=${a.document_id}`}>{a.document ?? 'Document'}</Link> : undefined }))} />}
      {open && (
        <Ask wide title="Add amendment" ok="Add amendment" done="Amendment added" onClose={() => setOpen(false)} run={(v) => act('amend_closed_episode', { episode_id: episodeId, text: v.text, reason: v.reason, document_id: v.document_id ?? null })}>
          <p className="pr-lead">The closed case itself does not change and is not reopened.</p>
          <Form.Item name="text" label="What is added or corrected" rules={need('Amendment')}><Input.TextArea autoSize={{ minRows: 3, maxRows: 10 }} maxLength={4000} /></Form.Item>
          <Form.Item name="reason" label="Reason for adding after closing" rules={need('Reason')}><Input maxLength={500} /></Form.Item>
          <Form.Item name="document_id" label="Late document"><LookupInput object="document" filters={[{ field: 'member_id', op: 'eq', value: memberId }]} /></Form.Item>
        </Ask>
      )}
    </Panel>
  );
}
