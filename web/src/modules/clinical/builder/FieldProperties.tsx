// The settings panel for the selected question, section or page.
import { useQuery } from '@tanstack/react-query';
import { api } from '../../../lib/api';
import { Icon } from '../../../ui/Icon';
import { searchBox } from '../../../ui/Choose';
import { Alert, App, Button, Checkbox, Collapse, Input, InputNumber, Modal, Popover, Segmented, Select, Switch, Tag, Tooltip, Typography, Upload } from 'antd';
import { useEffect, useState } from 'react';
import { allFields, formulaRefs, parseFormula, type FormDefinition, type FormField, type FormFieldType, type FormOption, type FormPage, type FormSection } from '../forms-eval';
import { FIELD_TYPES, FORMULA_FUNCTIONS, LOOKUP_OBJECTS, PREFILL_SOURCES, WRITEBACK_TARGETS, findField, hasSpanish, moveItem, newField, renameFieldKey, text, toKey, typeLabel, uniqueKey } from './defs';
import { ConditionEditor, Row, TextField } from './pieces';

export type Mutate = (change: (draft: FormDefinition) => void) => void;
const CHOICE_TYPES: FormFieldType[] = ['single_choice', 'multi_choice', 'dropdown', 'matrix', 'ranking', 'grid'];
const TEXT_TYPES: FormFieldType[] = ['short_text', 'long_text', 'number', 'phone', 'email', 'dropdown'];
const COLUMN_TYPES: FormFieldType[] = ['short_text', 'long_text', 'number', 'date', 'time', 'yes_no', 'dropdown', 'phone', 'email'];

/** The short name is saved when the person leaves the box, so half-typed names never break rules that use it. */
function ShortName({ value, taken, onCommit, disabled, id }: { value: string; taken: string[]; onCommit: (next: string) => void; disabled?: boolean; id: string }) {
  const [draft, setDraft] = useState(value);
  useEffect(() => setDraft(value), [value]);
  const clean = toKey(draft, 'q');
  const clash = clean !== value && taken.includes(clean);
  const commit = () => { if (!draft.trim() || clash) { setDraft(value); return; } if (clean !== value) onCommit(clean); else setDraft(value); };
  return (
    <>
      <Input id={id} disabled={disabled} value={draft} status={clash ? 'error' : undefined} maxLength={40} onChange={(e) => setDraft(e.target.value)} onBlur={commit} onPressEnter={commit} />
      {clash && <div className="clb-row-error">Field key is already in use.</div>}
    </>
  );
}

function parseBulk(source: string, existing: FormOption[]): FormOption[] {
  const taken = existing.map((o) => String(o.value));
  const out: FormOption[] = [];
  for (const line of source.split('\n')) {
    const [label, value, score] = line.split('|').map((p) => p.trim());
    if (!label) continue;
    const raw = value || toKey(label, 'option');
    const unique = uniqueKey(raw, [...taken, ...out.map((o) => String(o.value))]);
    const numeric = unique !== '' && !Number.isNaN(Number(unique));
    out.push({ label, value: numeric ? Number(unique) : unique, ...(score !== undefined && score !== '' && !Number.isNaN(Number(score)) ? { score: Number(score) } : {}) });
  }
  return out;
}

export function OptionsEditor({ options, onChange, spanish, exclusive, disabled, others, scores = true }: { options: FormOption[]; onChange: (options: FormOption[]) => void; spanish: boolean; exclusive?: boolean; disabled?: boolean; others?: boolean; scores?: boolean }) {
  const [bulk, setBulk] = useState<string | null>(null);
  const [replace, setReplace] = useState(false);
  const set = (index: number, patch: Partial<FormOption>) => onChange(options.map((o, i) => (i === index ? { ...o, ...patch } : o)));
  const move = (index: number, to: number) => { const next = [...options]; moveItem(next, index, to); onChange(next); };
  const add = () => { const value = uniqueKey(`option_${options.length + 1}`, options.map((o) => String(o.value))); onChange([...options, { value, label: '' }]); };
  const duplicates = options.some((o, i) => options.findIndex((x) => String(x.value) === String(o.value)) !== i);
  return (
    <div className="clb-options">
      <div className={`clb-option clb-option-head${scores ? '' : ' clb-option-noscore'}`} aria-hidden><span>Choice shown</span><span>Export value</span>{scores && <span>Points</span>}<span /></div>
      {options.map((option, index) => (
        <div key={index} className={`clb-option${scores ? '' : ' clb-option-noscore'}`}>
          <div className="clb-option-label">
            <span className="clb-option-name" aria-hidden>Choice shown</span>
            <Input disabled={disabled} aria-label={`Choice ${index + 1} label`} placeholder="Choice" value={text(option.label)} onChange={(e) => set(index, { label: spanish && typeof option.label === 'object' ? { ...option.label, en: e.target.value } : e.target.value })} />
            {spanish && <Input disabled={disabled} lang="es" aria-label={`Choice ${index + 1} in Spanish`} placeholder="Spanish text" value={typeof option.label === 'object' ? option.label.es ?? '' : ''} onChange={(e) => set(index, { label: e.target.value ? { en: text(option.label), es: e.target.value } : text(option.label) })} />}
            {exclusive && <Checkbox disabled={disabled} checked={Boolean(option.exclusive)} onChange={(e) => set(index, { exclusive: e.target.checked || undefined })}>Exclusive (clears other choices)</Checkbox>}
            {others && <Checkbox disabled={disabled} checked={Boolean(option.other)} onChange={(e) => set(index, { other: e.target.checked || undefined })}>Asks “Please specify”</Checkbox>}
          </div>
          <span className="clb-option-name is-value" aria-hidden>Export value</span>{scores && <span className="clb-option-name is-points" aria-hidden>Points</span>}
          <Input disabled={disabled} aria-label={`Choice ${index + 1} value`} value={String(option.value)} onChange={(e) => { const v = e.target.value; set(index, { value: v !== '' && !Number.isNaN(Number(v)) && typeof option.value === 'number' ? Number(v) : v !== '' && /^-?\d+(\.\d+)?$/.test(v) ? Number(v) : v }); }} />
          {scores && <InputNumber disabled={disabled} aria-label={`Choice ${index + 1} points`} className="clb-points" placeholder="—" value={option.score ?? null} onChange={(v) => set(index, { score: v ?? undefined })} />}
          <span className="clb-option-tools">
            <Tooltip title="Move up"><Button type="text" size="small" disabled={disabled || index === 0} icon={<Icon name="up" />} aria-label="Move choice up" onClick={() => move(index, index - 1)} /></Tooltip>
            <Tooltip title="Move down"><Button type="text" size="small" disabled={disabled || index === options.length - 1} icon={<Icon name="down" />} aria-label="Move choice down" onClick={() => move(index, index + 1)} /></Tooltip>
            <Tooltip title="Remove"><Button type="text" size="small" disabled={disabled} icon={<Icon name="trash" />} aria-label="Remove choice" onClick={() => onChange(options.filter((_, i) => i !== index))} /></Tooltip>
          </span>
        </div>
      ))}
      {duplicates && <div className="clb-row-error">Choice values must be unique.</div>}
      {!disabled && (
        <div className="clb-rule-add">
          <Button size="small" icon={<Icon name="plus" />} onClick={add}>Add a choice</Button>
          <Button size="small" icon={<Icon name="list" />} onClick={() => { setBulk(''); setReplace(false); }}>Paste a list</Button>
        </div>
      )}
      <Modal
        title="Paste choices" open={bulk !== null} okText={replace ? 'Replace the choices' : 'Add these choices'} destroyOnHidden
        onCancel={() => setBulk(null)} okButtonProps={{ disabled: !parseBulk(bulk ?? '', []).length }}
        onOk={() => { const parsed = parseBulk(bulk ?? '', replace ? [] : options); onChange(replace ? parsed : [...options, ...parsed]); setBulk(null); }}
      >
        <Typography.Paragraph type="secondary">One choice per line. To set the stored value and points, add them after a bar: <code>Several days | 1 | 1</code></Typography.Paragraph>
        <Input.TextArea autoFocus aria-label="Choices" rows={8} value={bulk ?? ''} onChange={(e) => setBulk(e.target.value)} placeholder={'Not at all | 0 | 0\nSeveral days | 1 | 1\nMore than half the days | 2 | 2\nNearly every day | 3 | 3'} />
        <Checkbox className="clb-gap-top" checked={replace} onChange={(e) => setReplace(e.target.checked)}>Replace the choices that are there now</Checkbox>
        <div className="clb-row-help">{parseBulk(bulk ?? '', []).length} {parseBulk(bulk ?? '', []).length === 1 ? 'choice' : 'choices'} found.</div>
      </Modal>
    </div>
  );
}

