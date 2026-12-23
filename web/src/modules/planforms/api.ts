// Plan forms: the health plan's own fillable forms, completed on the plan's PDF.
import { api } from '../../lib/api';

export interface Fix { label: string; path: string }
export interface ControlState {
  key: string; name: string; on?: string; page: number; type: 'text' | 'check' | 'signature'; x: number; y: number; w: number; h: number; label: string;
  mode: 'record' | 'entry' | 'never'; text?: string; checked?: boolean; required: boolean; attests?: string; why?: string; fix?: Fix; from?: string;
}
export interface Todo { control: string; page: number; label: string; message: string; fix?: Fix; kind: 'conflict' | 'record' | 'entry' | 'print' }
export interface VersionRow { id: string; number: string; formId: string; title: string; version: number; status: string; finalizedAt: string | null; sentAt: string | null; acknowledgeBy: string | null; acknowledgedAt: string | null }
export interface PlanFormView {
  id: string; number: string; version: number; status: 'draft' | 'finalized' | 'sent' | 'acknowledged' | 'superseded' | 'cancelled' | 'rejected';
  statuses: { clinical: 'pending' | 'approved' | 'returned' | null; billing: { status: 'ready' | 'not_ready' | null; at: string | null; note: string | null; by: string | null }; plan: 'not_submitted' | 'submitted' | 'received' | 'rejected'; rejected: { at: string; reason: string | null; by: string | null } | null } | null;
  form: { id: string; title: string; number: string; language: string; pages: number; purpose: string; channel: string; kind: string; hasSignature: boolean; url: string; consent: { tied: string[] } | null };
  plan: { name: string; accepted: boolean; acceptanceNote: string; retrieved: string; ackDays: number | null };
  member: { id: string; name: string; number: string } | null; referral: { id: string; number: string } | null; episode: { id: string; number: string } | null;
  identity: { ok: boolean; why: string; fix?: Fix }; refusal: string | null;
  controls: ControlState[]; progress: Array<{ page: number; questions: number; answered: number; first: string | null }>; todo: Todo[]; limits: Record<string, { maxLength?: number; multiline?: boolean }>; attested: Record<string, { by: string; name: string; at: string }>;
  final: { documentId: string; sha256: string; at: string; by: string | null; signedHow: string | null; statement: string | null } | null;
  sent: { at: string; by: string | null; via: string; reference: string | null; acknowledgeBy: string | null; late: boolean } | null;
  acknowledged: { at: string; by: string | null; reference: string | null } | null;
  correction: { of: string; reason: string | null } | null;
  versions: VersionRow[]; history: Array<{ id: number; at: string; user_name: string | null; action: string; summary: string | null; reason: string | null }>;
  holds: Array<{ id: string; code: string; reason: string; clearsWhen: string; openedAt: string }>;
  review: { status: 'pending' | 'approved' | 'returned' | null; by: string | null; requestedBy: string | null; at: string | null; comment: string | null; unansweredReason: string | null } | null;
  can: { edit: boolean; act: boolean; billing: boolean; review: boolean; withdraw: boolean };
  signing: { requestId: string; status: string; documentId: string | null; documentName: string | null; signers: string | null; signedOn: string | null; current: boolean } | null;
  memberLanguage: string | null;
}
export interface FormOption {
  plan: string; statewide: boolean; set: string; url: string; blankKept: boolean; id: string; title: string; number: string; language: string; kind: string; phase: number; purpose: string; channel: string; pages: number; hasSignature: boolean;
  refusal: string | null; edition: 'current' | 'changed'; versions: VersionRow[];
}
export interface Options {
  plan: string | null; accepted: boolean; acceptanceNote: string | null; retrieved: string | null; payer: { id: string; name: string } | null; member: { id: string; name: string } | null;
  referralId: string | null; episodeId: string | null; identity: { ok: boolean; why: string; fix?: Fix }; age: number | null; canEdit: boolean; forms: FormOption[];
  hand: { blanks: Array<{ id: string; title: string; kind: string; kind_label: string; edition: string }>; forms: Array<VersionRow & { kind: string; answer: string | null; answerBy: string | null }> } | null;
}
export interface Subject { memberId?: string | null; referralId?: string | null; episodeId?: string | null }

const qs = (values: Record<string, string | null | undefined>) => Object.entries(values).filter(([, v]) => v).map(([k, v]) => `${k}=${encodeURIComponent(String(v))}`).join('&');

