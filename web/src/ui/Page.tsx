/* The parts every screen is built from (docs/engineering.md, "Design standard"). A screen is a head and one of five layouts: a list,
   a record (work on the left, about it on the right), a document, a canvas that fills the window, or a form in a panel. */
import { w } from '../lib/own-words';
import { Button, Dropdown, Menu, Popover, type MenuProps } from 'antd';
import { createContext, useContext, useEffect, useLayoutEffect, useRef, useState, type ReactNode, Children, cloneElement, Fragment, isValidElement, type ReactElement } from 'react';
import { createPortal } from 'react-dom';
import { Link, useLocation } from 'react-router';
import { setPageTitle } from '../lib/title';
import { named, type Crumb } from '../lib/trail';
import { ActsSlot, Back, Kept } from './Frame';
import { useHeadingLevel } from './heading';
import { Icon, type IconName } from './Icon';
import { useSize } from './size';
import { GroupsEdit, Reading } from './reading';
import '../styles/page-cards.css';

export { Back };

/** The page itself: one white sheet. `fill` is the canvas layout: it runs to the edge of the window. `open` is a page made of panels (Home, a person, a visit):
 *  the panels are the sheets and stand on the paper, so each kind of thing has its own ground (Shopify: content in cards, nothing but the title on the background). */
/** `sheet`, with `cards`: a page whose content is one table or one record of sections stands on the same ground as the pages of cards: its columns are the cards. */
/** `cards`: its parts stand as white cards on a quiet ground (ui/Cards.tsx), the newest look, which every page gets when it is redone. */
export function Page({ children, className, fill, open, cards, sheet, parts }: { children: ReactNode; className?: string; fill?: boolean; open?: boolean; cards?: boolean; sheet?: boolean; /** With `cards`: every Section and Side of the page is a card of its own (a claim, a denial, a payment). */ parts?: boolean }) {
  return <div className={[fill ? 'pg-fill' : open || cards ? 'ss-page pg-open' : 'ss-page', cards && 'pg-cards', sheet && 'is-sheet', parts && 'is-parts', className].filter(Boolean).join(' ')}>{children}</div>;
}

/** One panel of an open page: a title, perhaps one quiet control at its right, and its content. `flush`: rows run from edge to edge. On a phone a panel runs from edge to edge of the screen. */
export function Panel({ title, count, extra, children, className, flush, tone }: { title?: ReactNode; count?: number; extra?: ReactNode; children: ReactNode; className?: string; flush?: boolean; /** `next`: the one panel of a page that says what to do now. */ tone?: 'next' }) {
  return <section className={['pg-panel', flush && 'is-flush', tone && `is-${tone}`, className].filter(Boolean).join(' ')}>{(title || extra) && <header>{title && <h2>{title}{count !== undefined && <Count n={count} />}</h2>}{extra}</header>}<div className="pg-panel-body">{children}</div></section>;
}

/** What the agency app puts beside the title of a page: the star that makes it a favorite. */
export const TitleMark = createContext<((title: string) => ReactNode) | null>(null);

/** The head: title and status, one line about it, and the actions. The lesser actions stand first, then the one solid button; the dots of More actions close the row at the edge.
 *  While the top bar has room (a desktop), the actions stand there, before the app's own tools, and stay while the page scrolls; without room they stand at the right edge of the head.
 *  Once the head has scrolled away, the bar names the page. A head inside a drawer or dialog keeps its actions.
 *  `back` goes to the top bar, so the title never moves. `tab` names the browser tab (never a person).
 *  `reach` is the one action that must stay within reach on a phone while the person writes (signing a note): there it stands in the top bar, above the keyboard,
 *  and the page leaves it out of `actions`. */
