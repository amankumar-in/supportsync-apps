// Draws a form definition as inputs and keeps the answers. Used by the form runner, note templates, the builder's
// preview and the public member page, so it must not depend on being signed in (no useMeta here).
// Show/hide, required, validation, calculated values and scores come from forms-eval.ts, the same code the server runs.
import { WriteWithAi, type Place } from '../ai/WriteWithAi';
import { useQuery } from '@tanstack/react-query';
import { App, AutoComplete, Button, Checkbox, Grid, Input, InputNumber, Radio, Select, Slider, Tag, Typography, Upload } from 'antd';
import { Fragment, lazy, Suspense, useEffect, useMemo, useRef, useState, type ReactNode } from 'react';
import { searchBox } from '../../ui/Choose';
import { Icon } from '../../ui/Icon';
import { RichRead } from './RichRead';
import { Fold } from '../../ui/Page';
import { api } from '../../lib/api';
import { formatDate, formatTime } from '../../lib/format';
import { uploadFile } from '../documents/api';
import { Stars } from '../../platform/Stars';
import { DateInput, TimeInput } from '../../platform/FieldInput';
import { DatePicker, TimePicker } from '../../platform/pickers';
import { DATE_FORMATS, TIME_FORMATS } from '../../lib/dates-input';
import dayjs from 'dayjs';
import { API_URL } from '../../config';
import { ageOn, applyMask, labelOf, displayValue, evaluateForm, isEmpty, isHidden, isInput, isSignature, languageTag, directionOf, madeFrom, maskPattern, neutralAlerts, neutralStop, normalizeYesNo, readsAnswers, otherKey, pipe, tr, formWords, type Answers, type ContactPart, type ToolAnswer, type BodyMark, type FormDefinition, type FormEvaluation, type FormField, type FormOption, type FormSection, type Lang, type LText } from './forms-eval';
import { PhraseArea } from './notes/phrases';
import '../../styles/clinical.css';

const FormPdf = lazy(() => import('./FormPdf')); const RichAnswer = lazy(() => import('./RichAnswer'));


const PREFILL_SOURCE: Array<[string, string]> = [['member.', 'the member’s record'], ['episode.', 'the episode'], ['staff.', 'your profile'], ['agency.', 'the agency’s settings'], ['today', 'today’s date']];
export const prefillSourceLabel = (source: string) => PREFILL_SOURCE.find(([prefix]) => source.startsWith(prefix))?.[1] ?? 'the record';

export interface FormRendererProps {
  def: FormDefinition;
  answers: Answers;
  /** Called with all answers after each change, and the key of the field that changed. Leave out for a read-only view. */
  onChange?: (answers: Answers, changedKey: string) => void;
  /** The server's evaluation, when there is one. Without it the form is evaluated here. */
  evaluation?: FormEvaluation | null;
  /** Facts used by conditions such as "$ctx.member.age". */
  ctx?: Record<string, unknown>;
  today?: string;
  lang?: Lang;
  /** Shows answers as text instead of inputs. */
  readOnly?: boolean;
  /** true shows every problem; otherwise a field shows its problem only after the person has been in it. */
  showErrors?: boolean;
  /** Draw one page only. Without it every reachable page is drawn, one after another. */
  pageKey?: string;
  /** Larger controls for phones and tablets. */
  touch?: boolean;
  /** Prefix for element ids, so two forms can be on one screen. */
  idPrefix?: string;
  /** Shows the notes printed with the official form (for staff). */
  staffNotes?: boolean;
  /** False where the person is not signed in (the member page): record lookups are not offered. */
  signedIn?: boolean;
  /** The record that attached files are filed on. */
  attachTo?: { object: string; id: string };
  /** Where the person is not signed in to the staff app: the address of a question’s shown PDF. */
  assets?: { pdf: (field: string) => string; captions?: (field: string) => string };
  /** Where the person is not signed in to the staff app: sends one file and answers what was stored. */
  upload?: (field: string, file: File) => Promise<FileValue>;
  /** Where the person is not signed in to the staff app: finds addresses as they type. */
  findAddress?: (typed: string) => Promise<FoundAddress[]>;
  /** An interview: every choice stands open as a button, a list of yes and no is answered line by line. */
  tiles?: boolean;
  /** Opens a screening tool from its question. */
  tool?: (field: FormField, formKey: string) => ReactNode;
  /** Keys of fields that were carried forward or prefilled, with the words to show under them. */
  marks?: Record<string, ReactNode>; /** Why a question has no answer, by field. */ openWords?: Map<string, string>;
  /** Reading: the words of a long answer with their form, where they have one. */
  wordsOf?: (key: string) => ReactNode | undefined;
  /** Staff forms: “Write with AI” on long answers. */
  ai?: { place: Place; recordId?: string | null; memberId?: string | null; around?: () => Record<string, string> };
}

/** Evaluates a form the same way the server does. */
const localToday = () => { const d = new Date(); return `${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, '0')}-${String(d.getDate()).padStart(2, '0')}`; };
export function useFormEvaluation(def: FormDefinition | undefined, answers: Answers, options: { ctx?: Record<string, unknown>; today?: string; lang?: Lang } = {}): FormEvaluation | null {
  const { ctx, lang } = options;
  // Date limits need a "today": without one they would be silently skipped. The server checks again with the agency's own day.
  const today = options.today ?? localToday();
  return useMemo(() => {
    if (!def) return null;
    try { return evaluateForm(def, answers, { ctx, today, lang }); } catch { return null; }
  }, [def, answers, ctx, today, lang]);
}

/**
 * The evaluation of a saved response as it stands on screen. Where an answer is hidden from this person, the browser cannot work out what follows from it:
 * what shows, the scores and the warnings are then the server's, which read the real answer, and nothing is worked out from the dots.
 * What this person types is not hidden from them. So what their typing changed since the last save is added at once (`since`: the form, and the same
 * work on the answers as they were saved): a warning or a follow-up question that appears with the new answer, a score that no hidden answer goes into.
 * A warning whose rule also reads a hidden answer is said in neutral words, and is never taken away here: only the server, with the real answer, takes it back.
 */
export function withHiddenAnswers(local: FormEvaluation | null, server: FormEvaluation | null | undefined, answers: Answers, stored?: FormEvaluation['scores'] | null, since?: { def: FormDefinition; saved: FormEvaluation | null; lang?: Lang }): FormEvaluation | null {
  if (!server || !Object.values(answers).some(isHidden)) return local ?? server ?? null;
  const worked = Object.fromEntries(Object.entries(server.values).filter(([key, value]) => !(key in answers) && !isHidden(value)));
  const base: FormEvaluation = { ...server, ...(stored ? { scores: stored } : {}), values: { ...worked, ...answers } };
  if (!local) return base;
  const saved = since?.saved; if (!since || !saved) return { ...base, errors: local.errors.filter((e) => server.visible[e.field.split('.')[0]!] !== false), required: local.required, complete: local.complete };
  const { def, lang } = since; const hidden = new Set(Object.keys(answers).filter((k) => isHidden(answers[k]))); const made = madeFrom(def, hidden);
  // Shown or not: the server's word, unless the typing here changed it.
  const visible = Object.fromEntries(Object.keys({ ...server.visible, ...local.visible }).map((k) => [k, local.visible[k] !== saved.visible[k] ? Boolean(local.visible[k]) : server.visible[k] ?? Boolean(local.visible[k])]));
  const pages = server.pages.map((p) => { const now = local.pages.find((x) => x.key === p.key); const was = saved.pages.find((x) => x.key === p.key); return now && was && (now.visible !== was.visible || now.reachable !== was.reachable) ? now : p; });
  const ruleOf = (key: string) => def.alerts?.find((x) => x.key === key)?.when; const had = new Set(saved.alerts.map((a) => a.key)); const has = new Set(local.alerts.map((a) => a.key));
  const fresh = local.alerts.filter((a) => !had.has(a.key) && !server.alerts.some((x) => x.key === a.key));
  const alerts = [...server.alerts.filter((a) => !had.has(a.key) || has.has(a.key) || readsAnswers(def, ruleOf(a.key), hidden)), ...neutralAlerts(def, fresh, lang, hidden)];
  const stopReads = (key: string | undefined) => readsAnswers(def, def.stops?.find((x) => x.key === key)?.when, hidden);
  const stop = (local.stop?.key ?? null) === (saved.stop?.key ?? null) ? server.stop : local.stop ? (stopReads(local.stop.key) ? neutralStop(def, local.stop, lang, hidden) : local.stop) : server.stop && stopReads(server.stop.key) ? server.stop : null;
  const scores = Object.fromEntries(Object.entries(base.scores).map(([k, v]) => [k, made.scores.has(k) || !local.scores[k] ? v : local.scores[k]!]));
  const values = { ...worked, ...Object.fromEntries(Object.entries(local.values).filter(([k]) => !(k in answers) && !made.fields.has(k))), ...answers };
  return { ...base, values, visible, pages, alerts, stop, scores, errors: local.errors.filter((e) => visible[e.field.split('.')[0]!] !== false), warnings: local.warnings.filter((e) => visible[e.field.split('.')[0]!] !== false), required: local.required, complete: local.complete };
}

export const fieldDomId = (prefix: string, key: string) => `${prefix}-${key.replace(/[^A-Za-z0-9_-]/g, '_')}`;
/** Moves to a field and puts the keyboard there (used by "missing answers" lists). */
export function focusFormField(prefix: string, key: string) {
  const el = document.getElementById(fieldDomId(prefix, key));
  if (!el) return;
  el.scrollIntoView({ behavior: 'smooth', block: 'center' });
  // A number or a date box carries the field's id itself.
  const target = el.matches('input, textarea, select') ? el : el.querySelector<HTMLElement>('input, textarea, select, [tabindex], button');
  window.setTimeout(() => target?.focus({ preventScroll: true }), 250);
}

