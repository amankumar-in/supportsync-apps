// Records with a sensitive tag, kept apart by the database itself (Civil Code 56.101(c), 42 CFR Part 2). Two rules stand on every table that can hold one:
//  1. A tagged row is shown, changed and accepted only while the work that asks has opened its tags, for its member or for that one record (`Scope.tags` in
//     scope.ts): a referral can be tagged before anybody made a member of the person. A request
//     starts with nothing open, so a list written by hand cannot show one, and cannot count one either.
//  2. What is written in a tagged row is sealed by the database with a second key before it is stored, whoever writes it. A dump, a backup or a search
//     index holds no words of it. The words are opened here, as the answer of a question arrives.
// Left readable on purpose: which member, dates, numbers, yes and no, choices from lists and links. Deadlines, claims and retention count with them.
// Precedents: Epic break-the-glass with segmented records; column sealing as in SQL Server Always Encrypted.
import { createCipheriv, createDecipheriv, createHmac, randomBytes, timingSafeEqual } from 'node:crypto';
import pg from 'pg';
import { fileIn, filesOut, hasFile, readingAnswers, withFiles } from './files.js';
import { keyOfVersion, keyReady, matchingKeyOf, sealingKeyOf } from './keyring.js';

/** The database's answer to "is this row open?". Without a setting nothing is open. A row written about a record looks at that record's real tags (`ss_tags_of`), also when it is closed to the writer: its words are then refused, or sealed in the audit trail, never kept in plain text. `*` is work that a named way opened (scope.ts, TAG_WAYS). */
export const TAG_FUNCTIONS = `create extension if not exists pgcrypto;
create or replace function ss_tags_open(member uuid, tags text[]) returns boolean language sql stable parallel safe as $f$
  select coalesce(cardinality(tags), 0) = 0 or current_setting('app.tags', true) = '*'
    or exists (select 1 from unnest(string_to_array(current_setting('app.tags', true), ';')) o where split_part(o, ':', 1) = member::text and tags <@ string_to_array(split_part(o, ':', 2), ',')) $f$;
create or replace function ss_no_operator(member uuid) returns boolean language plpgsql stable parallel safe as $f$ begin
    if current_setting('app.operator', true) = 'on' then raise exception 'An Operator reads no rows about members without support access that the agency approved' using errcode = 'SS020'; end if;
    return member = any(string_to_array(current_setting('app.operator', true), ',')::uuid[]); end $f$;
create or replace function ss_seal(kind text, val text, agency uuid) returns text language plpgsql as $f$
  declare k bytea; iv bytea; body bytea; at text := current_setting('app.tag_key', true); version text; begin
    if val is null or val = '' or val ~ '^\\{\\{sealed1:[0-9a-f:-]+\\}\\}$' then return val; end if;
    if coalesce(at, '') = '' or split_part(at, ':', 1) <> agency::text then raise exception 'The key for tagged records is not at hand, so this record is not saved' using errcode = 'SS001'; end if;
    -- Agency, key, and the version of the key when it is not the first.
    k := decode(split_part(at, ':', 2), 'hex'); version := split_part(at, ':', 3); iv := gen_random_bytes(16); body := iv || encrypt_iv(convert_to(kind || val, 'UTF8'), substring(k from 1 for 32), iv, 'aes');
    return '{{sealed1:' || agency || ':' || case when version = '' then '' else version || ':' end || encode(hmac(body, substring(k from 33 for 32), 'sha256') || body, 'hex') || '}}'; end $f$;
create or replace function ss_seal_json(val jsonb, agency uuid) returns jsonb language plpgsql as $f$ begin
  if val is null or val in ('null', '[]', '{}', '""') then return val; end if;
  if jsonb_typeof(val) = 'array' then return case when jsonb_array_length(val) = 1 and jsonb_typeof(val->0) = 'string' and val->>0 ~ '^\\{\\{sealed1:' then val else jsonb_build_array(ss_seal('j', val::text, agency)) end; end if;
  if jsonb_typeof(val) = 'object' then return case when val ? 'sealed' and val->>'sealed' ~ '^\\{\\{sealed1:' then val else jsonb_build_object('sealed', ss_seal('j', val::text, agency)) end; end if;
  return case when jsonb_typeof(val) = 'string' and val #>> '{}' ~ '^\\{\\{sealed1:' then val else to_jsonb(ss_seal('j', val::text, agency)) end; end $f$;
create or replace function ss_seal_list(val text[], agency uuid) returns text[] language sql as $f$
  select case when coalesce(cardinality(val), 0) = 0 or val[1] ~ '^\\{\\{sealed1:' then val else array[ss_seal('j', to_jsonb(val)::text, agency)] end $f$;
create or replace function tags_from_parent() returns trigger language plpgsql as $f$ declare found_tags text[]; found_member uuid; hit int; begin
    new.record_of_tags := (to_jsonb(new)->>tg_argv[1])::uuid; if new.record_of_tags is null then new.sensitive_tags := null; new.member_of_tags := null; return new; end if;
    execute format('select sensitive_tags, member_id from public.%I where id = ($1).%I', tg_argv[0], tg_argv[1]) into found_tags, found_member using new; get diagnostics hit = row_count;
    if hit = 0 then raise exception 'The record this belongs to is not open' using errcode = 'SS002'; end if;
    new.sensitive_tags := found_tags; new.member_of_tags := found_member; return new; end $f$;
create or replace function tags_to_children() returns trigger language plpgsql as $f$ begin
    execute format('update public.%I set sensitive_tags = $1, member_of_tags = $2, record_of_tags = $3 where %I = $3', tg_argv[0], tg_argv[1]) using new.sensitive_tags, new.member_id, new.id; return null; end $f$;
create or replace function ss_tags_of(kind text, record text, out tags text[], out member uuid) language plpgsql as $f$ declare was text := coalesce(current_setting('app.tags', true), ''); begin
    if not exists (select 1 from pg_attribute where attrelid = to_regclass('public.o_' || kind) and attname = 'sensitive_tags') then return; end if;
    perform set_config('app.tags', '*', true); execute format('select sensitive_tags, member_id from public.%I where id::text = $1', 'o_' || kind) into tags, member using record; perform set_config('app.tags', was, true); end $f$;
create or replace function tags_from_record() returns trigger language plpgsql as $f$ declare found record; begin
    select * into found from ss_tags_of(to_jsonb(new)->>tg_argv[0], to_jsonb(new)->>tg_argv[1]); new.sensitive_tags := found.tags; new.member_of_tags := found.member; new.record_of_tags := case when found.tags is null then null else (to_jsonb(new)->>tg_argv[1])::uuid end; return new; end $f$;
create or replace function tags_to_records() returns trigger language plpgsql as $f$ declare was text := coalesce(current_setting('app.tags', true), ''); i int; begin
    perform set_config('app.tags', '*', true);
    for i in 1 .. tg_nargs - 1 by 3 loop execute format('update public.%I set member_of_tags = $1 where agency_id = $2 and %I = $3 and %I::text = $4', tg_argv[i], tg_argv[i + 1], tg_argv[i + 2]) using new.member_id, new.agency_id, tg_argv[0], new.id::text; end loop;
    perform set_config('app.tags', was, true); return null; end $f$;
create or replace function seal_audit() returns trigger language plpgsql as $f$ declare tags text[]; begin
    if new.object is null or new.record_id is null then return new; end if; select t.tags into tags from ss_tags_of(new.object, new.record_id) t;
    if tags is null then return new; end if;
    new.record_label := 'Restricted record'; new.restricted := true;
    -- What a person typed as the reason of a change goes with the words of the change, and out of the line that the audit trail shows.
    if new.action in ('create', 'update', 'delete') then
      if new.reason is not null and new.sealed_changes is null then new.changes := coalesce(new.changes, '{}'::jsonb) || jsonb_build_object('_reason', jsonb_build_object('from', null, 'to', new.reason)); new.reason := null; end if;
      new.summary := regexp_replace(new.summary, ':.*$', ''); end if;
    if new.changes is not null and new.sealed_changes is null then
      -- Work that opened no tag has no key: the line stays, without the words.
      if coalesce(current_setting('app.tag_key', true), '') <> '' then new.sealed_changes := ss_seal_json(new.changes, new.agency_id); end if;
      new.changes := (select jsonb_object_agg(k, '{"from": "(hidden)", "to": "(hidden)"}'::jsonb) from jsonb_object_keys(new.changes) k); end if;
    return new; end $f$;`;

