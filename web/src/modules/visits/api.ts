// Calls for video visits.
import { api } from '../../lib/api';
import { act } from '../cards/data';
import type { IceServer } from './mesh';

export interface Seat { ticket: string; seatId: string; visitId: string; role: 'host' | 'staff' | 'member' | 'guest'; name: string; iceServers: IceServer[]; relayConfigured: boolean; resumed?: boolean }
export interface TwoLang { en: string; es: string }
export interface Features { chat: boolean; screenShare: boolean; guests: boolean; reactions: boolean; whiteboard: boolean; breakouts: boolean; recording: boolean; captions: boolean; files: boolean; snapshots: boolean }
export interface PublicInfo {
  state: 'early' | 'open' | 'expired' | 'ended' | 'used' | 'personal'; agency: string; phone: string | null; logoUrl?: string | null; logoNamed?: boolean; withName?: string | null; opensAt?: string; start?: string; timeZone?: string;
  needsPasscode?: boolean; dialIn?: { number: string; pin: string } | null; locked?: boolean; guestRole?: string | null; consent?: { text: TwoLang; kind: 'video' | 'audio' } | null; waitingMessage?: TwoLang; closingMessage?: TwoLang;
  /** A picture or a video to look at while waiting. */ backgrounds?: Array<{ url: string; name: string }>; waitingMedia?: { url: string; kind: 'image' | 'video'; alt: TwoLang | string | null } | null; visitName?: TwoLang | null; saveChat?: boolean;
  features?: Features; iceServers?: IceServer[]; /** A staff member's own link: the visits that are open now. */ open?: Array<{ room: string; start: string }>;
}
export interface LogEntry { id: number | string; at: string; kind: string; label: string | null; role: string | null; user_id: string | null; how: string | null; device: string | null; detail: Record<string, unknown> | null; correction_of: number | string | null }
export interface Stamp { by: string; byName: string; at: string }
export interface Person { name: string; role: string }
export interface Said extends Person { agreed: boolean; at?: string; spoken?: boolean }
/** Recording of a phone or in-person session, with the staff member's own device. */
export interface Here { id: string; state: 'on' | 'paused'; started_at: string; by: string; consents: Said[] }
export interface GroupMember { id: string; name: string; /** The name they joined under. */ as: string | null; inside: boolean; came: boolean; minutes: number; consent: 'on_file' | 'waiting' | 'missing'; identity: (Stamp & { identifiers: string[] }) | null; location: (Stamp & { description: string; state: string; atHome?: boolean }) | null; safetyHold: boolean; call: { phone: string | null; notes: string[]; why: string | null }; lastKnownPlace: string | null; /** The home address on file, never a confidential one. */ homeOnFile: { place: string; state: string | null } | null; attendance: string | null }
export interface VisitView {
  /** The members of a group visit, each with their own checks. */ group: { members: GroupMember[]; hidden: number; unknown: Array<{ id: string; name: string; inside: boolean }>; eventRef: string; topic: string; rollCallAt: string | null; session: { id: string; number: string; status: string } | null } | null;
  id: string; place: 'video' | 'phone' | 'in_person'; people: Person[]; byHand: { start: string; minutes: number; phone: string; people: Person[]; byName: string; at: string } | null; here: Here | null;
  /** Phone visits: the agency's line and the calls placed through it. */ line: { mode: 'live' | 'simulated' | 'off'; number: string | null; myPhone: string; calls: Array<{ status: string; at: string; by: string; seconds: number | null }> } | null;
  status: 'not_started' | 'open' | 'ended'; modality: 'video' | 'audio_only'; locked: boolean; hasPasscode: boolean; startedAt: string | null; endedAt: string | null;
  appointment: { id: string; occurrence: string | null; title: string; start: string; end: string; timeZone: string; status: string; staffId: string | null; staffName: string | null; noteId: string | null; kind: 'home visit' | 'phone visit' | 'video visit' | 'office visit' | 'visit'; where: { address: string | null; notes: string | null } | null };
  member: { id: string; number: string; name: string; language: string | null; interpreterNeeded: boolean; safetyHold: boolean; call: { phone: string | null; notes: string[]; why: string | null }; lastKnownPlace: string | null; /** The home address on file, never a confidential one. */ homeOnFile: { place: string; state: string | null } | null; emergencyContacts: Array<{ name: string; relationship: string | null; phone: string | null }> } | null;
  join: { url: string; window: { state: 'early' | 'open' | 'expired'; opensAt: string; closesAt: string }; joinFrom: string };
  checks: {
    consent: { type: 'telehealth_video' | 'telehealth_audio' | null; onFile: { id: string; signedOn: string | null; method: string | null } | null; noted: (Stamp & { note: string }) | null; /** Members who have not agreed to this kind of visit; waiting: a form is with them. */ missing: Array<{ id: string; name: string; waiting: boolean }>; asking: boolean };
    identity: { required: number; options: string[]; done: (Stamp & { identifiers: string[] }) | null };
    location: (Stamp & { description: string; state: string; atHome?: boolean }) | null; callback: (Stamp & { phone: string }) | null;
  };
  outcome: { value: string; label: string; by: string | null; at: string; note: string | null } | null; late: boolean;
  note: VisitNote | null; staffNotes: { text: string; at: string | null };
  seats: Array<{ id: string; name: string; role: string; guestRole: string | null; state: string; how: string; device: string | null; joinedAt: string; admittedAt: string | null; leftAt: string | null; signedIn: boolean }>;
  log: LogEntry[]; times: Array<{ seat: string; name: string; role: string | null; how: string | null; device: string | null; seconds: number; inside: boolean }>;
  observers: Array<{ user_id: string; name: string; purpose: string; agreed: unknown }>; private: boolean;
  media: { provider: string; label: string; topology: string; maxParticipants: number; relay: boolean; /** Somebody can be called into the visit. */ callGuests: boolean; checkServers: IceServer[] };
  settings: { quickReplies: string[]; features: Features; endWarningMinutes: number; lateAfterMinutes: number; identifiersRequired: number; saveChat: boolean; interpreter: { name: string; phone?: string | null; email?: string | null; instructions?: string | null } | null; backgrounds: Array<{ url: string; name: string }> };
  can: { host: boolean; cosign: boolean };
}
export interface VisitNote { id: string; number: string; status: string; signedAt: string | null; author: string | null }
export interface Session { id: string; title: string; scheduled: string; started_at: string | null; ended_at: string | null; status: string; place: VisitView['place']; modality: string; outcome: string | null; outcome_label: string | null; member: { id: string; name: string; number: string } | null; staff: string | null; attendees: number; minutes: number; note: { id: string; number: string; status: string } | null }
export interface QueueVisit { eventRef: string; visitId: string | null; title: string; start: string; end: string; mine: boolean; place: VisitView['place']; staffName: string | null; memberName: string | null; status: string; appointment: { status: string; agency_status: string | null; own: string | null }; outcome: string | null; waiting: Array<{ id: string; name: string; role: string; since: string }>; inVisit: number; window: 'early' | 'open' | 'expired'; joinFrom: string }
export const OUTCOMES: Array<{ value: string; label: string; help: string; /** The same for a phone visit. */ phone?: string }> = [
  { value: 'completed', label: 'Completed', help: 'The visit took place' },
  { value: 'interrupted', label: 'Interrupted', help: 'Started but not finished' },
  { value: 'cancelled', label: 'Canceled', help: 'Called off before it started' },
  { value: 'abandoned', label: 'Abandoned', help: 'Member left before being seen', phone: 'Member hung up before the visit began' },
  { value: 'no_show', label: 'No-show', help: 'Member did not arrive', phone: 'Member did not answer' },
  { value: 'technical_failure', label: 'Technical failure', help: 'Audio or video did not work' },
];

