/* The page frame every signed-in screen stands in: the menu on the left, the bar on top, the page. The title starts at the same
   place on every screen (styles/design.css, "The page frame"). A tablet held upright gets a rail of icons, a phone a bar at the
   bottom with everything else under More. The agency app and the console both use it. */
import { useSize } from './size';
import { Drawer, Dropdown } from 'antd';
import { createContext, useContext, useEffect, useLayoutEffect, useMemo, useRef, useState, type MouseEvent, type ReactNode } from 'react';
import { createPortal } from 'react-dom';
import { Go } from './Go';
import { Link, useLocation, useNavigate } from 'react-router';
import { useScrollPlace } from '../lib/scroll';
import { forget, levelUp, nameFor, visit, type Crumb } from '../lib/trail';
import { Notices, RestButton, useRest } from './Notices';
import { Icon, type IconName } from './Icon';
import '../styles/frame.css';

export interface MenuPage { key: string; label: string; path: string; more?: boolean; own?: boolean }
export interface MenuArea { key: string; label: string; icon: IconName; path: string; pages: MenuPage[]; /** New things waiting, in coral. Never a total. */ fresh?: number }
export interface Menu {
  label: string; areas: MenuArea[]; area?: string; page?: string;
  /** Another menu inside the same frame (Admin, Settings): the way back, and a search over its pages. */
  back?: { label: string; to: string }; find?: ReactNode; empty?: ReactNode;
  /** Under the areas: what this person keeps at hand. */ kept?: (onGo?: () => void) => ReactNode;
  /** Admin's groups: headings that open and close, not pages of their own. */
  groups?: boolean;
  /** The places that stand in front for this person, in their order. The others stand under More. Without it, all of them. */
  front?: string[];
  /** The star beside a page in the list of all pages: pressed, the page stands in the menu. */ pin?: (page: { path: string; label: string }) => ReactNode;
}

/* What a page puts in the top bar: the way back and, on a member's records, who it is about once the head has scrolled away. */
/** Where the way back is drawn. A page outside the app's frame that has one gives its own place. */
export const BarSlot = createContext<HTMLElement | null>(null);
/** The area and the page of the menu that hold the page on screen: the first steps of the way to it. */
const KeptSlot = createContext<HTMLElement | null>(null);
/** Where a page's actions stand in the top bar while it has room for them (`el`), and the bar's width, by which a page that did not fit tries again. */
/** On a phone the bar itself names a list: its view with the arrow, and the one way to add (Jira Cloud's work list). A page puts both here; the area's own word then steps back. */
export const NameSlot = createContext<HTMLElement | null>(null);
/** On a phone, a page about one person puts its line here (back, face, name) and, beside the shell's own tools, the ways to reach them. */
export const PersonSlot = createContext<{ line: HTMLElement | null; reach: HTMLElement | null }>({ line: null, reach: null });
/** `phone` is the same place on a phone, where the bar holds no more than the one action a page keeps within reach while the person writes. */
export const ActsSlot = createContext<{ el: HTMLElement | null; width: number; phone?: HTMLElement | null }>({ el: null, width: 0 });
/** Who or what the page is about, in one line under the top bar, once the head of the page has scrolled away. It stands in the head and watches its own place. */
export function Kept({ children, auto }: { children: ReactNode; /** The page's own name, shown only when the page keeps no line of its own. */ auto?: boolean }) {
  const slot = useContext(KeptSlot); const place = useRef<HTMLSpanElement>(null); const [gone, setGone] = useState(false);
  useEffect(() => {
    const head = place.current?.closest('header') ?? place.current; if (!head) return undefined;
    const watch = new IntersectionObserver(([e]) => { if (e) setGone(!e.isIntersecting && e.boundingClientRect.bottom < window.innerHeight / 2); }, { rootMargin: '-60px 0px 0px 0px' });
    watch.observe(head); return () => watch.disconnect();
  }, []);
  return <><span ref={place} hidden />{gone && slot && createPortal(<div className={auto ? 'fr-kept is-auto' : 'fr-kept'}><div className="fr-kept-line">{children}</div></div>, slot)}</>;
}
const Above = createContext<Crumb[]>([]);
/** The way back, shown in the top bar so that the title keeps its place: an arrow to the page this one belongs to (`to`), and the levels over it. The arrow and the last of the
 *  levels are always the same page (lib/trail.ts), so nobody has to guess where it leads. `above` are levels of the record's own between the list and `to`; `onBack` is a step inside the page. */
