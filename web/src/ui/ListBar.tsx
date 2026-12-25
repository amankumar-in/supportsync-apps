// The head of a list (Attio's, Stripe's and Linear's list pages): the view is the title, then search and Filter as plain words and
// icons, and nothing with a border. On a phone the top bar names the view and adds, and one quiet row stands under the tabs. The
// record lists (platform/ObjectListPage.tsx) and the work queues look the same because both use these parts.
import { Button, Dropdown, Input, Popover, Tabs } from 'antd';
import { useContext, useLayoutEffect, useRef, useState, type ReactNode } from 'react';
import { createPortal } from 'react-dom';
import { w } from '../lib/own-words';
import { formatNumber } from '../lib/format';
import { ActsSlot, NameSlot } from './Frame';
import { Icon } from './Icon';
import { Head, TitleMark } from './Page';

export interface ViewChoice { key: string; name: string; /** Left out where nothing is counted. */ count?: number; /** Its count is work that is late or went wrong. */ late?: boolean; /** What the listed ones add up to, beside the count. */ sum?: string | null }

/** The name of a view in the room it has: a long one is written a little smaller (two steps, set by the finish) before it may end in dots. */
export function Fits({ children }: { children: string }) {
  const ref = useRef<HTMLElement>(null);
  useLayoutEffect(() => {
    const el = ref.current; if (!el) return;
    const fit = () => { el.removeAttribute('data-fit'); for (const step of ['small', 'smaller']) { if (el.scrollWidth <= el.clientWidth) break; el.setAttribute('data-fit', step); } };
    // The bar gives the name its room only after the first drawing, and again when the window turns: measure whenever that room changes.
    let room = -1; const box = el.parentElement ?? el; const watch = new ResizeObserver(() => { const now = box.clientWidth; if (now !== room) { fit(); room = box.clientWidth; } }); watch.observe(box); fit(); return () => watch.disconnect();
  }, [children]);
  return <b ref={ref}>{children}</b>;
}

export function ViewSwitch({ views, value, onChange, label = 'View' }: { views: Array<ViewChoice | false | null | undefined>; value: string; onChange?: (key: string) => void; label?: string }) {
  const bar = useContext(NameSlot);
  const all = views.filter((v): v is ViewChoice => Boolean(v)); const now = all.find((v) => v.key === value) ?? all[0];
  if (!now) return null;
  const counted = (v: ViewChoice) => (v.count !== undefined ? <><small className={v.late && v.count ? 'is-late' : undefined}>{formatNumber(v.count)}</small>{v.sum ? <small className="ls-sum-by">· {v.sum}</small> : null}</> : null);
  // A list with one view has nothing to switch: its name is the title.
  const shown = all.length < 2 ? <span className="ls-view is-one"><Fits>{w(now.name)}</Fits>{counted(now)}</span> : (
    <Dropdown trigger={['click']} menu={{ selectable: true, selectedKeys: [now.key], onClick: ({ key }) => onChange?.(key), items: all.map((v) => ({ key: v.key, label: <span className="ls-view-line"><span>{w(v.name)}</span>{counted(v)}</span> })) }}>
      <button type="button" className="ls-view" aria-label={`${label}: ${w(now.name)}`}><Fits>{w(now.name)}</Fits>{counted(now)}<Icon name="down" size={12} /></button>
    </Dropdown>
  );
  return bar ? createPortal(shown, bar) : shown;
}

/** The star of a list that shows no title: a line under its dots. */
export function FavoriteLine({ title }: { title: string }) {
  const star = useContext(TitleMark);
  return star ? <div className="ls-star">{star(title)}<span>Favorite</span></div> : null;
}

/** The states of a work queue as tabs, each with its count. On a phone they are one row that the finger moves: the one you are on is
 *  whole, and what stands left of it starts with a whole tab at the edge of the page, never half a word. */
export function StateTabs({ value, onChange, items }: { value: string; onChange: (key: string) => void; items: Array<{ key: string; label: ReactNode }> }) {
  const phone = Boolean(useContext(NameSlot)); const row = useRef<HTMLDivElement>(null);
  useLayoutEffect(() => {
    const box = row.current; if (!box) return undefined;
    const show = () => {
      const tabs = [...box.querySelectorAll<HTMLElement>('[role="tab"]')]; const on = tabs.find((t) => t.getAttribute('aria-selected') === 'true'); if (!on) return;
      const from = tabs[0]!.offsetLeft; const least = on.offsetLeft - from + on.offsetWidth - box.clientWidth;
      box.scrollLeft = least <= 0 ? 0 : (tabs.find((t) => t.offsetLeft - from >= least) ?? on).offsetLeft - from;
    };
    // Counts arrive after the words and make the tabs wider: place them again then.
    const watch = new ResizeObserver(show); box.querySelectorAll('[role="tab"]').forEach((t) => watch.observe(t)); show(); return () => watch.disconnect();
  }, [value, phone]);
  if (!phone) return <Tabs className="rc-tabs ls-choices" more={{ icon: <Icon name="down" /> }} activeKey={value} onChange={onChange} items={items} />;
  return <div ref={row} className="ls-choices ls-states" role="tablist">{items.map((i) => <button key={i.key} type="button" role="tab" aria-selected={i.key === value} onClick={() => onChange(i.key)}>{i.label}</button>)}</div>;
}

