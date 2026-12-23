// The plan's form with its boxes laid over the pages, or the same boxes as a list. What comes from a record is locked and says where to change it; signature lines stay empty; the rest is
// typed or ticked here. Precedent: Adobe Acrobat's Fill and Sign, and its list of fields on a phone.
import { Button, Checkbox, Input, Radio, Select, Tooltip } from 'antd';
import { useCallback, useMemo } from 'react';
import { Link } from 'react-router';
import { Choose } from '../../ui/Choose';
import { Icon } from '../../ui/Icon';
import { Nothing } from '../../ui/Page';
import { errorText } from '../documents/api';
import { PdfPages, type PageInfo } from '../documents/PdfPages';
import type { ControlState, PlanFormView } from './api';

export const clean = (label: string) => label.replace(/\*/g, '').replace(/^[\s:;,.)]+|:\s*$/g, '').trim();
/** The words of one answer. What is printed beside a box can run on into the next one: then the answer's own name is used. */
const answer = (c: ControlState, group: ControlState[]) => { const l = clean(c.label); if (c.section && l) return l; return !l || group.some((o) => o !== c && o.on && l.includes(o.on)) ? c.on ?? l : l; };
/** The order a person reads them: line by line from the top, left to right. Boxes whose middles are close stand on one line. */
function inOrder(list: ControlState[]): ControlState[] {
  const middle = (c: ControlState) => c.y + c.h / 2; const out: ControlState[] = []; let row: ControlState[] = []; const flush = () => { out.push(...row.sort((a, b) => a.x - b.x)); row = []; };
  for (const c of [...list].sort((a, b) => a.page - b.page || middle(b) - middle(a))) { if (row.length && (row[0]!.page !== c.page || middle(row[0]!) - middle(c) > 8)) flush(); row.push(c); } flush(); return out;
}
export interface Writing { checks: Record<string, string>; /** Drawn afresh after values were placed from elsewhere. */ version: number; editable: boolean; focus: string | null; assistant: Set<string>; text: (name: string, value: string) => void; tick: (name: string, on: string) => void; leave: () => void }
const isAssistant = (w: Writing, c: ControlState) => w.assistant.has(c.name) && (c.type !== 'check' || c.on === w.checks[c.name]);

