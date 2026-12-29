// Calls to the clinical documentation server routes (contract: docs/api/clinical.md) and the shapes they return.
import { languageName } from './forms-eval';
import { keepPreviousData, useQuery, useQueryClient, type UseQueryResult } from '@tanstack/react-query';
import { useEffect } from 'react';
import { api } from '../../lib/api';
import { useMeta } from '../../lib/meta';
import type { RecordRow } from '../../lib/types';
import type { Answers, ContactTiers, DefinitionDiff, FormDefinition, FormEvaluation, PrintPayload } from './forms-eval';

const BASE = '/api/clinical';
export const cGet = <T,>(path: string) => api<T>(`${BASE}${path}`);
export const cPost = <T,>(path: string, json: unknown = {}) => api<T>(`${BASE}${path}`, { json });
export const cPatch = <T,>(path: string, json: unknown = {}, init: Pick<RequestInit, 'hold'> = {}) => api<T>(`${BASE}${path}`, { json, method: 'PATCH', ...init });
export const cPut = <T,>(path: string, json: unknown = {}) => api<T>(`${BASE}${path}`, { json, method: 'PUT' });

/** The server writes its messages for users, so they are shown as they are. */
export const errorText = (e: unknown, fallback = 'Something went wrong. Please try again.') => (e instanceof Error && e.message ? e.message : fallback);

/** Reads one clinical route. Every key starts with "clinical" so one call refreshes all of them after a change. */
export function useClinical<T>(key: unknown[], path: string | null | undefined, options: { keep?: boolean; refetchInterval?: number } = {}): UseQueryResult<T> {
  return useQuery({
    queryKey: ['clinical', ...key], queryFn: () => cGet<T>(path!), enabled: Boolean(path), retry: false,
    ...(options.keep ? { placeholderData: keepPreviousData } : {}), ...(options.refetchInterval ? { refetchInterval: options.refetchInterval } : {}),
  });
}

/** After a change: reload clinical screens and the generic record lists that show the same rows. */
export function useRefreshClinical() {
  const client = useQueryClient();
  return () => {
    void client.invalidateQueries({ queryKey: ['clinical'] });
    for (const key of ['records', 'record', 'aggregate', 'related-counts', 'history', 'activity']) void client.invalidateQueries({ queryKey: [key] });
  };
}

/** Today's date (YYYY-MM-DD) in the agency's time zone. */
export function useToday(): string {
  const { meta } = useMeta();
  try { return new Intl.DateTimeFormat('en-CA', { timeZone: meta.agency.timezone, year: 'numeric', month: '2-digit', day: '2-digit' }).format(new Date()); }
  catch { return new Date().toISOString().slice(0, 10); }
}

// ----- Forms -----
export interface FormRow extends RecordRow {
  key: string; name: string; category: string; status: 'draft' | 'published' | 'retired'; description: string | null; note_types: string[] | null; languages: string[] | null;
  who_may_fill: string[] | null; published_version: number | null; published_at: string | null; standard: boolean | null; locked_content: boolean | null; wording_pending: boolean | null;
  license_status: string | null; license_note: string | null; license_confirm_needed: boolean | null; license_confirmed_at: string | null; license_reference: string | null;
  source_name: string | null; source_edition: string | null; min_age: number | null; max_age: number | null; draft?: FormDefinition | null;
  /** Empty offers it to every program or role. */ program_ids?: string[] | null; role_ids?: string[] | null; program_id?: string | null;
}
export interface FormVersionRow { id: string; version: number; published_at: string; published_by: string | null; change_note: string | null; retired_on: string | null; checksum: string; effective_on?: string | null }
export interface FormDetail { /** Who read each translation, and whether it still stands. */ reviews?: Record<string, { reviewer: string; at: string; current: boolean }>; form: FormRow; versions: FormVersionRow[]; /** The draft differs from the last published version. */ changed: boolean; /** The draft as it stands is waiting for approval. */ requested: boolean; problems: string[]; wordingPending: string[]; missingTranslations: string[] | number | Record<string, unknown> }
export interface FormCompare { from: number | string; to: number | string; diff: DefinitionDiff }

export interface ResponseRow extends RecordRow {
  number: string; form_id: string; form_key: string; form_name: string; category: string; version: number | null; member_id: string; episode_id: string | null;
  status: 'draft' | 'completed' | 'signed' | 'amended'; language: string; fill_source: string; administered_on: string | null; due_date: string | null; answers: Answers;
  scores: Record<string, unknown> | null; alerts: Array<{ key: string; severity: string; message: string; flag?: string | null }> | null; flags: string[] | null; outcome: string | null;
  total_score: number | null; score_band: string | null; stop_reason: string | null; practice_mode: boolean | null; verified: boolean | null; verified_at: string | null;
  completed_at: string | null; signed_at: string | null; signer_name: string | null; signer_credentials: string | null; review_status: string; review_comment: string | null;
  prior_response_id: string | null; is_reassessment: boolean | null; amendments: Array<{ at: string; by?: string; by_name?: string; reason: string; text: string }> | null;
  link_expires_at: string | null; link_used_at: string | null; sensitive: boolean | null; note_id: string | null;
  override: Record<string, unknown> | null; unanswered?: unknown;
}
export interface TaskRef { id: string; subject?: string; priority?: string; due_date?: string | null; owner_id?: string | null; _name?: string | null }
export interface ResponseView { response: ResponseRow; definition: FormDefinition; evaluation: FormEvaluation | null; watermark: string | null; tasks?: TaskRef[]; needsSignature?: boolean; prior?: ResponseRow; tier?: { suggested: string | null; reasons: Array<{ tier: string; key: string; label: string }>; open: Array<{ label: string; fields: string[] }>; set: ContactTiers }; /** Who has a signed assessment that waits for the clinician. */ clinician?: { name: string | null; licensed: boolean }; crisisProtocol?: string | null; /** The tasks a flagged answer made. */ followUps?: Array<{ id: string; subject: string; status: string; assignee_id: string | null }> }
export interface ScorePoint { id?: string; administered_on: string; total_score: number | null; score_band: string | null; outcome: string | null }
export type ResponsePrint = PrintPayload;

