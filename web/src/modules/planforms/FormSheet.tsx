// The plan's form with its boxes laid over the pages, or the same boxes as a list. What comes from a record is locked and says where to change it; signature lines stay empty; the rest is
// typed or ticked here. Precedent: Adobe Acrobat's Fill and Sign, and its list of fields on a phone.
import { Button, Checkbox, Input, Radio, Select, Tooltip } from 'antd';
import dayjs, { type Dayjs } from 'dayjs';
import { useCallback, useMemo, useState } from 'react';
import { Link } from 'react-router';
import { DATE_FORMATS } from '../../lib/dates-input';
import { agencyDay, formatDateTime } from '../../lib/format';
import { DatePicker } from '../../platform/pickers';
import { Choose } from '../../ui/Choose';
import { Icon } from '../../ui/Icon';
import { Nothing } from '../../ui/Page';
import { checkAddress } from '../eligibility/shared';
import { errorText } from '../documents/api';
import { PdfPages, type PageInfo } from '../documents/PdfPages';
import type { ControlState, FormSuggestion, PlanFormView } from './api';
import { Why } from '../../platform/Why';

export const clean = (label: string) => label.replace(/\*/g, '').replace(/^[\s:;,.)]+|:\s*$/g, '').trim();
/** The words of one answer. What is printed beside a box can run on into the next one: then the answer's own name is used. */
const answer = (c: ControlState, group: ControlState[]) => { const l = clean(c.label); if (c.section && l) return l; return !l || group.some((o) => o !== c && o.on && l.includes(o.on)) ? c.on ?? l : l; };
/** The order a person reads them: line by line from the top, left to right. Boxes whose middles are close stand on one line. */
function inOrder(list: ControlState[]): ControlState[] {
  const middle = (c: ControlState) => c.y + c.h / 2; const out: ControlState[] = []; let row: ControlState[] = []; const flush = () => { out.push(...row.sort((a, b) => a.x - b.x)); row = []; };
  for (const c of [...list].sort((a, b) => a.page - b.page || middle(b) - middle(a))) { if (row.length && (row[0]!.page !== c.page || middle(row[0]!) - middle(c) > 8)) flush(); row.push(c); } flush(); return out;
}
/** More than the printed box holds stays as typed and is marked; the save refuses and names the box. */
const long = (box: HTMLElement & { value: string }, max?: number) => { const over = max === undefined ? 0 : box.value.length - max; if (over > 0) { box.setAttribute('aria-invalid', 'true'); box.title = `${over.toLocaleString('en-US')} ${over === 1 ? 'character' : 'characters'} too many`; } else { box.removeAttribute('aria-invalid'); box.removeAttribute('title'); } };
export interface Writing { checks: Record<string, string>; /** Drawn afresh after values were placed from elsewhere. */ version: number; editable: boolean; focus: string | null; assistant: Set<string>; /** “No” or “Not sure” where the form prints only a Yes. */ said: Record<string, 'no' | 'unsure'>; say: (name: string, on: string, answer: 'yes' | 'no' | 'unsure' | '') => void; text: (name: string, value: string) => void; tick: (name: string, on: string) => void; leave: () => void; answer: (s: FormSuggestion, use: boolean) => void }
/** The day a date box holds, read the way the form writes dates; typed another way it is understood too. */
const dayIn = (text: string | undefined, shape: NonNullable<ControlState['date']>): Dayjs | null => { const t = (text ?? '').trim(); if (!t) return null; const d = dayjs(t, shape === 'DD/MM/YY' ? ['DD/MM/YY', 'D/M/YY', 'DD/MM/YYYY', 'D/M/YYYY', 'MM/DD/YY', ...DATE_FORMATS] : ['MM/DD/YY', 'M/D/YY', ...DATE_FORMATS], true); return d.isValid() ? d : null; };
/** One tick takes the others under the same “choose one” away. */
const choose = (all: ControlState[], w: Writing, c: ControlState, on: string) => { if (on && c.one) for (const x of all) if (x.one === c.one && x.name !== c.name && w.checks[x.name]) w.tick(x.name, ''); w.tick(c.name, on); };
/** A date box in the list: a day is chosen, and written on the form the way the form wants it. */
function DateBox({ id, c, w }: { id: string; c: ControlState; w: Writing }) {
  const shape = c.date!; const [day, setDay] = useState(() => dayIn(c.text, shape)); const odd = Boolean(c.text?.trim()) && !day;
  return <div><DatePicker id={id} className="ss-full" value={day} maxDate={c.past ? agencyDay() : undefined} refusal={() => 'Date can’t be in the future.'} onChange={(d) => { const next = (d as Dayjs | null) ?? null; setDay(next); w.text(c.name, next ? next.format(shape) : ''); }} onBlur={() => w.leave()} />{odd && <small className="pf-odd">Now “{c.text}”, which is not a date.</small>}</div>;
}
const isAssistant = (w: Writing, c: ControlState) => w.assistant.has(c.name) && (c.type !== 'check' || c.on === w.checks[c.name]);

