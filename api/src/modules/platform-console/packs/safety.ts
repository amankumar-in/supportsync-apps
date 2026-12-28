// Safety rules for configuration packs, as pure functions (no database), so they can be tested on their own.
// A pack carries configuration only. It never carries members, people, users, sign-in details, secrets,
// or the IDs of one agency's records or users.
import { createHash } from 'node:crypto';

export const SECTION_KEYS = ['programs', 'program_rules', 'picklists', 'custom_fields', 'record_types', 'saved_views', 'roles', 'workflows', 'automation_rules', 'approvals', 'forms', 'care_goals', 'care_plans', 'appointment_types', 'task_templates', 'holidays', 'reports', 'document_templates', 'message_templates', 'service_codes', 'note_rules', 'courses', 'need_categories', 'credential_rules'] as const;
export type SectionKey = (typeof SECTION_KEYS)[number];

export const SECTION_LABELS: Record<SectionKey, string> = {
  programs: 'Programs', program_rules: 'Program rules', approvals: 'Approval processes', care_goals: 'Own care plan goals and actions', care_plans: 'Own care plan templates', appointment_types: 'Appointment types', task_templates: 'Task templates', holidays: 'Holidays',
  picklists: 'Dropdown list values', custom_fields: 'Custom fields', record_types: 'Record type names and page layouts', saved_views: 'Shared list views',
  roles: 'Role templates', workflows: 'Workflows', automation_rules: 'Automation rules', forms: 'Own forms and note templates', reports: 'Own shared reports',
  document_templates: 'Letters, consent forms and packets', message_templates: 'Message templates', service_codes: 'Own service codes', note_rules: 'Note rules', courses: 'Courses', need_categories: 'Needs of the resource directory', credential_rules: 'Expired credentials',
};

/** A reference to something that exists separately in every agency. It is carried by code and name, never by ID. */
export interface PackRef { kind: 'program' | 'payer'; name: string; code?: string | null; type?: string | null }
/** Where the content of an item comes from: whose rule it is, the document and its edition, and whether somebody checked it against that document. */
export interface ItemSource { kind: 'law' | 'plan' | 'standard' | 'supportsync'; document: string; edition: string; confirmed: boolean; /** What is still open, in words. */ open?: string }
export interface PackItem { key: string; label: string; data: Record<string, unknown>; refs?: Record<string, PackRef>; source?: ItemSource }
export interface LeftOut { section: SectionKey; label: string; reason: string }
export interface PackContent {
  format: 'supportsync.configuration-pack'; formatVersion: 1; name: string; description?: string | null;
  sections: Partial<Record<SectionKey, PackItem[]>>;
  /** Things the export met and deliberately did not copy, with the reason. */
  leftOut?: LeftOut[];
}

export const PACK_FORMAT = 'supportsync.configuration-pack';

/** JSON with keys in a fixed order, so the same content always gives the same text and the same fingerprint. */
export function stable(value: unknown): string {
  if (value === null || value === undefined) return 'null';
  if (Array.isArray(value)) return `[${value.map(stable).join(',')}]`;
  if (typeof value === 'object') {
    const entries = Object.entries(value as Record<string, unknown>).filter(([, v]) => v !== undefined).sort(([a], [b]) => (a < b ? -1 : a > b ? 1 : 0));
    return `{${entries.map(([k, v]) => `${JSON.stringify(k)}:${stable(v)}`).join(',')}}`;
  }
  return JSON.stringify(value);
}
export const hashOf = (value: unknown): string => createHash('sha256').update(stable(value)).digest('hex');

/** Copies only the named keys. Everything a section exports goes through an allow-list like this one. */
export function pick<T extends Record<string, unknown>>(source: T, keys: readonly string[]): Record<string, unknown> {
  const out: Record<string, unknown> = {};
  for (const key of keys) if (source[key] !== undefined && source[key] !== null) out[key] = source[key];
  return out;
}

