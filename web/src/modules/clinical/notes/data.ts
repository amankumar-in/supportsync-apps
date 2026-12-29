// Shapes and small helpers for the notes screens (server contract: docs/api/clinical.md, "Notes").
import { useQuery } from '@tanstack/react-query';
import dayjs from 'dayjs';
import { api } from '../../../lib/api';
import type { RecordRow } from '../../../lib/types';
import { useClinical, type FormRow } from '../api';
import type { JSONContent } from '@tiptap/core';
import type { RemovedFile } from '../../documents/files/Misfiled';
import type { Answers, FormDefinition } from '../forms-eval';

export interface GoalLink { goal_id: string; intervention_ids?: string[]; progress_pct?: number | null; status?: string | null; progress_note?: string | null }
/** A step that becomes work when the note is signed: a task for staff, a to-do on the member website for the member. */
export interface NextStep { id: string; text: string; kind: 'staff' | 'member' | 'contact'; contact_id?: string | null; contact_name?: string | null; assignee_id?: string | null; backup_id?: string | null; due_date?: string | null }
export interface Attached { object: 'document' | 'form_response'; id: string; label: string }
export interface AiOrigin { approved_by?: string | null; approved_at?: string | null; edits?: unknown; simulated?: boolean }
/** What the page holds beyond the plain words: their form by part, and the talk about them. */
export interface NoteWords { parts: Record<string, JSONContent[]>; suggestions: Array<{ id: string; by: string; mine: boolean; why: string | null; at: string }>; comments: Array<{ id: string; by: string; at: string; words: string; quote: string | null; mayResolve: boolean; replies: Array<{ id: string; by: string; at: string; words: string }> }> }
export interface Amendment { id: string; kind: 'amendment' | 'addendum'; at: string; by: string; by_name: string; credentials: string | null; reason: string; text: string; hash?: string }
export interface CopiedFields { sections?: Array<{ key: string; label: string; confirmed: boolean }>; from_number?: string; from_service_date?: string; fields?: string[]; at?: string; reviewed?: boolean }
export type NoteStatus = 'draft' | 'pending_cosign' | 'signed' | 'amended' | 'superseded' | 'entered_in_error' | 'closed_unsigned';
/** Notes that no longer stand. Lists leave them out until someone filters for them. */
export const NOT_IN_CHART = ['superseded', 'entered_in_error', 'closed_unsigned'];

