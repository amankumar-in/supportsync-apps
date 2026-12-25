// The words of a change, apart from the audit trail. An entry of the trail says who changed which field when; the long texts themselves (a note, a goal, an
// answer) are kept here once, sealed with the agency's key, and the entry holds only a pointer to the text before and the text after. The history of a record
// reads them for whoever may open the record; whoever reads the trail sees that the text changed. The pointer is made from the text, so the chain over the
// trail (audit-chain.ts) proves the text as well. Precedent: Salesforce field history, which names a long text field as changed and keeps no value in the trail.
import { createHmac } from 'node:crypto';
import { query } from '../db/client.js';
import { filesOut, holdsFile, textFile, withoutFiles } from '../db/files.js';
import { openFile, openWords, sealFile, sealingKey } from '../db/tags.js';
import { now } from '../lib/clock.js';
import { registerDdl } from './ddl.js';
import { AGENCY_WIDE } from './agency-wide.js';
import { getObject } from './registry.js';

registerDdl(`create table if not exists audit_words (agency_id uuid not null references agency(id) on delete cascade, id text not null, object text not null, record_id text not null, body text not null, created_at timestamptz not null, primary key (agency_id, id))`,
  `create index if not exists audit_words_record_idx on audit_words (agency_id, record_id)`);

type Changes = Record<string, { from: unknown; to: unknown }>;
const TOKEN = /^\{\{words:([0-9a-f]{64})\}\}$/;
export const isKept = (v: unknown): boolean => typeof v === 'string' && TOKEN.test(v);
const LONG = 100;
const sealing = (agencyId: string) => sealingKey(agencyId) || agencyId;
const seal = (agencyId: string, id: string, text: string) => (sealingKey(agencyId) ? sealFile(agencyId, `words:${id}`, Buffer.from(text)) : Buffer.from(text)).toString('base64');
// A text that is a file (a claim file) lies in the file store, here as in its record: `body` arrives as the file itself, and the question says so (`FILED`).
const FILED = `body like '{{sealed1:%' as filed`; interface Body { id: string; body: string; filed: boolean }
const open = (agencyId: string, { id, body, filed }: Body): unknown => (filed ? body : openWords(openFile(agencyId, `words:${id}`, Buffer.from(body, 'base64')).toString('utf8')));

/** Puts the texts of a change aside and returns the change with pointers in their place. The agency's own setup stays readable in the trail: it holds nobody's words. */
export async function keepWords(entry: { agencyId?: string | null; object?: string | null; recordId?: string | null; changes?: Changes | null }, q: typeof query): Promise<Changes | null> {
  const { agencyId, object, recordId, changes } = entry; const def = object ? getObject(object) : undefined;
  if (!changes) return null; const wide = !def || AGENCY_WIDE.has(def.key); const held = (v: unknown) => holdsFile(JSON.stringify(v ?? null));
  // Setup stays readable in the trail, but a picture in it is a file: it goes aside like a text. Without a record to keep it beside, the entry only says that there was one.
  if (!agencyId || !recordId || !object || (wide && !held(changes))) return held(changes) ? JSON.parse(withoutFiles(JSON.stringify(changes))) as Changes : changes;
  const texts = new Map<string, { text: string; file: string | null }>();
  const aside = (key: string, v: unknown): unknown => {
    if (v === null || v === undefined || v === '' || v === '(hidden)' || (Array.isArray(v) && !v.length)) return v; const f = def?.fields.find((x) => x.key === key);
    const words = wide ? held(v) : f && (f.sealed || f.apart) ? true : f && !f.listOf && ['textarea', 'richtext', 'json'].includes(f.type) ? true : typeof v === 'string' ? v.length > LONG : !f && typeof v === 'object' && JSON.stringify(v).length > LONG;
    if (!words) return v; const text = JSON.stringify(v); const id = createHmac('sha256', sealing(agencyId)).update(`${object}:${recordId}:${text}`).digest('hex'); texts.set(id, { text, file: f?.sealed === 'file' ? String(v) : null }); return `{{words:${id}}}`;
  };
  const out = Object.fromEntries(Object.entries(changes).map(([k, c]) => [k, c && typeof c === 'object' && ('from' in c || 'to' in c) ? { ...c, from: aside(k, c.from), to: aside(k, c.to) } : c]));
  if (texts.size) await q(`insert into audit_words (agency_id, id, object, record_id, body, created_at) select $1, x.id, $2, $3, x.body, $4 from jsonb_to_recordset($5::jsonb) as x(id text, body text) on conflict (agency_id, id) do nothing`,
    [agencyId, object, recordId, now(), JSON.stringify([...texts].map(([id, { text, file }]) => ({ id, body: file === null ? seal(agencyId, id, filesOut(agencyId, text)) : textFile(agencyId, file) })))]);
  return out;
}

/** The changes with their texts again, for whoever was already allowed to open the records they are about. Never for the audit trail itself. */
export async function withWords<T extends { changes?: unknown }>(agencyId: string, lines: T[]): Promise<T[]> {
  const sides = lines.flatMap((l) => (l.changes && typeof l.changes === 'object' ? Object.values(l.changes as Changes) : [])).flatMap((c) => (c && typeof c === 'object' ? [c.from, c.to] : []));
  const ids = [...new Set(sides.filter(isKept).map((v) => TOKEN.exec(v as string)![1]!))]; if (!ids.length) return lines;
  const kept = new Map((await query<Body>(`select id, body, ${FILED} from audit_words where agency_id = $1 and id = any($2::text[])`, [agencyId, ids])).map((r) => [r.id, open(agencyId, r)]));
  const back = (v: unknown) => (isKept(v) ? kept.get(TOKEN.exec(v as string)![1]!) ?? 'Deleted' : v);
  return lines.map((l) => (l.changes && typeof l.changes === 'object' ? { ...l, changes: Object.fromEntries(Object.entries(l.changes as Changes).map(([k, c]) => [k, c && typeof c === 'object' && ('from' in c || 'to' in c) ? { ...c, from: back(c.from), to: back(c.to) } : c])) } : l));
}
/** The texts of changes for the agency's own copy of its data: only those that the given entries still name. What was taken out of an entry (a confidential address) has no text beside it either. */
export async function wordsOf(agencyId: string, lines: Array<{ changes?: unknown }>): Promise<Array<{ id: string; object: string; record_id: string; text: string; created_at: Date }>> {
  const named = new Set(lines.flatMap((l) => (l.changes && typeof l.changes === 'object' ? Object.values(l.changes as Changes) : [])).flatMap((c) => (c && typeof c === 'object' ? [c.from, c.to] : [])).filter(isKept).map((v) => TOKEN.exec(v as string)![1]!));
  const rows = named.size ? await query<Body & { object: string; record_id: string; created_at: Date }>(`select id, object, record_id, body, ${FILED}, created_at from audit_words where agency_id = $1 and id = any($2::text[]) order by created_at`, [agencyId, [...named]]) : [];
  return rows.map(({ body, filed, ...r }) => { const v = open(agencyId, { id: r.id, body, filed }); return { ...r, text: typeof v === 'string' ? v : JSON.stringify(v) }; });
}
