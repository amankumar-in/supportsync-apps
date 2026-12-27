import { Button, Dropdown, type MenuProps } from 'antd';
// One tab of a record that holds several parts (a person's Care, Health, Profile). Every part stands open in short form under its name, with the few newest
// rows, its one action and the way to all of it; the few parts that are small or are the point of the tab stand in full. "All ..." and old links (?sub=, or
// ?tab=<part>) open a part alone, with the way back. Precedents: the chart summary of Elation and the record overview of Attio and Healthie: short lists
// under each other, never closed drawers or a second row of tabs.
import { createElement, useEffect, type ReactNode } from 'react';
import { Link, useSearchParams } from 'react-router';
import type { RecordRow } from '../lib/types';
import { partGlance, type RecordGroup } from '../modules/registry';
import { Icon } from '../ui/Icon';
import { Panel } from '../ui/Page';
import '../styles/record-tabs.css';

export interface PartItem { key: string; label: ReactNode; children: ReactNode }

/** One line of a short list: what it is (the link), who or what kind, and its day. */
export interface GlanceRow { key: string; to?: string; what: ReactNode; who?: ReactNode; end?: ReactNode; look?: string }

export function Glance({ title, count, action, all, rows, empty, loading, total, name, more }: { /** The part's name in words, for the link to all of it. */ name: string; title: ReactNode; count?: number; action?: ReactNode; /** Where the whole part opens. */ all: string; rows: GlanceRow[]; empty: string; loading?: boolean; total?: number; /** The part holds more than its rows (forms of a health plan), so the way to it stands there also without any. */ more?: boolean }) {
  return (
    <Panel title={title} count={count || undefined} flush className="rt-glance" extra={<span className="l-iflex l-g8">{action}</span>}>
      {loading ? <p className="ov-none">Loading</p> : rows.length === 0 ? <p className="ov-none">{empty}</p> : (
        <ul className="ov-rows">{rows.map((r) => <li key={r.key}><span className="ov-what">{r.to ? <Link to={r.to}>{r.what}</Link> : <span>{r.what}</span>}{r.who && <small>{r.who}</small>}</span>{r.end && <span className={`ov-date ${r.look ?? ''}`}>{r.end}</span>}</li>)}</ul>
      )}
      {!loading && (more || (total === undefined ? rows.length > 0 : total > 0)) && <Link className="rt-all" to={all}>{total && total > rows.length ? `All ${total} ${name}` : `Open ${name}`}</Link>}
    </Panel>
  );
}

/** A part with nothing to list: its name, what is known about that, and one plus that opens what can be done. */
export function EmptyRow({ name, state, warn, items }: { name: string; state: string; warn?: boolean; items: NonNullable<MenuProps['items']> }) {
  return (
    <p className="rt-empty">
      <b>{name}</b><span className={warn ? 'is-warn' : undefined}>{state}</span>
      {items.length > 0 && <Dropdown trigger={['click']} menu={{ items }}><Button type="text" icon={<Icon name="plus" />} aria-label={`Add to ${name}`} /></Dropdown>}
    </p>
  );
}

export function TabParts({ object, record, group, items, at, lead }: { object: string; record: RecordRow; group: RecordGroup; items: PartItem[]; /** The part a link asks for. */ at: string | null; lead: boolean }) {
  const [params] = useSearchParams();
  const href = (part: string | null) => { const next = new URLSearchParams(params); if (lead) next.delete('tab'); else next.set('tab', group.key); if (part) next.set('sub', part); else next.delete('sub'); const q = next.toString(); return q ? `?${q}` : '?'; };
  const open = group.open ?? {};
  const asked = items.find((i) => i.key === at);
  // The part a link asks for stays in view while what stands above it still loads and grows: for three seconds, or until the person scrolls or types.
  useEffect(() => {
    if (!asked || !open[asked.key]) return undefined;
    const go = () => document.getElementById(`part-${asked.key}`)?.scrollIntoView({ block: 'start' }); go();
    const watch = new ResizeObserver(go); const page = document.querySelector('.rc-tabs') ?? document.body; watch.observe(page);
    const stop = () => { watch.disconnect(); window.clearTimeout(timer); for (const e of ['wheel', 'touchstart', 'keydown', 'pointerdown']) window.removeEventListener(e, stop); };
    const timer = window.setTimeout(stop, 3000); for (const e of ['wheel', 'touchstart', 'keydown', 'pointerdown']) window.addEventListener(e, stop, { passive: true });
    return stop;
  }, [asked?.key]); // eslint-disable-line react-hooks/exhaustive-deps
  if (asked && !open[asked.key]) {
    return (
      <div className="rt-one">
        <p className="rt-back"><Link to={href(null)}><Icon name="back" size={12} />{group.label}</Link></p>
        <h2>{asked.label}</h2>
        {asked.children}
      </div>
    );
  }
  const out: ReactNode[] = []; let links: PartItem[] = [];
  const flush = () => { if (!links.length) return; const these = links; links = []; out.push(<ul key={`links-${these[0]!.key}`} className="rt-links l-list">{these.map((i) => <li key={i.key}><Link to={href(i.key)}><span>{i.label}</span><Icon name="right" size={12} /></Link></li>)}</ul>); };
  for (const item of items) {
    const Short = partGlance(object, item.key);
    if (open[item.key]) {
      flush();
      out.push(<div key={item.key} id={`part-${item.key}`} className="rt-full">{open[item.key] === 'titled' && <h2>{item.label}</h2>}{item.children}</div>);
    } else if (Short) {
      flush(); out.push(<div key={item.key} id={`part-${item.key}`} className="rt-part">{createElement(Short, { record, all: href(item.key) })}</div>);
    } else links.push(item);
  }
  flush();
  return <div className="rt-parts">{out}</div>;
}
