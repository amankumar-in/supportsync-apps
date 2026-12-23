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

const FIELDS = ['service', 'payer_id', 'mode', 'counties', 'site_id', 'contract_id', 'contract_evidence', 'approval_reference', 'subcontractor', 'effective_from', 'effective_to', 'offer', 'offer_text', 'offer_source', 'offer_date', 'notes'] as const;
const GIVEN = ['counties', 'site_id', 'contract_id', 'contract_evidence', 'approval_reference', 'subcontractor', 'effective_from', 'effective_to'];

export function ServicePanel({ line, choices, canEdit, onClose }: { line: Line | null; choices: Array<{ value: string; label: string }>; canEdit: boolean; onClose: () => void }) {
  const save = useSaveRecord('program_service'); const remove = useDeleteRecord('program_service'); const { can } = useMeta(); const client = useQueryClient(); const { message, modal } = App.useApp(); const [removing, setRemoving] = useState(false);
  const run = (v: Values) => {
    // What belongs to a contract or to the plan's list goes when that part no longer applies.
    const values = Object.fromEntries(FIELDS.map((k) => [k, (v.mode === 'referral_only' && GIVEN.includes(k)) || (k === 'subcontractor' && v.mode !== 'subcontract') || (!v.offer && ['offer_text', 'offer_source', 'offer_date'].includes(k)) ? null : v[k] ?? null]));
    return save.mutateAsync({ id: line?.id, values });
  };
  const drop = () => modal.confirm({
    title: 'Remove this service?', content: `${line!.label} with ${line!.payer} can then only be referred out. New cases cannot be enrolled in it.`, okText: 'Remove', okButtonProps: { danger: true },
    onOk: async () => { setRemoving(true); try { await remove.mutateAsync(line!.id); await client.invalidateQueries(); void message.success('Service removed'); onClose(); } catch (e) { void message.error(e instanceof Error ? e.message : 'The service could not be removed.'); setRemoving(false); } },
  });
  return (
    <FormPanel title={line ? line.label : 'Add service'} ok={line ? 'Save service' : 'Add service'} done={line ? 'Service saved' : 'Service added'} readOnly={!canEdit} onClose={onClose} run={run}
      initial={line ? Object.fromEntries(FIELDS.map((k) => [k, line[k] ?? undefined])) : { service: choices.length === 1 ? choices[0]!.value : undefined }}
      left={line && can('program_service.delete') && <Button danger loading={removing} onClick={drop}>Remove</Button>}>
      <Fields line={line} choices={choices} />
    </FormPanel>
  );
}

function Fields({ line, choices }: { line: Line | null; choices: Array<{ value: string; label: string }> }) {
  const form = Form.useFormInstance(); const v = (Form.useWatch([], form) ?? {}) as Values; const { field } = useMeta(); const f = (k: string) => <FieldInput field={field('program_service', k)!} />; const given = v.mode === 'direct' || v.mode === 'subcontract';
  return (
    <>
      <Form.Item name="service" label="Service" rules={need('Service')}><Select placeholder="Select" showSearch={searchBox(choices.length)} options={choices} /></Form.Item>
      <Form.Item name="payer_id" label="Health plan or payer" rules={need('Health plan or payer')}><LookupInput object="payer" initialLabel={line?.payer} onPick={() => form.setFieldValue('contract_id', undefined)} /></Form.Item>
      <Form.Item name="mode" label="Who gives the service" rules={need('Who gives the service')}><Choose options={[{ value: 'direct', label: 'Agency' }, { value: 'subcontract', label: 'Subcontractor' }, { value: 'referral_only', label: 'Referral only' }]} /></Form.Item>
      {given && (
        <>
          {v.mode === 'subcontract' && <Form.Item name="subcontractor" label="Subcontractor" rules={need('Subcontractor')}><Input maxLength={160} /></Form.Item>}
          <Form.Item name="contract_id" label="Contract" rules={need('Contract')} extra={v.payer_id ? undefined : 'Select the health plan first.'}><LookupInput key={v.payer_id ?? 'none'} disabled={!v.payer_id} object="payer_contract" initialLabel={line?.payer_id === v.payer_id ? line?.contract ?? undefined : undefined} filters={[{ field: 'payer_id', op: 'eq', value: v.payer_id }]} /></Form.Item>
          <Form.Item name="contract_evidence" label="Where the contract names this service" rules={need('Where the contract names this service')}><Input maxLength={200} placeholder="Document, section or amendment" /></Form.Item>
          <Form.Item name="approval_reference" label="Plan approval reference"><Input maxLength={120} /></Form.Item>
          <div className="pr-pair"><Form.Item name="effective_from" label="Effective from" rules={need('Effective from')}>{f('effective_from')}</Form.Item><Form.Item name="effective_to" label="Effective to" rules={[{ validator: (_, to) => (to && v.effective_from && to < v.effective_from ? Promise.reject(new Error('Effective to can’t be before Effective from.')) : Promise.resolve()) }]}>{f('effective_to')}</Form.Item></div>
          <Form.Item name="counties" label="Counties" extra="Leave empty when the contract names no county.">{f('counties')}</Form.Item>
          <Form.Item name="site_id" label="Site" extra="Leave empty when the contract covers every site."><LookupInput object="site" initialLabel={line?.site ?? undefined} /></Form.Item>
        </>
      )}
      <Form.Item name="offer" label="In the plan’s published list"><Select allowClear placeholder="Not recorded" options={[{ value: 'offered', label: 'Offered' }, { value: 'from_date', label: 'Offered from a later date' }, { value: 'blank', label: 'Not stated (blank or a dash)' }]} /></Form.Item>
      {v.offer && <><Form.Item name="offer_text" label="As printed"><Input maxLength={120} /></Form.Item><div className="pr-pair"><Form.Item name="offer_source" label="List" rules={need('List')}><Input maxLength={240} placeholder="Name of the list" /></Form.Item><Form.Item name="offer_date" label="Date of the list" rules={need('Date of the list')}>{f('offer_date')}</Form.Item></div></>}
      <Form.Item name="notes" label="Notes"><Input.TextArea autoSize={{ minRows: 2, maxRows: 8 }} /></Form.Item>
    </>
  );
}
