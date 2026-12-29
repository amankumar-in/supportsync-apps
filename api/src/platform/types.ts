// The building blocks every record type (object) is described with. One definition drives the
// database table, validation, the API, list pages, record pages, forms, filters, import/export,
// audit history and what an agency can customise in Setup.

export type FieldType =
  | 'text' | 'textarea' | 'richtext' | 'number' | 'currency' | 'percent'
  | 'date' | 'datetime' | 'time' | 'boolean'
  | 'picklist' | 'multipicklist' | 'tags'
  | 'lookup' | 'user' | 'email' | 'phone' | 'url' | 'json' | 'autonumber';

export type FieldDisplay = 'rating' | 'duration' | 'masked' | 'address' | 'file';
export interface FieldDef {
  key: string;
  label: string;
  type: FieldType;
  required?: boolean;
  /** Key of the dropdown list (see platform/picklists.ts) for picklist and multipicklist fields. */
  picklist?: string;
  /** Record type a lookup points to. */
  ref?: string;
  /** A text field that offers a list the agency keeps and stores the words themselves, so that words typed or imported earlier stay. */
  wordsFrom?: string;
  /** For a json field that keeps a list of records: 'user' for people, or the record type. Forms then offer a picker. */
  listOf?: string;
  /** For a person field: only people with these roles are offered (a care manager list never offers the biller). */
  roles?: string[];
  help?: string;
  placeholder?: string;
  /** The name of a medication or an allergy: known names are offered, and a name the drug families do not know is said so. */
  drugName?: 'drug' | 'allergy';
  /** Also asked on the short form of a new record. */
  quickAdd?: boolean;
  /** Not offered when somebody filters or searches the list. The agency's own choice; saved views that use it keep working. */
  offFilters?: boolean;
  /** Hidden from people without the "See sensitive information" permission; every view is audited. */
  sensitive?: boolean;
  /** Another permission that opens this field. With `sensitive` it takes the place of "See sensitive information", and the value shows on its own record only: every list, report and file has dots. Without `sensitive` (amounts that need `rate.view`) the field is empty for everyone else, and nothing filters, sorts or counts by it. */
  seenWith?: string;
  /** The field of the same record that lists which values are restricted. Reports show dots for them to people without the same permission. */
  restrictedBy?: string;
  /** Says as much as the name of the program (a procedure code, a diagnosis, a reason). Beside a restricted program it is empty for everyone but billing and whoever opened the member's restricted records. */
  withProgram?: boolean;
  /** Says what a score made from sensitive answers said: empty in lists, filters, sorts and reports for whoever may not read those, on a row marked `score_restricted`. */
  byAnswers?: boolean;
  /** Words about the case a record belongs to, on a type that stays readable when the case is restricted (a task): empty for whoever did not open the case (`episode_id` or `referral_id`). */
  withCase?: boolean;
  /** Says what an urgent safety task is about (platform/alarm.ts): empty for whoever may not open notes. 'subject' reads "Urgent: call the care team" instead. */
  inAlarm?: true | 'subject';
  /** Left off forms and pages until an admin switches it on. Imports and the record still keep it. */
  offByDefault?: boolean;
  /** Stored encrypted, on every record. A number (true) is found by the whole number only, through its key in `<field>__match` (db/tags.ts, `matchKey`); it answers no other filter, no sort order and no total.
   *  'whole': a text or file that holds such numbers (a claim file, what a payer was asked). Nothing finds it but whether it is there.
   *  'file': the same for a text that is a file. Its contents lie in the file store and the column holds only the reference (db/files.ts). */
  sealed?: true | 'whole' | 'file';
  /** Holds restricted parts inside it that only the record's own screen can hide. The generic routes leave it out for people without the same permission. */
  ownScreen?: boolean;
  /** A whole file that names several members (a claim file, a remittance). Only a role that opens every member gets it; for the others the generic routes leave it out and nothing filters or reports by it. */
  wholeFile?: boolean;
  /** About the staff member in this field (why somebody is off): read by them and by who manages staff, pay or HR, and empty for everyone else. */
  privateOf?: string;
  /** Part of an address that nobody reads on the record while it is confidential: the yes/no field that says so, or 'household' for somebody who lives with the member (platform/confidential-address.ts). */
  apart?: string;
  /** Set by the system, not editable in forms. */
  readOnly?: boolean;
  /** Read-only on the page of this agency (page layout). Only what a person sends from a form is refused; steps of the product still set it. */
  locked?: boolean;
  /** Changed from its own control (for example the stage path), so it is left out of the edit form. */
  ownControl?: boolean;
  /** Says what happened to the record afterwards (a status, the last contact, why it was removed): the form for a new one leaves it out, and its default applies. */
  later?: boolean;
  /** The default is only for a person entering the record, never for one the software makes on their behalf. */
  defaultForPeople?: boolean;
  default?: unknown;
  unique?: boolean;
  searchable?: boolean;
  maxLength?: number;
  min?: number;
  max?: number;
  /** Input mask or validation: ssn, npi, cin (Medi-Cal Client Index Number), zip, state, icd10, hcpcs, mbi. */
  format?: 'ssn' | 'npi' | 'cin' | 'zip' | 'state' | 'icd10' | 'hcpcs' | 'mbi' | 'ein';
  /** Show this field only when another field has one of these values. */
  visibleWhen?: { field: string; in: unknown[] };
  /** Shown only while the date in that field makes the person younger than this (facts about minors). */
  underAge?: { field: string; years: number };
  /** When the server refuses it empty: any one of these. `set`: the other field has a value. The form marks it as needed; the object's own rule still checks. */
  requiredWhen?: Array<{ field: string; in?: unknown[]; set?: boolean; /** Once another value than the one on file is typed there. With `new` also on a new record. */ changed?: 'edit' | 'new' }>;
  /** Agency-added field (stored in the record's custom column). */
  custom?: boolean;
  /** How many decimals a number may have. */
  decimals?: number;
  /** The form a text must have: 9 is a digit, A a letter, * either, any other sign itself. */
  pattern?: string;
  /** A date that cannot lie ahead, or not behind, today. */
  dates?: 'not_future' | 'not_past';
  /** A date that must not be before this other date of the record. */
  after?: string;
  /** Only some of the choices go with an answer to another field. An answer that is not listed allows every choice. */
  dependsOn?: { field: string; map: Record<string, string[]> };
  /** Records offered in the picker: those whose field `key` holds the answer to the field `from` of this form (a person's own certificates). */
  offers?: { key: string; from: string };
  /** Roles (by key) that do not see this field, or only read it. Asked in one place: `fieldsFor` in platform/fields.ts. */
  access?: Record<string, 'hidden' | 'read'>;
  /** Another way to enter and show the same kind of value: a number as stars or as hours and minutes, a text of which only the end is shown, a long text as an address, a link to a document as a file. */
  display?: FieldDisplay;
  /** What is said when a text does not have its form. */
  patternMessage?: string;
  /** Protected by the rules of restricted records: only people approved for this kind see the value, one record at a time and with a reason (platform/shown-values.ts). */
  kind?: string;
  /** Numbers given one after the other when a record is added. */
  numbering?: { prefix?: string; digits?: number };
  /** Worked out from other fields when it is read (platform/formula.ts), so it is never out of date. */
  formula?: string;
  /** Worked out over the records that link here: how many, or the sum, average, smallest or largest of one of their fields. */
  rollup?: { object: string; field: string; op: 'count' | 'sum' | 'avg' | 'min' | 'max'; of?: string; filters?: Filter[]; match?: 'and' | 'or' };
  /** Set by `linkComputed`: the SQL of a worked-out field, the record types and custom fields it reads, and why it cannot work. */
  sql?: (alias: string) => string;
  /** A worked-out field over encrypted values: the condition that finds a record by one whole value, which the column itself cannot answer. */
  findBy?: (alias: string, agencyId: string, filter: { op: string; value?: unknown }, p: (value: unknown) => string) => string;
  needs?: () => { types: Set<string>; fields: FieldDef[] };
  problem?: string;
}

