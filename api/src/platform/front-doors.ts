// Where a record is saved from outside its own screen (the general record page, lists, the assistant, the agency's API), it takes
// the same path as on that screen. A record type whose screen does more than keep the fields names that path here.
import type { Ctx } from '../lib/context.js';
import { createRecord, updateRecord } from './engine.js';
import type { RecordRow } from './types.js';

interface Door {
  create?: (ctx: Ctx, values: Record<string, unknown>) => Promise<RecordRow>;
  update?: (ctx: Ctx, id: string, patch: Record<string, unknown>, options: { version?: string; reason?: string }) => Promise<RecordRow>;
}
const doors = new Map<string, Door>();
export const registerDoor = (object: string, door: Door): void => { doors.set(object, door); };

/** This record type is saved by a step of its own, which takes more than its fields. */
export const hasDoor = (object: string, how: 'create' | 'update'): boolean => Boolean(doors.get(object)?.[how]);
export const createFromOutside = (ctx: Ctx, object: string, values: Record<string, unknown>, options: { reason?: string } = {}) =>
  doors.get(object)?.create?.(ctx, values) ?? createRecord(ctx, object, values, options);
export const updateFromOutside = (ctx: Ctx, object: string, id: string, patch: Record<string, unknown>, options: { version?: string; reason?: string; was?: Record<string, unknown> } = {}) =>
  doors.get(object)?.update?.(ctx, id, patch, options) ?? updateRecord(ctx, object, id, patch, options);
