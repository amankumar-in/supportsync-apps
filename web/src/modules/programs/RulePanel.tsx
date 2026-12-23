// One rule for one health plan (or for every plan): its value, from when, the document that says so, and what it was before.
import { useQuery, useQueryClient } from '@tanstack/react-query';
import { App, Button, Form, Input, InputNumber, Skeleton } from 'antd';
import { useState } from 'react';
import { formatDate, formatDateTime } from '../../lib/format';
import { useMeta } from '../../lib/meta';
import { useDeleteRecord } from '../../lib/records';
import { DateInput } from '../../platform/FieldInput';
import { Choose } from '../../ui/Choose';
import { Fold, Folds, Nothing } from '../../ui/Page';
import { act } from '../cards/data';
import { FormPanel, need, type Values } from './FormPanel';
import { standing, type Rule } from './Rules';

interface Past { values: Array<{ id: string; raw: string | null; value: string; confirmed: boolean; source_document: string | null; source_edition: string | null; source_page: string | null; from: string | null; to: string | null; notes: string | null }>; changes: Array<{ at: string; by: string | null; what: string }> }

export function RulePanel({ rule, programId, plan, today, canEdit, onClose }: { rule: Rule; programId: string; plan: { id: string; name: string } | null; today: string; canEdit: boolean; onClose: () => void }) {
  const q = useQuery({ queryKey: ['program', programId, 'rule', rule.key, plan?.id ?? null], queryFn: () => act<Past>('show_program_rule_history', { program_id: programId, payer_id: plan?.id ?? null, rule_key: rule.key }) });
  const { can } = useMeta(); const client = useQueryClient(); const { message } = App.useApp(); const remove = useDeleteRecord('program_rule'); const [removing, setRemoving] = useState(false);
  // A value of another level (every plan, or the starting value) is shown as what holds now; saving here writes one for this plan.
  const own = q.data?.values.find((v) => v.id === rule.id) ?? null;
  const drop = async () => { setRemoving(true); try { await remove.mutateAsync(own!.id); await client.invalidateQueries(); void message.success('Value removed'); onClose(); } catch (e) { void message.error(e instanceof Error ? e.message : 'The value could not be removed.'); setRemoving(false); } };
  if (q.isLoading || q.error || !q.data) return (
    <FormPanel key="loading" title={rule.label} ok="Save rule" done="" readOnly initial={{}} run={async () => undefined} onClose={onClose}>{q.error ? <Nothing title="This rule could not be loaded." action={<Button disabled={false} onClick={() => void q.refetch()}>Try again</Button>} /> : <Skeleton active />}</FormPanel>
  );
  const others = q.data.values.filter((v) => v.id !== own?.id);
  return (
    <FormPanel key="rule" title={rule.label} ok="Save rule" done="Rule saved" onClose={onClose} readOnly={!canEdit}
      initial={{ value: rule.type === 'number' && rule.value !== null ? Number(rule.value) : rule.value ?? undefined, confirmed: own?.confirmed ? 'yes' : 'no', source_document: own?.source_document, source_edition: own?.source_edition, source_page: own?.source_page, notes: own?.notes }}
      run={(v) => act('set_program_rule', { program_id: programId, payer_id: plan?.id ?? null, rule_key: rule.key, value: v.value === undefined || v.value === null || v.value === '' ? null : String(v.value), confirmed: v.confirmed === 'yes', source_document: v.source_document || null, source_edition: v.source_edition || null, source_page: v.source_page || null, notes: v.notes || null, effective_from: v.effective_from ?? null })}
      left={own && can('program_rule.delete') && <Button danger loading={removing} onClick={() => void drop()}>Remove value</Button>}
      below={others.length + q.data.changes.length > 0 && (
        <Folds>
          {others.length > 0 && <Fold title="Other values" summary={`${others[0]!.value}, ${span(others[0]!)}`}><ul className="pr-past">{others.map((v) => <li key={v.id}><b>{v.value}</b><span>{span(v)}</span>{v.source_document && <small>{[v.source_document, v.source_edition, v.source_page].filter(Boolean).join(', ')}</small>}</li>)}</ul></Fold>}
          {q.data.changes.length > 0 && <Fold title="Changes" summary={`${q.data.changes[0]!.what}, ${formatDate(q.data.changes[0]!.at)}`}><ul className="pr-past">{q.data.changes.map((c, i) => <li key={i}><b>{c.what}</b><span>{formatDateTime(c.at)}</span><small>{c.by ?? 'System'}</small></li>)}</ul></Fold>}
        </Folds>
      )}>
      <p className="pr-lead">{plan ? `For ${plan.name}` : 'For every plan that has no value of its own'} {standing(rule)}</p>
      {!own && rule.source && <p className="pr-lead pr-quiet">{rule.from === 'start' ? 'Starting value from' : 'Value for every plan from'} {rule.source}</p>}
      <Fields rule={rule} today={today} started={own?.from ?? null} />
    </FormPanel>
  );
}
const span = (v: { from: string | null; to: string | null }) => [v.from ? `from ${formatDate(v.from)}` : null, v.to ? `to ${formatDate(v.to)}` : null].filter(Boolean).join(' ') || 'no dates';

function Fields({ rule, today, started }: { rule: Rule; today: string; started: string | null }) {
  const form = Form.useFormInstance(); const v = (Form.useWatch([], form) ?? {}) as Values; const now = v.value === undefined || v.value === null ? null : String(v.value); const changed = now !== rule.value;
  return (
    <>
      <Form.Item name="value" label="Value" extra={rule.type === 'number' ? [rule.unit && `In ${rule.unit}`, rule.min !== null && rule.max !== null && `${rule.min} to ${rule.max}`].filter(Boolean).join(', ') : undefined} rules={v.confirmed === 'yes' ? need('Value') : undefined}>
        {rule.type === 'number' ? <InputNumber className="ss-full" min={rule.min ?? undefined} max={rule.max ?? undefined} precision={0} /> : rule.type === 'text' ? <Input maxLength={60} /> : <Choose options={rule.type === 'yes_no' ? [{ value: 'yes', label: 'Yes' }, { value: 'no', label: 'No' }] : rule.choices ?? []} />}
      </Form.Item>
      {changed && <Form.Item name="effective_from" label="Starts on" initialValue={today} rules={need('Starts on')} extra={started && started < today ? `The value before it ends the day before. To correct a mistake, enter ${formatDate(started)}, the day it began.` : undefined}><DateInput /></Form.Item>}
      <Form.Item name="confirmed" label="Does a document of the plan or the state say this?"><Choose options={[{ value: 'yes', label: 'Yes, confirmed' }, { value: 'no', label: 'Not confirmed' }]} /></Form.Item>
      <Form.Item name="source_document" label="Source document" rules={v.confirmed === 'yes' ? need('Source document') : undefined}><Input maxLength={200} placeholder="Name of the document" /></Form.Item>
      <div className="pr-pair"><Form.Item name="source_edition" label="Edition"><Input maxLength={80} /></Form.Item><Form.Item name="source_page" label="Page or section"><Input maxLength={80} /></Form.Item></div>
      <Form.Item name="notes" label="Notes"><Input.TextArea autoSize={{ minRows: 2, maxRows: 8 }} maxLength={1000} /></Form.Item>
    </>
  );
}