export function FormulaInput({ value, onChange, def, disabled, id }: { value: string | undefined; onChange: (value: string) => void; def: FormDefinition; disabled?: boolean; id: string }) {
  let problem: string | null = null; let refs: string[] = [];
  if (value) { try { parseFormula(value); refs = formulaRefs(value); } catch (e) { problem = (e as Error).message; } }
  const known = new Set(allFields(def).map((f) => f.key));
  const unknown = refs.filter((r) => r !== 'today' && !r.startsWith('$') && !known.has(r) && !known.has(r.split('.')[0]!));
  return (
    <div className="clb-formula">
      <Input.TextArea id={id} disabled={disabled} className="clb-mono" autoSize={{ minRows: 2, maxRows: 6 }} spellCheck={false} value={value ?? ''} status={problem || unknown.length ? 'error' : undefined} placeholder="round(weight_lb / (height_in * height_in) * 703, 1)" onChange={(e) => onChange(e.target.value)} />
      {problem && <div className="clb-row-error">{problem}</div>}
      {!problem && unknown.length > 0 && <div className="clb-row-error">Not in the form: {unknown.join(', ')}</div>}
      {!problem && !unknown.length && value && <div className="clb-row-ok">The formula reads correctly{refs.length ? `. It uses: ${refs.join(', ')}` : ''}.</div>}
      <div className="clb-rule-add">
        <Popover trigger="click" title="What a formula can use" content={<div className="clb-functions"><p>Use question short names, numbers, quoted text, + − * / %, comparisons, and these:</p><dl>{FORMULA_FUNCTIONS.map(([name, what]) => <div key={name}><dt><code>{name}</code></dt><dd>{what}</dd></div>)}</dl></div>}>
          <Button size="small">What can a formula use?</Button>
        </Popover>
        {!disabled && <Select size="small" className="clb-insert" placeholder="Insert a question" showSearch={{ optionFilterProp: 'label' }} value={null} options={allFields(def).filter((f) => !['heading', 'instructions', 'score'].includes(f.type)).map((f) => ({ value: f.key, label: `${text(f.label)} (${f.key})` }))} onChange={(key) => { if (key) onChange(`${value ?? ''}${value && !/[\s(,]$/.test(value) ? ' ' : ''}${key}`); }} />}
      </div>
    </div>
  );
}