export const openVisitFor = (event: string) => api<{ id: string }>('/api/visits/for-event', { json: { event } });
export const getVisit = (id: string) => api<VisitView>(`/api/visits/${id}`);
export const takeSeat = (id: string, askConsent = false) => api<Seat>(`/api/visits/${id}/seat`, { json: askConsent ? { ask_consent: true } : {} });
export const getQueue = () => api<{ now: string; visits: QueueVisit[] }>('/api/visits/queue');
export const setLock = (id: string, locked: boolean) => api<{ locked: boolean }>(`/api/visits/${id}/lock`, { json: { locked } });
export const setPasscode = (id: string, code: string | null) => api<{ hasPasscode: boolean }>(`/api/visits/${id}/passcode`, { json: { code } });
export const makeGuestLink = (id: string, role: string, helper?: string | null) => api<{ url: string; role: string }>(`/api/visits/${id}/guest-links`, { json: { role, contact_id: helper ?? null } });
export const saveChecks = (id: string, body: Record<string, unknown>) => api<VisitView>(`/api/visits/${id}/checks`, { json: body });
export const setModality = (id: string, modality: 'video' | 'audio_only') => api<VisitView>(`/api/visits/${id}/modality`, { json: { modality } });
export const logFallback = (id: string, what: 'called_callback_number' | 'resent_link' | 'other', note?: string | null) => api<VisitView>(`/api/visits/${id}/fallback`, { json: { what, note: note ?? null } });
export const setOutcome = (id: string, outcome: string, note?: string | null) => api<VisitView>(`/api/visits/${id}/outcome`, { json: { outcome, note: note ?? null } });
export const correctLog = (id: string, entryId: number, reason: string, correction: string) => api<VisitView>(`/api/visits/${id}/log/corrections`, { json: { entryId, reason, correction } });
export const sendInvite = (id: string, channel: 'sms' | 'email') => api<{ sent: boolean; heldUntil: string | null; reasons: string[]; /** In a group: how many it went to, and who was left out and why. */ reached?: number; of?: number; missed?: Array<{ name: string; reasons: string[] }> }>(`/api/visits/${id}/invite`, { json: { channel } });
export const publicInfo = (room: string, guest: string | null, seat: string | null) => api<PublicInfo>(`/api/public/visit/${room}${guest ? `?g=${encodeURIComponent(guest)}${seat ? `&seat=${encodeURIComponent(seat)}` : ''}` : ''}`);
export const publicJoin = (room: string, body: Record<string, unknown>) => api<Seat>(`/api/public/visit/${room}/join`, { json: body });
export const saveStaffNotes = (id: string, text: string) => api<{ at: string }>(`/api/visits/${id}/staff-notes`, { json: { text } });
export const startVisitNote = (id: string) => api<VisitNote>(`/api/visits/${id}/note`, { json: {} });
export const getSessions = (query: string) => api<{ outcomes: Array<{ value: string; label: string }>; sessions: Session[] }>(`/api/visits/history${query ? `?${query}` : ''}`);
/** How a note's status reads on the visit: Not started, Draft, Pending co-signature or Signed. */
export const noteStatusLabel = (note: { status: string } | null) => (!note ? 'Not started' : note.status === 'draft' ? 'Draft' : note.status === 'pending_cosign' ? 'Pending co-signature' : 'Signed');
export const callGuest = (id: string, role: string, phone: string) => api<{ called: boolean; simulated: boolean }>(`/api/visits/${id}/guest-calls`, { json: { role, phone } });
export const inviteStaff = (id: string, userId: string, purpose: 'care' | 'observe') => api<{ invited: string }>(`/api/visits/${id}/invite-staff`, { json: { user_id: userId, purpose } });

