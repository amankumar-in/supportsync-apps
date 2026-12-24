// One service with one health plan: how the agency gives it, the contract that names it, and what the plan prints in its own list. The two are kept apart: a plan's list is no contract.
import { useQueryClient } from '@tanstack/react-query';
import { App, Button, Form, Input, Select } from 'antd';
import { useState } from 'react';
import { useMeta } from '../../lib/meta';
import { useDeleteRecord, useSaveRecord } from '../../lib/records';
import { FieldInput, LookupInput } from '../../platform/FieldInput';
import { Choose, searchBox } from '../../ui/Choose';
import { FormPanel, need, type Values } from './FormPanel';
import type { Line } from './Services';

const FIELDS = ['service', 'payer_id', 'mode', 'counties', 'site_id', 'contract_id', 'contract_evidence', 'approval_reference', 'subcontractor', 'effective_from', 'effective_to', 'election', 'offer', 'offer_text', 'offer_source', 'offer_date', 'notes', 'guide_limits', 'guide_attachments', 'guide_source', 'guide_date', 'guide_document_id'] as const;
const GIVEN = ['counties', 'site_id', 'contract_id', 'contract_evidence', 'approval_reference', 'subcontractor', 'effective_from', 'effective_to'];

export function ServicePanel({ line, choices, canEdit, onClose }: { line: Line | null; choices: Array<{ value: string; label: string }>; canEdit: boolean; onClose: () => void }) {
  const save = useSaveRecord('program_service'); const remove = useDeleteRecord('program_service'); const { can } = useMeta(); const client = useQueryClient(); const { message, modal } = App.useApp(); const [removing, setRemoving] = useState(false);
  const run = (v: Values) => {
    // What belongs to a contract or to the plan's list goes when that part no longer applies.
    const values = Object.fromEntries(FIELDS.map((k) => [k, (v.mode === 'referral_only' && GIVEN.includes(k)) || (k === 'subcontractor' && v.mode !== 'subcontract') || (!v.offer && ['offer_text', 'offer_source', 'offer_date'].includes(k)) || (!v.guide_limits?.trim() && !v.guide_attachments?.trim() && ['guide_source', 'guide_date', 'guide_document_id'].includes(k)) ? null : v[k] ?? null]));
    return save.mutateAsync({ id: line?.id, values });
  };
  const drop = () => modal.confirm({
    title: 'Remove this service?', content: `${line!.label} with ${line!.payer} can then only be referred out. New cases cannot be enrolled in it.`, okText: 'Remove', okButtonProps: { danger: true },
    onOk: async () => { setRemoving(true); try { await remove.mutateAsync(line!.id); await client.invalidateQueries(); void message.success('Service removed'); onClose(); } catch (e) { void message.error(e instanceof Error ? e.message : 'The service could not be removed.'); setRemoving(false); } },
  });
  return (
    <FormPanel title={line ? line.label : 'Add service'} ok={line ? 'Save service' : 'Add service'} done={line ? 'Service saved' : 'Service added'} readOnly={!canEdit} onClose={onClose} run={run}
      initial={line ? Object.fromEntries(FIELDS.map((k) => [k, line[k] ?? undefined])) : { election: 'unknown', service: choices.length === 1 ? choices[0]!.value : undefined }}
      left={line && can('program_service.delete') && <Button danger loading={removing} onClick={drop}>Remove</Button>}>
      <Fields line={line} choices={choices} />
    </FormPanel>
  );
}

