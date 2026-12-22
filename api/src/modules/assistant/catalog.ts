// What the assistant can do through the app's own routes. Every staff route is listed here once, as something it may call or
// with the reason it may not (test/assistant/catalog.test.ts refuses a new route that is in neither). The input of a route is
// never written here: it is read from the route's own check (route-inputs.json, npm run assistant:inputs).
import type { ActionEffect } from '../../platform/actions.js';
import routeInputs from './route-inputs.json' with { type: 'json' };

export interface RouteAction {
  method: string; path: string; name: string; title: string; effect: ActionEffect; description: string;
  /** What a field means where its name does not say it. */
  fields?: Record<string, string>;
  /** JSON schema of the body, only where the route's own check could not be read. */
  input?: Record<string, unknown>;
  /** Reaches a member or someone acting for them. Refused for a member with a safety hold. */
  contacts?: boolean;
  /** The only values the assistant may send for a field, when the route also does something that is the person's own act. */
  only?: Record<string, string[]>;
}
export interface RouteSkip { method: string; path: string; why: string }
export const routeActions: RouteAction[] = []; export const routeSkips: RouteSkip[] = [];
const split = (route: string) => { const [method, path] = route.split(' ') as [string, string]; return { method, path }; };

/** Lists a route: 'POST /api/…', the action's name (verb_noun), its title, how far it goes, and when to use it. */
export function route(at: string, name: string, title: string, effect: ActionEffect, description: string, more: Pick<RouteAction, 'fields' | 'input' | 'contacts' | 'only'> = {}): void { routeActions.push({ ...split(at), name, title, effect, description, ...more }); }
/** A route the assistant does not call, and why. */
export function skip(why: string, ...at: string[]): void { for (const a of at) routeSkips.push({ ...split(a), why }); }

export interface RouteInput { method: string; path: string; body?: Record<string, unknown>; query?: Record<string, unknown>; keys?: string[] }
let inputs: Map<string, RouteInput> | null = null;
export function inputOf(method: string, path: string): RouteInput | undefined {
  inputs ??= new Map((routeInputs as unknown as RouteInput[]).map((r) => [`${r.method} ${r.path}`, r])); return inputs.get(`${method} ${path}`);
}