export interface FoundAddress { street: string; city: string; state: string; zip: string }
export interface SignatureValue { name?: string; image?: string; signedAt?: string }
export interface FileValue { id?: string; name: string; size?: number; type?: string }
type Words = Record<string, string>;
/** A signature is never drawn into a form: it is given afterwards, in the signer's own signing session. */
const SignLater = ({ field, t, record }: { field: FormField; t: Words; /** A saved copy, not the form being filled. */ record?: boolean }) => <div className="cl-sign-later"><Icon name="signature" />{field.signer === 'staff' ? t.signStaff : record ? t.signRecord : t.signLater}</div>;

// ----- Record lookup (stores the id and the name shown) -----
function FormLookup({ object, value, onChange, id, t, labelledBy }: { object: string; value: unknown; onChange: (value: unknown) => void; id: string; t: Words; labelledBy?: string }) {
  const [search, setSearch] = useState('');
  const picked = typeof value === 'object' && value !== null ? (value as { id: string; name?: string }) : typeof value === 'string' && value ? { id: value, name: undefined } : null;
  const query = useQuery({ queryKey: ['lookup', object, search, undefined], queryFn: () => api<{ options: Array<{ id: string; name: string }> }>(`/api/forms/lookup/${object}?q=${encodeURIComponent(search)}`), staleTime: 10_000, retry: false });
  const options = [...(query.data?.options ?? [])];
  if (picked && !options.some((o) => o.id === picked.id)) options.unshift({ id: picked.id, name: picked.name ?? 'Selected record' });
  return (
    <Select
      id={id} size="large" className="ss-full" allowClear showSearch={{ filterOption: false, onSearch: setSearch }} placeholder={t.search} aria-labelledby={labelledBy} aria-label={labelledBy ? undefined : t.search} loading={query.isFetching}
      value={picked?.id} options={options.map((o) => ({ value: o.id, label: o.name }))} notFoundContent={query.isFetching ? 'Searching…' : 'No matches'}
      onChange={(next) => onChange(next ? { id: next, name: options.find((o) => o.id === next)?.name } : null)}
    />
  );
}

// A member's own page has no staff settings behind it, and a form's days and times are plain ones: these need neither.
function Day({ c, id, value, onChange, disabled }: { c: { signedIn: boolean }; id: string; value?: string; onChange: (v: unknown) => void; disabled?: boolean }) {
  if (c.signedIn) return <DateInput id={id} disabled={disabled} value={value} onChange={onChange} />;
  return <DatePicker id={id} size="large" className="ss-full" disabled={disabled} format={DATE_FORMATS} showNow={false} value={value ? dayjs(value) : null} onChange={(d) => onChange(d ? d.format('YYYY-MM-DD') : null)} />;
}
function Clock({ c, id, value, onChange, disabled }: { c: { signedIn: boolean }; id: string; value?: string; onChange: (v: unknown) => void; disabled?: boolean }) {
  if (c.signedIn) return <TimeInput id={id} disabled={disabled} value={value} onChange={onChange} />;
  return <TimePicker id={id} size="large" className="ss-full" disabled={disabled} use12Hours format={TIME_FORMATS} minuteStep={5} needConfirm={false} value={value ? dayjs(value, 'HH:mm') : null} onChange={(t) => onChange(t ? t.format('HH:mm') : null)} />;
}

// ----- One input -----
interface InputCtx { lang: Lang; t: Words; findAddress?: FormRendererProps['findAddress']; touch: boolean; narrow: boolean; signedIn: boolean; evaluation: FormEvaluation | null; attachTo?: { object: string; id: string }; upload?: FormRendererProps['upload']; assets?: FormRendererProps['assets']; tiles?: boolean; tool?: FormRendererProps['tool'] }
const optionValue = (o: FormOption) => o.value;
const choiceWords = (o: FormOption, lang: Lang) => (o.hint ? <>{tr(o.label, lang)}<small className="cl-choice-hint">{tr(o.hint, lang)}</small></> : tr(o.label, lang));
const sameValue = (a: unknown, b: unknown) => String(a) === String(b);

/** How many answers of an interview stand side by side: as many as fit in one line, or in full rows. None stands alone on a row, else they all stand under each other. */
export const columnsFor = (words: string[], narrow: boolean): 1 | 2 | 3 | 4 => {
  const n = words.length; const longest = Math.max(0, ...words.map((w) => w.length)); const fits = narrow ? { 2: 13, 3: 3, 4: 0 } : { 2: 30, 3: 18, 4: 11 };
  return ([4, 3, 2] as const).find((c) => n % c === 0 && n / c <= 2 && longest <= fits[c]) ?? 1;
};
/** The choices or lines of a long list under their headings, in the order in which the headings first come; what has none stands last. */
function underGroups<T extends { group?: LText }>(list: T[], lang: Lang): Array<[group: string, items: T[]]> {
  const out = new Map<string, T[]>(); for (const x of list) { const g = x.group ? tr(x.group, lang) : ''; out.set(g, [...(out.get(g) ?? []), x]); } const none = out.get(''); if (none) { out.delete(''); out.set('', none); } return [...out];
}

function ChoiceList({ field, value, onChange, id, c, labelledBy }: { field: FormField; value: unknown; onChange: (v: unknown) => void; id: string; c: InputCtx; labelledBy: string }) {
  const options = field.options ?? [];
  const selected = options.find((o) => sameValue(o.value, value));
  const lined = c.tiles ? ` is-${columnsFor(options.map((o) => tr(o.label, c.lang)), c.narrow)}` : options.length <= 4 && !c.narrow && options.every((o) => tr(o.label, c.lang).length < 28) ? ' cl-choices-row' : '';
  return (
    <Radio.Group id={id} aria-labelledby={labelledBy} className={`cl-choices${lined}`} value={selected ? optionValue(selected) : undefined} onChange={(e) => onChange(e.target.value)}>
      {options.map((o) => <Radio key={String(o.value)} value={o.value} className="cl-choice">{choiceWords(o, c.lang)}</Radio>)}
    </Radio.Group>
  );
}

function MultiChoice({ field, value, onChange, c, labelledBy }: { field: FormField; value: unknown; onChange: (v: unknown) => void; c: InputCtx; labelledBy: string }) {
  const options = field.options ?? [];
  const list = Array.isArray(value) ? value : [];
  const toggle = (option: FormOption, on: boolean) => {
    if (!on) return onChange(list.filter((v) => !sameValue(v, option.value)));
    if (option.exclusive) return onChange([option.value]);
    const exclusive = options.filter((o) => o.exclusive).map((o) => String(o.value));
    onChange([...list.filter((v) => !exclusive.includes(String(v))), option.value]);
  };
  // A long list is searched, not scrolled past.
  if (options.length > 7 && !c.tiles) return (
    <Select mode="multiple" size={c.touch ? 'large' : 'middle'} className="ss-full" aria-labelledby={labelledBy} placeholder={c.t.choose} showSearch={{ optionFilterProp: 'label' }} disabled={field.readOnly}
      value={list.map(String)} options={options.map((o) => ({ value: String(o.value), label: tr(o.label, c.lang) }))}
      onSelect={(v: string) => { const o = options.find((x) => String(x.value) === v); if (o) toggle(o, true); }} onDeselect={(v: string) => { const o = options.find((x) => String(x.value) === v); if (o) toggle(o, false); }} />
  );
  const box = (o: FormOption) => <Checkbox key={String(o.value)} className="cl-choice" checked={list.some((v) => sameValue(v, o.value))} onChange={(e) => toggle(o, e.target.checked)}>{choiceWords(o, c.lang)}</Checkbox>;
  // In an interview: one box with the list in it, and the answer that clears the others on a line of its own at the end.
  if (c.tiles) { const last = options.filter((o) => o.exclusive); const groups = underGroups(options.filter((o) => !o.exclusive), c.lang); return (
    <div className="cl-checks" role="group" aria-labelledby={labelledBy}>
      {groups.map(([group, items]) => <div key={group} className={!c.narrow && (groups.length > 1 || items.length > 3) ? 'cl-checks-part is-2' : 'cl-checks-part'}>{group && <h4>{group}</h4>}<div>{items.map(box)}</div></div>)}
      {last.length > 0 && <div className="cl-checks-part is-none"><div>{last.map(box)}</div></div>}
    </div>
  ); }
  return (
    <div className="cl-choices" role="group" aria-labelledby={labelledBy}>
      {options.map((o) => <Checkbox key={String(o.value)} className="cl-choice" checked={list.some((v) => sameValue(v, o.value))} onChange={(e) => toggle(o, e.target.checked)}>{choiceWords(o, c.lang)}</Checkbox>)}
    </div>
  );
}

/** Ideas for a question that is answered in the person's own words. They wait behind a button, so that the question is asked first and the person is not steered; what was chosen stays in sight. */
function Ideas({ field, value, onChange, c, labelledBy }: { field: FormField; value: unknown; onChange: (v: unknown) => void; c: InputCtx; labelledBy: string }) {
  const [open, setOpen] = useState(false); const list = Array.isArray(value) ? value : []; const picked = (field.options ?? []).filter((o) => list.some((v) => sameValue(v, o.value))); const shown = open ? field : { ...field, options: picked };
  return (
    <div className="cl-ideas" data-field={field.key}>
      <button type="button" className={open ? 'cl-ideas-open is-open' : 'cl-ideas-open'} aria-expanded={open} aria-describedby={labelledBy} onClick={() => setOpen(!open)}><Icon name="idea" size={20} />{open ? 'Hide ideas' : 'Ideas'}{picked.length > 0 && <b aria-label={`${picked.length} chosen`}>{picked.length}</b>}<Icon name={open ? 'up' : 'down'} size={12} /></button>
      {open && <p>One to three is plenty.</p>}
      {(open || picked.length > 0) && <MultiChoice field={shown} value={value} onChange={(v) => onChange(field.options?.some((o) => o.exclusive) && Array.isArray(v) && !v.length ? undefined : v)} c={{ ...c, tiles: true }} labelledBy={labelledBy} />}
    </div>
  );
}

