// One server action per user task, described so a person's screen and the AI both call the same thing. An action names
// what it does, the whole shape of its input, who may run it, and how far its effect goes. The rules live here and in the
// modules it calls, never only on a screen. Precedent: Salesforce invocable actions, which flows, buttons and Agentforce share.
import { z } from 'zod';
import { assertCan, mayStill } from '../lib/context.js';
import { notFound } from '../lib/errors.js';
const actions = new Map();
export { fieldError } from '../lib/errors.js';
export function defineAction(def) {
    if (!/^[a-z]+(_[a-z]+)+$/.test(def.name))
        throw new Error(`Action name “${def.name}”: use a verb and a noun in snake case`);
    if (actions.has(def.name))
        throw new Error(`Action “${def.name}” is defined twice`);
    for (const [key, field] of Object.entries(def.input.shape))
        if (!field.description)
            throw new Error(`Action “${def.name}”: describe the input “${key}”`);
    actions.set(def.name, def);
    return def;
}
export async function runAction(ctx, name, raw) {
    const action = actions.get(name);
    if (!action)
        throw notFound('Action');
    for (const permission of action.permission)
        if (!(action.duty && mayStill(ctx, permission)))
            assertCan(ctx, permission);
    return action.run(ctx, action.input.parse(raw ?? {}));
}
export const actionEffect = (name) => actions.get(name)?.effect ?? null;
export const allActions = () => [...actions.values()];
/** The actions this person may run, each with its input as JSON schema. */
export const actionsFor = (ctx) => [...actions.values()].filter((a) => a.permission.every((p) => (a.duty ? mayStill(ctx, p) : ctx.can(p))))
    .map((a) => ({ name: a.name, title: a.title, description: a.description, effect: a.effect, input: z.toJSONSchema(a.input, { io: 'input', unrepresentable: 'any' }) }));