export function Back({ to, label, onBack, above: own }: { to?: string; label: string; onBack?: () => void; above?: Crumb[] }) {
  const slot = useContext(BarSlot); const menu = useContext(Above); const { pathname } = useLocation(); const { up, go } = useUp({ to: to ?? '/', label });
  if (!slot) return null;
  if (!to || onBack) return createPortal(<button type="button" className="fr-back" onClick={onBack}><Icon name="back" /><span>{label}</span></button>, slot);
  // The menu's own levels stand before a page that belongs to one of them; a record's chain begins at its own list.
  const chain = up.queue ? [up] : own ? [...own, { to, label }] : [...menu.filter((s) => s.to !== pathname && s.to !== to && s.label !== label && !isRecord(to)), { to, label }];
  const steps = chain.map(called); const last = steps.at(-1)!;
  return createPortal(
    <>
      <Link to={up.to} className="fr-back is-bare" onClick={go} aria-label={`Back to ${last.label}`} title={`Back to ${last.label}`}><Icon name="back" /><span>{last.label}</span></Link>
      <nav aria-label="Breadcrumb" className="fr-crumbs"><ol>{steps.map((s, i) => <li key={`${s.to}${s.label}`}><Go to={i === steps.length - 1 ? up.to : s.to} onClick={i === steps.length - 1 ? go : undefined}>{s.label}</Go></li>)}</ol></nav>
    </>, slot);
}
const called = (c: Crumb): Crumb => ({ ...c, label: (/^\/o\/member\/[^/?]+$/.test(c.to) && nameFor(c.to)) || c.label });
/** The step up from this page. It goes to that page where it stands in the browser's history, so that a list is as it was left. Where it does not stand there, it takes this page's place. */
function useUp(parent: Crumb) {
  const { pathname } = useLocation(); const navigate = useNavigate(); const up = levelUp(pathname, parent);
  const go = (e: MouseEvent) => { if (e.metaKey || e.ctrlKey || e.shiftKey || e.button !== 0) return; e.preventDefault(); void (up.back ? navigate(-up.back) : navigate(up.to, { replace: true })); };
  return { up, go };
}
/** The same step as a sign alone, for a page that draws its own first line on a phone. */
export function BackSign({ to, label }: Crumb) { const { up, go } = useUp({ to, label }); const word = `Back to ${called(up).label}`; return <Link to={up.to} onClick={go} aria-label={word} title={word}><Icon name="back" size={20} /></Link>; }
/** Whether an address is one record's page: what stands over it is named by the record, not by the menu. */
const isRecord = (to: string) => /^\/o\/[^/]+\/[^/?]+/.test(to);

const shown = (area: MenuArea) => area.pages.filter((p) => !p.own);

/** Whether the menu stands as a rail of icons here (chosen, or on a tablet held upright): its pages then open beside it. The styles say so (`--fr-fly` in frame.css), so one rule decides both. */
const flies = (el: HTMLElement) => getComputedStyle(el).getPropertyValue('--fr-fly').trim() === '1';
/** The pages of one area beside the rail. */
function Fly({ area, page, open, onOpen, onGo, children }: { area: MenuArea; page?: string; open: boolean; onOpen: (open: boolean) => void; onGo?: () => void; children: ReactNode }) {
  return <Dropdown open={open} onOpenChange={(o) => { if (!o) onOpen(false); }} trigger={['click']} placement="bottomLeft" menu={{ selectedKeys: page ? [page] : [], onClick: () => { onOpen(false); onGo?.(); }, items: shown(area).map((p) => ({ key: p.key, label: <Go to={p.path}>{p.label}</Go> })) }}>{children}</Dropdown>;
}

/** A place in the menu: one line that opens it. Its pages stand as tabs over the page (PlaceTabs), never as a list in the menu, so the menu stays as short as the person's work.
 *  In a menu with a way back (Settings) the lines are its pages. */
