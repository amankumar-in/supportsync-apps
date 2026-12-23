// What stands in the way on a CRM record, said once: whom not to contact, how to contact them, a late answer, possible duplicates.
// Duplicates are also shown on members and payers. A merge can be undone from the record's menu.
import { useQuery } from '@tanstack/react-query';
import { App, Button, Dropdown, Modal, Radio } from 'antd';
import { useState, type ReactNode } from 'react';
import { Link } from 'react-router';
import { api } from '../../lib/api';
import { formatDate, formatDateTime, zoned } from '../../lib/format';
import { useMeta } from '../../lib/meta';
import { useInvalidateRecords, useRecord, useSaveRecord } from '../../lib/records';
import type { FieldDef, ObjectDef, RecordRow } from '../../lib/types';
import { DataTable } from '../../platform/DataTable';
import { FieldValue, recordPath } from '../../platform/FieldValue';
import { Nothing, Notice, type Situation } from '../../ui/Page';

interface Candidate { id: string; name: string; reasons: string[]; score: number }
interface MergeEntry { id: string; duplicate_id: string; merged_at: string; merged_by: string | null }
const useDuplicates = (def: ObjectDef, record: RecordRow) => useQuery({ queryKey: ['duplicates', def.key, record.id, record.updated_at], queryFn: () => api<{ supported: boolean; candidates: Candidate[]; merges: MergeEntry[] }>(`/api/o/${def.key}/${record.id}/duplicates`) });

function MergeModal({ def, master, duplicateId, onClose }: { def: ObjectDef; master: RecordRow; duplicateId: string; onClose: (merged: boolean) => void }) {
  const { message } = App.useApp();
  const { data: duplicate, isLoading, error } = useRecord(def.key, duplicateId);
  const [choice, setChoice] = useState<Record<string, 'master' | 'duplicate'>>({}); const [busy, setBusy] = useState(false); const [problem, setProblem] = useState<string | null>(null);
  const empty = (v: unknown) => v === null || v === undefined || v === '' || (Array.isArray(v) && !v.length);
  const fields = def.fields.filter((f) => !f.readOnly && f.type !== 'autonumber' && f.type !== 'json');
  const rows = duplicate ? fields.filter((f) => !(empty(master[f.key]) && empty(duplicate[f.key])) && JSON.stringify(master[f.key] ?? null) !== JSON.stringify(duplicate[f.key] ?? null)) : [];
  // By default the kept record wins, except where it is empty and the duplicate has a value.
  const pick = (field: FieldDef): 'master' | 'duplicate' => choice[field.key] ?? (duplicate && empty(master[field.key]) && !empty(duplicate[field.key]) && !duplicate._masked?.includes(field.key) ? 'duplicate' : 'master');
  const merge = async () => {
    if (!duplicate) return;
    setBusy(true); setProblem(null);
    try {
      const values = Object.fromEntries(rows.filter((f) => pick(f) === 'duplicate').map((f) => [f.key, duplicate[f.key]]));
      await api(`/api/o/${def.key}/merge`, { json: { masterId: master.id, duplicateId, values } });
      message.success(`${def.plural} merged`); onClose(true);
    } catch (e) { setProblem(e instanceof Error ? e.message : 'Could not merge.'); } finally { setBusy(false); }
  };
  return (
    <Modal title={`Merge ${def.plural.toLowerCase()}`} open width={900} onCancel={() => onClose(false)} onOk={() => void merge()} okText={`Merge ${def.plural.toLowerCase()}`} okButtonProps={{ loading: busy, disabled: !duplicate }} destroyOnHidden>
      <Notice of={[problem && { tone: 'bad', title: problem }]} />
      <p><b>{master._name}</b> is kept. Notes, tasks and files of the other record move to it, and the other record is deleted.</p>
      {error ? <Nothing title="The other record could not load" /> : (
        <DataTable<FieldDef> opens={null} rowKey="key" size="small" loading={isLoading} pagination={false} dataSource={rows} locale={{ emptyText: <Nothing title="Nothing differs" /> }}
          columns={[
            { title: 'Field', dataIndex: 'label', width: 200 },
            { title: 'Keep', render: (_, f) => <Radio checked={pick(f) === 'master'} onChange={() => setChoice({ ...choice, [f.key]: 'master' })}>{empty(master[f.key]) ? 'Empty' : <FieldValue field={f} record={master} compact />}</Radio> },
            { title: 'Duplicate', render: (_, f) => <Radio disabled={Boolean(duplicate?._masked?.includes(f.key))} checked={pick(f) === 'duplicate'} onChange={() => setChoice({ ...choice, [f.key]: 'duplicate' })}>{duplicate && !empty(duplicate[f.key]) ? <FieldValue field={f} record={duplicate} compact /> : 'Empty'}</Radio> },
          ]} />
      )}
    </Modal>
  );
}

