// What the assistant can do through the app's own routes. Every staff route is listed here once: something it calls itself (`route`), something the
// person finishes on a card in the chat (`card`: files, links, codes, passwords, signatures, their own decisions), or, only when no person does it at a
// screen, with one of a few fixed reasons (`skip`). test/assistant/catalog.test.ts refuses a new route that is in none. The input of a route is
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
  card?: CardSpec;
  /** The card, only when the assistant sends this field. */
  cardWith?: string;
}
/** What the person gives on the card. The assistant never sees or sends it; with `fill` it may suggest words, which the person sees and can change. */
export interface Ask { key: string; label: string; kind: 'secret' | 'text' | 'long' | 'date' | 'choice' | 'check' | 'file'; options?: Array<[string | boolean, string]>; optional?: true; fill?: true; accept?: string; max?: number;
  /** A picklist whose values are the options. */ list?: string; /** Several files, sent as page1, page2 and so on. */ many?: true;
  /** Confirmed on the card before the button works, and not sent: the route takes the step itself as the confirmation. */ local?: true; /** Left empty it takes away what was there. */ clears?: true }
/** What the person sees of the answer, once, on their own card. Several keys: the first that has a value. */
export interface Show { key: string | string[]; label: string; kind: 'link' | 'code' | 'text'; /** What stands before the value to make it an address. */ before?: string }
/** A step that the person's own browser runs with their own session, from a card in the chat. What it takes and what comes back stays between the
 *  browser and the route: the assistant learns that it was done, and only the ids and counts named in `tell`. */
export interface CardSpec {
  does: 'file' | 'link' | 'sign' | 'decide' | 'upload' | 'secret' | 'go'; button: string; asks?: Ask[]; show?: Show[]; tell?: string[];
  /** How a chosen file goes to the route: in a form (usual), as it is, or as text in a JSON field. */
  send?: 'form' | 'raw' | 'text';
  /** Where the answer holds an address that opens at once in a new tab. */
  go?: string;
  /** One line on the card: what the person must know before the click and cannot see elsewhere. */
  note?: string;
  /** The answer holds the file as text: where its name and its words stand (a dot goes inside), instead of being a file itself. */
  save?: { name?: string; text: string };
  /** Steps that the browser itself takes part in (web/src/modules/assistant/browser.ts). */
  browser?: 'push_on' | 'push_off' | 'calendar_account' | 'table';
  /** The person does it on a page, which opens at once: no card. `button` is then what opens (“Opened the document”). */
  page?: string;
}
/** The only reasons to leave a route out. None of them is something a person does. */
export const SKIP_REASONS = {
  webhook: 'another service calls it', worker: 'a worker or the system runs it', telemetry: 'the browser reports a fault', live: 'a signal of a page or live room that is open', development: 'does not exist on a real server',
  recipient: 'the page of somebody outside, who comes with their own link', own_way: 'the assistant does the same in its own way', no_screen: 'no screen offers it', by_itself: 'runs by itself behind a step the person takes',
} as const;
export type SkipReason = keyof typeof SKIP_REASONS;
export interface RouteSkip { method: string; path: string; why: SkipReason }
export const routeActions: RouteAction[] = []; export const routeSkips: RouteSkip[] = [];
const split = (route: string) => { const [method, path] = route.split(' ') as [string, string]; return { method, path }; };

/** Lists a route: 'POST /api/…', the action's name (verb_noun), its title, how far it goes, and when to use it. */
export function route(at: string, name: string, title: string, effect: ActionEffect, description: string, more: Pick<RouteAction, 'fields' | 'input' | 'contacts' | 'card' | 'cardWith'> = {}): void { routeActions.push({ ...split(at), name, title, effect, description, ...more }); }
/** A route that the person finishes on a card in the chat. `more.input` is the schema of a form that is sent as fields. */
export function card(at: string, name: string, title: string, description: string, spec: CardSpec, more: Pick<RouteAction, 'fields' | 'input' | 'contacts'> = {}): void { routeActions.push({ ...split(at), name, title, effect: spec.does === 'file' || spec.page ? 'read' : 'final', description, card: spec, ...more }); }
/** A named action that the person finishes on a card, for the same reasons. */
export const actionCards = new Map<string, CardSpec>();
export const actionCard = (name: string, spec: CardSpec): void => { actionCards.set(name, spec); };
/** Named actions that are not offered, with the same few reasons, or because the words belong to nobody but their author. test/assistant/catalog.test.ts holds the whole list. */
export const hiddenActions: Record<string, SkipReason | 'closed'> = {
  /* The heartbeat of a writing window, and the lists of what was opened and searched for. */ hold_pen: 'by_itself', release_pen: 'by_itself', remember_record: 'by_itself', remember_search: 'by_itself',
  /* The keys and the outbox of a person's own device. */ register_offline_device: 'by_itself', unlock_offline_device: 'by_itself', send_offline_items: 'by_itself',
  /* No screen offers these. */ get_lead_score: 'no_screen', get_scoring_rules: 'no_screen', save_scoring_rules: 'no_screen', save_migration_wave: 'no_screen', make_visit_available_offline: 'no_screen', end_offline_visits: 'no_screen', get_offline_item: 'no_screen', decide_offline_item: 'no_screen',
  /* Psychotherapy notes are open to their author alone; no AI reads one. The page opens from the chat, and a new note is typed on a card. */ list_psychotherapy_notes: 'closed', delete_psychotherapy_note: 'closed', record_psychotherapy_authorization: 'closed', release_psychotherapy_note: 'closed',
};
/** A route that no person uses at a screen. */
export function skip(why: SkipReason, ...at: string[]): void { for (const a of at) routeSkips.push({ ...split(a), why }); }
/** The fields beside a file: each one text, with what it means. */
export const takes = (fields: Record<string, string>, required: string[] = []): Record<string, unknown> => ({ type: 'object', properties: Object.fromEntries(Object.entries(fields).map(([k, description]) => [k, { type: 'string', description }])), required });
export const FILE = (label = 'File', accept?: string, key = 'file'): Ask => ({ key, label, kind: 'file', ...(accept ? { accept } : {}) });
export const YES = (key: string, label: string): Ask => ({ key, label, kind: 'check' });

export interface RouteInput { method: string; path: string; body?: Record<string, unknown>; query?: Record<string, unknown>; keys?: string[] }
let inputs: Map<string, RouteInput> | null = null;
export function inputOf(method: string, path: string): RouteInput | undefined {
  inputs ??= new Map((routeInputs as unknown as RouteInput[]).map((r) => [`${r.method} ${r.path}`, r])); return inputs.get(`${method} ${path}`);
}