export function FormPages({ v, data, error, zoom, w }: { v: PlanFormView; data: ArrayBuffer | null; error: unknown; zoom: number; w: Writing }) {
  const byPage = useMemo(() => { const map = new Map<number, ControlState[]>(); for (const c of v.controls) map.set(c.page, [...(map.get(c.page) ?? []), c]); return map; }, [v.controls]);
  const needed = useMemo(() => new Set(v.todo.map((t) => t.control)), [v.todo]);
  const overlay = useCallback((page: PageInfo) => (byPage.get(page.number) ?? []).map((c) => {
    const box = { x: c.x, y: page.height - c.y - c.h, width: c.w, height: c.h }; const name = clean(c.asks && c.section ? `${c.asks}: ${c.label}` : c.label) || c.name; const on = `${w.focus === c.key ? ' is-focus' : ''}${isAssistant(w, c) ? ' is-assistant' : ''}`;
    if (c.mode === 'never') return <foreignObject key={`${c.key} ${c.x} ${c.y}`} {...box}><Tooltip title={c.why}><div className="pf-box pf-never" data-control={c.key} aria-label={`${name}: left for a pen`}>{c.type === 'check' ? '' : 'By hand'}</div></Tooltip></foreignObject>;
    if (c.type === 'check') {
      const free = c.mode === 'entry' && w.editable; const checked = free ? w.checks[c.name] === c.on : Boolean(c.checked);
      if (free) return <foreignObject key={`${c.key} ${c.x} ${c.y}`} {...box}><button type="button" role="checkbox" aria-checked={checked} aria-label={name} data-control={c.key} className={`pf-box pf-check${checked ? ' is-on' : ''}${on}`} onClick={() => w.tick(c.name, checked ? '' : c.on ?? '')}>{checked ? '✓' : ''}</button></foreignObject>;
      return <foreignObject key={`${c.key} ${c.x} ${c.y}`} {...box}><Tooltip title={c.mode === 'record' ? c.why ?? (c.from ? `From ${c.from}` : undefined) : undefined}><div role="checkbox" aria-checked={checked} aria-disabled aria-label={name} data-control={c.key} className={`pf-box pf-check is-locked${checked ? ' is-on' : ''}${on}`}>{checked ? '✓' : ''}</div></Tooltip></foreignObject>;
    }
    if (c.mode === 'entry' && w.editable) {
      const limit = v.limits[c.name]; const common = { 'data-control': c.key, 'aria-label': name, defaultValue: c.text ?? '', className: `pf-box pf-input${on}`, onChange: (e: { target: { value: string } }) => w.text(c.name, e.target.value), onBlur: w.leave }; const fresh = `${c.key}-${w.version}`;
      return <foreignObject key={`${c.key} ${c.x} ${c.y}`} {...box}>{c.options ? <select key={fresh} {...common}><option value="" />{c.options.filter(Boolean).map((o) => <option key={o}>{o}</option>)}</select> : limit?.multiline || c.h > 34 ? <textarea key={fresh} {...common} maxLength={limit?.maxLength} /> : <input key={fresh} type="text" autoComplete="off" {...common} maxLength={limit?.maxLength} />}</foreignObject>;
    }
    return <foreignObject key={`${c.key} ${c.x} ${c.y}`} {...box}><Tooltip title={c.mode === 'record' ? (c.text ? `From ${c.from ?? 'a record'}. Change it there.` : c.why) : undefined}><div data-control={c.key} aria-label={`${name}: ${c.text || 'blank'}`} className={`pf-box pf-locked${needed.has(c.key) ? ' is-missing' : ''}${c.h > 34 ? ' is-multi' : ''}${on}`}>{c.text}</div></Tooltip></foreignObject>;
  }), [byPage, needed, v.limits, w]);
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

/** The boxes page by page in the order they are printed. Tick boxes that share one answer are one question. */
export function FormList({ v, w, only }: { v: PlanFormView; w: Writing; /** Only what is still missing. */ only: boolean }) {
  const pages = useMemo(() => {
    const open = new Set(v.todo.map((t) => t.control)); const seen = new Set<string>(); const out = new Map<number, ControlState[][]>();
    for (const c of inOrder(v.controls)) { const once = c.type === 'check' ? c.name : `${c.page} ${c.name}`; if (c.mode === 'never' || seen.has(once)) continue; seen.add(once); const group = c.type === 'check' ? v.controls.filter((x) => x.type === 'check' && x.name === c.name) : [c]; if (only && !group.some((g) => open.has(g.key))) continue; out.set(c.page, [...(out.get(c.page) ?? []), group]); } return [...out];
  }, [v.controls, v.todo, only]);
  if (!pages.length) return <Nothing title={only ? 'Nothing is missing' : 'No boxes'} />; const why = (g: ControlState[]) => g.find((c) => !c.text && !c.checked && c.why)?.why;
  return (
    <div className="pf-list">
      {pages.map(([page, groups]) => <section key={page} aria-label={`Page ${page}`}><h3>Page {page}</h3>{bySection(groups).map(([section, under]) => <div key={section} className="pf-part">{section && <h4>{section}</h4>}{under.map((g) => {
        const c = g[0]!; const free = c.mode === 'entry' && w.editable; const label = (g.length > 1 ? clean(c.asks ?? '') || 'Choose one' : clean(c.label)) || 'No label printed'; const id = `box-${c.key.replace(/\W+/g, '-')}`; const chosen = g.find((x) => x.checked);
        return (
          <div key={c.key} data-control={c.key} className={`pf-row${w.focus && g.some((x) => x.key === w.focus) ? ' is-focus' : ''}${g.some((x) => isAssistant(w, x)) ? ' is-assistant' : ''}`}>
            {!(free && c.type === 'check' && g.length === 1) && <label htmlFor={free ? id : undefined}>{label}{c.required && ' *'}</label>}
            {!free ? <div className="pf-value">{(c.type === 'check' ? (chosen ? (g.length > 1 ? answer(chosen, g) : 'Yes') : '') : c.text) || <span className="ss-empty">Blank</span>}{c.mode === 'record' && <small>{c.fix && why(g) && why(g) !== v.identity.why ? <>{why(g)} <Link to={c.fix.path}>{c.fix.label}</Link></> : why(g) === v.identity.why ? 'Waits for the coverage check' : why(g) ?? `From ${c.from ?? 'a record'}`}</small>}</div>
              : c.type === 'check' ? (g.length === 1 ? <Checkbox id={id} checked={w.checks[c.name] === c.on} onChange={(e) => w.tick(c.name, e.target.checked ? c.on ?? '' : '')}>{c.asks && c.section ? `${clean(c.asks)}: ${label}` : label}</Checkbox>
                : inOneLine(g) ? <Choose id={id} label={label} value={w.checks[c.name] || null} onChange={(on) => w.tick(c.name, on)} options={g.map((x) => ({ value: x.on ?? '', label: answer(x, g) }))} />
                  : <Radio.Group id={id} aria-label={label} className="pf-radios" value={w.checks[c.name] || undefined} onChange={(e) => w.tick(c.name, String(e.target.value))} options={g.map((x) => ({ value: x.on ?? '', label: answer(x, g) }))} />)
                : c.options ? <Select id={id} key={`${c.key}-${w.version}`} allowClear className="ss-full" defaultValue={c.text || undefined} onChange={(x) => w.text(c.name, x ?? '')} onBlur={w.leave} options={c.options.filter(Boolean).map((o) => ({ value: o, label: o }))} />
                  : <Input.TextArea id={id} key={`${c.key}-${w.version}`} autoSize={{ minRows: v.limits[c.name]?.multiline || c.h > 34 ? 3 : 1, maxRows: 10 }} maxLength={v.limits[c.name]?.maxLength} defaultValue={c.text ?? ''} onChange={(e) => w.text(c.name, e.target.value)} onBlur={w.leave} />}
            {free && c.type === 'check' && g.length > 1 && w.checks[c.name] && <Button type="text" size="small" icon={<Icon name="close" label={`Clear ${label}`} />} onClick={() => w.tick(c.name, '')} />}
          </div>
        );
      })}</div>)}</section>)}
    </div>
  );
}
