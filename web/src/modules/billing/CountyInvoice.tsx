// The invoice a signed county contract asks for: its columns in order, each filled from the service record or with a fixed value. Which classes go on it and with
// how many units is decided on the county referral, not here (BILL-137).
import { Button, Dropdown, Form, Input, Select, Skeleton } from 'antd';
import { useQuery } from '@tanstack/react-query';
import { useState } from 'react';
import { Icon } from '../../ui/Icon';
import { act } from '../cards/data';
import type { Contract } from './setupData';
import { EditableFacts } from './setupShared';
import { count, FormDialog, LoadError, required } from './shared';

interface Column { value: string; label: string; text?: string }
interface CountyFormat { name: string; reference: string; columns: Column[] }
const START: Array<[string, string]> = [['invoice_number', 'Invoice number'], ['service_date', 'Date of service'], ['member_name', 'Participant'], ['service', 'Service'], ['attendance', 'Attendance'], ['units', 'Units'], ['unit_price', 'Rate'], ['amount', 'Amount']];

export function CountyInvoice({ contract, canEdit, onSaved }: { contract: Contract; canEdit: boolean; onSaved: () => void }) {
  const [open, setOpen] = useState(false); const format = (contract.invoice_format as CountyFormat | null | undefined) ?? null;
  return (
    <EditableFacts title="County invoice" onEdit={canEdit && (() => setOpen(true))} editLabel={format ? 'Edit' : 'Add format'} items={format ? [['Format', `${format.name}, ${count(format.columns.length, 'column')}`], ['Contract and exhibit', format.reference]] : [['Format', <span key="f">None. Claims are on hold until the county’s format is entered.</span>]]}>
      {open && <CountyFormatDialog contract={contract} format={format} onSaved={onSaved} onClose={() => setOpen(false)} />}
    </EditableFacts>
  );
}

function CountyFormatDialog({ contract, format, onSaved, onClose }: { contract: Contract; format: CountyFormat | null; onSaved: () => void; onClose: () => void }) {
  const known = useQuery({ queryKey: ['billing', 'invoice-elements'], queryFn: () => act<{ county: Array<{ value: string; label: string }> }>('get_invoice_elements', {}), staleTime: 600_000 });
  const save = async (next: CountyFormat | null) => { await act('set_county_invoice_format', { contract_id: contract.id, format: next }); onSaved(); };
  if (!known.data) return <FormDialog wide title="County invoice format" ok="Save" disabled onSave={() => Promise.resolve()} onClose={onClose}>{known.error ? <LoadError error={known.error} onRetry={() => void known.refetch()} title="Couldn’t load the column options" /> : <Skeleton active />}</FormDialog>;
  const words = known.data.county;
  return (
    <FormDialog<CountyFormat> key="ready" wide title="County invoice format" ok="Save" onClose={onClose} initial={format ?? { reference: contract.contract_reference ?? '', columns: START.map(([value, label]) => ({ value, label })) }}
      onSave={(v) => save({ name: v.name.trim(), reference: v.reference.trim(), columns: v.columns.map((c) => ({ value: c.value, label: c.label.trim(), ...(c.value === 'fixed' ? { text: c.text?.trim() ?? '' } : {}) })) })}
      extra={format ? <Button type="text" danger onClick={() => { void save(null).then(onClose); }}>Remove format</Button> : undefined}>
      <div className="bl-two"><Form.Item name="name" label="Name of the county’s format" rules={[required('Name')]}><Input maxLength={120} /></Form.Item><Form.Item name="reference" label="Signed contract and exhibit" rules={[required('Contract')]}><Input maxLength={300} /></Form.Item></div>
      <Form.List name="columns" rules={[{ validator: (_, v: Column[] | undefined) => (v?.some((c) => c?.value === 'amount') ? Promise.resolve() : Promise.reject(new Error('An invoice needs an amount column.'))) }]}>{(fields, { add, remove, move }, { errors }) => (
        <>
          <h3>Columns, in order</h3>
          <ol className="bl-columns">
            {fields.map((f, i) => (
              <li key={f.key}>
                <Form.Item name={[f.name, 'label']} rules={[required('Heading')]}><Input aria-label={`Heading of column ${i + 1}`} placeholder="Heading" maxLength={120} /></Form.Item>
                <Form.Item name={[f.name, 'value']} rules={[{ required: true, message: 'Select the column content.' }]}><Select showSearch={{ optionFilterProp: 'label' }} aria-label={`Content of column ${i + 1}`} placeholder="Value" options={words} /></Form.Item>
                <Dropdown trigger={['click']} menu={{ items: [{ key: 'up', label: 'Move up', disabled: i === 0, onClick: () => move(i, i - 1) }, { key: 'down', label: 'Move down', disabled: i === fields.length - 1, onClick: () => move(i, i + 1) }, { key: 'remove', label: 'Remove', danger: true, disabled: fields.length === 1, onClick: () => remove(f.name) }] }}><Button icon={<Icon name="more" />} aria-label={`More actions for column ${i + 1}`} /></Dropdown>
                <Form.Item noStyle shouldUpdate>{({ getFieldValue }) => (getFieldValue(['columns', f.name, 'value']) === 'fixed' ? <Form.Item name={[f.name, 'text']} rules={[required('Text')]}><Input aria-label={`Text of column ${i + 1}`} placeholder="Always this text" maxLength={200} /></Form.Item> : null)}</Form.Item>
              </li>
            ))}
          </ol>
          <Form.ErrorList errors={errors} />
          <Button icon={<Icon name="plus" />} onClick={() => add({ label: '', value: undefined })}>Add column</Button>
        </>
      )}</Form.List>
    </FormDialog>
  );
}
