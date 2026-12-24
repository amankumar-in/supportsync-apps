// What a condition, an action or a text of a rule or an approval may read: the record, and each record it links to that is named in it.
import { query } from '../../db/client.js';
import { isUuid, type Ctx } from '../../lib/context.js';
import { ifMissing } from '../../lib/errors.js';
import { getRecord } from '../../platform/engine.js';
import { getObject } from '../../platform/registry.js';
import type { ActionEnv } from './actions.js';
import type { Scope, TriggerEvent } from './conditions.js';

export async function recordScope(ctx: Ctx, object: string, record: Record<string, unknown>, uses: unknown, event?: TriggerEvent, /** A person who tries it out: linked records are read with their own access, and one that is closed to them counts as empty. */ reader?: Ctx): Promise<{ scope: Scope; relatedObjects: ActionEnv['relatedObjects'] }> {
  const def = getObject(object);
  const text = JSON.stringify(uses ?? null);
  const related: Record<string, Record<string, unknown> | null> = {};
  const relatedObjects: ActionEnv['relatedObjects'] = {};
  for (const field of def?.fields ?? []) {
    if (field.type !== 'lookup' || !field.ref || !field.key.endsWith('_id')) continue;
    const alias = field.key.slice(0, -3);
    if (!text.includes(`${alias}.`) && !text.includes(`"${alias}"`)) continue;
    const value = record[field.key];
    related[alias] = isUuid(value) ? await getRecord(reader ?? ctx, field.ref, value, reader ? {} : { system: true }).catch(ifMissing(null)) : null;
    if (related[alias]) relatedObjects[alias] = { object: field.ref, id: value as string };
  }
  if (text.includes('owner.') && typeof record.owner_id === 'string') {
    const [owner] = await query<{ id: string; name: string; email: string }>(`select id, name, email from "user" where id = $1`, [record.owner_id]);
    related.owner = owner ?? null;
  }
  return { scope: { record, previous: event?.previous ?? null, changes: event?.changes ?? {}, related, vars: { agency: { name: ctx.agency.name } } }, relatedObjects };
}
