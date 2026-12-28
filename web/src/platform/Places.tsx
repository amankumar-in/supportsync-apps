// A record with many parts (a person): its places in one row of tabs over the work, as many as fit, and all of them behind "More", in their groups, each with its sign and, beside its name,
// how it stands ("3 of 8", "1 late"). A dot on a tab says that something waits there. On a phone the place stands as one line over the page, and a press on it opens the whole list from the bottom.
// The page has one menu, the app's own: a second one beside it left no room for the person. Drawn after Bonsai's client and Attio's person (looked at on Mobbin on 2026-12-28).
import { Drawer, Popover } from 'antd';
import { createContext, useContext, useEffect, useLayoutEffect, useRef, useState, type ReactNode } from 'react';
import { createPortal } from 'react-dom';
import { Link, useLocation, useNavigationType, useSearchParams } from 'react-router';
import type { RecordRow } from '../lib/types';
import { placeStatesOf, type PlaceState, type PlaceStates, type RecordGroup } from '../modules/registry';
import { PlaceHelp } from '../modules/help/PlaceHelp';
import { Rows } from '../ui/Cards';
import { Icon } from '../ui/Icon';
import { Columns, Nothing, Panel } from '../ui/Page';
import { useSize } from '../ui/size';
import '../styles/places.css';

export interface PlacePart { key: string; label: ReactNode; children: ReactNode }
export interface Place extends RecordGroup { items: PlacePart[] }

/** A part that is a row at the end of its place and opens alone. */
const onRow = (p: Place, i: PlacePart) => p.items.length > 1 && (!p.show?.[i.key] || p.show[i.key] === 'own');
/** What stands on the page for an address: the place, and the part of it that is open alone. An old address names a part (?tab=chart-notes) or a part of a place (?sub=): both lead to the place that holds it now. */
export function placeAsked(places: Place[], tab: string | null, sub: string | null): { place: Place; alone: PlacePart | null; at: string | null } {
  const holds = (part: string | null) => places.find((p) => p.items.some((i) => i.key === part));
  const byName = places.find((p) => p.key === tab); const place = (sub && !byName?.items.some((i) => i.key === sub) ? holds(sub) : undefined) ?? byName ?? holds(tab) ?? places[0]!;
  const part = [sub, tab === place.key ? null : tab].find((k) => k && place.items.some((i) => i.key === k)) ?? null;
  const item = place.items.find((i) => i.key === part) ?? null;
  return { place, at: part, alone: item && onRow(place, item) ? item : null };
}
/** The address of a place, or of one part of it. The chosen case stays with the person from place to place; everything else of the old address belonged to the place it named. */
export const placeHref = (path: string, asked: URLSearchParams, place: Place, first: boolean, part?: string) => {
  const next = new URLSearchParams(); if (!first || part) next.set('tab', place.key); if (part) next.set('sub', part); const kept = asked.get('case'); if (kept) next.set('case', kept); return next.size ? `${path}?${next}` : path;
};

const Doing = createContext<HTMLElement | null>(null);
/** The buttons of the place that is open, beside its title: the main one last. A part of the place puts them there from wherever it stands. */
export function PlaceActions({ children }: { children: ReactNode }) { const slot = useContext(Doing); return slot ? createPortal(children, slot) : null; }
/** Whether this part stands in a place of a record: its title and its buttons are then drawn by the place. */
export const useInPlace = () => useContext(Doing) !== null;

const State = ({ s }: { s?: PlaceState }) => (s ? <em className={s.tone ? `is-${s.tone}` : undefined}>{s.words}</em> : null);

function List({ places, at, states, href, onGo, name }: { places: Place[]; at: Place | null; states: Record<string, PlaceState | undefined>; href: (p: Place) => string; onGo?: () => void; name: string }) {
  const groups = places.reduce<Array<{ title: string; places: Place[] }>>((all, p) => { const title = p.section ?? ''; const last = all.at(-1); if (last && last.title === title) last.places.push(p); else all.push({ title, places: [p] }); return all; }, []);
  return (
    <nav className="plc-list" aria-label={`Places of ${name}`}>
      {groups.map((g) => (
        <section key={g.title || 'first'}>
          {g.title && <h3>{g.title}</h3>}
          <ul>{g.places.map((p) => <li key={p.key}><Link to={href(p)} aria-current={p.key === at?.key ? 'page' : undefined} onClick={onGo}><Icon name={p.icon ?? 'file'} size={16} on={p.key === at?.key} /><span>{p.label}</span><State s={states[p.key]} /></Link></li>)}</ul>
        </section>
      ))}
    </nav>
  );
}