function ColumnsEditor({ columns, onChange, spanish, disabled }: { columns: FormField[]; onChange: (columns: FormField[]) => void; spanish: boolean; disabled?: boolean }) {
  const set = (index: number, patch: Partial<FormField>) => onChange(columns.map((c, i) => (i === index ? { ...c, ...patch } : c)));
  return (
    <div className="clb-columns">
      {columns.map((column, index) => (
        <div key={index} className="clb-column">
          <Input disabled={disabled} aria-label={`Column ${index + 1} label`} placeholder="Column label" value={text(column.label)} onChange={(e) => set(index, { label: e.target.value, ...(column.key.startsWith('column_') ? { key: uniqueKey(toKey(e.target.value, 'column'), columns.filter((_, i) => i !== index).map((c) => c.key)) } : {}) })} />
          {spanish && <Input disabled={disabled} lang="es" aria-label={`Column ${index + 1} label in Spanish`} placeholder="Spanish text" value={typeof column.label === 'object' ? column.label.es ?? '' : ''} onChange={(e) => set(index, { label: e.target.value ? { en: text(column.label), es: e.target.value } : text(column.label) })} />}
          <Select disabled={disabled} aria-label={`Column ${index + 1} kind of answer`} value={column.type} options={COLUMN_TYPES.map((t) => ({ value: t, label: typeLabel(t) }))} onChange={(type) => set(index, { type, options: type === 'dropdown' ? column.options ?? [{ value: 'option_1', label: 'First choice' }] : undefined })} />
          {column.type === 'dropdown' && <Input disabled={disabled} aria-label={`Column ${index + 1} choices`} placeholder="Choices, separated by commas" value={(column.options ?? []).map((o) => text(o.label)).join(', ')} onChange={(e) => set(index, { options: e.target.value.split(',').map((s) => s.trim()).filter(Boolean).map((label) => ({ value: toKey(label, 'option'), label })) })} />}
          <span className="clb-column-tools">
            <Checkbox disabled={disabled} checked={Boolean(column.required)} onChange={(e) => set(index, { required: e.target.checked || undefined })}>Required</Checkbox>
            <Button type="text" size="small" disabled={disabled || columns.length === 1} icon={<Icon name="trash" />} aria-label="Remove column" onClick={() => onChange(columns.filter((_, i) => i !== index))} />
          </span>
        </div>
      ))}
      {!disabled && <Button size="small" icon={<Icon name="plus" />} onClick={() => onChange([...columns, { key: uniqueKey(`column_${columns.length + 1}`, columns.map((c) => c.key)), type: 'short_text', label: '' }])}>Add a column</Button>}
    </div>
  );
}

function Validation({ field, set, def, disabled }: { field: FormField; set: (change: (f: FormField) => void) => void; def: FormDefinition; disabled?: boolean }) {
  const v = field.validation ?? {};
  const put = (patch: Record<string, unknown>) => set((f) => { const next = { ...(f.validation ?? {}), ...patch } as Record<string, unknown>; for (const k of Object.keys(next)) if (next[k] === undefined || next[k] === null || next[k] === '' || next[k] === false) delete next[k]; f.validation = Object.keys(next).length ? next : undefined; });
  const num = (key: keyof typeof v, label: string) => <Row label={label} htmlFor={`clb-v-${key}`}><InputNumber id={`clb-v-${key}`} disabled={disabled} className="clb-points" value={(v[key] as number | undefined) ?? null} onChange={(value) => put({ [key]: value })} /></Row>;
  const flag = (key: keyof typeof v, label: string) => <Checkbox disabled={disabled} checked={Boolean(v[key])} onChange={(e) => put({ [key]: e.target.checked })}>{label}</Checkbox>;
  const type = field.type;
  const dates = allFields(def).filter((f) => f.type === 'date' && f.key !== field.key);
  const common = <div className="clb-row">{['short_text', 'number', 'email', 'phone', 'barcode'].includes(type) && flag('unique', 'No two responses can have the same answer')}{flag('soft', 'Warn only: the person can go on')}</div>;
  if (type === 'short_text' || type === 'long_text') {
    return (
      <div className="clb-grid2">
        {num('minLength', 'Minimum length')}{num('maxLength', 'Maximum length')}
        {type === 'short_text' && <Row label="Input mask" htmlFor="clb-v-mask" help="Use 9 for a digit, A for a letter, * for either"><Select id="clb-v-mask" disabled={disabled} allowClear placeholder="None" value={v.mask} onChange={(value) => put({ mask: value })} options={[{ value: 'phone', label: 'Phone' }, { value: 'zip', label: 'ZIP code' }, { value: 'ssn', label: 'Social Security number' }, { value: 'cin', label: 'Medi-Cal CIN (not confirmed)' }, { value: '99/99/9999', label: 'Date' }]} /></Row>}
        <Row label="Pattern (regex)" htmlFor="clb-v-pattern"><Input id="clb-v-pattern" disabled={disabled} className="clb-mono" value={v.pattern ?? ''} onChange={(e) => put({ pattern: e.target.value })} /></Row>
        <Row label="Pattern error message" htmlFor="clb-v-pm"><Input id="clb-v-pm" disabled={disabled} value={text(v.patternMessage)} onChange={(e) => put({ patternMessage: e.target.value })} /></Row>
        {common}
      </div>
    );
  }
  if (type === 'number' || type === 'currency') return <div className="clb-grid2">{num('min', 'Lowest allowed')}{num('max', 'Highest allowed')}{type === 'number' && <>{num('decimals', 'Decimal places')}<div className="clb-row">{flag('integer', 'Whole numbers only')}</div></>}{common}</div>;
  if (type === 'date') {
    return (
      <div className="clb-grid2">
        <div className="clb-row">{flag('notFuture', 'Cannot be in the future')}{flag('notPast', 'Cannot be in the past')}</div>
        <Row label="Not before field" htmlFor="clb-v-nbf"><Select id="clb-v-nbf" disabled={disabled} allowClear placeholder="None" value={v.notBeforeField} onChange={(value) => put({ notBeforeField: value })} options={dates.map((f) => ({ value: f.key, label: text(f.label) }))} /></Row>
        <Row label="Earliest date" htmlFor="clb-v-min"><Input id="clb-v-min" disabled={disabled} placeholder="YYYY-MM-DD" value={v.minDate ?? ''} onChange={(e) => put({ minDate: e.target.value })} /></Row>
        <Row label="Latest date" htmlFor="clb-v-max"><Input id="clb-v-max" disabled={disabled} placeholder="YYYY-MM-DD" value={v.maxDate ?? ''} onChange={(e) => put({ maxDate: e.target.value })} /></Row>
        {num('minDaysFromToday', 'Earliest (days from today)')}{num('maxDaysFromToday', 'Latest (days from today)')}
        {common}
      </div>
    );
  }
  if (type === 'multi_choice') return <div className="clb-grid2">{num('minSelected', 'Fewest choices')}{num('maxSelected', 'Most choices')}</div>;
  if (type === 'table') return <div className="clb-grid2">{num('minRows', 'Fewest entries')}{num('maxRows', 'Most entries')}</div>;
  if (type === 'file') {
    return (
      <div className="clb-grid2">
        {num('maxFiles', 'Most files')}{num('maxFileMb', 'Largest file (MB)')}
        <Row label="Allowed file types" htmlFor="clb-v-ft"><Select id="clb-v-ft" disabled={disabled} mode="tags" value={v.fileTypes ?? []} onChange={(value) => put({ fileTypes: value.length ? value : undefined })} options={['.pdf', '.jpg', '.png', '.docx'].map((x) => ({ value: x, label: x }))} /></Row>
      </div>
    );
  }
  return common;
}

