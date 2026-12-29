import { ASK } from '../platform/ask-focus';
import { recordPath } from '../platform/FieldValue';
import { emptyHere } from '../lib/device-drafts';
import { Stopped } from '../platform/Stopped';
import { usePlacesMenu } from './places-menu';
import { useUnsavedNotice } from '../lib/unsaved';
import { dropTyped } from '../lib/typed';
import { lockScreen } from '../lib/lock';
import { PrintedBy } from './PrintedBy';
import { Presence } from '../platform/Presence';
import { RouteBoundary } from './ErrorBoundary';
import { OpeningReason } from '../modules/security/OpeningReason';
import { MedicationWarningDialog } from '../modules/meds/MedicationWarning';
import { WhatWasDone } from '../modules/crisis/CrisisMark';
import { SigningCheck } from '../modules/security/SigningCheck';
import { useQuery, useQueryClient } from '@tanstack/react-query';
import { Alert, App as AntApp, Button, Dropdown, Input, Spin, Watermark } from 'antd';
import { leave, useOffline } from '../lib/offline';
import { OfflineMark, useOfflineStore } from '../modules/offline/InApp';
import '../styles/offline.css';
import { lazy, Suspense, useCallback, useEffect, useMemo, useState, useLayoutEffect, type ReactNode } from 'react';
import { Link, Navigate, Route, Routes, useLocation, useNavigate } from 'react-router';
import { nameOf, setPageTitle } from '../lib/title';
import type { Appearance } from '../App';
import { activeAgency, api } from '../lib/api';
import { AppearanceContext } from '../lib/appearance';
import { isCompany, useMeta } from '../lib/meta';
import { LockedPage } from './Locked';
import '../modules';
import { moduleRoutes, areaOf, layoutFor } from '../modules/registry';
import { ClockButton } from '../modules/time/ClockButton';
import { AssistantPanel, Spark, useAssistant } from '../modules/assistant/Panel';
import { useChat } from '../modules/assistant/useChat';
import { HelpButton } from '../modules/help/Help';
import { RecordForm } from '../platform/RecordForm';
import { useRecord } from '../lib/records';
import { Frame, type Menu, type MenuArea } from '../ui/Frame';
import { SupportBar } from '../modules/security/SupportAccess';
import { SetupBack } from '../modules/setup/home/SetupBack';
import { RestrictedBar } from '../modules/security/RestrictedRecords';
import { RunBar } from '../modules/tasks/run';
import { Icon } from '../ui/Icon';
import { usePrivacy } from '../lib/privacy';
import { Face } from '../ui/Face';
import { areasOf, roleOf, standsIn } from '../console/areas';
import { useSalesOperator } from '../console/SalesHome';
import { ConsoleFoot, consoleBrand } from '../console/shell-parts';
import { address, BASE, inSales, leavesTo } from '../lib/sales-home';
import { Nothing, Page, TitleMark } from '../ui/Page';
import { useSize } from '../ui/size';
import { SetupWatch } from './SetupWatch';
import { useAskAdmin, useTurnedOff } from '../platform/denied';
import { useSnippets } from '../platform/snippets';
import { buildAdmin, buildAreas, followWork, GROUPS, isAdmin, listed, locate, permissionOfPage, phoneAreas, frontAreas, settingsFor, standing } from './nav';
import { useMarked } from '../lib/way-back';
import { cameFrom, stoodIn } from '../lib/trail';
import { AiGoing } from './AiJobs';
import { Bell } from './Bell';
import { Viewers } from './Viewers';
import { later, loadPage, loadParts } from '../lib/ahead';
import { useLive, useServiceNotice } from '../lib/live';
import { BulkBar, FileBar } from './BulkBar';
import { Announcements } from './Announcements';
import { PausedServices } from './Paused';
import { TemplateApprovals } from './TemplateApproval';
import { FixFirst } from './FixFirst';
import { ServiceLines } from './Service';
import { FavoriteLinks, PageStar, Star } from './Favorites';
import { GlobalSearch } from './Search';
import { Writing } from './Writing';
import '../styles/nav.css';
import '../styles/supervision.css';