/** What another record says or the assistant offers for a box. It is on no form until a person uses it. */
export function SuggestionLine({ s, w, named }: { s: FormSuggestion; w: Pick<Writing, 'editable' | 'answer'>; named?: boolean }) {
  return (
    <div className="pf-suggest"><span>{named && <strong>{s.label}: </strong>}“{s.value}” <small>{s.from === 'the assistant' ? 'Suggested by AI' : `On ${s.from}${s.now ? `; the member’s record says “${s.now}”` : ''}`}</small></span>
      {w.editable && <span className="l-iflex l-g4">{s.take ? <Button size="small" onClick={() => w.answer(s, true)}>{s.from === 'the assistant' ? 'Use' : 'Update record'}</Button> : s.fix && <Link to={checkAddress(s.fix.path)}><Button size="small">{s.fix.label}</Button></Link>}{s.from === 'the assistant' && <Button size="small" type="text" onClick={() => w.answer(s, false)}>Dismiss</Button>}</span>}
    </div>
  );
}

export function FormPages({ v, data, error, zoom, w }: { v: PlanFormView; data: ArrayBuffer | null; error: unknown; zoom: number; w: Writing }) {
  const byPage = useMemo(() => { const map = new Map<number, ControlState[]>(); for (const c of v.controls) map.set(c.page, [...(map.get(c.page) ?? []), c]); return map; }, [v.controls]);
  const needed = useMemo(() => new Set(v.todo.map((t) => t.control)), [v.todo]);
  const overlay = useCallback((page: PageInfo) => (byPage.get(page.number) ?? []).map((c) => {
    const box = { x: c.x, y: page.height - c.y - c.h, width: c.w, height: c.h }; const name = clean(c.asks && c.section ? `${c.asks}: ${c.label}` : c.label) || c.name; const on = `${w.focus === c.key ? ' is-focus' : ''}${isAssistant(w, c) ? ' is-assistant' : ''}`;
    if (c.mode === 'never') return <foreignObject key={`${c.key} ${c.x} ${c.y}`} {...box}><Tooltip title={c.why}><div className="pf-box pf-never" data-control={c.key} aria-label={`${name}: left for a pen`}>{c.type === 'check' ? '' : 'By hand'}</div></Tooltip></foreignObject>;
    if (c.type === 'check') {
      const free = c.mode === 'entry' && w.editable; const checked = free ? w.checks[c.name] === c.on : Boolean(c.checked);
      if (free) return <foreignObject key={`${c.key} ${c.x} ${c.y}`} {...box}><button type="button" role="checkbox" aria-checked={checked} aria-label={name} data-control={c.key} className={`pf-box pf-check${checked ? ' is-on' : ''}${on}`} onClick={() => choose(v.controls, w, c, checked ? '' : c.on ?? '')}>{checked ? '✓' : ''}</button></foreignObject>;
      return <foreignObject key={`${c.key} ${c.x} ${c.y}`} {...box}><Tooltip title={c.mode === 'record' ? c.why ?? (c.from ? `From ${c.from}` : undefined) : undefined}><div role="checkbox" aria-checked={checked} aria-disabled aria-label={name} data-control={c.key} className={`pf-box pf-check is-locked${checked ? ' is-on' : ''}${on}`}>{checked ? '✓' : ''}</div></Tooltip></foreignObject>;
    }
    if (c.mode === 'entry' && w.editable) {
      const limit = v.limits[c.name]; const common = { 'data-control': c.key, 'aria-label': name, defaultValue: c.text ?? '', className: `pf-box pf-input${on}`, onChange: (e: { target: HTMLElement & { value: string } }) => { long(e.target, limit?.maxLength); w.text(c.name, e.target.value); }, onBlur: (e: { target: { value: string } }) => { const d = c.date ? dayIn(e.target.value, c.date) : null; if (d && d.format(c.date) !== e.target.value) { e.target.value = d.format(c.date); w.text(c.name, e.target.value); } w.leave(); }, ...(c.date ? { placeholder: c.date } : {}) }; const fresh = `${c.key}-${w.version}`;
      return <foreignObject key={`${c.key} ${c.x} ${c.y}`} {...box}>{c.options ? <select key={fresh} {...common}><option value="" />{c.options.filter(Boolean).map((o) => <option key={o}>{o}</option>)}</select> : limit?.multiline || c.h > 34 ? <textarea key={fresh} {...common} /> : <input key={fresh} type="text" autoComplete="off" {...common} />}</foreignObject>;
    }
    return <foreignObject key={`${c.key} ${c.x} ${c.y}`} {...box}><Tooltip title={c.mode === 'record' ? (c.text ? `From ${c.from ?? 'a record'}. Change it there.` : c.why) : undefined}><div data-control={c.key} aria-label={`${name}: ${c.text || 'blank'}`} className={`pf-box pf-locked${needed.has(c.key) ? ' is-missing' : ''}${c.h > 34 ? ' is-multi' : ''}${on}`}>{c.text}</div></Tooltip></foreignObject>;
  }), [byPage, needed, v.controls, v.limits, w]);
  if (error) return <Nothing title="The form could not be shown">{errorText(error)}</Nothing>;
  return <div className="pf-scroll">{v.status === 'draft' && <span className="pf-draft" aria-hidden>Draft</span>}<PdfPages data={data} overlay={overlay} zoom={zoom} className="pf-pages" /></div>;
}

