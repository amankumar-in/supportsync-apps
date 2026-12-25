// What stands in the way on a CRM record, said once: whom not to contact, how to contact them, a late answer, possible duplicates.
// Duplicates are also shown on members and payers. A merge can be undone from the record's menu.
import { useQuery } from '@tanstack/react-query';
import { App, Button, Dropdown, Input, Modal } from 'antd';
import { useState, type ReactNode } from 'react';
import { Link } from 'react-router';
import { act } from '../../lib/act';
import { api } from '../../lib/api';
import { formatDate, formatDateTime, zoned } from '../../lib/format';
import { useMeta } from '../../lib/meta';
import { useInvalidateRecords, useSaveRecord } from '../../lib/records';
import type { ObjectDef, RecordRow } from '../../lib/types';
import { MergeModal } from './MergeModal';
import { recordPath } from '../../platform/FieldValue';
import { Notice, type Situation } from '../../ui/Page';

interface Candidate { id: string; name: string; reasons: string[]; score: number }
interface MergeEntry { id: string; duplicate_id: string; merged_at: string; merged_by: string | null }
const useDuplicates = (def: ObjectDef, record: RecordRow) => useQuery({ queryKey: ['duplicates', def.key, record.id, record.updated_at], queryFn: () => api<{ supported: boolean; candidates: Candidate[]; merges: MergeEntry[]; member?: { id: string | null; name: string | null } | null }>(`/api/o/${def.key}/${record.id}/duplicates`) });

/** Whether this person may merge members: by permission, or because a program names their role to confirm identity (MEMB-231). */
export function useMayMergeMembers(): boolean {
  const { can } = useMeta();
  const q = useQuery({ queryKey: ['member-merge-access'], enabled: !can('data.merge_members') && can('member.view'), queryFn: () => act<{ may: boolean }>('get_member_merge_access'), staleTime: 5 * 60_000 });
  return can('data.merge_members') || Boolean(q.data?.may);
}

/** For the record's menu: takes back a merge. A merge of members says why. */
export function UndoMerges({ def, record }: { def: ObjectDef; record: RecordRow }) {
  const { can } = useMeta(); const { message } = App.useApp(); const invalidate = useInvalidateRecords(); const { data, refetch } = useDuplicates(def, record);
  const [undoing, setUndoing] = useState<MergeEntry | null>(null); const [reason, setReason] = useState('');
  const members = def.key === 'member'; const mayMembers = useMayMergeMembers();
  if (!data?.merges.length || !can(`${def.key}.edit`) || !can(`${def.key}.delete`) || (members && !mayMembers)) return null;
  const undo = async () => {
    if (!undoing) return;
    if (members && !reason.trim()) { void message.error('Reason is required.'); return; }
    try { await api(`/api/merges/${undoing.id}/undo`, { json: { reason: reason.trim() || undefined } }); message.success('Merge undone'); setUndoing(null); invalidate(); void refetch(); }
    catch (e) { message.error(e instanceof Error ? e.message : 'Could not undo the merge.'); }
  };
  return (
    <>
      {data.merges.map((m) => <Button key={m.id} onClick={() => { setReason(''); setUndoing(m); }}>Undo merge of {formatDate(m.merged_at)}</Button>)}
      <Modal open={Boolean(undoing)} title="Undo merge?" okText="Undo merge" onOk={() => void undo()} onCancel={() => setUndoing(null)}>
        <p>The merged record comes back with what was linked to it. This record returns to how it was before the merge.</p>
        {members && <><label htmlFor="undo-reason">Reason</label><Input id="undo-reason" value={reason} maxLength={500} onChange={(e) => setReason(e.target.value)} /></>}
      </Modal>
    </>
  );
}

