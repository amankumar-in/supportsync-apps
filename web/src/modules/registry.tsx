import type { MenuProps } from 'antd';
// Screens with their own design (calendar, billing workbench, setup and so on) register here.
// Record types without a dedicated screen use the generic list and record pages.
import type { FormInstance } from 'antd';
import { Fragment } from 'react';
import type { ComponentType, LazyExoticComponent, ReactNode } from 'react';
import type { FilterSet, ObjectDef } from '../lib/types';
import type { IconName } from '../ui/Icon';

export interface ModuleRoute { path: string; element: LazyExoticComponent<ComponentType> | ComponentType }
export interface RecordExtras { tabs?: Array<{ key: string; label: ReactNode; children: ReactNode; /** The tab has its own buttons: Edit moves to the menu. */ ownWork?: boolean }>; actions?: ReactNode; banner?: ReactNode; head?: RecordHead; /** Stands in the right column, above the activity. */ side?: ReactNode }
/** What a record type puts in its own head: a picture, the line under the name, and its actions. `buttons` stand on the page (the last one is the
 *  main one); with a head of its own, every other action of the record goes into the menu, Edit included. */
/** What the page gives to a record that draws its own first line (`top`): where the person stands in it, what else can be done with the record, and which of its two sheets is open. */
export interface RecordTop { place: ReactNode; /** The first place is open, and no part of it alone. */ first: boolean; back: { to: string; label: string; above?: Array<{ to: string; label: string }> }; menu: NonNullable<MenuProps['items']>; extra?: ReactNode; sheet: 'list' | 'who' | null; onSheet: (sheet: 'list' | 'who' | null) => void; /** Where a button of the record's own line may stand beside the title of the place (a phone). */ slot?: HTMLElement | null }
export interface RecordHead { /** The record's own first line, in place of the general head. */ top?: (at: RecordTop) => ReactNode; /** The name in the head, when it reads differently there than in a list. */ title?: string; photo?: ReactNode; status?: ReactNode; about?: ReactNode; buttons?: ReactNode; folded?: ReactNode; /** What stands in the line under the stages, said once on the page. */ stageNote?: ReactNode; /** Fields the head already states, so Key facts leaves them out. */ shown?: string[]; /** Details too shows filled fields only and leaves out the ones in `shown`; the empty ones are behind a button. */ filledOnly?: boolean; /** What the record's rules never allow, or its own banner says better. */ without?: Array<'stages' | 'clone' | 'delete'>; /** Facts worked out from other records, at the end of Key facts. */ facts?: ReactNode; /** The tab of this page that holds the whole story: the Activity column shows the newest entries and leads there, so the story is not kept twice. */ story?: string }
type ExtrasFn = (record: import('../lib/types').RecordRow, def: import('../lib/types').ObjectDef, can: (permission: string) => boolean) => RecordExtras;
const recordExtras = new Map<string, ExtrasFn[]>();
/** Adds buttons, banners or tabs to the record page of one record type ("*" for every type). */
export function registerRecordExtras(object: string, fn: ExtrasFn) {
  recordExtras.set(object, [...(recordExtras.get(object) ?? []), fn]);
}
const listActions = new Map<string, Array<() => ReactNode>>();
/** Adds a button beside "New" on the list of one record type. */
export function registerListAction(object: string, fn: () => ReactNode) { listActions.set(object, [...(listActions.get(object) ?? []), fn]); }
export const listActionFor = (object: string): ReactNode => { const all = listActions.get(object); return all ? <>{all.map((fn, i) => <Fragment key={i}>{fn()}</Fragment>)}</> : null; };
/** Adds a column that is worked out on the screen, after the name, to the list of one record type. `useValues` is a hook: it gets the rows'
 *  ids and answers what to draw for one of them, or null when the person may not see it. */