/** The boxes under the headings of the form, top to bottom; headings that stand side by side are read from left to right. */
const bySection = (groups: ControlState[][]) => {
  const out = new Map<string, ControlState[][]>();
  for (const g of groups) { const s = g[0]!.section ?? ''; out.set(s, [...(out.get(s) ?? []), g]); }
  const parts = [...out].map(([section, under]) => { const c = under.flat(); return { section, under, top: Math.max(...c.map((x) => x.y + x.h)), bottom: Math.min(...c.map((x) => x.y)), left: Math.min(...c.map((x) => x.x)), right: Math.max(...c.map((x) => x.x + x.w)) }; });
  const beside = (a: (typeof parts)[number], b: (typeof parts)[number]) => a.bottom < b.top && b.bottom < a.top && (a.right <= b.left || b.right <= a.left);
  return parts.sort((a, b) => (beside(a, b) ? a.left - b.left : b.top - a.top)).map((x) => [x.section, x.under] as const);
};
/** Choices stand side by side only while they fit on one line. */
const inOneLine = (g: ControlState[]) => g.length <= 4 && g.reduce((n, c) => n + c.label.length, 0) <= 40;

/** A box of its own that states something about the member, such as a program they are in: No and Not sure are answers too, though the form prints only a Yes. */
const single = (v: PlanFormView, c: ControlState) => ['referral', 'screening'].includes(v.form.kind) && !c.one;

