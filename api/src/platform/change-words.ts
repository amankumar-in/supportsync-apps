// The audit trail holds no long free text (MEMB-232): it says that such a field changed, and the words stay beside the record, where
// its history reads them. The same split as Salesforce field history, which keeps long text values out. The words take the tags of
// their record like a note's earlier wordings do (db/tags.ts), so a restricted record's stay closed.
import { randomUUID } from 'node:crypto';
import { query } from '../db/client.js';
import { registerDdl } from './ddl.js';
import type { FieldDef } from './types.js';

registerDdl(
  `create table if not exists change_words (id uuid primary key default gen_random_uuid(), agency_id uuid not null references agency(id) on delete cascade, object text not null, record_id text not null, from_words text, to_words text)`,
);

/** What the audit trail says in place of the words. */
export const KEPT_WORDS = '(text)';
type Pair = { from?: unknown; to?: unknown; words?: string };
type Changes = Record<string, { from: unknown; to: unknown; words?: string }>;
const long = (f: FieldDef | undefined): boolean => f?.type === 'textarea' || f?.type === 'richtext';
const isWords = (v: unknown): v is string => typeof v === 'string' && v !== '' && v !== '(hidden)';

/** The changes as the audit trail keeps them. `q` is the save's own connection, so that words and line are written together or not at all. */
export async function keepWordsApart(q: (sql: string, params: unknown[]) => Promise<unknown>, agencyId: string, object: string, recordId: string, changes: Changes, fields: Map<string, FieldDef>): Promise<Changes> {
  const out: Changes = { ...changes };
  for (const [key, change] of Object.entries(changes)) {
    const { from, to } = change as Pair;
    if (!long(fields.get(key)) || !(isWords(from) || isWords(to))) continue;
    const id = randomUUID();
    await q(`insert into change_words (id, agency_id, object, record_id, from_words, to_words) values ($1, $2, $3, $4, $5, $6)`, [id, agencyId, object, recordId, isWords(from) ? from : null, isWords(to) ? to : null]);
    out[key] = { from: isWords(from) ? KEPT_WORDS : from, to: isWords(to) ? KEPT_WORDS : to, words: id };
  }
  return out;
}

/** For the history of a record, shown to who may open it: the words back in their lines. */
export async function withWords<T extends { changes?: unknown }>(agencyId: string, lines: T[]): Promise<T[]> {
  const ids = lines.flatMap((l) => Object.values((l.changes ?? {}) as Record<string, Pair | null>).flatMap((c) => (c?.words ? [c.words] : [])));
  if (!ids.length) return lines;
  const found = new Map((await query<{ id: string; from_words: string | null; to_words: string | null }>(`select id, from_words, to_words from change_words where agency_id = $1 and id = any($2::uuid[])`, [agencyId, ids])).map((r) => [r.id, r]));
  return lines.map((l) => (l.changes ? { ...l, changes: Object.fromEntries(Object.entries(l.changes as Record<string, Pair | null>).map(([k, c]) => {
    const w = c?.words ? found.get(c.words) : undefined;
    return [k, w ? { from: c!.from === KEPT_WORDS ? w.from_words : c!.from, to: c!.to === KEPT_WORDS ? w.to_words : c!.to } : c];
  })) } : l));
}