/** Ideas for a short list of lines, such as the top goals. A tap writes the words on the next empty line, where they can be changed like any others; another tap takes them off again. */
function LineIdeas({ options, field, value, onChange, c, labelledBy }: { options: FormOption[]; field: FormField; value: unknown; onChange: (v: unknown) => void; c: InputCtx; labelledBy: string }) {
  const [open, setOpen] = useState(false); const key = field.columns![0]!.key; const rows = (Array.isArray(value) ? value as Array<Record<string, unknown>> : []).filter((r) => !isEmpty(r[key])); const on = (o: FormOption) => rows.some((r) => String(r[key]).trim() === tr(o.label, c.lang)); const full = rows.length >= (field.validation?.maxRows ?? Infinity); const picked = options.filter(on).length;
  return (
    <div className="cl-ideas">
      <button type="button" className={open ? 'cl-ideas-open is-open' : 'cl-ideas-open'} aria-expanded={open} aria-describedby={labelledBy} onClick={() => setOpen(!open)}><Icon name="idea" size={20} />{open ? 'Hide ideas' : 'Ideas'}{picked > 0 && <b aria-label={`${picked} chosen`}>{picked}</b>}<Icon name={open ? 'up' : 'down'} size={12} /></button>
      {open && <><p>{full ? 'All the lines are full. Clear one to pick another.' : 'Tap one to add it. You can change the words.'}</p>
        <div className="cl-checks" role="group" aria-labelledby={labelledBy}><div className={!c.narrow && options.length > 5 ? 'cl-checks-part is-2' : 'cl-checks-part'}><div>{options.map((o) => <Checkbox key={String(o.value)} className="cl-choice" checked={on(o)} disabled={full && !on(o)} onChange={(e) => onChange(e.target.checked ? [...rows, { [key]: tr(o.label, c.lang) }] : rows.filter((r) => String(r[key]).trim() !== tr(o.label, c.lang)))}>{choiceWords(o, c.lang)}</Checkbox>)}</div></div></div></>}
    </div>
  );
}

/** A grid of statements answered with the same choices (a Likert block). On a phone each statement is its own block. */
function ChoiceGrid({ rows, options, values, onPick, c, errors, idFor }: { rows: Array<{ key: string; label: LText; number?: string; required?: boolean }>; options: FormOption[]; values: Record<string, unknown>; onPick: (rowKey: string, value: unknown) => void; c: InputCtx; errors?: Record<string, string | undefined>; idFor: (rowKey: string) => string }) {
  if (c.narrow) {
    return (
      <div className="l-grid l-g12">
        {rows.map((row) => {
          const selected = options.find((o) => sameValue(o.value, values[row.key]));
          return (
            <div key={row.key} className={`cl-grid-card${errors?.[row.key] ? ' cl-ff-bad' : ''}`} id={idFor(row.key)}>
              <div className="cl-grid-q" id={`${idFor(row.key)}-l`}>{row.number && <span className="cl-ff-num">{row.number}.</span>} {tr(row.label, c.lang)}{row.required && <span className="cl-ff-req" aria-hidden> *</span>}</div>
              <Radio.Group aria-labelledby={`${idFor(row.key)}-l`} className="cl-choices" value={selected?.value} onChange={(e) => onPick(row.key, e.target.value)}>
                {options.map((o) => <Radio key={String(o.value)} value={o.value} className="cl-choice">{tr(o.label, c.lang)}</Radio>)}
              </Radio.Group>
              {errors?.[row.key] && <div className="cl-ff-error" role="alert">{errors[row.key]}</div>}
            </div>
          );
        })}
      </div>
    );
  }
  return (
    <div className="cl-grid-wrap">
      <table className="cl-grid">
        <thead><tr><th scope="col"><span className="ss-sr-only">{c.t.lines}</span></th>{options.map((o) => <th key={String(o.value)} scope="col">{tr(o.label, c.lang)}</th>)}</tr></thead>
        <tbody>
          {rows.map((row) => (
            <tr key={row.key} id={idFor(row.key)} className={errors?.[row.key] ? 'cl-grid-bad' : undefined}>
              <th scope="row" id={`${idFor(row.key)}-l`}>{row.number && <span className="cl-ff-num">{row.number}.</span>} {tr(row.label, c.lang)}{row.required && <span className="cl-ff-req" aria-hidden> *</span>}{errors?.[row.key] && <div className="cl-ff-error" role="alert">{errors[row.key]}</div>}</th>
              {options.map((o) => (
                <td key={String(o.value)}>
                  <label className="cl-grid-cell">
                    <input type="radio" className="cl-grid-radio" name={idFor(row.key)} aria-label={`${tr(row.label, c.lang)}: ${tr(o.label, c.lang)}`} checked={sameValue(o.value, values[row.key])} onChange={() => onPick(row.key, o.value)} />
                  </label>
                </td>
              ))}
            </tr>
          ))}
        </tbody>
      </table>
    </div>
  );
}

/** A list of things that are there or not: each line has its answer beside it, and what was not named can be answered with one press. */
function Lines({ rows, options, values, onChange, c, id, labelledBy }: { rows: Array<{ key: string; label: LText; group?: LText }>; options: FormOption[]; values: Record<string, unknown>; onChange: (v: Record<string, unknown>) => void; c: InputCtx; id: string; labelledBy: string }) {
  const no = options.find((o) => o.value === 'no'); const left = rows.filter((r) => isEmpty(values[r.key]));
  return (
    <div className="cl-lines" role="group" aria-labelledby={labelledBy}>
      {underGroups(rows, c.lang).map(([group, items]) => <Fragment key={group}>{group && <h4>{group}</h4>}{items.map((r) => (
        <div key={r.key} className={options.length > 3 ? 'cl-line is-wide' : 'cl-line'}><span id={`${id}-${r.key}-l`}>{tr(r.label, c.lang)}</span>
          <Radio.Group aria-labelledby={`${id}-${r.key}-l`} className="cl-choices" value={options.find((o) => sameValue(o.value, values[r.key]))?.value} onChange={(e) => onChange({ ...values, [r.key]: e.target.value })}>{options.map((o) => <Radio key={String(o.value)} value={o.value} className="cl-choice">{tr(o.label, c.lang)}</Radio>)}</Radio.Group></div>))}</Fragment>)}
      {no && left.length > 0 && <Button className="cl-lines-rest" onClick={() => onChange({ ...values, ...Object.fromEntries(left.map((r) => [r.key, no.value])) })}>{left.length === rows.length ? 'No to all' : 'No to the rest'}</Button>}
    </div>
  );
}

const PART_WORDS: Record<ContactPart, string> = { name: 'Name', relationship: 'Relationship', organization: 'Organization', phone: 'Phone', last_visit: 'Last visit', next_visit: 'Next visit' };
/** Somebody in the member's life or care: the parts this question asks for. */
function ContactInput({ field, value, onChange, id, c, labelledBy }: { field: FormField; value: unknown; onChange: (v: unknown) => void; id: string; c: InputCtx; labelledBy: string }) {
  const { unknown, ...v } = (typeof value === 'object' && value !== null && !Array.isArray(value) ? value : {}) as Partial<Record<ContactPart, string>> & { unknown?: true }; const size = c.touch ? 'large' : 'middle';
  // Somebody typed after all: then it is known.
  const set = (k: ContactPart, x: unknown) => { const next = { ...v, [k]: x || undefined }; onChange(Object.values(next).some((y) => !isEmpty(y)) ? next : null); };
  return (
    <div className="cl-contact" role="group" aria-labelledby={labelledBy}>
      {(field.contact?.parts ?? []).map((k, i) => <label key={k}><span>{k === 'name' && field.contact?.office ? 'Name or office' : PART_WORDS[k]}</span>{k === 'last_visit' || k === 'next_visit' ? <Day c={c} id={`${id}-${k}`} value={v[k]} onChange={(x) => set(k, x)} />
        : <Input id={i ? `${id}-${k}` : id} size={size} autoComplete="off" type={k === 'phone' ? 'tel' : undefined} inputMode={k === 'phone' ? 'tel' : undefined} maxLength={200} value={v[k] ?? ''} onChange={(e) => set(k, e.target.value)} />}</label>)}
      {field.contact?.unknown && <Checkbox className="cl-contact-unknown" checked={unknown === true} onChange={(e) => onChange(e.target.checked ? { unknown: true } : null)}>Don’t know</Checkbox>}
    </div>
  );
}

const MONTHS = Array.from({ length: 12 }, (_, i) => ({ value: String(i + 1).padStart(2, '0'), label: dayjs(new Date(2000, i, 1)).format('MMMM') }));
/** "About when": the year alone, or the month and the year. */
function AboutWhen({ field, value, onChange, id, c, labelledBy }: { field: FormField; value: unknown; onChange: (v: unknown) => void; id: string; c: InputCtx; labelledBy: string }) {
  const [year = '', month = ''] = String(value ?? '').split('-'); const [waiting, setWaiting] = useState(''); const size = c.touch ? 'large' : 'middle'; const now = Number(localToday().slice(0, 4));
  const chosen = month || waiting; const save = (y: string, m: string) => { setWaiting(m); onChange(y ? (m ? `${y}-${m}` : y) : null); };
  const years = Array.from({ length: field.validation?.notFuture ? 101 : 105 }, (_, i) => String((field.validation?.notFuture ? now : now + 4) - i));
  return (
    <div className="cl-about" role="group" aria-labelledby={labelledBy}>
      <Select id={id} size={size} allowClear placeholder="Month" aria-label="Month" value={chosen || undefined} onChange={(m: string | undefined) => save(year, m ?? '')} options={MONTHS} />
      <Select size={size} allowClear showSearch placeholder="Year" aria-label="Year" value={year || undefined} onChange={(y: string | undefined) => save(y ?? '', chosen)} options={years.map((y) => ({ value: y, label: y }))} />
    </div>
  );
}