function useContactRules(def: ObjectDef, record: RecordRow): Array<Situation | false> {
  const { meta, can } = useMeta(); const { message } = App.useApp(); const save = useSaveRecord(def.key);
  const stopped = useQuery({ queryKey: ['email-exclusion', def.key, record.id, record.updated_at], enabled: (def.key === 'contact' || def.key === 'lead') && record.email_opt_out === true, queryFn: () => api<{ reason: string | null; at: string | null }>('/api/actions/email_exclusion', { json: { object: def.key, id: record.id } }) });
  if (def.key !== 'lead' && def.key !== 'contact') return [];
  const reviews = ['supervisor', 'agency_admin'].includes(meta.role.key) && can(`${def.key}.edit`);
  const reviewed = async () => { try { await save.mutateAsync({ id: record.id, values: { other_ecm: 'reviewed' } }); message.success('Review saved'); } catch (e) { message.error(e instanceof Error ? e.message : 'Could not save.'); } };
  const late = record.status === 'new' && !record.first_response_at && record.response_due_at && zoned(record.response_due_at).isBefore(zoned());
  return [
    record.do_not_contact === true && { tone: 'bad', title: 'Do not contact', why: 'This person asked not to be called, written to or messaged.' },
    Boolean(record.contact_instructions) && { tone: 'warn', title: 'Before you contact this person', why: String(record.contact_instructions) },
    Boolean(stopped.data?.reason) && { tone: 'warn', title: 'No bulk email', why: `${stopped.data!.reason!.replace(/\.$/, '')} on ${formatDate(stopped.data!.at!)}.` },
    record.other_ecm === 'reported' && { tone: 'warn', title: 'May have another ECM provider', why: 'A supervisor reviews this before anyone does outreach.', action: reviews && <Button onClick={() => void reviewed()}>Mark reviewed</Button> },
    Boolean(late) && !record.do_not_contact && { tone: 'bad', title: 'First response is late', why: `It was due ${formatDateTime(record.response_due_at)}.`, action: record.phone ? <Button href={`tel:${String(record.phone)}`}>Call</Button> : undefined },
    Boolean(record.details_removed_on) && { tone: 'info', title: 'Personal details removed', why: `Removed ${formatDate(record.details_removed_on)} at the end of the retention period` },
  ];
}

/** The possible-duplicates line of a record's one notice, with the window that merges. */
export function useDuplicateSituation(def: ObjectDef, record: RecordRow): { member: Situation | false; situation: Situation | false; window: ReactNode } {
  const { can } = useMeta(); const invalidate = useInvalidateRecords(); const [merging, setMerging] = useState<string | null>(null); const { data, refetch } = useDuplicates(def, record);
  const canMerge = can(`${def.key}.edit`) && can(`${def.key}.delete`); const found = data?.supported && record.status !== 'converted' ? data.candidates : [];
  const onFile = record.status !== 'converted' ? data?.member : null;
  return {
    member: Boolean(onFile) && (onFile!.id
      ? { tone: 'warn' as const, title: 'Already a member', why: <><Link to={recordPath('member', onFile!.id)}>{onFile!.name}</Link> has the same details.</> }
      : { tone: 'warn' as const, title: 'May already be a member', why: 'Ask a supervisor before you contact this person.' }),
    situation: found.length > 0 && {
        tone: 'warn', title: found.length === 1 ? 'Possible duplicate' : `${found.length} possible duplicates`,
        why: <>{found.slice(0, 2).map((c, i) => <span key={c.id}>{i > 0 && '; '}<Link to={recordPath(def.key, c.id)}>{c.name}</Link> ({c.reasons.join(', ').toLowerCase()})</span>)}{found.length > 2 && `; and ${found.length - 2} more under Merge`}</>,
        action: canMerge && (found.length === 1 ? <Button onClick={() => setMerging(found[0]!.id)}>Merge</Button> : <Dropdown trigger={['click']} menu={{ items: found.map((c) => ({ key: c.id, label: c.name })), onClick: ({ key }) => setMerging(key) }}><Button>Merge</Button></Dropdown>),
    },
    window: merging && <MergeModal def={def} master={record} duplicateId={merging} others={found} onClose={(merged) => { setMerging(null); if (merged) { invalidate(); void refetch(); } }} />,
  };
}

export function RecordNotice({ def, record }: { def: ObjectDef; record: RecordRow }) {
  const contact = useContactRules(def, record); const duplicates = useDuplicateSituation(def, record);
  return <><Notice of={[...contact, duplicates.member, duplicates.situation]} />{duplicates.window}</>;
}