export interface NoteRow extends RecordRow {
  visit_id?: string | null; visit_facts?: { modality?: string; ended_at?: string | null; start_time?: string | null; end_time?: string | null; attendees?: Array<{ name: string; role: string; how?: string }>; checks?: { consent?: string | null; identity?: string[] | null; location?: { description?: string | null; state?: string | null; at_home?: boolean } | null; callback?: string | null } } | null;
  number: string; member_id: string; episode_id: string | null; program_id: string | null; type: string; status: NoteStatus; service_date: string;
  start_time: string | null; end_time: string | null; duration_minutes: number | null; contact_method: string | null; place_of_service: string | null; mobile_team?: boolean | null; participants: string | null; member_present?: boolean | null;
  core_services: string[] | null; narrative: string | null; member_response: string | null; plan: string | null; billable: boolean | null; service_code: string | null;
  modifiers: string | null; units: number | null; diagnosis_code: string | null; authorization_id: string | null; sensitive: boolean | null; restriction_reason: string | null;
  author_id: string; signed_at: string | null; signed_as?: string | null; cosigned_as?: string | null; signer_name: string | null; signature_credentials: string | null; cosigner_id: string | null; cosigned_at: string | null;
  cosigner_name: string | null; cosigner_credentials: string | null; cosign_comment: string | null; cosign_requested: boolean | null; cosign_required: boolean | null; cosign_reason: string | null;
  returned_at: string | null; return_comment: string | null; amendments: Amendment[] | null; encounter_status: string | null; template_form_id: string | null; template_version: number | null;
  content: Answers | null; shared_section: string | null; group_session_id: string | null; copied_from_note_id: string | null; copied_fields: CopiedFields | null; goal_links: GoalLink[] | null;
  entered_at: string | null; late_entry: boolean | null; late_entry_reason: string | null; sign_due_at: string | null; autosaved_at: string | null; draft_version: number | null;
  /** The appointment it was started from. */ appointment_id?: string | null; interventions?: string[] | null; responses?: string[] | null; funding_source_id?: string | null; frozen_at?: string | null;
  author_role: string | null; content_hash: string | null; next_steps?: NextStep[] | null; attached?: Attached[] | null; ai_origin?: AiOrigin | null; corrects_id?: string | null; correction_reason?: string | null; superseded_by_id?: string | null; error_reason?: string | null; error_at?: string | null;
}
export interface OverlapWarning { noteId: string; number: string; with: 'same_staff' | 'same_member'; start_time: string | null; end_time: string | null; message: string }
export interface NoteAging { bucket: 'not_due' | 'due_soon' | 'overdue' | 'overdue_7_days' | 'overdue_30_days'; hoursLeft: number; daysOverdue: number }
export interface BillingOutlook { code: string | null; modifiers: string[]; units: number | null; missing: string | null }
/** Whether the member reads the note on the member website, and who holds it back. */
export interface NoteSharing { shown: boolean; off: string | null; helpers: boolean; hold: { label: string; detail: string | null; held_by_name: string; held_by_license: string | null; held_at: string; review_on: string } | null; reasons: Array<{ value: string; label: string }>; license: string | null; license_problem: string | null }
export interface NoteRules {
  required: Array<{ key: string; label: string; missing: boolean }>; logTimes: boolean; frozen: { since: string; message: string; canReopen: boolean } | null; codes: { confirmed: boolean; options: Array<{ code: string; modifiers: string[]; name: string }>; note: string | null };
  units: { units: number | null; label: string; confirmed: boolean }; copied: { from: string; sections: Array<{ key: string; label: string; confirmed: boolean; text: string }> } | null; sharing: NoteSharing | null; safetyPlan: { id: string; number: string; on: string } | null; fundingSources: Array<{ id: string; name: string }> | null; delete: { allowed: boolean };
}
export interface NoteView {
  rules: NoteRules;
  /** The member's cases in an ECM program. */ ecmEpisodes: string[];
  /** When the visit was booked; offered, never filled in. */ booked: { start: string; end: string } | null;
  /** What the charge would be, or what would hold it. */ billing: BillingOutlook | null;
  words: NoteWords; head: { /** The visit the note belongs to: its kind from the appointment, or the name of the group. */ visit?: { kind: 'home visit' | 'phone visit' | 'video visit' | 'office visit' | 'visit' | 'group'; group: string | null } | null; agency: string; program: string | null; member: string | null; born: string | null; allergies: string | null }; /** What each next step became. */ work: Record<string, { task_id: string | null; status: string }>; /** Co-signs unless the author chooses someone else. */ supervisor: { id: string; name: string } | null;
  /** Files taken off this note because they were about somebody else. */ removed?: RemovedFile[];
  note: NoteRow; template: { definition: FormDefinition; version: number } | null;
  goals: Array<{ id: string; goal: string; domain: string; status: string; progress_pct: number | null; care_plan_id: string }>;
  warnings: OverlapWarning[]; aging: NoteAging | null; noPlan?: boolean; can: { edit: boolean; sign: boolean; cosign: boolean; amend: boolean; correct: boolean; close?: boolean };
}
export interface NoteVersion { id: string; version: number; reason: string; saved_at: string; saved_by_name: string | null; snapshot: Partial<NoteRow> }
export interface UnsignedNote {
  id: string; number: string; type: string; status: NoteStatus; service_date: string; start_time: string | null; member_id: string; first_name: string; last_name: string; author_id: string; author_name: string;
  entered_at: string | null; late_entry: boolean | null; sign_due_at: string | null; cosigner_id: string | null; cosigner_name: string | null; signed_at: string | null; returned_at: string | null; return_comment: string | null;
  aging: NoteAging | null; days_waiting_for_cosign: number | null;
}
export interface UnsignedView { scope: string; signDueHours: number; counts: Record<string, number>; byAuthor: Array<{ author_id: string; author_name: string; drafts: number; overdue: number; pending_cosign: number }>; notes: UnsignedNote[] }
export interface SignatureCheck { signed: boolean; intact: boolean | null; signedAt?: string; signerName?: string; amendments?: number }

export interface Attendee { member_id: string; member_name?: string; episode_id?: string | null; attendance: string; individual_narrative?: string | null; individual_content?: Answers | null; minutes?: number | null; note_id?: string | null }

export const useNote = (id: string | undefined) => useClinical<NoteView>(['note', id], id ? `/notes/${id}` : null);
export const useNoteTemplates = (noteType?: string | null) => useClinical<{ forms: FormRow[] }>(['note-templates', noteType ?? ''], `/note-templates${noteType ? `?noteType=${encodeURIComponent(noteType)}` : ''}`);