/** Files belong to the record the form is on. Where there is nowhere safe to put one, none is taken. */
function FileAnswer({ field, value, onChange, id, size, disabled, c }: { field: FormField; value: unknown; onChange: (v: unknown) => void; id: string; size?: 'large' | 'middle' | 'small'; disabled?: boolean; c: InputCtx }) {
  const { message } = App.useApp(); const [busy, setBusy] = useState(false); const files = Array.isArray(value) ? (value as FileValue[]) : []; const max = field.validation?.maxFiles; const now = useRef(files); useEffect(() => { now.current = files; });
  const t = c.t;
  if (!c.attachTo && !c.upload) return <Typography.Text type="secondary" id={id}>{files.length ? files.map((f) => f.name).join(', ') : c.signedIn ? t.filesNone : t.filesStaff}</Typography.Text>;
  const send = async (file: File): Promise<FileValue> => {
    if (c.upload) return c.upload(field.key, file);
    const r = await uploadFile('/api/documents/upload', file, { on_duplicate: 'keep_both', object: c.attachTo!.object, record_id: c.attachTo!.id, description: tr(field.label, 'en') }, () => undefined).done;
    const d = (r.results ?? [])[0] as { document?: { id: string; name: string }; message?: string } | undefined;
    if (!d?.document) throw new Error(d?.message ?? t.saveFail);
    return { id: d.document.id, name: d.document.name, size: file.size, type: file.type };
  };
  const add = async (file: File) => { setBusy(true); try { onChange([...now.current, await send(file)]); } catch (e) { void message.error(e instanceof Error ? e.message : t.saveFail); } finally { setBusy(false); } };
  const accept = field.capture ? { photo: 'image/*', audio: 'audio/*', video: 'video/*' }[field.capture] : field.validation?.fileTypes?.join(',');
  return (
    <div className="l-mid l-flex l-wrap l-g8">
      {files.map((f, i) => <Tag key={`${f.name}-${i}`} closable={!disabled} onClose={() => onChange(files.filter((_, j) => j !== i))} icon={<Icon name="attach" />}>{f.id && c.attachTo ? <a href={`/documents?doc=${f.id}`} target="_blank" rel="noreferrer">{f.name}</a> : f.name}</Tag>)}
      <Upload showUploadList={false} accept={accept} {...(field.capture ? { capture: 'environment' as const } : {})} beforeUpload={(file) => { void add(file); return false; }}><Button id={id} icon={<Icon name={field.capture === 'photo' || field.capture === 'video' ? 'video' : field.capture === 'audio' ? 'mic' : 'attach'} />} size={size} loading={busy} disabled={disabled || (max !== undefined && files.length >= max)}>{field.capture ? t[field.capture] : t.attach}</Button></Upload>
    </div>
  );
}

/** A choice marked "Other" asks for the words. */
function OtherWords({ field, value, c, words, onWords }: { field: FormField; value: unknown; c: InputCtx; words: string; onWords: (v: string) => void }) {
  const picked = (Array.isArray(value) ? value : [value]).map(String);
  if (!field.options?.some((o) => o.other && picked.includes(String(o.value)))) return null;
  return <Input size={c.touch ? 'large' : 'middle'} aria-label={c.t.other} placeholder={c.t.other} maxLength={500} value={words} onChange={(e) => onWords(e.target.value)} />;
}

function Ranking({ field, value, onChange, c, id }: { field: FormField; value: unknown; onChange: (v: unknown) => void; c: InputCtx; id: string }) {
  const options = field.options ?? [];
  const given = Array.isArray(value) ? value.map(String) : [];
  // Until the person moves something, the order shown is not an answer.
  const order = [...given, ...options.map((o) => String(o.value)).filter((v) => !given.includes(v))];
  const move = (i: number, by: number) => { const next = [...order]; const [x] = next.splice(i, 1); next.splice(i + by, 0, x!); onChange(next.map((v) => options.find((o) => String(o.value) === v)!.value)); };
  const t = c.t;
  return (
    <ol className={`cl-rank${given.length ? '' : ' is-unset'}`} id={id}>
      {order.map((v, i) => { const label = tr(options.find((o) => String(o.value) === v)?.label, c.lang); return (
        <li key={v}><span className="cl-rank-n ss-num">{i + 1}</span><span className="cl-rank-name">{label}</span>
          <Button size={c.touch ? 'large' : 'small'} type="text" icon={<Icon name="up" />} aria-label={`${t.up}: ${label}`} disabled={i === 0} onClick={() => move(i, -1)} />
          <Button size={c.touch ? 'large' : 'small'} type="text" icon={<Icon name="down" />} aria-label={`${t.down}: ${label}`} disabled={i === order.length - 1} onClick={() => move(i, 1)} />
        </li>
      ); })}
    </ol>
  );
}

function CellGrid({ field, value, onChange, c, id }: { field: FormField; value: unknown; onChange: (v: unknown) => void; c: InputCtx; id: string }) {
  const cell = field.grid?.cell ?? 'single';
  const current = (typeof value === 'object' && value !== null && !Array.isArray(value) ? value : {}) as Record<string, unknown>;
  const choices = (field.options ?? []).map((o) => ({ value: o.value, label: tr(o.label, c.lang) }));
  const columns = cell === 'single' || cell === 'checkbox' ? choices.map((o) => ({ key: String(o.value), label: o.label })) : (field.grid?.cols ?? []).map((x) => ({ key: x.key, label: tr(x.label, c.lang) }));
  const set = (row: string, v: unknown) => onChange({ ...current, [row]: v });
  const control = (row: string, col: { key: string; label: string }, rowLabel: string) => {
    const name = `${rowLabel}: ${col.label}`;
    if (cell === 'single') return <input type="radio" className="cl-grid-radio" name={`${id}-${row}`} aria-label={name} checked={String(current[row] ?? '') === col.key} onChange={() => set(row, choices.find((o) => String(o.value) === col.key)!.value)} />;
    if (cell === 'checkbox') { const list = (Array.isArray(current[row]) ? current[row] : []) as unknown[]; return <Checkbox aria-label={name} checked={list.map(String).includes(col.key)} onChange={(e) => set(row, e.target.checked ? [...list, choices.find((o) => String(o.value) === col.key)!.value] : list.filter((x) => String(x) !== col.key))} />; }
    const line = (current[row] ?? {}) as Record<string, unknown>;
    return cell === 'dropdown'
      ? <Select aria-label={name} className="ss-full" allowClear showSearch={searchBox(choices.length)} value={(line[col.key] as string) ?? undefined} onChange={(v) => set(row, { ...line, [col.key]: v })} options={choices} />
      : <Input aria-label={name} value={(line[col.key] as string) ?? ''} onChange={(e) => set(row, { ...line, [col.key]: e.target.value })} />;
  };
  const marks = cell === 'single' || cell === 'checkbox';
  return (
    <div className={`cl-grid-wrap${c.narrow ? ' is-stacked' : ''}`} id={id}>
      <table className="cl-grid">
        <thead><tr><th scope="col"><span className="ss-sr-only">{c.t.lines}</span></th>{columns.map((x) => <th key={x.key} scope="col">{x.label}</th>)}</tr></thead>
        <tbody>{(field.rows ?? []).map((r) => (
          <tr key={r.key}><th scope="row">{tr(r.label, c.lang)}</th>
            {columns.map((x) => <td key={x.key} data-col={x.label}><label className={marks ? 'cl-grid-cell' : undefined}>{control(r.key, x, tr(r.label, c.lang))}</label></td>)}
          </tr>
        ))}</tbody>
      </table>
    </div>
  );
}

/** Front and back of a body, drawn here, or the form's own picture. A press puts a numbered mark. */
function BodyMap({ field, value, onChange, c, id, disabled }: { field: FormField; value: unknown; onChange?: (v: unknown) => void; c: InputCtx; id: string; disabled?: boolean }) {
  const marks = (Array.isArray(value) ? value : []) as BodyMark[];
  const t = c.t;
  const sides = field.image ? (['front'] as const) : (['front', 'back'] as const);
  const add = (side: 'front' | 'back', e: React.MouseEvent<SVGSVGElement>) => {
    if (disabled || !onChange || marks.length >= 40) return;
    const r = e.currentTarget.getBoundingClientRect();
    onChange([...marks, { side, x: Math.round(((e.clientX - r.left) / r.width) * 1000) / 1000, y: Math.round(((e.clientY - r.top) / r.height) * 1000) / 1000 }]);
  };
  return (
    <div className="cl-body" id={id}>
      <div className="cl-body-sides">
        {sides.map((side) => (
          <figure key={side}>
            <svg viewBox="0 0 100 220" role="img" tabIndex={onChange ? 0 : undefined} aria-label={`${field.image ? '' : side === 'back' ? t.side_back : t.front} ${onChange ? t.mark : ''}`} onClick={(e) => add(side, e)}
              onKeyDown={(e) => { if (e.key === 'Enter' && onChange && !disabled) onChange([...marks, { side, x: 0.5, y: 0.4 }]); }}>
              {field.image ? <image href={field.image} width="100" height="220" preserveAspectRatio="xMidYMid meet" /> : <path className="cl-body-line" d="M50 6a13 13 0 1 1 0 26a13 13 0 1 1 0-26M44 34h12l2 6l18 6l5 18l8 42l-7 3l-11-36l-4-9l-2 30l6 26l-3 48l-3 42h-11l-1-44l-3-36l-3 36l-1 44H35l-3-42l-3-48l6-26l-2-30l-4 9l-11 36l-7-3l8-42l5-18l18-6z" />}
              {!field.image && side === 'back' && <path className="cl-body-line" d="M50 46v60M38 108q12 8 24 0" />}
              {marks.map((m, i) => (m.side === side ? <g key={i} className="cl-body-mark"><circle cx={m.x * 100} cy={m.y * 220} r="5" /><text x={m.x * 100} y={m.y * 220 + 2.5} textAnchor="middle">{i + 1}</text></g> : null))}
            </svg>
            {!field.image && <figcaption>{side === 'back' ? t.side_back : t.front}</figcaption>}
          </figure>
        ))}
      </div>
      {marks.map((m, i) => (
        <div key={i} className="cl-body-row"><span className="ss-num">{i + 1}</span><span>{field.image ? '' : m.side === 'back' ? t.side_back : t.front}</span>
          {onChange ? <><Input aria-label={`${t.note} ${i + 1}`} placeholder={t.note} maxLength={200} value={m.note ?? ''} onChange={(e) => onChange(marks.map((x, j) => (j === i ? { ...x, note: e.target.value } : x)))} />
            <Button type="text" icon={<Icon name="trash" />} aria-label={`${t.remove} ${i + 1}`} onClick={() => onChange(marks.filter((_, j) => j !== i))} /></> : <span>{m.note}</span>}
        </div>
      ))}
    </div>
  );
}

