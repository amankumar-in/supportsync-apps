// What is left on a form that the signed assessment filled in: what a person has to confirm, and what they still have to answer, on one page. Nothing here is on the form before somebody
// confirms or answers it. An answered question keeps its place until the page is left, so that nothing jumps away under the hand. Precedent: Monarch's prep sheet for a tax form, where what
// could not be placed stands on top with the choice beside it, and the form itself is another view.
import { Button, Checkbox, Space } from 'antd';
import { useEffect, useRef, useState, type ReactNode } from 'react';
import { Link } from 'react-router';
import { formatDate } from '../../lib/format';
import { Choose } from '../../ui/Choose';
import { Icon } from '../../ui/Icon';
import type { ControlState, FormSuggestion, OpenBox, PlanFormView } from './api';
import { useSize } from '../../ui/size';
import { checkAddress } from '../eligibility/shared';
import { BoxInput, clean, population, type Writing } from './FormSheet';
import { asLine, type Gap, type OpenLine } from './open-items';

interface Asked { key: string; kind: 'confirm' | 'ask' | 'who' | 'focus' | 'restricted'; title: string; offers: FormSuggestion[]; open: OpenBox[] }
const boxOf = (v: PlanFormView, box: string) => v.controls.find((c) => (c.on ? `${c.name}|${c.on}` : c.name) === box);
/** The boxes of one question: a line prints Yes and No, or a few boxes to check, under one name. */
function linesOf(v: PlanFormView, o: OpenBox): ControlState[][] { const out = new Map<string, ControlState[]>(); for (const b of o.boxes) { const c = boxOf(v, b); if (c) out.set(c.one ?? c.name, [...(out.get(c.one ?? c.name) ?? []), c]); } return [...out.values()]; }
/** The question as the form asks it; a question with several boxes goes by the heading they stand under. */
const titleOf = (v: PlanFormView, o: OpenBox) => { const lines = linesOf(v, o); const c = lines[0]?.[0]; return (lines.length === 1 ? clean(c?.asks ?? (c?.type === 'text' ? c.label : '')) : '') || clean(c?.section ?? '') || clean(o.ask); };

/** Everything that waits for a person, one entry for each thing to decide. */
export function leftToFinish(v: PlanFormView): Asked[] {
  const own = v.suggestions.filter((s) => s.from === 'the assessment'); const labels = [...new Set(own.map((s) => s.label))]; const open = v.behind?.open ?? []; const focus = open.filter((o) => o.key.startsWith('population:')); const confirmed = v.suggestions.filter((s) => s.id.startsWith('population:'));
  const closed = open.filter((o) => o.said === 'Restricted' && !focus.includes(o)); const who = open.filter((o) => o.lines && !closed.includes(o)); const rest = open.filter((o) => !focus.includes(o) && !closed.includes(o) && !who.includes(o));
  return [
    ...labels.map((label): Asked => ({ key: `confirm:${label}`, kind: 'confirm', title: label, offers: own.filter((s) => s.label === label), open: [] })),
    ...(focus.length || confirmed.length ? [{ key: 'focus', kind: 'focus' as const, title: 'Populations of focus', offers: confirmed, open: focus }] : []),
    ...who.map((o): Asked => ({ key: `who:${o.key}`, kind: 'who', title: clean(o.ask), offers: [], open: [o] })),
    ...rest.map((o): Asked => ({ key: o.key, kind: 'ask', title: titleOf(v, o), offers: [], open: [o] })),
    ...(closed.length ? [{ key: 'restricted', kind: 'restricted' as const, title: 'Restricted questions', offers: [], open: closed }] : []),
  ];
}

/** How many questions these are: restricted ones share an entry, and each counts. */
export const questionsIn = (of: Asked[]) => of.reduce((n, a) => n + (a.kind === 'restricted' ? a.open.length : 1), 0);

/** The same entries as lines of the list, each at its place on the form; a restricted question is a line of its own. */
export const linesLeft = (of: Asked[], gaps: Gap[]): OpenLine[] => [...of.flatMap((a): OpenLine[] => {
  if (a.kind === 'confirm') { const [first] = a.offers; return [{ key: a.key, title: a.title, state: 'To confirm', said: [...new Set(a.offers.map((s) => s.value))].join(', '), control: first!.control, page: first!.page, of: a.offers.map((s) => s.control) }]; }
  if (a.kind === 'restricted') return a.open.map((o) => ({ key: `restricted:${o.key}`, title: clean(o.ask), state: 'To answer', said: 'Restricted', control: o.control, page: o.page, of: o.boxes }));
  const at = a.open[0] ?? a.offers[0]!; return [{ key: a.key, title: a.title, state: 'To answer', said: a.kind === 'who' ? 'Who gave this answer?' : a.kind === 'ask' && a.open[0]?.said ? `In the assessment: ${a.open[0].said}` : null, control: at.control, page: at.page, of: [...a.open.flatMap((o) => o.boxes), ...a.offers.map((s) => s.control)] }];
}), ...gaps.map(asLine)];