/** What makes the server refuse a start: the member has not agreed to this kind of visit. */
export const isConsentStop = (e: unknown) => (e as { code?: string } | null)?.code === 'telehealth_consent';
export const placeWord = { video: 'Video visit', phone: 'Phone visit', in_person: 'In person' } as const;
export const kindOf = (v: Pick<VisitView, 'place' | 'modality'>) => (v.place === 'video' && v.modality === 'audio_only' ? 'Video visit, sound only' : placeWord[v.place]);

// ----- Recordings -----

export interface Passage { at: number; end?: number | null; speaker: string; role?: string | null; language?: string | null; text: string }
export interface Stop { key: string; text: string; to?: string | null }
export interface Rec {
  id: string; seconds: number | null; size: number; started_at: string | null; recorded_by: string | null; consents: Said[]; created_at: string; capture_id: string | null; has_audio: boolean; waits_for_member: boolean;
  withdrawn: { name: string; at: string; choice: string | null } | null; pauses: Array<{ from: string; to: string | null; why: string | null }>;
  transcript_status: 'running' | 'done' | 'failed' | null; transcript_error: string | null; transcript: Passage[] | null; transcript_source: string | null; transcript_version: number | null; transcribed_at: string | null; corrected_by: string | null;
  audio_due: string | null; transcript_due: string | null; held: boolean; shared_with: Array<{ name: string; reason: string; shared_at: string }>;
}
export interface Recs {
  enabled: boolean; gate: { recording: Stop[]; transcription: Stop[]; notes: Stop[] }; on_withdraw: 'ask' | 'keep' | 'delete'; speech: { connected: boolean; test: boolean; label: string };
  can: { download: boolean; share: boolean; export: boolean; correct: boolean }; recordings: Rec[]; captures: Array<{ id: string; name: string; at: string }>;
  /** Recordings of a restricted record that this person may open with a reason. */ open_with?: { member_id: string } | null;
}
export interface OneRec { visit_id: string; member: { id: string; name: string } | null; id: string; seconds: number | null; started_at: string | null; recorded_by: string | null; has_audio: boolean; transcript: Passage[] | null; transcript_source: string | null; transcript_version: number | null; can: { download: boolean; export: boolean } }
export const getRecordings = (id: string) => api<Recs>(`/api/visits/${id}/recordings`);
export const sendRecording = (id: string, capture: string, seconds: number, sound: Blob, mime: string) => api<unknown>(`/api/visits/${id}/recordings?seconds=${seconds}&capture=${encodeURIComponent(capture)}`, { method: 'POST', body: sound, headers: { 'Content-Type': mime } });

