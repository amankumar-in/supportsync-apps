/* A page of cards: the newest look of the product (the agency's Home, the comprehensive assessment and the member website carry it). A quiet ground, each part a white card, one coral
   band where there is something to do, and what comes next on a pale tint. The page is <Page open cards>, its parts are Panel; the pieces below stand in them. styles/page-cards.css names
   for each piece the page it was first drawn on, so that that page can take it from here. */
import dayjs from 'dayjs';
import { createContext, useContext, useId, type MouseEvent, type ReactNode } from 'react';
import { Link } from 'react-router';
import { Face } from './Face';
import { Icon, type IconName } from './Icon';
import { whole } from './whole';
import '../styles/page-cards.css';

/** How far something is: so many of so many, as a ring with the figure in it. `on` is for a colored ground. */
export function Ring({ done, total, label, on }: { done: number; total: number; /** For a screen reader: "Topics done". */ label: string; on?: 'band' }) {
  const r = 24; const round = 2 * Math.PI * r; const part = total > 0 ? Math.max(0, Math.min(1, done / total)) : 0;
  return (
    <span className={on ? 'cd-ring is-band' : 'cd-ring'} role="img" aria-label={`${label}: ${done} of ${total}`}>
      <svg viewBox="0 0 56 56" aria-hidden><circle cx="28" cy="28" r={r} />{part > 0 && <circle className="is-done" cx="28" cy="28" r={r} strokeDasharray={`${part * round} ${round}`} transform="rotate(-90 28 28)" />}</svg>
      <b aria-hidden>{total > 9 && done > 9 ? `${Math.floor(part * 100)}%` : `${done}/${total}`}</b>
    </span>
  );
}

/** Pages that say things quietly (a member, docs/design-rules.md section 15): what to do now is a gray block without a sign, and the signs of rows have no ground. */
export const Quiet = createContext(false);
/** What to do now, on the coral band: one title, one line, one button. A page has at most one. `calm` is the pale one, for a step that is not this person's or can wait. */
export function Band({ mark, title, children, actions, calm, id, over, to, foot, slim }: { mark?: ReactNode; title: ReactNode; children?: ReactNode; actions?: ReactNode; calm?: boolean; id?: string; /** On a quiet page: a small line over the title (when it is due). */ over?: ReactNode; /** The title opens this. */ to?: string; /** A small line under the words. */ foot?: ReactNode; /** One line, on a page that is about something else. */ slim?: boolean }) {
  const own = useId(); const name = id ?? own; const quiet = useContext(Quiet);
  if (quiet) return (
    <section className={slim ? 'cd-now is-slim' : 'cd-now'} aria-labelledby={name}>
      <div className="cd-now-words">{over && <small>{over}</small>}<h2 id={name}>{to ? <Link to={to}>{whole(title)}<Icon name="right" size={16} /></Link> : whole(title)}</h2>{children && <div>{whole(children)}</div>}{foot && <p>{foot}</p>}</div>
      {actions && <div className="cd-now-do">{actions}</div>}
    </section>
  );
  return (
    <section className={calm ? 'cd-band is-calm' : 'cd-band'} aria-labelledby={name}>
      {mark && <span className="cd-band-mark">{mark}</span>}
      <div className="cd-band-words"><h2 id={name}>{whole(title)}</h2>{(over || children) && <div>{over && <>{over}. </>}{whole(children)}</div>}</div>
      {actions && <div className="cd-band-do">{actions}</div>}
    </section>
  );
}

/** A day as a leaf of the calendar. */
export function Leaf({ day, past }: { day: string; past?: boolean }) {
  const d = dayjs(day);
  return <span className={past ? 'cd-leaf is-past' : 'cd-leaf'} aria-hidden><small>{d.format('MMM')}</small><b>{d.format('D')}</b></span>;
}