/** What is left by kind, as its parts are called on the page: one list for the card beside the form and for the top of the page on a phone. */
export interface LeftPart { key: string; title: string; n: number; first: string }
export const partsLeft = (of: Asked[], gaps: Gap[]): LeftPart[] => {
  const some = (key: string, title: string, a: Asked[]): LeftPart => ({ key, title, n: questionsIn(a), first: a[0]?.kind === 'restricted' ? `restricted:${a[0].open[0]!.key}` : a[0]?.key ?? '' }); const kind = (...k: Array<Asked['kind']>) => of.filter((a) => k.includes(a.kind));
  return [some('confirm', 'To confirm', kind('confirm')), some('who', 'Who gave the answer', kind('who')), some('ask', 'To answer', kind('ask', 'focus')), some('restricted', 'Restricted questions', kind('restricted')), { key: 'gaps', title: 'Missing from the record', n: gaps.length, first: gaps[0]?.key ?? '' }].filter((x) => x.n > 0);
};

/** The lines of a question with their boxes. */
function Inputs({ v, w, o }: { v: PlanFormView; w: Writing; o: OpenBox }) {
  const lines = linesOf(v, o); const plain = lines.every((g) => g.length === 1 && g[0]!.type === 'check' && !g[0]!.asks);
  if (plain) return <div className="pf-left-checks">{lines.map(([c]) => <Checkbox key={c!.key} checked={w.checks[c!.name] === c!.on} onChange={(e) => w.tick(c!.name, e.target.checked ? c!.on ?? '' : '')}>{clean(c!.label).replace(/\?$/, '')}</Checkbox>)}</div>;
  // “Walker: Use, Need” is one line, though the form has a box for each.
  const rows = new Map<string, ControlState[][]>(); for (const g of lines) { const name = clean(g[0]!.asks ?? '') || clean(g[0]!.label); rows.set(name, [...(rows.get(name) ?? []), g]); }
  if (rows.size === 1 && lines.length === 1) return <BoxInput v={v} w={w} g={lines[0]!} id={`left-${lines[0]![0]!.key.replace(/\W+/g, '-')}`} label={titleOf(v, o)} />;
  // Many things with the same few boxes each are a table: what the boxes mean stands once over them.
  const heads = [...rows.values()].map((groups) => groups.map((g) => (g.length === 1 && g[0]!.type === 'check' ? clean(g[0]!.label) : '?')).join('|')); const [head] = heads;
  if (rows.size > 5 && !head!.includes('?') && head!.includes('|') && heads.every((h) => h === head)) return <div className="pf-left-lines is-table"><div className="is-head" aria-hidden><span /><div>{head!.split('|').map((h) => <span key={h}>{h}</span>)}</div></div>{[...rows].map(([name, groups]) => <div key={name}><span>{name}</span><div>{groups.map(([c]) => <Checkbox key={c!.key} aria-label={`${name}: ${clean(c!.label)}`} checked={w.checks[c!.name] === c!.on} onChange={(e) => w.tick(c!.name, e.target.checked ? c!.on ?? '' : '')} />)}</div></div>)}</div>;
  return <div className="pf-left-lines">{[...rows].map(([name, groups]) => <div key={name}><span>{name}</span><div>{groups.map((g) => (g.length > 1
    ? <Choose key={g[0]!.key} label={name} value={g.find((x) => w.checks[x.name] === x.on)?.key ?? null} onChange={(key) => { const x = g.find((c) => c.key === key); if (x) w.tick(x.name, x.on ?? ''); }} options={g.map((x) => ({ value: x.key, label: clean(x.label) }))} />
    : g[0]!.type === 'check' ? <Checkbox key={g[0]!.key} aria-label={`${name}: ${clean(g[0]!.label)}`} checked={w.checks[g[0]!.name] === g[0]!.on} onChange={(e) => w.tick(g[0]!.name, e.target.checked ? g[0]!.on ?? '' : '')}>{clean(g[0]!.label)}</Checkbox>
      : <BoxInput key={g[0]!.key} v={v} w={w} g={g} id={`left-${g[0]!.key.replace(/\W+/g, '-')}`} label={name} />))}</div></div>)}</div>;
}