/** The page stands in the frame of a person (modules/members/Paper.tsx), who is named on top: its head is then its short name, one gray line and its buttons, inside the panel. */
export const InPaper = createContext(false);
export function Head(props: Parameters<typeof WholeHead>[0]) {
  const paper = useContext(InPaper); if (!paper) return <WholeHead {...props} />;
  const { title, tab, status, about, actions, reach } = props; return <PaperHead title={tab ?? title} status={status} about={about} actions={actions} reach={reach} />;
}
function PaperHead({ title, status, about, actions, reach }: { title: ReactNode; status?: ReactNode; about?: ReactNode; actions?: ReactNode; reach?: ReactNode }) {
  const phone = useSize() === 'phone'; useEffect(() => { if (typeof title === 'string') setPageTitle(w(title)); }, [title]);
  return <header className="pp-head"><div><h2>{typeof title === 'string' ? w(title) : title}{status && <span className="pg-status">{status}</span>}</h2>{about && <div className="pp-about">{pieces(about)}</div>}</div>{(actions || (phone && reach)) && <div className="pp-do">{actions}{phone && reach}</div>}</header>;
}
/** The facts under a title: what a page joins with a dot becomes one piece each, which never breaks in its middle, and of "Backup: Marisol Ibarra" the name stands out. */
function pieces(about: ReactNode): ReactNode {
  const flat = (n: ReactNode): ReactNode[] => Children.toArray(n).flatMap((c) => (isValidElement<{ children?: ReactNode; className?: string }>(c) && (c.type === Fragment || (c.type === 'span' && !c.props.className)) ? flat(c.props.children) : [c]));
  const all = flat(about); if (!all.some((c) => typeof c === 'string' && /(^|\s)·(\s|$)/.test(c))) return about;
  const out: ReactNode[][] = [[]];
  for (const c of all) { if (typeof c !== 'string') { out.at(-1)!.push(c); continue; } c.split(/(?:^|\s+)·(?:\s+|$)/).forEach((words, i) => { if (i) out.push([]); if (words.trim()) out.at(-1)!.push(words); }); }
  const said = (words: ReactNode) => { const pair = typeof words === 'string' ? /^([A-Z][^:]{1,24}): (.+)$/.exec(words) : null; return pair ? <>{pair[1]} <b>{pair[2]}</b></> : words; };
  return out.filter((p) => p.length).map((p, i) => <span key={i} className="pg-piece">{p.length === 1 ? said(p[0]) : p.map((x, k) => <Fragment key={k}>{x}</Fragment>)}</span>);
}
function WholeHead({ title: given, status, about, actions, back, photo, tab, reach, stay }: { title: ReactNode; status?: ReactNode; about?: ReactNode; actions?: ReactNode; back?: { to?: string; label: string; onBack?: () => void; above?: Crumb[] }; photo?: ReactNode; tab?: string; reach?: ReactNode; /** The actions belong to the head itself (a person's: call, message, add) and stand in it at every width. */ stay?: boolean }) {
  const title = typeof given === 'string' ? w(given) : given; if (tab) setPageTitle(w(tab));
  const mark = useContext(TitleMark);
  const bar = useContext(ActsSlot); const self = useRef<HTMLElement>(null); const [own, setOwn] = useState(true); const [tight, setTight] = useState(0);
  useLayoutEffect(() => { setOwn(Boolean(self.current?.closest('.ant-drawer, .ant-modal'))); }, []);
  useEffect(() => { setTight(0); }, [bar.width]);
  const up = Boolean(actions && bar.el && !own && !stay && tight < 2);
  // What does not fit beside the search: first the buttons that are not the main one go into the dots, and only if that is not enough
  // do the actions go back to the page, until the bar changes its width.
  useLayoutEffect(() => {
    const el = bar.el; if (!up || !el) return undefined;
    const see = () => { if (el.scrollWidth > el.clientWidth + 1) setTight(tight + 1); }; see(); const watch = new ResizeObserver(see); watch.observe(el); return () => watch.disconnect();
  }, [up, bar.el, tight]);
  const { pathname } = useLocation(); useEffect(() => { if (typeof title === 'string' && title) named(pathname, title); }, [pathname, title]);
  return (
    <header ref={self} className="ss-page-head pg-head">
      {back && <Back {...back} />}
      <div className="pg-head-main">
        {photo}
        <div className="pg-head-words">
          <div className="pg-title"><h1 className="ss-page-title">{title}{status && <span className="pg-status">{status}</span>}</h1>{mark && typeof title === 'string' && mark(title)}{typeof title === 'string' && title && !own && <Kept auto><strong>{title}</strong></Kept>}</div>
          {about && <div className="pg-about">{pieces(about)}</div>}
        </div>
      </div>
      {reach && bar.phone && !own && createPortal(<div className="pg-actions is-bar is-reach">{reach}</div>, bar.phone)}
      {actions && (up ? createPortal(<div className="pg-actions is-bar">{tight ? fold(actions) : actions}</div>, bar.el!) : <div className="pg-actions">{actions}</div>)}
    </header>
  );
}

