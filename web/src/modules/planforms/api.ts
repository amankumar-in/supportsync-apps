// Plan forms: the health plan's own fillable forms, completed on the plan's PDF.
import { api } from '../../lib/api';
import { act } from '../../lib/act';
import type { Tone } from '../../ui/Page';

export interface Fix { label: string; path: string }
export interface ControlState {
  key: string; name: string; on?: string; page: number; type: 'text' | 'check' | 'signature'; x: number; y: number; w: number; h: number; label: string; asks?: string; /** The heading it stands under on the form. */ section?: string; /** A box for one date, and how the form writes it. */ date?: 'MM/DD/YYYY' | 'MM/DD/YY' | 'DD/MM/YY'; /** That day has already been. */ past?: true; /** The question that several separate boxes answer together: only one may be ticked. */ one?: string; /** Says only that a question was asked, or who answered it (AR: the authorized representative): the name of the box with the answer, and the question. */ asked?: { answer: string; question: string; who: string | null };
  mode: 'record' | 'entry' | 'never'; text?: string; checked?: boolean; options?: string[]; required: boolean; /** Added by the plan to the state's standard. */ extra?: true; attests?: string; why?: string; fix?: Fix; from?: string;
}
export interface FormSuggestion { id: string; control: string; page: number; label: string; value: string; now: string | null; from: string; take: boolean; fix?: Fix; /** What in the assessment gave it, where that says more than the value. */ why?: string; /** A box to tick, not words. */ check?: boolean }
export interface Todo { control: string; page: number; label: string; message: string; fix?: Fix; kind: 'conflict' | 'record' | 'entry' | 'print'; fact?: string }
export interface VersionRow { id: string; number: string; formId: string; title: string; version: number; status: string; finalizedAt: string | null; sentAt: string | null; acknowledgeBy: string | null; acknowledgedAt: string | null; finalKind?: 'signed' | 'attested' | null }
export interface PlanFormView {
  id: string; number: string; version: number; status: 'draft' | 'finalized' | 'sent' | 'acknowledged' | 'rejected' | 'superseded' | 'cancelled';
  state: 'hold' | 'needs_staff' | 'body_open' | 'ready' | null; rules: Array<{ box: string; message: string; level: 'hold' | 'notice' }>; newer: { number: string; sameFile: boolean } | null; path: 'file' | 'copy'; esign: boolean; practice: boolean; conditions: string | null; portal: string | null; map: { version: number; hash: string };
  route: { id: string; number: string; via: string; label: string; destination: string | null; users: string[]; reference: string | null; confirmed_on: string | null } | null; exception: { via: string; reason: string; by_name: string; at: string } | null; editionReason: string | null;
  answer: { value: 'accepted' | 'rejected'; on: string; reference: string | null; note: string | null } | null; answerBy: string | null; answerLate: boolean;
  form: { id: string; title: string; number: string; language: string; pages: number; purpose: string; channel: string; kind: string; hasSignature: boolean; url: string; consent: { tied: string[] } | null };
  plan: { name: string; accepted: boolean; acceptanceNote: string; retrieved: string; ackDays: number | null };
  member: { id: string; name: string; number: string } | null; referral: { id: string; number: string } | null; episode: { id: string; number: string } | null;
  identity: { ok: boolean; why: string; fix?: Fix }; refusal: string | null; /** It holds what a young person said in private: no parent or helper gets it. */ closed: boolean;
  /** Who the form names beside the member, or why nobody. */ named: { name: string | null; why: string | null; fix?: { label: string; path: string } } | null; controls: ControlState[]; progress: Array<{ page: number; questions: number; answered: number; first: string | null }>; todo: Todo[]; limits: Record<string, { maxLength?: number; multiline?: boolean }>; attested: Record<string, { by: string; name: string; at: string }>;
  final: { documentId: string; sha256: string; at: string; by: string | null; signedHow: string | null; statement: string | null; kind: 'signed' | 'attested' | null; signer: string | null; credential: string | null; signedAt: string | null } | null;
  sent: { at: string; by: string | null; via: string; reference: string | null; acknowledgeBy: string | null; late: boolean } | null;
  acknowledged: { at: string; by: string | null; reference: string | null } | null;
  correction: { of: string; reason: string | null } | null;
  versions: VersionRow[]; history: Array<{ id: number; at: string; user_name: string | null; action: string; summary: string | null; reason: string | null }>;
  holds: Array<{ id: string; code: string; reason: string; clearsWhen: string; openedAt: string }>;
  /** For an assessment: whether billing may bill it, recorded by billing. */ billing: { status: 'ready' | 'not_ready' | null; at: string | null; by: string | null; note: string | null } | null;
  review: { status: 'pending' | 'approved' | 'returned' | null; by: string | null; requestedBy: string | null; at: string | null; comment: string | null; unansweredReason: string | null } | null;
  can: { edit: boolean; act: boolean; finalize: boolean; billing: boolean; resolve: boolean; review: boolean; withdraw: boolean; send: boolean; reroute: boolean };
  /** Who gave each answer last. */ enteredBy: Record<string, { name: string; at: string }>; /** What another record says, or the assistant offers. */ suggestions: FormSuggestion[]; /** “No” and “Not sure” behind a box that prints only a Yes. */ said: Record<string, 'no' | 'unsure'>;
  /** Where each filled box stood on when the form was finished. */ basis: Array<{ box: string; page: number; label: string; type: 'payer' | 'checked' | 'person' | 'record'; source: string; by: string | null; on: string | null }> | null;
  signing: { requestId: string; status: string; documentId: string | null; documentName: string | null; signers: string | null; signedOn: string | null; current: boolean } | null;
  memberLanguage: string | null;
  /** The signed assessment that the form was filled from, with what still waits for a person's answer. */ behind: { id: string; on: string | null; by: string | null; filled: number; /** It changed after that. */ changed: boolean; open: OpenBox[] } | null; /** A signed assessment that this draft was not filled from yet. */ ready: { id: string; on: string | null } | null;
}
export interface OpenBox { key: string; boxes: string[]; ask: string; /** What the assessment says. */ said: string | null; why: string | null; /** Some of its lines were answered. */ part?: true; /** The same answer on the member's line and on the representative's, until a person says who gave it. */ lines?: Record<'member' | 'rep', { text: Record<string, string>; checks: Record<string, string> }>; control: string; page: number }
export interface FormOption {
  plan: string; statewide: boolean; set: string; url: string; blankKept: boolean; id: string; title: string; number: string; language: string; kind: string; phase: number; purpose: string; channel: string; pages: number; hasSignature: boolean;
  hash: string; mapVersion: number; requirement: 'required' | 'optional' | 'conditional' | null; requirementSource: string | null; rule: string | null; ruleProposed: boolean; ruleNote: string | null; due: string | null; dueWords: string | null; refusal: string | null; edition: 'current' | 'changed'; versions: VersionRow[];
}
export interface Options {
  plan: string | null; accepted: boolean; acceptanceNote: string | null; retrieved: string | null; payer: { id: string; name: string } | null; member: { id: string; name: string } | null;
  /** Kinds of which none, or more than one, of the plan's forms fits. */ choices: Array<{ kind: string; state: 'none' | 'several'; title: string; why: string | null; forms: string[] }>;
  referralId: string | null; episodeId: string | null; identity: { ok: boolean; why: string; fix?: Fix }; age: number | null; canEdit: boolean; forms: FormOption[]; /** Forms the plan asks for that are not in the library. */ absent: Array<{ kind: string; name: string | null; requirement: string; source: string; dueWords: string | null; rule: string; proposed: boolean }>;
  hand: { blanks: Array<{ id: string; title: string; kind: string; kind_label: string; edition: string }>; forms: Array<VersionRow & { kind: string; answer: string | null; answerBy: string | null }> } | null;
}
export interface Subject { memberId?: string | null; referralId?: string | null; episodeId?: string | null }