/** A magnifier that becomes a field when pressed, and stays one while it holds words. On a phone it is a quiet field from the start. */
export function ListSearch({ what, value, onChange, open: always }: { what: string; value: string; onChange: (text: string) => void; /** The field stands open from the start. */ open?: boolean }) {
  const [finding, setFinding] = useState(false); const words = `Search ${w(what)}`; const phone = Boolean(useContext(NameSlot));
  if (!always && !phone && !finding && !value) return <Button type="text" className="ls-find" icon={<Icon name="search" />} aria-label={words} title={words} onClick={() => setFinding(true)} />;
  return <Input variant={phone ? 'borderless' : undefined} className={phone ? 'ss-list-search ls-quiet' : 'ss-list-search'} autoFocus={finding && !phone} onBlur={() => { if (!value) setFinding(false); }} allowClear prefix={<Icon name="search" />} placeholder={words} aria-label={words} value={value} onChange={(e) => onChange(e.target.value)} />;
}

/** The one solid button of a list. On a phone it is a plain plus in the top bar, and keeps its words for a screen reader. */
export function NewButton({ words, onClick, loading, disabled }: { words: string; onClick: () => void; loading?: boolean; disabled?: boolean }) {
  const bar = useContext(NameSlot);
  if (bar) return createPortal(<Button type="text" loading={loading} disabled={disabled} icon={<Icon name="plus" />} className="ls-plus" aria-label={w(words)} title={w(words)} onClick={onClick} />, bar);
  return <Button type="primary" loading={loading} disabled={disabled} onClick={onClick}>{w(words)}</Button>;
}

/** Title, view and tools of a work queue. The page takes `className="ss-list ls-led"`: the view stands where the title was. */
export function ListHead({ title, view, actions, about, status, back, titled, children }: {
  /** Read out and named on the browser tab; the view is what is seen. */ title: string; view: ReactNode;
  /** The dots and the one button (NewButton), as for any page head. */ actions?: ReactNode;
  /** The page shows its title, with its actions beside it (Stripe), for a list whose states are tabs and not the title. */ titled?: boolean;
  /** One line under the row. */ about?: ReactNode; status?: ReactNode; back?: { to: string; label: string };
  /** Search and Filter. */ children?: ReactNode;
}) {
  const inBar = Boolean(useContext(ActsSlot).el); const name = useContext(NameSlot);
  // A phone's list without search or filter to show has no row for its dots: they stand in the top bar, beside the plus. What shows is
  // asked from the screen, because a list with nothing in it puts its search away.
  const [row, setRow] = useState<HTMLDivElement | null>(null); const [bare, setBare] = useState(false);
  useLayoutEffect(() => {
    if (!name || !row) return undefined;
    // What stands before the spacer is the list's own tools; the actions come after it.
    const see = () => { const all = [...row.children]; setBare(!all.slice(0, all.findIndex((el) => el.matches('.ss-toolbar-spacer'))).some((el) => el.getBoundingClientRect().width > 0)); };
    see(); const watch = new MutationObserver(see); watch.observe(row.parentElement ?? row, { childList: true, subtree: true });
    return () => watch.disconnect();
  }, [name, row]);
  const up = Boolean(name) && bare;
  return (
    <>
      {titled ? <div className="ls-titled"><Head title={title} back={back} actions={actions} /></div> : <Head title={title} back={back} actions={inBar ? actions : undefined} />}
      <div ref={setRow} className={up ? 'ss-list-toolbar is-bare' : 'ss-list-toolbar'}>{view}{status}{children}<span className="ls-sort-slot" /><span className="ss-toolbar-spacer" />{!inBar && !up && !titled && actions}</div>
      {!inBar && up && actions ? createPortal(actions, name!) : null}
      {about && <p className="ls-about">{about}</p>}
    </>
  );
}

/** The first column of a row: the name of the thing in bold, its number beside it in gray. */
export const Named = ({ name, number }: { name: ReactNode; number?: ReactNode }) => <span className="ls-name"><b>{name}</b>{number ? <small>{number}</small> : null}</span>;

/** Words that stand behind a shorter text: they open with a press, on every width, and the row under it stays shut. */
export const Said = ({ words, children, className }: { words: ReactNode; children: ReactNode; className?: string }) => (
  <Popover trigger={['click', 'hover']} content={<div className="ls-said" onClick={(e) => e.stopPropagation()}>{words}</div>}>
    <button type="button" className={className ? `ls-more ${className}` : 'ls-more'}>{children}</button>
  </Popover>
);

/** A text that is cut with dots when its column is narrow, with all of it on hover. `more` is for words that stand nowhere else in
 *  the row (a payer's answer, what a check found): they open with a press. */
export const Cut = ({ children, title, more }: { children: ReactNode; title?: string; more?: string | null }) =>
  (more && more !== children ? <Said words={more} className="ls-cut">{children}</Said> : <span className="ls-cut" title={title ?? (typeof children === 'string' ? children : undefined)}>{children}</span>);
