// Moving a record to another stage, the same on its page, on the board and in its menu. What the stage asks for is asked here, the moment
// it is needed, and only that; the server holds the rules.
import { useQueryClient } from '@tanstack/react-query';
import { App, Button, Form, Modal } from 'antd';
import { useState, type ReactNode } from 'react';
import { ApiError } from '../lib/api';
import { useMeta } from '../lib/meta';
import { inProcess } from '../lib/pipeline';
import { useSaveRecord } from '../lib/records';
import type { FieldDef, ObjectDef, PicklistOption, RecordRow } from '../lib/types';
import { Notice } from '../ui/Page';
import { FieldInput } from './FieldInput';

/** The stages a record can stand in. A lead becomes "Converted" by converting it, never by picking the word. */
export function useStages(def: ObjectDef) {
  const { picklist } = useMeta(); const field = def.fields.find((f) => f.key === def.stageField); const process = def.fields.find((f) => f.key === def.processField);
  const all = field?.picklist ? picklist(field.picklist)?.options ?? [] : [];
  const processes = process?.picklist ? (picklist(process.picklist)?.options ?? []).filter((o) => o.active !== false) : [];
  const stagesFor = (value: unknown, current?: unknown) => all.filter((o) => o.value === current || (o.active !== false && inProcess(o, value) && !(def.key === 'lead' && o.value === 'converted')));
  return { field, processField: process, processes, all, stagesFor };
}

interface Asking { record: RecordRow; to: PicklistOption; fields: FieldDef[] }

export function useStageMove(def: ObjectDef): { move: (record: RecordRow, to: PicklistOption) => void; dialog: ReactNode; busy: boolean } {
  const { message, modal } = App.useApp(); const client = useQueryClient(); const save = useSaveRecord(def.key); const { field, all, processes } = useStages(def); const [asking, setAsking] = useState<Asking | null>(null);
  const key = field?.key ?? ''; const forward = (record: RecordRow) => Boolean(def.processField && processes.find((p) => p.value === record[def.processField!])?.forward_only);
  const done = (record: RecordRow, to: PicklistOption) => {
    void client.invalidateQueries({ queryKey: ['stage-history', def.key, record.id] }); void client.invalidateQueries({ queryKey: ['board-facts', def.key] });
    const before = all.find((o) => o.value === record[key]); const id = `stage-${record.id}`;
    // A pipeline that only moves forward, and a record that was closed, have no way back to offer.
    const undo = before && !forward(record) ? <Button type="link" size="small" onClick={() => { message.destroy(id); save.mutate({ id: record.id, values: { [key]: before.value } }, { onSuccess: () => message.success(`Moved back to ${before.label}`), onError: (e) => message.error(e instanceof Error ? e.message : 'Could not move it back.') }); }}>Undo</Button> : null;
    message.open({ key: id, type: 'success', content: <>Moved to {to.label}{undo}</>, duration: 6 });
  };
  const attempt = async (record: RecordRow, to: PicklistOption, more: Record<string, unknown> = {}) => {
    await save.mutateAsync({ id: record.id, values: { ...more, [key]: to.value } }); done(record, to);
  };
  const move = (record: RecordRow, to: PicklistOption) => {
    if (!field || record[key] === to.value) return;
    const go = async () => {
      try { await attempt(record, to); } catch (e) {
        const fields = e instanceof ApiError ? e.fields.map((f) => def.fields.find((x) => x.key === f.path)).filter((f): f is FieldDef => Boolean(f) && !f!.readOnly) : [];
        if (fields.length) setAsking({ record, to, fields }); else message.error(e instanceof Error ? e.message : 'Could not move the record.');
      }
    };
    if (forward(record)) modal.confirm({ title: `Move to ${to.label}?`, content: 'This pipeline only moves forward. It cannot go back to an earlier stage.', okText: `Move to ${to.label}`, onOk: go }); else void go();
  };
  return { move, busy: save.isPending, dialog: asking && <Ask key={`${asking.record.id}:${asking.to.value}`} asking={asking} onClose={() => setAsking(null)} onSave={async (values) => { await attempt(asking.record, asking.to, values); setAsking(null); }} /> };
}

function Ask({ asking, onClose, onSave }: { asking: Asking; onClose: () => void; onSave: (values: Record<string, unknown>) => Promise<void> }) {
  const [form] = Form.useForm(); const [busy, setBusy] = useState(false); const [problem, setProblem] = useState<string | null>(null); const { fields } = asking;
  const submit = async (values: Record<string, unknown>) => {
    setBusy(true); setProblem(null);
    try { await onSave(values); } catch (e) {
      const more = e instanceof ApiError ? e.fields : []; form.setFields(more.filter((f) => fields.some((x) => x.key === f.path)).map((f) => ({ name: f.path, errors: [f.message] })));
      if (!more.some((f) => fields.some((x) => x.key === f.path))) setProblem(e instanceof Error ? e.message : 'Could not move the record.');
    } finally { setBusy(false); }
  };
  return (
    <Modal open title={`Move to ${asking.to.label}`} width={480} okText={`Move to ${asking.to.label}`} okButtonProps={{ loading: busy }} onOk={() => form.submit()} onCancel={onClose} destroyOnHidden>
      <Notice of={[problem && { tone: 'bad', title: problem }]} />
      <Form form={form} layout="vertical" onFinish={(v) => void submit(v)} initialValues={Object.fromEntries(fields.map((f) => [f.key, asking.record[f.key] ?? undefined]))}>
        {fields.map((f) => <Form.Item key={f.key} name={f.key} label={f.label} rules={[{ required: true, message: `${f.label} is required.` }]}><FieldInput field={f} initialLabel={asking.record._labels?.[f.key]} /></Form.Item>)}
      </Form>
    </Modal>
  );
}
