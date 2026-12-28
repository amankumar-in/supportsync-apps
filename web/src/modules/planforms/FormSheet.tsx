// The plan's form with its boxes laid over the pages, or the same boxes as a list. What comes from a record is locked and says where to change it; signature lines stay empty; the rest is
// typed or ticked here. Precedent: Adobe Acrobat's Fill and Sign, and its list of fields on a phone.
import { Button, Checkbox, Input, Radio, Select, Space, Tooltip } from 'antd';
import dayjs, { type Dayjs } from 'dayjs';
import { useCallback, useMemo, useState } from 'react';
import { Link } from 'react-router';
import { DATE_FORMATS } from '../../lib/dates-input';
import { agencyDay, formatDate, formatDateTime } from '../../lib/format';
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
/** The printed name of a population begins with its short name in capitals. */
export const population = (label: string) => clean(label).replace(/^[^a-z]+:\s*/, '');
/** The words of one answer. What is printed beside a box can run on into the next one: then the answer's own name is used. */
const answer = (c: ControlState, group: ControlState[]) => { const l = clean(c.label); if (c.section && l) return l; return !l || group.some((o) => o !== c && o.on && l.includes(o.on)) ? c.on ?? l : l; };
/** The order a person reads them: line by line from the top, left to right. Boxes whose middles are close stand on one line. */
function inOrder(list: ControlState[]): ControlState[] {
  const middle = (c: ControlState) => c.y + c.h / 2; const out: ControlState[] = []; let row: ControlState[] = []; const flush = () => { out.push(...row.sort((a, b) => a.x - b.x)); row = []; };
  for (const c of [...list].sort((a, b) => a.page - b.page || middle(b) - middle(a))) { if (row.length && (row[0]!.page !== c.page || middle(row[0]!) - middle(c) > 8)) flush(); row.push(c); } flush(); return out;
}
/** More than the printed box holds stays as typed and is marked; the save refuses and names the box. */
const long = (box: HTMLElement & { value: string }, max?: number) => { const over = max === undefined ? 0 : box.value.length - max; if (over > 0) { box.setAttribute('aria-invalid', 'true'); box.title = `${over.toLocaleString('en-US')} ${over === 1 ? 'character' : 'characters'} too many`; } else { box.removeAttribute('aria-invalid'); box.removeAttribute('title'); } };
export interface Writing { checks: Record<string, string>; /** Drawn afresh after values were placed from elsewhere. */ version: number; editable: boolean; focus: string | null; assistant: Set<string>; /** “No” or “Not sure” where the form prints only a Yes. */ said: Record<string, 'no' | 'unsure'>; say: (name: string, on: string, answer: 'yes' | 'no' | 'unsure' | '') => void; text: (name: string, value: string) => void; tick: (name: string, on: string) => void; leave: () => void; answer: (s: Pick<FormSuggestion, 'id'>, use: boolean, /** More of the same question. */ also?: string[]) => void }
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
    <div className="pf-suggest"><span>{named && <strong>{s.label}: </strong>}{s.from === 'the assessment' ? s.value : `“${s.value}”`} <small>{s.from === 'the assessment' ? 'From the assessment, to confirm' : s.from === 'the assistant' ? 'Suggested by AI' : `On ${s.from}${s.now ? `; the member’s record says “${s.now}”` : ''}`}</small></span>
      {w.editable && <Space.Compact>{s.take ? <Button size="small" onClick={() => w.answer(s, true)}>{s.from === 'the assessment' ? 'Confirm' : s.from === 'the assistant' ? 'Use' : 'Update record'}</Button> : s.fix && <Link to={checkAddress(s.fix.path)}><Button size="small">{s.fix.label}</Button></Link>}{['the assistant', 'the assessment'].includes(s.from) && <Button size="small" onClick={() => w.answer(s, false)}>Dismiss</Button>}</Space.Compact>}
    </div>
  );
}

