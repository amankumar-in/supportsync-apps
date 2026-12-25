// A form sends back fields that only the product sets, and the engine leaves them as they are without a word. The assistant sends only what it wants to change, so there a value
// that would be left out is refused with a sentence. Otherwise its card says done and nothing happened (R-2927).
import type { Ctx } from '../lib/context.js';
import { HttpError } from '../lib/errors.js';
import { assistantScope } from '../modules/assistant/scope.js';
import { ALARM_BY_PERSON, isAlarm } from './alarm.js';
import { getRecord, objectFor, seesField } from './engine.js';
import { hasDoor } from './front-doors.js';

const none = (v: unknown) => v === null || v === undefined || v === '' || (Array.isArray(v) && !v.length);
const plain = (v: unknown): string => (v instanceof Date ? v.toISOString() : typeof v === 'object' ? JSON.stringify(v) : String(v));
const same = (a: unknown, b: unknown) => (none(a) && none(b)) || (!none(a) && !none(b) && plain(a) === plain(b));
const refused = (message: string) => new HttpError(400, 'not_changed', message);

/** Refuses a save of the assistant that would leave out a value or change nothing. Everybody else's save goes on as before. */
export async function assertAllKept(ctx: Ctx, object: string, values: Record<string, unknown>, id?: string): Promise<void> {
  if (!assistantScope() || hasDoor(object, id ? 'update' : 'create')) return;
  const o = await objectFor(ctx, object); const row = id ? await getRecord(ctx, object, id) : null; const keys = Object.keys(values).filter((k) => !k.startsWith('_') && k !== 'id' && values[k] !== undefined);
  const now = (key: string, start?: unknown) => (row ? row[key] : start);
  for (const key of keys) {
    if (key === 'owner_id') continue; const field = o.fields.find((f) => f.key === key); if (!field) throw refused(`Nothing was saved: ${o.label} has no field “${key}”.`);
    const closed = field.readOnly || field.sql || key === 'sensitive_tags' || (row && field.sensitive && !seesField(ctx, field, true)); if (!closed || same(now(key, field.default), values[key])) continue;
    if (row && isAlarm(row)) throw refused(ALARM_BY_PERSON); throw refused(`Nothing was saved: ${field.label} is not changed here. It has a step of its own, or the product sets it.`);
  }
  if (row && (!keys.length || keys.every((k) => same(row[k], values[k])))) throw refused('Nothing to change: the record already says this.');
}
