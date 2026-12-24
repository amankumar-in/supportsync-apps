// What was recorded for one dose, and the few things that can still be added to it.
import { AfterOutage } from '../../platform/AfterOutage';
import { Button, Modal } from 'antd';
import { useState } from 'react';
import { useNavigate } from 'react-router';
import { formatDateTime } from '../../lib/format';
import { useMeta } from '../../lib/meta';
import type { RecordRow } from '../../lib/types';
import { RecordForm } from '../../platform/RecordForm';
import { Facts, Status } from '../../ui/Page';
import { StepDialog } from '../compliance/StepDialog';
import { api } from '../../lib/api';
import { CorrectDialog, EffectDialog } from './DoseDialogs';
import { MedStatus } from './parts';
import { labelOf, nameOf, TAKEN, type Dose } from './types';

export function DoseDetail({ dose: d, order, canGive, canManage, onClose }: { dose: Dose; order: RecordRow; canGive: boolean; canManage: boolean; onClose: () => void }) {
  const { meta, can } = useMeta(); const navigate = useNavigate(); const [next, setNext] = useState<'effect' | 'correct' | 'observed' | 'incident' | null>(null); const own = d.given_by === meta.user.id;
  if (next === 'effect') return <EffectDialog dose={d} name={nameOf(order)} onClose={onClose} />;
  if (next === 'correct') return <CorrectDialog dose={d} onClose={onClose} />;
  if (next === 'observed') return <StepDialog step={{ label: 'Add observation', asks: [{ key: 'observed', label: 'Observations', type: 'textarea', required: true }], run: async (v) => { await api(`/api/meds/doses/${d.id}/observed`, { json: v }); } }} onClose={onClose} />;
  if (next === 'incident') return <RecordForm object="incident_report" open defaults={{ type: 'medication_error', member_id: order.member_id, episode_id: order.episode_id, occurred_at: d.at }} defaultLabels={{ member_id: labelOf(order, 'member_id'), episode_id: labelOf(order, 'episode_id') }} onClose={onClose} onSaved={(r) => navigate(`/compliance/incidents/${r.id}`)} />;
  const lines: Array<[string, React.ReactNode]> = [['Due', d.due_at && formatDateTime(d.due_at)], ['Time', <span key="t" className="md-tags">{formatDateTime(d.at)} {d.late_entry && <Status tone="warn">Late entry</Status>} <AfterOutage object="med_dose" record={d} /></span>], [d.paper ? 'Given by' : 'Recorded by', d.given_by_name], ['Amount', TAKEN.includes(d.outcome) && d.dose], ['Body site', d.site?.replace(/_/g, ' ')], ['Symptoms', d.symptoms], ['Reason', d.reason], ['Person notified', d.notified], ['Observations', d.observed], ['Effect', d.effect && <span key="e" className="md-tags"><MedStatus list="dose_effect" value={d.effect} /> {d.effect_note}</span>], ['Second person', d.witness && <span key="w" className="md-tags">{d.witness} <MedStatus list="witness_status" value={d.witness_status} /></span>], ['Correction reason', d.corrected && d.correct_reason]];
  const effect = canGive && !d.corrected && Boolean(d.follow_up_at) && !d.effect;
  return (
    <Modal open title={nameOf(order)} width={640} onCancel={onClose} footer={<div className="md-foot">
      {canGive && !d.corrected && (own || canManage) && <Button danger className="md-left" onClick={() => setNext('correct')}>Mark as entered in error</Button>}
      {can('incident_report.create') && <Button onClick={() => setNext('incident')}>Report medication error</Button>}
      {canGive && !d.corrected && !d.observed && !TAKEN.includes(d.outcome) && <Button onClick={() => setNext('observed')}>Add observation</Button>}
      <Button onClick={onClose}>Close</Button>{effect && <Button type="primary" onClick={() => setNext('effect')}>Record effect</Button>}
    </div>}>
      <p>{d.corrected ? <Status tone="bad">Entered in error</Status> : <MedStatus list="dose_outcome" value={d.outcome} />}</p>
      <Facts items={lines.filter(([, v]) => v)} />
    </Modal>
  );
}