function CodeInput({ value, onChange, id, size, c, disabled }: { value: unknown; onChange: (v: unknown) => void; id: string; size: 'large' | 'middle'; c: InputCtx; disabled?: boolean }) {
  const { message } = App.useApp(); const [busy, setBusy] = useState(false); const t = c.t;
  const scan = async (file: File) => {
    setBusy(true);
    try { const r = (await uploadFile('/api/forms/scan-code', file, {}, () => undefined).done) as { text?: string | null }; if (r.text) onChange(r.text); else void message.warning(t.noCode); }
    catch (e) { void message.error(e instanceof Error ? e.message : t.noCode); } finally { setBusy(false); }
  };
  return (
    <div className="cl-code"><Input id={id} size={size} disabled={disabled} maxLength={500} value={(value as string) ?? ''} onChange={(e) => onChange(e.target.value)} />
      {c.signedIn && !disabled && <Upload showUploadList={false} accept="image/*" capture="environment" beforeUpload={(f) => { void scan(f); return false; }}><Button size={size} loading={busy}>{t.scan}</Button></Upload>}
    </div>
  );
}

function RepeatingGroup({ field, value, onChange, c, id }: { field: FormField; value: unknown; onChange: (v: unknown) => void; c: InputCtx; id: string }) {
  const rows = Array.isArray(value) ? (value as Array<Record<string, unknown>>) : [];
  const columns = field.columns ?? [];
  const max = field.validation?.maxRows;
  const t = c.t;
  // A short list of single lines, such as the top goals, has all of its lines from the start: nothing has to be added before the first one can be written.
  const line = c.tiles && max && max <= 5 && columns.length === 1 && columns[0]!.type === 'short_text' ? columns[0]! : null;
  if (line) { const filled = (r: Record<string, unknown> | undefined) => !isEmpty(r?.[line.key]); const write = (at: number, v: string) => { const next = Array.from({ length: Math.max(rows.length, at + 1) }, (_, i) => (i === at ? (v ? { [line.key]: v } : {}) : rows[i] ?? {})); while (next.length && !filled(next.at(-1))) next.pop(); onChange(next); };
    return <ol className="cl-short" id={id} onBlur={() => { if (rows.some((r) => !filled(r))) onChange(rows.filter(filled)); }}>{Array.from({ length: max ?? 0 }, (_, i) => <li key={i}><Input size={c.touch ? 'large' : 'middle'} maxLength={line.validation?.maxLength ?? 500} aria-label={`${tr(line.label, c.lang)} ${i + 1}`} value={String(rows[i]?.[line.key] ?? '')} onChange={(e) => write(i, e.target.value)} /></li>)}</ol>; }
  const setRow = (index: number, key: string, v: unknown) => onChange(rows.map((row, i) => (i === index ? { ...row, [key]: v } : row)));
  return (
    <div className="l-grid l-g12 l-left" id={id}>
      {rows.map((row, index) => (
        <div key={index} className="cl-row-card">
          <div className="l-mid l-flex l-between l-mb8"><Typography.Text strong>{t.row} {index + 1}</Typography.Text><Button type="text" danger size="small" icon={<Icon name="trash" />} onClick={() => onChange(rows.filter((_, i) => i !== index))}>{t.remove}</Button></div>
          <div className="cl-row-grid">
            {columns.map((column) => {
              const cid = `${id}-${index}-${column.key}`;
              return (
                <div key={column.key} className="l-flex l-col l-g6 l-min0">
                  <label className="cl-ff-label" htmlFor={cid} id={`${cid}-l`}>{tr(column.label, c.lang)}{column.required && <span className="cl-ff-req" aria-hidden> *</span>}</label>
                  <FieldControl field={column} value={row[column.key]} onChange={(v) => setRow(index, column.key, v)} id={cid} c={c} labelledBy={`${cid}-l`} />
                </div>
              );
            })}
          </div>
        </div>
      ))}
      <Button icon={<Icon name="plus" />} size={c.touch ? 'large' : 'middle'} disabled={max !== undefined && rows.length >= max} onClick={() => onChange([...rows, {}])}>{rows.length ? t.addRow : t.addFirst}</Button>
    </div>
  );
}

/** The street, with addresses offered while it is typed where the agency's address finder is connected. Choosing one fills the rest; anything can still be typed. */
function StreetInput({ id, size, c, value, onChange }: { id: string; size: 'large' | 'middle'; c: InputCtx; value: Record<string, string>; onChange: (v: unknown) => void }) {
  const [typed, setTyped] = useState('');
  const [asked, setAsked] = useState('');
  useEffect(() => { const timer = window.setTimeout(() => setAsked(typed.trim()), 300); return () => window.clearTimeout(timer); }, [typed]);
  const find = c.findAddress ?? (c.signedIn ? staffAddresses : undefined);
  const q = useQuery({ queryKey: ['form-address', asked], queryFn: () => find!(asked), enabled: Boolean(find) && asked.length > 4 && /\d/.test(asked), staleTime: 300_000, retry: false });
  const found = asked === typed.trim() ? q.data ?? [] : [];
  const words = (f: FoundAddress) => [f.street, f.city, f.state, f.zip].filter(Boolean).join(', ');
  return (
    <AutoComplete id={id} size={size} className="cl-address-street" value={value.street ?? ''} aria-label={c.t.street} placeholder={c.t.street} options={found.map((f, i) => ({ value: `${i}`, label: words(f) }))}
      onSelect={(i: string) => { const f = found[Number(i)]; if (f) { setTyped(''); onChange({ ...value, ...f }); } }}
      onChange={(v: string) => { if (found[Number(v)] && /^\d$/.test(v) && !(value.street ?? '').startsWith(v)) return; setTyped(v); onChange({ ...value, street: v }); }} />
  );
}
const staffAddresses = (typed: string) => api<{ found: FoundAddress[] }>(`/api/forms/addresses?q=${encodeURIComponent(typed)}`).then((r) => r.found);