export interface RowItem {
  key: string; title: ReactNode; /** One small line under the title. */ note?: ReactNode;
  /** What stands before it: a sign, a person's initials, or a day. */ icon?: IconName; face?: string; day?: string;
  /** The color of the sign's ground. Coral is the usual one. */ tone?: 'coral' | 'good' | 'info' | 'warn' | 'bad' | 'none'; past?: boolean;
  /** At its end: a state, a date, an amount. `late` prints words in red. */ end?: ReactNode; late?: boolean;
  /** The whole row opens this. */ to?: string; onClick?: () => void; state?: unknown;
  /** Buttons and a menu of its own, beside what opens the row. */ actions?: ReactNode; /** The next one: on the pale tint. */ next?: boolean;
  /** Of a tile: what is on file, under its name. */ body?: ReactNode; /** Of a tile: nothing is answered yet. */ open?: boolean; /** Of a tile: a word in the attention color beside its name, such as “Important”. A tile is never filled or framed to say that it matters: that reads as selected. */ tag?: string;
}
/** Rows inside a card: a sign, a name, one line, how it stands, and an arrow when the row opens. The rows are the lines of the card and never boxes of their own. */
export function Rows({ items, label, lined }: { items: RowItem[]; label?: string; /** A list to scan: what stands at the end of a row (a date, a state) is a column of its own before the words, so that the two are read together. */ lined?: boolean }) {
  return <ul className={lined ? 'cd-rows is-lined' : 'cd-rows'} aria-label={label}>{items.map((r) => <RowLine key={r.key} r={r} lined={lined} />)}</ul>;
}
function RowLine({ r, lined }: { r: RowItem; lined?: boolean }) {
  const quiet = useContext(Quiet); const inside = (
    <>
      {r.day && !quiet ? <Leaf day={r.day} past={r.past} /> : r.face ? <Face name={r.face} /> : r.icon && <span className={quiet ? `cd-sign is-${r.tone ?? 'none'}` : `cd-mark is-${r.tone ?? 'coral'}`}><Icon name={r.icon} size={20} /></span>}
      <span className="cd-row-words"><b>{whole(r.title)}{lined && (r.to || r.onClick) && <Icon name="right" size={16} className="cd-go" />}</b>{r.note && <small>{whole(r.note)}</small>}</span>
      {r.end !== undefined && r.end !== null && r.end !== false && <span className={r.late ? 'cd-row-end is-late' : 'cd-row-end'}>{whole(r.end)}</span>}
    </>
  );
  // In a list to scan the arrow stands right after the name, not at the far end.
  const opens = !lined && (r.to || r.onClick); const arrow = opens && <Icon name="right" size={16} className="cd-go" />;
  return (
    <li className={[r.next && 'is-next', r.actions && 'has-acts'].filter(Boolean).join(' ') || undefined}>
      {r.to ? <Link to={r.to} state={r.state} onClick={r.onClick} className="cd-row">{inside}{!r.actions && arrow}</Link> : r.onClick ? <button type="button" className="cd-row" onClick={r.onClick}>{inside}{!r.actions && arrow}</button> : <span className="cd-row">{inside}</span>}
      {r.actions && <span className="cd-row-acts">{r.actions}</span>}
    </li>
  );
}

/** Short things with little to say, side by side: the words and what can be done with them stand together, never at two far ends of a wide page. What opens has its arrow right after its name. */
export function Tiles({ items, label }: { items: RowItem[]; label?: string }) {
  return (
    <ul className="cd-tiles" aria-label={label}>{items.map((r) => (
      <li key={r.key} className={r.open ? 'ss-box is-open' : 'ss-box'}>
        <div className="cd-tile-words">
          <b>{r.to ? <Link to={r.to} state={r.state} onClick={r.onClick}>{r.title}<Icon name="right" size={16} /></Link> : r.title}{r.tag && <span className="cd-flag">{r.tag}</span>}</b>
          {r.note && <small>{r.note}</small>}
        </div>
        {r.actions && <div className="cd-tile-acts">{r.actions}</div>}
        {r.body && <div className="cd-tile-body">{r.body}</div>}
      </li>
    ))}</ul>
  );
}

