// Which answers on a note or form the assistant wrote, so that the person sees what to check (TELE-223). A mark goes away when a
// person changes that answer. Signing the note or form is the person's confirmation of all of it.
import { z } from 'zod';
import { query } from '../../db/client.js';
import { now } from '../../lib/clock.js';
import { defineAction } from '../../platform/actions.js';
import { registerDdl } from '../../platform/ddl.js';
import { getRecord, onRecordEvent } from '../../platform/engine.js';
import { assistantScope } from './scope.js';

registerDdl(`create table if not exists assistant_filled (agency_id uuid not null references agency(id) on delete cascade, object text not null, record_id uuid not null, fields jsonb not null, updated_at timestamptz not null, primary key (object, record_id))`);

/** The text a person signs for, by record type. A field that holds many answers is followed answer by answer. */
const WATCHED: Record<string, { fields: string[]; answers?: string }> = {
  note: { fields: ['narrative', 'member_response', 'plan', 'diagnosis_code', 'service_code'], answers: 'content' }, form_response: { fields: [], answers: 'answers' }, plan_form: { fields: [], answers: 'entries' },
};
const flat = (object: string, v: unknown): Record<string, unknown> => { const o = v && typeof v === 'object' ? (v as Record<string, unknown>) : {}; return object === 'plan_form' ? { ...(o.text as object), ...(o.checks as object) } : o; };
const empty = (v: unknown) => v === null || v === undefined || v === '' || (Array.isArray(v) && !v.length);

onRecordEvent(async ({ type, ctx, object, record, changes }) => {
  const w = WATCHED[object]; if (!w || (type !== 'created' && type !== 'updated')) return; const touched: Array<[string, unknown]> = w.fields.filter((f) => changes[f]).map((f) => [f, changes[f]!.to]);
  if (w.answers && changes[w.answers]) { const from = flat(object, changes[w.answers]!.from); const to = flat(object, changes[w.answers]!.to); for (const k of new Set([...Object.keys(from), ...Object.keys(to)])) if (JSON.stringify(from[k] ?? null) !== JSON.stringify(to[k] ?? null)) touched.push([k, to[k]]); }
  if (!touched.length) return; const mine = Boolean(assistantScope()); const [row] = await query<{ fields: Record<string, string> }>(`select fields from assistant_filled where object = $1 and record_id = $2`, [object, record.id]); if (!mine && !row) return;
  const fields = { ...(row?.fields ?? {}) }; for (const [k, v] of touched) { if (mine && !empty(v)) fields[k] = now().toISOString(); else delete fields[k]; }
  await query(`insert into assistant_filled (agency_id, object, record_id, fields, updated_at) values ($1, $2, $3, $4, $5) on conflict (object, record_id) do update set fields = excluded.fields, updated_at = excluded.updated_at`, [ctx.agency.id, object, record.id, JSON.stringify(fields), now()]);
});

/** The names of the answers on one record that the assistant wrote and nobody has changed. */
export async function marksOn(object: string, id: string): Promise<string[]> { const [row] = await query<{ fields: Record<string, string> }>(`select fields from assistant_filled where object = $1 and record_id = $2`, [object, id]); return Object.keys(row?.fields ?? {}); }

defineAction({
  name: 'get_assistant_answers', title: 'Get answers the assistant wrote', effect: 'read', permission: [], description: 'The answers on a note, form or plan form that the assistant filled in and nobody has changed since.',
  input: z.object({ record_type: z.enum(['note', 'form_response', 'plan_form']).describe('The kind of record.'), id: z.uuid('Record is required.').describe('The record.') }),
  run: async (ctx, i) => { await getRecord(ctx, i.record_type, i.id); const [row] = await query<{ fields: Record<string, string> }>(`select fields from assistant_filled where agency_id = $1 and object = $2 and record_id = $3`, [ctx.agency.id, i.record_type, i.id]); return { fields: Object.keys(row?.fields ?? {}) }; },
});