function AreaItem({ area, here, page, onGo }: { area: MenuArea; here: boolean; page?: string; onGo?: () => void }) {
  return (
    <li>
      <Go to={area.path} title={area.label} className={`fr-area${here ? ' is-here' : ''}`} aria-current={here ? (!page || area.pages.some((p) => p.key === page && p.own) || area.pages.length < 2 ? 'page' : 'location') : undefined} onClick={onGo}>
        <Icon name={area.icon} size={20} on={here} /><span>{area.label}</span>{area.fresh ? <em aria-label={`${area.fresh} new`}>{area.fresh}</em> : null}
      </Go>
    </li>
  );
}

function GroupItem({ area, here, page, all, onGo }: { area: MenuArea; here: boolean; page?: string; all: boolean; onGo?: () => void }) {
  const [open, setOpen] = useState(here); const [fly, setFly] = useState(false);
  useEffect(() => { if (here) setOpen(true); }, [here]);
  const showing = open || all;
  return (
    <li>
      <Fly area={area} page={page} open={fly} onOpen={setFly} onGo={onGo}><button type="button" className={`fr-area fr-group${here ? ' is-here' : ''}`} title={area.label} aria-expanded={showing || fly} onClick={(e) => { if (flies(e.currentTarget)) setFly(!fly); else setOpen(!open); }}><Icon name={area.icon} size={20} on={here} /><span>{area.label}</span><Icon name={showing ? 'up' : 'down'} size={12} className="fr-caret" /></button></Fly>
      {showing && <ul className="fr-pages">{area.pages.map((p) => <li key={p.key}><Go to={p.path} aria-current={p.key === page ? 'page' : undefined} onClick={onGo}>{p.label}</Go></li>)}</ul>}
    </li>
  );
}

/** Every page this person may open, by place, each with its star (Bonsai's More). On a desktop it opens beside the menu; on a phone it is the list behind "All pages",
 *  with a search on top and each place folded except the one the person is in (Shopify's menu). */
function AllPages({ menu, fold = false, onGo }: { menu: Menu; fold?: boolean; onGo?: () => void }) {
  const [find, setFind] = useState(''); const [open, setOpen] = useState<Record<string, boolean>>({}); const words = find.trim().toLowerCase();
  const has = (label: string, place: string) => !words || `${label} ${place}`.toLowerCase().includes(words);
  // A place with one page is that page: it opens with one press and needs no heading over it. Those stand together, first.
  const single = menu.areas.filter((a) => !shown(a).length && has(a.label, ''));
  const groups = menu.areas.filter((a) => shown(a).length > 0).map((a) => ({ area: a, pages: a.pages.map((p) => ({ ...p, label: p.own ? a.label : p.label })).filter((p) => has(p.label, a.label)) })).filter((g) => g.pages.length);
  const star = (path: string, label: string) => menu.pin?.({ path, label });
  return (
    <div className={fold ? 'fr-all is-fold' : 'fr-all'}>
      <label className="fr-all-find"><Icon name="search" /><input type="search" value={find} onChange={(e) => setFind(e.target.value)} placeholder="Search pages" aria-label="Search pages" /></label>
      <div className="fr-all-groups">
        {single.length > 0 && (
          <section>
            <ul>{single.map((a) => <li key={a.key}><Go to={a.path} aria-current={a.key === menu.area ? 'page' : undefined} onClick={onGo}>{fold && <Icon name={a.icon} size={20} on={a.key === menu.area} />}<span>{a.label}</span></Go>{star(a.path, a.label)}</li>)}</ul>
          </section>
        )}
        {groups.map(({ area, pages }) => {
          const here = area.key === menu.area; const showing = !fold || Boolean(words) || (open[area.key] ?? here);
          return (
            <section key={area.key}>
              {fold ? <h3><button type="button" aria-expanded={showing} onClick={() => setOpen({ ...open, [area.key]: !showing })}><Icon name={area.icon} size={20} on={here} /><span>{area.label}</span><Icon name={showing ? 'up' : 'down'} size={12} /></button></h3> : <h3>{area.label}</h3>}
              {showing && <ul className="fr-all-in">{pages.map((p) => <li key={p.key}><Go to={p.path} aria-current={here && p.key === menu.page ? 'page' : undefined} onClick={onGo}><span>{p.label}</span></Go>{star(p.path, p.label)}</li>)}</ul>}
            </section>
          );
        })}
        {words && !groups.length && !single.length && <p className="fr-none" role="status">No pages match “{find.trim()}”.</p>}
      </div>
    </div>
  );
}

