// Every column whose value is a whole file. None of them holds the file: its contents lie in the file store, sealed, and the column holds only the reference (db/files.ts). A question that asks for
// the column gets the contents, so whoever may read the row reads the file. The database refuses anything but a reference here, and notes the file of a row that is changed or deleted, whichever way
// it goes, so that its contents go within a minute (platform/file-sweep.ts). A new kind of file is a line here (or `sealed: 'file'` on a field of a record type); a column of type bytea is refused
// by test/platform/no-files.db.test.ts. Documents have a store of their own (modules/documents/storage.ts).
import { tableOf } from './ddl.js';
import { allObjects } from './registry.js';

export interface FileColumns {
  /** A text that is a file: it arrives as text. */ text?: string[]; /** Anything else: it arrives as a Buffer. */ bytes?: string[];
  /** Holds a file or something else, so the database cannot refuse the rest. */ some?: string[];
  /** How the contents were sealed in the database before 2026-12-25, for the move and the way back (platform/files-moved.ts). */ was?: 'visit' | 'api job' | 'thumb' | 'recording' | 'base64';
}
export const FILE_TABLES: Record<string, FileColumns> = {
  agency_image: { bytes: ['bytes'] }, dashboard_image: { bytes: ['bytes'] }, doc_thumb: { bytes: ['image'], was: 'thumb' },
  sig_field: { bytes: ['image'] }, sig_signer: { bytes: ['signature_image'] }, sig_staff_signature: { bytes: ['image'] },
  visit_recording: { bytes: ['bytes'], was: 'recording' }, visit_media: { bytes: ['bytes'] }, visit_file: { bytes: ['sealed'], was: 'visit' }, visit_dictation: { bytes: ['sealed'], was: 'visit' }, offline_item: { bytes: ['payload'], was: 'visit' },
  portal_upload_part: { bytes: ['bytes'] }, plan_form_blank: { bytes: ['bytes'] }, pf_template: { bytes: ['bytes'] }, api_job: { bytes: ['body'], was: 'api job' }, pc_deletion: { bytes: ['certificate'] }, pc_operator_paper: { bytes: ['bytes'] }, pc_proof_version: { bytes: ['bytes'] },
  exclusion_version: { bytes: ['bytes'] }, exclusion_file: { bytes: ['bytes'] },
  eligibility_message: { text: ['content'] }, intake_message: { bytes: ['raw'], was: 'base64' }, time_export: { text: ['csv'] }, immunization_message: { text: ['body', 'answer'] },
  // The answer to a change that may be sent twice, when it is a file or holds one (request-keys.ts).
  request_key: { some: ['answer'] },
  // The earlier and later contents of a field that is a file; everything else there is words (audit-words.ts).
  audit_words: { some: ['body'] },
};
/** The same with the fields of record types that are files. */
export function fileTables(): Map<string, FileColumns> {
  const out = new Map(Object.entries(FILE_TABLES));
  for (const def of allObjects()) { const text = def.fields.filter((f) => f.sealed === 'file' && !f.custom).map((f) => f.key); if (text.length) out.set(tableOf(def), { text }); }
  return out;
}
export const columnsOf = (c: FileColumns): string[] => [...c.text ?? [], ...c.bytes ?? [], ...c.some ?? []];

// Files whose row is gone, until they are removed from the store. Without a link to the agency: when an agency is deleted its whole folder goes.
export const FILE_GONE_DDL = [`create table if not exists file_gone (agency_id uuid not null, file text not null, at timestamptz not null, primary key (agency_id, file))`,
  `create or replace function file_gone() returns trigger language plpgsql as $f$ declare c text; was text; now_is text; begin
    foreach c in array tg_argv loop
      was := to_jsonb(old)->>c; now_is := case when tg_op = 'UPDATE' then to_jsonb(new)->>c end;
      if was ~ '^\\{\\{sealed1:[0-9a-f-]{36}:[0-9]+:f[01]:' and split_part(was, ':', 5) is distinct from split_part(coalesce(now_is, ''), ':', 5)
        and (split_part(was, ':', 2) = '00000000-0000-0000-0000-000000000000' or exists (select 1 from agency where id = split_part(was, ':', 2)::uuid)) then
        -- The work of one agency cannot name a file that belongs to none. The daily round finds that one.
        begin insert into file_gone (agency_id, file, at) values (split_part(was, ':', 2)::uuid, split_part(was, ':', 5), clock_timestamp()) on conflict do nothing; exception when insufficient_privilege then null; end; end if;
    end loop; return null; end $f$`];

/** The rules of one table. They stand behind the trigger that seals a tagged row, which leaves a reference as it is. */
export function onlyFilesSql(table: string, c: FileColumns): string {
  const refused = [...c.text ?? [], ...c.bytes ?? []]; const all = columnsOf(c); const names = all.map((k) => `'${k}'`).join(', ');
  const checks = refused.map((k) => `if new."${k}"::text <> '' and new."${k}"::text !~ '^\\{\\{sealed1:[0-9a-f-]{36}:[0-9]+:f[01]:[0-9a-f]{32}:[0-9a-f]{64}\\}\\}$' and (tg_op = 'INSERT' or new."${k}"::text is distinct from old."${k}"::text) then raise exception '${table}.${k} is a file, and no file is kept in the database (platform/file-columns.ts)' using errcode = 'SS004'; end if;`);
  return `${refused.length ? `create or replace function "only_files_${table}"() returns trigger language plpgsql as $f$ begin ${checks.join(' ')} return new; end $f$;
    drop trigger if exists zzz_only_files on "${table}"; create trigger zzz_only_files before insert or update on "${table}" for each row execute function "only_files_${table}"();` : ''}
    drop trigger if exists file_changed on "${table}"; create trigger file_changed after update on "${table}" for each row when (${all.map((k) => `old."${k}" is distinct from new."${k}"`).join(' or ')}) execute function file_gone(${names});
    drop trigger if exists file_deleted on "${table}"; create trigger file_deleted after delete on "${table}" for each row execute function file_gone(${names});`;
}
