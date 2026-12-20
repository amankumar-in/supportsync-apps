// Screens with their own design (calendar, billing workbench, setup and so on) register here.
// Record types without a dedicated screen use the generic list and record pages.
import type { ComponentType, LazyExoticComponent, ReactNode } from 'react';

export interface ModuleRoute { path: string; element: LazyExoticComponent<ComponentType> | ComponentType }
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