export interface SectionDef {
  key: string;
  label: string;
  columns?: 1 | 2 | 3 | 4;
  fields: string[];
  collapsed?: boolean;
  /** Fields of this section that a person must fill in, and fields that a person only reads on this page (what the product fills in still arrives). */
  required?: string[];
  locked?: string[];
}

export interface RelatedDef {
  object: string;
  /** Lookup field on the related object that points back to this record. */
  field: string;
  label?: string;
  columns?: string[];
}

export interface RecordRow {
  id: string;
  agency_id: string;
  owner_id: string | null;
  created_at: string;
  created_by: string | null;
  updated_at: string;
  updated_by: string | null;
  deleted_at: string | null;
  custom: Record<string, unknown>;
  [field: string]: unknown;
}

export interface HookContext {
  agencyId: string;
  userId: string;
  userName: string;
  /** True when a system process (an import, a migration, the case engine) saves, not a person's screen. */
  system?: boolean;
  /** True when records of a prior system are moved in as they are: what does not fit is told afterwards, not refused. */
  incomplete?: boolean;
  /** Whether the person saving has a named permission. */
  can: (permission: string) => boolean;
  /** Run SQL inside the same transaction as the save. */
  query: <T = Record<string, unknown>>(text: string, params?: unknown[]) => Promise<T[]>;
}