const RecordPanels = later(() => import('../platform/RecordPanels'), 'RecordPanels', true);
const HomePage = lazy(() => import('../pages/HomePage').then((m) => ({ default: m.HomePage })));
const ObjectListPage = lazy(() => import('../platform/ObjectListPage').then((m) => ({ default: m.ObjectListPage })));
const ObjectRoute = lazy(() => import('../platform/ObjectRoute').then((m) => ({ default: m.ObjectRoute })));
const ReportConcern = lazy(() => import('../modules/compliance/ReportConcern').then((m) => ({ default: m.ReportConcern })));
const SearchPage = lazy(() => import('./Search').then((m) => ({ default: m.SearchPage })));
const BulkChangesPage = lazy(() => import('./BulkBar').then((m) => ({ default: m.BulkChangesPage })));
const RecordPage = lazy(() => import('../platform/RecordPage').then((m) => ({ default: m.RecordPage })));

/** A record that lists its own places at the left (platform/Places.tsx). */
/** An open note, assessment or care plan has the places of its member beside it (modules/members/Paper.tsx). */
const PAPER = /^\/(notes|forms\/responses|care-plans)\/[0-9a-f-]{36}\/?$/;
const hasPlaces = (path: string) => { if (PAPER.test(path)) return true; const [, object, id] = /^\/o\/([^/]+)\/([^/]+)\/?$/.exec(path) ?? []; return Boolean(id && layoutFor(object!)?.some((g) => g.icon)); };
const OWN_LIST = ['/o/member']; const NO_PLACE: readonly string[] = [];
export function AppShell({ appearance, setAppearance, compact, setCompact }: { appearance: Appearance; setAppearance: (a: Appearance) => void; compact: boolean; setCompact: (c: boolean) => void }) {
  useUnsavedNotice(); useOfflineStore(); const kept = useOffline(); const { modal } = AntApp.useApp();
  const { meta, can } = useMeta(); const paper = can('feature.print');
  useEffect(() => { document.documentElement.classList.toggle('no-paper', !paper); }, [paper]);
  const location = useLocation();
  const navigate = useNavigate();
  const client = useQueryClient();
  const phone = useSize() === 'phone';
  const assistantOn = useAssistant().data?.problem === null; const chat = useChat();
  const [assistant, setAssistant] = useState(() => sessionStorage.getItem('supportsync.assistant.open') === '1');
  const showAssistant = (on: boolean) => { setAssistant(on); sessionStorage.setItem('supportsync.assistant.open', on ? '1' : '0'); };
  const [concern, setConcern] = useState(false);
  const [createObject, setCreateObject] = useState<string | null>(null);
  // A page's own button (a phone page without the floating one).
  useEffect(() => { const open = () => showAssistant(true); window.addEventListener(ASK, open); return () => window.removeEventListener(ASK, open); }, []);
  // Ctrl or Cmd with the full stop opens the assistant and puts the cursor in its question box, from any screen (TELE-183).
  useEffect(() => {
    const onKey = (e: KeyboardEvent) => {
      if (e.key !== '.' || !(e.ctrlKey || e.metaKey) || e.altKey) return;
      e.preventDefault(); showAssistant(true);
      let tries = 0; const find = () => { const box = document.querySelector<HTMLTextAreaElement>('[aria-label="Message to the assistant"]'); if (box) box.focus(); else if (++tries < 40) setTimeout(find, 100); }; find();
    };
    window.addEventListener('keydown', onKey);
    return () => window.removeEventListener('keydown', onKey);
  }, []);
  // Q opens a new task from any screen (Asana's quick add). A record on screen is linked to it.
  useEffect(() => {
    const onKey = (e: KeyboardEvent) => {
      const at = e.target as HTMLElement;
      if (e.key !== 'q' || e.metaKey || e.ctrlKey || e.altKey || at.isContentEditable || ['INPUT', 'TEXTAREA', 'SELECT'].includes(at.tagName) || at.closest('[role="dialog"], [role="listbox"], [role="menu"]') || !can('task.create')) return;
      e.preventDefault(); setCreateObject('task');
    };
    window.addEventListener('keydown', onKey);
    return () => window.removeEventListener('keydown', onKey);
  }, [can]);
  // The page behind a link is there by the time it is pressed, and the parts of a record are there before one is opened.
  useEffect(() => {
    const near = (e: Event) => { const link = (e.target as Element | null)?.closest?.<HTMLAnchorElement>('a[href]'); if (link && link.origin === window.location.origin) loadPage(link.pathname, moduleRoutes()); };
    document.addEventListener('pointerover', near, { passive: true }); document.addEventListener('focusin', near); const stop = loadParts();
    return () => { document.removeEventListener('pointerover', near); document.removeEventListener('focusin', near); stop(); };
  }, []);
  const onScreen = /^\/o\/(member|episode|referral|lead|organization|contact|opportunity)\/([0-9a-f-]{36})/.exec(location.pathname);
  const linked = createObject === 'task' && onScreen ? { key: `${onScreen[1]}_id`, id: onScreen[2]! } : null;
  const linkedRecord = useRecord(linked ? linked.key.replace(/_id$/, '') : 'member', linked?.id).data;
  // A page behind a switch the agency has not turned on is left out of the menu (member billing is off by default).
  const memberBilling = Boolean((meta.agency.settings as { billing?: { memberBilling?: { on?: boolean } } } | null)?.billing?.memberBilling?.on);
  const allAreas = useMemo(() => buildAreas(meta.objects, (p) => (p === 'feature.member_billing' ? memberBilling && (can('billing.post') || can('service_line.view')) : can(p)), isCompany(meta), meta.off), [meta, can, memberBilling]);
  const areas = useMemo(() => followWork(allAreas, can), [allAreas, can]);
  // An address of the menu that this role does not have says so, instead of a page whose questions are all refused.
  const adminGroups = useMemo(() => (inSales ? [] : buildAdmin(meta.objects, can, meta.off)), [meta.objects, meta.off, can]);
  // What is new in the Inbox, beside its name in the menu: unread conversations and staff chat. The same count on a desktop and a phone.
  const unread = useQuery({ queryKey: ['messaging', 'counts'], queryFn: () => api<{ counts: { unread: number } | null; chatUnread: number }>('/api/messaging/counts'), refetchInterval: 60_000, enabled: can('module.messaging') && !meta.support }).data;
  const inboxNew = (unread?.counts?.unread ?? 0) + (unread?.chatUnread ?? 0);
  const admin = isAdmin(can) && !inSales; const operator = useSalesOperator(); const front = useMemo(() => frontAreas(listed(areas), meta.role, isCompany(meta)), [areas, meta]);
  // Pages that exist and are not this person's, in the menu or under Admin: they say so, and who to ask.
  const closed = useMemo(() => { const paths = (list: Array<{ pages: Array<{ path: string }> }>) => list.flatMap((a) => a.pages.map((p) => p.path.split('?')[0]!)); const all = () => true; const mine = new Set([...paths(allAreas), ...(admin ? paths(adminGroups) : [])]); return new Set([...paths(buildAreas(meta.objects, all, isCompany(meta))), ...paths(buildAdmin(meta.objects, all))].filter((p) => !mine.has(p))); }, [allAreas, adminGroups, admin, meta]);
  const askAdmin = useAskAdmin(); const turnedOff = useTurnedOff(permissionOfPage(location.pathname));
  useSnippets(can('note.view') || can('conversation.view'));
  const marked = useMarked();
  // A form, a plan or a note that is opened from a member belongs to Members from the first moment: the menu does not turn to Clinical and back while the page loads.
  const here = useMemo(() => [location.pathname], [location.pathname]);
  const places = marked.length ? marked : location.pathname.startsWith('/o/member') ? OWN_LIST : /^\/(forms\/responses|care-plans|notes|plan-forms|referrals-out)\/./.test(location.pathname) ? here : NO_PLACE;
  const came = useMemo(() => cameFrom(location.pathname), [location.pathname]);
  const where = standing({ pathname: location.pathname, places, came }, meta.objects, areas, adminGroups, admin);
  const stood = where.area?.key ?? (location.pathname === '/' ? 'home' : undefined); useEffect(() => { stoodIn(location.pathname, stood); }, [location.pathname, stood]);
  // Set before the page's own effects run, so a page that names itself (a record, the inbox) wins.
  const [, kindKey, kindId] = /^\/o\/([^/]+)(?:\/([^/]+))?/.exec(location.pathname) ?? []; const kind = kindKey ? meta.objects.find((o) => o.key === kindKey) : undefined;
  const place = nameOf(location.pathname) ?? (kind ? (kindId ? kind.label : kind.plural) : where.kind === 'settings' ? 'Settings' : where.page?.label ?? where.area?.label ?? where.group?.label ?? null);
  useLayoutEffect(() => { setPageTitle(place); }, [place, location.pathname]);
  // A link to one part of a page (…#authorization) brings that part into view, also when it is drawn after its data arrives.
  useEffect(() => {
    const id = decodeURIComponent(location.hash.slice(1)); if (!id) return undefined; let last = -1; let still = 0; const until = Date.now() + 5000; const stop = () => { window.clearInterval(timer); };
    const timer = window.setInterval(() => { const el = document.getElementById(id); if (Date.now() > until) { stop(); return; } if (!el) return; el.scrollIntoView({ block: 'start' }); const top = Math.round(el.getBoundingClientRect().top + window.scrollY); still = top === last ? still + 1 : 0; last = top; if (still > 4) stop(); }, 150);
    window.addEventListener('wheel', stop, { once: true, passive: true }); window.addEventListener('pointerdown', stop, { once: true }); window.addEventListener('keydown', stop, { once: true });
    return () => { stop(); window.removeEventListener('wheel', stop); window.removeEventListener('pointerdown', stop); window.removeEventListener('keydown', stop); };
  }, [location.pathname, location.hash, location.key]);
  const [quickFind, setQuickFind] = useState('');

  // The menu shows the daily areas, or Admin's own menu, or the personal Settings sections, depending on where the person is.
  const home = { label: inSales ? 'Back to Sales' : `Back to ${meta.agency.branding.appName || meta.agency.name}`, to: '/' };
  const find = quickFind.trim().toLowerCase();
  const found = adminGroups.map((g) => ({ ...g, pages: g.pages.filter((p) => !find || `${p.label} ${g.label} ${p.keywords ?? ''}`.toLowerCase().includes(find)) })).filter((g) => g.pages.length > 0);
  const ourMenu = useMemo(() => (operator ? areasOf(operator).map((x) => (x.key === 'sales' && inboxNew ? { ...x, fresh: inboxNew } : x)) : []), [operator, inboxNew]); const inConsole = standsIn(ourMenu, `${BASE}${location.pathname}`);
  const menu: Menu = operator && where.kind !== 'settings' ? { label: 'Console', area: inConsole.area?.key, page: inConsole.page?.path, areas: ourMenu } : where.kind === 'admin' ? {
    label: 'Admin', back: home, groups: true, area: where.group?.key ?? (location.pathname === '/admin' ? 'admin-home' : undefined), page: where.page?.key,
    find: <div className="fr-find"><Input allowClear prefix={<Icon name="search" />} placeholder="Search admin" value={quickFind} onChange={(e) => setQuickFind(e.target.value)} aria-label="Search admin" /></div>,
    empty: find && !found.length ? <p className="fr-none" role="status">No admin pages match “{quickFind.trim()}”.</p> : undefined,
    areas: [...(find ? [] : [{ key: 'admin-home', label: 'Admin home', icon: 'admin', path: '/admin', pages: [] } satisfies MenuArea]), ...found.map((g) => ({ key: g.key, label: g.label, icon: g.icon, path: g.pages[0]!.path, pages: g.pages }))],
  } : where.kind === 'settings' ? {
    label: 'Settings', back: home, area: location.pathname.split('/')[2] ?? 'profile',
    areas: settingsFor(meta).map((x) => ({ key: x.key, label: x.label, icon: x.icon, path: `/settings/${x.key}`, pages: [] })),
  } : { label: 'Main', area: stood, page: where.page?.key, areas: listed(areas).map((a) => (a.key === 'inbox' && inboxNew ? { ...a, fresh: inboxNew } : a)), front, pin: (p) => <PageStar path={p.path} label={p.label} />, kept: (onGo) => <FavoriteLinks onGo={onGo} icon={(to) => locate(to.split('?')[0]!, areas, adminGroups, admin).area?.icon} /> };
  // The pages the search finds by their name and by the words people use for them (keywords in nav.tsx): the menu, and Admin for who has it.
  const findable = useMemo(() => [...areas.flatMap((a) => a.pages.flatMap((p) => [{ label: p.label, under: a.label, path: p.path, words: p.keywords ?? '' }, ...(p.views ?? []).map((v) => ({ label: v.label, under: a.label === p.label ? a.label : `${a.label}, ${p.label}`, path: v.to, words: v.keywords ?? '' }))])), ...adminGroups.flatMap((g) => g.pages.map((p) => ({ label: p.label, under: `Admin, ${g.label}`, path: p.path, words: p.keywords ?? '' }))), ...settingsFor(meta).map((x) => ({ label: x.label, under: 'Settings', path: `/settings/${x.key}`, words: '' }))], [areas, adminGroups, meta]);
  // A star stands beside the title of every page that can be a favorite.
  const starred = useMemo(() => new Set([...areas, ...adminGroups].flatMap((a) => a.pages.map((p) => p.path.split('?')[0]!))), [areas, adminGroups]); const inside = useMemo(() => [...areas, ...adminGroups].flatMap((a) => a.pages.flatMap((p) => p.views ?? [])), [areas, adminGroups]); const mark = useCallback((title: string) => <><Star title={title} pages={starred} views={inside} /><Viewers /></>, [starred, inside]); useLive(); const service = useServiceNotice();

  // The seven that are made all day stand in front; every other kind this person may add follows by area. One with a page of its own is started there.
  const DAILY = ['lead', 'referral', 'member', 'task', 'organization', 'contact', 'opportunity']; const mayMake = meta.objects.filter((o) => can(`${o.key}.create`) && !o.kept && !o.hidden && !o.addOnly);
  const make = (o: (typeof meta.objects)[number]) => ({ key: o.key, label: o.label, onClick: () => (o.route && !DAILY.includes(o.key) ? navigate(o.route) : setCreateObject(o.key)) });
  const quickCreate = [...DAILY.flatMap((k) => mayMake.find((o) => o.key === k) ?? []).map(make), ...GROUPS.map((g) => ({ key: `g-${g.key}`, label: g.label, children: mayMake.filter((o) => o.group === g.key && !DAILY.includes(o.key) && !o.route).sort((a, b) => a.label.localeCompare(b.label)).map(make) })).filter((g) => g.children.length)];

  const signOut = async () => {
    dropTyped();
    await leave(true);
    await api('/api/auth/sign-out', { json: {} }).catch(() => undefined);
    await emptyHere();
    activeAgency.clear();
    client.clear();
    if (inSales) window.location.replace('/sign-in?reason=out'); else navigate('/sign-in?reason=out', { replace: true });
  };
  const switchAgency = (id: string) => { activeAgency.set(id); client.clear(); navigate('/'); window.location.reload(); };
  const brandName = meta.agency.branding.appName || meta.agency.name;

  const agencies = !inSales && meta.agencies.length > 1 ? meta.agencies.map((a) => ({ key: `ag-${a.id}`, label: a.name, icon: a.id === meta.agency.id ? <Icon name="check" /> : <span className="ss-icon-gap" />, onClick: () => switchAgency(a.id) })) : null;
  // On the list of one record type the page's own New button is the one way to start a record: the top bar does not repeat it there.
  const listOf = kindKey === 'member' && !kindId && new URLSearchParams(location.search).get('by') === 'case' ? 'episode' : kindKey; // Members by case is the list of cases
  const ownNew = Boolean(listOf && !(inSales && listOf === 'opportunity') && !kindId && mayMake.some((o) => o.key === listOf));
  const createMenu = quickCreate.length > 0 && !ownNew && (
    <Dropdown trigger={['click']} menu={{ items: quickCreate }}><Button className="fr-new" icon={<Icon name="plus" />} aria-label="New" title="New task, member, referral and more"><span className="fr-tool-word">New</span><Icon name="down" size={12} /></Button></Dropdown>
  );
  const placesMenu = usePlacesMenu(inSales ? 'console' : meta.agency.id, (to) => { client.clear(); window.location.assign(to); });
  const [privacy, setPrivacy] = usePrivacy();
  const accountMenu = {
    items: [
      { key: 'who', disabled: true, label: <div className="ss-user-menu-head"><strong>{meta.user.name}</strong><span>{meta.user.email}</span></div> },
      { type: 'divider' as const }, ...placesMenu,
      { key: 'appearance', icon: <Icon name="dark" />, label: 'Appearance', children: (['light', 'dark', 'system'] as const).map((value) => ({ key: `a-${value}`, label: value === 'light' ? 'Light' : value === 'dark' ? 'Dark' : 'System', icon: appearance === value ? <Icon name="check" /> : <span className="ss-icon-gap" />, onClick: () => setAppearance(value) })) },
      { key: 'density', icon: <Icon name="density" />, label: 'Density', children: [{ key: 'd-comfortable', label: 'Comfortable', icon: !compact ? <Icon name="check" /> : <span className="ss-icon-gap" />, onClick: () => setCompact(false) }, { key: 'd-compact', label: 'Compact', icon: compact ? <Icon name="check" /> : <span className="ss-icon-gap" />, onClick: () => setCompact(true) }] },
      // For a screen that others can see: one setting for Home and the lists of members, kept in this browser.
      ...(can('member.view') ? [{ key: 'privacy', icon: privacy ? <Icon name="check" /> : <span className="ss-icon-gap" />, label: 'Names as initials', onClick: () => setPrivacy(!privacy) }] : []),
      ...(isCompany(meta) ? [] : [{ key: 'file', icon: <Icon name="file" />, label: <Link to="/workforce/my-file">My file</Link> }]),
      { key: 'settings', icon: <Icon name="settings" />, label: <Link to="/settings/profile">Settings</Link> },
      { key: 'news', icon: <Icon name="flag" />, label: <Link to="/whats-new">What’s new</Link> },
      { key: 'status', icon: <Icon name="vitals" />, label: <a href="/status" target="_blank" rel="noreferrer">System status</a> },
      { key: 'accessibility', icon: <Icon name="person" />, label: <a href={`/accessibility?from=${encodeURIComponent(address(location.pathname))}`} target="_blank" rel="noreferrer">Accessibility</a> },
      { type: 'divider' as const },
      ...(isCompany(meta) ? [] : [{ key: 'concern', icon: <Icon name="shield" />, label: 'Report a concern', onClick: () => setConcern(true) }]),
      ...(can('offline.use') || kept.store !== 'off' || kept.toCheck ? [{ key: 'offline', icon: <Icon name="offline" />, label: <Link to="/offline">Offline work</Link> }] : []),
      { key: 'lock', icon: <Icon name="lock" />, label: 'Lock SupportSync', onClick: () => lockScreen(true, true) },
      { key: 'out', icon: <Icon name="signout" />, label: 'Sign out', onClick: () => { const n = kept.waiting.length; if (n) modal.confirm({ title: 'Sign out?', content: `${n === 1 ? '1 entry is' : `${n} entries are`} not sent yet. They stay on this device and are sent after you sign in here again.`, okText: 'Sign out', onOk: signOut }); else void signOut(); } },
    ],
  };
  const own = meta.agency.branding;
  // Records that are all made up say so beside the agency's name, on every page.
  const sort = (meta.agency.settings.platform as { kind?: string } | undefined)?.kind; const madeUp = meta.fictional && sort !== 'production' ? ({ trial: 'Trial', practice: 'Practice', template: 'Template' } as Record<string, string>)[sort ?? ''] ?? 'Demo' : null;
  const named = own.logoUrl ? !(own.logoNamed || own.appName) : false; // Whether the name still has to stand under the logo.
  const brand = operator ? { ...consoleBrand, name: 'SupportSync console' } : {
    to: '/', label: `${brandName} home`, name: meta.agency.name,
    // The menu of an agency is the agency's: its logo, or its name. SupportSync stands at the foot.
    full: own.logoUrl ? <><span className="ss-own-logo"><img src={own.logoUrl} alt={own.appName ? '' : meta.agency.name} /></span>{own.appName && <span>{own.appName}</span>}</> : <><Face name={brandName} /><span className="fr-own-name" title={brandName}>{brandName}</span></>,
    mark: own.logoUrl ? <span className="ss-own-logo"><img src={own.logoUrl} alt="" /></span> : <Face name={brandName} />,
    place: agencies || named || madeUp ? <>
      {agencies ? <Dropdown trigger={['click']} menu={{ items: agencies }}><button type="button" aria-label={`${meta.agency.name}, switch agency`}><span>{meta.agency.name}</span><Icon name="down" size={12} /></button></Dropdown> : named ? <div><span>{meta.agency.name}</span></div> : null}
      {madeUp && <div className="fr-tag-line"><i className="fr-tag is-demo">{madeUp}</i></div>}
    </> : undefined,
  };

  return (
    <Frame className={operator ? 'is-console' : undefined} strip={operator ? 'SupportSync console' : madeUp ? `${madeUp}: ${brandName}` : undefined}
      mainId="ss-main" rest={hasPlaces(location.pathname)} going={<><SetupWatch /><SetupBack /><ServiceLines notice={service} /><PausedServices /><Announcements /><TemplateApprovals /><SupportBar /><RestrictedBar /><RunBar /><BulkBar /><FileBar />{meta.notCleared && location.pathname !== '/workforce/my-file' && <Alert className="fr-not-cleared" type="warning" banner title={meta.notCleared.split('. Missing: ')[0]} description={meta.notCleared.includes('. Missing: ') ? `Missing: ${meta.notCleared.split('. Missing: ')[1]}` : undefined} action={<Link to="/workforce/my-file">Open my file</Link>} />}</>} menu={menu} brand={brand} search={<GlobalSearch pages={findable} />} create={createMenu} phone={operator ? ourMenu.slice(0, 4) : phoneAreas(listed(areas), front, meta.role, isCompany(meta)).map((a) => (a.key === 'inbox' && inboxNew ? { ...a, fresh: inboxNew } : a))}
      phoneMore={createMenu}
      foot={(onGo) => (operator ? <ConsoleFoot name={meta.user.name} role={roleOf(operator)} menu={accountMenu}><ul className="fr-areas"><li><HelpButton line /></li></ul></ConsoleFoot> : (
        <>
          <ul className="fr-areas">
            <li><AiGoing line onGo={onGo} /></li>
            <li><HelpButton line /></li>
            {admin && where.kind !== 'admin' && <li><Link to="/admin" className="fr-area" title="Admin" onClick={onGo}><Icon name="admin" size={20} /><span>Admin</span></Link></li>}
          </ul>
          <Dropdown trigger={['click']} placement="topLeft" menu={accountMenu}>
            <button type="button" className="fr-me" aria-label={`${meta.user.name}, ${meta.role.name}: settings and sign out`}>
              <Presence userId={meta.user.id}><Face name={meta.user.name} /></Presence>
              <span><b>{meta.user.name}</b><small>{meta.role.name}</small></span>
              <Icon name="more" size={16} />
            </button>
          </Dropdown>
          <p className="fr-powered">Powered by SupportSync</p>
        </>
      ))}
      tools={(
        <>
          {can('feature.time_clock') && can('feature.agency_pages') && <ClockButton narrow={phone} />}
          {/* The assistant is on every page: a named button in the bar, and on a phone a small round one above the menu. */}
          {assistantOn && !phone && <Button type="text" icon={<Spark />} aria-label="Ask the assistant" aria-expanded={assistant} className={`fr-named fr-ask-bar${assistant ? ' is-active' : ''}`} onClick={() => showAssistant(!assistant)}><span className="fr-ask-word">Ask</span></Button>}
          {assistantOn && phone && !assistant && <Button shape="circle" icon={<Spark />} aria-label="Ask the assistant" className="fr-ask" onClick={() => showAssistant(true)} />}
          <OfflineMark />
          <Bell />
        </>
      )}
      beside={assistantOn && assistant ? <AssistantPanel chat={chat} onClose={() => showAssistant(false)} /> : undefined}
    >
          <AppearanceContext.Provider value={{ appearance, setAppearance, compact, setCompact }}>
          <TitleMark value={mark}>
          {/* A trainee's screens carry their name, so that a picture of one shows whose screen it was (WORK-133). */}
          <TraineeMark name={meta.role.trainee ? meta.user.name : null}>
          <PrintedBy />
          <RouteBoundary>
          <Suspense fallback={<div className="ss-center-block"><Spin /></div>}>
            {meta.auditorWaiting && where.kind !== 'settings' ? <Stopped kind="refused" title="No records are open to you yet" why="The agency’s privacy officer approves an auditor’s access, for chosen programs and dates." to={{ path: '/settings/profile', label: 'Settings' }} /> : closed.has(location.pathname) && areaOf(location.pathname) && !can(areaOf(location.pathname)!) ? <LockedPage module={areaOf(location.pathname)!.slice('module.'.length)} /> : closed.has(location.pathname) ? <Page><Nothing title={turnedOff?.title ?? 'Your role does not include this page'} action={turnedOff?.to ? <Link to={turnedOff.to.path}><Button type="primary">{turnedOff.to.label}</Button></Link> : <Link to="/"><Button>Go to Home</Button></Link>}>{turnedOff?.why ?? askAdmin}</Nothing></Page> : <Routes>
              <Route index element={inSales ? <Navigate to="/o/opportunity" replace /> : <HomePage />} />
              {inSales && <><Route path="renewals" element={<Renewals />} /><Route path="o/opportunity" element={<Pipeline />} /><Route path="o/lead" element={<AgencyLeads />} /></>}
              {moduleRoutes().map((route) => { const area = areaOf(`/${route.path.replace(/^\//, '').replace(/\/\*$/, '')}`); return <Route key={route.path} path={route.path} element={area && !can(area) ? <LockedPage module={area.slice('module.'.length)} /> : <route.element />} />; })}
              <Route path="search" element={<SearchPage />} />
              {can('data.bulk_edit') && <Route path="bulk-changes" element={<BulkChangesPage />} />}
              <Route path="o/:object" element={<ObjectRoute />} />
              <Route path="o/:object/:id" element={<RecordPage />} />
              <Route path="*" element={<Elsewhere />} />
            </Routes>}
          </Suspense>
          </RouteBoundary>
          </TraineeMark>
          </TitleMark>
          </AppearanceContext.Provider>
      <SigningCheck />
      <OpeningReason />
      <MedicationWarningDialog />
      <WhatWasDone />
      <Writing />
      <FixFirst />
      <RecordPanels />
      {concern && <Suspense fallback={null}><ReportConcern onClose={() => setConcern(false)} /></Suspense>}
      {createObject && (!linked || linkedRecord) && <RecordForm object={createObject} open
        defaults={linked ? { [linked.key]: linked.id, ...(linked.key === 'episode_id' && linkedRecord?.member_id ? { member_id: linkedRecord.member_id } : {}) } : undefined}
        defaultLabels={linked && linkedRecord ? { [linked.key]: String(linkedRecord._name ?? ''), ...(linked.key === 'episode_id' ? { member_id: String((linkedRecord._labels as Record<string, string> | undefined)?.member_id ?? '') } : {}) } : undefined}
        onClose={() => setCreateObject(null)} onSaved={(saved) => navigate(recordPath(createObject, saved.id))} />}
    </Frame>
  );
}