const qs = (values: Record<string, string | null | undefined>) => Object.entries(values).filter(([, v]) => v).map(([k, v]) => `${k}=${encodeURIComponent(String(v))}`).join('&');

export interface StartedForm extends VersionRow { kind: string; /** The payer it is for. */ plan: string | null; byHand: boolean; episodeId: string | null; signedBy: string | null; answer?: string | null }
export const getStarted = (memberId: string) => api<{ forms: StartedForm[] }>(`/api/plan-forms/started?${qs({ memberId })}`);
export const getOptions = (subject: Subject, kind?: string) => api<Options>(`/api/plan-forms/options?${qs({ ...subject, kind })}`);
export const startForm = (subject: Subject, formId: string, reason?: string) => api<{ id: string; created: boolean }>('/api/plan-forms', { json: { ...subject, formId, reason } });
export const getForm = (id: string) => api<PlanFormView>(`/api/plan-forms/${id}`);
export const saveEntries = (id: string, body: { text?: Record<string, string>; checks?: Record<string, string>; answers?: Record<string, 'no' | 'unsure' | ''> }) => api<PlanFormView>(`/api/plan-forms/${id}/entries`, { method: 'PUT', json: body });
export const getStatement = () => api<{ statement: string }>('/api/plan-forms/statement');
export interface ConsentInput { signedOn: string; signers: string[]; signerName: string; signerRelationship?: string | null; legalRepAuthority?: boolean; byHand?: Record<string, string> }
export const finalizeForm = (id: string, body: { statement: boolean; signedDocumentId?: string | null; signedHow?: string | null; signerName?: string | null; signerCredential?: string | null; signedOn?: string | null; acceptMissing?: boolean; consent?: ConsentInput | null }) => api<PlanFormView>(`/api/plan-forms/${id}/finalize`, { json: body });
export const startSigning = (id: string) => api<{ requestId: string }>(`/api/plan-forms/${id}/signing`, { json: {} });
export const fillFromAssessment = (id: string) => act<{ filled: number; changed: number; kept: number; form: PlanFormView }>('fill_plan_form_from_assessment', { form_id: id });
export const bringInCarePlan = (id: string) => api<{ placed: number; kept: number; left: Array<{ goal: string; why: string }>; plan: { id: string; number: string } | null; form: PlanFormView }>(`/api/plan-forms/${id}/bring-in-care-plan`, { json: {} });
export const requestFormReview = (id: string, reviewerId?: string | null, unansweredReason?: string | null) => api<PlanFormView>(`/api/plan-forms/${id}/review/request`, { json: { reviewerId: reviewerId ?? null, unansweredReason: unansweredReason ?? null } });
export const withdrawFormReview = (id: string) => api<PlanFormView>(`/api/plan-forms/${id}/review/withdraw`, { json: {} });
export const decideFormReview = (id: string, decision: 'approved' | 'returned', comment?: string | null) => api<PlanFormView>(`/api/plan-forms/${id}/review/decide`, { json: { decision, comment: comment ?? null } });
export interface AssessmentSource { source: 'plan' | 'agency'; planName: string | null; episodeId: string | null; forms: Array<{ id: string; title: string }>; carried?: boolean; /** One of the two is started or finished. */ begun?: boolean; done: { id: string; number: string } | null; /** Where the agency has our own assessment: what staff may choose between, and what the plan says. */ choice?: { use: 'own' | 'plan' | 'ask'; says: 'not_needed' | 'preferred' | 'required' | null; plan: { name: string; forms: Array<{ id: string; title: string }> } | null; open: boolean } }
export const getAssessmentSource = (subject: Subject) => api<AssessmentSource>(`/api/assessment-source?${new URLSearchParams(Object.entries(subject).filter(([, v]) => v).map(([k, v]) => [k, String(v)])).toString()}`);
export const clearFormHold = (holdId: string, how: string) => api<PlanFormView>(`/api/plan-forms/holds/${holdId}/clear`, { json: { how } });
export interface CaseHold { id: string; formId: string; formTitle: string; code: string; reason: string; clearsWhen: string; owner: string | null; openedAt: string; days: number; cleared: { at: string; by: string | null; how: string | null } | null }
export const getCaseHolds = (episodeId: string) => api<{ holds: CaseHold[] }>(`/api/episodes/${episodeId}/form-holds`);
export const correctForm = (id: string, reason: string) => api<{ id: string; created: boolean }>(`/api/plan-forms/${id}/correct`, { json: { reason } });
export const sendForm = (id: string, body: { via: string; reference?: string | null; sentAt?: string | null; proofDocumentId?: string | null; portalUser?: string | null; categories?: string[]; part2Notice?: boolean; editionReason?: string | null }) => api<PlanFormView>(`/api/plan-forms/${id}/send`, { json: body });
export const acknowledgeForm = (id: string, body: { reference: string; at?: string | null }) => api<PlanFormView>(`/api/plan-forms/${id}/acknowledge`, { json: body });
export const cancelForm = (id: string, reason: string) => api<{ ok: boolean }>(`/api/plan-forms/${id}/cancel`, { json: { reason } });