/** Where the link beside a stop leads, in words. */
export const stopLink = (to: string): string => (to.startsWith('/admin') ? 'Settings' : to.includes('tab=consents') ? 'Member’s consents' : 'Member’s record');

// ----- Note drafts -----

export interface Look { length: 'brief' | 'detailed'; style: 'bullets' | 'narrative'; person: 'first' | 'third' }
export interface DraftItem { text: string; from: string[]; flag: string | null; translated: boolean }
export interface DraftSection { key: string; label: string; own: boolean; items: DraftItem[]; text: string; original: string; edited: boolean }
export interface DraftPassage extends Passage { id: string; recording: string | null; end: number }
export interface HeardStep { n: number; kind: 'task' | 'referral'; text: string; from: string[]; done: { how: 'accepted' | 'dismissed'; by: string; at: string; id?: string | null } | null }
export interface HeardDetail { n: number; field: string; label: string; value: string; current: string | null; from: string[]; flag: string | null; done: { how: 'confirmed' | 'rejected'; by: string; at: string; value?: string } | null }
export interface DraftContent {
  passages: DraftPassage[]; sections: DraftSection[]; people: Array<{ member_id: string; name: string; sections: DraftSection[] }>; risks: string[]; ignored: string[]; goals: Array<{ goal_id: string; goal: string; from: string[] }>;
  steps: HeardStep[]; fields: HeardDetail[]; hints: Array<{ text: string; from: string[] }>; diagnoses: Array<{ name: string; from: string[] }>; simulated: boolean;
}
export interface NoteDraft {
  id: string; kind: 'note' | 'summary'; status: 'making' | 'ready' | 'failed' | 'approved' | 'rejected' | 'expired'; stage: 'listening' | 'writing' | 'checking' | null; problem: string | null; started_at: string; made_at: string | null; expires_at: string | null;
  member_id: string | null; template: { id: string; name: string } | null; look: Look; banner: string | null; content: DraftContent | null; check: Array<{ section: string; label: string; text: string; why: string | null; from: string[] }>;
  notice: string | null; safety: string | null; edit_class: string | null; decided_by: string | null; decided_at: string | null; rating: 'good' | 'bad' | null; note_id: string | null; sent_at: string | null;
  /** What the billing rules would bill this session as; null when nothing is billed or the session has no member of its own. */ billing: { code: string | null; modifiers: string[]; units: number | null; missing: string | null } | null;
}
export interface Wishes { instructions: string; learn: boolean; habits?: string | null; length: Look['length'] | null; style: Look['style'] | null; person: Look['person'] | null; template: string | null }
export interface DraftView {
  visit_id: string; stops: Stop[]; can_make: boolean; draft: NoteDraft | null; summary: NoteDraft | null; templates: Array<{ id: string; name: string }>; look: Look; wishes: Wishes; reasons: string[]; member_summary: boolean;
  group: boolean; speakers: string[]; members: Array<{ id: string; name: string }>;
}
export const getDraft = (visitId: string) => act<DraftView>('get_note_draft', { visit_id: visitId });
export interface Summaries { on: boolean; reviewer: boolean; reviewers: number; summaries: Array<NoteDraft & { language: 'en' | 'es' }> }
export interface BriefLine { text: string; source: { label: string; to: string } }
export interface Brief { items: BriefLine[]; ask: BriefLine[]; made_at: string }
export interface Dictation { id: string; name: string; seconds: number | null; status: 'listening' | 'waiting' | 'failed' | 'used'; problem: string | null; made_at: string; visit_id: string | null; member_id: string | null; member: string | null; draft: string | null; note_id: string | null }
export interface OneDictation { id: string; name: string; seconds: number | null; status: Dictation['status']; problem: string | null; simulated: boolean; made_at: string; visit_id: string | null; member: { id: string; name: string } | null; words: Passage[] | null; draft: NoteDraft | null; templates: Array<{ id: string; name: string }>; wishes: Wishes; reasons: string[] }

/** 75 seconds as 1:15, for a place in a recording. */
export const clock = (s: number) => { const n = Math.max(0, Math.floor(s)); const h = Math.floor(n / 3600); const m = Math.floor((n % 3600) / 60); const two = (x: number) => String(x).padStart(2, '0'); return h ? `${h}:${two(m)}:${two(n % 60)}` : `${m}:${two(n % 60)}`; };
export const minutesOf = (s: number | null | undefined) => (s === null || s === undefined ? 'Length unknown' : s < 60 ? `${s} sec` : `${Math.round(s / 60)} min`);
