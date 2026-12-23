// Screens with their own design (calendar, billing workbench, setup and so on) register here.
// Record types without a dedicated screen use the generic list and record pages.
import { Fragment } from 'react';
import type { ComponentType, LazyExoticComponent, ReactNode } from 'react';

export interface ModuleRoute { path: string; element: LazyExoticComponent<ComponentType> | ComponentType }
export interface RecordExtras { tabs?: Array<{ key: string; label: ReactNode; children: ReactNode }>; actions?: ReactNode; banner?: ReactNode; head?: RecordHead }
/** What a record type puts in its own head: a picture, the line under the name, and its actions. `buttons` stand on the page (the last one is the
 *  main one); with a head of its own, every other action of the record goes into the menu, Edit included. */
export interface RecordHead { photo?: ReactNode; status?: ReactNode; about?: ReactNode; buttons?: ReactNode; folded?: ReactNode }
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
export interface ListColumn { title: string; useValues: (ids: string[]) => ((id: string) => ReactNode) | null }
const listColumns = new Map<string, ListColumn>();
export function registerListColumn(object: string, column: ListColumn) { listColumns.set(object, column); }
export const listColumnFor = (object: string): ListColumn | undefined => listColumns.get(object);
/** Groups a record page's tabs into a few top-level sections (like Epic or Salesforce): each group lists tab keys
 *  ("details", "history", "rel-<object>-<field>" for related lists, or a module's tab key). Tabs left out of every
 *  group are hidden, so a module's duplicate list can be retired here. */
export interface RecordGroup { key: string; label: string; tabs: string[]; labels?: Record<string, string> }
const recordLayouts = new Map<string, RecordGroup[]>();
export function registerRecordLayout(object: string, groups: RecordGroup[]) { recordLayouts.set(object, groups); }
export const layoutFor = (object: string): RecordGroup[] | undefined => recordLayouts.get(object);
export const extrasFor = (object: string): ExtrasFn[] => [...(recordExtras.get('*') ?? []), ...(recordExtras.get(object) ?? [])];

export interface NavItem { key: string; label: string; path: string; group: string; icon?: ReactNode; permission?: string; order?: number }

const routes: ModuleRoute[] = [];
const navItems: NavItem[] = [];

export function registerModule(module: { routes?: ModuleRoute[]; nav?: NavItem[] }) {
  routes.push(...(module.routes ?? []));
  navItems.push(...(module.nav ?? []));
}
export const moduleRoutes = () => routes;
export const moduleNav = () => navItems;
export const hasRoute = (path: string) => routes.some((r) => r.path === path || r.path === `${path}/*`);
