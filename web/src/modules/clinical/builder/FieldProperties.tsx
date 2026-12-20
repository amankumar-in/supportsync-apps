// The settings panel for the selected question, section or page.
import { ArrowDownOutlined, ArrowUpOutlined, DeleteOutlined, PlusOutlined, SnippetsOutlined } from '@ant-design/icons';
import { Alert, Button, Checkbox, Collapse, Input, InputNumber, Modal, Popover, Segmented, Select, Switch, Tag, Tooltip, Typography } from 'antd';
import { useEffect, useState } from 'react';
import { allFields, formulaRefs, parseFormula, type FormDefinition, type FormField, type FormFieldType, type FormOption, type FormPage, type FormSection } from '../forms-eval';
import { FIELD_TYPES, FORMULA_FUNCTIONS, LOOKUP_OBJECTS, PREFILL_SOURCES, WRITEBACK_TARGETS, findField, hasSpanish, moveItem, newField, renameFieldKey, text, toKey, typeLabel, uniqueKey } from './defs';
import { ConditionEditor, Row, TextField } from './pieces';

export type Mutate = (change: (draft: FormDefinition) => void) => void;
const CHOICE_TYPES: FormFieldType[] = ['single_choice', 'multi_choice', 'dropdown', 'matrix'];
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
      {clash && <div className="clb-row-error">Another question already uses this short name.</div>}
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

