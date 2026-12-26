// The form on paper: the header and footer of the printed page beside a true sample of it, and the agency's own PDF with the place of every answer
// and signature on its pages. Precedents: Jotform PDF Editor (summary page) and its uploaded PDF forms; DocuSign prepare page for the canvas.
import { useQuery } from '@tanstack/react-query';
import { App, Button, Checkbox, Form, Input, InputNumber, Modal, Select } from 'antd';
import { useRef, useState, type KeyboardEvent, type PointerEvent } from 'react';
import '../../../styles/documents-sign.css';
import { fetchBytes, contentPath } from '../../documents/api';
import { PdfPages, type PageInfo } from '../../documents/PdfPages';
import { Choose } from '../../../ui/Choose';
import { Columns, Fold, Nothing, Notice, Section, Side } from '../../../ui/Page';
import { errorText, type FormDetail, type FormRow } from '../api';
import { allFields, type FormDefinition, type FormField } from '../forms-eval';
import { text } from './defs';
import { act } from './Extras';
import { useAgencyFiles } from './FieldProperties';

interface Print { heading?: string; subheading?: string; footer?: string; logo?: boolean; logoAt?: 'left' | 'center' | 'right'; pages?: boolean; details?: boolean }
interface Place { field: string; control?: string; page?: number; x?: number; y?: number; w?: number; h?: number; option?: string; size?: number }
interface PdfMap { documentId: string; fields: Place[] }
type Box = Place & { local: string };

const rulesOf = (form: FormRow) => ((form as unknown as { rules?: { print?: Print | null; pdf?: PdfMap | null } | null }).rules ?? {});
const post = (path: string, body: unknown) => fetchBytes(path, { method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify(body) }).then((f) => f.data);
const clamp = (v: number, min: number, max: number) => Math.min(max, Math.max(min, v));

export function PdfPanel({ form, def, disabled, onSaved }: { form: FormRow; def: FormDefinition; disabled?: boolean; onSaved: (next: FormDetail) => void }) {
  const [part, setPart] = useState<'page' | 'own'>(rulesOf(form).pdf ? 'own' : 'page');
  return (
    <>
      <div className="ss-gap-bottom"><Choose label="Print as" value={part} onChange={setPart} options={[{ value: 'page', label: 'Standard page' }, { value: 'own', label: 'Your own PDF' }]} /></div>
      {part === 'page' ? <PageDesign form={form} disabled={disabled} onSaved={onSaved} /> : <OwnPdf form={form} def={def} disabled={disabled} onSaved={onSaved} />}
    </>
  );
}

function PageDesign({ form, disabled, onSaved }: { form: FormRow; disabled?: boolean; onSaved: (next: FormDetail) => void }) {
  const { message } = App.useApp();
  const saved = rulesOf(form).print ?? {};
  const [print, setPrint] = useState<Print>(saved); const [shown, setShown] = useState<Print>(saved); const [busy, setBusy] = useState(false);
  const put = (p: Partial<Print>, now = false) => { const next = { ...print, ...p }; setPrint(next); if (now) setShown(next); };
  const sample = useQuery({ queryKey: ['clinical', 'print-sample', form.id, form.updated_at, shown], queryFn: () => post(`/api/forms/${form.id}/print-sample`, { print: shown }), placeholderData: (old) => old, staleTime: Infinity, retry: false });
  const save = async () => { setBusy(true); try { onSaved(await act<FormDetail>('save_form_rules', { form_id: form.id, rules: { print } })); message.success('Printed page saved'); } catch (e) { message.error(errorText(e)); } finally { setBusy(false); } };
  const line = (key: 'heading' | 'subheading' | 'footer', label: string, max: number, placeholder?: string) => (
    <Form.Item label={label}><Input aria-label={label} maxLength={max} placeholder={placeholder} value={print[key] ?? ''} onChange={(e) => put({ [key]: e.target.value })} onBlur={() => setShown(print)} onPressEnter={() => setShown(print)} /></Form.Item>
  );
  return (
    <Section title="Header and footer" extra={!disabled && <Button data-saves loading={busy} disabled={JSON.stringify(print) === JSON.stringify(saved)} onClick={() => void save()}>Save page</Button>}>
      <Columns side={
        <Side title="Page">
          <Form layout="vertical" component="div" disabled={disabled}>
            {line('heading', 'First line', 90, 'Agency name')}
            {line('subheading', 'Second line', 120, 'Form title')}
            {line('footer', 'Footer', 160)}
            <Form.Item><Checkbox checked={print.logo !== false} onChange={(e) => put({ logo: e.target.checked }, true)}>Logo</Checkbox></Form.Item>
            {print.logo !== false && <Form.Item label="Logo position"><Choose label="Logo position" value={print.logoAt ?? 'left'} onChange={(logoAt) => put({ logoAt }, true)} options={[{ value: 'left', label: 'Left' }, { value: 'center', label: 'Center' }, { value: 'right', label: 'Right' }]} /></Form.Item>}
            <Form.Item><Checkbox checked={print.details !== false} onChange={(e) => put({ details: e.target.checked }, true)}>Member details under the title</Checkbox></Form.Item>
            <Form.Item><Checkbox checked={print.pages !== false} onChange={(e) => put({ pages: e.target.checked }, true)}>Page numbers</Checkbox></Form.Item>
          </Form>
        </Side>
      }>
        {sample.error ? <Nothing title="Sample could not be made" action={<Button onClick={() => void sample.refetch()}>Try again</Button>}>{errorText(sample.error)}</Nothing> : <div className="ss-pdf-scroll" tabIndex={0} role="region" aria-label="Pages"><PdfPages data={sample.data ?? null} reader={false} /></div>}
      </Columns>
    </Section>
  );
}