/** The boxes page by page in the order they are printed. Tick boxes that share one answer are one question. */
export function FormList({ v, w, only }: { v: PlanFormView; w: Writing; /** Only what is still missing. */ only: boolean }) {
  const pages = useMemo(() => {
    const open = new Set(v.todo.map((t) => t.control)); const seen = new Set<string>(); const out = new Map<number, ControlState[][]>();
    for (const c of inOrder(v.controls)) { const once = c.type === 'check' ? c.one ?? c.name : `${c.page} ${c.name}`; if (c.mode === 'never' || seen.has(once)) continue; seen.add(once); const group = c.type === 'check' ? v.controls.filter((x) => x.type === 'check' && (c.one ? x.one === c.one : x.name === c.name)) : [c]; if (only && !group.some((g) => open.has(g.key))) continue; out.set(c.page, [...(out.get(c.page) ?? []), group]); } return [...out];
  }, [v.controls, v.todo, only]);
  if (!pages.length) return <Nothing title={only ? 'Nothing is missing' : 'No boxes'} />; const why = (g: ControlState[]) => g.find((c) => !c.text && !c.checked && c.why)?.why;
  return (
    <div className="pf-list">
      {pages.map(([page, groups]) => <section key={page} aria-label={`Page ${page}`}><h3>Page {page}</h3>{bySection(groups).map(([section, under]) => <div key={section} className="pf-part">{section && <h4>{section}</h4>}{under.map((g) => {
        const c = g[0]!; const free = c.mode === 'entry' && w.editable; const label = (g.length > 1 ? clean(c.asks ?? '') || 'Choose one' : clean(c.label)) || 'No label printed'; const id = `box-${c.key.replace(/\W+/g, '-')}`; const chosen = g.find((x) => x.checked); const now = g.find((x) => x.on && w.checks[x.name] === x.on); const pick = (key: string) => { const x = g.find((o) => o.key === key); if (x) choose(v.controls, w, x, x.on ?? ''); };
        return (
          <div key={c.key} data-control={c.key} className={`pf-row${w.focus && g.some((x) => x.key === w.focus) ? ' is-focus' : ''}${g.some((x) => isAssistant(w, x)) ? ' is-assistant' : ''}`}>
            {!(free && c.type === 'check' && g.length === 1) && <label htmlFor={free ? id : undefined}>{label}{c.required && ' *'}{c.extra && !c.required && <small className="pf-by"> Plan’s own question, optional</small>}</label>}
            {!free ? <div className="pf-value">{(c.type === 'check' ? (chosen ? (g.length > 1 ? answer(chosen, g) : 'Yes') : '') : c.text) || <span className="ss-empty">Blank</span>}{c.mode === 'record' && <small>{c.fix && why(g) && why(g) !== v.identity.why ? <>{why(g)} <Link to={checkAddress(c.fix.path)}>{c.fix.label}</Link></> : why(g) === v.identity.why ? 'Waiting for the coverage check' : why(g) ?? `From ${c.from ?? 'a record'}`}{why(g) && <Why rule={why(g) === v.identity.why ? 'form.identity' : 'form.record'} />}</small>}{c.mode === 'never' && <Why rule="form.signer" />}</div>
              : c.type === 'check' ? (g.length === 1 && single(v, c) ? <><span className="pf-asked" id={id}>{c.asks && c.section ? `${clean(c.asks)}: ${label}` : label}</span><Choose label={label} value={w.checks[c.name] === c.on ? 'yes' : w.said[c.name] ?? null} onChange={(x) => w.say(c.name, c.on ?? '', (x ?? '') as 'yes')} options={[{ value: 'yes', label: 'Yes' }, { value: 'no', label: 'No' }, { value: 'unsure', label: 'Not sure' }]} /></>
                : g.length === 1 ? <Checkbox id={id} checked={w.checks[c.name] === c.on} onChange={(e) => choose(v.controls, w, c, e.target.checked ? c.on ?? '' : '')}>{c.asks && c.section ? `${clean(c.asks)}: ${label}` : label}</Checkbox>
                : inOneLine(g) ? <Choose id={id} label={label} value={now?.key ?? null} onChange={pick} options={g.map((x) => ({ value: x.key, label: answer(x, g) }))} />
                  : <Radio.Group id={id} aria-label={label} className="pf-radios l-grid l-g4" value={now?.key} onChange={(e) => pick(String(e.target.value))} options={g.map((x) => ({ value: x.key, label: answer(x, g) }))} />)
                : c.date ? <DateBox key={`${c.key}-${w.version}`} id={id} c={c} w={w} />
                : c.options ? <Select id={id} key={`${c.key}-${w.version}`} allowClear className="ss-full" defaultValue={c.text || undefined} onChange={(x) => w.text(c.name, x ?? '')} onBlur={w.leave} options={c.options.filter(Boolean).map((o) => ({ value: o, label: o }))} />
                  : <Input.TextArea id={id} key={`${c.key}-${w.version}`} autoSize={{ minRows: v.limits[c.name]?.multiline || c.h > 34 ? 3 : 1, maxRows: 10 }} maxLength={v.limits[c.name]?.maxLength} defaultValue={c.text ?? ''} onChange={(e) => w.text(c.name, e.target.value)} onBlur={w.leave} />}
            {v.enteredBy[c.name] && (c.text || now || v.said[c.name]) && <small className="pf-by">{v.enteredBy[c.name]!.name}, {formatDateTime(v.enteredBy[c.name]!.at)}</small>}
            {v.suggestions.filter((s) => g.some((x) => x.key === s.control)).map((s) => <SuggestionLine key={s.id} s={s} w={w} />)}
            {free && c.type === 'check' && g.length > 1 && now && <Button type="text" size="small" icon={<Icon name="close" label={`Clear ${label}`} />} onClick={() => w.tick(now.name, '')} />}
          </div>
        );
      })}</div>)}</section>)}
    </div>
  );
}
