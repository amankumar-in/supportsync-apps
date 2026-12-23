import routeInputs from './route-inputs.json' with { type: 'json' };
export const routeActions = [];
export const routeSkips = [];
const split = (route) => { const [method, path] = route.split(' '); return { method, path }; };
/** Lists a route: 'POST /api/…', the action's name (verb_noun), its title, how far it goes, and when to use it. */
export function route(at, name, title, effect, description, more = {}) { routeActions.push({ ...split(at), name, title, effect, description, ...more }); }
/** A route the assistant does not call, and why. */
export function skip(why, ...at) { for (const a of at)
    routeSkips.push({ ...split(a), why }); }
let inputs = null;
export function inputOf(method, path) {
    inputs ??= new Map(routeInputs.map((r) => [`${r.method} ${r.path}`, r]));
    return inputs.get(`${method} ${path}`);
}
