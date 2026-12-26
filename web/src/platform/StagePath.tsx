// The stages of a record: where it stands, what to do in this stage, for how long, and every stage before (precedent: Salesforce Path).
import { useQuery } from '@tanstack/react-query';
import { Button, Dropdown, Modal, Skeleton } from 'antd';
import { useState, type ReactNode } from 'react';
import { api } from '../lib/api';
import { agencyToday, formatDate } from '../lib/format';
import { inProcess, mayGo } from '../lib/pipeline';
import type { ObjectDef, RecordRow } from '../lib/types';
import { Icon } from '../ui/Icon';
import { Nothing, Stages } from '../ui/Page';
import { DataTable } from './DataTable';
import { useStageMove, useStages } from './useStageMove';

interface Step { stage: string | null; from: string; until: string | null; days: number; by: string | null }
const span = (n: number) => (n === 0 ? 'Today' : `${n} ${n === 1 ? 'day' : 'days'}`);

export function StagePath({ def, record, canEdit, note }: { def: ObjectDef; record: RecordRow; canEdit: boolean; /** What the page adds to the line under the stages, such as a late first response. */ note?: ReactNode }) {
  const { field, all, stagesFor } = useStages(def); const { move, dialog } = useStageMove(def); const [open, setOpen] = useState(false);
  const history = useQuery({ queryKey: ['stage-history', def.key, record.id, record[def.stageField!]], enabled: Boolean(field && !field.readOnly), queryFn: () => api<{ steps: Step[] }>('/api/actions/get_stage_history', { json: { object: def.key, record_id: record.id } }) });
  if (!field || field.readOnly) return null;
  const process = def.processField ? record[def.processField] : null; const here = all.find((o) => o.value === record[field.key]);
  const options = stagesFor(process, record[field.key]).filter((o) => o === here || inProcess(o, process)); const going = options.filter((o) => !o.closed); const closed = options.filter((o) => o.closed && (o === here || mayGo(here, o)));
  const isClosed = Boolean(here?.closed); const may = canEdit && !(def.key === 'lead' && record.status === 'converted');
  const steps = isClosed ? [...going, here!] : [...going, ...(closed.length ? [{ value: '__closed', label: closed.length === 1 ? closed[0]!.label : 'Close' }] : [])];
  const at = isClosed ? steps.length : Math.max(0, going.findIndex((o) => o.value === here?.value)); const first = history.data?.steps[0];
  // An enrollment is recorded with its own date, which can lie before the day somebody moved the case.
  const enrolled = def.key === 'episode' && here?.value === 'enrolled' && record.enrolled_on ? String(record.enrolled_on).slice(0, 10) : null;
  const now = first && enrolled ? { ...first, days: Math.max(0, Math.round((Date.parse(agencyToday()) - Date.parse(enrolled)) / 86_400_000)) } : first;
  return (
    <div className="sp">
      <Stages
        label={field.label} at={at}
        items={steps.map((step) => ({
          key: step.value,
          // A stage the record never stood in is not drawn as passed.
          skipped: Boolean(history.data?.steps.length) && step.value !== '__closed' && !history.data!.steps.some((s) => s.stage === step.value),
          label: step.value === '__closed' && closed.length > 1 && may
            ? <Dropdown trigger={['click']} menu={{ items: closed.map((o) => ({ key: o.value, label: o.label, onClick: () => move(record, o) })) }}><button type="button" className="pg-stage-more">{step.label}<Icon name="down" size={12} /></button></Dropdown>
            : step.label,
          onPick: may && step.value !== here?.value && (step.value === '__closed' || mayGo(here, step)) && (step.value !== '__closed' || closed.length === 1) ? () => move(record, step.value === '__closed' ? closed[0]! : step) : undefined,
        }))}
      />
      {/* On a phone the stages are a bar, so moving to one is a list. */}
      {(now || here?.guidance) && (
        <div className="sp-line">
          {here?.guidance && !isClosed && <p>{here.guidance}</p>}
          {now && <button type="button" onClick={() => setOpen(true)}>{now.days === 0 ? `${here?.label ?? 'This stage'} since today` : `${span(now.days)} in ${here?.label ?? 'this stage'}`}<Icon name="right" size={12} /></button>}
          {note && <span className="sp-note">{note}</span>}
          {may && !isClosed && <Dropdown trigger={['click']} menu={{ items: options.filter((o) => o !== here && mayGo(here, o)).map((o) => ({ key: o.value, label: o.label, onClick: () => move(record, o) })) }}><Button className="sp-move">Move to<Icon name="down" size={12} /></Button></Dropdown>}
        </div>
      )}
      <Modal title="Stage history" open={open} width={640} onCancel={() => setOpen(false)} footer={<Button onClick={() => setOpen(false)}>Close</Button>} destroyOnHidden>
        {history.isLoading ? <Skeleton active /> : history.error ? <Nothing title="Stage history could not load" action={<Button onClick={() => void history.refetch()}>Try again</Button>} /> : (
          <DataTable<Step> rowKey="from" size="small" pagination={false} opens={null} dataSource={history.data?.steps ?? []} cards={['From', 'Time in stage']}
            columns={[{ title: 'Stage', dataIndex: 'stage', render: (v: string | null) => <b>{all.find((o) => o.value === v)?.label ?? 'None'}</b> }, { title: 'From', dataIndex: 'from', render: (v: string) => formatDate(v) }, { title: 'Time in stage', dataIndex: 'days', align: 'right', render: span }, { title: 'Moved by', dataIndex: 'by', render: (v: string | null) => v ?? '' }]} />
        )}
      </Modal>
      {dialog}
    </div>
  );
}