export const getOptions = (subject: Subject, kind?: string) => api<Options>(`/api/plan-forms/options?${qs({ ...subject, kind })}`);
export const startForm = (subject: Subject, formId: string) => api<{ id: string; created: boolean }>('/api/plan-forms', { json: { ...subject, formId } });
export const getForm = (id: string) => api<PlanFormView>(`/api/plan-forms/${id}`);
export const saveEntries = (id: string, body: { text?: Record<string, string>; checks?: Record<string, string> }) => api<PlanFormView>(`/api/plan-forms/${id}/entries`, { method: 'PUT', json: body });
export const getStatement = () => api<{ statement: string }>('/api/plan-forms/statement');
export interface ConsentInput { signedOn: string; signers: string[]; signerName: string; signerRelationship?: string | null; legalRepAuthority?: boolean; byHand?: Record<string, string> }
export const finalizeForm = (id: string, body: { statement: boolean; signedDocumentId?: string | null; signedHow?: string | null; acceptMissing?: boolean; consent?: ConsentInput | null }) => api<PlanFormView>(`/api/plan-forms/${id}/finalize`, { json: body });
export const startSigning = (id: string) => api<{ requestId: string }>(`/api/plan-forms/${id}/signing`, { json: {} });
export const bringInCarePlan = (id: string) => api<{ placed: number; kept: number; left: Array<{ goal: string; why: string }>; plan: { id: string; number: string } | null; form: PlanFormView }>(`/api/plan-forms/${id}/bring-in-care-plan`, { json: {} });
export const requestFormReview = (id: string, reviewerId?: string | null, unansweredReason?: string | null) => api<PlanFormView>(`/api/plan-forms/${id}/review/request`, { json: { reviewerId: reviewerId ?? null, unansweredReason: unansweredReason ?? null } });
export const withdrawFormReview = (id: string) => api<PlanFormView>(`/api/plan-forms/${id}/review/withdraw`, { json: {} });
export const decideFormReview = (id: string, decision: 'approved' | 'returned', comment?: string | null) => api<PlanFormView>(`/api/plan-forms/${id}/review/decide`, { json: { decision, comment: comment ?? null } });
export interface AssessmentSource { source: 'plan' | 'agency'; planName: string | null; episodeId: string | null; forms: Array<{ id: string; title: string }>; done: { id: string; number: string } | null }
export const getAssessmentSource = (subject: Subject) => api<AssessmentSource>(`/api/assessment-source?${new URLSearchParams(Object.entries(subject).filter(([, v]) => v).map(([k, v]) => [k, String(v)])).toString()}`);
export const clearFormHold = (holdId: string, how: string) => api<PlanFormView>(`/api/plan-forms/holds/${holdId}/clear`, { json: { how } });
export interface CaseHold { id: string; formId: string; formTitle: string; code: string; reason: string; clearsWhen: string; owner: string | null; openedAt: string; days: number; cleared: { at: string; by: string | null; how: string | null } | null }
export const getCaseHolds = (episodeId: string) => api<{ holds: CaseHold[] }>(`/api/episodes/${episodeId}/form-holds`);
export const correctForm = (id: string, reason: string) => api<{ id: string; created: boolean }>(`/api/plan-forms/${id}/correct`, { json: { reason } });
export const sendForm = (id: string, body: { via: string; reference?: string | null; sentAt?: string | null }) => api<PlanFormView>(`/api/plan-forms/${id}/send`, { json: body });
export const acknowledgeForm = (id: string, body: { reference: string; at?: string | null }) => api<PlanFormView>(`/api/plan-forms/${id}/acknowledge`, { json: body });
export const rejectForm = (id: string, body: { reason: string; at?: string | null }) => api<PlanFormView>(`/api/plan-forms/${id}/reject`, { json: body });
export const setBillingReadiness = (id: string, body: { status: 'ready' | 'not_ready'; note?: string | null }) => api<PlanFormView>(`/api/plan-forms/${id}/billing-readiness`, { json: body });
export const cancelForm = (id: string, reason: string) => api<{ ok: boolean }>(`/api/plan-forms/${id}/cancel`, { json: { reason } });

export const STATUS: Record<string, { label: string; color: string }> = {
  draft: { label: 'Draft', color: 'default' }, finalized: { label: 'Final', color: 'blue' }, sent: { label: 'Submitted', color: 'gold' },
  acknowledged: { label: 'Acknowledged', color: 'green' }, rejected: { label: 'Rejected by the plan', color: 'red' }, superseded: { label: 'Superseded', color: 'default' }, cancelled: { label: 'Canceled', color: 'default' },
};
export const ROUTES: Array<{ value: string; label: string }> = [
  { value: 'portal', label: 'Provider portal' }, { value: 'secure_email', label: 'Secure email' }, { value: 'fax', label: 'Fax' },
  { value: 'phone', label: 'Phone' }, { value: 'mail', label: 'Mail' }, { value: 'in_person', label: 'In person' },
];
export const KIND: Record<string, string> = { referral: 'Referral', screening: 'Screening', assessment: 'Assessment', care_plan: 'Care plan', discontinuation: 'Discontinuation', consent: 'Consent', authorization: 'Authorization request', report: 'Report', other: 'Other' };
