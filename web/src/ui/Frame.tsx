/* The page frame every signed-in screen stands in: the menu on the left, the bar on top, the page. The title starts at the same
   place on every screen (styles/tokens.css, "The page frame"). A tablet held upright gets a rail of icons, a phone a bar at the
   bottom with everything else under More. The agency app and the console both use it. */
import { Drawer, Dropdown } from 'antd';
import { createContext, useContext, useEffect, useLayoutEffect, useMemo, useRef, useState, type MouseEvent, type ReactNode } from 'react';
import { createPortal } from 'react-dom';
import { Link, useLocation, useNavigate, useNavigationType } from 'react-router';
import { nameOf } from '../lib/title';
import { useScrollPlace } from '../lib/scroll';
import { cameFrom, forget, visit } from '../lib/trail';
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
}

/* What a page puts in the top bar: the way back and, on a member's records, who it is about once the head has scrolled away. */
/** Where the way back is drawn. A page outside the app's frame that has one gives its own place. */
export const BarSlot = createContext<HTMLElement | null>(null);
/** The area and the page of the menu that hold the page on screen: the first steps of the way to it. */
const KeptSlot = createContext<HTMLElement | null>(null);
/** Where a page's actions stand in the top bar while it has room for them (`el`), and the bar's width, by which a page that did not fit tries again. */
/** On a phone the bar itself names a list: its view with the arrow, and the one way to add (Jira Cloud's work list). A page puts both here; the area's own word then steps back. */
export const NameSlot = createContext<HTMLElement | null>(null);
export const ActsSlot = createContext<{ el: HTMLElement | null; width: number }>({ el: null, width: 0 });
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
const Above = createContext<Array<{ to: string; label: string }>>([]);
/** The way back from a record, shown in the top bar so that the title keeps its place. It leads to the page the person came from; `to` is for a page that was opened directly. */
export function Back({ to, label, onBack }: { to?: string; label: string; onBack?: () => void }) {
  const slot = useContext(BarSlot); const above = useContext(Above); const { pathname } = useLocation(); const navigate = useNavigate();
  if (!slot) return null;
  const came = to && !onBack ? cameFrom(pathname) : null; const shown = came ?? { to, label };
  // The page the person came from is a real step back, like the browser's own: the list stands where it was, with its filters. Should the history hold something else there, the link is followed.
  const step = (e: { preventDefault: () => void }) => {
    if (!came?.steps) return; e.preventDefault(); const want = came.to.split('?')[0]; void navigate(-came.steps);
    window.setTimeout(() => { if (window.location.pathname !== want) void navigate(came.to, { replace: true }); }, 400);
  };
  const inside = <><Icon name="back" /><span>{shown.label}</span></>;
  const back = shown.to ? <Link to={shown.to} className="fr-back" onClick={onBack ?? step}>{inside}</Link> : <button type="button" className="fr-back" onClick={onBack}>{inside}</button>;
  // The parents of the page, from its area down. The way back stands first and may lead somewhere else: to where the person came from.
  const steps = above.filter((s) => s.to !== pathname); const home = steps.some((s) => s.to === shown.to || s.label === shown.label);
  // Where the person came from is one of the parents: the arrow alone goes back, and the parents stand in their order.
  const arrow = home && steps.length > 1; const go = arrow && shown.to ? <Link to={shown.to} className="fr-back is-bare" onClick={click} aria-label={`Back to ${shown.label}`} title={`Back to ${shown.label}`}>{inside}</Link> : back;
  return createPortal(<>{go}{steps.length > (home ? 1 : 0) && <nav aria-label="Breadcrumb" className="fr-crumbs"><ol>{steps.map((s) => <li key={s.label}><Link to={s.to}>{s.label}</Link></li>)}</ol></nav>}</>, slot);
}

const shown = (area: MenuArea) => area.pages.filter((p) => !p.own);

/** Whether the menu stands as a rail of icons here (chosen, or on a tablet held upright): its pages then open beside it. The styles say so (`--fr-fly` in frame.css), so one rule decides both. */
const flies = (el: HTMLElement) => getComputedStyle(el).getPropertyValue('--fr-fly').trim() === '1';
/** The pages of one area beside the rail. */
function Fly({ area, page, open, onOpen, onGo, children }: { area: MenuArea; page?: string; open: boolean; onOpen: (open: boolean) => void; onGo?: () => void; children: ReactNode }) {
  return <Dropdown open={open} onOpenChange={(o) => { if (!o) onOpen(false); }} trigger={['click']} placement="bottomLeft" menu={{ selectedKeys: page ? [page] : [], onClick: () => { onOpen(false); onGo?.(); }, items: shown(area).map((p) => ({ key: p.key, label: <Link to={p.path}>{p.label}</Link> })) }}>{children}</Dropdown>;
}