const quote = (name: string) => `"${name.replace(/"/g, '""')}"`;
export interface SealedColumns { text: string[]; json: string[]; lists: string[]; /** Emptied: a search index of the words. */ clear?: string[]; /** Only these keys of a JSON column. */ within?: Record<string, string[]> }
/** The trigger that seals a tagged row. `mark` is the column that says "restricted": a tagged row always is. */
export function sealingSql(table: string, columns: SealedColumns, mark: string | null): string {
  const fn = quote(`seal_${table}`); const set = [
    ...(mark ? [`new.${quote(mark)} := true;`] : []),
    ...columns.text.map((c) => `new.${quote(c)} := ss_seal('t', new.${quote(c)}, new.agency_id);`), ...columns.json.map((c) => `new.${quote(c)} := ss_seal_json(new.${quote(c)}, new.agency_id);`), ...Object.entries(columns.within ?? {}).flatMap(([c, keysOf]) => keysOf.map((k) => `if new.${quote(c)} ? '${k}' then new.${quote(c)} := jsonb_set(new.${quote(c)}, '{${k}}', ss_seal_json(new.${quote(c)}->'${k}', new.agency_id)); end if;`)), ...columns.lists.map((c) => `new.${quote(c)} := ss_seal_list(new.${quote(c)}, new.agency_id);`), ...(columns.clear ?? []).map((c) => `new.${quote(c)} := null;`)];
  // The name puts it last among the triggers of the table, so that it seals what the others wrote.
  return `create or replace function ${fn}() returns trigger language plpgsql as $f$ begin
    if coalesce(cardinality(new.sensitive_tags), 0) = 0 then new.sensitive_tags := null; return new; end if; ${set.join(' ')} return new; end $f$;
    drop trigger if exists zz_seal on ${quote(table)}; create trigger zz_seal before insert or update on ${quote(table)} for each row execute function ${fn}();`;
}