export interface ListColumn { title: string; /** Long sentences stand in it. */ wide?: boolean; /** Left out while no row on the page has a value. */ optional?: boolean; /** Stands after the list's own columns on a computer. */ last?: boolean; useValues: (ids: string[]) => ((id: string) => ReactNode) | null }
/** Ready-made views of a list, beside All, My and Added this week. */
export interface ListView { id: string; name: string; config: import('../lib/types').ViewConfig }
const listViews = new Map<string, ListView[]>();
export function registerListViews(object: string, views: ListView[]) { listViews.set(object, [...(listViews.get(object) ?? []), ...views]); }
export const listViewsFor = (object: string): ListView[] => listViews.get(object) ?? [];
/** Adds an action for the records chosen in the list of one record type, beside Change owner. `done` clears the choice. Without data.bulk_edit the rows can be chosen when this is there. */
const bulkActions = new Map<string, (chosen: { ids: string[]; done: () => void }) => ReactNode>(); const bulkInstead = new Map<string, string[]>();
export function registerBulkAction(object: string, fn: (chosen: { ids: string[]; done: () => void }) => ReactNode) { bulkActions.set(object, fn); }
export const bulkActionFor = (object: string) => bulkActions.get(object);
/** General steps of the bar ('tasks') that the type's own action does as well, so that the same thing does not stand there twice. */
export const registerBulkInstead = (object: string, steps: string[]) => { bulkInstead.set(object, steps); };
export const bulkInsteadOf = (object: string): string[] => bulkInstead.get(object) ?? [];
/** Stands under the list of one record type: something true of the whole list that no row can say. */
const listFeet = new Map<string, () => ReactNode>();
/** Two lists of the same thing seen two ways (people, and one row per case) stand in one place: the switch in the head of both. */
const listSwitches = new Map<string, () => ReactNode>();
export function registerListSwitch(objects: string[], fn: () => ReactNode) { for (const o of objects) listSwitches.set(o, fn); }
export const listSwitchFor = (object: string): ReactNode => listSwitches.get(object)?.() ?? null;
export function registerListFoot(object: string, foot: () => ReactNode) { listFeet.set(object, foot); }
export const listFootFor = (object: string): ReactNode => listFeet.get(object)?.() ?? null;
/** A view of a list's look. `always` is a condition of its own that is worked out on the screen (members with late work): it holds whatever is filtered, stands in no filter and cannot be saved. Null while it is on its way. */
export interface LookView extends ListView { always?: FilterSet[] | null; /** It did not arrive: asks again. */ retry?: () => void }
/** A filter that stands open beside the search. `many`: several answers at once. */
export interface LookPick { field: string; label: string; op: 'in' | 'contains'; options: Array<{ value: string; label: string }>; many?: boolean }
export interface LookColumn { key: string; title: string; /** Long sentences stand in it: it follows the name and is always shown. */ wide?: boolean }
type Row = import('../lib/types').RecordRow;
/** How the list of one record type stands as a page of cards (docs/design-rules.md, 14): the title, its views as chips with counts, a search that is always open, up to three filters, and the table as one white card.
 *  Everything the list can do stays the list's own (platform/ObjectListPage.tsx); a type without a look is drawn as before. All `use…` are hooks. */
export interface ListLook {
  /** The look every list has that brings none of its own (platform/list/plain-look.ts): what a row says on a phone is worked out from its columns. */ plain?: boolean;
  /** Beside the title: the round help button. */ help?: ReactNode;
  /** What the search finds, in words. */ search: string; /** Words as the server's search reads them ("Sep 9, 2011" as a date). */ says?: (words: string) => string;
  /** The search of a type that cannot search what people type (a case by its member's name): the condition in its place, null while it is on its way, undefined where the list searches by itself. */ useFind?: (words: string) => FilterSet[] | null | undefined;
  /** The chips in their order, by the id of the view. Saved views follow, every other view stands behind "More views". `none` is said when the view is empty. */ chips: Array<{ view: string; label: string; late?: boolean; none?: string }>;
  /** Its own views, or others in place of the general ones with the same id. */ useViews: () => LookView[];
  /** The view a person starts with who chose none. */ first?: (meta: import('../lib/types').Meta) => string;
  usePicks: () => LookPick[]; /** The columns until somebody chooses others. */ columns: (meta: import('../lib/types').Meta) => string[];
  /** Columns worked out from other records. A person can put away those that are not `wide`. */ own: LookColumn[]; useOwn: (rows: Row[]) => Record<string, ((row: Row) => ReactNode) | null | undefined>;
  /** What its rows are called where the record type's own name would mislead. */ called?: { items: string; add: string };
  /** The same with a title of its own, where it depends on whose list it is: an agency's leads are people, ours are agencies. `goes`: the page its button opens in place of a form here. */ names?: (meta: import('../lib/types').Meta) => { title: string; items: string; add: string; goes?: string; /** Opens as a board by stage where there is room. */ board?: true } | undefined;
  /** Who or what a row is about, when that is not the record's own name. */ who?: (row: Row) => { name: string; note?: string };
  /** What a phone says under the name: the next step, then one line. */ under: (row: Row, own: (key: string) => ReactNode) => ReactNode;
  /** Buttons on a row that need no opening, and what its menu offers beside the general steps. */ acts?: (row: Row) => ReactNode; menu?: (row: Row, can: (permission: string) => boolean) => Array<{ key: string; label: string; icon: ReactNode; to: string } | false>;
  /** What a row opens, when it is not the record's own page. */ opens?: (row: Row) => string | null;
  /** The panel that adds one, in place of the general form. */ create?: ComponentType<{ open: boolean; onClose: () => void }>;
}
const listLooks = new Map<string, ListLook>();
export const registerListLook = (object: string, look: ListLook) => { listLooks.set(object, look); };
/** Types with a look of their own. */
export const listLookFor = (object: string): ListLook | undefined => listLooks.get(object);
const listColumns = new Map<string, ListColumn>();
export function registerListColumn(object: string, column: ListColumn) { listColumns.set(object, column); }
export const listColumnFor = (object: string): ListColumn | undefined => listColumns.get(object);
/** Groups a record page's tabs into a few top-level sections (like Epic or Salesforce): each group lists tab keys
 *  ("details", "history", "rel-<object>-<field>" for related lists, or a module's tab key). Tabs left out of every
 *  group are hidden, so a module's duplicate list can be retired here. */