function FieldControl({ field, value, onChange, id, c, labelledBy }: { field: FormField; value: unknown; onChange: (v: unknown) => void; id: string; c: InputCtx; labelledBy: string }) {
  const t = c.t;
  const size = c.touch ? 'large' : 'middle';
  const placeholder = tr(field.placeholder, c.lang) || undefined;
  const disabled = field.readOnly;
  const mask = field.validation?.mask;
  switch (field.type) {
    case 'short_text': return <Input id={id} size={size} disabled={disabled} placeholder={placeholder ?? (mask ? maskPattern(mask) : undefined)} maxLength={field.validation?.maxLength ?? 500} value={(value as string) ?? ''} onChange={(e) => onChange(mask ? applyMask(mask, e.target.value) : e.target.value)} />;
    case 'url': return <Input id={id} size={size} type="url" inputMode="url" autoComplete="off" disabled={disabled} placeholder={placeholder ?? 'https://'} value={(value as string) ?? ''} onChange={(e) => onChange(e.target.value)} />;
    case 'barcode': return <CodeInput id={id} size={size} c={c} disabled={disabled} value={value} onChange={onChange} />;
    case 'currency': return <InputNumber id={id} size={size} className="cl-number" prefix="$" disabled={disabled} inputMode="decimal" precision={2} min={field.validation?.min} max={field.validation?.max} value={value === '' || value === null || value === undefined ? null : Number(value)} onChange={(v) => onChange(v)} />;
    case 'datetime': {
      const [day = '', at = ''] = String(value ?? '').split('T');
      return <div className="cl-pair"><Day c={c} id={id} disabled={disabled} value={day || undefined} onChange={(v) => onChange(v ? `${v}T${at}` : null)} /><Clock c={c} id={`${id}-t`} disabled={disabled || !day} value={at || undefined} onChange={(v) => onChange(`${day}T${v ?? ''}`)} /></div>;
    }
    case 'date_range': {
      const r = (value ?? {}) as { from?: string; to?: string };
      const set = (k: 'from' | 'to', v: unknown) => { const next = { ...r, [k]: v || undefined }; onChange(next.from || next.to ? next : null); };
      return <div className="cl-pair" role="group" aria-labelledby={labelledBy}><label>{t.from}<Day c={c} id={id} disabled={disabled} value={r.from} onChange={(v) => set('from', v)} /></label><label>{t.to}<Day c={c} id={`${id}-to`} disabled={disabled} value={r.to} onChange={(v) => set('to', v)} /></label></div>;
    }
    case 'person_name': {
      const p = (value ?? {}) as Record<string, string>;
      return <div className="cl-person" role="group" aria-labelledby={labelledBy}>{(['prefix', 'first', 'middle', 'last', 'suffix'] as const).map((k) => <Input key={k} id={k === 'first' ? id : undefined} className={`cl-person-${k}`} size={size} autoComplete="off" disabled={disabled} aria-label={t[k]} placeholder={t[k]} value={p[k] ?? ''} onChange={(e) => onChange({ ...p, [k]: e.target.value })} />)}</div>;
    }
    case 'rating': {
      const max = field.scale?.max ?? 5;
      if (field.icon === 'smileys') { const faces = ['😞', '🙁', '😐', '🙂', '😀']; return <Radio.Group id={id} aria-labelledby={labelledBy} size="large" optionType="button" disabled={disabled} value={value === undefined ? undefined : Number(value)} onChange={(e) => onChange(e.target.value)} options={faces.map((f, i) => ({ value: i + 1, label: <span role="img" aria-label={`${i + 1}`}>{f}</span> }))} />; }
      return <div id={id}><Stars count={max} disabled={disabled} value={Number(value ?? 0)} onChange={(v) => onChange(v || null)} /></div>;
    }
    case 'slider': {
      const scale = field.scale ?? { min: 0, max: 10 };
      return <div className="cl-scale-slider"><Slider ariaLabelledByForHandle={labelledBy} disabled={disabled} min={scale.min} max={scale.max} step={scale.step ?? 1} value={value === undefined ? undefined : Number(value)} onChange={(v) => onChange(v)} /><InputNumber id={id} aria-labelledby={labelledBy} disabled={disabled} min={scale.min} max={scale.max} value={value === undefined ? null : Number(value)} onChange={(v) => onChange(v)} /></div>;
    }
    case 'ranking': return <Ranking field={field} value={value} onChange={onChange} c={c} id={id} />;
    case 'grid': return <CellGrid field={field} value={value} onChange={onChange} c={c} id={id} />;
    case 'terms': return <div className="cl-terms">{field.help && <div className="cl-terms-text" tabIndex={0}>{tr(field.help, c.lang)}</div>}<Checkbox id={id} disabled={disabled} checked={value === 'accepted'} onChange={(e) => onChange(e.target.checked ? 'accepted' : null)}>{t.accept}</Checkbox></div>;
    case 'body_map': return <BodyMap field={field} value={value} onChange={onChange} c={c} id={id} disabled={disabled} />;
    case 'email': return <Input id={id} size={size} type="email" inputMode="email" autoComplete="off" disabled={disabled} placeholder={placeholder ?? 'name@example.com'} value={(value as string) ?? ''} onChange={(e) => onChange(e.target.value)} />;
    case 'phone': return <Input id={id} size={size} type="tel" inputMode="tel" autoComplete="off" disabled={disabled} placeholder={placeholder ?? '(555) 555-0100'} value={(value as string) ?? ''} onChange={(e) => onChange(e.target.value)} />;
    case 'long_text': return <PhraseArea id={id} size={size} disabled={disabled} placeholder={placeholder} autoSize={{ minRows: 3, maxRows: 16 }} spellCheck value={(value as string) ?? ''} onChange={onChange} />;
    case 'rich_text': return <Suspense fallback={<Input.TextArea disabled autoSize={{ minRows: 4 }} />}><RichAnswer id={id} labelledBy={labelledBy} disabled={disabled} t={t} value={value} onChange={onChange} /></Suspense>;
    case 'number': return <InputNumber id={id} size={size} className="cl-number" disabled={disabled} inputMode="decimal" placeholder={placeholder} precision={field.validation?.integer ? 0 : field.validation?.decimals} value={value === '' || value === null || value === undefined ? null : Number(value)} onChange={(v) => onChange(v)} />;
    case 'date': if (field.about) return <AboutWhen field={field} value={value} onChange={onChange} id={id} c={c} labelledBy={labelledBy} />; return <><Day c={c} id={id} disabled={disabled} value={(value as string) ?? undefined} onChange={onChange} />{field.showAge && <Age value={value} t={c.t} />}</>;
    case 'time': return <Clock c={c} id={id} disabled={disabled} value={(value as string) ?? undefined} onChange={onChange} />;
    case 'yes_no': {
      const v = normalizeYesNo(value);
      return (
        <Radio.Group id={id} aria-labelledby={labelledBy} className={c.tiles ? 'cl-choices is-2' : 'cl-choices cl-choices-row'} value={v === 'yes' || v === 'no' ? v : undefined} onChange={(e) => onChange(e.target.value)}>
          <Radio value="yes" className="cl-choice">{t.yes}</Radio><Radio value="no" className="cl-choice">{t.no}</Radio>
        </Radio.Group>
      );
    }
    case 'single_choice': return <ChoiceList field={field} value={value} onChange={onChange} id={id} c={c} labelledBy={labelledBy} />;
    case 'multi_choice': return <MultiChoice field={field} value={value} onChange={onChange} c={c} labelledBy={labelledBy} />;
    case 'dropdown': {
      const options = field.options ?? [];
      const selected = options.find((o) => sameValue(o.value, value));
      return <Select id={id} size={size} className="ss-full" allowClear disabled={disabled} placeholder={placeholder ?? t.choose} showSearch={searchBox(options.length)} value={selected?.value} onChange={(v) => onChange(v ?? null)} options={options.map((o) => ({ value: o.value, label: tr(o.label, c.lang) }))} />;
    }
    case 'scale': {
      const scale = field.scale ?? { min: 0, max: 10 };
      const step = scale.step ?? 1;
      const count = Math.round((scale.max - scale.min) / step) + 1;
      const current = value === null || value === undefined || value === '' ? undefined : Number(value);
      return (
        <div className="cl-scale">
          {count <= 11
            ? <Radio.Group id={id} aria-labelledby={labelledBy} className="cl-scale-buttons" size="large" optionType="button" buttonStyle="solid" value={current} onChange={(e) => onChange(e.target.value)} options={Array.from({ length: count }, (_, i) => { const n = Math.round((scale.min + i * step) * 100) / 100; return { value: n, label: String(n) }; })} />
            : <div className="cl-scale-slider"><Slider ariaLabelledByForHandle={labelledBy} min={scale.min} max={scale.max} step={step} value={current} onChange={(v) => onChange(v)} /><InputNumber id={id} aria-labelledby={labelledBy} min={scale.min} max={scale.max} step={step} value={current ?? null} onChange={(v) => onChange(v)} /></div>}
          {(scale.minLabel || scale.maxLabel) && <div className="cl-scale-ends"><span>{scale.min}: {tr(scale.minLabel, c.lang)}</span><span>{scale.max}: {tr(scale.maxLabel, c.lang)}</span></div>}
        </div>
      );
    }
    case 'matrix': {
      const current = (typeof value === 'object' && value !== null && !Array.isArray(value) ? value : {}) as Record<string, unknown>;
      const count = field.options?.length ?? 0; if (c.tiles && (count <= 3 || (count === 4 && field.options!.every((o) => tr(o.label, c.lang).length <= 10)))) return <Lines rows={field.rows ?? []} options={field.options ?? []} values={current} onChange={onChange} c={c} id={id} labelledBy={labelledBy} />;
      return <ChoiceGrid rows={(field.rows ?? []).map((r) => ({ ...r }))} options={field.options ?? []} values={current} onPick={(rowKey, v) => onChange({ ...current, [rowKey]: v })} c={c} idFor={(rowKey) => `${id}-${rowKey}`} />;
    }
    case 'contact': return <ContactInput field={field} value={value} onChange={onChange} id={id} c={c} labelledBy={labelledBy} />;
    case 'tool': return <ToolButtons field={field} value={value as ToolAnswer | null | undefined} c={c} id={id} />;
    case 'table': return <RepeatingGroup field={field} value={value} onChange={onChange} c={c} id={id} />;
    case 'signature': case 'initials': return <SignLater field={field} t={c.t} />;
    case 'file': return <FileAnswer field={field} value={value} onChange={onChange} id={id} size={size} disabled={disabled} c={c} />;
    case 'lookup':
      return c.signedIn && field.lookup ? <FormLookup labelledBy={labelledBy} object={field.lookup.object} value={value} onChange={onChange} id={id} t={c.t} /> : <Input id={id} size={size} value={typeof value === 'string' ? value : ''} onChange={(e) => onChange(e.target.value)} />;
    case 'address': {
      const a = (typeof value === 'object' && value !== null ? value : {}) as Record<string, string>;
      const set = (key: string, v: string) => onChange({ ...a, [key]: v });
      return (
        <div className="cl-address" role="group" aria-labelledby={labelledBy}>
          <StreetInput id={id} size={size} c={c} value={a} onChange={onChange} />
          <Input size={size} autoComplete="off" placeholder={t.unit} aria-label={t.unit} value={a.unit ?? ''} onChange={(e) => set('unit', e.target.value)} />
          <Input size={size} autoComplete="off" placeholder={t.city} aria-label={t.city} value={a.city ?? ''} onChange={(e) => set('city', e.target.value)} />
          <Input size={size} autoComplete="off" placeholder={t.state} aria-label={t.state} maxLength={2} value={a.state ?? ''} onChange={(e) => set('state', e.target.value.toUpperCase())} />
          <Input size={size} autoComplete="off" inputMode="numeric" placeholder={t.zip} aria-label={t.zip} maxLength={10} value={a.zip ?? ''} onChange={(e) => set('zip', e.target.value)} />
        </div>
      );
    }
    default: return null;
  }
}

/** A screening tool with a form of its own: started and opened here, its result comes back into this answer. */
function ToolButtons({ field, value, c, id }: { field: FormField; value: ToolAnswer | null | undefined; c: InputCtx; id: string }) {
  const done = [...(value?.earlier ?? []), ...(value?.done ? [value] : [])]; const given = done.map((x) => x.form_key);
  // The result of a first screening decides whether the full one is asked. Where the choices are separate screenings, the others stay on offer.
  const others = (field.tools ?? []).filter((k) => !given.includes(k)); const keys = !value ? field.tools ?? [] : !value.done ? [value.form_key] : value.next ? [value.next, value.form_key] : [...(field.tools?.includes('phq2') ? [] : others), value.form_key];
  const results = done.map((x) => <div key={x.response_id} className="cl-tool-done"><Icon name="ok" /><b>{x.name}</b><span>{x.result ?? 'Completed'}</span></div>);
  if (!c.tool) return <div id={id}>{results}{!value?.done && <div className="l-quiet">{value ? `${value.name}, in progress` : 'Not started'}</div>}</div>;
  return <div id={id} className="cl-tool">{results}<div className="cl-tools">{keys.map((k) => <span key={k}>{c.tool!(field, k)}</span>)}</div></div>;
}

