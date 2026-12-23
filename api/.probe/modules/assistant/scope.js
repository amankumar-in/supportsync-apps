// Marks work the assistant is doing for a person. Inside it the person's own session is used, restricted records stay closed
// (PLAT-255, PLAT-275: they are never sent to an AI provider) and the audit trail says that the assistant did it.
import { AsyncLocalStorage } from 'node:async_hooks';
const scope = new AsyncLocalStorage();
export const asAssistant = (s, work) => scope.run(s, work);
export const assistantScope = () => scope.getStore();
/** Permissions the assistant never uses, whatever the person holds. */
export const CLOSED_TO_ASSISTANT = ['phi.sensitive', 'phi.break_glass'];
