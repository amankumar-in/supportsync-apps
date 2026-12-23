// A health plan's own invoice template: the columns the plan confirmed, each filled from one DHCS element or with a fixed value. A DHCS element can be
// renamed and moved, never left out (BILL-135). Without a template the invoice goes in the DHCS layout.
import { Button, Dropdown, Form, Input, Skeleton } from 'antd';
import { useQuery } from '@tanstack/react-query';
import { DateInput } from '../../platform/FieldInput';
import { Icon } from '../../ui/Icon';
import { act } from '../cards/data';
import { FormDialog, LoadError, required } from './shared';

export interface InvoiceTemplate { name: string; confirmed_on: string; reference: string; columns: Array<{ element?: string; label: string; value?: string }> }

export function InvoiceTemplateDialog({ template, onSave, onClose }: { template: InvoiceTemplate | null; onSave: (t: InvoiceTemplate | null) => Promise<unknown>; onClose: () => void }) {
  const known = useQuery({ queryKey: ['billing', 'invoice-elements'], queryFn: () => act<{ dhcs: string[] }>('get_invoice_elements', {}), staleTime: 600_000 });
  if (!known.data) return <FormDialog wide title="Invoice template" ok="Save" disabled onSave={() => Promise.resolve()} onClose={onClose}>{known.error ? <LoadError error={known.error} onRetry={() => void known.refetch()} title="Could not load the invoice elements" /> : <Skeleton active />}</FormDialog>;
  return (
    <FormDialog<InvoiceTemplate> key="ready" wide title="Invoice template" ok="Save" onClose={onClose} initial={template ?? { columns: known.data.dhcs.map((e) => ({ element: e, label: e })) } as Partial<InvoiceTemplate>} onSave={(v) => onSave({ ...v, columns: v.columns.map((c) => (c.element ? { element: c.element, label: c.label.trim() } : { label: c.label.trim(), value: c.value?.trim() ?? '' })) })}
      extra={template ? <Button type="text" danger onClick={() => { void onSave(null).then(onClose); }}>Use the DHCS layout</Button> : undefined}>
      <Form.Item name="name" label="Name of the plan’s template" rules={[required('Name')]}><Input maxLength={120} /></Form.Item>
      <div className="bl-two"><Form.Item name="confirmed_on" label="Confirmed by the plan on" rules={[{ required: true, message: 'Date is required.' }]}><DateInput /></Form.Item><Form.Item name="reference" label="Where the confirmation is kept" rules={[required('Reference')]}><Input maxLength={300} /></Form.Item></div>
      <Form.List name="columns">{(fields, { add, remove, move }) => (
        <>
          <h3>Columns, in order</h3>
          <ol className="bl-columns">
            {fields.map((f, i) => (
              <li key={f.key}>
                <Form.Item noStyle shouldUpdate>{({ getFieldValue }) => {
                  const element = getFieldValue(['columns', f.name, 'element']) as string | undefined;
                  return (
                    <>
                      <Form.Item name={[f.name, 'element']} hidden><Input /></Form.Item>
                      <Form.Item name={[f.name, 'label']} rules={[required('Heading')]} extra={element && element !== getFieldValue(['columns', f.name, 'label']) ? element : undefined}><Input aria-label={`Heading of column ${i + 1}`} placeholder="Heading" maxLength={120} /></Form.Item>
                      {!element && <Form.Item name={[f.name, 'value']}><Input aria-label={`Value of column ${i + 1}`} placeholder="Always this value" maxLength={200} /></Form.Item>}
                      <Dropdown trigger={['click']} menu={{ items: [{ key: 'up', label: 'Move up', disabled: i === 0, onClick: () => move(i, i - 1) }, { key: 'down', label: 'Move down', disabled: i === fields.length - 1, onClick: () => move(i, i + 1) }, { key: 'first', label: 'Move to the start', disabled: i === 0, onClick: () => move(i, 0) }, { key: 'last', label: 'Move to the end', disabled: i === fields.length - 1, onClick: () => move(i, fields.length - 1) }, ...(element ? [] : [{ key: 'remove', label: 'Remove', danger: true, onClick: () => remove(f.name) }])] }}><Button aria-label={`Steps for column ${i + 1}`} icon={<Icon name="more" />} /></Dropdown>
                    </>
                  );
                }}</Form.Item>
              </li>
            ))}
          </ol>
          <Button icon={<Icon name="plus" />} onClick={() => add({ label: '', value: '' })}>Add column</Button>
        </>
      )}</Form.List>
    </FormDialog>
  );
}