function ReadValue({ field, value, lang, t, open }: { field: FormField; value: unknown; lang: Lang; t: Words; open?: string }) {
  if (isSignature(field) && isEmpty(value)) return <SignLater field={field} t={t} record />;
  if (isEmpty(value)) return <span className="ss-empty">{open ?? t.notAnswered}</span>;
  if (field.type === 'body_map') return <BodyMap field={field} value={value} c={{ lang, t, touch: false, narrow: false, signedIn: true, evaluation: null }} id={`read-${field.key}`} />;
  if (field.type === 'rich_text') return <RichRead value={value} />;
  if (field.type === 'signature') {
    const s = value as SignatureValue;
    return <div className="cl-sign-read">{s.image && <img src={s.image} alt={`Signature of ${s.name ?? 'the signer'}`} className="cl-sign-image" />}<div>{s.name}{s.signedAt ? `, ${formatDate(s.signedAt)}` : ''}</div></div>;
  }
  if (isHidden(value)) return <span>{t.restricted}</span>;
  if (field.type === 'date') return <span>{formatDate(value)}{field.showAge && <Age value={value} t={t} />}</span>;
  if (field.type === 'time') return <span>{formatTime(value)}</span>;
  return <span className="ss-longtext">{displayValue(field, value, lang, t)}</span>;
}

/** The age beside a date of birth. */
function Age({ value, t }: { value: unknown; t: Words }) {
  const age = ageOn(value, localToday());
  return age === null ? null : <span className="cl-age">{t.years!.replace('{n}', String(age))}</span>;
}

export function ScoreDisplay({ evaluation, scoreKey, words, large }: { evaluation: FormEvaluation | null; scoreKey: string | undefined; words?: Words; large?: boolean }) {
  const t = words ?? formWords(null, 'en');
  const score = scoreKey ? evaluation?.scores[scoreKey] : undefined;
  if (score?.restricted) return <span className="ss-masked">Restricted</span>;
  if (!score || score.value === null) return <span className="ss-empty">{t.noScore}</span>;
  // A follow-up question that the answers never asked is not a question left open.
  const open = score.missing.filter((path) => evaluation?.visible[path.split('.')[0]!] !== false).length;
  // A low total says nothing good while a safety answer was given: the number stands without a color.
  const danger = evaluation?.alerts.some((a) => a.severity === 'critical') && (score.severity === 'none' || score.severity === 'low');
  return (
    <div className={`cl-score cl-sev-${danger ? 'unknown' : score.severity ?? 'unknown'}${large ? ' cl-score-large' : ''}`}>
      <span className="cl-score-value ss-num">{score.value}</span>
      {score.max !== null && <span className="l-quiet">{t.outOf} {score.max}</span>}
      {score.band && <span className="cl-score-band">{score.band}</span>}
      {open > 0 && <span className="l-faint l-tiny">{open} {t.missing}</span>}
      {score.guidance && <div className="cl-score-guidance">{score.guidance}</div>}
    </div>
  );
}

const stripLabel = (message: string, label: string) => {
  // The message names its question, for the list of what is missing: without the colon at its end, cut when it is long, and after its section when it is asked twice (forms-eval.ts). Under the question it is not said again.
  const name = label.trim().replace(/[\s:.]+$/, ''); const whole = message.indexOf(`${name}: `); const cut = message.indexOf('…: ');
  const rest = whole >= 0 ? message.slice(whole + name.length + 2) : cut >= 0 && label.length > 60 ? message.slice(cut + 3) : message;
  return rest.charAt(0).toUpperCase() + rest.slice(1);
};