/** Tables whose rows belong to a record that can be tagged, and hold words of it. They take over its tags, and lose them with it. */
export const TAG_CHILDREN: Record<string, { parent: string; by: string } & SealedColumns> = {
  msg_message: { parent: 'o_conversation', by: 'thread_id', text: ['subject', 'body', 'outside_body', 'urgent_reason'], json: ['doc', 'quoted', 'attachments'], lists: [] },
  doc_text: { parent: 'o_document', by: 'document_id', text: ['content'], json: [], lists: [], clear: ['tsv'] },
  doc_version: { parent: 'o_document', by: 'document_id', text: ['name', 'note'], json: [], lists: [] },
  case_closing: { parent: 'o_episode', by: 'episode_id', text: ['decision_reason', 'dhcs_detail', 'loop_reason', 'discussion_note', 'no_discussion_reason', 'handoff_note', 'short_notice_reason', 'review_comment', 'plan_response_note', 'no_response_reason'], json: ['task_outcomes', 'referral_outcomes'], lists: [] },
  // What a reviewer found in a chart, with the answers.
  chart_audit_chart: { parent: 'o_episode', by: 'episode_id', text: ['findings'], json: ['answers'], lists: [] },
  case_amendment: { parent: 'o_episode', by: 'episode_id', text: ['text', 'reason'], json: [], lists: [] },
  // An email in the intake mailbox belongs to nobody's program until a person keyed the referral; from then on it is as closed as the referral.
  // What a plan was told about a referral, with the notes of staff.
  referral_status_entry: { parent: 'o_referral', by: 'referral_id', text: ['note', 'correction_reason'], json: [], lists: [] },
  intake_message: { parent: 'o_referral', by: 'referral_id', text: ['from_name', 'from_address', 'subject', 'body', 'raw'], json: ['attachments'], lists: [] },
};

/** The same for tables that name any kind of record in two columns. */
export const TAG_RECORDS: Record<string, { object: string; id: string } & SealedColumns> = {
  activity: { object: 'object', id: 'record_id', text: ['subject', 'body'], json: ['meta'], lists: [] },
  activity_version: { object: 'object', id: 'record_id', text: ['subject', 'body'], json: [], lists: [] },
  activity_draft: { object: 'object', id: 'record_id', text: ['body'], json: [], lists: [] },
  // Comments on a file, a care plan or a note, and why somebody suggested a change (documents/comments.ts, words.ts).
  doc_text_comment: { object: 'root_object', id: 'root_id', text: ['words', 'quote'], json: [], lists: [] },
  doc_suggestion: { object: 'root_object', id: 'root_id', text: ['why'], json: [], lists: [] },
  doc_part: { object: 'object', id: 'record_id', text: ['plain'], json: ['doc'], lists: [] },
  // What waits to go out, and what went. The rest of `meta` stays readable: the product asks it for the message, the person and the kind.
  outbox_message: { object: 'related_object', id: 'related_id', text: ['subject', 'body', 'html'], json: [], lists: [], within: { meta: ['staff_body', 'staff_subject', 'doc', 'signature_doc', 'urgent_reason', 'mail'] } },
};