/** Goals on the member's care plans that a note can be linked to, with their actions. */
export interface GoalOption { id: string; goal: string; domain: string; status: string; progress_pct: number | null; care_plan_id: string; plan_status?: string; /** On the plan in force of its episode: the approved one, or the draft while none is approved. */ current: boolean; interventions: Array<{ id: string; description: string; status: string }> }
export function useMemberGoals(memberId: string | undefined, enabled = true) {
  return useQuery({
    queryKey: ['clinical', 'member-goals', memberId], enabled: Boolean(memberId) && enabled, retry: false,
    queryFn: async (): Promise<GoalOption[]> => {
      const filters = [{ field: 'member_id', op: 'eq', value: memberId }];
      const [plans, goals, actions] = await Promise.all([
        api<{ records: RecordRow[] }>('/api/o/care_plan/query', { json: { filters, pageSize: 100 } }).catch(() => ({ records: [] as RecordRow[] })),
        api<{ records: RecordRow[] }>('/api/o/care_plan_goal/query', { json: { filters, pageSize: 200, sort: [{ field: 'position', dir: 'asc' }] } }),
        api<{ records: RecordRow[] }>('/api/o/care_plan_intervention/query', { json: { filters, pageSize: 500, sort: [{ field: 'position', dir: 'asc' }] } }).catch(() => ({ records: [] as RecordRow[] })),
      ]);
      const planStatus = new Map(plans.records.map((p) => [p.id, String(p.status)]));
      const RANK = ['active', 'in_review', 'returned', 'draft']; const inForce = new Map<string, RecordRow>();
      for (const p of plans.records) { const at = RANK.indexOf(String(p.status)); if (at < 0) continue; const best = inForce.get(String(p.episode_id)); if (!best || at < RANK.indexOf(String(best.status))) inForce.set(String(p.episode_id), p); } const current = new Set([...inForce.values()].map((p) => p.id));
      const all = goals.records.map((g) => ({
        id: g.id, goal: String(g.goal ?? ''), domain: String(g.domain ?? ''), status: String(g.status ?? ''), progress_pct: g.progress_pct as number | null, care_plan_id: String(g.care_plan_id), plan_status: planStatus.get(String(g.care_plan_id)), current: !plans.records.length || current.has(String(g.care_plan_id)),
        interventions: actions.records.filter((a) => a.goal_id === g.id).map((a) => ({ id: a.id, description: String(a.description ?? ''), status: String(a.status ?? '') })),
      }));
      return all;
    },
  });
}

export const minutesBetween = (start: string | null | undefined, end: string | null | undefined): number | null => {
  if (!start || !end) return null;
  const a = dayjs(start, 'HH:mm'); const b = dayjs(end, 'HH:mm');
  if (!a.isValid() || !b.isValid()) return null;
  const diff = b.diff(a, 'minute');
  return diff > 0 ? diff : null;
};
export const formatMinutes = (minutes: number | null | undefined) => {
  if (minutes === null || minutes === undefined) return '';
  if (minutes < 60) return `${minutes} min`;
  return `${Math.floor(minutes / 60)} hr${minutes % 60 ? ` ${minutes % 60} min` : ''}`;
};
export const isLocked = (status: string) => status !== 'draft';
export const agingText = (aging: NoteAging | null | undefined): { text: string; tone: 'default' | 'warn' | 'bad' } | null => {
  if (!aging) return null;
  if (aging.bucket === 'not_due') return { text: aging.hoursLeft >= 48 ? `Sign within ${Math.floor(aging.hoursLeft / 24)} days` : `Sign within ${Math.max(1, Math.round(aging.hoursLeft)) === 1 ? '1 hour' : `${Math.max(1, Math.round(aging.hoursLeft))} hours`}`, tone: 'default' };
  if (aging.bucket === 'due_soon') return { text: `Sign within ${Math.max(1, Math.round(aging.hoursLeft)) === 1 ? '1 hour' : `${Math.max(1, Math.round(aging.hoursLeft))} hours`}`, tone: 'warn' };
  return { text: aging.daysOverdue >= 1 ? `Signature overdue by ${aging.daysOverdue} day${aging.daysOverdue === 1 ? '' : 's'}` : 'Signature overdue', tone: 'bad' };
};

/** Labels for the header fields that can be carried forward from an earlier note. */
export const HEADER_LABELS: Record<string, string> = {
  type: 'Note type', contact_method: 'Contact method', place_of_service: 'Place of service', site_id: 'Site', participants: 'Participants', core_services: 'ECM core services', plan: 'Plan',
  service_code: 'Procedure code', modifiers: 'Modifiers', diagnosis_code: 'Diagnosis code', template_form_id: 'Template', narrative: 'Narrative', member_response: 'Member response', content: 'Template answers',
};

/** Who took part, in one line. A note of a session names the member among the others, so the word is not said again. */
export const participantsOf = (n: { member_present?: boolean | null; participants?: string | null }): string => [n.member_present === false ? 'Without the member' : /\(Member[,)]/.test(n.participants ?? '') ? null : 'Member', n.participants].filter(Boolean).join(', ');

/** A member's signed notes, newest first: the reference drawer lists them, the side of a draft shows the last one. */
export function useEarlierNotes(memberId: string | undefined, enabled = true) {
  return useQuery({
    queryKey: ['records', 'note', 'earlier', memberId], retry: false, enabled: Boolean(memberId) && enabled,
    queryFn: () => api<{ records: NoteRow[] }>('/api/o/note/query', { json: { filters: [{ field: 'member_id', op: 'eq', value: memberId }, { field: 'status', op: 'in', value: ['signed', 'amended', 'pending_cosign'] }], sort: [{ field: 'service_date', dir: 'desc' }], pageSize: 8 } }),
  });
}