const UUID = /\b[0-9a-f]{8}-[0-9a-f]{4}-[1-8][0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}\b/i;
const ID_KEYS = /^(agency_?id|user_?id|owner_?id|created_?by|updated_?by|membership_?id|member_?id|session_?id)$/i;
const SECRET_KEYS = /(pass(word|wd|phrase)?$|^pwd$|secret|token|api[_-]?key|private[_-]?key|credential|^authorization$|^cookie$|bearer)/i;
const PERSONAL_KEYS = /^(ssn|social_security(_number)?|date_of_birth|dob|cin|mbi|medicare_id|medi_cal_id|first_name|last_name|email|phone|home_address|address_line_?1)$/i;
const PEOPLE_SECTIONS = /^(members?|users?|people|persons?|memberships?|staff|contacts?|records?|accounts?|sessions?|invitations?|audit(_log)?|attachments?|files?|documents)$/i;
/** Record types that hold a person's own information. A pack that carries rows of these is refused. */
const MEMBER_RECORD_TYPES = /^(member|member_contact|coverage|episode|referral|note|authorization|lead|contact|consent|diagnosis|medication|allergy|form_response|claim|service_line|calendar_event)$/;
const SECRET_VALUES: Array<[RegExp, string]> = [
  [/\b(?!000|666|9\d\d)\d{3}-(?!00)\d{2}-(?!0000)\d{4}\b/, 'what looks like a Social Security number'],
  [/-----BEGIN [A-Z ]*PRIVATE KEY-----/, 'a private key'],
  [/\b(sk|pk|rk)_(live|test)_[A-Za-z0-9]{10,}/, 'what looks like an API key'],
  [/\bBearer\s+[A-Za-z0-9._~+/-]{20,}/, 'a sign-in token'],
  [/\beyJ[A-Za-z0-9_-]{10,}\.[A-Za-z0-9_-]{10,}\./, 'a sign-in token'],
];
/** Maps keyed by a field's own key (labels, help text) are configuration even when the field is called "ssn". */
const FIELD_KEYED_MAPS = new Set(['fieldLabels', 'fieldHelp', 'values', 'valueMap', 'translations']);

export interface ScanFinding { path: string; reason: string }

const isFilled = (value: unknown) => value !== null && value !== undefined && value !== '' && !(Array.isArray(value) && value.length === 0);

/** Walks any value and reports member data, people, sign-in details, secrets and agency or user IDs. */
export function scanValue(value: unknown, path = '', findings: ScanFinding[] = [], parentKey = ''): ScanFinding[] {
  if (findings.length >= 50) return findings;
  if (typeof value === 'string') {
    if (UUID.test(value)) findings.push({ path, reason: 'the ID of one agency’s own record or user' });
    for (const [pattern, what] of SECRET_VALUES) if (pattern.test(value)) findings.push({ path, reason: what });
    return findings;
  }
  if (Array.isArray(value)) { value.forEach((v, i) => scanValue(v, `${path}[${i}]`, findings, parentKey)); return findings; }
  if (value && typeof value === 'object') {
    for (const [key, child] of Object.entries(value as Record<string, unknown>)) {
      const at = path ? `${path}.${key}` : key;
      if (!FIELD_KEYED_MAPS.has(parentKey) && isFilled(child)) {
        if (SECRET_KEYS.test(key) && typeof child !== 'boolean') findings.push({ path: at, reason: 'a password, key, token or other secret' });
        else if (ID_KEYS.test(key) && typeof child === 'string') findings.push({ path: at, reason: 'the ID of an agency, a user or a member' });
        else if (PERSONAL_KEYS.test(key) && (typeof child === 'string' || typeof child === 'number') && !looksLikeConfiguration(key, child)) findings.push({ path: at, reason: 'personal information' });
      }
      scanValue(child, at, findings, key);
    }
  }
  return findings;
}

/** A merge field such as {{member.first_name}} or a field key is configuration, not a person's information. */
function looksLikeConfiguration(key: string, value: string | number): boolean {
  if (typeof value !== 'string') return false;
  return value.includes('{{') || value === key || /^(subject|record|member|owner)\.[a-z_.]+$/.test(value);
}

/**
 * Checks a whole pack (an export about to be saved, or a file someone uploaded). Returns the reasons to refuse it;
 * an empty list means the pack is safe to store.
 */