// ----- The key (keyring.ts) -----
/** Without its own key on the server nothing can be tagged; the reason is shown, and nothing is stored half protected. */
export const tagKeyReady = keyReady;
/** What the database gets to seal with: for this agency and this transaction only. The first key of an agency goes without its number, as everything it sealed. */
export const sealingKey = (agencyId: string): string => { const k = sealingKeyOf(agencyId); return k ? `${agencyId}:${k.key.toString('hex')}${k.version ? `:${k.version}` : ''}` : ''; };
/** A value sealed with a key that is not here. It is never answered with other words, which a save could write back over it. */
export class KeyMissing extends Error { constructor(agency: string, version: number) { super(`Key ${version} of agency ${agency} is not at hand, so what it protects cannot be opened`); } }
const opening = (agencyId: string, version: number): Buffer => { const k = keyOfVersion(agencyId, version); if (!k) throw new KeyMissing(agencyId, version); return k; };

// ----- One value of a record that is not tagged (FieldDef.sealed) -----
/** The value as it is stored, in the form that `openAnswers` opens. The same value looks different on every record. */
export const sealValue = (agencyId: string, value: string, kind = 't'): string => sealWords(agencyId, filesOut(agencyId, value), kind);
/** The same for what is already stored: a file in it is not taken out again. For work on the store itself. */
export function sealWords(agencyId: string, value: string, kind = 't'): string {
  const at = sealingKeyOf(agencyId); if (!at) throw new Error('The key for protected values is not at hand, so this value is not saved'); const { key, version } = at;
  const iv = randomBytes(16); const c = createCipheriv('aes-256-cbc', key.subarray(0, 32), iv); const body = Buffer.concat([iv, c.update(`${kind}${value}`, 'utf8'), c.final()]);
  return `{{sealed1:${agencyId.toLowerCase()}:${version ? `${version}:` : ''}${Buffer.concat([createHmac('sha256', key.subarray(32)).update(body).digest(), body]).toString('hex')}}}`;
}
/** What finds the same value on another record of this agency without opening any. */
export const matchKeyWith = (key: Buffer | string, field: string, value: string): string => createHmac('sha256', key).update(`match:${field}:${value.replace(/[^0-9a-z]/gi, '').toUpperCase()}`).digest('hex');
export const matchKey = (agencyId: string, field: string, value: string): string => matchKeyWith(matchingKeyOf(agencyId) ?? agencyId, field, value);

// ----- Files -----
/** Sealed with the first key of the agency; with a later one, whose number follows. */
const FILE = Buffer.from('SSSEALED1\n'); const FILE_OF = Buffer.from('SSSEALED2\n');
export const isSealedFile = (data: Buffer): boolean => data.length >= FILE.length + 28 && (data.subarray(0, FILE.length).equals(FILE) || data.subarray(0, FILE.length).equals(FILE_OF));
/** Which key a file was sealed with, and where its contents start. */
function headOf(data: Buffer): { version: number; at: number } { return data.subarray(0, FILE.length).equals(FILE) ? { version: 0, at: FILE.length } : { version: data.readUInt32BE(FILE.length), at: FILE.length + 4 }; }
export const fileVersion = (data: Buffer): number | null => (isSealedFile(data) ? headOf(data).version : null);
/** Seals in pieces, so that a large file needs no memory of its own. The mark of its contents (16 bytes) stands after `head` and is known only at the end. */
export function fileSealer(agencyId: string, name: string) {
  const k = sealingKeyOf(agencyId); if (!k) throw new Error('The key for protected files is not at hand, so this file is not saved'); const iv = randomBytes(12); const n = Buffer.alloc(4); n.writeUInt32BE(k.version);
  return { head: Buffer.concat(k.version ? [FILE_OF, n, iv] : [FILE, iv]), cipher: createCipheriv('aes-256-gcm', k.key.subarray(0, 32), iv).setAAD(Buffer.from(`${agencyId}:${name}`)) };
}
/** The contents of a file as they lie in the store. Bound to its name there, so that one sealed file cannot stand in for another. */
export function sealFile(agencyId: string, name: string, data: Buffer): Buffer { const { head, cipher } = fileSealer(agencyId, name); const body = Buffer.concat([cipher.update(data), cipher.final()]); return Buffer.concat([head, cipher.getAuthTag(), body]); }
export function openFile(agencyId: string, name: string, data: Buffer): Buffer {
  if (!isSealedFile(data)) return data; const { version, at } = headOf(data); const key = opening(agencyId, version);
  const d = createDecipheriv('aes-256-gcm', key.subarray(0, 32), data.subarray(at, at + 12), { authTagLength: 16 }).setAAD(Buffer.from(`${agencyId}:${name}`)).setAuthTag(data.subarray(at + 12, at + 28)); return Buffer.concat([d.update(data.subarray(at + 28)), d.final()]);
}