export function FormPages({ v, data, error, zoom, w }: { v: PlanFormView; data: ArrayBuffer | null; error: unknown; zoom: number; w: Writing }) {
  const byPage = useMemo(() => { const map = new Map<number, ControlState[]>(); for (const c of v.controls) map.set(c.page, [...(map.get(c.page) ?? []), c]); return map; }, [v.controls]);
  const offered = useMemo(() => new Map(v.suggestions.filter((s) => s.from === 'the assessment').map((s) => [s.control, s.value])), [v.suggestions]);
  const needed = useMemo(() => new Set(v.todo.map((t) => t.control)), [v.todo]);
  const overlay = useCallback((page: PageInfo) => (byPage.get(page.number) ?? []).map((c) => {
    const box = { x: c.x, y: page.height - c.y - c.h, width: c.w, height: c.h }; const name = clean(c.asks && c.section ? `${c.asks}: ${c.label}` : c.label) || c.name; const on = `${w.focus === c.key ? ' is-focus' : ''}${isAssistant(w, c) ? ' is-assistant' : ''}${offered.has(c.key) ? ' is-offered' : ''}`; const hint = offered.has(c.key) ? `To confirm: ${offered.get(c.key)}` : undefined;
    if (c.mode === 'never') return <foreignObject key={`${c.key} ${c.x} ${c.y}`} {...box}><Tooltip title={c.why}><div className="pf-box pf-never" data-control={c.key} aria-label={`${name}: left for a pen`}>{c.type === 'check' ? '' : 'By hand'}</div></Tooltip></foreignObject>;
    if (c.type === 'check') {
      const free = c.mode === 'entry' && w.editable; const checked = free ? w.checks[c.name] === c.on : Boolean(c.checked);
      if (free) return <foreignObject key={`${c.key} ${c.x} ${c.y}`} {...box}><button type="button" role="checkbox" aria-checked={checked} aria-label={name} title={hint} data-control={c.key} className={`pf-box pf-check${checked ? ' is-on' : ''}${on}`} onClick={() => choose(v.controls, w, c, checked ? '' : c.on ?? '')}>{checked ? '✓' : ''}</button></foreignObject>;
      return <foreignObject key={`${c.key} ${c.x} ${c.y}`} {...box}><Tooltip title={c.mode === 'record' ? c.why ?? (c.from ? `From ${c.from}` : undefined) : undefined}><div role="checkbox" aria-checked={checked} aria-disabled aria-label={name} data-control={c.key} className={`pf-box pf-check is-locked${checked ? ' is-on' : ''}${on}`}>{checked ? '✓' : ''}</div></Tooltip></foreignObject>;
    }
    if (c.mode === 'entry' && w.editable) {
      const limit = v.limits[c.name]; const common = { 'data-control': c.key, 'aria-label': name, title: hint, defaultValue: c.text ?? '', className: `pf-box pf-input${on}`, onChange: (e: { target: HTMLElement & { value: string } }) => { long(e.target, limit?.maxLength); w.text(c.name, e.target.value); }, onBlur: (e: { target: { value: string } }) => { const d = c.date ? dayIn(e.target.value, c.date) : null; if (d && d.format(c.date) !== e.target.value) { e.target.value = d.format(c.date); w.text(c.name, e.target.value); } w.leave(); }, ...(c.date ? { placeholder: c.date } : {}) }; const fresh = `${c.key}-${w.version}`;
      return <foreignObject key={`${c.key} ${c.x} ${c.y}`} {...box}>{c.options ? <select key={fresh} {...common}><option value="" />{c.options.filter(Boolean).map((o) => <option key={o}>{o}</option>)}</select> : c.h > 34 || (limit?.multiline && (c.h > 20 || c.text?.includes('\n'))) ? <textarea key={fresh} {...common} /> : <input key={fresh} type="text" autoComplete="off" {...common} />}</foreignObject>;
    }
    return <foreignObject key={`${c.key} ${c.x} ${c.y}`} {...box}><Tooltip title={c.mode === 'record' ? (c.text ? `From ${c.from ?? 'a record'}. Change it there.` : c.why) : undefined}><div data-control={c.key} aria-label={`${name}: ${c.text || 'blank'}`} className={`pf-box pf-locked${needed.has(c.key) ? ' is-missing' : ''}${c.h > 34 ? ' is-multi' : ''}${on}`}>{c.text}</div></Tooltip></foreignObject>;
  }), [byPage, needed, offered, v.controls, v.limits, w]);
  if (error) return <Nothing title="The form could not be shown">{errorText(error)}</Nothing>;
  return <div className="pf-scroll"><PdfPages data={data} overlay={overlay} zoom={zoom} className="pf-pages" /></div>;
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

/** What answers a box, or the boxes of one question: typed, picked or checked. */
export function BoxInput({ v, w, g, id, label }: { v: PlanFormView; w: Writing; g: ControlState[]; id: string; label: string }) {
  const c = g[0]!; const now = g.find((x) => x.on && w.checks[x.name] === x.on); const pick = (key: string) => { const x = g.find((o) => o.key === key); if (x) choose(v.controls, w, x, x.on ?? ''); };
  return c.type === 'check' ? (g.length === 1 && single(v, c) ? <><span className="pf-asked" id={id}>{c.asks && c.section ? `${clean(c.asks)}: ${label}` : label}</span><Choose label={label} value={w.checks[c.name] === c.on ? 'yes' : w.said[c.name] ?? null} onChange={(x) => w.say(c.name, c.on ?? '', (x ?? '') as 'yes')} options={[{ value: 'yes', label: 'Yes' }, { value: 'no', label: 'No' }, { value: 'unsure', label: 'Not sure' }]} /></>
                : g.length === 1 ? <Checkbox id={id} checked={w.checks[c.name] === c.on} onChange={(e) => choose(v.controls, w, c, e.target.checked ? c.on ?? '' : '')}>{c.asks && c.section ? `${clean(c.asks)}: ${label}` : label}</Checkbox>
                : inOneLine(g) ? <Choose id={id} label={label} value={now?.key ?? null} onChange={pick} options={g.map((x) => ({ value: x.key, label: answer(x, g) }))} />
                  : <Radio.Group id={id} aria-label={label} className="pf-radios l-grid l-g4" value={now?.key} onChange={(e) => pick(String(e.target.value))} options={g.map((x) => ({ value: x.key, label: answer(x, g) }))} />)
                : c.date ? <DateBox key={`${c.key}-${w.version}`} id={id} c={c} w={w} />
                : c.options ? <Select id={id} key={`${c.key}-${w.version}`} allowClear className="ss-full" defaultValue={c.text || undefined} onChange={(x) => w.text(c.name, x ?? '')} onBlur={w.leave} options={c.options.filter(Boolean).map((o) => ({ value: o, label: o }))} />
                  : <Input.TextArea id={id} key={`${c.key}-${w.version}`} autoSize={{ minRows: c.h > 60 ? 3 : 1, maxRows: 10 }} maxLength={v.limits[c.name]?.maxLength} defaultValue={c.text ?? ''} onChange={(e) => w.text(c.name, e.target.value)} onBlur={w.leave} />;
}

const whose = (who: string) => (who === 'AR' ? 'authorized representative' : 'member');
/** What a tick box before an answer says on the form. */
const ofTick = (x: ControlState) => (x.asked!.who ? `Answered by the ${whose(x.asked!.who)}` : 'Question asked');
/** The form prints AR for a representative; a line that does not say so gets the words. */
const inFull = (label: string) => (/representative/i.test(label) ? label : label.replace(/\(AR\)/, '(authorized representative)'));
/** A tick box of its own: empty, it is not checked; any other box has no answer. */
const lone = (g: ControlState[]) => g.length === 1 && g[0]!.type === 'check';
/** An email address that is longer than its line goes on after the @. */
const atSign = (text: string) => (/^\S+@\S+$/.test(text) ? <>{text.slice(0, text.indexOf('@') + 1)}<wbr />{text.slice(text.indexOf('@') + 1)}</> : text);

/** The answers part by part, in the order of the form. What comes from a record stands first as names and values; an answer is read as words and opens for a change; only a question without an answer shows its choices or its
 *  box by itself, and keeps them until the page is left. Precedent: the review step of a long application (Glassdoor), with the plain facts of Vestiaire. Tick boxes that share one answer are one question. */
export function FormList({ v, w, only, from: signed }: { v: PlanFormView; w: Writing; /** The day of the signed assessment that filled it in. */ from: string | null; /** Only what is still missing or has no answer. */ only: boolean }) {
  // “☐ Asked” before a question and “☐ Member” before its answer are no answers of their own: they are read with the answer.
  const asked = useMemo(() => { const out = new Map<string, ControlState[]>(); for (const c of v.controls) if (c.asked && v.controls.some((x) => x.name === c.asked!.answer)) out.set(c.asked.answer, [...(out.get(c.asked.answer) ?? []), c]); return out; }, [v.controls]);
  const pages = useMemo(() => {
    const open = new Set(v.todo.map((t) => t.control)); const seen = new Set<string>(); const out = new Map<number, ControlState[][]>();
    for (const c of inOrder(v.controls)) { const once = c.type === 'check' ? c.one ?? c.name : `${c.page} ${c.name}`; if (c.mode === 'never' || seen.has(once) || (c.asked && asked.has(c.asked.answer))) continue; seen.add(once); const group = c.type === 'check' ? v.controls.filter((x) => x.type === 'check' && (c.one ? x.one === c.one : x.name === c.name)) : [c]; if (only && !group.some((g) => open.has(g.key)) && !(group[0]!.mode === 'entry' && !group.some((g) => g.checked || g.text || v.said[g.name])) && !(asked.get(c.name) ?? []).some((x) => x.mode === 'entry' && !x.checked)) continue; out.set(c.page, [...(out.get(c.page) ?? []), group]); } return [...out];
  }, [v.controls, v.todo, v.said, only, asked]);
  // Open for typing: what had no answer when the page came, and what somebody opened.
  const [opened, setOpened] = useState<ReadonlySet<string>>(() => new Set(v.controls.filter((c) => c.mode === 'entry' && !v.controls.some((x) => (c.one ? x.one === c.one : x.name === c.name) && (x.text || x.checked))).map((c) => c.key)));
  if (!pages.length) return <Nothing title={only ? 'No open questions' : 'No boxes'} />; const why = (g: ControlState[]) => g.find((c) => !c.text && !c.checked && c.why)?.why;
  const has = (g: ControlState[]) => g.some((c) => c.text || c.checked) || Boolean(v.said[g[0]!.name]);
  /** Where a value comes from, or who entered it. Said once over a part of the form; a line that differs says its own. */
  const origin = (g: ControlState[]) => { const c = g[0]!; const by = v.enteredBy[c.name]; return !has(g) ? null : c.mode === 'record' ? `From ${c.from ?? 'a record'}` : !by || (signed && by.name.startsWith('From the signed assessment')) ? null : `${by.name}, ${formatDateTime(by.at)}`; };
  const most = (under: ControlState[][]) => { const n = new Map<string, number>(); for (const g of under) { const o = origin(g); if (o) n.set(o, (n.get(o) ?? 0) + 1); } const top = [...n].sort((a, b) => b[1] - a[1])[0]; return top && top[1] > 1 ? top[0] : null; };
  const free = (g: ControlState[]) => g[0]!.mode === 'entry' && w.editable; const before = (g: ControlState[]) => asked.get(g[0]!.name) ?? []; const ticked = (x: ControlState) => (free([x]) ? w.checks[x.name] === x.on : Boolean(x.checked));
  const named = (g: ControlState[]) => { const of = before(g); const who = of.find((x) => x.asked!.who)?.asked!.who; return of.length ? `${clean(of[0]!.asked!.question)}${who ? ` (${whose(who)})` : ''}` : g[0]!.section === 'Populations of focus' ? population(g[0]!.label) : inFull((g.length > 1 ? clean(g[0]!.asks ?? '') || 'Choose one' : clean(g[0]!.label)) || 'No label printed'); }; const at = (g: ControlState[]) => [...g, ...before(g)].some((x) => x.key === w.focus);
  const offers = (g: ControlState[]) => v.suggestions.filter((s) => g.some((x) => x.key === s.control)); const words = (g: ControlState[]) => { const c = g[0]!; const chosen = g.find((x) => (free(g) ? w.checks[x.name] === x.on : x.checked)); return c.type === 'check' ? (chosen ? (g.length > 1 ? answer(chosen, g) : 'Yes') : '') : c.text ?? ''; };
  /** The form says that nobody signs for the member: then nothing about that person is missing. */
  const nobody = v.controls.some((c) => c.type === 'check' && /^has an authorized representative/i.test(clean(c.asks ?? '')) && /^no$/i.test(answer(c, [c])) && ticked(c));
  /** What is not on record, together: one reason and one way to add it for all of them. */
  const lacking = (under: ControlState[][]) => { const out = new Map<string, { why: string; fix: ControlState['fix']; rule: string; of: ControlState[][] }>(); for (const g of under) { const c = g[0]!; const said = why(g); const plan = said === v.identity.why; const text = !said ? 'Not recorded' : plan ? 'Waiting for the coverage check' : said.replace(/\.$/, ''); const key = text === 'Not recorded' ? text : `${text} ${c.fix?.path ?? ''}`; const was = out.get(key); if (was) { was.of.push(g); was.fix ??= plan ? undefined : c.fix; } else out.set(key, { why: text, fix: plan ? undefined : c.fix, rule: plan ? 'form.identity' : 'form.record', of: [g] }); } return [...out.values()]; };
  const Names = ({ of }: { of: ControlState[][] }) => { const all = [...new Map(of.map((g) => [population(named(g)), g])).entries()]; /* “Name, Phone (authorized representative)”: what every name ends with is said once. */ const end = all.length > 1 ? / \([^)]+\)$/.exec(all[0]![0])?.[0] : undefined; const names = end && all.every(([n]) => n.endsWith(end)) ? all.map(([n, g], i) => [i < all.length - 1 ? n.slice(0, -end.length) : n, g] as const) : all; const each = names.map(([n, g]) => <span key={g[0]!.key} data-control={g[0]!.key} className={at(g) ? 'is-focus' : undefined}>{n}</span>); return <span className="pf-names">{each}</span>; };
  return (
    <div className="pf-list">
      {signed && <p className="pf-left-from">Answers are from the assessment signed {formatDate(signed)}, unless another source is shown.</p>}
      {pages.flatMap(([page, groups]) => bySection(groups).map(([section, under], i) => {
        const from = most(under); const record = under.filter((g) => g[0]!.mode === 'record'); const facts = record.filter((g) => has(g) || offers(g).length > 0); const none = lacking(record.filter((g) => !facts.includes(g) && !(nobody && /\(AR\)/.test(g[0]!.label))));
        const rest = under.filter((g) => !record.includes(g)); const idle = rest.filter((g) => !free(g) && !has(g) && !offers(g).length && !before(g).some(ticked)); const says = (g: ControlState[]) => { const own = origin(g); return own && own !== from && <small className="pf-by">{own}</small>; };
        return <section key={`${page} ${section}`} className="pf-part" aria-label={section || `Page ${page}`}>
          <header><h3>{section || `Page ${page}`}</h3>{section && i === 0 && <span>Page {page}</span>}</header>
          {from && <p className="pf-from">{from}</p>}
          {facts.length > 0 && <dl className="pf-facts">{facts.map((g) => <div key={g[0]!.key} data-control={g[0]!.key} className={at(g) ? 'is-focus' : undefined}><dt>{named(g)}</dt><dd>{atSign(words(g))}{says(g)}{offers(g).map((s) => <SuggestionLine key={s.id} s={s} w={w} />)}</dd></div>)}</dl>}
          {none.map((n) => <div key={n.why + (n.fix?.path ?? '')} className="pf-none"><Names of={n.of} /><div><span>{n.why}</span>{(n.fix || n.of.some(why)) && <>{n.fix && <Link to={checkAddress(n.fix.path)}>{n.fix.label}</Link>}<Why rule={n.rule} /></>}</div></div>)}
          {rest.filter((g) => !idle.includes(g)).map((g) => {
            const c = g[0]!; const label = named(g); const id = `box-${c.key.replace(/\W+/g, '-')}`; const box = c.type === 'check' && g.length === 1; const waits = free(g) && !has(g) && offers(g).some((s) => s.from === 'the assessment'); const open = free(g) && !waits && (box || at(g) || g.some((x) => opened.has(x.key))); const now = g.find((x) => x.on && w.checks[x.name] === x.on);
            const change = () => { setOpened(new Set([...opened, ...g.map((x) => x.key)])); window.setTimeout(() => (document.getElementById(id)?.querySelector<HTMLElement>('input:checked, button[aria-checked="true"], input, button') ?? document.getElementById(id))?.focus(), 30); };
            return (
              <div key={c.key} data-control={c.key} className={`pf-row${open ? '' : ' is-read'}${at(g) ? ' is-focus' : ''}${g.some((x) => isAssistant(w, x)) ? ' is-assistant' : ''}`}>
                {!(open && box) && <label htmlFor={open ? id : undefined}>{label}{c.required && ' *'}{c.extra && !c.required && <small className="pf-by"> Plan’s own question, optional</small>}</label>}
                {waits ? <div className="pf-value">{offers(g).map((s) => <SuggestionLine key={s.id} s={s} w={w} />)}</div> : open ? <div className="pf-entry"><BoxInput v={v} w={w} g={g} id={id} label={label} />{c.type === 'check' && g.length > 1 && now && <Button className="pf-clear" type="link" size="small" aria-label={`Clear ${label}`} onClick={() => w.tick(now.name, '')}>Clear</Button>}{before(g).length > 0 && <div className="pf-ticks">{before(g).map((x) => <span key={x.key} data-control={x.key}><Checkbox checked={ticked(x)} onChange={(e) => w.tick(x.name, e.target.checked ? x.on ?? '' : '')}>{ofTick(x)}</Checkbox></span>)}</div>}{says(g)}</div>
                  : <div className="pf-value">{atSign(words(g)) || <span className="ss-empty">{before(g).some(ticked) ? 'Asked, no answer' : 'No answer'}</span>}{has(g) && before(g).some((x) => !ticked(x)) && <small>Not checked on the form: {before(g).filter((x) => !ticked(x)).map(ofTick).join(', ')}</small>}{says(g)}</div>}
                {!open && !waits && free(g) && <Button className="pf-change" type="text" aria-label={`Change ${label}`} icon={<Icon name="edit" size={16} />} onClick={change} />}
                {!waits && offers(g).map((s) => <SuggestionLine key={s.id} s={s} w={w} />)}
              </div>
            );
          })}
          {([['Not checked', idle.filter(lone)], ['No answer', idle.filter((g) => !lone(g))]] as const).map(([title, of]) => of.length > 0 && <div key={title} className="pf-none"><Names of={of} /><div><span>{title}</span></div></div>)}
        </section>;
      }))}
    </div>
  );
}