/** For the record's menu: takes back a merge. */
export function UndoMerges({ def, record }: { def: ObjectDef; record: RecordRow }) {
  const { can } = useMeta(); const { message, modal } = App.useApp(); const invalidate = useInvalidateRecords(); const { data, refetch } = useDuplicates(def, record);
  if (!data?.merges.length || !can(`${def.key}.edit`) || !can(`${def.key}.delete`)) return null;
  const undo = (entry: MergeEntry) => modal.confirm({
    title: 'Undo merge?', content: 'The deleted record comes back with what was linked to it. This record returns to how it was before the merge.', okText: 'Undo merge',
    onOk: async () => { try { await api(`/api/merges/${entry.id}/undo`, { json: {} }); message.success('Merge undone'); invalidate(); void refetch(); } catch (e) { message.error(e instanceof Error ? e.message : 'Could not undo the merge.'); } },
  });
  return <>{data.merges.map((m) => <Button key={m.id} onClick={() => undo(m)}>Undo merge of {formatDate(m.merged_at)}</Button>)}</>;
}

function useContactRules(def: ObjectDef, record: RecordRow): Array<Situation | false> {
  const { meta, can } = useMeta(); const { message } = App.useApp(); const save = useSaveRecord(def.key);
  if (def.key !== 'lead' && def.key !== 'contact') return [];
  const reviews = ['supervisor', 'agency_admin'].includes(meta.role.key) && can(`${def.key}.edit`);
  const reviewed = async () => { try { await save.mutateAsync({ id: record.id, values: { other_ecm: 'reviewed' } }); message.success('Review saved'); } catch (e) { message.error(e instanceof Error ? e.message : 'Could not save.'); } };
  const late = record.status === 'new' && !record.first_response_at && record.response_due_at && zoned(record.response_due_at).isBefore(zoned());
  return [
    record.do_not_contact === true && { tone: 'bad', title: 'Do not contact', why: 'This person asked not to be called, written to or messaged.' },
    Boolean(record.contact_instructions) && { tone: 'warn', title: 'Before you contact this person', why: String(record.contact_instructions) },
    record.other_ecm === 'reported' && { tone: 'warn', title: 'May have another ECM provider', why: 'A supervisor reviews this before anyone does outreach.', action: reviews && <Button onClick={() => void reviewed()}>Mark reviewed</Button> },
    Boolean(late) && !record.do_not_contact && { tone: 'bad', title: 'First response is late', why: `It was due ${formatDateTime(record.response_due_at)}.` },
    Boolean(record.details_removed_on) && { tone: 'info', title: 'Personal details removed', why: `Removed ${formatDate(record.details_removed_on)}, after the time closed leads are kept.` },
  ];
}

/** The possible-duplicates line of a record's one notice, with the window that merges. */
export function useDuplicateSituation(def: ObjectDef, record: RecordRow): { situation: Situation | false; window: ReactNode } {
  const { can } = useMeta(); const invalidate = useInvalidateRecords(); const [merging, setMerging] = useState<string | null>(null); const { data, refetch } = useDuplicates(def, record);
  const canMerge = can(`${def.key}.edit`) && can(`${def.key}.delete`); const found = data?.supported && record.status !== 'converted' ? data.candidates : [];
  return {
    situation: found.length > 0 && {
        tone: 'warn', title: found.length === 1 ? 'Possible duplicate' : `${found.length} possible duplicates`,
        why: <>{found.slice(0, 2).map((c, i) => <span key={c.id}>{i > 0 && '; '}<Link to={recordPath(def.key, c.id)}>{c.name}</Link> ({c.reasons.join(', ').toLowerCase()})</span>)}{found.length > 2 && `; and ${found.length - 2} more under Merge`}</>,
        action: canMerge && (found.length === 1 ? <Button onClick={() => setMerging(found[0]!.id)}>Merge</Button> : <Dropdown trigger={['click']} menu={{ items: found.map((c) => ({ key: c.id, label: c.name })), onClick: ({ key }) => setMerging(key) }}><Button>Merge</Button></Dropdown>),
    },
    window: merging && <MergeModal def={def} master={record} duplicateId={merging} onClose={(merged) => { setMerging(null); if (merged) { invalidate(); void refetch(); } }} />,
  };
}

export function RecordNotice({ def, record }: { def: ObjectDef; record: RecordRow }) {
  const contact = useContactRules(def, record); const duplicates = useDuplicateSituation(def, record);
  return <><Notice of={[...contact, duplicates.situation]} />{duplicates.window}</>;
}