/** A place in the menu: one line that opens it. Its pages stand as tabs over the page (PlaceTabs), never as a list in the menu, so the menu stays as short as the person's work.
 *  In a menu with a way back (Settings) the lines are its pages. */
function AreaItem({ area, here, page, onGo }: { area: MenuArea; here: boolean; page?: string; onGo?: () => void }) {
  return (
    <li>
      <Link to={area.path} title={area.label} className={`fr-area${here ? ' is-here' : ''}`} aria-current={here ? (!page || area.pages.some((p) => p.key === page && p.own) || area.pages.length < 2 ? 'page' : 'location') : undefined} onClick={onGo}>
        <Icon name={area.icon} size={20} on={here} /><span>{area.label}</span>{area.fresh ? <em aria-label={`${area.fresh} new`}>{area.fresh}</em> : null}
      </Link>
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
      {showing && <ul className="fr-pages">{area.pages.map((p) => <li key={p.key}><Link to={p.path} aria-current={p.key === page ? 'page' : undefined} onClick={onGo}>{p.label}</Link></li>)}</ul>}
    </li>
  );
}

function MenuList({ menu, all = false, onGo }: { menu: Menu; all?: boolean; onGo?: () => void }) {
  // The places of this person's work stand in front. Every other place they may open stands under More, and the one they are in shows while they are there.
  const front = menu.front ? menu.areas.filter((a) => menu.front!.includes(a.key)) : menu.areas; const rest = menu.areas.filter((a) => !front.includes(a));
  const [more, setMore] = useState(() => localStorage.getItem('supportsync.menu.more') === 'open'); const away = rest.find((a) => a.key === menu.area);
  const flip = () => { setMore(!more); localStorage.setItem('supportsync.menu.more', more ? 'closed' : 'open'); };
  const item = (a: MenuArea) => (menu.groups && a.pages.length ? <GroupItem key={a.key} area={a} here={a.key === menu.area} page={menu.page} all={all} onGo={onGo} /> : <AreaItem key={a.key} area={a} here={a.key === menu.area} page={menu.page} onGo={onGo} />);
  return (
    <>
      {menu.back && <Link to={menu.back.to} title={menu.back.label} className="fr-area fr-return" onClick={onGo}><Icon name="back" size={20} /><span>{menu.back.label}</span></Link>}
      {menu.find}
      <ul className="fr-areas">
        {front.map(item)}
        {!more && !all && away && item(away)}
      </ul>
      {rest.length > 0 && (all ? <><h2 className="fr-rest-name">More</h2><ul className="fr-areas">{rest.map(item)}</ul></> : (
        <>
          <button type="button" className="fr-area fr-rest" title="More" aria-expanded={more} onClick={flip}><Icon name="more" size={20} /><span>More</span><Icon name={more ? 'up' : 'down'} size={12} className="fr-caret" /></button>
          {more && <ul className="fr-areas">{rest.map(item)}</ul>}
        </>
      ))}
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
  const names = area?.pages.map((p) => p.key).join() ?? '';
  useLayoutEffect(() => {
    const ul = list.current; if (!ul) return;
    const measure = () => {
      for (const li of ul.querySelectorAll<HTMLElement>('li[data-tab]')) wide.current[li.dataset.tab!] = li.offsetWidth;
      const gap = parseFloat(getComputedStyle(ul).columnGap) || 0; const more = ul.querySelector<HTMLElement>('li[data-more]')?.offsetWidth ?? 88;
      const all = [...ul.querySelectorAll<HTMLElement>('li[data-tab]')].map((li) => li.dataset.tab!); const known = names.split(',').filter((k) => wide.current[k] !== undefined);
      const room = ul.clientWidth; const sum = (keys: string[]) => keys.reduce((n, k) => n + wide.current[k]! + gap, 0);
      if (known.length > all.length || sum(known) - gap > room) { let n = known.length; while (n > 1 && sum(known.slice(0, n)) + more > room) n -= 1; setFit(n); } else setFit(99);
    };
    measure(); const watch = new ResizeObserver(measure); watch.observe(ul); return () => watch.disconnect();
  }, [names, menu.page]);
  if (!area || area.pages.length < 2) return null;
  const usual = area.pages.filter((p) => !p.more || p.key === menu.page);
  const front = usual.slice(0, fit); const here = usual.find((p) => p.key === menu.page);
  const daily = here && !front.includes(here) ? [...front.slice(0, -1), here] : front;
  const rest = area.pages.filter((p) => !daily.includes(p));
  return (
    <nav className="fr-tabs" aria-label={`${area.label}, pages`}>
      <ul ref={list}>
        {daily.map((p) => <li key={p.key} data-tab={p.key}><Link to={p.path} aria-current={p.key === menu.page ? 'page' : undefined}>{p.own ? area.label : p.label}</Link></li>)}
        {rest.length > 0 && <li data-more><Dropdown trigger={['click']} menu={{ items: rest.map((p) => ({ key: p.key, label: <Link to={p.path}>{p.label}</Link> })) }}><button type="button">More<Icon name="down" size={12} /></button></Dropdown></li>}
      </ul>
    </nav>
  );
}

/** On a phone there is no menu beside the page, so the top bar names the place. */
function Whereabouts({ menu }: { menu: Menu }) {
  const area = menu.areas.find((a) => a.key === menu.area);
  if (!area) return null;
  return <span className="fr-where"><span>{area.label}</span></span>;
}

export interface FrameProps {
  menu: Menu;
  brand: { to: string; label: string; full: ReactNode; mark: ReactNode; /** Under the logo: whose workspace this is, or a way to change it. */ place?: ReactNode };
  search?: ReactNode; tools: ReactNode; create?: ReactNode;
  /** The foot of the menu: help, setup and the person's own account, by name. */
  foot?: (onGo?: () => void) => ReactNode;
  /** The bar at the bottom of a phone: up to four areas, the same in Admin and Settings, then More. */
  phone?: MenuArea[]; phoneMore?: ReactNode;
  mainId: string; beside?: ReactNode; /** Work that goes on over several pages, under the top bar. */ going?: ReactNode; children: ReactNode; className?: string;
}

/** A word of the way to a page is never cut. When the bar has no room for it all, the search field first becomes its sign, then the path keeps the way back as an arrow and its last word (styles/frame.css). */
function useUncut(bar: { current: HTMLElement | null }) {
  useLayoutEffect(() => {
    const el = bar.current; if (!el) return undefined;
    const cramped = () => {
      const search = el.querySelector<HTMLElement>('.fr-search'); const acts = el.querySelector<HTMLElement>('.fr-acts');
      return el.scrollWidth > el.clientWidth + 1 || Boolean(acts && acts.scrollWidth > acts.clientWidth + 1) || Boolean(search && search.offsetWidth > 0 && search.offsetWidth < 180)
        || [...el.querySelectorAll<HTMLElement>('.fr-back, .fr-back span, .fr-crumbs, .fr-crumbs li')].some((w) => w.offsetWidth > 0 && w.scrollWidth > w.clientWidth + 1);
    };
    let frame = 0;
    const fit = () => { frame = 0; delete el.dataset.tight; if (window.innerWidth <= 600 || !el.querySelector('.fr-back, .fr-crumbs')) return; if (cramped()) { el.dataset.tight = '1'; if (cramped()) el.dataset.tight = '2'; } };
    const soon = () => { if (!frame) frame = requestAnimationFrame(fit); };
    const size = new ResizeObserver(soon); size.observe(el); const words = new MutationObserver(soon); words.observe(el, { childList: true, subtree: true, characterData: true }); fit();
    return () => { cancelAnimationFrame(frame); size.disconnect(); words.disconnect(); };
  }, [bar]);
}

/** Everything that can stand above a page, as one line: the passing notices and the lines that stay while work goes on. The others wait behind "and 2 more". */
function OneLine({ going }: { going: ReactNode }) {
  const box = useRef<HTMLDivElement>(null);
  const more = useRest(box);
  return <div ref={box} className={more.open ? 'fr-above is-open' : 'fr-above'}><Notices /><div className="fr-going">{going}</div>{more.lead?.isConnected ? createPortal(<RestButton rest={more.rest} open={more.open} toggle={more.toggle} />, more.lead) : null}</div>;
}

export function Frame({ menu, brand, search, tools, create, foot, phone: bottom = [], phoneMore, mainId, beside, going, children, className }: FrameProps) {
  const { pathname, search: asked } = useLocation(); const how = useNavigationType();
  const at = menu.areas.find((a) => a.key === menu.area); const place = nameOf(pathname) ?? at?.pages.find((p) => p.key === menu.page && !p.own)?.label ?? at?.label ?? null;
  useEffect(() => { visit(pathname, asked, place, how === 'REPLACE'); }, [pathname, asked, place, how]); useEffect(() => forget, []); useScrollPlace();
  const above = menu.back ? [{ to: menu.areas[0]?.path ?? menu.back.to, label: menu.label }] : at ? [{ to: at.path, label: at.label }, ...at.pages.filter((p) => p.key === menu.page && !p.own).map((p) => ({ to: p.path, label: p.label }))] : [];
  const [slot, setSlot] = useState<HTMLElement | null>(null); const [keptSlot, setKeptSlot] = useState<HTMLElement | null>(null); const [actsSlot, setActsSlot] = useState<HTMLElement | null>(null); const [nameSlot, setNameSlot] = useState<HTMLElement | null>(null);
  // A page's actions stand in the bar while the bar is wide: a desktop, with the menu and the assistant as they are. Narrower, they stand in the page.
  const bar = useRef<HTMLElement>(null); const [wide, setWide] = useState(0);
  useEffect(() => { const el = bar.current; if (!el) return undefined; const see = () => setWide(Math.round(el.clientWidth / 40) * 40); see(); const watch = new ResizeObserver(see); watch.observe(el); return () => watch.disconnect(); }, []);
  useUncut(bar);
  const acts = useMemo(() => ({ el: wide >= 880 ? actsSlot : null, width: wide }), [wide, actsSlot]);
  const [rail, setRail] = useState(() => localStorage.getItem('supportsync.nav') === 'collapsed');
  const [more, setMore] = useState(false); const [looking, setLooking] = useState(false);
  useEffect(() => { setMore(false); setLooking(false); }, [pathname]);
  // Admin has groups named like areas (Tasks, Billing), so the phone bar marks an area only in the main menu.
  const here = menu.back ? undefined : menu.area;
  const flip = () => { setRail(!rail); localStorage.setItem('supportsync.nav', rail ? 'open' : 'collapsed'); };
  return (
    <div className={['ss-shell fr', rail && 'is-rail', beside && 'has-assistant', className].filter(Boolean).join(' ')}>
      <a href={`#${mainId}`} className="ss-skip-link">Skip to main content</a>
      <aside className="ss-sider fr-menu" aria-label="Menu">
        <Link to={brand.to} className="fr-brand" aria-label={brand.label}><span className="fr-logo">{brand.full}</span><span className="fr-mark">{brand.mark}</span></Link>
        {brand.place && <div className="fr-place">{brand.place}</div>}
        <nav aria-label={menu.label} className="fr-nav"><MenuList menu={menu} /></nav>
        {foot && <div className="fr-foot">{foot()}</div>}
      </aside>
      <div className="fr-body">
        <header ref={bar} className={`ss-header fr-top${looking ? ' is-looking' : ''}`}>
          <button type="button" className="fr-tool fr-fold" aria-label={rail ? 'Show menu' : 'Hide menu'} aria-expanded={!rail} onClick={flip}><Icon name="sidebar" size={20} /></button>
          <Link to={brand.to} className="fr-top-mark" aria-label={brand.label}>{brand.mark}</Link>
          <span ref={setSlot} className="fr-slot" />
          <Whereabouts menu={menu} />
          <span ref={setNameSlot} className="fr-name-slot" />
          <div ref={setKeptSlot} className="fr-kept-place" />
          {search && <div className="fr-search">{search}</div>}
          <span className="fr-gap" />
          {search && <button type="button" className="fr-tool fr-look" aria-label={looking ? 'Close search' : 'Search'} aria-expanded={looking} onClick={() => { setLooking(!looking); if (!looking) window.setTimeout(() => document.querySelector<HTMLInputElement>('.fr-search input')?.focus(), 0); }}><Icon name={looking ? 'close' : 'search'} size={20} bold /></button>}
          <div ref={setActsSlot} className="fr-acts" />
          <div className="fr-tools">{tools}</div>
          {create && <div className="fr-create">{create}</div>}
        </header>
        <OneLine going={going} />
        <main id={mainId} className="ss-content" tabIndex={-1}><PlaceTabs menu={menu} /><Above value={above}><BarSlot value={slot}><KeptSlot value={keptSlot}><NameSlot value={wide <= 600 ? nameSlot : null}><ActsSlot value={acts}>{children}</ActsSlot></NameSlot></KeptSlot></BarSlot></Above></main>
      </div>
      {beside}
      <nav className="fr-bottom" aria-label="Main">
        {bottom.map((a) => <Link key={a.key} to={a.path} className={a.key === here ? 'is-here' : undefined} aria-current={a.key === here ? 'page' : undefined}><Icon name={a.icon} size={24} on={a.key === here} />{a.label}{a.fresh ? <em aria-label={`${a.fresh} new`}>{a.fresh}</em> : null}</Link>)}
        <button type="button" aria-expanded={more} className={bottom.some((a) => a.key === here) ? undefined : 'is-here'} onClick={() => setMore(true)}><Icon name="menu" size={24} />More</button>
      </nav>
      <Drawer placement="bottom" open={more} onClose={() => setMore(false)} size="85%" className="fr-more" title={menu.label === 'Main' ? 'Menu' : menu.label}>
        {phoneMore && <div className="fr-more-own">{phoneMore}</div>}
        <nav aria-label={`${menu.label}, all areas`} className="fr-nav"><MenuList menu={menu} all onGo={() => setMore(false)} /></nav>
        {foot && <div className="fr-foot">{foot(() => setMore(false))}</div>}
      </Drawer>
    </div>
  );
}
