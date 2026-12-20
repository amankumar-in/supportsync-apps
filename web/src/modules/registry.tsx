// Screens with their own design (calendar, billing workbench, setup and so on) register here.
// Record types without a dedicated screen use the generic list and record pages.
import type { ComponentType, LazyExoticComponent, ReactNode } from 'react';

export interface ModuleRoute { path: string; element: LazyExoticComponent<ComponentType> | ComponentType }
export interface RecordExtras { tabs?: Array<{ key: string; label: ReactNode; children: ReactNode }>; actions?: ReactNode; banner?: ReactNode }
type ExtrasFn = (record: import('../lib/types').RecordRow, def: import('../lib/types').ObjectDef) => RecordExtras;
const recordExtras = new Map<string, ExtrasFn[]>();
/** Adds buttons, banners or tabs to the record page of one record type ("*" for every type). */
export function registerRecordExtras(object: string, fn: ExtrasFn) {
  recordExtras.set(object, [...(recordExtras.get(object) ?? []), fn]);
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
export const moduleNav = () => navItems;
export const hasRoute = (path: string) => routes.some((r) => r.path === path || r.path === `${path}/*`);