/** A PDF from Documents that is the agency's own: not from a member's record and not restricted. */
export const useAgencyFiles = (types: string[]) => {
  const files = useQuery({ queryKey: ['clinical', 'agency-files'], queryFn: () => api<{ documents: Array<{ id: string; name: string; mime: string; member_id?: string | null; sensitive?: boolean | null }> }>('/api/documents?pageSize=200') });
  return { loading: files.isLoading, usable: (files.data?.documents ?? []).filter((d) => types.includes(d.mime) && !d.member_id && !d.sensitive) };
};
/** A video from Documents, with captions for people who cannot hear it. It plays from here: no other company's player is loaded. */
function VideoChoice({ field, disabled, set }: { field: FormField; disabled?: boolean; set: (change: (f: FormField) => void) => void }) {
  const videos = useAgencyFiles(['video/mp4', 'video/webm']); const captions = useAgencyFiles(['text/vtt']);
  return (
    <>
      <Row label="Video in Documents" help="MP4. Anyone filling the form can watch it.">
        <Select aria-label="Video in Documents" disabled={disabled} loading={videos.loading} notFoundContent="No videos in Documents" showSearch={{ optionFilterProp: 'label' }} value={field.video?.id} options={videos.usable.map((d) => ({ value: d.id, label: d.name }))} onChange={(id: string) => set((f) => { f.video = { ...f.video, id, name: videos.usable.find((d) => d.id === id)?.name ?? '' }; })} />
      </Row>
      <Row label="Captions" help="A WebVTT file (.vtt) in Documents">
        <Select aria-label="Captions" allowClear disabled={disabled || !field.video} loading={captions.loading} notFoundContent="No caption files in Documents" showSearch={{ optionFilterProp: 'label' }} value={field.video?.captions?.id} options={captions.usable.map((d) => ({ value: d.id, label: d.name }))} onChange={(id?: string) => set((f) => { if (f.video) f.video = { ...f.video, captions: id ? { id, name: captions.usable.find((d) => d.id === id)?.name ?? '' } : undefined }; })} />
      </Row>
    </>
  );
}
function PdfChoice({ field, disabled, set }: { field: FormField; disabled?: boolean; set: (change: (f: FormField) => void) => void }) {
  const { loading, usable } = useAgencyFiles(['application/pdf']);
  return (
    <Row label="PDF in Documents" help="Anyone filling the form can read it.">
      <Select aria-label="PDF in Documents" disabled={disabled} loading={loading} showSearch={{ optionFilterProp: 'label' }} value={field.document?.id} options={usable.map((d) => ({ value: d.id, label: d.name }))} onChange={(id: string) => set((f) => { f.document = { id, name: usable.find((d) => d.id === id)?.name ?? '' }; })} />
    </Row>
  );
}