function Fields({ line, choices }: { line: Line | null; choices: Array<{ value: string; label: string }> }) {
  const form = Form.useFormInstance(); const v = (Form.useWatch([], form) ?? {}) as Values; const { field } = useMeta(); const f = (k: string) => <FieldInput field={field('program_service', k)!} />; const given = v.mode === 'direct' || v.mode === 'subcontract'; const guide = Boolean(v.guide_limits?.trim() || v.guide_attachments?.trim());
  return (
    <>
      <Form.Item name="service" label="Service" rules={need('Service')}><Select placeholder="Select" showSearch={searchBox(choices.length)} options={choices} /></Form.Item>
      <Form.Item name="payer_id" label="Health plan or payer" rules={need('Health plan or payer')}><LookupInput object="payer" initialLabel={line?.payer} onPick={() => form.setFieldValue('contract_id', undefined)} /></Form.Item>
      <Form.Item name="mode" label="How the service is provided" rules={need('How the service is provided')}><Choose options={[{ value: 'direct', label: 'Our staff' }, { value: 'subcontract', label: 'Subcontractor' }, { value: 'referral_only', label: 'Referral only' }]} /></Form.Item>
      {given && (
        <>
          {v.mode === 'subcontract' && <Form.Item name="subcontractor" label="Subcontractor" rules={need('Subcontractor')}><Input maxLength={160} /></Form.Item>}
          <Form.Item name="contract_id" label="Contract" rules={need('Contract')} extra={v.payer_id ? undefined : 'Select the health plan first.'}><LookupInput key={v.payer_id ?? 'none'} disabled={!v.payer_id} object="payer_contract" initialLabel={line?.payer_id === v.payer_id ? line?.contract ?? undefined : undefined} filters={[{ field: 'payer_id', op: 'eq', value: v.payer_id }]} /></Form.Item>
          <Form.Item name="contract_evidence" label="Where the contract names this service" rules={need('Where the contract names this service')}><Input maxLength={200} placeholder="Document, section or amendment" /></Form.Item>
          <Form.Item name="approval_reference" label="Plan approval reference" rules={need('Plan approval reference')}><Input maxLength={120} /></Form.Item>
          <div className="pr-pair"><Form.Item name="effective_from" label="Effective from" rules={need('Effective from')}>{f('effective_from')}</Form.Item><Form.Item name="effective_to" label="Effective to" rules={[{ validator: (_, to) => (to && v.effective_from && to < v.effective_from ? Promise.reject(new Error('Effective to can’t be before Effective from.')) : Promise.resolve()) }]}>{f('effective_to')}</Form.Item></div>
          <Form.Item name="counties" label="Counties" extra="Leave empty when the contract names no county.">{f('counties')}</Form.Item>
          <Form.Item name="site_id" label="Site" extra="Leave empty when the contract covers every site."><LookupInput object="site" initialLabel={line?.site ?? undefined} /></Form.Item>
        </>
      )}
      <Form.Item name="election" label="Does the plan offer this service?" extra={v.service === 'field_medicine' && v.election !== 'yes' ? 'Until this is known, no case is enrolled in Field Medicine. Care can still be recorded.' : undefined}><Choose options={[{ value: 'yes', label: 'Yes' }, { value: 'no', label: 'No' }, { value: 'unknown', label: 'Unknown' }]} /></Form.Item>
      <Form.Item name="offer" label="On the plan’s published list"><Select allowClear placeholder="Not checked" options={[{ value: 'offered', label: 'Offered' }, { value: 'from_date', label: 'Offered from a later date' }, { value: 'blank', label: 'Blank or a dash' }]} /></Form.Item>
      {v.offer && <><Form.Item name="offer_text" label="Words on the list"><Input maxLength={120} /></Form.Item><div className="pr-pair"><Form.Item name="offer_source" label="List" rules={need('List')}><Input maxLength={240} placeholder="Name of the list" /></Form.Item><Form.Item name="offer_date" label="Date of the list" rules={need('Date of the list')}>{f('offer_date')}</Form.Item></div></>}
      <Form.Item name="guide_limits" label="Limits in the plan’s guide" extra="Staff see this on the case as not confirmed. It never stops a step."><Input.TextArea autoSize={{ minRows: 2, maxRows: 8 }} /></Form.Item>
      <Form.Item name="guide_attachments" label="Attachments in the plan’s guide"><Input.TextArea autoSize={{ minRows: 2, maxRows: 8 }} placeholder="One on each line" /></Form.Item>
      {guide && <><div className="pr-pair"><Form.Item name="guide_source" label="Guide" rules={need('Guide')}><Input maxLength={240} placeholder="Name of the guide" /></Form.Item><Form.Item name="guide_date" label="Date of the guide" rules={need('Date of the guide')}>{f('guide_date')}</Form.Item></div><Form.Item name="guide_document_id" label="Stored guide"><LookupInput object="document" initialLabel={line?.guide_document ?? undefined} /></Form.Item></>}
      <Form.Item name="notes" label="Notes"><Input.TextArea autoSize={{ minRows: 2, maxRows: 8 }} /></Form.Item>
    </>
  );
}
