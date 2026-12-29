// A record with many parts (a person): its places in a list at the left, each with its sign and, beside its name, how it stands ("3 of 8", "1 late"). One press goes from any place to any
// other, and the list never leaves while a place is open. On a phone the place stands as one line over the page, and a press on it opens the whole list from the bottom.
// Drawn after the topics of the comprehensive assessment (modules/clinical/interview/Interview.tsx) and, for the counts beside the names, a contact in Zoho CRM.
import { Drawer } from 'antd';
import { createContext, useContext, useEffect, useLayoutEffect, useRef, useState, type ReactNode } from 'react';
import { createPortal } from 'react-dom';
import { Link, useLocation, useNavigationType, useSearchParams } from 'react-router';
import type { RecordRow } from '../lib/types';
import { placeStatesOf, type PlaceState, type PlaceStates, type RecordGroup, type RecordTop } from '../modules/registry';
import { PlaceHelp } from '../modules/help/PlaceHelp';
import { Quiet, Rows, Tiles } from '../ui/Cards';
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

/** What the button on a phone is called that opens all places of a record, and the list that it opens. Said here and nowhere else. */
export const MENU = 'Action menu';

const OpenPlaces = createContext<() => void>(() => undefined);
/** Opens the list of all places, for a line on a phone that leads to several of them. */
export const useOpenPlaces = () => useContext(OpenPlaces);

/** What other parts of the app add beside the first place of a record with a line of its own (`side` of its extras). The first place draws it under its own facts. */
const Beside = createContext<ReactNode>(null);
export const useBeside = () => useContext(Beside);

/** The parts of the place that is open, for a place whose first part leads to the others itself (`leads` in its layout). */
export interface PartLink { key: string; label: ReactNode; to: string }
const Parts = createContext<PartLink[]>([]);
export const useParts = () => useContext(Parts);

/** A list that goes on under the edge of its sheet shows half of a row there, so that nobody takes the edge for its end. */
function HalfRow({ children }: { children: ReactNode }) {
  const el = useRef<HTMLDivElement>(null);
  useLayoutEffect(() => {
    const body = el.current?.closest<HTMLElement>('.ant-drawer-body'); const sheet = body?.closest<HTMLElement>('.ant-drawer-content-wrapper'); if (!body || !sheet || !el.current) return;
    if (body.scrollHeight <= body.clientHeight + 8) return; const edge = body.getBoundingClientRect().top + body.clientHeight; const middles = [...el.current.querySelectorAll('li')].map((li) => { const r = li.getBoundingClientRect(); return r.top + r.height / 2; }).filter((m) => m <= edge);
    const last = middles.at(-1); if (last) sheet.style.height = `${sheet.offsetHeight - Math.round(edge - last)}px`;
  }, []);
  return <div ref={el}>{children}</div>;
}

const State = ({ s }: { s?: PlaceState }) => (s ? <em className={s.tone ? `is-${s.tone}` : undefined}>{s.words}</em> : null);

function List({ places, at, states, href, onGo, name }: { places: Place[]; at: Place | null; states: Record<string, PlaceState | undefined>; href: (p: Place) => string; onGo?: () => void; name: string }) {
  /* On a quiet page only what is late has a word beside its name. */ const quiet = useContext(Quiet);
  const groups = places.filter((p) => !p.under).reduce<Array<{ title: string; places: Place[] }>>((all, p) => { const title = p.section ?? ''; const last = all.at(-1); if (last && last.title === title) last.places.push(p); else all.push({ title, places: [p] }); return all; }, []);
  return (
    <nav className="plc-list" aria-label={`Places of ${name}`}>
      {groups.map((g) => (
        <section key={g.title || 'first'}>
          {g.title && <h3>{g.title}</h3>}
          <ul>{g.places.map((p) => <li key={p.key}><Link to={href(p)} aria-current={p.key === (at?.under ?? at?.key) ? 'page' : undefined} onClick={onGo}><Icon name={p.icon ?? 'file'} size={16} on={p.key === (at?.under ?? at?.key)} /><span>{p.label}</span><State s={quiet && states[p.key]?.tone !== 'late' ? undefined : states[p.key]} /></Link></li>)}</ul>
        </section>
      ))}
    </nav>
  );
}

