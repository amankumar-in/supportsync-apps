// The properties of the chosen box on the page. Precedent: the field panel of DocuSign.
import { Button, Checkbox, Input, InputNumber, Select } from 'antd';
import { Miss } from './Miss';
import type { FieldProps, FieldType } from './types';

export interface Box { local: string; signer: string; type: FieldType; page: number; x: number; y: number; w: number; h: number; required: boolean; label: string; choice?: string | null; name: string; props: FieldProps }
export const FIELD_LABEL: Record<FieldType, string> = { signature: 'Signature', initials: 'Initials', date: 'Date signed', name: 'Name', email: 'Email', company: 'Company', title: 'Title', text: 'Text', number: 'Number', checkbox: 'Checkbox', radio: 'Single choice', dropdown: 'Dropdown', attachment: 'Attachment', formula: 'Formula', approval: 'Approve or decline', note: 'Note', drawing: 'Drawing', payment: 'Payment' };

const PREFILL = [['member.first_name', 'First name'], ['member.last_name', 'Last name'], ['member.date_of_birth', 'Date of birth'], ['member.phone', 'Phone'], ['member.email', 'Email'], ['member.preferred_name', 'Preferred name'], ['member.street', 'Street'], ['member.city', 'City'], ['member.zip', 'ZIP'], ['member.cin', 'Medi-Cal ID (CIN)'], ['episode.number', 'Episode number']].map(([value, label]) => ({ value: value!, label: label! }));
const WRITABLE = ['member.phone', 'member.email', 'member.preferred_name', 'member.street', 'member.city', 'member.zip'];
const EMPTY_START: FieldType[] = ['signature', 'initials', 'name', 'date', 'attachment', 'approval', 'formula', 'checkbox', 'drawing', 'payment'];
const CHECKS = [['email', 'Email address'], ['date', 'Date'], ['number', 'Number'], ['ssn4', 'Last 4 digits'], ['zip', 'ZIP code'], ['pattern', 'Pattern']].map(([value, label]) => ({ value: value!, label: label! }));

/** The answers a box can give, when it can only give some. */
export const answersFor = (b?: Pick<Box, 'type' | 'props'>): Array<{ value: string; label: string }> | null => (b?.type === 'checkbox' ? [{ value: 'true', label: 'Checked' }] : b?.type === 'approval' ? ['Approved', 'Not approved'].map((v) => ({ value: v, label: v })) : b?.type === 'radio' || b?.type === 'dropdown' ? (b.props.options ?? []).map((v) => ({ value: v, label: v })) : null);
/** What a sender sees a box called in a list. */
export const nameOf = (b: Pick<Box, 'label' | 'type' | 'page'>) => b.label || `${FIELD_LABEL[b.type]}, page ${b.page}`;

