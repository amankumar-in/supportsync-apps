// A record goes to another person, with the open work of the present owner that is chosen here.
import { useQuery } from '@tanstack/react-query';
import { App, Button, Checkbox, Form, Modal, Skeleton } from 'antd';
import { useState } from 'react';
import { act } from '../lib/act';
import { ApiError } from '../lib/api';
import { useMeta } from '../lib/meta';
import { useInvalidateRecords } from '../lib/records';
import type { ObjectDef, RecordRow } from '../lib/types';
import { Nothing } from '../ui/Page';
import { UserInput } from './FieldInput';

interface Check { owner_id: string | null; work: Array<{ key: string; label: string; count: number }> }
export function ChangeOwner({ def, record, open, onClose }: { def: ObjectDef; record: RecordRow; open: boolean; onClose: () => void }) {
  return <Modal title="Change owner" open={open} onCancel={onClose} footer={null} destroyOnHidden><Body def={def} record={record} onClose={onClose} /></Modal>;
}
function Body({ def, record, onClose }: { def: ObjectDef; record: RecordRow; onClose: () => void }) {
  const { personName } = useMeta(); const { message } = App.useApp(); const invalidate = useInvalidateRecords();
  const [owner, setOwner] = useState<string | null>(null); const [left, setLeft] = useState<string[]>([]); const [error, setError] = useState<string | null>(null); const [busy, setBusy] = useState(false);
  const { data, isLoading, refetch } = useQuery({ queryKey: ['owner-check', def.key, record.id], queryFn: () => act<Check>('check_owner_change', { object: def.key, id: record.id }), staleTime: 0 });
  if (isLoading) return <Skeleton active />;
  if (!data) return <Nothing title="The open work could not load" action={<Button onClick={() => void refetch()}>Try again</Button>} />;
  const save = async () => {
    if (!owner) { setError('Choose a person.'); return; } setBusy(true);
    try {
      const done = await act<{ moved: number; left: number }>('change_record_owner', { object: def.key, id: record.id, owner_id: owner, with: data.work.map((w) => w.key).filter((k) => !left.includes(k)) });
      if (done.left) message.warning(`${personName(owner)} is the owner. ${done.left} open ${done.left === 1 ? 'record' : 'records'} could not move.`, 8); else message.success(`${personName(owner)} is the owner${done.moved ? `, with ${done.moved} open ${done.moved === 1 ? 'record' : 'records'}` : ''}`);
      invalidate(); onClose();
    } catch (e) { setError((e instanceof ApiError && e.fields[0]?.message) || (e instanceof Error ? e.message : 'Could not save.')); } finally { setBusy(false); }
  };
  return (
    <Form layout="vertical" onFinish={() => void save()}>
      <Form.Item label="New owner" required validateStatus={error ? 'error' : undefined} help={error ?? undefined}><UserInput value={owner ?? undefined} onChange={(v) => { setOwner(v as string | null); setError(null); }} /></Form.Item>
      {data.work.length > 0 && <Form.Item label={`Also move from ${personName(data.owner_id)}`} required>
        <div className="rd-work">{data.work.map((w) => <Checkbox key={w.key} checked={!left.includes(w.key)} onChange={(e) => setLeft(e.target.checked ? left.filter((k) => k !== w.key) : [...left, w.key])}>{w.label} ({w.count})</Checkbox>)}</div>
      </Form.Item>}
      <div className="ss-modal-actions"><Button onClick={onClose}>Cancel</Button><Button type="primary" htmlType="submit" loading={busy}>Save</Button></div>
    </Form>
  );
}