export function FieldProperties({ def, fieldKey, mutate, disabled, onRenamed, published }: { def: FormDefinition; fieldKey: string; mutate: Mutate; disabled?: boolean; onRenamed: (key: string) => void; published: boolean }) {
  const spot = findField(def, fieldKey);
  if (!spot) return null;
  const field = spot.field;
  const spanish = hasSpanish(def);
  const set = (change: (f: FormField, draft: FormDefinition) => void) => mutate((draft) => { const found = findField(draft, fieldKey); if (found) change(found.field, draft); });
  const isChoice = CHOICE_TYPES.includes(field.type);
  const isStatic = ['heading', 'instructions', 'image', 'divider', 'pdf', 'video'].includes(field.type);
  const isResult = field.type === 'calculated' || field.type === 'score';
  const prefill = def.prefill?.find((m) => m.field === field.key);
  const writeback = def.writeback?.find((m) => m.field === field.key);
  const id = (name: string) => `clb-f-${name}`;
  const changeType = (type: FormFieldType) => set((f, draft) => {
    const fresh = newField(type, draft);
    f.type = type;
    if (CHOICE_TYPES.includes(type)) f.options = f.options?.length ? f.options : fresh.options; else delete f.options;
    if (type === 'matrix') f.rows = f.rows?.length ? f.rows : fresh.rows; else delete f.rows;
    if (type === 'scale') f.scale = f.scale ?? fresh.scale; else delete f.scale;
    if (type === 'table') f.columns = f.columns?.length ? f.columns : fresh.columns; else delete f.columns;
    if (type === 'calculated') f.formula = f.formula ?? '0'; else delete f.formula;
    if (type === 'score') f.score = fresh.score; else delete f.score;
    if (type === 'lookup') f.lookup = f.lookup ?? fresh.lookup; else delete f.lookup;
    if (type !== 'pdf') delete f.document;
    if (type !== 'video') delete f.video;
    delete f.validation;
  });
  const scored = (def.scoring ?? []).filter((s) => s.items?.some((i) => i === field.key || i.startsWith(`${field.key}.`)));

  const items = [
    {
      key: 'question', label: isStatic ? 'Text' : 'Question',
      children: (
        <div className="clb-props">
          <TextField id={id('label')} label={field.type === 'instructions' ? 'Text the person reads' : field.type === 'heading' ? 'Heading' : 'Question wording'} value={field.label} spanish={spanish} multiline disabled={disabled} onChange={(v) => set((f) => { f.label = v ?? ''; })} />
          {!isStatic && <TextField id={id('help')} label="Help text" value={field.help} spanish={spanish} multiline disabled={disabled} onChange={(v) => set((f) => { f.help = v; })} />}
          {TEXT_TYPES.includes(field.type) && <TextField id={id('placeholder')} label="Placeholder" value={field.placeholder} spanish={spanish} disabled={disabled} onChange={(v) => set((f) => { f.placeholder = v; })} />}
          <div className="clb-grid2">
            <Row label="Field type" htmlFor={id('type')}>
              <Select id={id('type')} disabled={disabled} value={field.type} onChange={changeType} showSearch={{ optionFilterProp: 'label' }} options={FIELD_TYPES.map((t) => ({ value: t.type, label: t.label }))} />
            </Row>
          </div>
          {(field.type === 'signature' || field.type === 'initials') && <Row label="Signed by" htmlFor={id('signer')}><Select id={id('signer')} disabled={disabled} value={field.signer ?? 'member'} onChange={(v) => set((f) => { f.signer = v === 'member' ? undefined : v; })} options={[{ value: 'member', label: 'Member' }, { value: 'helper', label: 'Helper signing for the member' }, { value: 'staff', label: 'Staff' }]} /></Row>}
          {field.type === 'date' && <Checkbox disabled={disabled} checked={Boolean(field.showAge)} onChange={(e) => set((f) => { f.showAge = e.target.checked || undefined; })}>Show the age beside it (a date of birth)</Checkbox>}
          {field.type === 'pdf' && <PdfChoice field={field} disabled={disabled} set={set} />}
          {field.type === 'video' && <VideoChoice field={field} disabled={disabled} set={set} />}
          {field.type === 'file' && <Row label="Capture method" htmlFor={id('capture')}><Select id={id('capture')} disabled={disabled} value={field.capture ?? 'file'} onChange={(v) => set((f) => { f.capture = v === 'file' ? undefined : (v as FormField['capture']); })} options={[{ value: 'file', label: 'Any file' }, { value: 'photo', label: 'Camera' }, { value: 'audio', label: 'Audio recording' }, { value: 'video', label: 'Video recording' }]} /></Row>}
          {field.type === 'rating' && <div className="clb-grid2"><Row label="Shown as" htmlFor={id('icon')}><Select id={id('icon')} disabled={disabled} value={field.icon ?? 'stars'} onChange={(v) => set((f) => { f.icon = v; f.scale = { min: 1, max: 5 }; })} options={[{ value: 'stars', label: 'Stars' }, { value: 'smileys', label: 'Faces' }]} /></Row>{field.icon !== 'smileys' && <Row label="Maximum" htmlFor={id('most')}><InputNumber id={id('most')} disabled={disabled} min={3} max={10} value={field.scale?.max ?? 5} onChange={(v) => set((f) => { f.scale = { min: 1, max: v ?? 5 }; })} /></Row>}</div>}
          {field.type === 'slider' && <div className="clb-grid2"><Row label="Lowest" htmlFor={id('lo')}><InputNumber id={id('lo')} disabled={disabled} value={field.scale?.min ?? 0} onChange={(v) => set((f) => { f.scale = { ...(f.scale ?? { min: 0, max: 100 }), min: v ?? 0 }; })} /></Row><Row label="Highest" htmlFor={id('hi')}><InputNumber id={id('hi')} disabled={disabled} value={field.scale?.max ?? 100} onChange={(v) => set((f) => { f.scale = { ...(f.scale ?? { min: 0, max: 100 }), max: v ?? 100 }; })} /></Row></div>}
          {field.type === 'grid' && <Row label="Cell input type" htmlFor={id('cell')}><Select id={id('cell')} disabled={disabled} value={field.grid?.cell ?? 'single'} onChange={(cell) => set((f) => { f.grid = { cell, ...(cell === 'text' || cell === 'dropdown' ? { cols: f.grid?.cols ?? [{ key: 'col_1', label: 'First column' }] } : {}) }; })} options={[{ value: 'single', label: 'One tick per line' }, { value: 'checkbox', label: 'Any number of ticks' }, { value: 'text', label: 'Text' }, { value: 'dropdown', label: 'A choice from a list' }]} /></Row>}
          {field.type === 'grid' && field.grid?.cols && <Row label="Columns, separated by commas" htmlFor={id('cols')}><Input id={id('cols')} disabled={disabled} defaultValue={field.grid.cols.map((x) => text(x.label)).join(', ')} onBlur={(e) => set((f) => { const names = e.target.value.split(',').map((x) => x.trim()).filter(Boolean); if (names.length) f.grid = { ...f.grid!, cols: names.map((label, i) => ({ key: f.grid!.cols![i]?.key ?? `col_${i + 1}`, label })) }; })} /></Row>}
          {(field.type === 'image' || field.type === 'body_map') && <Row label={field.type === 'image' ? 'Picture' : 'Own drawing'} help="PNG or JPG, under 400 KB"><PicturePick disabled={disabled} value={field.image} onChange={(image) => set((f) => { f.image = image; })} clearable={field.type === 'body_map'} /></Row>}
          {!isStatic && !isResult && (
            <div className="clb-switches">
              <label className="clb-switch"><Switch size="small" disabled={disabled} checked={Boolean(field.required)} onChange={(on) => set((f) => { f.required = on || undefined; })} /> An answer is required</label>
              <label className="clb-switch"><Switch size="small" disabled={disabled} checked={Boolean(field.readOnly)} onChange={(on) => set((f) => { f.readOnly = on || undefined; })} /> Cannot be changed by the person filling it in</label>
              <label className="clb-switch"><Switch size="small" disabled={disabled} checked={Boolean(field.hidden)} onChange={(on) => set((f) => { f.hidden = on || undefined; })} /> Hidden</label>
              <label className="clb-switch"><Switch size="small" disabled={disabled} checked={Boolean(field.sensitive)} onChange={(on) => set((f) => { f.sensitive = on || undefined; })} /> Restricted: hide the answer from people without access to sensitive information</label>
            </div>
          )}
          {['short_text', 'long_text', 'number', 'yes_no', 'single_choice', 'dropdown', 'scale', 'hidden'].includes(field.type) && (
            <Row label="Default value" htmlFor={id('default')}>
              {field.type === 'yes_no' ? <Select id={id('default')} disabled={disabled} allowClear placeholder="Nothing" value={field.default as string | undefined} onChange={(v) => set((f) => { f.default = v; })} options={[{ value: 'yes', label: 'Yes' }, { value: 'no', label: 'No' }]} />
                : field.options ? <Select id={id('default')} disabled={disabled} allowClear placeholder="Nothing" value={field.default as string | undefined} onChange={(v) => set((f) => { f.default = v; })} options={field.options.map((o) => ({ value: o.value, label: text(o.label) }))} />
                  : field.type === 'number' || field.type === 'scale' ? <InputNumber id={id('default')} disabled={disabled} className="clb-points" value={(field.default as number | undefined) ?? null} onChange={(v) => set((f) => { f.default = v ?? undefined; })} />
                    : <Input id={id('default')} disabled={disabled} value={(field.default as string) ?? ''} onChange={(e) => set((f) => { f.default = e.target.value || undefined; })} />}
            </Row>
          )}
        </div>
      ),
    },
    ...(isChoice ? [{
      key: 'choices', label: `Choices${field.options?.some((o) => o.score !== undefined) ? ' and points' : ''}`,
      children: (
        <div className="clb-props">
          <OptionsEditor options={field.options ?? []} spanish={spanish} exclusive={field.type === 'multi_choice'} others={['single_choice', 'multi_choice', 'dropdown'].includes(field.type)} scores={field.type !== 'ranking' && field.type !== 'grid'} disabled={disabled} onChange={(options) => set((f) => { f.options = options; })} />
          {(field.type === 'matrix' || field.type === 'grid') && (
            <Row label="Lines">
              <div className="clb-columns">
                {(field.rows ?? []).map((row, index) => (
                  <div key={index} className="clb-line">
                    <Input disabled={disabled} aria-label={`Line ${index + 1}`} placeholder="Statement" value={text(row.label)} onChange={(e) => set((f) => { f.rows![index]!.label = spanish && typeof row.label === 'object' ? { ...row.label, en: e.target.value } : e.target.value; })} />
                    {spanish && <Input disabled={disabled} lang="es" aria-label={`Line ${index + 1} in Spanish`} placeholder="Spanish text" value={typeof row.label === 'object' ? row.label.es ?? '' : ''} onChange={(e) => set((f) => { f.rows![index]!.label = e.target.value ? { en: text(row.label), es: e.target.value } : text(row.label); })} />}
                    <Button type="text" size="small" disabled={disabled || (field.rows ?? []).length === 1} icon={<Icon name="trash" />} aria-label="Remove line" onClick={() => set((f) => { f.rows!.splice(index, 1); })} />
                  </div>
                ))}
                {!disabled && <Button size="small" icon={<Icon name="plus" />} onClick={() => set((f) => { f.rows = [...(f.rows ?? []), { key: uniqueKey(`line_${(f.rows?.length ?? 0) + 1}`, (f.rows ?? []).map((r) => r.key)), label: '' }]; })}>Add a line</Button>}
              </div>
            </Row>
          )}
        </div>
      ),
    }] : []),
    ...(field.type === 'yes_no' ? [{
      key: 'points', label: 'Points',
      children: (
        <div className="clb-grid2">
          <Row label="Points for Yes" htmlFor={id('py')}><InputNumber id={id('py')} disabled={disabled} className="clb-points" placeholder="1" value={field.scoreMap?.yes ?? null} onChange={(v) => set((f) => { const m = { ...(f.scoreMap ?? {}) }; if (v === null) delete m.yes; else m.yes = v; f.scoreMap = Object.keys(m).length ? m : undefined; })} /></Row>
          <Row label="Points for No" htmlFor={id('pn')}><InputNumber id={id('pn')} disabled={disabled} className="clb-points" placeholder="0" value={field.scoreMap?.no ?? null} onChange={(v) => set((f) => { const m = { ...(f.scoreMap ?? {}) }; if (v === null) delete m.no; else m.no = v; f.scoreMap = Object.keys(m).length ? m : undefined; })} /></Row>
        </div>
      ),
    }] : []),
    ...(field.type === 'scale' ? [{
      key: 'scale', label: 'Scale',
      children: (
        <div className="clb-props">
          <div className="clb-grid3">
            <Row label="Lowest" htmlFor={id('smin')}><InputNumber id={id('smin')} disabled={disabled} className="clb-points" value={field.scale?.min ?? 0} onChange={(v) => set((f) => { f.scale = { ...(f.scale ?? { min: 0, max: 10 }), min: v ?? 0 }; })} /></Row>
            <Row label="Highest" htmlFor={id('smax')}><InputNumber id={id('smax')} disabled={disabled} className="clb-points" value={field.scale?.max ?? 10} onChange={(v) => set((f) => { f.scale = { ...(f.scale ?? { min: 0, max: 10 }), max: v ?? 10 }; })} /></Row>
            <Row label="Step" htmlFor={id('sstep')}><InputNumber id={id('sstep')} disabled={disabled} className="clb-points" min={0.01} placeholder="1" value={field.scale?.step ?? null} onChange={(v) => set((f) => { f.scale = { ...(f.scale ?? { min: 0, max: 10 }), step: v ?? undefined }; })} /></Row>
          </div>
          <TextField id={id('sminl')} label="Low label" value={field.scale?.minLabel} spanish={spanish} disabled={disabled} onChange={(v) => set((f) => { f.scale = { ...(f.scale ?? { min: 0, max: 10 }), minLabel: v }; })} />
          <TextField id={id('smaxl')} label="High label" value={field.scale?.maxLabel} spanish={spanish} disabled={disabled} onChange={(v) => set((f) => { f.scale = { ...(f.scale ?? { min: 0, max: 10 }), maxLabel: v }; })} />
        </div>
      ),
    }] : []),
    ...(field.type === 'table' ? [{ key: 'columns', label: 'Entry fields', children: <ColumnsEditor columns={field.columns ?? []} spanish={spanish} disabled={disabled} onChange={(columns) => set((f) => { f.columns = columns; })} /> }] : []),
    ...(field.type === 'calculated' ? [{ key: 'formula', label: 'Formula', children: <FormulaInput id={id('formula')} def={def} disabled={disabled} value={field.formula} onChange={(formula) => set((f) => { f.formula = formula; })} /> }] : []),
    ...(field.type === 'score' ? [{
      key: 'score', label: 'Score',
      children: (def.scoring ?? []).length
        ? <Select aria-label="Score to show" className="ss-full" disabled={disabled} value={field.score} onChange={(v) => set((f) => { f.score = v; })} options={(def.scoring ?? []).map((s) => ({ value: s.key, label: text(s.label) || s.key }))} />
        : <Alert type="warning" showIcon title="No scores defined. Add one under Scoring and alerts." />,
    }] : []),
    ...(field.type === 'lookup' ? [{ key: 'lookup', label: 'Search', children: <Select aria-label="Record type" className="ss-full" disabled={disabled} value={field.lookup?.object} onChange={(object) => set((f) => { f.lookup = { object }; })} options={LOOKUP_OBJECTS.map(([value, label]) => ({ value, label }))} /> }] : []),
    ...(!isStatic && !isResult ? [{ key: 'checks', label: 'Validation', children: <Validation field={field} set={(change) => set((f) => change(f))} def={def} disabled={disabled} /> }] : []),
    {
      key: 'logic', label: <span>Logic {(field.showIf || field.requiredIf) && <Tag color="blue" variant="outlined">On</Tag>}</span>,
      children: (
        <div className="clb-props">
          <Row label="Show when"><ConditionEditor def={def} value={field.showIf} avoid={field.key} disabled={disabled} emptyText="Always shown." onChange={(c) => set((f) => { f.showIf = c; })} /></Row>
          {!isStatic && !isResult && <Row label="Required when" help={field.required ? 'This question is already required, so this rule has no effect.' : undefined}><ConditionEditor def={def} value={field.requiredIf} avoid={field.key} disabled={disabled} emptyText="No extra rule." onChange={(c) => set((f) => { f.requiredIf = c; })} /></Row>}
          {!isStatic && !isResult && <Row label="Locked when"><ConditionEditor def={def} value={field.readOnlyIf} avoid={field.key} disabled={disabled} emptyText="Never locked." onChange={(c) => set((f) => { f.readOnlyIf = c; })} /></Row>}
          {['short_text', 'number', 'single_choice', 'dropdown', 'yes_no', 'hidden'].includes(field.type) && (
            <Row label="Set the answer when">
              <ConditionEditor def={def} value={field.valueIf?.[0]?.when} avoid={field.key} disabled={disabled} emptyText="Never set by a rule." onChange={(c) => set((f) => { f.valueIf = c ? [{ when: c, value: f.valueIf?.[0]?.value ?? '' }] : undefined; })} />
              {field.valueIf?.[0] && <Input disabled={disabled} aria-label="Set answer to" placeholder="Set answer to" value={String(field.valueIf[0].value ?? '')} onChange={(e) => set((f) => { f.valueIf![0]!.value = e.target.value; })} />}
            </Row>
          )}
          {['single_choice', 'multi_choice', 'dropdown'].includes(field.type) && <ChoiceRules def={def} field={field} disabled={disabled} onChange={(options) => set((f) => { f.options = options; })} />}
          {scored.length > 0 && <div className="clb-row-help">Counts toward: {scored.map((s) => text(s.label) || s.key).join(', ')}.</div>}
        </div>
      ),
    },
    ...(!isStatic && !isResult && !['matrix', 'table', 'signature', 'file', 'initials', 'grid'].includes(field.type) ? [{
      key: 'data', label: <span>Prefill and save to record {(prefill || writeback) && <Tag color="blue" variant="outlined">On</Tag>}</span>,
      children: (
        <div className="clb-props">
          <Row label="Fill in from" help="The answer starts with this fact when staff open the form. It is marked so staff check it." htmlFor={id('prefill')}>
            <Select id={id('prefill')} disabled={disabled} allowClear showSearch={{ optionFilterProp: 'label' }} placeholder="Nothing" value={prefill?.source} options={PREFILL_SOURCES} onChange={(source) => mutate((draft) => { const rest = (draft.prefill ?? []).filter((m) => m.field !== field.key); draft.prefill = source ? [...rest, { field: field.key, source, editable: prefill?.editable ?? true }] : rest.length ? rest : undefined; })} />
          </Row>
          {prefill && <Checkbox disabled={disabled} checked={prefill.editable !== false} onChange={(e) => mutate((draft) => { const m = draft.prefill?.find((x) => x.field === field.key); if (m) m.editable = e.target.checked; })}>Staff can change the filled-in value</Checkbox>}
          <Row label="Save to record field" htmlFor={id('writeback')}>
            <Select id={id('writeback')} disabled={disabled} allowClear showSearch={{ optionFilterProp: 'label' }} placeholder="None" value={writeback?.target} options={WRITEBACK_TARGETS.some((t) => t.value === writeback?.target) || !writeback ? WRITEBACK_TARGETS : [...WRITEBACK_TARGETS, { value: writeback.target, label: writeback.target }]} onChange={(target) => mutate((draft) => { const rest = (draft.writeback ?? []).filter((m) => m.field !== field.key); draft.writeback = target ? [...rest, { field: field.key, target, mode: writeback?.mode ?? 'review' }] : rest.length ? rest : undefined; })} />
          </Row>
          {writeback && (
            <Row label="Save mode" htmlFor={id('wbmode')}>
              <Select id={id('wbmode')} disabled={disabled} value={writeback.mode} onChange={(mode) => mutate((draft) => { const m = draft.writeback?.find((x) => x.field === field.key); if (m) m.mode = mode; })} options={[{ value: 'review', label: 'After review' }, { value: 'if_empty', label: 'Only if empty' }, { value: 'overwrite', label: 'Overwrite' }]} />
            </Row>
          )}
        </div>
      ),
    }] : []),
    ...(!isStatic ? [{
      key: 'layout', label: 'Layout',
      children: (
        <div className="clb-props">
          <Row label="Width">
            <Segmented disabled={disabled} value={field.layout?.span ?? 0} onChange={(span) => set((f) => { const layout = { ...(f.layout ?? {}) }; if (span) layout.span = span as 1 | 2 | 3 | 4; else delete layout.span; f.layout = Object.keys(layout).length ? layout : undefined; })} options={[{ value: 0, label: 'Automatic' }, { value: 1, label: 'Quarter' }, { value: 2, label: 'Half' }, { value: 3, label: 'Three quarters' }, { value: 4, label: 'Full' }]} />
          </Row>
          {field.type === 'single_choice' && <Checkbox disabled={disabled} checked={Boolean(field.layout?.group)} onChange={(e) => set((f) => { const layout = { ...(f.layout ?? {}) }; if (e.target.checked) layout.group = 'matrix'; else delete layout.group; f.layout = Object.keys(layout).length ? layout : undefined; })}>Group with adjacent questions that share these choices</Checkbox>}
        </div>
      ),
    }] : []),
    {
      key: 'more', label: 'More',
      children: (
        <div className="clb-props">
          {!isStatic && <TextField id={id('note')} label="Staff note" value={field.note} spanish={false} multiline disabled={disabled} onChange={(v) => set((f) => { f.note = v; })} />}
            {!isStatic && <Row label="Question number" help="For example 10a" htmlFor={id('number')}><Input id={id('number')} disabled={disabled} maxLength={8} value={field.number ?? ''} onChange={(e) => set((f) => { f.number = e.target.value || undefined; })} /></Row>}
          <Row label="Export key" htmlFor={id('key')} help={published ? 'Used in rules, scores, and reports. Changing it on a published form starts a new answer history.' : 'Used in rules, scores, formulas and exports. Lowercase letters, numbers and underscores.'}>
            <ShortName id={id('key')} disabled={disabled} value={field.key} taken={allFields(def).map((f) => f.key)} onCommit={(next) => { mutate((draft) => renameFieldKey(draft, field.key, next)); onRenamed(next); }} />
          </Row>
        </div>
      ),
    },
  ];
  return (
    <div className="clb-panel">
      {field.wordingPending && <Alert type="warning" showIcon className="clb-gap-bottom" title="Wording not loaded" />}
      <Collapse key={field.key} size="small" ghost defaultActiveKey={['question', 'choices', 'formula', 'score', 'columns', 'scale']} items={items} className="clb-collapse" />
    </div>
  );
}