/** Words and tone of a form's status, the same wherever one is listed. */
export const STATUS: Record<string, { label: string; tone: Tone }> = {
  draft: { label: 'Draft', tone: 'none' }, finalized: { label: 'Final', tone: 'info' }, sent: { label: 'Sent', tone: 'info' }, acknowledged: { label: 'Received by the plan', tone: 'info' }, rejected: { label: 'Rejected by the plan', tone: 'bad' }, superseded: { label: 'Replaced', tone: 'none' }, cancelled: { label: 'Canceled', tone: 'none' },
};
/** A final form is named by how it was finished: signed by a person, or attested complete where the form has no signature line. */
export const finalLabel = (kind: 'signed' | 'attested' | null | undefined) => (kind === 'signed' ? 'Signed' : kind === 'attested' ? 'Attested complete' : 'Final');
const DRAFT: Record<string, { label: string; tone: Tone }> = { hold: { label: 'On hold', tone: 'warn' }, needs_staff: { label: 'Not complete', tone: 'warn' }, body_open: { label: 'Staff section incomplete', tone: 'warn' }, ready: { label: 'Ready', tone: 'good' } };
export const statusOf = (v: Pick<PlanFormView, 'status' | 'state' | 'answer' | 'review' | 'final'>): { label: string; tone: Tone } => (v.answer?.value === 'accepted' ? { label: 'Accepted', tone: 'good' } : v.status === 'draft' && v.review?.status === 'pending' ? { label: 'In review', tone: 'info' } : v.status === 'draft' && v.state ? DRAFT[v.state]! : v.status === 'finalized' ? { label: finalLabel(v.final?.kind), tone: 'info' } : STATUS[v.status] ?? { label: v.status, tone: 'none' });
export const ROUTES: Array<{ value: string; label: string }> = [
  { value: 'portal', label: 'Provider portal' }, { value: 'secure_email', label: 'Secure email' }, { value: 'fax', label: 'Fax' },
  { value: 'phone', label: 'Phone' }, { value: 'mail', label: 'Mail' }, { value: 'in_person', label: 'In person' },
];
export const KIND: Record<string, string> = { referral: 'Referral', screening: 'Screening', assessment: 'Assessment', care_plan: 'Care plan', discontinuation: 'Discontinuation', consent: 'Consent', authorization: 'Authorization request', report: 'Report', other: 'Other' };