/** The question at the left; what is known, what to press and the way to leave it, in this order, at the right. */
function Line({ id, title, at, said, state, input, act }: { id: string; title: string; /** Where it stands on the form. */ at?: ReactNode; said?: ReactNode; state?: string | null; input?: ReactNode; act?: ReactNode }) {
  const does = (state || act) && <div className="pf-left-do">{state && <span className="pf-left-state"><Icon name="check" size={16} />{state}</span>}{act}</div>;
  return <li className="pf-left" data-item={id}><div className="pf-left-words"><b>{title}</b>{at}</div><div className="pf-left-answer">{said && <p>{said}</p>}{input}{does}</div></li>;
}

/** The first names of a long list, and how many more there are. */
const someOf = (names: string[]) => { const all = [...new Set(names)]; return all.length > 4 ? `${all.slice(0, 3).join(', ')} and ${all.length - 3} more.` : `${all.join(', ')}.`; };

/** What is already answered of the things that stand under one heading with the open ones: “Already answered: Nebulizer (Use).” */
const inFrom = (v: PlanFormView, w: Writing, o: OpenBox) => {
  const lines = linesOf(v, o); const part = lines[0]?.[0]?.section; const open = new Set(o.boxes);
  const given = part ? v.controls.filter((c) => c.type === 'check' && c.section === part && c.asks && clean(c.asks) !== clean(part) && w.checks[c.name] === c.on && !open.has(`${c.name}|${c.on}`)).map((c) => `${clean(c.asks!)} (${clean(c.label)})`) : [];
  return given.length ? `Already answered: ${someOf(given)}` : 'Partly answered in the assessment.';
};

/** What was there keeps its place, what is new stands after it. */
const merge = <T,>(was: T[], now: T[], key: (x: T) => string) => [...was.map((x) => now.find((y) => key(y) === key(x)) ?? x), ...now.filter((x) => !was.some((y) => key(y) === key(x)))];

/** Nothing waits any more. */
export const All = ({ n, see, missing = 0 }: { n: number; /** Facts that no record holds yet. */ missing?: number; /** Opens the list with only those. */ see: () => void }) => n > 0 ? <p className="pf-all is-open"><Icon name="info" size={20} /><span><b>{missing ? `${missing === 1 ? '1 item is' : `${missing} items are`} missing from the record.` : 'The answers from the assessment are in.'}</b> {n === 1 ? '1 question was' : `${n} questions were`} left blank. <button type="button" className="pf-left-page" onClick={see}>See {n === 1 ? 'it' : 'them'}</button></span></p>
  : <p className="pf-all"><Icon name="ok" size={20} /><span><b>Every question has an answer.</b></span></p>;