/** A choice can be offered only when another answer allows it. */
function ChoiceRules({ def, field, onChange, disabled }: { def: FormDefinition; field: FormField; onChange: (options: FormOption[]) => void; disabled?: boolean }) {
  const [at, setAt] = useState(0);
  const options = field.options ?? [];
  const option = options[at] ?? options[0];
  if (!option) return null;
  return (
    <Row label="Offer a choice only when">
      <Select aria-label="Choice" disabled={disabled} showSearch={searchBox(options.length)} value={options.indexOf(option)} onChange={setAt} options={options.map((o, i) => ({ value: i, label: `${text(o.label) || String(o.value)}${o.showIf ? ' (has a rule)' : ''}` }))} />
      <ConditionEditor def={def} value={option.showIf} avoid={field.key} disabled={disabled} emptyText="Always offered." onChange={(c) => onChange(options.map((o) => (o === option ? { ...o, showIf: c } : o)))} />
    </Row>
  );
}

function PicturePick({ value, onChange, disabled, clearable }: { value?: string; onChange: (value: string | undefined) => void; disabled?: boolean; clearable?: boolean }) {
  const { message } = App.useApp();
  const pick = (file: File) => {
    if (!/^image\/(png|jpeg)$/.test(file.type) || file.size > 400_000) { void message.error('Use a PNG or JPG picture under 400 KB.'); return; }
    const reader = new FileReader(); reader.onload = () => onChange(String(reader.result)); reader.readAsDataURL(file);
  };
  return (
    <div className="clb-picture">
      {value && <img src={value} alt="Chosen" />}
      {!disabled && <Upload showUploadList={false} accept="image/png,image/jpeg" beforeUpload={(f) => { pick(f); return false; }}><Button>Choose picture</Button></Upload>}
      {!disabled && clearable && value && <Button type="text" onClick={() => onChange(undefined)}>Use the body outline</Button>}
    </div>
  );
}