function MenuList({ menu, all = false, onGo }: { menu: Menu; all?: boolean; onGo?: () => void }) {
  // The places of this person's work stand in front. Every other page they may open stands behind More, and the place they are in shows in the menu while they are there.
  const front = menu.front ? menu.areas.filter((a) => menu.front!.includes(a.key)).sort((a, b) => menu.front!.indexOf(a.key) - menu.front!.indexOf(b.key)) : menu.areas; const rest = menu.areas.filter((a) => !front.includes(a));
  const away = rest.find((a) => a.key === menu.area); const { pathname } = useLocation();
  const [more, setMore] = useState(false); const panel = useRef<HTMLDivElement>(null); const button = useRef<HTMLButtonElement>(null);
  const shut = () => { setMore(false); button.current?.focus(); };
  useEffect(() => { setMore(false); }, [pathname]);
  // The page a person is on is always seen whole in the menu, also when it stands far down.
  const list = useRef<HTMLUListElement>(null); useEffect(() => { const at = window.setTimeout(() => list.current?.querySelector('[aria-current="page"]')?.scrollIntoView({ block: 'nearest' }), 0); return () => window.clearTimeout(at); }, [menu.area, menu.page, menu.label, pathname]);
  useEffect(() => {
    if (!more) return undefined;
    const out = (e: Event) => { const at = e.target as Node; if (!panel.current?.contains(at) && !button.current?.contains(at)) setMore(false); };
    const key = (e: KeyboardEvent) => { if (e.key === 'Escape') shut(); };
    document.addEventListener('pointerdown', out); document.addEventListener('keydown', key); panel.current?.querySelector<HTMLElement>('input')?.focus();
    return () => { document.removeEventListener('pointerdown', out); document.removeEventListener('keydown', key); };
  }, [more]);
  const item = (a: MenuArea) => (menu.groups && a.pages.length ? <GroupItem key={a.key} area={a} here={a.key === menu.area} page={menu.page} all={all} onGo={onGo} /> : <AreaItem key={a.key} area={a} here={a.key === menu.area} page={menu.page} onGo={onGo} />);
  if (all && menu.front) return <AllPages menu={menu} fold onGo={onGo} />;
  return (
    <>
      {menu.back && <Go to={menu.back.to} title={menu.back.label} className="fr-area fr-return" onClick={onGo}><Icon name="back" size={20} /><span>{menu.back.label}</span></Go>}
      {menu.find}
      <ul className="fr-areas" ref={list}>
        {front.map(item)}
        {away && item(away)}
        {menu.front && <li><button ref={button} type="button" className={`fr-area fr-rest${more ? ' is-open' : ''}`} title="More" aria-haspopup="dialog" aria-expanded={more} onClick={() => setMore(!more)}><Icon name="more" size={20} /><span>More</span></button></li>}
      </ul>
      {more && createPortal(<div ref={panel} className="fr-all-panel" role="dialog" aria-label="All pages"><AllPages menu={menu} onGo={shut} /></div>, document.querySelector('.fr') ?? document.body)}
      {menu.empty}
      {menu.kept?.(onGo)}
    </>
  );
}

