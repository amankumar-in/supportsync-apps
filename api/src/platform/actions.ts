// One server action per user task, described so a person's screen and the AI both call the same thing. An action names
// what it does, the whole shape of its input, who may run it, and how far its effect goes. The rules live here and in the
// modules it calls, never only on a screen. Precedent: Salesforce invocable actions, which flows, buttons and Agentforce share.
import { z } from 'zod';
import { assertCan, mayStill, type Ctx } from '../lib/context.js';
import { HttpError, notFound } from '../lib/errors.js';

/** read: changes nothing. draft: makes something a person still reviews. change: saves to a record and can be changed back.
 *  final: signs, submits, sends, bills, deletes or reaches someone outside. */
export type ActionEffect = 'read' | 'draft' | 'change' | 'final';
export interface ActionDef<S extends z.ZodObject = z.ZodObject> {
  /** Verb first, in snake case: read_insurance_card. */
  name: string; title: string; description: string; effect: ActionEffect;
  /** Every permission named here is needed. The action's own code checks what depends on the record. */
  permission: string[];
  /** Work the agency must do by law or contract: it stays possible when its module is not in the package. The person's role still decides. */
  duty?: true;
  input: S;
  run: (ctx: Ctx, input: z.output<S>) => Promise<unknown>;
}
const actions = new Map<string, ActionDef>();

/** A refusal that names the field to fix, so a form can mark it and the AI can ask for it. */
export function fieldError(path: string, message: string): HttpError {
  const error = new HttpError(400, 'invalid_input', message);
  (error as HttpError & { fields?: Array<{ path: string; message: string }> }).fields = [{ path, message }];
  return error;
}

export function defineAction<S extends z.ZodObject>(def: ActionDef<S>): ActionDef<S> {
  if (!/^[a-z]+(_[a-z]+)+$/.test(def.name)) throw new Error(`Action name “${def.name}”: use a verb and a noun in snake case`);
  if (actions.has(def.name)) throw new Error(`Action “${def.name}” is defined twice`);
  for (const [key, field] of Object.entries(def.input.shape)) if (!(field as z.ZodType).description) throw new Error(`Action “${def.name}”: describe the input “${key}”`);
  actions.set(def.name, def as unknown as ActionDef);
  return def;
}

export async function runAction(ctx: Ctx, name: string, raw: unknown): Promise<unknown> {
  const action = actions.get(name);
  if (!action) throw notFound('Action');
  for (const permission of action.permission) if (!(action.duty && mayStill(ctx, permission))) assertCan(ctx, permission);
  return action.run(ctx, action.input.parse(raw ?? {}));
}

export const actionEffect = (name: string): ActionEffect | null => actions.get(name)?.effect ?? null;

export const allActions = (): ActionDef[] => [...actions.values()];

export interface ActionInfo { name: string; title: string; description: string; effect: ActionEffect; input: unknown }
/** The actions this person may run, each with its input as JSON schema. */
export const actionsFor = (ctx: Ctx): ActionInfo[] => [...actions.values()].filter((a) => a.permission.every((p) => (a.duty ? mayStill(ctx, p) : ctx.can(p))))
  .map((a) => ({ name: a.name, title: a.title, description: a.description, effect: a.effect, input: z.toJSONSchema(a.input, { io: 'input', unrepresentable: 'any' }) }));
