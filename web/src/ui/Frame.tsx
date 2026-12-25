/* The page frame every signed-in screen stands in: the menu on the left, the bar on top, the page. The title starts at the same
   place on every screen (styles/tokens.css, "The page frame"). A tablet held upright gets a rail of icons, a phone a bar at the
   bottom with everything else under More. The agency app and the console both use it. */
import { Drawer, Dropdown } from 'antd';
import { createContext, useContext, useEffect, useRef, useState, type MouseEvent, type ReactNode } from 'react';
import { createPortal } from 'react-dom';
import { Link, useLocation, useNavigate, useNavigationType } from 'react-router';
import { nameOf } from '../lib/title';
import { useScrollPlace } from '../lib/scroll';
import { cameFrom, forget, visit } from '../lib/trail';
import { Notices } from './Notices';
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
}

/* What a page puts in the top bar: the way back and, on a member's records, who it is about once the head has scrolled away. */
/** Where the way back is drawn. A page outside the app's frame that has one gives its own place. */
export const BarSlot = createContext<HTMLElement | null>(null);
/** The area and the page of the menu that hold the page on screen: the first steps of the way to it. */
const KeptSlot = createContext<HTMLElement | null>(null);
/** Who or what the page is about, in one line under the top bar, once the head of the page has scrolled away. It stands in the head and watches its own place. */
export function Kept({ children }: { children: ReactNode }) {
  const slot = useContext(KeptSlot); const place = useRef<HTMLSpanElement>(null); const [gone, setGone] = useState(false);
  useEffect(() => {
    const head = place.current?.closest('header') ?? place.current; if (!head) return undefined;
    const watch = new IntersectionObserver(([e]) => { if (e) setGone(!e.isIntersecting && e.boundingClientRect.bottom < window.innerHeight / 2); }, { rootMargin: '-60px 0px 0px 0px' });
    watch.observe(head); return () => watch.disconnect();
  }, []);
  return <><span ref={place} hidden />{gone && slot && createPortal(<div className="fr-kept"><div className="fr-kept-line">{children}</div></div>, slot)}</>;
}
const Above = createContext<Array<{ to: string; label: string }>>([]);
/** The way back from a record, shown in the top bar so that the title keeps its place. It leads to the page the person came from; `to` is for a page that was opened directly. */
export function Back({ to, label, onBack }: { to?: string; label: string; onBack?: () => void }) {
  const slot = useContext(BarSlot); const above = useContext(Above); const { pathname } = useLocation(); const navigate = useNavigate();
  if (!slot) return null;
  const shown = (to && !onBack ? cameFrom(pathname) : null) ?? { to, label };
  const inside = <><Icon name="back" /><span>{shown.label}</span></>;
  // Back to where the person came from goes back in the history: a list then stands where it was left, with its search and its page.
  const steps_ = 'back' in shown ? shown.back : undefined; const go_ = (e: MouseEvent) => { if (!steps_ || e.metaKey || e.ctrlKey || e.shiftKey) return; e.preventDefault(); void navigate(-steps_); };
  const click = onBack ?? go_;
  const back = shown.to ? <Link to={shown.to} className="fr-back" onClick={click}>{inside}</Link> : <button type="button" className="fr-back" onClick={onBack}>{inside}</button>;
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

/** An area with pages below it shows an arrow, before it is opened too. The arrow opens and closes the list and leaves the page where it is; the name goes to the area. */
function AreaItem({ area, here, page, onGo }: { area: MenuArea; here: boolean; page?: string; onGo?: () => void }) {
  const [open, setOpen] = useState(here); const [more, setMore] = useState(false); const [fly, setFly] = useState(false);
  useEffect(() => { if (here) setOpen(true); }, [here]);
  const pages = shown(area); const daily = pages.filter((p) => !p.more); const rest = pages.filter((p) => p.more);
  // The page you are on always shows, also when it lives under More.
  const current = rest.find((p) => p.key === page); const listed = more ? pages : [...daily, ...(current ? [current] : [])];
  return (
    <li>
      <div className="fr-row">
        <Link to={area.path} title={area.label} className={`fr-area${here ? ' is-here' : ''}`} aria-current={here && !pages.some((p) => p.key === page) ? 'page' : undefined} onClick={onGo}>
          <Icon name={area.icon} size={20} on={here} /><span>{area.label}</span>{area.fresh ? <em aria-label={`${area.fresh} new`}>{area.fresh}</em> : null}
        </Link>
        {pages.length > 0 && <Fly area={area} page={page} open={fly} onOpen={setFly} onGo={onGo}><button type="button" className="fr-open" aria-expanded={open || fly} aria-label={`${area.label}, pages`} onClick={(e) => { if (flies(e.currentTarget)) setFly(!fly); else setOpen(!open); }}><Icon name={open ? 'up' : 'down'} size={12} /></button></Fly>}
      </div>
      {open && pages.length > 0 && (
        <ul className="fr-pages">
          {listed.map((p) => <li key={p.key}><Link to={p.path} aria-current={p.key === page ? 'page' : undefined} onClick={onGo}>{p.label}</Link></li>)}
          {rest.length > 0 && !(rest.length === 1 && current) && <li><button type="button" aria-expanded={more} onClick={() => setMore(!more)}>{more ? 'Less' : 'More'}<Icon name={more ? 'up' : 'down'} size={12} /></button></li>}
        </ul>
      )}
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
  return (
    <>
      {menu.back && <Link to={menu.back.to} title={menu.back.label} className="fr-area fr-return" onClick={onGo}><Icon name="back" size={20} /><span>{menu.back.label}</span></Link>}
      {menu.find}
      <ul className="fr-areas">
        {menu.areas.map((a) => (menu.groups && a.pages.length ? <GroupItem key={a.key} area={a} here={a.key === menu.area} page={menu.page} all={all} onGo={onGo} /> : <AreaItem key={a.key} area={a} here={a.key === menu.area} page={menu.page} onGo={onGo} />))}
      </ul>
      {menu.empty}
      {menu.kept?.(onGo)}
    </>
  );
}

/** On a rail or a phone the menu shows no page names, so the top bar names the page and opens the area's other pages. */
function Whereabouts({ menu }: { menu: Menu }) {
  const area = menu.areas.find((a) => a.key === menu.area);
  if (!area) return null;
  const page = area.pages.find((p) => p.key === menu.page);
  const words = page && !page.own ? page.label : area.label; const name = <span>{words}</span>;
  if (area.pages.length < 2) return <span className="fr-where">{name}</span>;
  return (
    <Dropdown trigger={['click']} menu={{ selectedKeys: menu.page ? [menu.page] : [], items: area.pages.map((p) => ({ key: p.key, label: <Link to={p.path}>{p.label}</Link> })) }}>
      <button type="button" className="fr-where" aria-label={`${words}, other pages`}>{name}<Icon name="down" size={12} /></button>
    </Dropdown>
  );
}

export interface FrameProps {
  menu: Menu;
  brand: { to: string; label: string; full: ReactNode; mark: ReactNode; /** Under the logo: whose workspace this is, or a way to change it. */ place?: ReactNode };
  search?: ReactNode; tools: ReactNode; create?: ReactNode;
  /** The bar at the bottom of a phone: up to four areas, the same in Admin and Settings, then More. */
  phone?: MenuArea[]; phoneMore?: ReactNode;
  mainId: string; beside?: ReactNode; /** Work that goes on over several pages, under the top bar. */ going?: ReactNode; children: ReactNode; className?: string;
}

export function Frame({ menu, brand, search, tools, create, phone: bottom = [], phoneMore, mainId, beside, going, children, className }: FrameProps) {
  const { pathname, search: asked } = useLocation(); const how = useNavigationType();
  const at = menu.areas.find((a) => a.key === menu.area); const place = nameOf(pathname) ?? at?.pages.find((p) => p.key === menu.page && !p.own)?.label ?? at?.label ?? null;
  useEffect(() => { visit(pathname, asked, place, how === 'REPLACE'); }, [pathname, asked, place, how]); useEffect(() => forget, []); useScrollPlace();
  const above = menu.back ? [{ to: menu.areas[0]?.path ?? menu.back.to, label: menu.label }] : at ? [{ to: at.path, label: at.label }, ...at.pages.filter((p) => p.key === menu.page && !p.own).map((p) => ({ to: p.path, label: p.label }))] : [];
  const [slot, setSlot] = useState<HTMLElement | null>(null); const [keptSlot, setKeptSlot] = useState<HTMLElement | null>(null);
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
      </aside>
      <div className="fr-body">
        <header className={`ss-header fr-top${looking ? ' is-looking' : ''}`}>
          <button type="button" className="fr-tool fr-fold" aria-label={rail ? 'Show menu' : 'Hide menu'} aria-expanded={!rail} onClick={flip}><Icon name="sidebar" size={20} /></button>
          <Link to={brand.to} className="fr-top-mark" aria-label={brand.label}>{brand.mark}</Link>
          <span ref={setSlot} className="fr-slot" />
          <Whereabouts menu={menu} />
          {search && <div className="fr-search">{search}</div>}
          <span className="fr-gap" />
          {search && <button type="button" className="fr-tool fr-look" aria-label={looking ? 'Close search' : 'Search'} aria-expanded={looking} onClick={() => { setLooking(!looking); if (!looking) window.setTimeout(() => document.querySelector<HTMLInputElement>('.fr-search input')?.focus(), 0); }}><Icon name={looking ? 'close' : 'search'} size={20} /></button>}
          <div className="fr-tools">{tools}</div>
          {create && <div className="fr-create">{create}</div>}
        </header>
        <Notices />
        <div ref={setKeptSlot} className="fr-kept-place" />
        {going}
        <main id={mainId} className="ss-content" tabIndex={-1}><Above value={above}><BarSlot value={slot}><KeptSlot value={keptSlot}>{children}</KeptSlot></BarSlot></Above></main>
      </div>
      {beside}
      <nav className="fr-bottom" aria-label="Main">
        {bottom.map((a) => <Link key={a.key} to={a.path} className={a.key === here ? 'is-here' : undefined} aria-current={a.key === here ? 'page' : undefined}><Icon name={a.icon} size={24} on={a.key === here} />{a.label}{a.fresh ? <em aria-label={`${a.fresh} new`}>{a.fresh}</em> : null}</Link>)}
        <button type="button" aria-expanded={more} className={bottom.some((a) => a.key === here) ? undefined : 'is-here'} onClick={() => setMore(true)}><Icon name="menu" size={24} />More</button>
      </nav>
      <Drawer placement="bottom" open={more} onClose={() => setMore(false)} size="85%" className="fr-more" title={menu.label === 'Main' ? 'Menu' : menu.label}>
        {phoneMore && <div className="fr-more-own">{phoneMore}</div>}
        <nav aria-label={`${menu.label}, all areas`} className="fr-nav"><MenuList menu={menu} onGo={() => setMore(false)} /></nav>
      </Drawer>
    </div>
  );
}