/** The pages of a place, as one row of tabs over the page. Those used less than daily stand under More at its end. A record has its way back instead, so the row is not shown there (frame.css). */
function PlaceTabs({ menu }: { menu: Menu }) {
  const area = menu.back || menu.groups ? undefined : menu.areas.find((a) => a.key === menu.area);
  // A row that is wider than the screen is never cut: the pages that do not fit join the others under More. The page the person is on always stands in the row.
  const list = useRef<HTMLUListElement>(null); const wide = useRef<Record<string, number>>({}); const [fit, setFit] = useState(99);
  const usual = area?.pages.filter((p) => !p.more || p.key === menu.page) ?? []; const names = usual.map((p) => p.key).join();
  const always = (area?.pages.length ?? 0) > usual.length; // Some pages always stand under More, so its own width counts.
  useLayoutEffect(() => {
    const ul = list.current; if (!ul) return;
    const measure = () => {
      for (const li of ul.querySelectorAll<HTMLElement>('li[data-tab]')) wide.current[li.dataset.tab!] = li.offsetWidth;
      const gap = parseFloat(getComputedStyle(ul).columnGap) || 0; const more = ul.querySelector<HTMLElement>('li[data-more]')?.offsetWidth ?? 88;
      const known = names.split(',').filter((k) => wide.current[k] !== undefined); const room = ul.clientWidth; const here = menu.page;
      const sum = (keys: string[]) => keys.reduce((n, k) => n + wide.current[k]! + gap, 0);
      // The page the person is on takes the last place of a row it would not stand in, with its own width.
      const row = (n: number) => { const keys = known.slice(0, n); return here && known.includes(here) && !keys.includes(here) ? [...keys.slice(0, -1), here] : keys; };
      if (sum(known) + (always ? more : -gap) > room) { let n = known.length; while (n > 1 && sum(row(n)) + more > room) n -= 1; setFit(n); } else setFit(99);
    };
    measure(); const watch = new ResizeObserver(measure); watch.observe(ul); return () => watch.disconnect();
  }, [names, menu.page, always]);
  if (!area || area.pages.length < 2) return null;
  const front = usual.slice(0, fit); const here = usual.find((p) => p.key === menu.page);
  const daily = here && !front.includes(here) ? [...front.slice(0, -1), here] : front;
  const rest = area.pages.filter((p) => !daily.includes(p));
  return (
    <nav className="fr-tabs" aria-label={`${area.label}, pages`}>
      <ul ref={list}>
        {daily.map((p) => <li key={p.key} data-tab={p.key}><Go to={p.path} aria-current={p.key === menu.page ? 'page' : undefined}>{p.own ? area.label : p.label}</Go></li>)}
        {rest.length > 0 && <li data-more><Dropdown trigger={['click']} menu={{ items: rest.map((p) => ({ key: p.key, label: <Go to={p.path}>{p.label}</Go> })) }}><button type="button">More<Icon name="down" size={12} /></button></Dropdown></li>}
      </ul>
    </nav>
  );
}

/** On a phone there is no menu beside the page, so the top bar names the place. */
function Whereabouts({ menu }: { menu: Menu }) {
  const area = menu.areas.find((a) => a.key === menu.area);
  if (!area) return null;
  // The pages of Settings carry their own name right under the bar, so the bar says where they belong.
  if (menu.label === 'Settings') return <span className="fr-where"><span>Settings</span></span>;
  return <span className={`fr-where${area.label.length > 18 ? ' is-long' : ''}`}><span>{area.label}</span></span>;
}

export interface FrameProps { /** On a phone, where the menu is away: whose app this is, in one line above the page. */ strip?: string;
  menu: Menu;
  brand: { to: string; label: string; /** Whose workspace this is, in words: the head of the menu card on a phone. */ name?: string; full: ReactNode; mark: ReactNode; /** Under the logo: whose workspace this is, or a way to change it. */ place?: ReactNode };
  search?: ReactNode; tools: ReactNode; create?: ReactNode;
  /** The foot of the menu: help, setup and the person's own account, by name. */
  foot?: (onGo?: () => void) => ReactNode;
  /** The bar at the bottom of a phone: up to four areas, the same in Admin and Settings, then More. */
  phone?: MenuArea[]; phoneMore?: ReactNode;
  mainId: string; /** This page has a list of its own places (a person's record): the menu stands as its rail of icons beside it, so one list is read and not two. The button in the bar brings the whole menu back and is remembered for such pages. */ rest?: boolean; beside?: ReactNode; /** Work that goes on over several pages, under the top bar. */ going?: ReactNode; children: ReactNode; className?: string;
}

/** Everything that can stand above a page, as one line: the passing notices and the lines that stay while work goes on. The others wait behind "and 2 more". */
function OneLine({ going }: { going: ReactNode }) {
  const box = useRef<HTMLDivElement>(null);
  const more = useRest(box);
  return <div ref={box} className={more.open ? 'fr-above is-open' : 'fr-above'}><Notices /><div className="fr-going">{going}</div>{more.lead?.isConnected ? createPortal(<RestButton rest={more.rest} open={more.open} toggle={more.toggle} />, more.lead) : null}</div>;
}