const flat = (node: ReactNode): ReactNode[] => Children.toArray(node).flatMap((c) => (isValidElement(c) && c.type === Fragment ? flat((c.props as { children?: ReactNode }).children) : [c]));
/** A button that is not the main one, or a part that says it may be folded away (`folds`). */
const lesser = (c: ReactNode) => isValidElement(c) && ((c.type === Button && (c.props as { type?: string }).type !== 'primary') || (c.type as { folds?: boolean }).folds === true);
/** The actions with the lesser ones in the dots. */
function fold(actions: ReactNode): ReactNode {
  const all = flat(actions); const away = all.filter(lesser); if (!away.length) return actions;
  const rest = all.filter((c) => !lesser(c)); const at = rest.findIndex((c) => isValidElement(c) && c.type === MoreActions);
  if (at < 0) return [<MoreActions key="fold" items={[]} folded={away} />, ...rest];
  const dots = rest[at] as ReactElement<{ folded?: ReactNode }>;
  return rest.map((c, i) => (i === at ? cloneElement(dots, { folded: <>{dots.props.folded}{away}</> }) : c));
}

/** What a page can do besides its main button. The menu holds `items`; `children` are buttons that stand beside it, except on a phone,
 *  where they go into the menu too, so that a phone shows one main action. `folded` keeps them in the menu at every size. */
export function MoreActions({ items, children, label = 'More actions', folded }: { items: NonNullable<MenuProps['items']>; children?: ReactNode; label?: string; folded?: ReactNode }) {
  const phone = useSize() === 'phone'; const [open, setOpen] = useState(false);
  const button = <Button type="text" icon={<Icon name="more" />} aria-label={label} />;
  if (!folded && (!phone || !children)) return <>{items.length > 0 && <Dropdown trigger={['click']} menu={{ items }}>{button}</Dropdown>}{children}</>;
  return <><Popover trigger="click" placement="bottomLeft" open={open} onOpenChange={setOpen} rootClassName="pg-more" content={<div onClick={() => setOpen(false)}>{phone && children}{folded}{items.length > 0 && <Menu items={items} selectable={false} />}</div>}>{button}</Popover>{!phone && children}</>;
}

/** Work on the left, what is about it on the right. The right column goes under the main one on an upright tablet and a phone. */
export function Columns({ children, side, document }: { children: ReactNode; side: ReactNode; document?: boolean }) {
  return <div className={`pg-columns${document ? ' is-document' : ''}`}><div className="pg-main">{children}</div><aside className="pg-side" aria-label="Details">{side}</aside></div>;
}

/** What the page is about in money, above everything else: large figures in a row, with the stages of the record under them. */
export const Sums = ({ of, children }: { of: Array<[ReactNode, ReactNode, ('bad' | 'main')?] | false | null | undefined | 0 | ''>; children?: ReactNode }) => (
  <section className="pg-sums"><dl>{of.filter((x): x is [ReactNode, ReactNode, ('bad' | 'main')?] => Boolean(x)).map(([name, value, tone], i) => <div key={i} className={tone ? `is-${tone}` : undefined}><dt>{name}</dt><dd>{value}</dd></div>)}</dl>{children}</section>
);

/** One block in the right column. */
export function Side({ title, extra, children }: { title: ReactNode; extra?: ReactNode; children: ReactNode }) {
  return <section className="pg-block"><header><h2>{title}</h2>{extra}</header>{children}</section>;
}