/** The list of places at the left. */
function Side({ phone, now, children }: { phone: boolean; now: string; children: ReactNode }) {
  // It is as high as the window has room for under the head, so the last places are within reach before the page moves; the open one is always in sight.
  const aside = useRef<HTMLElement>(null);
  useLayoutEffect(() => {
    const el = aside.current; if (!el || phone) return undefined;
    const fit = () => { el.style.setProperty('--plc-room', `${Math.max(240, Math.round(window.innerHeight - Math.max(el.getBoundingClientRect().top, 0) - 16))}px`); el.classList.toggle('is-more', el.scrollHeight - el.scrollTop - el.clientHeight > 8); el.classList.toggle('is-less', el.scrollTop > 8); };
    const see = () => { const on = el.querySelector<HTMLElement>('[aria-current]'); if (!on) return; const top = on.getBoundingClientRect().top - el.getBoundingClientRect().top + el.scrollTop; if (top < el.scrollTop + 48 || top + on.offsetHeight > el.scrollTop + el.clientHeight - 48) el.scrollTop = Math.max(0, top - el.clientHeight / 2); };
    fit(); see(); fit(); const watch = new ResizeObserver(() => fit()); watch.observe(document.body); if (el.firstElementChild) watch.observe(el.firstElementChild);
    window.addEventListener('scroll', fit, { passive: true }); window.addEventListener('resize', fit); el.addEventListener('scroll', fit, { passive: true });
    return () => { watch.disconnect(); window.removeEventListener('scroll', fit); window.removeEventListener('resize', fit); el.removeEventListener('scroll', fit); };
  }, [phone, now]);
  return <aside className="plc-side" ref={aside}>{children}</aside>;
}

/** A page of one thing about a person (a note, an assessment, a care plan) in the frame of that person: the same places at the left, the same line on top, and the thing beside them.
 *  So every place stays one press away, and a phone has the same button for them. */
export function PlacesAround({ object, record, places, at, name, top, banner, children }: { object: string; record: RecordRow | undefined; places: RecordGroup[]; /** The place that this page belongs to. */ at: string; name: string; top: (at: Pick<RecordTop, 'sheet' | 'onSheet'>) => ReactNode; banner?: ReactNode; children: ReactNode }) {
  const phone = ['phone', 'upright'].includes(useSize()); const [sheet, setSheet] = useState<'list' | 'who' | null>(null); const all = places as Place[]; const here = all.find((p) => p.key === at) ?? null; const ask = useSearchParams()[0].get('case');
  const href = (p: Place) => `/o/${object}/${record?.id ?? ''}${p === all[0] ? (ask ? `?case=${ask}` : '') : `?tab=${p.key}${ask ? `&case=${ask}` : ''}`}`;
  const list = record ? <States object={object} record={record}>{(states) => <List places={all} at={here} states={states} name={name} href={href} onGo={() => setSheet(null)} />}</States> : null;
  return (
    <Quiet value>
      <div className="plc is-one">
        {!phone && banner && <div className="plc-warn">{banner}</div>}
        {!phone && <div className="plc-panel">{top({ sheet, onSheet: setSheet })}<Side phone={phone} now={at}>{list}</Side></div>}
        <div className="plc-page">
          {phone && top({ sheet, onSheet: setSheet })}
          {phone && banner && <div className="plc-warn">{banner}</div>}
          <div className="plc-main">{children}</div>
        </div>
        {phone && <Drawer placement="bottom" size="large" className="plc-sheet" title={MENU} open={sheet === 'list'} onClose={() => setSheet(null)}><HalfRow>{list}</HalfRow></Drawer>}
      </div>
    </Quiet>
  );
}
function States({ object, record, children }: { object: string; record: RecordRow; children: (states: PlaceStates) => ReactNode }) { const useStates = placeStatesOf(object); return children(useStates(record)); }

