import type { OwnWords } from './nouns';
import type { LookupPurpose } from './lookup';
export type FieldType =
  | 'text' | 'textarea' | 'richtext' | 'number' | 'currency' | 'percent' | 'date' | 'datetime' | 'time' | 'boolean'
  | 'picklist' | 'multipicklist' | 'tags' | 'lookup' | 'user' | 'email' | 'phone' | 'url' | 'json' | 'autonumber';

export interface FieldDef {
  /** Also asked on the short form of a new record. */
  quickAdd?: boolean;
  offFilters?: boolean;
  /** Part of an address that is confidential for some records. */
  apart?: string;
  /** A text field that offers the words of a list the agency keeps. */
  wordsFrom?: string;
  /** A list of people ('user') or of one record type, kept as json. */
  listOf?: string;
  /** For a person field: only people with these roles are offered. */
  roles?: string[];
  /** For a person field: only these people are offered. */
  people?: string[];
  key: string; label: string; type: FieldType; required?: boolean; picklist?: string; ownIn?: { field: string; list: string }; ref?: string; help?: string; placeholder?: string; drugName?: 'drug' | 'allergy';
  sensitive?: boolean; /** Known only once the record exists: left out of the form for a new one. */ later?: boolean; /** Stored encrypted: found by the whole number only (true), or only by whether it is there. */ sealed?: true | 'whole' | 'file'; offByDefault?: boolean; readOnly?: boolean; /** Read-only on the agency's page. */ locked?: boolean; ownControl?: boolean; default?: unknown; maxLength?: number; min?: number; max?: number; format?: string;
  visibleWhen?: { field: string; in: unknown[] }; underAge?: { field: string; years: number }; requiredWhen?: Array<{ field: string; in?: unknown[]; set?: boolean; /** Once another value than the one on file is typed there. */ changed?: 'edit' | 'new' }>; custom?: boolean; searchable?: boolean; unique?: boolean; purpose?: LookupPurpose;
  /** Settings of the agency's own fields (api/src/platform/types.ts says what each means). */
  decimals?: number; pattern?: string; dates?: 'not_future' | 'not_past'; after?: string; dependsOn?: { field: string; map: Record<string, string[]> }; offers?: { key: string; from: string }; display?: 'rating' | 'duration' | 'masked' | 'address' | 'file'; patternMessage?: string; kind?: string; formula?: string; rollup?: object; problem?: string;
}
export interface SectionDef { key: string; label: string; columns?: 1 | 2 | 3 | 4; fields: string[]; collapsed?: boolean; /** Fields a person must fill in, or only reads, on this page. */ required?: string[]; locked?: string[] }
export interface RelatedDef { object: string; field: string; label?: string; columns?: string[] }
export interface ObjectDef {
  outOfUse?: { field: string; values: string[] };
  key: string; label: string; plural: string; items?: string; description?: string; group: string; icon?: string; nameField?: string; nameTemplate?: string;
  fields: FieldDef[]; sections: SectionDef[]; listColumns: string[]; related?: RelatedDef[]; stageField?: string; processField?: string; dateField?: string;
  numberPrefix?: string; phi?: boolean; hidden?: boolean; noClone?: boolean; /** What an import can do with this type. */ imports?: 'no' | 'add' | 'change'; addOnly?: boolean; kept?: boolean; neverDeleted?: string; route?: string; defaultSort?: { field: string; dir: 'asc' | 'desc' };
}
export interface PicklistOption { /** Left out of the lists people choose from, still valid. */ hidden?: boolean; /** What a hold reason means and what to do. */ tells?: string; /** Stages a record may go to from here; none means any. */ moves_to?: string[]; /** For a case sub-status: the stage of the case it belongs to. */ in_stage?: string | null; value: string; label: string; color?: string; icon?: string; active?: boolean; closed?: boolean; /** Pipelines (or lead types) this stage belongs to. None means all. */ pipelines?: string[]; outcome?: 'won' | 'lost' | null; probability?: number | null; forecast?: string | null; /** Fields asked for before a record enters the stage. */ required?: string[]; /** Role keys that may move a record here. */ roles?: string[]; guidance?: string; stale_days?: number | null; forward_only?: boolean; /** How the other record reads a relationship. */ reverse?: string; /** The standard value an added one counts as in rules and reports. */ counts_as?: string | null; /** First and last day the value can be chosen. `dated`: only its dates keep it out today. */ start_date?: string | null; end_date?: string | null; dated?: boolean }
export interface Picklist { key: string; label: string; locked: boolean; options: PicklistOption[] }
export interface Person { id: string; name: string; email: string; image: string | null; title: string | null; credentials: string | null; status: string; team_id: string | null; /** The role's name as the agency sees it. */ role: string; /** The role's fixed key; an agency's own role has its own key. */ role_key?: string; role_system?: boolean; /** Cannot be given members yet (staff clearance). */ not_cleared?: boolean; /** May review and co-sign other people’s work. */ cosigns?: boolean; /** Reviews from outside: no staff chat. */ outside_auditor?: boolean }
export interface Meta {
  /** An outside auditor nobody has approved: nothing is open yet. */
  /** An outside auditor: reads the approved records and nothing else. */
  auditor?: boolean;
  auditorWaiting?: boolean;
  /** Reads and changes nothing (an outside auditor, support). */
  readsOnly?: boolean;
  user: { id: string; name: string; email: string };
  /** The agency's own nouns, null for the standard ones (lib/own-words.ts). */ words: OwnWords | null;
  agency: { id: string; name: string; slug: string; timezone: string; legal_name: string | null; npi: string | null; tax_id: string | null; phone: string | null; address: Record<string, string> | null; branding: { primaryColor?: string; iconUrl?: string; logoNamed?: boolean; logoUrl?: string; appName?: string; printLogo?: boolean; printHeader?: string; printFooter?: string }; settings: Record<string, unknown> };
  /** Every record of this agency is made up. */ fictional?: boolean;
  agencies: Array<{ id: string; name: string; slug: string }>;
  membership: { id: string; team_id?: string | null; title: string | null; credentials: string | null; preferences: Record<string, unknown> };
  role: { id: string; key: string; based_on?: string | null; name: string; record_access: string; /** Supervised: never prints, downloads or exports. */ trainee?: boolean };
  /** An email of this agency really arrives: false in a demo or without a connection. */ emailArrives?: boolean;
  /** SupportSync’s own sales agency. */ salesWorkspace?: boolean;
  /** Why member records are closed to this person (clearance to work with members). */ notCleared?: string | null;
  /** Times in which staff worked without the system (platform/AfterOutage.tsx). */ outages?: Array<{ from: string; to: string }>;
  permissions: string[];
  objects: ObjectDef[];
  picklists: Picklist[];
  people: Person[];
  teams: Array<{ id: string; name: string; lead_user_id: string | null }>;
  roles: Array<{ id: string; name: string }>;
  platformOperator?: boolean;
  /** SupportSync staff who look into a ticket with this agency's approval: they only read. */ support?: { id: string; name: string; ends: string; /** They set up the agency and see no member. */ setup?: boolean };
  /** Record types of features the agency turned off. */ off?: string[]; /** How dates and numbers read on this person’s screen. */ formats?: { date: string; number: string };
  serverTime: string;
}
export interface RecordRow { id: string; _name?: string | null; _labels?: Record<string, string>; /** The member with the family name first, for a list sorted by name; `_labels` holds the name as it is said. */ _listed?: { member_id?: string }; _masked?: string[]; owner_id?: string | null; created_at: string; updated_at: string; [key: string]: unknown }
export type FilterOp = 'eq' | 'ne' | 'contains' | 'not_contains' | 'starts_with' | 'in' | 'not_in' | 'gt' | 'gte' | 'lt' | 'lte' | 'between' | 'is_empty' | 'is_not_empty' | 'relative';
export interface Filter { field: string; op: FilterOp; value?: unknown }
/** Filters in brackets: they count as one beside the others. */
export interface FilterSet { filters: Filter[]; match?: 'and' | 'or'; within?: FilterSet[] }
export interface Sort { field: string; dir: 'asc' | 'desc' }
export interface ListResult { records: RecordRow[]; total: number; page: number; pageSize: number }
export interface ViewConfig { /** Roles that start with this view. */ forRoles?: string[]; /** Can be copied and not changed. */ locked?: boolean; /** The view everyone starts with who has not chosen one. */ forEveryone?: boolean; filters?: Filter[]; match?: 'and' | 'or'; within?: FilterSet[]; /** The field whose values part the table. */ group?: string; sort?: Sort[]; columns?: string[]; layout?: 'table' | 'board' | 'split'; boardField?: string; pageSize?: number; density?: 'middle' | 'small' }
export interface SavedView { id: string; name: string; config: ViewConfig; /** Everyone at the agency sees it. */ shared: boolean; /** These teams see it. */ team_ids?: string[] | null; mine?: boolean; by_name?: string | null; position: number }

/** The records of a type in words, inside a sentence: “No disclosures”, not “No disclosure log”. */
export const itemsOf = (def: Pick<ObjectDef, 'plural' | 'items'>): string => (def.items ?? def.plural).toLowerCase();