const FIXED = ':disabled, [aria-disabled="true"], .ant-select-disabled, .ant-radio-wrapper-disabled, .ant-radio-button-wrapper-disabled, .ant-checkbox-wrapper-disabled, .ant-segmented-disabled, .ant-input-number-disabled, .ant-picker-disabled, .ant-slider-disabled, .ant-upload-disabled';
const CONTROLS = 'input, textarea, button, [role="switch"], .ant-select, .ant-radio-wrapper, .ant-radio-button-wrapper, .ant-checkbox-wrapper, .ant-segmented, .ant-input-number, .ant-picker, .ant-slider, .ant-upload';
/** A section of the page: a heading over a line. */
export function Section({ title, count, extra, children, className, edits, cancel }: { title: ReactNode; count?: number; extra?: ReactNode; children: ReactNode; className?: string; /** A group of settings: see `ui/reading.tsx`. Inside `GroupsEdit` every section is one unless it says `false`. */ edits?: boolean; /** The group has its own Save: the way out of editing is then Cancel, which puts back what was there. */ cancel?: () => void }) {
  const all = useContext(GroupsEdit); const [editing, setEditing] = useState(false); const group = edits ?? all; const reading = group && !editing;
  // While the group is read, its controls cannot be pressed or reached with Tab; links in it stay links. A control that
  // arrives later (a row that loads) is caught at the next drawing.
  const body = useRef<HTMLDivElement>(null); const [any, setAny] = useState(true);
  useEffect(() => {
    const el = body.current; if (!el) return undefined;
    const see = () => {
      // A group with nothing to set (an empty list, a line of links), or with nothing this person may change, offers no Edit.
      setAny(el.querySelector('[data-shown]:not([data-fixed])') !== null || [...el.querySelectorAll<HTMLElement>(CONTROLS)].some((c) => !c.matches(FIXED)));
      for (const c of el.querySelectorAll<HTMLElement>(CONTROLS)) { if (reading && !c.closest('a, [data-open]')) { if (!c.inert) { c.inert = true; c.dataset.read = '1'; } } else if (c.dataset.read) { c.inert = false; delete c.dataset.read; } }
    };
    see(); const watch = new MutationObserver(see); watch.observe(el, { childList: true, subtree: true }); return () => watch.disconnect();
  }, [reading]);
  return (
    <section className={['pg-section', group && 'pg-group', reading && 'is-read', className].filter(Boolean).join(' ')}>
      <header><h2>{title}{count !== undefined && <Count n={count} />}</h2>{extra}{group && (any || editing) && <Button type="link" size="small" aria-label={typeof title === 'string' ? `${editing ? (cancel ? 'Cancel editing' : 'Done editing') : 'Edit'}: ${title}` : undefined} aria-pressed={editing} onClick={() => { setEditing(!editing); if (editing) cancel?.(); }}>{editing ? (cancel ? 'Cancel' : 'Done') : 'Edit'}</Button>}</header>
      {group ? <div ref={body} className={reading ? 'pg-reads' : undefined}><Reading value={reading}>{children}</Reading></div> : children}
    </section>
  );
}

/** A total, in gray. `fresh` is for new things only, `late` for errors and late work only. */
export const Count = ({ n, tone }: { n: number; tone?: 'fresh' | 'late' }) => <span className={`pg-count${tone ? ` is-${tone}` : ''}`}>{n}</span>;

export type Tone = 'good' | 'warn' | 'bad' | 'info' | 'none';
/** Status in words on a tint, one per item. good: finished or fine. info: moving, nothing to do. warn: needs attention soon, or not finished. bad: an error or late. none: not started or waiting. */
export const Status = ({ tone, children }: { tone: Tone; children: ReactNode }) => <span className={`pg-tag is-${tone}`}>{children}</span>;
/** The same as a plain word, for pages of cards (docs/design-rules.md, 14): red only for what is late or went wrong, nothing else has a color. */
export const Standing = ({ tone, children }: { tone: Tone; children: ReactNode }) => <span className={tone === 'bad' ? 'pg-tag is-word is-bad' : 'pg-tag is-word'}>{children}</span>;

