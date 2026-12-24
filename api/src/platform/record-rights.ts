// What a role may do with the records of one type beyond opening and changing them: take them out as a file, print them, decide approvals about them.
// Precedent: the object permissions of the leading CRM, where export and print are given apart from read. "Export lists and reports" stays the switch
// over all of it; the right of the record type says for which records.
import type { Ctx } from '../lib/context.js';
import { forbidden } from '../lib/errors.js';
import { getObject } from './registry.js';

type May = Pick<Ctx, 'can'>;
export const mayExport = (ctx: May, object: string): boolean => ctx.can('data.export') && (!getObject(object) || ctx.can(`${object}.export`));
export const mayPrint = (ctx: May, object: string): boolean => !getObject(object) || ctx.can(`${object}.print`);
export const mayApprove = (ctx: May, object: string): boolean => !getObject(object) || ctx.can(`${object}.approve`);
const plural = (object: string) => getObject(object)?.plural.toLowerCase() ?? 'these records';
export function assertExport(ctx: May, ...objects: string[]): void { for (const o of objects) if (!mayExport(ctx, o)) throw forbidden(`Your role does not allow you to export ${plural(o)}.`); }
export function assertPrint(ctx: May, object: string): void { if (!mayPrint(ctx, object)) throw forbidden(`Your role does not allow you to print ${plural(object)}.`); }
export function assertApprove(ctx: May, object: string): void { if (!mayApprove(ctx, object)) throw forbidden(`Your role does not allow you to approve ${plural(object)}.`); }

/** The rights a role has beside what it had when they were not asked for: whoever exported, printed and approved goes on doing so. */
export const rightsBeside = (permissions: string[], objects: Array<{ key: string; everyoneViews?: boolean }>): string[] => { const has = new Set(permissions); const out = has.has('data.export');
  return objects.filter((o) => o.everyoneViews || has.has(`${o.key}.view`)).flatMap((o) => [...(out ? [`${o.key}.export`, `${o.key}.print`] : []), `${o.key}.approve`]); };