export interface RecordGroup { key: string; label: string; tabs: string[]; labels?: Record<string, string>;
  /** Not in the list of places: it is reached from a page of the place named here, whose entry is lit while it is open. */ under?: string; /** The first part of the place leads to the others itself (useParts in platform/Places.tsx): no list of them at its end. */ leads?: boolean;
  /** The group is a place in the list at the left of the record (platform/Places.tsx): its sign, the heading it stands under, and which of its parts stand on it: `bare` draws its own cards, `card` gets one with the part's name. The other parts are rows at its end that open alone, in one card; `own` ones draw their own cards there. */ icon?: IconName; section?: string; show?: Record<string, 'bare' | 'card' | 'own'> }
const recordLayouts = new Map<string, RecordGroup[]>();
/** Around each general list of related records on a record page: a choice above it and more filters (the member's lists follow the chosen case). */
export type RelatedScope = (props: { recordId: string; other: ObjectDef; children: (more: { within: FilterSet[]; defaults: Record<string, unknown> }) => ReactNode }) => ReactNode;
const relatedScopes = new Map<string, RelatedScope>(); const narrowed = new Map<string, (recordId: string) => boolean>();
/** `useNarrowed` is a hook: while it says yes, the counts on the tabs are left out, because they count everything. */
export function registerRelatedScope(object: string, scope: RelatedScope, useNarrowed: (recordId: string) => boolean) { relatedScopes.set(object, scope); narrowed.set(object, useNarrowed); }
const notNarrowed = () => false;
export function useRelatedNarrowed(object: string, recordId: string): boolean { return (narrowed.get(object) ?? notNarrowed)(recordId); }
export const relatedScopeFor = (object: string): RelatedScope | undefined => relatedScopes.get(object);
/** Tabs of the general record page that this record type does not show, because the same list stands on another page. */
const tabsLeftOut = new Map<string, { keys: string[]; useWhen: (record: import('../lib/types').RecordRow | undefined) => boolean }>();
/** `useWhen` is a hook: it says for this record and person whether the other page is open to them. Otherwise the lists stay. */
export function registerTabsLeftOut(object: string, keys: string[], useWhen: (record: import('../lib/types').RecordRow | undefined) => boolean) { tabsLeftOut.set(object, { keys, useWhen }); }
const never = () => false;
export function useTabsLeftOut(object: string, record: import('../lib/types').RecordRow | undefined): string[] { const rule = tabsLeftOut.get(object); const yes = (rule?.useWhen ?? never)(record); return rule && yes ? rule.keys : []; }
export function registerRecordLayout(object: string, groups: RecordGroup[]) { recordLayouts.set(object, groups); }
/** How each place of a record stands, in a word beside its name: "3 of 8", "1 late". The hook asks once for all of them; a place without a word says nothing. */
export interface PlaceState { words: string; tone?: 'late' | 'warn' | 'new' }
export type PlaceStates = Record<string, PlaceState | undefined>;
const placeStates = new Map<string, (record: import('../lib/types').RecordRow) => PlaceStates>(); const noStates = () => ({});
export const registerPlaceStates = (object: string, use: (record: import('../lib/types').RecordRow) => PlaceStates) => { placeStates.set(object, use); };
export const placeStatesOf = (object: string) => placeStates.get(object) ?? noStates;
/** A button inside one section of a record's form, such as “Copy from member” (ELIG-002). It reads and fills the form's fields. */
export type SectionAction = (form: FormInstance) => ReactNode;
const sectionActions = new Map<string, SectionAction>();
export const registerSectionAction = (object: string, section: string, action: SectionAction) => { sectionActions.set(`${object}:${section}`, action); };
export const sectionActionFor = (object: string, section: string) => sectionActions.get(`${object}:${section}`);