// ----- Opening what a question answered -----
const TOKEN = /\{\{sealed1:([0-9a-f-]{36}):(?:(\d{1,9}):)?([0-9a-f]+)\}\}/gi;
const MARK = /sealed1:/i;
/** What stands in place of words that cannot be opened, such as a part of them that a question cut off. */
const CLOSED = 'Restricted';
function openToken(agency: string, version: string | undefined, hex: string): string | null {
  if (hex.length % 2) return null; const key = opening(agency.toLowerCase(), Number(version ?? 0)); const all = Buffer.from(hex, 'hex'); if (all.length < 64) return null;
  const body = all.subarray(32); if (!timingSafeEqual(createHmac('sha256', key.subarray(32)).update(body).digest(), all.subarray(0, 32))) return null;
  const d = createDecipheriv('aes-256-cbc', key.subarray(0, 32), body.subarray(0, 16)); return Buffer.concat([d.update(body.subarray(16)), d.final()]).toString('utf8');
}
/** Every sealed part of a stored text, opened and put back as `again` says; null leaves it. For work on the store itself (platform/replace-keys.ts). */
export const tokensIn = (stored: string, again: (words: string, of: { agency: string; version: number; kind: string }) => string | null): string => stored.replace(TOKEN, (all, agency: string, version: string | undefined, hex: string) => {
  const open = openToken(agency, version, hex); if (open === null) throw new Error('A sealed value was changed or cut off, so it cannot be opened'); return again(open.slice(1), { agency: agency.toLowerCase(), version: Number(version ?? 0), kind: open[0]! }) ?? all; });
export function unsealText(value: string): string {
  if (!MARK.test(value)) return value;
  // JSON that the question turned into text: the wrapping goes with it.
  const out = withFiles(value.replace(/(?:\{"sealed": ?|\[)"(\{\{sealed1:[0-9a-f-]{36}:(?:\d{1,9}:)?[0-9a-f]+\}\})"[\]}]/gi, (_all, token: string) => `${token}`).replace(TOKEN, (_all, agency: string, version: string | undefined, hex: string) => openToken(agency, version, hex)?.slice(1) ?? CLOSED));
  return MARK.test(out) ? (/^\{\{sealed1:[0-9a-f-]{36}:(?:\d{1,9}:)?[0-9a-f]+\}\}/i.test(out) ? unsealText(out) : out.replace(/\{\{sealed1:[0-9a-f:-]*\}{0,2}/gi, CLOSED)) : out;
}
/** A column of its own: a file (db/files.ts), as text or as bytes, or words. */
const openText = (value: string): string | Buffer => (MARK.test(value) ? fileIn(value) ?? unsealText(value) : value);
function unsealValue(v: unknown): unknown {
  if (typeof v === 'string') {
    const file = fileIn(v); if (file !== null) return file;
    const one = /^\{\{sealed1:([0-9a-f-]{36}):(?:(\d{1,9}):)?([0-9a-f]+)\}\}$/i.exec(v); const open = one && openToken(one[1]!, one[2], one[3]!); if (!open?.startsWith('j')) return unsealText(v);
    const inside = JSON.parse(open.slice(1)) as unknown; return hasFile(open) ? unsealValue(inside) : inside;
  }
  if (Array.isArray(v)) { const all = v.map(unsealValue); return v.length === 1 && typeof v[0] === 'string' && Array.isArray(all[0]) ? all[0] : all; }
  if (v && typeof v === 'object') { const keysOf = Object.keys(v); if (keysOf.length === 1 && keysOf[0] === 'sealed') return unsealValue((v as { sealed: unknown }).sealed); return Object.fromEntries(Object.entries(v).map(([k, x]) => [k, unsealValue(x)])); }
  return v;
}
/** The words of a text that was sealed in one piece (the texts of a change), with the files in it. */
export const openWords = (json: string): unknown => { const v = JSON.parse(json) as unknown; return hasFile(json) ? unsealValue(v) : v; };
/** Every text and JSON value of an answer passes here. A value without a sealed part costs one search in it. */
export function openAnswers(): void {
  for (const type of [25, 1043]) pg.types.setTypeParser(type, ((v: string) => readingAnswers(() => openText(v))) as never);
  for (const type of [114, 3802]) pg.types.setTypeParser(type, (v) => (MARK.test(v) ? readingAnswers(() => unsealValue(JSON.parse(v))) : JSON.parse(v)) as never);
  const list = pg.types.getTypeParser(1009 as never) as (v: string) => unknown; pg.types.setTypeParser(1009 as never, ((v: string) => (MARK.test(v) ? readingAnswers(() => unsealValue(list(v))) : list(v))) as never);
}