/** The places in one row. What does not fit stands behind "More" with all the others; the place that is open always has its tab. */
function Row({ places, at, states, href, name }: { places: Place[]; at: Place | null; states: Record<string, PlaceState | undefined>; href: (p: Place) => string; name: string }) {
  const [fit, setFit] = useState(7); const [open, setOpen] = useState(false); const line = useRef<HTMLElement>(null); const ruler = useRef<HTMLUListElement>(null);
  const now = at ? places.indexOf(at) : -1; const names = places.map((p) => p.key).join();
  useLayoutEffect(() => {
    const el = line.current; const all = ruler.current; if (!el || !all) return undefined;
    const measure = () => {
      const wide = [...all.children].map((li) => (li as HTMLElement).offsetWidth); const more = wide.pop() ?? 0; const room = el.clientWidth - more; const own = now >= 0 ? wide[now]! : 0;
      let n = 0; let sum = 0; while (n < wide.length && sum + wide[n]! <= room) { sum += wide[n]!; n += 1; }
      if (now >= n) while (n > 1 && sum + own > room) { n -= 1; sum -= wide[n]!; }
      setFit(n);
    };
    measure(); const watch = new ResizeObserver(measure); watch.observe(el); watch.observe(all); return () => watch.disconnect();
  }, [names, now]);
  const shown = [...places.slice(0, fit), ...(now >= fit && at ? [at] : [])]; const behind = places.filter((p) => !shown.includes(p)); const waits = (p: Place) => ['late', 'warn'].includes(states[p.key]?.tone ?? '');
  const tab = (p: Place) => <><span data-words={typeof p.label === 'string' ? p.label : undefined}>{p.label}</span>{waits(p) && <i title={states[p.key]!.words}><span className="ss-sr-only">, {states[p.key]!.words}</span></i>}</>;
  return (
    <nav className="plc-tabs" aria-label={`Places of ${name}`} ref={line}>
      <ul>
        {shown.map((p) => <li key={p.key}><Link to={href(p)} aria-current={p === at ? 'page' : undefined}>{tab(p)}</Link></li>)}
        {behind.length > 0 && <li><Popover trigger="click" placement="bottomRight" arrow={false} open={open} onOpenChange={setOpen} classNames={{ root: 'plc-all' }} content={<List places={places} at={at} states={states} name={name} href={href} onGo={() => setOpen(false)} />}><button type="button" aria-expanded={open}>More{behind.some(waits) && <i><span className="ss-sr-only">, something waits there</span></i>}<Icon name="down" size={12} /></button></Popover></li>}
      </ul>
      <ul ref={ruler} className="plc-ruler" aria-hidden inert>{places.map((p) => <li key={p.key}><button type="button" tabIndex={-1}>{tab(p)}</button></li>)}<li><button type="button" tabIndex={-1}>More<i /><Icon name="down" size={12} /></button></li></ul>
    </nav>
  );
}