export function ToFinish({ v, w, goTo, answered: done, questions, see, gaps, start }: { see: () => void; /** Facts that no record holds. */ gaps: Gap[]; /** The entry that was chosen in the list. */ start: string | null; v: PlanFormView; w: Writing; goTo: (control: string) => void; answered: number; questions: number }) {
  const [unfolded, setUnfolded] = useState<Record<string, boolean>>(() => (start ? { [start]: true, ...(start.startsWith('restricted:') ? { restricted: true } : {}) } : {})); const phone = useSize() === 'phone'; const seen = useRef(new Map<string, Asked>()); const now = leftToFinish(v); const b = v.behind!;
  useEffect(() => { if (start) document.querySelector(`[data-item="${CSS.escape(start)}"]`)?.scrollIntoView({ block: 'center' }); }, [start]);
  // A question that was asked here stays, also after its answer.
  for (const a of now) if (a.kind !== 'confirm') { const was = seen.current.get(a.key); seen.current.set(a.key, was ? { ...a, offers: merge(was.offers, a.offers, (s) => s.id), open: merge(was.open, a.open, (o) => o.key) } : a); }
  const confirm = now.filter((a) => a.kind === 'confirm'); const order = ['who', 'focus', 'ask', 'restricted']; const every = [...seen.current.values()].sort((x, y) => order.indexOf(x.kind) - order.indexOf(y.kind)); const who = every.filter((a) => a.kind === 'who'); const ask = every.filter((a) => a.kind !== 'who' && a.kind !== 'restricted'); const closed = every.find((a) => a.kind === 'restricted');
  const waiting = (key: string) => b.open.some((o) => o.key === key); const answered = (o: OpenBox) => o.boxes.some((x) => { const c = boxOf(v, x); return c && (c.type === 'check' ? w.checks[c.name] : c.text); });
  const page = (control: string, n: number) => phone ? <span className="pf-left-at">Page {n}</span> : <button type="button" className="pf-left-page" onClick={() => goTo(control)}>Page {n}</button>; const whoLeft = now.filter((a) => a.kind === 'who').length; const toAnswer = now.filter((a) => a.kind === 'ask' || a.kind === 'focus').length; const still = (closed?.open ?? []).filter((o) => waiting(o.key)); const enter = Boolean(unfolded.restricted);
  const from = <p className="pf-left-from">Filled in from the <Link to={`/forms/responses/${b.id}`}>assessment{b.on ? ` signed ${formatDate(b.on)}` : ''}</Link>{b.by ? ` by ${b.by}` : ''}.</p>;
  if (!confirm.length && !every.length && !gaps.length) return <div className="pf-finish">{from}<All n={questions - done} see={see} /></div>;
  // On a phone the parts stand far apart: they stand once on top with their counts, which make up the number in the tab, and each leads to its part.
  const parts = partsLeft(now, gaps); const toPart = (key: string) => document.querySelector(`[data-part="${key}"]`)?.scrollIntoView({ block: 'start', behavior: 'smooth' });
  const leave = (open: OpenBox[]) => { const [first, ...others] = open.filter((o) => waiting(o.key)); if (first) w.answer({ id: `open:${first.key}` }, false, others.map((o) => `open:${o.key}`)); };
  return (
    <div className="pf-finish">
      {from}
      {phone && parts.length > 1 && <nav className="pf-left-sum" aria-label="What is left">{parts.map((x) => <button key={x.key} type="button" onClick={() => toPart(x.key)}>{x.title} <b>{x.n}</b></button>)}</nav>}
      {now.length === 0 && <All n={questions - done} see={see} missing={gaps.length} />}
      {confirm.length > 0 && <section data-part="confirm"><h3>To confirm <span className="pg-count">{confirm.length} left</span></h3><ul className="l-list">{confirm.map((a) => {
        const [first, ...others] = a.offers; const also = others.map((s) => s.id); const why = [...new Set(a.offers.map((s) => s.why).filter(Boolean))].join('. ');
        return <Line key={a.key} id={a.key} title={a.title} at={page(first!.control, first!.page)} said={<>{a.offers.filter((s, i) => a.offers.findIndex((x) => x.value === s.value) === i).map((s) => <span key={s.id}>{s.value}</span>)}{why && <small>{why}</small>}</>} input={w.editable && <Space.Compact><Button onClick={() => w.answer(first!, true, also)}>Confirm</Button><Button onClick={() => w.answer(first!, false, also)}>Dismiss</Button></Space.Compact>} />;
      })}</ul></section>}
      {who.length > 0 && <section data-part="who"><h3>Who gave the answer {whoLeft > 0 && <span className="pg-count">{whoLeft} left</span>}</h3><p className="pf-left-intro">The form has a line for the member and one for their representative.</p><ul className="l-list">{who.map((a) => {
        const o = a.open[0]!; const line = o.lines!; const has = (l: typeof line.member) => Object.entries(l.checks).every(([n, on]) => w.checks[n] === on) && Object.entries(l.text).every(([n]) => v.controls.some((c) => c.name === n && c.text)); const [m, r] = [has(line.member), has(line.rep)]; const open = waiting(o.key);
        return <Line key={a.key} id={a.key} title={a.title} at={page(o.control, o.page)} said={o.said} state={open || m || r ? null : 'Left unanswered'} input={<Choose label={`Who said: ${o.ask}`} disabled={!w.editable} value={m && r ? 'both' : m ? 'member' : r ? 'rep' : null} onChange={(x) => w.answer({ id: `line:${o.key}:${x}` }, true)} options={[{ value: 'member', label: 'Member' }, { value: 'rep', label: 'Representative' }, { value: 'both', label: 'Both' }]} />} act={w.editable && open && <Button className="pf-later" onClick={() => leave([o])}>Leave unanswered</Button>} />;
      })}</ul></section>}
      {ask.length > 0 && <section data-part="ask"><h3>To answer {toAnswer > 0 && <span className="pg-count">{toAnswer} left</span>}</h3><ul className="l-list">{ask.map((a) => {
        const still = a.open.filter((o) => waiting(o.key)); const some = a.open.filter(answered).length;
        if (a.kind === 'focus') {
          const said = new Map<string, string[]>(); const labels = new Map<string, ControlState>(); const say = (box: string, words: string | null) => { const c = boxOf(v, box); if (!c) return; labels.set(box, c); said.set(box, [...(said.get(box) ?? []), ...(words ? [words.replace('Picked in the assessment', 'Chosen in the assessment')] : [])]); };
          for (const o of a.open) for (const x of o.boxes) say(x, o.said); for (const s of a.offers) say(s.control, 'Confirmed on the case'); const done = [...labels.values()].filter((c) => w.checks[c.name] === c.on).length;
          return <Line key={a.key} id={a.key} title={a.title} said="The assessment and the case point to these. Check the ones that apply." state={still.length ? null : done ? 'Answered' : 'Left unanswered'} act={w.editable && still.length > 0 && <Button className="pf-later" onClick={() => leave(a.open)}>{done ? 'None of the others' : 'None of these'}</Button>}
            input={<div className="pf-left-checks is-one">{[...labels].map(([box, c]) => <Checkbox key={box} disabled={!w.editable} checked={w.checks[c.name] === c.on} onChange={(e) => w.tick(c.name, e.target.checked ? c.on ?? '' : '')}><b>{population(c.label)}</b><small>{said.get(box)!.join('. ')}</small></Checkbox>)}</div>} />;
        }
        const o = a.open[0]!; const lines = linesOf(v, o); const long = lines.length > 5; const shown = w.editable && (!long || unfolded[a.key]); const at = b.open.find((x) => x.key === o.key) ?? o; const last = [...new Set(lines.map((g) => g[0]!.name))]; const given = last.filter((n) => w.checks[n]).length;
        return <Line key={a.key} id={a.key} title={a.title} at={page(at.control, at.page)} said={o.said ? <><span>In the assessment: {o.said}</span>{o.why && <small>{o.why}</small>}</> : <small>{o.part ? shown && long ? `${inFrom(v, w, o)} These are still open.` : `${inFrom(v, w, o)} Still open: ${someOf(lines.map((g) => clean(g[0]!.asks ?? '') || clean(g[0]!.label)))}` : 'Not answered in the assessment'}</small>} state={waiting(o.key) ? null : some ? 'Answered' : 'Left unanswered'} input={shown && <Inputs v={v} w={w} o={o} />}
          act={w.editable && <>{long && !shown && <Button onClick={() => setUnfolded({ ...unfolded, [a.key]: true })}>Answer</Button>}{waiting(o.key) && <Button className="pf-later" onClick={() => leave(a.open)}>{given ? 'Leave the rest unanswered' : 'Leave unanswered'}</Button>}</>} />;
      })}</ul></section>}
      {closed && <section data-part="restricted"><h3>{closed.title} {still.length > 0 && <span className="pg-count">{still.length} left</span>}</h3>
        <p className="pf-left-intro">{enter ? 'Enter what the member told you or what another record says. These are the plan’s own words.' : 'You can’t see these answers in the assessment. A colleague with access can open this form and choose “Update from assessment”, or you can enter them yourself.'}</p>
        {enter && <ul className="l-list">{closed.open.map((o) => {
          const lines = linesOf(v, o); const several = lines.length > 1 && lines.every((g) => g.length === 1 && g[0]!.type === 'check'); const shown = w.editable && <Inputs v={v} w={w} o={o} />;
          return <Line key={o.key} id={`restricted:${o.key}`} title={titleOf(v, o)} at={page(o.control, o.page)} said={several && <small>Check all that apply</small>} input={shown} state={waiting(o.key) ? null : answered(o) ? 'Answered' : 'Left unanswered'} />;
        })}</ul>}
        {w.editable && still.length > 0 && <div className="pf-left-do pf-left-all">{!enter && <Button onClick={() => setUnfolded({ ...unfolded, restricted: true })}>Enter answers</Button>}<Button className="pf-later" onClick={() => leave(closed.open)}>{still.length < closed.open.length ? 'Leave the rest unanswered' : still.length > 1 ? `Leave all ${still.length} unanswered` : 'Leave unanswered'}</Button></div>}
      </section>}
      {gaps.length > 0 && <section data-part="gaps"><h3>Missing from the record <span className="pg-count">{gaps.length} left</span></h3><p className="pf-left-intro">Add these where they are kept, and the form fills them in.</p><ul className="l-list">{gaps.map((g) =>
        <Line key={g.key} id={g.key} title={g.title} at={page(g.control, g.page)} said={g.why && <small>{g.why}</small>} input={g.fix ? <Link to={checkAddress(g.fix.path)}><Button aria-label={g.why ? undefined : `Add ${g.title.toLowerCase()}`}>{g.why ? g.fix.label : 'Add'}</Button></Link> : phone ? undefined : <Button onClick={() => goTo(g.control)}>Show on the form</Button>} />)}</ul></section>}
    </div>
  );
}
