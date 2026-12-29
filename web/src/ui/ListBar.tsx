// The head of a list (Attio's, Stripe's and Linear's list pages): the view is the title, then search and Filter as plain words and
// icons, and nothing with a border. On a phone the top bar names the view and adds, and one quiet row stands under the tabs. The
// record lists (platform/ObjectListPage.tsx) and the work queues look the same because both use these parts.
import { Button, Dropdown, Input, Popover, Tabs } from 'antd';
import { useContext, useLayoutEffect, useState, type ReactNode } from 'react';
import { createPortal } from 'react-dom';
import { w } from '../lib/own-words';
import { formatNumber } from '../lib/format';
import { Chips, type ChipItem } from './Cards';
import { Drop } from './Drop';
import { ActsSlot, NameSlot } from './Frame';
import { Icon } from './Icon';
import { Count, Head } from './Page';

export interface ViewChoice { key: string; name: string; /** What the top bar of a phone calls it, where the name alone does not say what is listed. */ title?: string; /** Left out where nothing is counted. */ count?: number; /** Its count is work that is late or went wrong. */ late?: boolean; /** What the listed ones add up to, beside the count. */ sum?: string | null }

export function ViewSwitch({ views, value, onChange, label = 'View' }: { views: Array<ViewChoice | false | null | undefined>; value: string; onChange?: (key: string) => void; label?: string }) {
  const bar = useContext(NameSlot);
  const all = views.filter((v): v is ViewChoice => Boolean(v)); const now = all.find((v) => v.key === value) ?? all[0];
  if (!now) return null;
  const counted = (v: ViewChoice) => (v.count !== undefined ? <><small className={v.late && v.count ? 'is-late' : undefined}>{formatNumber(v.count)}</small>{v.sum ? <small className="ls-sum-by">· {v.sum}</small> : null}</> : null);
  // A list with one view has nothing to switch: its name is the title.
  const shown = all.length < 2 ? <span className={w(now.name).length > 18 ? 'ls-view is-one is-long' : 'ls-view is-one'}><b>{w(now.name)}</b>{counted(now)}</span> : (
    <Dropdown trigger={['click']} menu={{ selectable: true, selectedKeys: [now.key], onClick: ({ key }) => onChange?.(key), items: all.map((v) => ({ key: v.key, label: <span className="ls-view-line"><span>{w(v.name)}</span>{counted(v)}</span> })) }}>
      <button type="button" className={w(now.title ?? now.name).length > 18 ? 'ls-view is-long' : 'ls-view'} aria-label={`${label}: ${w(now.name)}`}><b>{w(now.title ?? now.name)}</b>{counted(now)}<Icon name="down" size={12} /></button>
    </Dropdown>
  );
  return bar ? createPortal(shown, bar) : shown;
}

/** The views of a list that is a page of cards: chips with counts on the web. On a phone the top bar names the view with its count, and a press opens the others, so the list begins right under
 *  its search (Quo's contacts and Attio's list on a phone, looked at on Mobbin). `help` goes along into the bar. */
export function ListViews({ label, items, help, children }: { label: string; items: ChipItem[]; help?: ReactNode; /** What else stands over the list on the web; a phone has it behind Filter. */ children?: ReactNode }) {
  const bar = useContext(NameSlot);
  if (!bar) return <div className="ml-tools"><Chips label={label} items={items} />{children}</div>;
  return <><ViewSwitch label={label} views={items.map((c) => ({ key: c.key, name: c.label, count: c.count, late: c.late }))} value={items.find((c) => c.on)?.key ?? ''} onChange={(key) => items.find((c) => c.key === key)?.onPick?.()} />{help && createPortal(help, bar)}</>;
}

/** What narrows a list that has no filters of its own fields, behind the same word and in the same panel as in every other list: each line a name and a short choice. */
export function FilterLines({ lines, set, done }: { lines: Array<{ label: string; children: ReactNode }>; /** How many are not as they usually are. */ set: number; done?: string }) {
  return <Drop end title="Filter" done={done} content={<div className="fl-panel"><div className="fl-picks">{lines.map((l) => <div key={l.label}><span>{l.label}</span>{l.children}</div>)}</div></div>}><Button type="text" icon={<Icon name="filter" />} className={set ? 'ls-on' : undefined} aria-label="Filter"><span className="ls-word">Filter</span>{set > 0 && <b>{set}</b>}</Button></Drop>;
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
export function ListHead({ title, view, actions, about, status, back, children }: {
  /** Read out and named on the browser tab; the view is what is seen. */ title: string; view: ReactNode;
  /** The dots and the one button (NewButton), as for any page head. */ actions?: ReactNode;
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
      <Head title={title} back={back} actions={inBar ? actions : undefined} />
      <div ref={setRow} className={up ? 'ss-list-toolbar is-bare' : 'ss-list-toolbar'}>{view}{status}{children}<span className="ls-sort-slot" /><span className="ss-toolbar-spacer" />{!inBar && !up && actions}</div>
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

/** The head of a page whose views are tabs under its title. A phone says the page's name once: the view stands in the top bar with its count and a press opens the others, so
 *  neither the title nor a row of cut-off tabs stands over the list. The page takes `className="ss-list ls-led"` there. The main button is a `NewButton`. */
export function ViewHead({ title, views, value, onChange, actions, tabs = true }: {
  title: string; views: ViewChoice[]; value: string; onChange: (key: string) => void; actions?: ReactNode;
  /** A page that lists its views another way on the web. */ tabs?: boolean;
}) {
  const bar = useContext(NameSlot);
  if (bar) return <><ViewSwitch views={views} value={value} onChange={onChange} /><Head title={title} />{actions && createPortal(actions, bar)}</>;
  return (
    <>
      <Head title={title} actions={actions} />
      {tabs && <Tabs activeKey={value} onChange={onChange} items={views.map((v) => ({ key: v.key, label: <>{v.name}{v.count ? <Count n={v.count} tone={v.late ? 'late' : undefined} /> : null}</> }))} />}
    </>
  );
}