export interface PathStep { key: string; title: ReactNode; note?: ReactNode; state: 'done' | 'now' | 'todo'; to?: string; end?: ReactNode }
/** The steps of one thing from top to bottom: a tick for what is done, a number for what is not, the one that is next on the tint. Each opens its place. */
export function Path({ items, label }: { items: PathStep[]; label: string }) {
  return (
    <ol className="cd-path" aria-label={label}>
      {items.map((s, i) => {
        const inside = <><span className="cd-step-mark">{s.state === 'done' ? <Icon name="check" size={16} label="Done" /> : i + 1}</span><span className="cd-row-words"><b>{s.title}</b>{s.note && <small>{s.note}</small>}</span>{s.end && <span className="cd-row-end">{s.end}</span>}{s.to && <Icon name="right" size={16} className="cd-go" />}</>;
        return <li key={s.key} className={`is-${s.state}`} aria-current={s.state === 'now' ? 'step' : undefined}>{s.to ? <Link to={s.to} className="cd-row">{inside}</Link> : <span className="cd-row">{inside}</span>}</li>;
      })}
    </ol>
  );
}

export interface ChipItem { key: string; label: string; count?: number; late?: boolean; to?: string; onPick?: () => void; on?: boolean }
/** Pills over a list: what it can show, each with how many. One row, which slides on a phone. */
export function Chips({ items, label, end }: { items: ChipItem[]; label: string; /** A quiet word at the end, such as "Save view". */ end?: ReactNode }) {
  return (
    <nav className="cd-chips" aria-label={label}>
      <ul>{items.map((c) => { const inside = <>{c.label}{c.count !== undefined && <b>{c.count}</b>}</>; const look = ['cd-chip', c.on && 'is-on', c.late && Boolean(c.count) && 'is-late'].filter(Boolean).join(' '); return <li key={c.key}>{c.to ? <Link to={c.to} className={look} aria-current={c.on ? 'page' : undefined}>{inside}</Link> : <button type="button" className={look} aria-pressed={Boolean(c.on)} onClick={c.onPick}>{inside}</button>}</li>; })}</ul>
      {end}
    </nav>
  );
}

export interface PicksItem<K extends string> { value: K; label: ReactNode; note?: ReactNode; icon?: IconName; disabled?: boolean }
/** Two to four large answers with a line under each, one of which is chosen. */
export function Picks<K extends string>({ options, value, onChange, label }: { options: Array<PicksItem<K>>; value: K | null; onChange: (value: K) => void; label: string }) {
  return (
    <div className="cd-picks" role="radiogroup" aria-label={label}>
      {options.map((o) => <button key={o.value} type="button" role="radio" aria-checked={value === o.value} disabled={o.disabled} className={value === o.value ? 'cd-pick is-on' : 'cd-pick'} onClick={(e: MouseEvent) => { e.preventDefault(); onChange(o.value); }}>{o.icon && <span className="cd-mark is-coral"><Icon name={o.icon} size={20} /></span>}<span className="cd-row-words"><b>{o.label}</b>{o.note && <small>{o.note}</small>}</span></button>)}
    </div>
  );
}

/** Something was finished: what it was, the one thing that usually comes next, other likely steps, and the way back. */
export function Finished({ title, children, next, others = [], back }: { title: string; children?: ReactNode; next?: ReactNode; others?: RowItem[]; back?: ReactNode }) {
  return (
    <div className="cd-finished">
      <span className="cd-finished-mark"><Icon name="check" size={24} /></span>
      <div role="status"><h1>{title}</h1>{children && <p>{children}</p>}</div>
      {next}
      {others.length > 0 && <section className="pg-panel"><div className="pg-panel-body"><Rows label="Other steps" items={others} /></div></section>}
      {back && <p>{back}</p>}
    </div>
  );
}

/** Parts that have nothing on file, said together in one card, each with the way to add the first one. */
export function Nones({ items }: { items: Array<{ key: string; icon: IconName; title: string; note: ReactNode; action?: ReactNode }> }) {
  if (!items.length) return null;
  return <section className="pg-panel"><div className="pg-panel-body"><Rows items={items.map((x) => ({ key: x.key, icon: x.icon, tone: 'none', title: x.title, note: x.note, actions: x.action }))} /></div></section>;
}