export function OptionsEditor({ options, onChange, spanish, exclusive, disabled, scores = true }: { options: FormOption[]; onChange: (options: FormOption[]) => void; spanish: boolean; exclusive?: boolean; disabled?: boolean; scores?: boolean }) {
  const [bulk, setBulk] = useState<string | null>(null);
  const [replace, setReplace] = useState(false);
  const set = (index: number, patch: Partial<FormOption>) => onChange(options.map((o, i) => (i === index ? { ...o, ...patch } : o)));
  const move = (index: number, to: number) => { const next = [...options]; moveItem(next, index, to); onChange(next); };
  const add = () => { const value = uniqueKey(`option_${options.length + 1}`, options.map((o) => String(o.value))); onChange([...options, { value, label: '' }]); };
  const duplicates = options.some((o, i) => options.findIndex((x) => String(x.value) === String(o.value)) !== i);
  return (
    <div className="clb-options">
      <div className={`clb-option clb-option-head${scores ? '' : ' clb-option-noscore'}`} aria-hidden><span>Choice shown</span><span>Stored value</span>{scores && <span>Points</span>}<span /></div>
      {options.map((option, index) => (
        <div key={index} className={`clb-option${scores ? '' : ' clb-option-noscore'}`}>
          <div className="clb-option-label">
            <Input disabled={disabled} aria-label={`Choice ${index + 1} wording`} placeholder="Choice" value={text(option.label)} onChange={(e) => set(index, { label: spanish && typeof option.label === 'object' ? { ...option.label, en: e.target.value } : e.target.value })} />
            {spanish && <Input disabled={disabled} lang="es" aria-label={`Choice ${index + 1} in Spanish`} placeholder="Spanish wording" value={typeof option.label === 'object' ? option.label.es ?? '' : ''} onChange={(e) => set(index, { label: e.target.value ? { en: text(option.label), es: e.target.value } : text(option.label) })} />}
            {exclusive && <Checkbox disabled={disabled} checked={Boolean(option.exclusive)} onChange={(e) => set(index, { exclusive: e.target.checked || undefined })}>Clears the other choices (for “None of these”)</Checkbox>}
          </div>
          <Input disabled={disabled} aria-label={`Choice ${index + 1} stored value`} value={String(option.value)} onChange={(e) => { const v = e.target.value; set(index, { value: v !== '' && !Number.isNaN(Number(v)) && typeof option.value === 'number' ? Number(v) : v !== '' && /^-?\d+(\.\d+)?$/.test(v) ? Number(v) : v }); }} />
          {scores && <InputNumber disabled={disabled} aria-label={`Choice ${index + 1} points`} className="clb-points" placeholder="—" value={option.score ?? null} onChange={(v) => set(index, { score: v ?? undefined })} />}
          <span className="clb-option-tools">
            <Tooltip title="Move up"><Button type="text" size="small" disabled={disabled || index === 0} icon={<ArrowUpOutlined />} aria-label="Move choice up" onClick={() => move(index, index - 1)} /></Tooltip>
            <Tooltip title="Move down"><Button type="text" size="small" disabled={disabled || index === options.length - 1} icon={<ArrowDownOutlined />} aria-label="Move choice down" onClick={() => move(index, index + 1)} /></Tooltip>
            <Tooltip title="Remove"><Button type="text" size="small" danger disabled={disabled} icon={<DeleteOutlined />} aria-label="Remove choice" onClick={() => onChange(options.filter((_, i) => i !== index))} /></Tooltip>
          </span>
        </div>
      ))}
      {duplicates && <div className="clb-row-error">Two choices have the same stored value. Each needs its own.</div>}
      {!disabled && (
        <div className="clb-rule-add">
          <Button size="small" icon={<PlusOutlined />} onClick={add}>Add a choice</Button>
          <Button size="small" icon={<SnippetsOutlined />} onClick={() => { setBulk(''); setReplace(false); }}>Paste a list</Button>
        </div>
      )}
      <Modal
        title="Paste a list of choices" open={bulk !== null} okText={replace ? 'Replace the choices' : 'Add these choices'} destroyOnHidden
        onCancel={() => setBulk(null)} okButtonProps={{ disabled: !parseBulk(bulk ?? '', []).length }}
        onOk={() => { const parsed = parseBulk(bulk ?? '', replace ? [] : options); onChange(replace ? parsed : [...options, ...parsed]); setBulk(null); }}
      >
        <Typography.Paragraph type="secondary">One choice per line. To set the stored value and points, add them after a bar: <code>Several days | 1 | 1</code></Typography.Paragraph>
        <Input.TextArea autoFocus aria-label="Choices, one per line" rows={8} value={bulk ?? ''} onChange={(e) => setBulk(e.target.value)} placeholder={'Not at all | 0 | 0\nSeveral days | 1 | 1\nMore than half the days | 2 | 2\nNearly every day | 3 | 3'} />
        <Checkbox className="clb-gap-top" checked={replace} onChange={(e) => setReplace(e.target.checked)}>Replace the choices that are there now</Checkbox>
        <div className="clb-row-help">{parseBulk(bulk ?? '', []).length} choices found.</div>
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
        <Popover trigger="click" title="What a formula can use" content={<div className="clb-functions"><p>Use short names of questions, numbers, text in quotes, + − * / %, comparisons, and these:</p><dl>{FORMULA_FUNCTIONS.map(([name, what]) => <div key={name}><dt><code>{name}</code></dt><dd>{what}</dd></div>)}</dl></div>}>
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
          {spanish && <Input disabled={disabled} lang="es" aria-label={`Column ${index + 1} label in Spanish`} placeholder="Spanish wording" value={typeof column.label === 'object' ? column.label.es ?? '' : ''} onChange={(e) => set(index, { label: e.target.value ? { en: text(column.label), es: e.target.value } : text(column.label) })} />}
          <Select disabled={disabled} aria-label={`Column ${index + 1} kind of answer`} value={column.type} options={COLUMN_TYPES.map((t) => ({ value: t, label: typeLabel(t) }))} onChange={(type) => set(index, { type, options: type === 'dropdown' ? column.options ?? [{ value: 'option_1', label: 'First choice' }] : undefined })} />
          {column.type === 'dropdown' && <Input disabled={disabled} aria-label={`Column ${index + 1} choices`} placeholder="Choices, separated by commas" value={(column.options ?? []).map((o) => text(o.label)).join(', ')} onChange={(e) => set(index, { options: e.target.value.split(',').map((s) => s.trim()).filter(Boolean).map((label) => ({ value: toKey(label, 'option'), label })) })} />}
          <span className="clb-column-tools">
            <Checkbox disabled={disabled} checked={Boolean(column.required)} onChange={(e) => set(index, { required: e.target.checked || undefined })}>Required</Checkbox>
            <Button type="text" size="small" danger disabled={disabled || columns.length === 1} icon={<DeleteOutlined />} aria-label="Remove column" onClick={() => onChange(columns.filter((_, i) => i !== index))} />
          </span>
        </div>
      ))}
      {!disabled && <Button size="small" icon={<PlusOutlined />} onClick={() => onChange([...columns, { key: uniqueKey(`column_${columns.length + 1}`, columns.map((c) => c.key)), type: 'short_text', label: '' }])}>Add a column</Button>}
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
  if (type === 'short_text' || type === 'long_text') {
    return (
      <div className="clb-grid2">
        {num('minLength', 'Fewest characters')}{num('maxLength', 'Most characters')}
        <Row label="Pattern the answer must match" help="For example ^[0-9]{8}[A-Z]$ for a Medi-Cal number. Leave empty for none." htmlFor="clb-v-pattern"><Input id="clb-v-pattern" disabled={disabled} className="clb-mono" value={v.pattern ?? ''} onChange={(e) => put({ pattern: e.target.value })} /></Row>
        <Row label="Message when it does not match" htmlFor="clb-v-pm"><Input id="clb-v-pm" disabled={disabled} value={text(v.patternMessage)} onChange={(e) => put({ patternMessage: e.target.value })} /></Row>
      </div>
    );
  }
  if (type === 'number') return <div className="clb-grid2">{num('min', 'Lowest allowed')}{num('max', 'Highest allowed')}{num('decimals', 'Decimal places')}<div className="clb-row">{flag('integer', 'Whole numbers only')}</div></div>;
  if (type === 'date') {
    return (
      <div className="clb-grid2">
        <div className="clb-row">{flag('notFuture', 'Cannot be in the future')}{flag('notPast', 'Cannot be in the past')}</div>
        <Row label="Not before another date in the form" htmlFor="clb-v-nbf"><Select id="clb-v-nbf" disabled={disabled} allowClear placeholder="None" value={v.notBeforeField} onChange={(value) => put({ notBeforeField: value })} options={dates.map((f) => ({ value: f.key, label: text(f.label) }))} /></Row>
        <Row label="Earliest date" htmlFor="clb-v-min"><Input id="clb-v-min" disabled={disabled} placeholder="YYYY-MM-DD" value={v.minDate ?? ''} onChange={(e) => put({ minDate: e.target.value })} /></Row>
        <Row label="Latest date" htmlFor="clb-v-max"><Input id="clb-v-max" disabled={disabled} placeholder="YYYY-MM-DD" value={v.maxDate ?? ''} onChange={(e) => put({ maxDate: e.target.value })} /></Row>
      </div>
    );
  }
  if (type === 'multi_choice') return <div className="clb-grid2">{num('minSelected', 'Fewest choices')}{num('maxSelected', 'Most choices')}</div>;
  if (type === 'table') return <div className="clb-grid2">{num('minRows', 'Fewest entries')}{num('maxRows', 'Most entries')}</div>;
  if (type === 'file') {
    return (
      <div className="clb-grid2">
        {num('maxFiles', 'Most files')}{num('maxFileMb', 'Largest file (MB)')}
        <Row label="Kinds of file allowed" help="Leave empty for any." htmlFor="clb-v-ft"><Select id="clb-v-ft" disabled={disabled} mode="tags" value={v.fileTypes ?? []} onChange={(value) => put({ fileTypes: value.length ? value : undefined })} options={['.pdf', '.jpg', '.png', '.docx'].map((x) => ({ value: x, label: x }))} /></Row>
      </div>
    );
  }
  return <Typography.Text type="secondary">This kind of question checks itself (for example a phone number must have 10 digits).</Typography.Text>;
}