/** A link that leads out of Sales, such as an agency's page in the console, loads that page. Any other address is a mistake. */
function Elsewhere() {
  const { pathname, search } = useLocation(); const to = leavesTo(pathname);
  useEffect(() => { if (to) window.location.replace(to + search); }, [to, search]);
  return to ? <div className="ss-center-block"><Spin /></div> : <Stopped kind="missing" why="The address may be wrong, or the page has moved." />;
}
/** Who asks us about an agency is a partner, never somebody who may become a member. */
const AgencyLeads = () => <ObjectListPage object="lead" defaults={{ type: 'partner' }} />;
/** The agencies we are selling to. Renewals of those we already serve are a page of their own. */
const Pipeline = () => <ObjectListPage object="opportunity" fixedFilters={[{ field: 'pipeline', op: 'not_in', value: ['existing_agency'] }]} />;
/** What the agencies we already serve renew or change: the second pipeline of our own sales. */
const Renewals = () => <ObjectListPage object="opportunity" title="Renewals and changes" fixedFilters={[{ field: 'pipeline', op: 'in', value: ['existing_agency'] }]} defaults={{ pipeline: 'existing_agency', stage: 'change_open' }} called={{ items: 'renewals', add: 'New renewal' }} />;

function TraineeMark({ name, children }: { name: string | null; children: ReactNode }) {
  // The browser's own Print gives a sheet without the page (app.css).
  useEffect(() => { document.body.classList.toggle('ss-no-paper', Boolean(name)); return () => document.body.classList.remove('ss-no-paper'); }, [name]);
  return name ? <Watermark content={[name, 'Trainee']}>{children}</Watermark> : <>{children}</>;
}
