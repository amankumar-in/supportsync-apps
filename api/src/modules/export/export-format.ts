// The format of the agency export, written down once: the export writes its columns from here, its files carry it, and the public page /export-format shows it.
// So a reader without the product can tell what every file and column is. Precedent: 45 CFR 170.315(b)(10), "publicly accessible hyperlink of the export's format".
import { createHash } from 'node:crypto';
import { allObjects } from '../../platform/registry.js';
import type { FieldDef } from '../../platform/types.js';
import { MESSAGE_HEADS, MESSAGE_FILES } from '../messaging/transfer.js';

/** Raised when a file or a column that every agency has changes its name, its place or its meaning. */
export const FORMAT_VERSION = '1.0';
const SECRET = /(hash|secret|token)/; // Never leaves the server, even in a full export.
export interface Column { title: string; key: string; /** The value itself, or the name beside an ID. */ as: 'value' | 'name'; type: string; about: string }
export interface FormatFile { file: string; holds: string; columns: Column[] }
type Typed = { key: string; plural: string; fields: FieldDef[] };

const TYPES: Partial<Record<FieldDef['type'], string>> = { number: 'Number', currency: 'Amount in US dollars', percent: 'Percent', date: 'Date, YYYY-MM-DD', datetime: 'Date and time in UTC, ISO 8601', time: 'Time of day, 24 hours', boolean: 'true or false', json: 'JSON', tags: 'JSON list of words', multipicklist: 'Labels, separated by a semicolon', picklist: 'Label from a list', richtext: 'HTML' };
const aboutOf = (f: FieldDef, choices?: string[]) => [f.ref || f.type === 'user' ? '' : f.help, f.apart ? 'Says “Confidential” where the address is confidential.' : '', choices?.length ? `One of: ${choices.join(', ')}.` : ''].filter(Boolean).join(' ');
/** The columns of one record type, in the order in which they are written. */
export function columnsOf(o: Typed, choices?: Map<string, string[]>): Column[] {
  const named = (f: FieldDef, to: string): Column[] => [{ title: `${f.label} ID`, key: f.key, as: 'value', type: 'ID', about: to }, { title: f.label, key: f.key, as: 'name', type: 'Text', about: 'The name behind the ID.' }];
  return [
    { title: 'Record ID', key: 'id', as: 'value', type: 'ID', about: 'Other files point to the record with it.' },
    ...o.fields.filter((f) => !SECRET.test(f.key)).flatMap((f): Column[] => (f.type === 'lookup' ? named(f, `The record in ${f.ref}.csv.`) : f.type === 'user' ? named(f, 'A staff member.') : [{ title: f.label, key: f.key, as: 'value', type: TYPES[f.type] ?? 'Text', about: aboutOf(f, f.picklist ? choices?.get(f.picklist) : undefined) }])),
    { title: 'Created', key: 'created_at', as: 'value', type: TYPES.datetime!, about: '' }, { title: 'Created by ID', key: 'created_by', as: 'value', type: 'ID', about: 'A staff member.' }, { title: 'Created by', key: 'created_by', as: 'name', type: 'Text', about: '' }, { title: 'Last changed', key: 'updated_at', as: 'value', type: TYPES.datetime!, about: '' },
  ];
}
const plain = (titles: readonly string[]): Column[] => titles.map((title) => ({ title, key: title, as: 'value', type: /^(Date|Sent|Created|Joined)\b|date$/i.test(title) ? TYPES.datetime! : / ID$/.test(title) ? 'ID' : 'Text', about: '' }));
export const ACTIVITY_HEAD = ['Entry ID', 'Record type', 'Record ID', 'Type', 'Subject', 'Text', 'Date', 'Staff'] as const;
export const TEXTS_HEAD = ['Pointer', 'Record type', 'Record ID', 'Text', 'First saved'] as const;
export const AUDIT_HEAD = ['Date', 'User', 'Action', 'Record type', 'Record ID', 'Record', 'Summary', 'Reason', 'Changes', 'Stored values', 'IP address'] as const;
export const INDEX_HEAD = ['File', 'What it holds', 'Rows', 'SHA-256'] as const;

/** Every file of the export with its columns. With an agency's own record types it includes the fields and answers it added. */
export function formatOf(objects: Typed[] = allObjects(), choices?: Map<string, string[]>): FormatFile[] {
  return [
    { file: 'manifest.json', holds: 'Every file of the export with its number of entries and its SHA-256 fingerprint, and the same for each file inside', columns: [] },
    { file: 'format.json', holds: 'This description, with the fields and answers that the agency added', columns: [] },
    { file: 'records.zip/index.csv', holds: 'The files in records.zip', columns: plain(INDEX_HEAD) }, { file: 'records.zip/not included.csv', holds: 'What the agency has in the product and this export leaves out', columns: plain(['Not included', 'About']) },
    ...objects.map((o) => ({ file: `records.zip/${o.key}.csv`, holds: o.plural, columns: columnsOf(o, choices) })),
    { file: 'records.zip/activity.csv', holds: 'Activity on records', columns: plain(ACTIVITY_HEAD) },
    ...(Object.keys(MESSAGE_FILES) as Array<keyof typeof MESSAGE_FILES>).filter((k) => k in MESSAGE_HEADS).map((k) => ({ file: `records.zip/${MESSAGE_FILES[k]}`, holds: 'Conversations', columns: plain((MESSAGE_HEADS as unknown as Record<string, readonly string[]>)[k]!) })),
    { file: 'records.zip/setup *.csv', holds: 'Roles, forms, fields, workflows and reports of the agency, one row for each', columns: [] }, { file: 'records.zip/settings.csv', holds: 'Settings of the agency, one row for each, with the value as JSON', columns: [] },
    { file: 'documents-1.zip', holds: 'Files as they were uploaded or signed, in a folder for each member. The name starts with the document’s number in document.csv', columns: [] },
    { file: 'health-records-fhir.zip', holds: 'Health records as HL7 FHIR R4 resources: one file for each kind of resource, one resource on a line (NDJSON)', columns: [] },
    { file: 'audit-log.zip/audit-log.csv', holds: 'The audit log', columns: plain(AUDIT_HEAD) },
    { file: 'audit-log.zip/audit-texts.csv', holds: 'The long texts before and after a change, by the pointer that the audit log names', columns: plain(TEXTS_HEAD) },
    { file: 'confidential-addresses.zip', holds: 'Addresses that the other files call “Confidential”, for people who may see them. The columns are those of the record type', columns: [] },
    { file: 'restricted-records.zip', holds: 'Records with a sensitive tag, for people approved to open them, with the stored name of each column', columns: [] },
  ];
}
export const publicFormat = () => ({ name: 'SupportSync agency export', version: FORMAT_VERSION, encoding: 'CSV files are UTF-8 with a byte order mark, commas between columns and a header row (RFC 4180). A value that starts with =, +, - or @ has an apostrophe in front.', files: formatOf() });
export const sha = (data: Buffer | string): string => createHash('sha256').update(data).digest('hex');
/** The header row of a CSV file. */
export function headOf(data: Buffer): string[] {
  const text = data.toString('utf8').replace(/^\uFEFF/, ''); const out: string[] = []; let cell = ''; let quoted = false;
  for (let i = 0; i < text.length; i += 1) { const c = text[i]!; if (quoted) { if (c === '"') { if (text[i + 1] === '"') { cell += '"'; i += 1; } else quoted = false; } else cell += c; } else if (c === '"') quoted = true; else if (c === ',') { out.push(cell); cell = ''; } else if (c === '\r' || c === '\n') break; else cell += c; }
  return [...out, cell];
}