// ----- Chart -----
export interface ChartScreening { form_key: string; form_name: string; id: string; administered_on: string | null; total_score: number | null; score_band: string | null; outcome: string | null; status: string; flags?: string[] | null; [key: string]: unknown }
export interface ChartFlag { flag?: string; key?: string; label?: string; message?: string; severity?: string; response_id?: string; form_name?: string; on?: string; [key: string]: unknown }
/** Normal between two values, for an age in months. */
export interface VitalRange { vital: string; from: number; to: number | null; low: number | null; high: number | null; source: string }
export interface ChartView {
  member: { id: string; name: string; date_of_birth: string | null; age: number | null };
  problems: { active: RecordRow[]; resolved: RecordRow[]; primary: RecordRow | null };
  medications: { active: RecordRow[]; stopped: RecordRow[]; /** Someone recorded that the member takes nothing. */ none: { by: string; on: string } | null };
  warnings?: Record<string, { by: string | null; on: string }>;
  allergies: { list: RecordRow[]; noKnownAllergies: boolean; byHand: string | null; recorded: boolean; reviewed: { by: string | null; on: string } | null };
  vitals: { latest: RecordRow | null; recent: RecordRow[]; ranges: VitalRange[]; ranges_confirmed: boolean; minor: boolean; growth_missing: 'age' | 'sex' | null; growth_source: string | null; readings: Record<string, { flags: Record<string, 'low' | 'high'>; percentiles: { weight: number | null; height: number | null; bmi: number | null } | null }> };
  /** The parts of the record the member's programs use; null: all. */ sections: string[] | null;
  /** Parts where somebody asked and there is nothing. A part that is empty and not here was not asked about. */ none: Record<string, { by: string; on: string; source: string; answer: 'none' | 'unknown' }>;
  immunizations: RecordRow[]; histories: RecordRow[]; transitions: RecordRow[]; labs: RecordRow[]; consents: RecordRow[]; screenings: ChartScreening[]; flags: ChartFlag[];
  icd10: { release: string; codes: number };
}
export const useChart = (memberId: string | undefined) => useClinical<ChartView>(['chart', memberId], memberId ? `/members/${memberId}/chart` : null);

// ----- Settings and reference -----
export interface ClinicalSettings {
  noteLateEntryHours: number; noteSignDueHours: number; cosignRoles: string[]; cosignNoteTypes: string[]; copyForwardFields: string[]; draftVersionMinutes: number;
  carePlanReviewMonths: number; carePlanRequiresAssessment: boolean; consentReminderDays: number; housingConsentRequired: boolean;
  transitionFollowUpDays: number; referralStaleDays: number; referralFollowUpDays: number; screeningDesignated: boolean; reassessmentMonths: number | null; consentChecklist: string[]; consentRules: Array<{ types: string[]; program_id?: string | null; payer_id?: string | null; county?: string | null }>; housingCounties: Array<{ county: string; required: boolean; source: string }>;
  crisisProtocol: string; crisisPhone: string | null; flagTaskRoles: Record<string, string>; under21AssessmentReminderDays: number | null; assessmentFormDeciderId: string | null; riskFormula: { inputs: Array<{ label: string; kind: 'ed_visits' | 'admissions' | 'flag' | 'answer'; match?: string | null; points: number }>; levels: Array<{ label: string; min: number }> } | null;
}
export interface SettingsView { settings: ClinicalSettings; info: Record<string, { label: string; confirmed: boolean; source: string }>; defaults: ClinicalSettings }
export const useClinicalSettings = () => useClinical<SettingsView>(['settings'], '/settings');
export interface ReferenceView {
  ascmiForms: Record<string, { number: string; edition: string; permissions: string[] }>; carePlanDomains: Array<{ key: string; label: string }>; disclosureCategories: string[];
  loopClosureReasons: Record<string, string>; screeningOverride: { practitionerTypes: string[]; counterparts: string; reasons: Record<string, { text: string; result: string }> };
}
export const useClinicalReference = () => useClinical<ReferenceView>(['reference'], '/reference');

/** A member's open episodes first, for pickers on notes, forms and care plans. */
export function useMemberEpisodes(memberId: string | undefined) {
  return useQuery({
    queryKey: ['records', 'episode', 'for-member', memberId], enabled: Boolean(memberId),
    queryFn: () => api<{ records: RecordRow[] }>(`/api/o/episode/query`, { json: { filters: [{ field: 'member_id', op: 'eq', value: memberId }], sort: [{ field: 'created_at', dir: 'desc' }], pageSize: 50 } }).then((r) => r.records),
  });
}
/** With one open case, the form's case is filled in: "With one possible answer, it is filled in." A case somebody chose is left alone. */
export function useOnlyCase(episodes: RecordRow[] | undefined, form: { getFieldValue: (name: string) => unknown; setFieldValue: (name: string, value: unknown) => void }, name = 'episodeId'): void {
  const open = (episodes ?? []).filter((e) => !e.closed_on); const only = open.length === 1 ? String(open[0]!.id) : null;
  useEffect(() => { if (only && !form.getFieldValue(name)) form.setFieldValue(name, only); }, [only, form, name]);
}
/** The languages a form exists in, in words. */
export const languagesOf = (f: { languages: string[] | null }) => (f.languages ?? ['en']).map(languageName).join(', ');
