// Bringing questions into the builder: from a saved form file, a spreadsheet of questions, or the fillable boxes of a PDF. Each is a proposal shown
// first; nothing changes until it is accepted, and Undo takes it back.
import { App, Button, Checkbox, Modal, Select, Upload } from 'antd';
import { useState } from 'react';
import { useQuery } from '@tanstack/react-query';
import { api } from '../../../lib/api';
import { Choose } from '../../../ui/Choose';
import { Icon } from '../../../ui/Icon';
import { errorText, type FormDetail } from '../api';
import { allFields, checkDefinition, type FormDefinition, type FormField } from '../forms-eval';
import { text, typeLabel, uniqueKey } from './defs';
import { act } from './Extras';
import type { Mutate } from './FieldProperties';

type Source = 'file' | 'sheet' | 'pdf';
interface Proposal { control?: string; field: FormField }

/** A spreadsheet to fill in: one question a line, choices separated by a bar. */
const SAMPLE = [
  ['page', 'section', 'label', 'label_es', 'type', 'choices', 'required', 'help'],
  ['About you', 'Today', 'What should we call you?', '¿Cómo le llamamos?', 'short text', '', 'yes', ''],
  ['About you', 'Today', 'How did you sleep?', '¿Cómo durmió?', 'single choice', 'Well|Badly', '', 'Think of last night.'],
  ['About you', 'Today', 'Do you need a ride?', '¿Necesita transporte?', 'yes no', '', '', ''],
  ['About you', 'Today', 'When can we call?', '¿Cuándo podemos llamar?', 'date', '', '', ''],
];
const sample = () => {
  const link = document.createElement('a');
  link.href = URL.createObjectURL(new Blob([`\uFEFF${SAMPLE.map((row) => row.map((cell) => `"${cell.replace(/"/g, '""')}"`).join(',')).join('\n')}`], { type: 'text/csv;charset=utf-8' }));
  link.download = 'questions-sample.csv';
  link.click();
  URL.revokeObjectURL(link.href);
};

export function ImportModal({ open, onClose, formId, def, mutate, onSaved }: { open: boolean; onClose: () => void; formId: string; def: FormDefinition; mutate: Mutate; onSaved: (next: FormDetail) => void }) {
  const { message } = App.useApp();
  const [source, setSource] = useState<Source>('sheet');
  const [pages, setPages] = useState<FormDefinition['pages'] | null>(null);
  const [proposals, setProposals] = useState<Proposal[]>([]);
  const [off, setOff] = useState<Set<number>>(new Set());
  const [pdf, setPdf] = useState<string | null>(null);
  const [busy, setBusy] = useState(false);
  const [whole, setWhole] = useState<FormDefinition | null>(null);
  const [replace, setReplace] = useState(false);
  const pdfs = useQuery({ queryKey: ['clinical', 'pdf-documents'], queryFn: () => api<{ documents: Array<{ id: string; name: string; mime: string }> }>('/api/documents?pageSize=100'), enabled: open && source === 'pdf' });
  const reset = () => { setWhole(null); setReplace(false); setPages(null); setProposals([]); setOff(new Set()); setPdf(null); };
  const close = () => { reset(); onClose(); };
  const readJson = async (file: File) => {
    try {
      const parsed = JSON.parse(await file.text()) as { definition?: FormDefinition } & FormDefinition;
      const incoming = { ...(parsed.definition ?? parsed), key: def.key } as FormDefinition;
      const found = checkDefinition(incoming);
      if (found.length) throw new Error(found.slice(0, 3).join(' '));
      setPages(incoming.pages); setWhole(incoming);
    } catch (e) { message.error(e instanceof SyntaxError ? 'That is not a form file.' : errorText(e)); }
  };
  const readSheet = async (file: File) => {
    const body = new FormData(); body.append('file', file, file.name);
    try { setPages((await api<{ pages: FormDefinition['pages'] }>('/api/forms/questions-file', { method: 'POST', body })).pages); }
    catch (e) { message.error(errorText(e)); }
  };
  const readPdf = async (id: string) => {
    setPdf(id); setBusy(true);
    try { setProposals((await api<{ proposals: Proposal[] }>(`/api/forms/pdf-questions/${id}`)).proposals); setOff(new Set()); }
    catch (e) { setProposals([]); message.error(errorText(e)); }
    finally { setBusy(false); }
  };
  const found = pages ? pages.flatMap((p) => p.sections.flatMap((s) => s.fields)).map((field) => ({ field })) : proposals;
  const accept = async () => {
    if (replace && whole) {
      mutate((draft) => { for (const k of Object.keys(draft)) delete (draft as unknown as Record<string, unknown>)[k]; Object.assign(draft, { ...whole, key: def.key }); });
      message.success('The form was replaced. Undo restores the previous one.');
      return close();
    }
    const keep = found.filter((_, i) => !off.has(i));
    const taken = new Set(allFields(def).map((f) => f.key));
    const added: Array<{ field: string; control: string }> = [];
    const fresh = keep.map((p) => { const key = uniqueKey(p.field.key, taken); taken.add(key); if ((p as Proposal).control) added.push({ field: key, control: (p as Proposal).control! }); return { ...p.field, key }; });
    mutate((draft) => {
      if (pages) {
        const names = new Set(fresh.map((f) => f.key)); let i = 0;
        for (const page of pages) draft.pages.push({ ...page, key: uniqueKey(page.key, draft.pages.map((p) => p.key)), sections: page.sections.map((s) => ({ ...s, fields: s.fields.map(() => fresh[i++]!).filter((f) => f && names.has(f.key)) })) });
        // A blank form keeps no empty first page in front of what was brought in.
        draft.pages = draft.pages.filter((p) => p.sections.some((s) => s.fields.length) || !fresh.length);
      } else draft.pages.at(-1)!.sections.at(-1)!.fields.push(...fresh);
    });
    // The PDF is remembered, so that completed forms can be written back into it.
    if (pdf && added.length) { try { onSaved(await act<FormDetail>('save_form_rules', { form_id: formId, rules: {}, pdf: { documentId: pdf, fields: added } })); } catch (e) { message.error(errorText(e)); } }
    message.success(`${keep.length} question${keep.length === 1 ? '' : 's'} added`);
    close();
  };
  return (
    <Modal title="Import questions" open={open} onCancel={close} okText={replace ? 'Replace form' : 'Add questions'} okButtonProps={{ disabled: !replace && found.length - off.size === 0 }} onOk={() => void accept()} width={640} destroyOnHidden>
      <Choose label="Import from" value={source} onChange={(v) => { setSource(v); reset(); }} options={[{ value: 'sheet', label: 'Spreadsheet' }, { value: 'pdf', label: 'PDF' }, { value: 'file', label: 'Form file' }]} />
      <div className="clb-import">
        {source === 'sheet' && <><Upload accept=".csv,.xlsx" showUploadList={false} beforeUpload={(f) => { void readSheet(f); return false; }}><Button icon={<Icon name="upload" />}>Choose CSV or Excel file</Button></Upload><Button type="link" onClick={sample}>Download sample file</Button></>}
        {source === 'file' && <Upload accept=".json,application/json" showUploadList={false} beforeUpload={(f) => { void readJson(f); return false; }}><Button icon={<Icon name="upload" />}>Choose form file</Button></Upload>}
        {source === 'pdf' && <Select aria-label="PDF in Documents" className="ss-full" placeholder="Choose a PDF in Documents" loading={pdfs.isFetching || busy} showSearch={{ optionFilterProp: 'label' }} value={pdf} onChange={(v: string) => void readPdf(v)} notFoundContent="No PDF documents" options={(pdfs.data?.documents ?? []).filter((d) => d.mime === 'application/pdf').map((d) => ({ value: d.id, label: d.name }))} />}
      </div>
      {source === 'file' && whole && <Checkbox checked={replace} onChange={(e) => setReplace(e.target.checked)}>Replace this form, including rules and scores, with the file</Checkbox>}
      {found.length > 0 && !replace && (
        <ul className="clb-proposals">
          {found.map((p, i) => <li key={i}><Checkbox checked={!off.has(i)} onChange={(e) => setOff((s) => { const next = new Set(s); if (e.target.checked) next.delete(i); else next.add(i); return next; })}>{text(p.field.label)}</Checkbox><span>{typeLabel(p.field.type)}</span></li>)}
        </ul>
      )}
    </Modal>
  );
}