export function Places({ object, record, places, shut, tab, sub, side, name, top: ownTop, banner }: { /** The record's own first line, over every place (a person). */ top?: (at: Omit<RecordTop, 'back' | 'menu' | 'extra'>) => ReactNode; /** What stands under it: warnings. */ banner?: ReactNode; object: string; record: RecordRow; places: Place[]; /** The place that was asked for and that this person's role does not open. */ shut?: RecordGroup; tab: string | null; sub: string | null; /** What stands beside the first place. */ side?: ReactNode; /** Whose places they are. */ name: string }) {
  const useStates = placeStatesOf(object); const states: PlaceStates = useStates(record); const phone = ['phone', 'upright'].includes(useSize());
  const { pathname, key } = useLocation(); const [params] = useSearchParams(); const how = useNavigationType(); const [sheet, setSheet] = useState<'list' | 'who' | null>(null); const open = sheet === 'list'; const setOpen = (on: boolean) => setSheet(on ? 'list' : null); const [slot, setSlot] = useState<HTMLElement | null>(null);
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
  const small = useSize() === 'phone'; const label = alone && !shut ? alone.label : seen.label; const line = { place: label, first: first && !alone, sheet, onSheet: setSheet, slot };
  const whole = <button type="button" className="plc-now" aria-haspopup="dialog" aria-expanded={open} onClick={() => setOpen(true)}>{!ownTop && <Icon name={seen.icon ?? 'file'} size={20} />}<strong>{seen.label}</strong>{!shut && !ownTop && <State s={states[place.key]} />}<span>{!ownTop && <small>{shut ? 'All places' : `${where} of ${places.length}`}</small>}<Icon name="down" size={12} /></span></button>;
  const main = (
    <Parts value={rest.map((i) => ({ key: i.key, label: i.label, to: href(place, i.key) }))}><Doing value={slot}>
      <div className={alone && !shut ? 'plc-main is-alone' : 'plc-main'}>
        <header className={first && !alone && !(ownTop && small) ? 'plc-head is-first' : 'plc-head'}>
          <h2 ref={title} tabIndex={-1}>{ownTop && small ? <button type="button" className="plc-title" aria-haspopup="dialog" aria-expanded={open} onClick={() => setOpen(true)}>{label}<span><Icon name="down" size={12} /></span></button> : label}</h2>
          {!alone && !first && !shut && !ownTop && <PlaceHelp object={object} place={place.key} />}
          <div ref={setSlot} className={signs && !ownTop ? 'plc-do is-signs' : 'plc-do'} />
        </header>
        {shut ? <Panel><Nothing title="Your role does not open this place" action={<Link className="ant-btn ant-btn-default" to={href(places[0]!)}>Go to {places[0]!.label}</Link>}>An administrator can give you access to {String(shut.label).toLowerCase()}.</Nothing></Panel> : first && !alone && side && !ownTop ? <Columns side={side}>{body}</Columns> : <div className="plc-parts">{body}{rest.length === 1 && place.items.length > 1 && !place.leads ? <Link className="plc-more" to={href(place, rest[0]!.key)}>{rest[0]!.label}</Link> : rest.length > 0 && !place.leads && <Panel title={place.items.length > rest.length ? 'More here' : undefined}>{((list) => (place.key === 'health' ? <Tiles items={list} /> : <Rows items={list} />))(rest.map((i) => ({ key: i.key, title: i.label, to: href(place, i.key) })))}</Panel>}</div>}
        {!shut && !body && !rest.length && <Nothing title="Nothing here" />}
      </div>
    </Doing></Parts>
  );
  const drawer = phone && <Drawer placement="bottom" size="large" className="plc-sheet" title={ownTop && small ? MENU : name} open={open} onClose={() => setOpen(false)}>
    <HalfRow>{list}</HalfRow>
    {ownTop && small && !shut && <PlaceHelp object={object} place={place.key} row />}
  </Drawer>;
  // With a first line of its own (a person): who it is and the places at the left, the open place beside them, and what must not be missed over both (docs/design-rules.md, section 15).
  if (ownTop) return (
    <Quiet value><OpenPlaces value={() => setOpen(true)}><Beside value={side}>
      <div className="plc is-one" ref={top}>
        {!phone && banner && <div className="plc-warn">{banner}</div>}
        {!phone && <div className="plc-panel">{ownTop(line)}<Side phone={phone} now={now}>{list}</Side></div>}
        <div className="plc-page">
          {phone && ownTop(line)}
          {phone && !small && whole}
          {phone && banner && <div className="plc-warn">{banner}</div>}
          {main}
        </div>
        {drawer}
      </div>
    </Beside></OpenPlaces></Quiet>
  );
  return (
    <div className="plc" ref={top}>
      {phone ? <div className="plc-line">{whole}{first && !alone && <PlaceHelp object={object} place={place.key} />}</div> : <Side phone={phone} now={now}>{list}</Side>}
      {drawer}
      {main}
    </div>
  );
}
function Shown({ item, as, alone }: { item: PlacePart; as: 'bare' | 'card'; alone?: boolean }) {
  return <div id={`part-${item.key}`} className="plc-part">{as === 'card' ? <Panel title={alone ? undefined : item.label}>{item.children}</Panel> : item.children}</div>;
}