export function FieldPanel({ refused, box, boxes, recipients, pages, onPatch, onCopy, onEveryPage, onRemove }: { /** The server refused the last save: what is empty is marked. */ refused?: boolean; box: Box; boxes: Box[]; recipients: Array<{ value: string; label: string }>; pages: number; onPatch: (patch: Partial<Box>) => void; onCopy: () => void; onEveryPage: () => void; onRemove: () => void }) {
  const set = (p: Partial<FieldProps>) => onPatch({ props: { ...box.props, ...p } });
  const others = boxes.filter((b) => b.name && b.local !== box.local);
  const red = (empty: boolean) => (refused && empty ? ('error' as const) : undefined);
  const fixed = box.type === 'signature' || box.type === 'date' || box.type === 'note';
  /** The answers a box can give, when it can only give some: nobody types a stored value to set a condition. */
  const answersOf = (name?: string) => answersFor(others.find((o) => o.name === name));
  return (
    <div className="sg-props l-flex l-col l-g12" role="group" aria-label={`${FIELD_LABEL[box.type]} field`}>
      <label>For<Select size="small" value={box.signer} onChange={(v) => onPatch({ signer: v })} options={recipients} /></label>
      {!fixed && <>
        <label>Label<Input size="small" value={box.label} maxLength={120} onChange={(e) => onPatch({ label: e.target.value })} /></label>
        <Checkbox checked={box.required} onChange={(e) => onPatch({ required: e.target.checked })}>Required</Checkbox>
        <label>Field name<Input size="small" value={box.name} maxLength={40} onChange={(e) => onPatch({ name: e.target.value })} /></label>
        <label>Help text<Input size="small" value={box.props.tooltip ?? ''} maxLength={200} onChange={(e) => set({ tooltip: e.target.value })} /></label>
      </>}
      {(box.type === 'radio' || box.type === 'dropdown') && <label>Options<Select size="small" status={red((box.props.options ?? []).length < 2)} mode="tags" open={false} suffix={null} value={box.props.options ?? []} onChange={(v) => set({ options: v })} /><Miss on={Boolean(refused) && (box.props.options ?? []).length < 2} text="Add at least two choices." /></label>}
      {box.type === 'payment' && <label>Amount<InputNumber size="small" className="ss-full" prefix="$" min={0.01} max={100000} precision={2} status={red(!box.props.amount)} value={box.props.amount ?? null} onChange={(v) => set({ amount: v ?? undefined })} /><Miss on={Boolean(refused) && !box.props.amount} text="Amount is required." /></label>}
      {box.type === 'formula' && <label>Formula<Input size="small" status={red(!box.props.formula?.trim())} value={box.props.formula ?? ''} placeholder="visits * 2" onChange={(e) => set({ formula: e.target.value })} /><Miss on={Boolean(refused) && !box.props.formula?.trim()} text="Formula is required." /></label>}
      {box.type === 'note' && <label>Note text<Input size="small" status={red(!box.props.value?.trim())} value={box.props.value ?? ''} maxLength={500} onChange={(e) => set({ value: e.target.value })} /><Miss on={Boolean(refused) && !box.props.value?.trim()} text="Note text is required." /></label>}
      {!EMPTY_START.includes(box.type) && box.type !== 'note' && <>
        <label>Fill from record<Select size="small" allowClear value={box.props.prefill || undefined} onChange={(v) => set({ prefill: v, writeback: false })} options={PREFILL} /></label>
        {!box.props.prefill && <label>Starts with<Input size="small" value={box.props.value ?? ''} maxLength={500} onChange={(e) => set({ value: e.target.value })} /></label>}
        <Checkbox checked={Boolean(box.props.readOnly)} onChange={(e) => set({ readOnly: e.target.checked })}>Read-only</Checkbox>
        {WRITABLE.includes(box.props.prefill ?? '') && <Checkbox checked={Boolean(box.props.writeback)} onChange={(e) => set({ writeback: e.target.checked })}>Offer to save changes to the record</Checkbox>}
        {(box.type === 'text' || box.type === 'company' || box.type === 'title') && <>
          <label>Check<Select size="small" allowClear value={box.props.validation ?? undefined} onChange={(v) => set({ validation: v ?? null })} options={CHECKS} /></label>
          {box.props.validation === 'pattern' && <label>Pattern<Input size="small" status={red(!box.props.pattern)} value={box.props.pattern ?? ''} onChange={(e) => set({ pattern: e.target.value })} /><Miss on={Boolean(refused) && !box.props.pattern} text="Pattern is required." /></label>}
          <label>Character limit<InputNumber size="small" min={1} max={500} value={box.props.maxLength ?? null} onChange={(v) => set({ maxLength: v ?? undefined })} /></label>
        </>}
      </>}
      {box.type !== 'signature' && others.length > 0 && <>
        <label>Show only when<Select size="small" allowClear value={box.props.showWhen?.field} onChange={(v) => set({ showWhen: v ? { field: v, value: answersOf(v)?.[0]?.value ?? '' } : null })} options={others.map((b) => ({ value: b.name, label: nameOf(b) }))} /></label>
        {box.props.showWhen && <label>{answersOf(box.props.showWhen.field) ? 'Is' : 'Equals'}{answersOf(box.props.showWhen.field)
          ? <Select size="small" value={box.props.showWhen.value || undefined} onChange={(v) => set({ showWhen: { field: box.props.showWhen!.field, value: v } })} options={answersOf(box.props.showWhen.field)!} />
          : <Input size="small" value={box.props.showWhen.value} onChange={(e) => set({ showWhen: { field: box.props.showWhen!.field, value: e.target.value } })} />}</label>}
      </>}
      <div className="l-flex l-wrap l-g8">
        <Button size="small" onClick={onCopy}>Copy</Button>
        {pages > 1 && <Button size="small" onClick={onEveryPage}>Repeat on all pages</Button>}
        <Button size="small" danger onClick={onRemove}>Remove</Button>
      </div>
    </div>
  );
}
