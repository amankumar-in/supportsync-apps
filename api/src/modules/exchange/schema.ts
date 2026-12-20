// The five statewide member files California plans and ECM / Community Supports providers trade,
// as data. The definitions are DHCS's published layout (see schemas/statewide.json for the source
// documents and pages). Nothing here is specific to one plan: what a plan may vary is its packaging
// (packaging.ts), and that must be confirmed with the plan before real use.
import statewide from './schemas/statewide.json' with { type: 'json' };

export type FileKind = 'MIF' | 'ECM_RTF' | 'OUTREACH' | 'CS_AUTH' | 'CS_RTF';
export type Requirement = 'Yes' | 'Conditional' | 'IfApplicable' | 'Optional';

export interface Column {
  id: string; table: string; label: string; requirement: Requirement; condition: string | null;
  format: string; codes: string | null; page: number | null; source: string;
}
export interface FileSchema {
  id: FileKind; title: string; source: string; sourceTitle: string; edition: string;
  direction: 'inbound' | 'outbound'; directionAsPrinted: string; cadenceAsPrinted: string; columns: Column[];
}
export interface FormatDef { description: string; pattern: string | null; allowed: string[] | null }
export interface CodeOption { code: string; meaning: string }

const data = statewide as unknown as {
  version: string; note: string; files: FileSchema[]; formats: Record<string, FormatDef>;
  codeLists: Record<string, CodeOption[]>; sourceIssues: Array<{ source: string; page: string; issue: string }>;
};

export const SCHEMA_VERSION = data.version;
export const FILE_KINDS: FileKind[] = data.files.map((f) => f.id);
export const isFileKind = (value: unknown): value is FileKind => typeof value === 'string' && (FILE_KINDS as string[]).includes(value);
export const allFiles = (): FileSchema[] => data.files;
export const formats = (): Record<string, FormatDef> => data.formats;
export const codeLists = (): Record<string, CodeOption[]> => data.codeLists;
export const sourceIssues = () => data.sourceIssues;

export function fileSchema(kind: FileKind): FileSchema {
  const found = data.files.find((f) => f.id === kind);
  if (!found) throw new Error(`Unknown file ${kind}`);
  return found;
}
export const columnsOf = (kind: FileKind): Column[] => fileSchema(kind).columns;
export const codesOf = (list: string): CodeOption[] => data.codeLists[list] ?? [];
export const codeMeaning = (list: string, code: string): string | null => codesOf(list).find((c) => c.code === code)?.meaning ?? null;

const byLabel = new Map<string, Map<string, string>>();
/** The column id for a label as DHCS prints it, e.g. col('MIF', 'Member First Name') gives MIF.T1.03. */
export function col(kind: FileKind, label: string): string {
  let map = byLabel.get(kind);
  if (!map) { map = new Map(columnsOf(kind).map((c) => [c.label, c.id])); byLabel.set(kind, map); }
  const id = map.get(label);
  if (!id) throw new Error(`No column "${label}" in ${kind}`);
  return id;
}

/** Plain-language names for the people who use the screens. The DHCS titles stay visible beside them. */
export const FILE_NAMES: Record<FileKind, { name: string; plain: string }> = {
  MIF: { name: 'Member Information File', plain: 'The plan’s list of members it has assigned to you for Enhanced Care Management, with their details.' },
  ECM_RTF: { name: 'ECM Return Transmission File', plain: 'Your monthly report to the plan on every assigned member: status, care manager, contacts and referral outcome.' },
  OUTREACH: { name: 'Initial Outreach Tracker', plain: 'One line for each attempt to reach a member before they enroll.' },
  CS_AUTH: { name: 'Community Supports Authorization Status File', plain: 'The plan’s list of Community Supports requests and whether each is approved, under review or denied.' },
  CS_RTF: { name: 'Community Supports Return Transmission File', plain: 'Your monthly report to the plan on each Community Supports service you deliver.' },
};

/** What an empty or placeholder value means for a format, as DHCS states it. */
export function nullSemantics(format: string): string | null {
  switch (format) {
    case 'date_or_zero': return 'Send 00/00/0000 when the date is not known.';
    case 'phone10_or_zero': return 'Send 0000000000 when no phone number is available.';
    case 'zip': return 'Send 99999 when the member is homeless and has no ZIP code.';
    case 'ind10': return '0 means no or not known.';
    case 'ind10na': return 'NA means not assessed. 0 means no.';
    case 'ind1': return 'Leave blank (or 0) when the answer is no.';
    default: return null;
  }
}

export const requirementLabel: Record<Requirement, string> = {
  Yes: 'Required', Conditional: 'Required in some cases', IfApplicable: 'When it applies', Optional: 'Optional',
};

/** Formats that hold a calendar date, so a plan's own date style can be converted in and out. */
export const DATE_FORMATS = new Set(['date', 'date_or_zero', 'date_numeric_or_slash']);

/** Summary a screen can show without loading every column. */
export function schemaSummary() {
  return data.files.map((f) => {
    const count = (r: Requirement) => f.columns.filter((c) => c.requirement === r).length;
    return {
      id: f.id, name: FILE_NAMES[f.id].name, plain: FILE_NAMES[f.id].plain, title: f.title, direction: f.direction, source: f.sourceTitle, edition: f.edition,
      cadenceAsPrinted: f.cadenceAsPrinted, columns: f.columns.length, required: count('Yes'), conditional: count('Conditional'), ifApplicable: count('IfApplicable'), optional: count('Optional'),
    };
  });
}
