// What a home or a placement needs, by when, and who verified it. Precedent: the approval checklist in Binti.
import { App, Tag, Tooltip } from 'antd';
import { useState } from 'react';
import { useParams } from 'react-router';
import { api } from '../../lib/api';
import { agencyToday, formatDate } from '../../lib/format';
import { DataTable } from '../../platform/DataTable';
import { RecordForm } from '../../platform/RecordForm';
import { StepDialog, type Dialog } from '../compliance/StepDialog';
import type { Ask } from '../compliance/types';
import { StatusTag } from './CaseFrame';
import type { Requirement } from './types';

const OK: Record<string, string> = { complete: 'Mark complete', failed: 'Mark not cleared', not_applicable: 'Mark as not applying', needed: 'Reopen', training: 'New resource parent training' };
const TRAINING = ['preapproval_training', 'annual_training'];
export function Requirements({ rows, canEdit, manages, people }: { rows: Requirement[]; canEdit: boolean; manages: boolean; people?: boolean }) {
  const { message } = App.useApp(); const [dialog, setDialog] = useState<Dialog | null>(null); const today = agencyToday();
  // Training requirements complete from the hours on file, so the panel offers to add them.
  const [training, setTraining] = useState<Requirement | null>(null); const home = useParams().id;
  const open = (r: Requirement) => {
    const when = (list: string[]) => ({ visibleWhen: { field: 'result', in: list } });
    const hours = TRAINING.includes(r.rule); const done = r.status === 'complete' || r.status === 'not_applicable' || r.status === 'failed';
    const options = done ? [{ value: 'needed', label: 'Reopen' }] : [...(hours ? [{ value: 'training', label: 'Add training hours' }] : [{ value: 'complete', label: 'Complete' }, { value: 'failed', label: 'Not cleared' }]), ...(!r.blocks || manages ? [{ value: 'not_applicable', label: 'Does not apply' }] : [])];
    const asks: Ask[] = [
      { key: 'result', label: 'Result', type: 'picklist', required: true, options, initial: options[0]?.value },
      { key: 'done_on', label: 'Completed date', type: 'date', required: true, max: 0, initial: today, ...when(['complete']) } as Ask,
      { key: 'expires_on', label: 'Expiration date', type: 'date', required: r.rule === 'first_aid', ...when(['complete']) } as Ask,
      { key: 'reference', label: 'Reference number', type: 'text', required: r.needs_reference, help: r.needs_reference ? 'The number or the date on the clearance letter.' : undefined, ...when(['complete']) } as Ask,
      // The server asks for a note on everything but a completion, so the box says so.
      { key: 'note', label: 'Note', type: 'textarea', required: true, ...when(['needed', 'failed', 'not_applicable']) } as Ask,
      { key: 'note', label: 'Note', type: 'textarea', ...when(['complete']) } as Ask,
    ];
    setDialog({ label: r.name, intro: hours && !done ? 'This completes by itself when the training hours are recorded.' : null, ok: (v) => OK[String(v.result)] ?? 'Save', asks, run: async (v) => { if (v.result === 'training') { setTraining(r); return; } await api(`/api/foster/requirements/${r.id}`, { json: v }); void message.success('Requirement saved'); } });
  };
  // A finished requirement is reopened by a supervisor. Training finishes from the hours on file.
  const opens = (r: Requirement) => canEdit && (['complete', 'not_applicable', 'failed'].includes(r.status) ? manages : true);
  return (
    <>
      <DataTable<Requirement> rowKey="id" size="small" dataSource={rows} opens={{ run: open, when: opens }} pagination={false} scroll={{ x: 'max-content' }} locale={{ emptyText: 'No requirements' }} columns={[
        { title: 'Requirement', dataIndex: 'name', render: (v: string, r) => <div className="fc-name"><Tooltip title={r.basis}><strong>{v}</strong></Tooltip></div> },
        ...(people && rows.some((r) => r.person) ? [{ title: 'Person', render: (_: unknown, r: Requirement) => <span className="ss-nowrap">{r.person || 'Home'}</span> }] : []),
        { title: 'Status', dataIndex: 'status', render: (v: string, r) => <><StatusTag list="foster_requirement_status" value={v} />{v === 'needed' && r.due_on && r.due_on < today && <Tag color="red">Overdue</Tag>}</> },
        // A column that nobody has anything in says nothing.
        ...(rows.some((r) => r.status === 'needed' && r.due_on) ? [{ title: 'Due date', dataIndex: 'due_on', render: (v: string | null, r: Requirement) => (r.status === 'needed' ? formatDate(v) : '') }] : []), ...(rows.some((r) => r.done_on) ? [{ title: 'Completed date', dataIndex: 'done_on', render: (v: string | null) => formatDate(v) }] : []), ...(rows.some((r) => r.expires_on) ? [{ title: 'Expiration date', dataIndex: 'expires_on', render: (v: string | null) => formatDate(v) }] : []),
        ...(rows.some((r) => r.verified_by_name) ? [{ title: 'Verified by', dataIndex: 'verified_by_name' }] : []), ...(rows.some((r) => r.reference || r.note) ? [{ title: 'Note', render: (_: unknown, r: Requirement) => (r.reference || r.note ? <div className="fc-note">{[r.reference, r.note].filter(Boolean).join('. ')}</div> : null) }] : []),
      ]} />
      {dialog && <StepDialog step={dialog} onClose={() => setDialog(null)} />}
      {training && <RecordForm object="foster_training" open defaults={{ home_id: home, person_id: training.person_id, kind: training.rule.replace('_training', '') }} onClose={() => setTraining(null)} onSaved={() => setTraining(null)} />}
    </>
  );
}
