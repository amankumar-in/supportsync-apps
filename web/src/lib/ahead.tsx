// Pages and tabs come in files of their own, so that the first page is not kept waiting for all the others. So that nobody waits for
// them later either, a page is loaded as soon as the pointer or the keyboard rests on a link to it, and the parts of a record while the
// browser has nothing to do. Precedent: Linear, where a page is there by the time it is opened.
import { Skeleton } from 'antd';
import { lazy as reactLazy, Suspense, type ComponentType, type LazyExoticComponent } from 'react';
import { matchPath } from 'react-router';

type Load = () => Promise<unknown>;
const pages = new WeakMap<object, Load>(); const parts: Load[] = [];

/** Like React's own `lazy`, and it can be loaded before it is shown. Module files take it from here. */
// eslint-disable-next-line @typescript-eslint/no-explicit-any -- the same type as React's
export function lazy<T extends ComponentType<any>>(load: () => Promise<{ default: T }>): LazyExoticComponent<T> {
  const page = reactLazy(load); pages.set(page, load); return page;
}

/** A tab or a panel of a page. It loads when it is first shown, or earlier while the browser is idle; the rest of the page stays. */
type PropsOf<T> = T extends ComponentType<infer P> ? P & object : never;
export function later<M, K extends keyof M>(load: () => Promise<M>, name: K, quiet = false): ComponentType<PropsOf<M[K]>> {
  type P = PropsOf<M[K]>; const Part = reactLazy(() => load().then((m) => ({ default: m[name] as ComponentType<P> }))) as unknown as ComponentType<P>; parts.push(load);
  return function Later(props: P) { return <Suspense fallback={quiet ? null : <Skeleton active />}><Part {...props} /></Suspense>; };
}

const saves = () => Boolean((navigator as { connection?: { saveData?: boolean } }).connection?.saveData);
const done = new Set<object>();
/** Loads the page behind an address, once. A failed try is left to the page itself, which says so and offers to try again. */
export function loadPage(path: string, routes: Array<{ path: string; element: object }>): void {
  const route = routes.find((r) => matchPath(`/${r.path.replace(/^\//, '')}`, path)); if (!route || done.has(route.element) || saves()) return;
  done.add(route.element); void pages.get(route.element)?.().catch(() => done.delete(route.element));
}

/** Loads the parts of the records one after another, each when the browser is idle. Returns what stops it. */
export function loadParts(): () => void {
  if (saves()) return () => undefined; let stopped = false; const idle = window.requestIdleCallback ?? ((run: () => void) => window.setTimeout(run, 200));
  const next = () => { const load = parts[0]; if (stopped || !load) return; void load().then(() => { parts.shift(); idle(next); }, () => undefined); };
  const timer = window.setTimeout(() => idle(next), 1500); return () => { stopped = true; window.clearTimeout(timer); };
}