export function SectionProperties({ def, page, section, mutate, disabled }: { def: FormDefinition; page: FormPage; section: FormSection; mutate: Mutate; disabled?: boolean }) {
  const spanish = hasSpanish(def);
  const set = (change: (s: FormSection) => void) => mutate((draft) => { const s = draft.pages.find((p) => p.key === page.key)?.sections.find((x) => x.key === section.key); if (s) change(s); });
  return (
    <div className="clb-panel">
      <div className="clb-panel-head"><Tag variant="outlined">Section</Tag><Typography.Text strong ellipsis>{text(section.title) || 'Untitled section'}</Typography.Text></div>
      <div className="clb-props">
        <TextField id="clb-s-title" label="Section heading" value={section.title} spanish={spanish} disabled={disabled} onChange={(v) => set((s) => { s.title = v; })} />
        <TextField id="clb-s-desc" label="Section description" value={section.description} spanish={spanish} multiline disabled={disabled} onChange={(v) => set((s) => { s.description = v; })} />
        <label className="clb-switch"><Switch size="small" disabled={disabled} checked={Boolean(section.collapsible)} onChange={(on) => set((s) => { s.collapsible = on || undefined; })} /> The section can be folded away</label>
        <Row label="Show when"><ConditionEditor def={def} value={section.showIf} disabled={disabled} emptyText="Always shown." onChange={(c) => set((s) => { s.showIf = c; })} /></Row>
      </div>
    </div>
  );
}

export function PageProperties({ def, page, mutate, disabled }: { def: FormDefinition; page: FormPage; mutate: Mutate; disabled?: boolean }) {
  const spanish = hasSpanish(def);
  const set = (change: (p: FormPage) => void) => mutate((draft) => { const p = draft.pages.find((x) => x.key === page.key); if (p) change(p); });
  return (
    <div className="clb-panel">
      <div className="clb-panel-head"><Tag variant="outlined">Page {def.pages.indexOf(page) + 1}</Tag><Typography.Text strong ellipsis>{text(page.title) || 'Untitled page'}</Typography.Text></div>
      <div className="clb-props">
        <TextField id="clb-p-title" label="Page title" value={page.title} spanish={spanish} disabled={disabled} onChange={(v) => set((p) => { p.title = v; })} />
        <Row label="Show when"><ConditionEditor def={def} value={page.showIf} disabled={disabled} emptyText="Always shown." onChange={(c) => set((p) => { p.showIf = c; })} /></Row>
      </div>
    </div>
  );
}
