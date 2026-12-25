// What a home or a placement needs, by when, and who verified it. Precedent: the approval checklist in Binti.
import { App, Tag, Tooltip } from 'antd';
import { useState } from 'react';
import { api } from '../../lib/api';
import { agencyToday, formatDate } from '../../lib/format';
import { DataTable } from '../../platform/DataTable';
import { StepDialog, type Dialog } from '../compliance/StepDialog';
import type { Ask } from '../compliance/types';
import { StatusTag } from './CaseFrame';
import type { Requirement } from './types';

const OK: Record<string, string> = { complete: 'Mark complete', failed: 'Mark not cleared', not_applicable: 'Mark as not applying', needed: 'Reopen' };
const TRAINING = ['preapproval_training', 'annual_training'];
export function Requirements({ rows, canEdit, manages, people }: { rows: Requirement[]; canEdit: boolean; manages: boolean; people?: boolean }) {
  const { message } = App.useApp(); const [dialog, setDialog] = useState<Dialog | null>(null); const today = agencyToday();
  const open = (r: Requirement) => {
    const when = (list: string[]) => ({ visibleWhen: { field: 'result', in: list } });
    const training = TRAINING.includes(r.rule); const done = r.status === 'complete' || r.status === 'not_applicable' || r.status === 'failed';
    const options = done ? [{ value: 'needed', label: 'Reopen' }] : [...(training ? [] : [{ value: 'complete', label: 'Complete' }, { value: 'failed', label: 'Not cleared' }]), ...(!r.blocks || manages ? [{ value: 'not_applicable', label: 'Does not apply' }] : [])];
    const asks: Ask[] = [
      { key: 'result', label: 'Result', type: 'picklist', required: true, options, initial: options[0]?.value },
      { key: 'done_on', label: 'Completed date', type: 'date', required: true, max: 0, initial: today, ...when(['complete']) } as Ask,
      { key: 'expires_on', label: 'Expiration date', type: 'date', required: r.rule === 'first_aid', ...when(['complete']) } as Ask,
      { key: 'reference', label: 'Reference number', type: 'text', required: r.needs_reference, help: r.needs_reference ? 'The number or the date on the clearance letter.' : undefined, ...when(['complete']) } as Ask,
      { key: 'note', label: 'Note', type: 'textarea' } as Ask,
    ];
    setDialog({ label: r.name, ok: (v) => OK[String(v.result)] ?? 'Save', asks, run: async (v) => { await api(`/api/foster/requirements/${r.id}`, { json: v }); void message.success('Requirement saved'); } });
  };
  // A finished requirement is reopened by a supervisor. Training finishes from the hours on file.
  const opens = (r: Requirement) => canEdit && (['complete', 'not_applicable', 'failed'].includes(r.status) ? manages : !TRAINING.includes(r.rule) || (manages || !r.blocks));
  return (
    <>
      <DataTable<Requirement> rowKey="id" size="small" dataSource={rows} opens={{ run: open, when: opens }} pagination={false} scroll={{ x: 'max-content' }} locale={{ emptyText: 'No requirements' }} columns={[
        { title: 'Requirement', dataIndex: 'name', render: (v: string, r) => <div className="fc-name"><Tooltip title={r.basis}><strong>{v}</strong></Tooltip></div> },
        ...(people ? [{ title: 'Person', render: (_: unknown, r: Requirement) => <span className="ss-nowrap">{r.person || 'Home'}</span> }] : []),
        { title: 'Status', dataIndex: 'status', render: (v: string, r) => <><StatusTag list="foster_requirement_status" value={v} />{v === 'needed' && r.due_on && r.due_on < today && <Tag color="red">Overdue</Tag>}</> },
        { title: 'Due date', dataIndex: 'due_on', render: (v: string | null, r) => (r.status === 'needed' ? formatDate(v) : '') }, { title: 'Completed date', dataIndex: 'done_on', render: (v: string | null) => formatDate(v) }, { title: 'Expiration date', dataIndex: 'expires_on', render: (v: string | null) => formatDate(v) },
        { title: 'Verified by', dataIndex: 'verified_by_name' }, { title: 'Note', render: (_, r) => (r.reference || r.note ? <div className="fc-note">{[r.reference, r.note].filter(Boolean).join('. ')}</div> : null) },
      ]} />
      {dialog && <StepDialog step={dialog} onClose={() => setDialog(null)} />}
    </>
  );
}