const KNOWN: Array<[string, string]> = [['@member', 'Member name'], ['@dob', 'Date of birth'], ['@cin', 'Medi-Cal ID (CIN)'], ['@date', 'Date given'], ['@number', 'Form number'], ['@agency', 'Agency name'], ['@staff', 'Name of the staff member who signed'], ['@staff_date', 'Date staff signed']];
const QUIET = ['heading', 'instructions', 'image', 'divider', 'pdf', 'video', 'file', 'hidden'];
const signed = (f?: FormField) => f?.type === 'signature' || f?.type === 'initials';
const choicesOf = (f: FormField) => (f.type === 'yes_no' ? [{ value: 'yes', label: 'Yes' }, { value: 'no', label: 'No' }] : f.type === 'terms' ? [{ value: 'accepted', label: 'Accepted' }] : ['single_choice', 'dropdown', 'multi_choice'].includes(f.type) ? (f.options ?? []).map((o) => ({ value: String(o.value), label: text(o.label) })) : []);
const sizeOf = (f: FormField | undefined, option?: string): [number, number] => (signed(f) ? (option === 'date' ? [0.18, 0.03] : f!.type === 'initials' ? [0.09, 0.04] : [0.34, 0.05]) : option ? [0.022, 0.017] : ['long_text', 'rich_text', 'table', 'matrix', 'grid', 'address'].includes(f?.type ?? '') ? [0.6, 0.08] : [0.3, 0.025]);

let boxesMade = 0;
const named = (p: Place): Box => ({ ...p, local: `p${++boxesMade}` });