export function Places({ object, record, places, shut, tab, sub, side, name }: { object: string; record: RecordRow; places: Place[]; /** The place that was asked for and that this person's role does not open. */ shut?: RecordGroup; tab: string | null; sub: string | null; /** What stands beside the first place. */ side?: ReactNode; /** Whose places they are. */ name: string }) {
  const useStates = placeStatesOf(object); const states: PlaceStates = useStates(record); const phone = ['phone', 'upright'].includes(useSize());
  const { pathname, key } = useLocation(); const [params] = useSearchParams(); const how = useNavigationType(); const [open, setOpen] = useState(false); const [slot, setSlot] = useState<HTMLElement | null>(null);
  // On a phone buttons that a sign says (a plus, a phone, dots) stand in the line of the place; one that needs its words has a line of its own.
  const [signs, setSigns] = useState(false);
  useLayoutEffect(() => { if (!slot) return undefined; const see = () => setSigns([...slot.querySelectorAll('.ant-btn')].every((b) => b.matches('.ant-btn-icon-only') || b.querySelector("[data-icon='plus'], [data-icon='phone']"))); see(); const watch = new MutationObserver(see); watch.observe(slot, { childList: true, subtree: true }); return () => watch.disconnect(); }, [slot]);
  const { place, alone, at } = placeAsked(places, tab, sub); const first = place === places[0] && !shut; const href = (p: Place, part?: string) => placeHref(pathname, params, p, p === places[0], part);
  const current = shut ? null : place;
  // Going from place to place: the new one begins at its top and a screen reader hears its name. Coming back leaves the page where it was.
  const title = useRef<HTMLHeadingElement>(null); const now = shut ? shut.key : `${place.key}|${alone?.key ?? ''}`; const shown = useRef(now); const top = useRef<HTMLDivElement>(null);
  useEffect(() => {
    if (shown.current === now) return; shown.current = now; if (how === 'POP') return;
    const el = top.current; if (el && el.getBoundingClientRect().top < 0) el.scrollIntoView({ block: 'start' }); title.current?.focus({ preventScroll: true });
  }, [now, how, key]);
  // A link to one part that stands on the place brings it into view while what stands over it still loads, until the person moves.
  useEffect(() => {
    if (!at || alone || shut) return undefined; const id = `part-${at}`; if (place.items[0]?.key === at) return undefined; const go = () => document.getElementById(id)?.scrollIntoView({ block: 'start' }); go();
    const watch = new ResizeObserver(go); if (top.current) watch.observe(top.current); const events = ['wheel', 'touchstart', 'keydown', 'pointerdown']; const stop = () => { watch.disconnect(); window.clearTimeout(timer); for (const e of events) window.removeEventListener(e, stop); };
    const timer = window.setTimeout(stop, 3000); for (const e of events) window.addEventListener(e, stop, { passive: true }); return stop;
  }, [at, alone, place, shut]);
  const rest = alone ? [] : place.items.filter((i) => onRow(place, i));
  const body = alone ? <Shown item={alone} as={place.show?.[alone.key] === 'own' ? 'bare' : 'card'} alone /> : place.items.filter((i) => !rest.includes(i)).map((i) => <Shown key={i.key} item={i} as={place.show?.[i.key] === 'card' ? 'card' : 'bare'} alone={place.items.length === 1} />);
  const list = <List places={places} at={current} states={states} name={name} href={(p) => href(p)} onGo={() => setOpen(false)} />; const where = places.indexOf(place) + 1; const seen = shut ?? place;
  return (
    <div className="plc" ref={top}>
      {phone
        ? <button type="button" className="plc-now" aria-haspopup="dialog" aria-expanded={open} onClick={() => setOpen(true)}><Icon name={seen.icon ?? 'file'} size={20} on /><strong>{seen.label}</strong>{!shut && <State s={states[place.key]} />}<span><small>{shut ? 'All places' : `${where} of ${places.length}`}</small><Icon name="down" size={12} /></span></button>
        : <Row places={places} at={current} states={states} name={name} href={(p) => href(p)} />}
      {phone && <Drawer placement="bottom" size="large" className="plc-sheet" title={name} open={open} onClose={() => setOpen(false)}>{list}</Drawer>}
      <Doing value={slot}>
        <div className={alone && !shut ? 'plc-main is-alone' : 'plc-main'}>
          <header className={first && !alone ? 'plc-head is-first' : 'plc-head'}>
            <h2 ref={title} tabIndex={-1}>{alone && !shut ? alone.label : seen.label}</h2>
            {!alone && !first && !shut && <PlaceHelp object={object} place={place.key} />}
            <div ref={setSlot} className={signs ? 'plc-do is-signs' : 'plc-do'} />
          </header>
          {shut ? <Panel><Nothing title="Your role does not open this place" action={<Link className="ant-btn ant-btn-default" to={href(places[0]!)}>Go to {places[0]!.label}</Link>}>An administrator can give you access to {String(shut.label).toLowerCase()}.</Nothing></Panel> : first && !alone && side ? <Columns side={side}>{body}</Columns> : <div className="plc-parts">{body}{rest.length > 0 && <Panel title={place.items.length > rest.length ? 'More here' : undefined}><Rows items={rest.map((i) => ({ key: i.key, title: i.label, to: href(place, i.key) }))} /></Panel>}</div>}
          {!shut && !body && !rest.length && <Nothing title="Nothing here" />}
        </div>
      </Doing>
    </div>
  );
}
function Shown({ item, as, alone }: { item: PlacePart; as: 'bare' | 'card'; alone?: boolean }) {
  return <div id={`part-${item.key}`} className="plc-part">{as === 'card' ? <Panel title={alone ? undefined : item.label}>{item.children}</Panel> : item.children}</div>;
}