export interface ObjectHooks {
  /** Change or reject a record before it is saved. Throw badRequest(...) to stop the save. */
  beforeSave?: (ctx: HookContext, next: Record<string, unknown>, existing: RecordRow | null) => Promise<void> | void;
  afterSave?: (ctx: HookContext, saved: RecordRow, existing: RecordRow | null) => Promise<void> | void;
  /** Stop a delete (for example of a signed note). Throw badRequest(...) with a plain reason. */
  beforeDelete?: (ctx: HookContext, existing: RecordRow) => Promise<void> | void;
}

export interface ObjectDef {
  /** Records in these states are left out of the list people start from and out of pickers until someone searches for them. */
  outOfUse?: { field: string; values: string[] };
  key: string;
  label: string;
  plural: string;
  /** What one counts in it, when the plural names the whole: “No disclosures” for the Disclosure log. */
  items?: string;
  description?: string;
  /** Navigation group this record type is listed under. */
  group: string;
  icon?: string;
  /** Field shown as the record's name, or a template such as "{last_name}, {first_name}". */
  nameField?: string;
  nameTemplate?: string;
  fields: FieldDef[];
  sections: SectionDef[];
  listColumns: string[];
  related?: RelatedDef[];
  /** Picklist field shown as a progress path on the record and used for board (kanban) columns. */
  stageField?: string;
  /** The picklist field that says which of the stages apply: the pipeline of an opportunity, the type of a lead. */
  processField?: string;
  /** Date or datetime field used by the calendar view of the list. */
  dateField?: string;
  /** Prefix for the automatic record number (field "number"), e.g. REF gives REF-000123. */
  numberPrefix?: string;
  /**
   * Yes/no field that marks a row as restricted. Restricted rows are invisible (lists, search, totals, exports,
   * direct links) to people without the "See sensitive information" permission, except the person who wrote them.
   */
  restrictedField?: string;
  /** Its records can carry sensitive tags (platform/sensitive.ts). Every type with a `restrictedField` and a member can already. */
  taggable?: boolean;
  /** On a taggable type without a `member_id`: the field that names the member once there is one, or null when there never is. The table then gets a `member_id` that follows it, for the rule of the database. */
  memberFrom?: string | null;
  /** A record of this type that is about the member as a whole, whichever case it was made in: a general sharing form counts for every program. In a tagged case it stays readable and keeps no link to the case. */
  aboutMemberOnly?: (row: Record<string, unknown>) => boolean;
  /** Whether the words on such a record give away what the case is about: it then closes with the case after all. `tags`: the tagged programs it names, whose tags it takes wherever it was made. */
  tellsRestricted?: (agencyId: string, row: Record<string, unknown>) => Promise<{ tells: boolean; tags: string[] }>;
  /** Fields of a tagged record that stay readable in the database, because work looks inside them: who is busy, which link belongs to it. Never what somebody wrote about the member. */
  unsealed?: string[];
  /** Links over which a tag does not come to this record. The note of a visit can be sensitive by itself, and the visit is still an ordinary one. */
  noTagsFrom?: string[];
  /**
   * Extra visibility rule for rows of this type, applied everywhere rows are read (lists, search, totals, reports,
   * exports, direct links). Return a SQL condition on alias `t` (use param(value) for values) or null for no limit.
   */
  /** Exports of some of its records need a permission of their own, such as leads that hold health information. `when` answers a condition on t. */
  exportNeeds?: { permission: string; when: string; message: string };
  rowFilter?: (ctx: import('../lib/context.js').Ctx, param: (value: unknown) => string) => string | null;
  /** The row filter is the whole rule on who sees a record: the role's own/team/all access is not added to it. */
  ownAccessRule?: boolean;
  /** Only people with this special permission add, change or delete these records. */
  writePermission?: string;
  /** Every staff role can read these records, whatever its access to the group. */
  everyoneViews?: boolean;
  /** Contains protected health information: views are audited. */
  phi?: boolean;
  /** Hide from the main navigation (reached from a parent record or a dedicated screen). */
  hidden?: boolean;
  /** One record per real person or event: offering a copy would only make a duplicate. */
  noClone?: boolean;
  /** Evidence: records are added, never edited or deleted. The screens leave those actions out, and the record's own hooks refuse them. */
  addOnly?: boolean;
  /** Only the product's own steps add records: with `addOnly`, the general screens then offer nothing but reading. The save hook refuses the rest. */
  kept?: boolean;
  /** What to do instead of deleting. Nobody deletes such a record, whatever the role: the screens do not offer it and the engine refuses with this sentence. The product's own undo steps still can. */
  neverDeleted?: string;
  /** Dedicated screen that replaces the generic list page, e.g. "/calendar". */
  route?: string;
  hooks?: ObjectHooks;
  defaultSort?: { field: string; dir: 'asc' | 'desc' };
}