export function Frame({ menu, brand, search, tools, create, foot, phone: bottom = [], phoneMore, mainId, rest, beside, going, children, className, strip }: FrameProps) {
  const { pathname, search: asked, key: entry } = useLocation();
  const at = menu.areas.find((a) => a.key === menu.area);
  useEffect(() => { visit(pathname, asked); }, [pathname, asked, entry]); useEffect(() => forget, []); useScrollPlace();
  const above = menu.back ? [{ to: menu.areas[0]?.path ?? menu.back.to, label: menu.label }] : at ? [{ to: at.path, label: at.label }, ...at.pages.filter((p) => p.key === menu.page && !p.own).map((p) => ({ to: p.path, label: p.label }))] : [];
  const [slot, setSlot] = useState<HTMLElement | null>(null); const [keptSlot, setKeptSlot] = useState<HTMLElement | null>(null); const [actsSlot, setActsSlot] = useState<HTMLElement | null>(null); const [nameSlot, setNameSlot] = useState<HTMLElement | null>(null); const [lineSlot, setLineSlot] = useState<HTMLElement | null>(null); const [reachSlot, setReachSlot] = useState<HTMLElement | null>(null);
  // A page's actions stand in the bar while the bar is wide: a desktop, with the menu and the assistant as they are. Narrower, they stand in the page.
  const bar = useRef<HTMLElement>(null); const [wide, setWide] = useState(0);
  // A list's name stands in the bar on a phone only: by the screen, as the styles ask, not by the bar, which is as narrow on a small tablet with its rail.
  const phoneWide = useSize() === 'phone';
  useEffect(() => { const el = bar.current; if (!el) return undefined; const see = () => setWide(Math.round(el.clientWidth / 40) * 40); see(); const watch = new ResizeObserver(see); watch.observe(el); return () => watch.disconnect(); }, []);
  const acts = useMemo(() => ({ el: wide >= 880 ? actsSlot : null, width: wide, phone: phoneWide ? actsSlot : null }), [wide, actsSlot, phoneWide]);
  const person = useMemo(() => ({ line: phoneWide ? lineSlot : null, reach: phoneWide ? reachSlot : null }), [lineSlot, reachSlot, phoneWide]);
  // Two answers are kept: one for every page, one for the pages that have a list of their own.
  const kept = rest ? 'supportsync.nav.record' : 'supportsync.nav'; const [folds, setFolds] = useState<Record<string, boolean>>(() => ({ 'supportsync.nav': localStorage.getItem('supportsync.nav') === 'collapsed', 'supportsync.nav.record': localStorage.getItem('supportsync.nav.record') !== 'open' })); const rail = Boolean(folds[kept]);
  const [more, setMore] = useState(false); const [all, setAll] = useState(false); const [looking, setLooking] = useState(false);
  useEffect(() => { setMore(false); setAll(false); setLooking(false); }, [pathname]);
  // Admin has groups named like areas (Tasks, Billing), so the phone bar marks an area only in the main menu.
  const here = menu.back ? undefined : menu.area;
  const flip = () => { setFolds({ ...folds, [kept]: !rail }); localStorage.setItem(kept, rail ? 'open' : 'collapsed'); };
  return (
    <div className={['ss-shell fr', rail && 'is-rail', beside && 'has-assistant', className].filter(Boolean).join(' ')}>
      <a href={`#${mainId}`} className="ss-skip-link">Skip to main content</a>
      <aside className="ss-sider fr-menu" aria-label="Menu">
        <Go to={brand.to} className="fr-brand" aria-label={brand.label}><span className="fr-logo">{brand.full}</span><span className="fr-mark">{brand.mark}</span></Go>
        {brand.place && <div className="fr-place">{brand.place}</div>}
        <nav aria-label={menu.label} className="fr-nav"><MenuList menu={menu} /></nav>
        {foot && <div className="fr-foot">{foot()}</div>}
      </aside>
      <div className="fr-body">
        {strip && <p className="fr-strip">{strip}</p>}
        <header ref={bar} className={`ss-header fr-top${looking ? ' is-looking' : ''}`}>
          <button type="button" className="fr-tool fr-fold" aria-label={rail ? 'Show menu' : 'Hide menu'} aria-expanded={!rail} onClick={flip}><Icon name="sidebar" size={20} /></button>
          <Go to={brand.to} className="fr-top-mark" aria-label={brand.label}>{brand.mark}</Go>
          <div ref={setLineSlot} className="fr-person" />
          <span ref={setSlot} className="fr-slot" />
          <Whereabouts menu={menu} />
          <span ref={setNameSlot} className="fr-name-slot" />
          <div ref={setKeptSlot} className="fr-kept-place" />
          {search && <div className="fr-search">{search}</div>}
          <span className="fr-gap" />
          <div className="fr-kit">
            {search && <button type="button" className="fr-tool fr-look" aria-label={looking ? 'Close search' : 'Search'} aria-expanded={looking} onClick={() => { setLooking(!looking); if (!looking) window.setTimeout(() => document.querySelector<HTMLInputElement>('.fr-search input')?.focus(), 0); }}><Icon name={looking ? 'close' : 'search'} size={20} bold /></button>}
            <div ref={setActsSlot} className="fr-acts" />
            <div className="fr-tools">{tools}</div>
            <span ref={setReachSlot} className="fr-reach" />
          </div>
          {create && <div className="fr-create">{create}</div>}
        </header>
        <OneLine going={going} />
        <main id={mainId} className="ss-content" tabIndex={-1}><PlaceTabs menu={menu} /><Above value={above}><BarSlot value={slot}><KeptSlot value={keptSlot}><NameSlot value={phoneWide ? nameSlot : null}><PersonSlot value={person}><ActsSlot value={acts}>{children}</ActsSlot></PersonSlot></NameSlot></KeptSlot></BarSlot></Above></main>
      </div>
      {beside}
      <nav className="fr-bottom" aria-label="Main">
        {bottom.map((a) => <Go key={a.key} to={a.path} className={a.key === here ? 'is-here' : undefined} aria-current={a.key === here ? 'page' : undefined}><Icon name={a.icon} size={24} on={a.key === here} />{a.label}{a.fresh ? <em aria-label={`${a.fresh} new`}>{a.fresh}</em> : null}</Go>)}
        <button type="button" aria-haspopup="dialog" aria-expanded={more || all} className={bottom.some((a) => a.key === here) ? undefined : 'is-here'} onClick={() => (menu.front ? setMore(!more) : setAll(true))}><Icon name="menu" size={24} />More</button>
      </nav>
      {/* More on a phone (Linear's menu card): the places that are not in the bar, what the person starred, and the way to every page. It rises from the bar, near the thumb. */}
      {more && menu.front && (
        <>
          <div className="fr-card-mask" onClick={() => setMore(false)} />
          <div className="fr-card" role="dialog" aria-label="Menu" onKeyDown={(e) => { if (e.key === 'Escape') setMore(false); }}>
            <div className="fr-card-top"><span>{brand.name}</span>{phoneMore}</div>
            <ul className="fr-areas">
              {menu.areas.filter((a) => menu.front!.includes(a.key) && !bottom.some((b) => b.key === a.key)).sort((a, b) => menu.front!.indexOf(a.key) - menu.front!.indexOf(b.key)).concat(menu.areas.filter((a) => a.key === here && !menu.front!.includes(a.key) && !bottom.some((b) => b.key === a.key))).map((a) => <AreaItem key={a.key} area={a} here={a.key === here} page={menu.page} onGo={() => setMore(false)} />)}
            </ul>
            {menu.kept?.(() => setMore(false))}
            <ul className="fr-areas fr-card-all"><li><button type="button" className="fr-area" onClick={() => { setMore(false); setAll(true); }}><Icon name="menu" size={20} /><span>All pages</span></button></li></ul>
            {foot && <div className="fr-foot">{foot(() => setMore(false))}</div>}
          </div>
        </>
      )}
      <Drawer placement="bottom" open={all} onClose={() => setAll(false)} size="92%" className="fr-more" title={menu.label === 'Main' ? 'All pages' : menu.label}>
        <nav aria-label={`${menu.label}, all pages`} className="fr-nav"><MenuList menu={menu} all onGo={() => setAll(false)} /></nav>
        {foot && !menu.front && <div className="fr-foot">{foot(() => setAll(false))}</div>}
      </Drawer>
    </div>
  );
}