export function FormRenderer({ def, answers, onChange, evaluation: given, ctx, today, lang = 'en', readOnly, showErrors, pageKey, touch, idPrefix = 'ff', staffNotes, signedIn = true, marks, openWords, ai, attachTo, upload, assets, wordsOf, findAddress, tiles, tool }: FormRendererProps) {
  const screens = Grid.useBreakpoint();
  const narrow = !screens.md;
  const local = useFormEvaluation(given ? undefined : def, answers, { ctx, today, lang });
  const evaluation = given ?? local;
  const [touched, setTouched] = useState<Set<string>>(() => new Set());
  const t = useMemo(() => formWords(def, lang), [def, lang]);
  /** Among questions that are asked aloud, the ones staff answer for themselves say so. */
  const mixed = def.pages.some((p) => p.sections.some((x) => x.fields.some((f) => !f.staffOnly && isInput(f))));
  const c: InputCtx = { lang, t, findAddress, touch: touch ?? narrow, narrow, signedIn, evaluation, attachTo, upload, assets, tiles, tool };
  const words = (text: LText | undefined) => pipe(tr(text, lang), def, evaluation?.values ?? answers, ctx, lang);
  const errors = useMemo(() => {
    const map: Record<string, string> = {};
    for (const e of evaluation?.errors ?? []) if (!map[e.field]) map[e.field] = e.message;
    return map;
  }, [evaluation]);
  const prefill = useMemo(() => new Map((def.prefill ?? []).map((p) => [p.field, p])), [def]);
  const editable = Boolean(onChange) && !readOnly;
  const firstFilled = def.pages.flatMap((p) => p.sections.flatMap((s) => s.fields)).find((f) => prefill.has(f.key) && prefill.get(f.key)!.editable !== false && !f.readOnly && !isEmpty(answers[f.key]))?.key;
  const set = (key: string, value: unknown) => {
    if (!onChange) return;
    const next = { ...answers };
    if (value === null || value === undefined || value === '' || (Array.isArray(value) && !value.length)) delete next[key]; else next[key] = value;
    setTouched((prev) => (prev.has(key) ? prev : new Set(prev).add(key)));
    onChange(next, key);
  };
  const visible = (key: string) => evaluation?.visible[key] !== false;
  const warnings = new Map((evaluation?.warnings ?? []).map((w) => [w.field, w.message]));
  const errorFor = (field: FormField) => {
    const message = errors[field.key];
    if (!message || !(showErrors || touched.has(field.key))) return undefined;
    return stripLabel(message, tr(labelOf(field, evaluation), lang));
  };

  const everyField = def.pages.flatMap((p) => p.sections.flatMap((s) => s.fields)); const ideasOf = (field: FormField) => everyField.find((f) => f.ideasFor === field.key && visible(f.key) && !isHidden(answers[f.key]));
  // One question asked of several lists, “… any of these? (heart and lungs)”, is drawn once with the lists under it. Each list still carries the whole question for a screen reader.
  const asksOnce = (f: FormField | undefined) => (tiles && f && f.type === 'multi_choice' ? /^(.+\?) \((.+)\)$/.exec(words(labelOf(f, evaluation)) as string) : null);
  const renderField = (field: FormField, before?: FormField, after?: FormField) => {
    // Ideas stand under the question they belong to while it can be answered; a form that is read lists them as an answer.
    if (field.ideasFor && editable && !isHidden(answers[field.key]) && everyField.some((f) => f.key === field.ideasFor && !f.readOnly)) return null;
    const id = fieldDomId(idPrefix, field.key);
    const label = words(labelOf(field, evaluation)); const help = evaluation?.wording?.[field.key]?.help ?? field.help;
    if (field.type === 'heading') return <Typography.Title key={field.key} level={5} className="cl-ff-heading cl-span-4">{label}</Typography.Title>;
    if (field.type === 'instructions') return <div key={field.key} className="cl-ff-instructions cl-span-4">{label}{field.help ? <div>{words(field.help)}</div> : null}</div>;
    if (field.type === 'divider') return <hr key={field.key} className="cl-ff-divider cl-span-4" />;
    // A member is not told a score that is not shown to them: the field would only say "Not scored yet" after every answer.
    if (field.type === 'score' && !c.signedIn && ((field.score ? evaluation?.scores[field.score]?.value : null) ?? null) === null) return null;
    if (field.type === 'pdf') {
      if (!field.document) return null;
      // The member's check of their own answers, and their copy: a page to read is not an answer, and its name alone would look like an empty one.
      if (readOnly && assets) return null;
      const href = assets ? assets.pdf(field.key) : `${API_URL}/api/forms/documents/${field.document.id}`;
      return (
        <div key={field.key} className="cl-ff-pdf cl-span-4">
          <div className="cl-ff-pdf-head"><span>{label}</span><a href={href} target="_blank" rel="noreferrer">{t.openPdf}</a></div>
          <Suspense fallback={null}><FormPdf href={href} label={label} page={t.pageOf!} /></Suspense>
        </div>
      );
    }
    if (field.type === 'video') {
      if (!field.video || (readOnly && assets)) return null;
      const at = (id: string) => `${API_URL}/api/forms/documents/${id}`;
      const captions = field.video.captions && (assets ? assets.captions?.(field.key) : at(field.video.captions.id));
      return <figure key={field.key} className="cl-ff-video l-m0 cl-span-4"><figcaption id={`${id}-l`}>{label}</figcaption><video controls preload="metadata" playsInline crossOrigin="use-credentials" aria-labelledby={`${id}-l`} src={assets ? assets.pdf(field.key) : at(field.video.id)}>{captions && <track kind="captions" default src={captions} srcLang={languageTag(lang)} label={label} />}</video></figure>;
    }
    if (field.type === 'image') return <figure key={field.key} className="cl-ff-image cl-span-4"><img src={field.image} alt={label} /></figure>;
    // What the product fills in by itself is no question for the person who answers.
    if (['unique_id', 'sequence', 'timestamp'].includes(field.type) && isEmpty(evaluation?.values[field.key] ?? answers[field.key])) return null;
    const required = evaluation?.required[field.key] ?? field.required;
    const error = errorFor(field);
    const locked = !editable || Boolean(field.readOnly) || Boolean(evaluation?.readOnly?.[field.key]) || ['unique_id', 'sequence', 'timestamp'].includes(field.type) || (prefill.get(field.key)?.editable === false && !isEmpty(answers[field.key]));
    // Where an answer came from is said small; the request to check it stands once, at the first one that can be changed.
    const mark = marks?.[field.key] ?? (prefill.has(field.key) && !isEmpty(answers[field.key]) && !locked ? `${t.prefilled} ${prefillSourceLabel(prefill.get(field.key)!.source)}${field.key === firstFilled ? `. ${t.check}` : ''}` : null);
    const span = field.layout?.span ?? (['long_text', 'rich_text', 'matrix', 'table', 'signature', 'initials', 'address', 'multi_choice', 'single_choice', 'scale', 'file', 'person_name', 'grid', 'ranking', 'body_map', 'terms', 'contact', 'tool'].includes(field.type) ? 4 : 2);
    let body: ReactNode;
    // An answer this person may not read is an answer all the same: it says so, and can be given again.
    const hidden = field.type !== 'score' && isHidden(evaluation?.values[field.key] ?? answers[field.key]);
    if (hidden) body = <div id={id} className="cl-ff-read">{t.restricted}{!locked && isHidden(answers[field.key]) && <Button type="link" size="small" onClick={() => set(field.key, undefined)}>{t.answerAgain}</Button>}</div>;
    else if (field.type === 'calculated') body = <div className="cl-calc ss-num" id={id}>{isEmpty(evaluation?.values[field.key]) ? <span className="ss-empty">—</span> : String(evaluation?.values[field.key])}</div>;
    else if (field.type === 'score') body = <div id={id}><ScoreDisplay evaluation={evaluation} scoreKey={field.score} words={t} /></div>;
    else if (field.wordingPending) body = <div className="cl-ff-pending" id={id}>The wording of this question is not loaded yet.</div>;
    else if (locked) body = <div id={id} className="cl-ff-read">{wordsOf?.(field.key) ?? <ReadValue field={field} value={evaluation?.values[field.key] ?? answers[field.key]} lang={lang} t={t} open={openWords?.get(field.key)} />}{field.options?.some((o) => o.other) && !isEmpty(answers[otherKey(field.key)]) && <span>: {String(answers[otherKey(field.key)])}</span>}</div>;
    else {
      const offered = evaluation?.options?.[field.key];
      const lines = evaluation?.rows?.[field.key]; const shown = { ...field, ...(offered ? { options: field.options?.filter((o) => offered.includes(o.value)) } : {}), ...(lines && field.rows ? { rows: field.rows.filter((x) => lines.includes(x.key)) } : {}) };
      const other = otherKey(field.key);
      body = <><FieldControl field={shown} value={answers[field.key]} onChange={(v) => set(field.key, v)} id={id} c={c} labelledBy={`${id}-l`} /><OtherWords field={field} value={answers[field.key]} c={c} words={String(answers[other] ?? '')} onWords={(v) => set(other, v)} /></>;
    }
    const ideas = !locked && !hidden && field.type === 'long_text' ? ideasOf(field) : undefined; const offeredIdeas = (f: FormField): FormField => { const now = evaluation?.options?.[f.key]; return now ? { ...f, options: f.options?.filter((o) => now.includes(o.value)) } : f; };
    // The ideas of the first goal question, for the top goals too. One that was already chosen there is not offered twice.
    const source = tiles && !locked && !hidden && field.ideasFrom ? everyField.find((f) => f.key === field.ideasFrom && visible(f.key)) : undefined; const had = source && Array.isArray(answers[source.key]) ? (answers[source.key] as unknown[]).map(String) : []; const lineIdeas = source ? (offeredIdeas(source).options ?? []).filter((o) => !had.includes(String(o.value))) : [];
    const asks = asksOnce(field); const isFirst = Boolean(asks) && asksOnce(before)?.[1] !== asks![1]; const shares = Boolean(asks) && (!isFirst || asksOnce(after)?.[1] === asks![1]);
    const head = (
        <label className={shares ? 'cl-ff-label is-part' : 'cl-ff-label'} id={`${id}-l`} htmlFor={['short_text', 'long_text', 'number', 'currency', 'url', 'barcode', 'date', 'time', 'dropdown', 'email', 'phone', 'lookup'].includes(field.type) && !locked ? id : undefined}>
          {field.number && <span className="cl-ff-num">{field.number}.</span>} {shares ? <><span className="ss-sr-only">{asks![1]} </span>{asks![2]!.charAt(0).toUpperCase()}{asks![2]!.slice(1)}</> : label}
          {required && isInput(field) && editable ? <span className="cl-ff-req" title={t.required} aria-label={t.required}> *</span> : null}
          {field.sensitive && <Tag className="cl-ff-tag" variant="outlined">Restricted</Tag>}
          {tiles && field.staffOnly && mixed && <> <span className="cl-ff-staff">For staff</span></>}
        </label>
    );
    return (
      <div key={field.key} className={`l-flex l-col l-g6 l-min0 cl-span-${span}${error ? ' cl-ff-bad' : ''}${field.sensitive ? ' cl-ff-sensitive' : ''}${tiles && field.staffOnly && mixed ? ' is-staff' : ''}${shares && !isFirst ? ' is-next-part' : ''}`} data-field={field.key} onBlur={editable ? () => setTouched((prev) => (prev.has(field.key) ? prev : new Set(prev).add(field.key))) : undefined}>
        {ai && field.type === 'long_text' && !locked && !field.sensitive ? <WriteWithAi {...ai} field={field.key} name={label} value={(answers[field.key] as string) ?? ''} onChange={(v) => set(field.key, v)} label={head}>
          {help && <div className="l-quiet l-small">{words(help)}</div>}
          {staffNotes && field.note && <div className="cl-ff-note">{tr(field.note, lang)}</div>}
          {body}
        </WriteWithAi> : <>{shares && isFirst && <p className="cl-ff-label cl-ff-lead" aria-hidden>{asks![1]}</p>}{head}
        {help && field.type !== 'terms' && <div className="l-quiet l-small">{words(help)}</div>}
        {staffNotes && field.note && <div className="cl-ff-note">{tr(field.note, lang)}</div>}
        {body}</>}
        {ideas && <Ideas field={offeredIdeas(ideas)} value={answers[ideas.key]} onChange={(v) => set(ideas.key, v)} c={c} labelledBy={`${id}-l`} />}
        {lineIdeas.length > 0 && <LineIdeas options={lineIdeas} field={field} value={answers[field.key]} onChange={(v) => set(field.key, v)} c={c} labelledBy={`${id}-l`} />}
        {mark && <div className="cl-ff-mark">{mark}</div>}
        {error && <div className="cl-ff-error" role="alert">{error}</div>}
        {!error && editable && warnings.has(field.key) && <div className="cl-ff-warn">{stripLabel(warnings.get(field.key)!, tr(labelOf(field, evaluation), lang))}</div>}
      </div>
    );
  };

  /** Runs of single-choice questions that share the same answers are drawn as one grid. */
  const renderFields = (fields: FormField[]) => {
    const out: ReactNode[] = [];
    let i = 0;
    while (i < fields.length) {
      const field = fields[i]!;
      const group = field.layout?.group;
      if (editable && group && field.type === 'single_choice' && !field.wordingPending && !isHidden(answers[field.key])) {
        const signature = JSON.stringify((field.options ?? []).map((o) => o.value));
        const run: FormField[] = [];
        let j = i;
        while (j < fields.length && fields[j]!.layout?.group === group && fields[j]!.type === 'single_choice' && !isHidden(answers[fields[j]!.key]) && JSON.stringify((fields[j]!.options ?? []).map((o) => o.value)) === signature) { run.push(fields[j]!); j++; }
        if (run.length > 1) {
          out.push(
            <div key={`grid-${field.key}`} className="cl-span-4">
              <ChoiceGrid
                rows={run.map((f) => ({ key: f.key, label: f.label, number: f.number, required: evaluation?.required[f.key] ?? f.required }))}
                options={field.options ?? []} values={answers} onPick={(key, v) => set(key, v)} c={c}
                errors={Object.fromEntries(run.map((f) => [f.key, errorFor(f)]))} idFor={(key) => fieldDomId(idPrefix, key)}
              />
            </div>,
          );
          i = j; continue;
        }
      }
      out.push(renderField(field, fields[i - 1], fields[i + 1]));
      i++;
    }
    return out;
  };

  const renderSection = (section: FormSection) => {
    // A score is for staff, who go over it with the member: whoever fills the form in on their own does not see it.
    const fields = section.fields.filter((f) => visible(f.key) && (signedIn || f.type !== 'score'));
    if (!fields.length) return null;
    // A section marked collapsible opens in place; one with a problem stays open.
    if (section.collapsible && section.title && !readOnly) return <div key={`${section.key}-${Boolean(showErrors && fields.some((f) => errors[f.key]))}`} data-section={section.key}><Fold title={words(section.title)} open={fields.some((f) => !isEmpty(answers[f.key]) || (showErrors && errors[f.key])) ? true : Boolean(showErrors && fields.some((f) => errors[f.key]))}>{section.description && <Typography.Paragraph type="secondary">{words(section.description)}</Typography.Paragraph>}<div className="cl-form-grid">{renderFields(fields)}</div></Fold></div>;
    return (
      <section key={section.key} data-section={section.key} className="cl-form-section">
        {section.title && <Typography.Title level={5} className="cl-form-section-title">{words(section.title)}</Typography.Title>}
        {section.description && <Typography.Paragraph type="secondary" className="cl-form-section-desc">{words(section.description)}</Typography.Paragraph>}
        <div className="cl-form-grid">{renderFields(fields)}</div>
      </section>
    );
  };

  const lead = words(def.instructions);
  const pages = def.pages.filter((page) => (pageKey ? page.key === pageKey : evaluation?.pages.find((p) => p.key === page.key)?.reachable !== false));
  return (
    <div className={`cl-form l-min0${c.touch ? ' cl-form-touch' : ''}${readOnly || !onChange ? ' cl-form-read' : ''}`} lang={languageTag(lang)} dir={directionOf(lang)}>
      {lead && <p className="cl-form-lead">{lead}</p>}
      {pages.map((page) => (
        <div key={page.key} data-page={page.key} className="cl-form-page">
          {page.title && (!pageKey || def.pages.length > 1) && <Typography.Title level={4} className="cl-form-page-title">{tr(page.title, lang)}</Typography.Title>}
          {page.sections.map(renderSection)}
        </div>
      ))}
    </div>
  );
}