export const layoutFor = (object: string): RecordGroup[] | undefined => recordLayouts.get(object);
/** Tabs and places of a record page that moved or got another name: the old one, as it stands in an address (`tab`, or `tab#place` for a place inside a tab), and the
 *  tab that holds it now. Links in emails, tasks and notices that were written before keep arriving. A page that moves or renames a tab adds its line here. */
const movedTabs = new Map<string, Record<string, string>>();
export function registerMovedTabs(object: string, moved: Record<string, string>) { movedTabs.set(object, { ...movedTabs.get(object), ...moved }); }
/** The tab an address asks for, in today's names. An address that names only a group (`?group=`, the way before `?tab=`) asks for that group. */
export function tabAsked(object: string, tab: string | null, place: string, group: string | null): string | null {
  const moved = movedTabs.get(object) ?? {}; const asked = tab ?? group; if (!asked) return null;
  return moved[`${asked}${place}`] ?? moved[asked] ?? asked;
}
export const extrasFor = (object: string): ExtrasFn[] => [...(recordExtras.get('*') ?? []), ...(recordExtras.get(object) ?? [])];

export interface NavItem { key: string; label: string; path: string; group: string; icon?: ReactNode; permission?: string; order?: number }

const routes: ModuleRoute[] = [];
const navItems: NavItem[] = [];

export function registerModule(module: { routes?: ModuleRoute[]; nav?: NavItem[] }) {
  routes.push(...(module.routes ?? []));
  navItems.push(...(module.nav ?? []));
}
export const moduleRoutes = () => routes;
/** Areas that belong to one module of the agency's package. A screen of a module the agency never had stays out of the menu; one that ended stays, to be read. Two permissions joined by & are both needed. */
const AREA: Array<[RegExp, string]> = [
  [/^\/workforce\/staff$/, ''], [/^\/(workforce|admin\/time-cards)/, 'workforce'], [/^\/(forms|notes|clinical|supervision|setup\/forms|admin\/medications|admin\/prescribing|prescriptions)(\/|$)/, 'clinical'], [/^\/billing(\/|$)/, 'billing'], [/^\/eligibility(\/|$)/, 'eligibility'], [/^\/(calendar|admin\/scheduling)(\/|$)/, 'scheduling'], [/^\/admin\/video-visits/, 'telehealth'],
  [/^\/(inbox|chat|messages)(\/|$)/, 'messaging'], [/^\/(approvals|setup\/(workflows|automation|approvals))(\/|$)/, 'workflow'], [/^\/exchange(\/|$)/, 'exchange'], [/^\/crm\//, 'crm'], [/^\/admin\/assistant/, 'assistant'], [/^\/admin\/member-app/, 'portal'], [/^\/foster(\/|$)/, 'foster'],
];
export const areaOf = (path: string): string | undefined => { const m = AREA.find(([p]) => p.test(path))?.[1]; return m ? `module.${m}` : undefined; };
export const moduleNav = (): NavItem[] => [...navItems.map((n) => ({ ...n, permission: [areaOf(n.path), n.permission].filter(Boolean).join('&') || undefined })), ...routes.map((r) => (r.path.startsWith('/') ? r.path : `/${r.path}`)).filter((path) => !path.includes(':') && areaOf(path) && !navItems.some((n) => n.path === path)).map((path) => ({ key: path, label: '', path, group: '', permission: areaOf(path) }))];
export const hasRoute = (path: string) => routes.some((r) => r.path === path || r.path === `${path}/*`);