function OwnPdf({ form, def, disabled, onSaved }: { form: FormRow; def: FormDefinition; disabled?: boolean; onSaved: (next: FormDetail) => void }) {
  const { message, modal } = App.useApp();
  const saved = rulesOf(form).pdf ?? null;
  const files = useAgencyFiles(['application/pdf']);
  const [documentId, setDocumentId] = useState<string | null>(saved?.documentId ?? null);
  const [boxes, setBoxes] = useState<Box[]>(() => (saved?.fields ?? []).map(named));
  const [tool, setTool] = useState<{ field: string; option?: string } | null>(null);
  const [picked, setPicked] = useState<string | null>(null);
  const [busy, setBusy] = useState(false); const [problem, setProblem] = useState<string | null>(null); const [sample, setSample] = useState<ArrayBuffer | null>(null);
  const [pages, setPages] = useState<PageInfo[]>([]);
  const drag = useRef<{ id: string; resize: boolean; x: number; y: number; from: Box; width: number; height: number } | null>(null);
  const pdf = useQuery({ queryKey: ['clinical', 'own-pdf', documentId], enabled: Boolean(documentId), staleTime: Infinity, retry: false, queryFn: async () => (await fetchBytes(contentPath(documentId!))).data });

  const questions = allFields(def).filter((f) => !QUIET.includes(f.type) && !f.hidden); const byKey = new Map(questions.map((f) => [f.key, f]));
  const nameOf = (key: string) => KNOWN.find(([k]) => k === key)?.[1] ?? (byKey.has(key) ? text(byKey.get(key)!.label) : `${key} (removed)`);
  const wordsOf = (b: Place) => { const f = byKey.get(b.field); const what = b.option === 'date' && signed(f) ? 'Date signed' : b.option && f ? choicesOf(f).find((c) => c.value === b.option)?.label ?? b.option : null; return what ? `${nameOf(b.field)}: ${what}` : nameOf(b.field); };
  const value = (): PdfMap | null => (documentId ? { documentId, fields: boxes.map(({ local: _local, ...p }) => p) } : null);
  const changed = JSON.stringify(value()) !== JSON.stringify(saved ? { documentId: saved.documentId, fields: saved.fields } : null);
  const patch = (id: string, p: Partial<Box>) => setBoxes((l) => l.map((b) => (b.local === id ? { ...b, ...p } : b)));
  const remove = (id: string) => { setBoxes((l) => l.filter((b) => b.local !== id)); setPicked(null); };
  const put = (page: number, x: number, y: number) => {
    if (!tool) return; const [w, h] = sizeOf(byKey.get(tool.field), tool.option);
    const box = named({ field: tool.field, ...(tool.option ? { option: tool.option } : {}), page, x: clamp(x - (tool.option ? w / 2 : 0), 0, 1 - w), y: clamp(y - h / 2, 0, 1 - h), w, h });
    setBoxes((l) => [...l, box]); setPicked(box.local);
    // The other choices of the same question come next, one click each, as they stand side by side on paper.
    const f = byKey.get(tool.field); const left = f && tool.option && !signed(f) ? choicesOf(f).filter((c) => c.value !== tool.option && !boxes.some((b) => b.field === f.key && b.option === c.value)) : [];
    setTool(left[0] ? { field: tool.field, option: left[0].value } : null);
  };
  const begin = (e: PointerEvent<SVGElement>, b: Box, resize: boolean) => {
    e.stopPropagation(); setPicked(b.local); if (disabled) return;
    e.currentTarget.setPointerCapture(e.pointerId); const r = e.currentTarget.ownerSVGElement!.getBoundingClientRect();
    drag.current = { id: b.local, resize, x: e.clientX, y: e.clientY, from: b, width: r.width, height: r.height };
  };
  const moved = (e: PointerEvent<SVGElement>) => {
    const d = drag.current; if (!d) return; const dx = (e.clientX - d.x) / d.width; const dy = (e.clientY - d.y) / d.height; const { x = 0, y = 0, w = 0.1, h = 0.02 } = d.from;
    patch(d.id, d.resize ? { w: clamp(w + dx, 0.012, 1 - x), h: clamp(h + dy, 0.01, 1 - y) } : { x: clamp(x + dx, 0, 1 - w), y: clamp(y + dy, 0, 1 - h) });
  };
  const done = () => { drag.current = null; };
  const keys = (e: KeyboardEvent, b: Box) => {
    if (e.key === 'Enter' || e.key === ' ') { e.preventDefault(); setPicked(b.local); return; }
    if (disabled) return;
    if (e.key === 'Delete' || e.key === 'Backspace') { e.preventDefault(); remove(b.local); return; }
    const s = e.shiftKey ? 0.02 : 0.003; const by = ({ ArrowLeft: [-s, 0], ArrowRight: [s, 0], ArrowUp: [0, -s], ArrowDown: [0, s] } as Record<string, [number, number]>)[e.key]; if (!by) return;
    e.preventDefault(); patch(b.local, { x: clamp((b.x ?? 0) + by[0], 0, 1 - (b.w ?? 0)), y: clamp((b.y ?? 0) + by[1], 0, 1 - (b.h ?? 0)) });
  };
  const save = async () => { setBusy(true); setProblem(null); try { onSaved(await act<FormDetail>('save_form_rules', { form_id: form.id, rules: {}, pdf: value() })); message.success(documentId ? 'PDF saved' : 'PDF removed'); } catch (e) { setProblem(errorText(e)); } finally { setBusy(false); } };
  const look = async () => { setBusy(true); setProblem(null); try { setSample(await post(`/api/forms/${form.id}/pdf-sample`, value())); } catch (e) { setProblem(errorText(e)); } finally { setBusy(false); } };
  const choose = (id: string | null) => {
    const go = () => { setDocumentId(id); setBoxes(id ? boxes.filter((b) => !b.control) : []); setPicked(null); setTool(null); setProblem(null); };
    if (!id && boxes.length) modal.confirm({ title: 'Stop using this PDF?', content: 'Completed forms print on the standard page again. Signed copies on file stay as they are.', okText: 'Stop using PDF', onOk: go }); else go();
  };

  const current = boxes.find((b) => b.local === picked) ?? null; const currentField = current ? byKey.get(current.field) : undefined;
  const left = questions.filter((f) => !boxes.some((b) => b.field === f.key)); const signatures = left.filter((f) => signed(f) && f.signer !== 'staff');
  const colorOf = (b: Place) => (signed(byKey.get(b.field)) ? 3 : b.option ? 4 : b.field.startsWith('@') ? 5 : 0);
  const start = (key: string) => { const f = byKey.get(key); const options = f && !signed(f) ? choicesOf(f) : []; setPicked(null); setTool({ field: key, ...(options[0] ? { option: options[0].value } : {}) }); };
  const overlay = (page: PageInfo) => (
    <g>
      <rect className={tool ? 'ss-place-bg ss-place-bg-on' : 'ss-place-bg'} x={0} y={0} width={page.width} height={page.height} onPointerDown={(e) => { if (!tool) { setPicked(null); return; } const r = e.currentTarget.ownerSVGElement!.getBoundingClientRect(); put(page.number, (e.clientX - r.left) / r.width, (e.clientY - r.top) / r.height); }} />
      {boxes.filter((b) => b.page === page.number).map((b) => {
        const x = (b.x ?? 0) * page.width; const y = (b.y ?? 0) * page.height; const w = (b.w ?? 0) * page.width; const h = (b.h ?? 0) * page.height; const size = clamp(h * 0.5, 5, 9);
        return (
          <g key={b.local} className={`ss-place-field ss-place-c${colorOf(b)}${picked === b.local ? ' ss-place-selected' : ''}`} tabIndex={0} role="button" aria-label={wordsOf(b)} aria-pressed={picked === b.local} onKeyDown={(e) => keys(e, b)}>
            <title>{wordsOf(b)}</title>
            <rect className="ss-place-box" x={x} y={y} width={w} height={h} rx={2} onPointerDown={(e) => begin(e, b, false)} onPointerMove={moved} onPointerUp={done} onPointerCancel={done} />
            {w > 24 && <text className="ss-place-label" x={x + 3} y={y + h / 2 + size * 0.35} fontSize={size}>{wordsOf(b).slice(0, Math.max(3, Math.floor((w - 6) / (size * 0.56))))}</text>}
            {picked === b.local && !disabled && <rect className="ss-place-handle" x={x + w - 4} y={y + h - 4} width={8} height={8} rx={2} onPointerDown={(e) => begin(e, b, true)} onPointerMove={moved} onPointerUp={done} onPointerCancel={done} />}
          </g>
        );
      })}
    </g>
  );

  const item = (key: string, label: string) => { const n = boxes.filter((b) => b.field === key).length; return <li key={key}><Button block type={tool?.field === key ? 'primary' : 'text'} ghost={tool?.field === key} className="clb-place" aria-pressed={tool?.field === key} disabled={disabled} onClick={() => (tool?.field === key ? setTool(null) : start(key))}><span>{label}</span>{n > 0 && <small>{boxes.some((b) => b.field === key && b.control) ? 'In the PDF’s box' : n === 1 ? 'Placed' : `Placed ${n} times`}</small>}</Button></li>; };
  const side = current ? (
    <div className="sg-fieldside">
      <Side title={nameOf(current.field)} extra={<Button size="small" onClick={() => setPicked(null)}>Done</Button>}>
        <div className="sg-props l-flex l-col l-g12">
          {signed(currentField) ? <label>Shows<Select aria-label="Shows" disabled={disabled} value={current.option ?? ''} onChange={(v) => patch(current.local, { option: v || undefined })} options={[{ value: '', label: currentField!.type === 'initials' ? 'Initials' : 'Signature' }, { value: 'date', label: 'Date signed' }]} /></label>
            : currentField && choicesOf(currentField).length > 0 && <label>Shows<Select aria-label="Shows" disabled={disabled} value={current.option ?? ''} onChange={(v) => patch(current.local, { option: v || undefined, ...(v ? {} : { w: Math.max(current.w ?? 0, 0.2), h: Math.max(current.h ?? 0, 0.022) }) })} options={[{ value: '', label: 'The answer in words' }, ...choicesOf(currentField).map((c) => ({ value: c.value, label: `X for ${c.label}` }))]} /></label>}
          {!signed(currentField) && !current.option && <label>Text size<InputNumber aria-label="Text size" disabled={disabled} min={6} max={24} value={current.size ?? 11} onChange={(size) => patch(current.local, { size: size ?? undefined })} /></label>}
          {!disabled && <div className="l-flex l-wrap l-g8">
            <Button onClick={() => { const copy = named({ ...current, y: clamp((current.y ?? 0) + (current.h ?? 0) + 0.01, 0, 1 - (current.h ?? 0)) }); setBoxes((l) => [...l, copy]); setPicked(copy.local); }}>Copy</Button>
            <Button danger onClick={() => remove(current.local)}>Remove</Button>
          </div>}
        </div>
      </Side>
    </div>
  ) : (
    <>
      <Side title="Questions"><ul className="clb-places">{questions.map((f) => item(f.key, text(f.label)))}</ul></Side>
      <Fold title="Member and form details" summary={`${boxes.filter((b) => b.field.startsWith('@')).length} placed`}><ul className="clb-places">{KNOWN.map(([k, l]) => item(k, l))}</ul></Fold>
    </>
  );
  return (
    <Section title="Your own PDF" extra={!disabled && <><Button disabled={!documentId || !boxes.length || busy} onClick={() => void look()}>View sample</Button> <Button data-saves loading={busy} disabled={!changed} onClick={() => void save()}>Save PDF</Button></>}>
      <Form layout="vertical" component="div"><Form.Item label="PDF in Documents"><Select aria-label="PDF in Documents" allowClear disabled={disabled} loading={files.loading} showSearch={{ optionFilterProp: 'label' }} placeholder="Choose the empty form" notFoundContent="No PDFs in Documents" value={documentId ?? undefined} options={files.usable.map((d) => ({ value: d.id, label: d.name }))} onChange={(id?: string) => choose(id ?? null)} /></Form.Item></Form>
      <Notice of={[
        problem && { tone: 'bad', title: problem },
        Boolean(documentId && boxes.length && signatures.length) && { tone: 'warn', title: `${signatures.length === 1 ? 'A signature has' : `${signatures.length} signatures have`} no place on this PDF`, why: 'Until each one has a place, people sign the standard page.' },
      ]} />
      {documentId && (
        <Columns side={side}>
          {tool && <p className="l-quiet l-small" role="status">Select the place on the page for {wordsOf(tool)}. {pages.length > 0 && <Button size="small" type="link" onClick={() => put(1, 0.1, 0.05)}>Place at the top of page 1</Button>} <Button size="small" type="link" onClick={() => setTool(null)}>Cancel</Button></p>}
          {pdf.error ? <Nothing title="PDF could not be opened" action={<Button onClick={() => void pdf.refetch()}>Try again</Button>}>{errorText(pdf.error)}</Nothing> : <div className="ss-pdf-scroll" tabIndex={0} role="region" aria-label="Pages"><PdfPages data={pdf.data ?? null} overlay={overlay} onLoaded={setPages} /></div>}
        </Columns>
      )}
      <Modal open={Boolean(sample)} title="Sample" width={900} footer={<Button onClick={() => setSample(null)}>Close</Button>} onCancel={() => setSample(null)}>{sample && <PdfPages data={sample} />}</Modal>
    </Section>
  );
}
