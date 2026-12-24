import type { RecordRow } from '../../lib/types';

export interface Item {
  id: string; name: string; detail: string; code: string | null; system: string | null; date: string | null; data: Record<string, unknown>; restricted: boolean; state: 'open' | 'added' | 'updated' | 'in_chart' | 'left_out'; reason: string | null; decided_by: string | null; decided_at: string | null; target_id: string | null;
  order: { id: string; number: string } | null; standing: 'new' | 'same' | 'different' | null; match: { id: string; name: string; detail: string } | null; differences: Array<{ field: string; ours: unknown; theirs: unknown }>;
}
export interface Group { kind: string; label: string; object: string | null; can_add: boolean; can_update: boolean; items: Item[]; only_here: Array<{ id: string; name: string }> }
export interface Suggestion { id: string; number: string; name: string; date_of_birth: string | null; city: string | null; phone: string | null; reasons: string[]; score: number; same: { name: boolean; dob: boolean } }
export interface RecordDetail { record: RecordRow; member: { id: string; name: string; number: string; date_of_birth: string | null } | null; groups: Group[]; hidden: number; suggestions: Suggestion[]; can_edit: boolean }
export interface PersonOn { first_name: string; last_name: string; date_of_birth: string | null; sex: string | null; ids: Array<{ value: string; kind: string }>; phone?: string | null; address?: { line1?: string | null; city?: string | null; state?: string | null; zip?: string | null } | null }

export interface PreviewEntry { key: string; name: string; detail: string; date: string | null; category: string; restricted: boolean; allowed: boolean; reason: string | null }
export interface Preview { named: boolean; can_sort: boolean; groups: Array<{ kind: string; label: string; entries: PreviewEntry[] }> }

export interface ConnectedApp { id: string; name: string; kind: 'member' | 'staff' | 'system'; client_id: string; has_secret: boolean; keys: number; redirect_uris: string[]; resources: string[]; services: string[]; launch_url: string | null; organization_id: string | null; organization: string | null; purpose: string | null; contact: string | null; may_send: boolean; may_bulk?: boolean; status: string; created_at: string; last_used_at: string | null; people: number; day_requests: number; day_errors: number }
export interface Setup { base: string; settings: { owner_id: string | null; member_apps: boolean; share_codes: boolean }; resources: string[]; services: string[]; reviewers: Array<{ id: string; name: string }>; apps: ConnectedApp[] }

export const KINDS: Array<{ value: string; label: string }> = [['problem', 'Problems'], ['medication', 'Medications'], ['allergy', 'Allergies'], ['result', 'Lab results'], ['vital', 'Vital signs'], ['immunization', 'Immunizations'], ['goal', 'Goals'], ['team', 'Care team'], ['visit', 'Visits']].map(([value, label]) => ({ value: value!, label: label! }));
/** What each FHIR resource holds, in the words staff and members use. */
export const RESOURCE_WORDS: Record<string, string> = { Patient: 'Name, birth date and contact details', Condition: 'Problems', MedicationRequest: 'Medications', AllergyIntolerance: 'Allergies', Immunization: 'Immunizations', Observation: 'Lab results and vital signs', DiagnosticReport: 'Lab reports', Goal: 'Goals', CarePlan: 'Care plan', CareTeam: 'Care team', Encounter: 'Visits', Coverage: 'Insurance', DocumentReference: 'Health summary document', QuestionnaireResponse: 'Completed forms', Provenance: 'Source of each record', Organization: 'Agency details', Procedure: 'Procedures', FamilyMemberHistory: 'Family history', forms: 'Open forms to fill in', appointments: 'See, book and change appointments', messages: 'Read and send secure messages', visits: 'Get video visit links', documents: 'Read shared documents' };
export const APP_KINDS: Record<string, string> = { member: 'Member app', staff: 'Staff app', system: 'Partner system' };