export interface PicklistOption {
  value: string;
  label: string;
  color?: string;
  active?: boolean;
  /** Left out of the lists people choose from, and still valid (`hidden-options.ts`). */
  hidden?: boolean;
  /** What a reason means in plain words, shown beside it to the person who works on it. */
  tells?: string;
  /** A program added in the console after the agency made the list its own: it joins the end of that list. */
  added?: boolean;
  /** A value the agency added to a billing list: the built-in value that rules and reports treat it as. */
  counts_as?: string;
  /** A small picture shown with the value (task types). */
  icon?: string;
  /** For stage lists: this value ends the process (won/lost/closed). */
  closed?: boolean;
  /** For opportunity stages: the pipelines that use this stage. Every pipeline uses it when left out. */
  pipelines?: string[];
  /** For stage lists: the stages a record may go to from here. Any when empty. */
  moves_to?: string[];
  /** For sub-statuses of a case: the stage of the case in which the value can be chosen. Any when empty. */
  in_stage?: string | null;
  /** For stage lists: a closed value that was won or lost. */
  outcome?: 'won' | 'lost' | null;
  /** Chance of winning in this stage, 0 to 100, and where it counts in the forecast. */
  probability?: number | null;
  forecast?: 'pipeline' | 'best_case' | 'commit' | 'omitted' | null;
  /** Fields that must be filled before a record enters this stage, and the roles (by key) that may move one here. Nobody is left out when empty. */
  required?: string[];
  roles?: string[];
  /** What to do in this stage, shown under the stages on the record. */
  guidance?: string;
  /** Days without any activity after which the record is marked. */
  stale_days?: number | null;
  /** For relationships: how the other record reads the same link. */
  reverse?: string;
  /** For pipelines: records only move to a later stage. */
  forward_only?: boolean;
  /** First and last day on which the value can be chosen, for records of those days. `dated` is worked out: only the dates keep it out today. */
  start_date?: string | null;
  end_date?: string | null;
  dated?: boolean;
}

/** Filters that count as one, in brackets: "(county is A or B) and status is New". */
export interface FilterSet { filters: Array<Omit<Filter, 'op'> & { op: Filter['op'] }>; match?: 'and' | 'or'; within?: FilterSet[] }

export interface Filter {
  field: string;
  op: 'eq' | 'ne' | 'contains' | 'not_contains' | 'starts_with' | 'in' | 'not_in' | 'gt' | 'gte' | 'lt' | 'lte' | 'between' | 'is_empty' | 'is_not_empty' | 'relative';
  value?: unknown;
}
