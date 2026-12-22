// What was recorded for one dose, and the few things that can still be added to it.
import { Button, Descriptions, Modal, Space, Tag } from 'antd';
import { useState } from 'react';
import { useNavigate } from 'react-router';
import { formatDateTime } from '../../lib/format';
import { useMeta } from '../../lib/meta';
import type { RecordRow } from '../../lib/types';
import { RecordForm } from '../../platform/RecordForm';
import { StepDialog } from '../compliance/StepDialog';
import { StatusTag } from '../foster/CaseFrame';
import { api } from '../../lib/api';
import { CorrectDialog, EffectDialog } from './DoseDialogs';
import { labelOf, nameOf, TAKEN, type Dose } from './types';

export function DoseDetail({ dose: d, order, canGive, canManage, onClose }: { dose: Dose; order: RecordRow; canGive: boolean; canManage: boolean; onClose: () => void }) {
  const { meta, can } = useMeta(); const navigate = useNavigate(); const [next, setNext] = useState<'effect' | 'correct' | 'observed' | 'incident' | null>(null); const own = d.given_by === meta.user.id;
  if (next === 'effect') return <EffectDialog dose={d} name={nameOf(order)} onClose={onClose} />;
  if (next === 'correct') return <CorrectDialog dose={d} onClose={onClose} />;
  if (next === 'observed') return <StepDialog step={{ label: 'Add observation', asks: [{ key: 'observed', label: 'What was observed', type: 'textarea', required: true }], run: async (v) => { await api(`/api/meds/doses/${d.id}/observed`, { json: v }); } }} onClose={onClose} />;
  if (next === 'incident') return <RecordForm object="incident_report" open defaults={{ type: 'medication_error', member_id: order.member_id, episode_id: order.episode_id, occurred_at: d.at }} defaultLabels={{ member_id: labelOf(order, 'member_id'), episode_id: labelOf(order, 'episode_id') }} onClose={onClose} onSaved={(r) => navigate(`/compliance/incidents/${r.id}`)} />;
  const lines: Array<[string, React.ReactNode]> = [['Due', d.due_at && formatDateTime(d.due_at)], ['Time', <>{formatDateTime(d.at)} {d.late_entry && <Tag>Late entry</Tag>}</>], [d.paper ? 'Given by' : 'Recorded by', d.given_by_name], ['Amount', TAKEN.includes(d.outcome) && d.dose], ['Body site', d.site?.replace(/_/g, ' ')], ['Symptoms', d.symptoms], ['Reason', d.reason], ['Who was told', d.notified], ['What was observed', d.observed], ['Effect', d.effect && <><StatusTag list="dose_effect" value={d.effect} /> {d.effect_note}</>], ['Second person', d.witness && <>{d.witness} <StatusTag list="witness_status" value={d.witness_status} /></>], ['Correction reason', d.corrected && d.correct_reason]];
  return (
    <Modal open title={nameOf(order)} onCancel={onClose} footer={<Space wrap>
      {canGive && !d.corrected && (own || canManage) && <Button danger onClick={() => setNext('correct')}>Mark as entered in error</Button>}
      {can('incident_report.create') && <Button onClick={() => setNext('incident')}>Report medication error</Button>}
      {canGive && !d.corrected && !d.observed && !TAKEN.includes(d.outcome) && <Button onClick={() => setNext('observed')}>Add observation</Button>}
      {canGive && !d.corrected && d.follow_up_at && !d.effect && <Button type="primary" onClick={() => setNext('effect')}>Record effect</Button>}
    </Space>}>
      <p>{d.corrected ? <Tag color="red">Entered in error</Tag> : <StatusTag list="dose_outcome" value={d.outcome} />}</p>
      <Descriptions size="small" column={1} colon={false} items={lines.filter(([, v]) => v).map(([label, children]) => ({ key: label, label, children }))} />
    </Modal>
  );
}
