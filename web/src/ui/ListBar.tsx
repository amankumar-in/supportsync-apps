// The row under the title of a list (Attio's and Linear's view switcher): one control names the view and its count, the search
// is a button until it is wanted. Every list uses these, the record lists and the work queues alike.
import { Button, Dropdown, Grid, Input } from 'antd';
import { useState, type ReactNode } from 'react';
import { w } from '../lib/own-words';
import { formatNumber } from '../lib/format';
import { Icon } from './Icon';

export interface ViewChoice { key: string; name: string; /** Left out where nothing is counted. */ count?: number; /** Its count is work that is late or went wrong. */ late?: boolean }

export function ViewSwitch({ views, value, onChange, label = 'View' }: { views: Array<ViewChoice | false | null | undefined>; value: string; onChange: (key: string) => void; label?: string }) {
  const all = views.filter((v): v is ViewChoice => Boolean(v)); const now = all.find((v) => v.key === value) ?? all[0];
  if (!now) return null;
  const counted = (v: ViewChoice, shown: boolean) => (v.count !== undefined && shown ? <small className={v.late && v.count ? 'is-late' : undefined}>{formatNumber(v.count)}</small> : null);
  return (
    <Dropdown trigger={['click']} menu={{ selectable: true, selectedKeys: [now.key], onClick: ({ key }) => onChange(key), items: all.map((v) => ({ key: v.key, label: <span className="ls-view-line"><span>{w(v.name)}</span>{counted(v, true)}</span> })) }}>
      <Button className="ls-view" aria-label={`${label}: ${w(now.name)}`}><b>{w(now.name)}</b>{counted(now, true)}<Icon name="down" size={12} /></Button>
    </Dropdown>
  );
}

/** A magnifier that becomes a field when pressed, and stays one while it holds words. */
export function ListSearch({ what, value, onChange, open: always }: { what: string; value: string; onChange: (text: string) => void; /** The field stands open from the start. */ open?: boolean }) {
  const [finding, setFinding] = useState(false); const words = `Search ${w(what)}`;
  if (!always && !finding && !value) return <Button icon={<Icon name="search" />} aria-label={words} title={words} onClick={() => setFinding(true)} />;
  return <Input className="ss-list-search" autoFocus={finding} onBlur={() => { if (!value) setFinding(false); }} allowClear prefix={<Icon name="search" />} placeholder={words} aria-label={words} value={value} onChange={(e) => onChange(e.target.value)} />;
}

/** The row under the title. On a phone the table puts its sort button at the end of it (platform/DataTable.tsx). */
export const ListBar = ({ children }: { children: ReactNode }) => <div className="ss-list-toolbar">{children}<span className="ls-sort-slot" /></div>;

/** The one solid button of a list. On a phone it is a plus, and keeps its words for a screen reader. */
export function NewButton({ words, onClick, loading }: { words: string; onClick: () => void; loading?: boolean }) {
  const narrow = !Grid.useBreakpoint().sm;
  return <Button type="primary" loading={loading} icon={narrow ? <Icon name="plus" /> : undefined} className={narrow ? 'ls-plus' : undefined} aria-label={w(words)} onClick={onClick}>{!narrow && w(words)}</Button>;
}

/** The first column of a row: the name of the thing in bold, its number beside it in gray. */
export const Named = ({ name, number }: { name: ReactNode; number?: ReactNode }) => <span className="ls-name"><b>{name}</b>{number ? <small>{number}</small> : null}</span>;

/** A text that is cut with dots when its column is narrow, with all of it on hover. */
export const Cut = ({ children, title }: { children: ReactNode; title?: string }) => <span className="ls-cut" title={title ?? (typeof children === 'string' ? children : undefined)}>{children}</span>;
