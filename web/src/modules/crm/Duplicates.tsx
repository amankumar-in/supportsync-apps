import { MergeCellsOutlined, UndoOutlined } from '@ant-design/icons';
import { useQuery } from '@tanstack/react-query';
import { Alert, App, Button, Modal, Radio, Space, Table, Tag, Typography } from 'antd';
import { useState } from 'react';
import { Link } from 'react-router';
import { api } from '../../lib/api';
import { formatDateTime } from '../../lib/format';
import { useMeta } from '../../lib/meta';
import { useInvalidateRecords, useRecord } from '../../lib/records';
import type { FieldDef, ObjectDef, RecordRow } from '../../lib/types';
import { FieldValue, recordPath } from '../../platform/FieldValue';

interface Candidate { id: string; name: string; reasons: string[]; score: number }
interface MergeEntry { id: string; duplicate_id: string; merged_at: string; merged_by: string | null }

function MergeModal({ def, master, duplicateId, onClose }: { def: ObjectDef; master: RecordRow; duplicateId: string; onClose: (merged: boolean) => void }) {
  const { message } = App.useApp();
  const { data: duplicate, isLoading } = useRecord(def.key, duplicateId);
  const [choice, setChoice] = useState<Record<string, 'master' | 'duplicate'>>({});
  const [busy, setBusy] = useState(false);
  const empty = (v: unknown) => v === null || v === undefined || v === '' || (Array.isArray(v) && !v.length);
  const fields = def.fields.filter((f) => !f.readOnly && f.type !== 'autonumber' && f.type !== 'json');
  const rows = duplicate ? fields.filter((f) => !(empty(master[f.key]) && empty(duplicate[f.key])) && JSON.stringify(master[f.key] ?? null) !== JSON.stringify(duplicate[f.key] ?? null)) : [];
  // By default the kept record wins, except where it is empty and the duplicate has a value.
  const pick = (field: FieldDef): 'master' | 'duplicate' => choice[field.key] ?? (duplicate && empty(master[field.key]) && !empty(duplicate[field.key]) && !duplicate._masked?.includes(field.key) ? 'duplicate' : 'master');

  const merge = async () => {
    if (!duplicate) return;
    setBusy(true);
    try {
      const values = Object.fromEntries(rows.filter((f) => pick(f) === 'duplicate').map((f) => [f.key, duplicate[f.key]]));
      const result = await api<{ moved: number }>(`/api/o/${def.key}/merge`, { json: { masterId: master.id, duplicateId, values } });
      message.success(`Merged. ${result.moved} linked ${result.moved === 1 ? 'item was' : 'items were'} moved to this record. You can undo this from the record.`);
      onClose(true);
    } catch (e) { message.error(e instanceof Error ? e.message : 'Could not merge.'); } finally { setBusy(false); }
  };

  return (
    <Modal title={`Merge two ${def.plural.toLowerCase()}`} open width={900} onCancel={() => onClose(false)} onOk={() => void merge()} okText="Merge records" okButtonProps={{ loading: busy, disabled: !duplicate }} destroyOnHidden>
      <Typography.Paragraph>
        <strong>{master._name}</strong> is kept. Everything linked to the other record (history, notes, tasks and files) moves to it, and the other record is removed. Where the two differ, choose which value to keep. A merge can be undone.
      </Typography.Paragraph>
      <Table<FieldDef>
        rowKey="key" size="small" loading={isLoading} pagination={false} dataSource={rows} scroll={{ y: 380 }}
        locale={{ emptyText: 'The two records have the same values. Merging only moves the linked items.' }}
        columns={[
          { title: 'Field', dataIndex: 'label', width: 200 },
          { title: <>Keep: {master._name}</>, render: (_, f) => <Radio checked={pick(f) === 'master'} onChange={() => setChoice({ ...choice, [f.key]: 'master' })}><FieldValue field={f} record={master} compact /></Radio> },
          { title: <>Other: {duplicate?._name}</>, render: (_, f) => <Radio disabled={Boolean(duplicate?._masked?.includes(f.key))} checked={pick(f) === 'duplicate'} onChange={() => setChoice({ ...choice, [f.key]: 'duplicate' })}>{duplicate && <FieldValue field={f} record={duplicate} compact />}</Radio> },
        ]}
      />
    </Modal>
  );
}

/** Shown on a record page: possible duplicates with the reason, a merge action, and undo for past merges. */
export function DuplicatesBanner({ def, record }: { def: ObjectDef; record: RecordRow }) {
  const { can } = useMeta();
  const { message, modal } = App.useApp();
  const invalidate = useInvalidateRecords();
  const [merging, setMerging] = useState<string | null>(null);
  const { data, refetch } = useQuery({ queryKey: ['duplicates', def.key, record.id, record.updated_at], queryFn: () => api<{ supported: boolean; candidates: Candidate[]; merges: MergeEntry[] }>(`/api/o/${def.key}/${record.id}/duplicates`) });
  const canMerge = can(`${def.key}.edit`) && can(`${def.key}.delete`);
  const undo = (entry: MergeEntry) => modal.confirm({
    title: 'Undo this merge?', content: 'The removed record comes back with everything that was moved from it, and this record returns to how it was before the merge.', okText: 'Undo merge',
    onOk: async () => { try { await api(`/api/merges/${entry.id}/undo`, { json: {} }); message.success('Merge undone'); invalidate(); void refetch(); } catch (e) { message.error(e instanceof Error ? e.message : 'Could not undo.'); } },
  });
  if (!data?.supported || (!data.candidates.length && !data.merges.length)) return null;
  return (
    <>
      {data.candidates.length > 0 && (
        <Alert
          type="warning" showIcon className="ss-gap-bottom"
          title={data.candidates.length === 1 ? `This may be the same ${def.label.toLowerCase()} as another record` : `This may be the same ${def.label.toLowerCase()} as ${data.candidates.length} other records`}
          description={
            <Space orientation="vertical" size={4}>
              {data.candidates.map((c) => (
                <Space key={c.id} wrap>
                  <Link to={recordPath(def.key, c.id)}>{c.name}</Link>
                  {c.reasons.map((r) => <Tag key={r}>{r}</Tag>)}
                  {canMerge && <Button size="small" icon={<MergeCellsOutlined />} onClick={() => setMerging(c.id)}>Compare and merge</Button>}
                </Space>
              ))}
            </Space>
          }
        />
      )}
      {data.merges.length > 0 && (
        <Alert
          type="info" showIcon className="ss-gap-bottom" title="Another record was merged into this one"
          description={<Space orientation="vertical" size={4}>{data.merges.map((m) => <Space key={m.id} wrap><span>Merged {formatDateTime(m.merged_at)}{m.merged_by ? ` by ${m.merged_by}` : ''}</span>{canMerge && <Button size="small" icon={<UndoOutlined />} onClick={() => undo(m)}>Undo</Button>}</Space>)}</Space>}
        />
      )}
      {merging && <MergeModal def={def} master={record} duplicateId={merging} onClose={(merged) => { setMerging(null); if (merged) { invalidate(); void refetch(); } }} />}
    </>
  );
}
