// The stages of a migration, named the agency's way, with its own stages between the standard ones. Precedent: Salesforce Setup, stages of a sales process.
import { useQuery, useQueryClient } from '@tanstack/react-query';
import { Alert, Button, Input, Modal, Skeleton } from 'antd';
import { useState } from 'react';
import { Icon } from '../../ui/Icon';
import { act } from '../cards/data';
import { errorText } from '../imports/data';
import type { Stage } from './data';

type Row = { id: string; key?: string; label: string; own?: boolean };
export function StagesDialog({ onClose }: { onClose: () => void }) {
  const client = useQueryClient(); const { data, error } = useQuery({ queryKey: ['migration-stages'], queryFn: () => act<{ stages: Stage[]; standard: Stage[] }>('get_migration_stages', {}), gcTime: 0 });
  const [rows, setRows] = useState<Row[] | null>(null); const [busy, setBusy] = useState(false); const [problem, setProblem] = useState<string | null>(null); const list: Row[] = rows ?? data?.stages.map((s) => ({ ...s, id: s.key })) ?? [];
  const put = (next: Row[]) => { setRows(next); setProblem(null); };
  const move = (i: number, by: number) => { const next = [...list]; const [row] = next.splice(i, 1); next.splice(i + by, 0, row!); put(next); };
  // An own stage stands after the first and before the last stage.
  const add = () => put([...list.slice(0, -1), { id: `new-${Date.now()}`, label: '', own: true }, ...list.slice(-1)]);
  const save = async () => { const empty = list.find((r) => !r.label.trim()); if (empty) { setProblem('Every stage needs a name.'); return; } setBusy(true); try { await act('save_migration_stages', { stages: list.map((r) => ({ key: r.key, label: r.label.trim() })) }); await client.invalidateQueries({ queryKey: ['migrations'] }); onClose(); } catch (e) { setProblem(errorText(e)); setBusy(false); } };
  return (
    <Modal open title="Migration stages" okText="Save" okButtonProps={{ disabled: !rows }} confirmLoading={busy} onOk={() => void save()} onCancel={onClose} width={520} destroyOnHidden>
      {(problem || error) && <Alert type="error" showIcon className="ss-gap-bottom" title={problem ?? errorText(error)} />}
      {!data ? !error && <Skeleton active /> : <>
        <ol className="im-stages">{list.map((r, i) => (
          <li key={r.id}>
            <Input aria-label={r.label || 'New stage'} placeholder="Name" maxLength={40} value={r.label} autoFocus={r.id.startsWith('new-') && !r.label} onChange={(e) => put(list.map((x) => (x.id === r.id ? { ...x, label: e.target.value } : x)))} />
            {r.own && <><Button type="text" icon={<Icon name="up" />} aria-label={`Move ${r.label || 'stage'} up`} disabled={i <= 1} onClick={() => move(i, -1)} /><Button type="text" icon={<Icon name="down" />} aria-label={`Move ${r.label || 'stage'} down`} disabled={i >= list.length - 2} onClick={() => move(i, 1)} /><Button type="text" icon={<Icon name="trash" />} aria-label={`Remove ${r.label || 'stage'}`} onClick={() => put(list.filter((x) => x.id !== r.id))} /></>}
          </li>))}</ol>
        <Button icon={<Icon name="plus" />} disabled={list.length >= 20} onClick={add}>Add stage</Button>
      </>}
    </Modal>
  );
}