/** Level one of a page: the state in plain words, why, and the one thing to do. Late work gets the `late` icon, never a ticked box. */
export function Lead({ icon, tone, title, children, actions }: { icon: IconName; tone?: 'bad' | 'warn' | 'good' | 'here'; title: ReactNode; children?: ReactNode; actions?: ReactNode }) {
  return <section className={`pg-lead${tone ? ` is-${tone}` : ''}`}><Icon name={icon} size={24} /><div className="pg-lead-words"><h2>{title}</h2>{children && <div>{children}</div>}</div>{actions && <div className="pg-lead-do">{actions}</div>}</section>;
}

export interface Situation { tone: 'bad' | 'warn' | 'info'; title: ReactNode; /** One sentence: why, or what happens next. */ why?: ReactNode; /** The one thing to do about it. */ action?: ReactNode; /** Where it is put right: on a page that says these as rows, the row itself opens it. */ to?: string; /** What only an expert needs: codes, trace numbers, raw answers. Folded. */ details?: ReactNode; /** This line is the next step for the reason above it: where the box folds on a phone, it stays in sight with the reason. */ next?: boolean }
const WEIGHT = { bad: 0, warn: 1, info: 2 };
/** What is in the way on this page, said once. A page has one of these, under its head. Give it every situation that applies: the heaviest stands on top,
 *  the others are lines in the same box, and nothing is shown when there is none. Never a second box, banner or card about the same thing. */
/** A payer's words without spaces ("authorization/notification") break after the stroke, not inside a word. */
const breaks = (words: ReactNode) => (typeof words === 'string' ? words.replace(/\/(?=\p{L})/gu, '/\u200b') : words);
export function Notice({ of, others }: { of: Array<Situation | null | false | undefined | ''>; /** A heavier line already stands above this one (a person in danger): these are folded to "2 other notices", which opens them. */ others?: boolean; }) {
  const all = of.filter((x): x is Situation => Boolean(x)).sort((a, b) => WEIGHT[a.tone] - WEIGHT[b.tone]); const [open, setOpen] = useState(false); const [shown, setShown] = useState(false); if (!all.length) return null; const details = all.filter((x) => x.details); const more = all.filter((x, i) => i > 0 && !x.next && x.tone !== 'bad').length;
  return (
    <section className={`pg-notice is-${all[0]!.tone}${shown ? ' is-shown' : ''}`} role={all[0]!.tone === 'bad' ? 'alert' : 'status'}>
      {(others || more > 0) && <button type="button" className={others ? 'pg-notice-fold is-others' : more === 1 ? 'pg-notice-fold is-one' : 'pg-notice-fold'} aria-expanded={shown} onClick={() => setShown(!shown)}><Icon name="warning" />{others ? <span>{all.length === 1 ? '1 other notice' : `${all.length} other notices`}</span> : <><b>{all[0]!.title}</b><span>{shown ? 'Show less' : `and ${more} more`}</span></>}<Icon name={shown ? 'up' : 'down'} size={12} /></button>}
      <ul>{all.map((x, i) => <li key={i} className={x.next ? `is-${x.tone} is-next` : `is-${x.tone}`}><Icon name={x.tone === 'info' ? 'info' : 'warning'} /><div><b>{breaks(x.title)}</b>{x.why && <span className="pg-notice-why">{x.why}</span>}</div>{x.action && <div className="pg-notice-do">{x.action}</div>}</li>)}</ul>
      {details.length > 0 && <><button type="button" className="pg-notice-more" aria-expanded={open} onClick={() => setOpen(!open)}>{open ? 'Hide details' : 'Show details'}<Icon name={open ? 'up' : 'down'} size={12} /></button>{open && <div className="pg-notice-details">{details.map((x, i) => <div key={i}>{x.details}</div>)}</div>}</>}
    </section>
  );
}

/** Level three: one quiet line whose summary can always be read; it opens in place. Never for allergies, risk alerts, errors or deadlines. */
export function Fold({ title, summary, children, open: first = false }: { title: ReactNode; summary?: ReactNode; children: ReactNode; open?: boolean }) {
  const [open, setOpen] = useState(first);
  return <section className="pg-fold"><button type="button" aria-expanded={open} onClick={() => setOpen(!open)}><b>{title}</b><span>{!open && summary}</span><Icon name={open ? 'up' : 'down'} size={12} /></button>{open && <div>{children}</div>}</section>;
}
export const Folds = ({ children }: { children: ReactNode }) => <div className="pg-folds">{children}</div>;