export function FieldProperties({ def, fieldKey, mutate, disabled, onRenamed, published }: { def: FormDefinition; fieldKey: string; mutate: Mutate; disabled?: boolean; onRenamed: (key: string) => void; published: boolean }) {
  const spot = findField(def, fieldKey);
  if (!spot) return null;
  const field = spot.field;
  const spanish = hasSpanish(def);
  const set = (change: (f: FormField, draft: FormDefinition) => void) => mutate((draft) => { const found = findField(draft, fieldKey); if (found) change(found.field, draft); });
  const isChoice = CHOICE_TYPES.includes(field.type);
  const isStatic = field.type === 'heading' || field.type === 'instructions';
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
    delete f.validation;
  });
  const scored = (def.scoring ?? []).filter((s) => s.items?.some((i) => i === field.key || i.startsWith(`${field.key}.`)));

  const items = [
    {
      key: 'question', label: isStatic ? 'Text' : 'Question',
      children: (
        <div className="clb-props">
          <TextField id={id('label')} label={field.type === 'instructions' ? 'Text the person reads' : field.type === 'heading' ? 'Heading' : 'Question wording'} value={field.label} spanish={spanish} multiline disabled={disabled} onChange={(v) => set((f) => { f.label = v ?? ''; })} />
          {!isStatic && <TextField id={id('help')} label="Help text under the question" value={field.help} spanish={spanish} multiline disabled={disabled} onChange={(v) => set((f) => { f.help = v; })} />}
          {TEXT_TYPES.includes(field.type) && <TextField id={id('placeholder')} label="Grey hint inside the empty box" value={field.placeholder} spanish={spanish} disabled={disabled} onChange={(v) => set((f) => { f.placeholder = v; })} />}
          {!isStatic && <TextField id={id('note')} label="Note for staff" help="Shown to staff only, for example an instruction printed on the official form." value={field.note} spanish={false} multiline disabled={disabled} onChange={(v) => set((f) => { f.note = v; })} />}
          <div className="clb-grid2">
            <Row label="Kind of question" htmlFor={id('type')}>
              <Select id={id('type')} disabled={disabled} value={field.type} onChange={changeType} showSearch={{ optionFilterProp: 'label' }} options={FIELD_TYPES.map((t) => ({ value: t.type, label: t.label }))} />
            </Row>
            {!isStatic && <Row label="Number shown" help="For example 10a" htmlFor={id('number')}><Input id={id('number')} disabled={disabled} maxLength={8} value={field.number ?? ''} onChange={(e) => set((f) => { f.number = e.target.value || undefined; })} /></Row>}
          </div>
          <Row label="Short name" htmlFor={id('key')} help={published ? 'Used in rules, scores and reports. Changing it on a published form starts a new history for this question.' : 'Used in rules, scores, formulas and exports. Lowercase letters, numbers and underscores.'}>
            <ShortName id={id('key')} disabled={disabled} value={field.key} taken={allFields(def).map((f) => f.key)} onCommit={(next) => { mutate((draft) => renameFieldKey(draft, field.key, next)); onRenamed(next); }} />
          </Row>
          {!isStatic && !isResult && (
            <div className="clb-switches">
              <label className="clb-switch"><Switch size="small" disabled={disabled} checked={Boolean(field.required)} onChange={(on) => set((f) => { f.required = on || undefined; })} /> An answer is required</label>
              <label className="clb-switch"><Switch size="small" disabled={disabled} checked={Boolean(field.readOnly)} onChange={(on) => set((f) => { f.readOnly = on || undefined; })} /> Cannot be changed by the person filling it in</label>
              <label className="clb-switch"><Switch size="small" disabled={disabled} checked={Boolean(field.sensitive)} onChange={(on) => set((f) => { f.sensitive = on || undefined; })} /> Restricted: hide the answer from people without access to sensitive information</label>
            </div>
          )}
          {['short_text', 'long_text', 'number', 'yes_no', 'single_choice', 'dropdown', 'scale'].includes(field.type) && (
            <Row label="Answer filled in to start with" help="Leave empty so nothing is chosen for the person." htmlFor={id('default')}>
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
          <OptionsEditor options={field.options ?? []} spanish={spanish} exclusive={field.type === 'multi_choice'} disabled={disabled} onChange={(options) => set((f) => { f.options = options; })} />
          {field.type === 'matrix' && (
            <Row label="Lines (one statement each)">
              <div className="clb-columns">
                {(field.rows ?? []).map((row, index) => (
                  <div key={index} className="clb-line">
                    <Input disabled={disabled} aria-label={`Line ${index + 1}`} placeholder="Statement" value={text(row.label)} onChange={(e) => set((f) => { f.rows![index]!.label = spanish && typeof row.label === 'object' ? { ...row.label, en: e.target.value } : e.target.value; })} />
                    {spanish && <Input disabled={disabled} lang="es" aria-label={`Line ${index + 1} in Spanish`} placeholder="Spanish wording" value={typeof row.label === 'object' ? row.label.es ?? '' : ''} onChange={(e) => set((f) => { f.rows![index]!.label = e.target.value ? { en: text(row.label), es: e.target.value } : text(row.label); })} />}
                    <Button type="text" size="small" danger disabled={disabled || (field.rows ?? []).length === 1} icon={<DeleteOutlined />} aria-label="Remove line" onClick={() => set((f) => { f.rows!.splice(index, 1); })} />
                  </div>
                ))}
                {!disabled && <Button size="small" icon={<PlusOutlined />} onClick={() => set((f) => { f.rows = [...(f.rows ?? []), { key: uniqueKey(`line_${(f.rows?.length ?? 0) + 1}`, (f.rows ?? []).map((r) => r.key)), label: '' }]; })}>Add a line</Button>}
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
          <TextField id={id('sminl')} label="What the lowest value means" value={field.scale?.minLabel} spanish={spanish} disabled={disabled} onChange={(v) => set((f) => { f.scale = { ...(f.scale ?? { min: 0, max: 10 }), minLabel: v }; })} />
          <TextField id={id('smaxl')} label="What the highest value means" value={field.scale?.maxLabel} spanish={spanish} disabled={disabled} onChange={(v) => set((f) => { f.scale = { ...(f.scale ?? { min: 0, max: 10 }), maxLabel: v }; })} />
        </div>
      ),
    }] : []),
    ...(field.type === 'table' ? [{ key: 'columns', label: 'What each entry asks', children: <ColumnsEditor columns={field.columns ?? []} spanish={spanish} disabled={disabled} onChange={(columns) => set((f) => { f.columns = columns; })} /> }] : []),
    ...(field.type === 'calculated' ? [{ key: 'formula', label: 'Formula', children: <FormulaInput id={id('formula')} def={def} disabled={disabled} value={field.formula} onChange={(formula) => set((f) => { f.formula = formula; })} /> }] : []),
    ...(field.type === 'score' ? [{
      key: 'score', label: 'Which score to show',
      children: (def.scoring ?? []).length
        ? <Select aria-label="Score to show" className="ss-full" disabled={disabled} value={field.score} onChange={(v) => set((f) => { f.score = v; })} options={(def.scoring ?? []).map((s) => ({ value: s.key, label: text(s.label) || s.key }))} />
        : <Alert type="warning" showIcon title="This form has no score yet. Add one under Scoring and alerts." />,
    }] : []),
    ...(field.type === 'lookup' ? [{ key: 'lookup', label: 'What to search', children: <Select aria-label="Records to search" className="ss-full" disabled={disabled} value={field.lookup?.object} onChange={(object) => set((f) => { f.lookup = { object }; })} options={LOOKUP_OBJECTS.map(([value, label]) => ({ value, label }))} /> }] : []),
    ...(!isStatic && !isResult ? [{ key: 'checks', label: 'Checks on the answer', children: <Validation field={field} set={(change) => set((f) => change(f))} def={def} disabled={disabled} /> }] : []),
    {
      key: 'logic', label: <span>Logic {(field.showIf || field.requiredIf) && <Tag color="blue" variant="outlined">On</Tag>}</span>,
      children: (
        <div className="clb-props">
          <Row label="Show this question when"><ConditionEditor def={def} value={field.showIf} avoid={field.key} disabled={disabled} emptyText="Always shown." onChange={(c) => set((f) => { f.showIf = c; })} /></Row>
          {!isStatic && !isResult && <Row label="Require an answer when" help={field.required ? 'This question is always required, so this rule adds nothing.' : undefined}><ConditionEditor def={def} value={field.requiredIf} avoid={field.key} disabled={disabled} emptyText="No extra rule." onChange={(c) => set((f) => { f.requiredIf = c; })} /></Row>}
          {scored.length > 0 && <div className="clb-row-help">Counts toward: {scored.map((s) => text(s.label) || s.key).join(', ')}.</div>}
        </div>
      ),
    },
    ...(!isStatic && !isResult && !['matrix', 'table', 'signature', 'file'].includes(field.type) ? [{
      key: 'data', label: <span>Prefill and save to record {(prefill || writeback) && <Tag color="blue" variant="outlined">On</Tag>}</span>,
      children: (
        <div className="clb-props">
          <Row label="Fill in from" help="The answer starts with this fact when staff open the form. It is marked so staff check it." htmlFor={id('prefill')}>
            <Select id={id('prefill')} disabled={disabled} allowClear showSearch={{ optionFilterProp: 'label' }} placeholder="Nothing" value={prefill?.source} options={PREFILL_SOURCES} onChange={(source) => mutate((draft) => { const rest = (draft.prefill ?? []).filter((m) => m.field !== field.key); draft.prefill = source ? [...rest, { field: field.key, source, editable: prefill?.editable ?? true }] : rest.length ? rest : undefined; })} />
          </Row>
          {prefill && <Checkbox disabled={disabled} checked={prefill.editable !== false} onChange={(e) => mutate((draft) => { const m = draft.prefill?.find((x) => x.field === field.key); if (m) m.editable = e.target.checked; })}>Staff can change the filled-in value</Checkbox>}
          <Row label="Save the answer to" help="Only answers staff have checked are saved to the record." htmlFor={id('writeback')}>
            <Select id={id('writeback')} disabled={disabled} allowClear showSearch={{ optionFilterProp: 'label' }} placeholder="Nowhere" value={writeback?.target} options={WRITEBACK_TARGETS.some((t) => t.value === writeback?.target) || !writeback ? WRITEBACK_TARGETS : [...WRITEBACK_TARGETS, { value: writeback.target, label: writeback.target }]} onChange={(target) => mutate((draft) => { const rest = (draft.writeback ?? []).filter((m) => m.field !== field.key); draft.writeback = target ? [...rest, { field: field.key, target, mode: writeback?.mode ?? 'review' }] : rest.length ? rest : undefined; })} />
          </Row>
          {writeback && (
            <Row label="How it is saved" htmlFor={id('wbmode')}>
              <Select id={id('wbmode')} disabled={disabled} value={writeback.mode} onChange={(mode) => mutate((draft) => { const m = draft.writeback?.find((x) => x.field === field.key); if (m) m.mode = mode; })} options={[{ value: 'review', label: 'A person reviews it first' }, { value: 'if_empty', label: 'Only when the record has nothing there' }, { value: 'overwrite', label: 'Replace what the record has' }]} />
            </Row>
          )}
        </div>
      ),
    }] : []),
    ...(!isStatic ? [{
      key: 'layout', label: 'Layout',
      children: (
        <div className="clb-props">
          <Row label="Width on a wide screen">
            <Segmented disabled={disabled} value={field.layout?.span ?? 0} onChange={(span) => set((f) => { const layout = { ...(f.layout ?? {}) }; if (span) layout.span = span as 1 | 2 | 3 | 4; else delete layout.span; f.layout = Object.keys(layout).length ? layout : undefined; })} options={[{ value: 0, label: 'Automatic' }, { value: 1, label: 'Quarter' }, { value: 2, label: 'Half' }, { value: 3, label: 'Three quarters' }, { value: 4, label: 'Full' }]} />
          </Row>
          {field.type === 'single_choice' && <Checkbox disabled={disabled} checked={Boolean(field.layout?.group)} onChange={(e) => set((f) => { const layout = { ...(f.layout ?? {}) }; if (e.target.checked) layout.group = 'matrix'; else delete layout.group; f.layout = Object.keys(layout).length ? layout : undefined; })}>Show as one grid with the questions next to it that have the same choices</Checkbox>}
        </div>
      ),
    }] : []),
  ];
  return (
    <div className="clb-panel">
      <div className="clb-panel-head"><Tag variant="outlined">{typeLabel(field.type)}</Tag><Typography.Text strong ellipsis>{text(field.label) || field.key}</Typography.Text></div>
      {field.wordingPending && <Alert type="warning" showIcon className="clb-gap-bottom" title="The wording of this question is not loaded." description="The owner’s wording must be loaded before this form can be used." />}
      <Collapse key={field.key} size="small" ghost defaultActiveKey={['question', 'choices', 'formula', 'score', 'columns', 'scale']} items={items} className="clb-collapse" />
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
        <TextField id="clb-s-desc" label="Text under the heading" value={section.description} spanish={spanish} multiline disabled={disabled} onChange={(v) => set((s) => { s.description = v; })} />
        <label className="clb-switch"><Switch size="small" disabled={disabled} checked={Boolean(section.collapsible)} onChange={(on) => set((s) => { s.collapsible = on || undefined; })} /> The section can be folded away</label>
        <Row label="Show this section when"><ConditionEditor def={def} value={section.showIf} disabled={disabled} emptyText="Always shown." onChange={(c) => set((s) => { s.showIf = c; })} /></Row>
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
        <Row label="Show this page when"><ConditionEditor def={def} value={page.showIf} disabled={disabled} emptyText="Always shown." onChange={(c) => set((p) => { p.showIf = c; })} /></Row>
      </div>
    </div>
  );
}