export function scanPack(raw: unknown): ScanFinding[] {
  const findings: ScanFinding[] = [];
  if (!raw || typeof raw !== 'object' || Array.isArray(raw)) return [{ path: '', reason: 'not a configuration pack file' }];
  const pack = raw as Record<string, unknown>;
  if (pack.format !== PACK_FORMAT) findings.push({ path: 'format', reason: 'not a SupportSync configuration pack file' });
  if (pack.formatVersion !== 1) findings.push({ path: 'formatVersion', reason: 'made by a version of SupportSync this one cannot read' });
  for (const key of Object.keys(pack)) {
    if (!['format', 'formatVersion', 'name', 'description', 'sections', 'leftOut', 'exportedAt', 'version', 'hash', 'notes'].includes(key)) findings.push({ path: key, reason: PEOPLE_SECTIONS.test(key) ? 'a list of people or records, which a pack must never carry' : 'a part this version of SupportSync doesn’t support' });
  }
  const sections = pack.sections;
  if (!sections || typeof sections !== 'object' || Array.isArray(sections)) { findings.push({ path: 'sections', reason: 'no configuration sections' }); return findings; }
  for (const [section, items] of Object.entries(sections as Record<string, unknown>)) {
    if (!(SECTION_KEYS as readonly string[]).includes(section)) {
      findings.push({ path: `sections.${section}`, reason: PEOPLE_SECTIONS.test(section) || MEMBER_RECORD_TYPES.test(section) ? 'member records, people or users, which a pack must never carry' : 'a section this version of SupportSync doesn’t support' });
      continue;
    }
    if (!Array.isArray(items)) { findings.push({ path: `sections.${section}`, reason: 'not a list of items' }); continue; }
    items.forEach((item, index) => {
      const at = `sections.${section}[${index}]`;
      if (!item || typeof item !== 'object' || typeof (item as PackItem).key !== 'string' || typeof (item as PackItem).label !== 'string' || !(item as PackItem).data || typeof (item as PackItem).data !== 'object') { findings.push({ path: at, reason: 'an item with no key, name or content' }); return; }
      for (const key of Object.keys(item as object)) if (!['key', 'label', 'data', 'refs', 'source'].includes(key)) findings.push({ path: `${at}.${key}`, reason: 'a part this version of SupportSync doesn’t support' });
      const data = (item as PackItem).data;
      // Rows of a member record type hidden inside a section.
      const object = typeof data.object === 'string' ? data.object : null;
      if (Array.isArray(data.records) || Array.isArray(data.rows) || Array.isArray(data.members) || Array.isArray(data.users)) findings.push({ path: `${at}.data`, reason: object && MEMBER_RECORD_TYPES.test(object) ? 'member records' : 'rows of records, which a pack must never carry' });
      scanValue(data, `${at}.data`, findings);
      scanValue((item as PackItem).refs ?? {}, `${at}.refs`, findings); scanValue((item as PackItem).source ?? {}, `${at}.source`, findings);
    });
  }
  return findings;
}

/** One sentence an Operator can act on. Never repeats the offending value. */
export function refusalMessage(findings: ScanFinding[]): string {
  const reasons = [...new Set(findings.map((f) => f.reason))].slice(0, 4);
  return `This pack was refused because it contains ${reasons.join('; ')}. A configuration pack carries settings only, never members, people, users, sign-in details or secrets. Found at: ${findings.slice(0, 5).map((f) => f.path || 'the top of the file').join(', ')}.`;
}

/** True when a piece of configuration points at one agency's own record or user and so cannot travel. */
export const carriesIds = (value: unknown): boolean => scanValue(value).some((f) => f.reason.includes('ID'));

/** What a pack never holds, said wherever a setup is copied. */
export const NOT_IN_PACK: Array<[string, string]> = [['Standard forms, reports, goals and care plan templates', 'All agencies already have these. Only what your agency made or changed is counted and copied.'], ['Health plans, contracts, rates and billing rules', 'Each agency has its own. Changes to them need a source document and a second person.'], ['Agency profile, sites, teams, staff, queues and working hours', 'They belong to one agency.'], ['Connections, sender numbers and passwords', 'They are set up in each agency.'], ['Resource directory listings', 'They hold phone numbers and addresses of local programs. Only the needs they are sorted by are copied.'], ['Who must take a course, and who is told about what', 'Requirements need the source that a named person checked, and notices are each person’s own choice.'], ['Members and their records', 'Never copied.']];