/** Facts as name and value. */
export const Facts = ({ items }: { items: Array<[ReactNode, ReactNode] | null | false | undefined | ''> }) => <dl className="pg-facts">{items.filter((x): x is [ReactNode, ReactNode] => Boolean(x)).map(([k, v], i) => <div key={i}><dt>{k}</dt><dd>{v}</dd></div>)}</dl>;

/** A few figures in one row, each with its name over it and what it opens: a link (`to`) or a part of the page (`onPick`, `on` while open). On a phone two to a row. */
export interface Figure { key: string; label: ReactNode; value: ReactNode; note?: ReactNode; late?: boolean; to?: string; onPick?: () => void; on?: boolean }
export function Figures({ items, label }: { items: Figure[]; label?: string }) {
  return (
    <dl className="pg-figures" aria-label={label}>
      {items.map((f) => {
        const value = f.to ? <Link to={f.to}>{f.value}</Link> : f.onPick ? <button type="button" aria-expanded={Boolean(f.on)} onClick={f.onPick}>{f.value}<Icon name={f.on ? 'up' : 'down'} size={12} /></button> : f.value;
        return <div key={f.key} className={f.on ? 'is-on' : undefined}><dt>{f.label}</dt><dd className={f.late ? 'is-late' : undefined}>{value}</dd>{f.note && <dd className="pg-figure-note">{f.note}</dd>}</div>;
      })}
    </dl>
  );
}

export interface Stage { skipped?: boolean; key: string; label: ReactNode; note?: ReactNode; onPick?: () => void }
/** Where something stands. A step still to do never looks ticked. On a phone the line shows the step you are on by name. */
export function Stages({ items, at, label }: { items: Stage[]; at: number; label: string }) {
  return (
    <ol className="pg-stages" aria-label={label}>
      {items.map((s, i) => {
        // All steps behind it: the last one names where it ended.
        const state = s.skipped && i < at ? undefined : i < at ? `is-done${i === items.length - 1 ? ' is-end' : ''}` : i === at ? 'is-here' : undefined;
        const inside = <><i aria-hidden>{i < at && !s.skipped && <Icon name="check" size={12} />}</i><span>{s.label}</span>{s.note && <small>{s.note}</small>}</>;
        return <li key={s.key} className={state} aria-current={i === at ? 'step' : undefined}>{s.onPick ? <button type="button" onClick={s.onPick}>{inside}</button> : <div>{inside}</div>}</li>;
      })}
    </ol>
  );
}

/** Who a screen is about, on every screen about a member: name, date of birth, allergies, risk alerts. Never folded, never hidden on a phone. */
export function Who({ to, name, born, allergies, alerts = [], children }: { to?: string; name?: string; born?: string | null; allergies?: { words: string; known: boolean } | null; alerts?: string[]; children?: ReactNode }) {
  return (
    <div className="pg-who">
      {name && (to ? <Link to={to}>{name}</Link> : <b>{name}</b>)}
      {born && <span>Born {born}</span>}
      {allergies && <span className={allergies.known ? 'is-alert' : undefined}>{allergies.words}</span>}
      {alerts.map((a) => <span key={a} className="is-alert"><Icon name="warning" />{a}</span>)}
      {children}
    </div>
  );
}

/** What a page or a part says when there is nothing to show: no results, nothing yet, could not load. In words, without a picture. */
/** `sign`: the whole page or place is empty. It then stands in the middle of its room, with the sign of the place over it. */
export function Nothing({ title, children, action, sign }: { title: ReactNode; children?: ReactNode; action?: ReactNode; sign?: IconName }) {
  const head = useRef<HTMLHeadingElement>(null); const level = useHeadingLevel(head);
  return <div className={sign ? 'pg-nothing is-whole' : 'pg-nothing'}>{sign && <span className="pg-nothing-sign" aria-hidden><Icon name={sign} size={24} /></span>}<h2 ref={head} aria-level={level}>{title}</h2>{children && <p>{children}</p>}{action}</div>;
}
