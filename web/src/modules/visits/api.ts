// Calls for video visits.
import { api } from '../../lib/api';
import type { IceServer } from './mesh';

export interface Seat { ticket: string; seatId: string; visitId: string; role: 'host' | 'staff' | 'member' | 'guest'; name: string; iceServers: IceServer[]; relayConfigured: boolean; resumed?: boolean }
export interface TwoLang { en: string; es: string }
export interface PublicInfo {
  state: 'early' | 'open' | 'expired' | 'ended' | 'used'; agency: string; phone: string | null; logoUrl?: string | null; withName?: string | null; opensAt?: string; start?: string; timeZone?: string;
  needsPasscode?: boolean; locked?: boolean; guestRole?: string | null; consent?: { text: TwoLang; kind: 'video' | 'audio' } | null; waitingMessage?: TwoLang; closingMessage?: TwoLang;
  features?: { chat: boolean; screenShare: boolean; guests: boolean; reactions: boolean }; iceServers?: IceServer[];
}
export interface LogEntry { id: number | string; at: string; kind: string; label: string | null; role: string | null; user_id: string | null; how: string | null; device: string | null; detail: Record<string, unknown> | null; correction_of: number | string | null }
export interface Stamp { by: string; byName: string; at: string }
export interface VisitView {
  id: string; status: 'not_started' | 'open' | 'ended'; modality: 'video' | 'audio_only'; locked: boolean; hasPasscode: boolean; startedAt: string | null; endedAt: string | null;
  appointment: { id: string; occurrence: string | null; title: string; start: string; end: string; timeZone: string; status: string; staffId: string | null; staffName: string | null; noteId: string | null };
  member: { id: string; number: string; name: string; language: string | null; interpreterNeeded: boolean; safetyHold: boolean; callbackPhone: string | null; lastKnownPlace: string | null; emergencyContacts: Array<{ name: string; relationship: string | null; phone: string | null }> } | null;
  join: { url: string; window: { state: 'early' | 'open' | 'expired'; opensAt: string; closesAt: string }; joinFrom: string };
  checks: {
    consent: { type: 'telehealth_video' | 'telehealth_audio'; onFile: { id: string; signedOn: string | null; method: string | null } | null; noted: (Stamp & { note: string }) | null };
    identity: { required: number; options: string[]; done: (Stamp & { identifiers: string[] }) | null };
    location: (Stamp & { description: string; state: string }) | null; callback: (Stamp & { phone: string }) | null;
  };
  outcome: { value: string; label: string; by: string | null; at: string; note: string | null } | null; late: boolean;
  seats: Array<{ id: string; name: string; role: string; guestRole: string | null; state: string; how: string; device: string | null; joinedAt: string; admittedAt: string | null; leftAt: string | null; signedIn: boolean }>;
  log: LogEntry[];
  media: { provider: string; label: string; topology: string; maxParticipants: number; relay: boolean; checkServers: IceServer[] };
  settings: { quickReplies: string[]; features: { chat: boolean; screenShare: boolean; guests: boolean; reactions: boolean }; endWarningMinutes: number; lateAfterMinutes: number; identifiersRequired: number };
  can: { host: boolean; cosign: boolean };
}
export interface QueueVisit { eventRef: string; visitId: string | null; title: string; start: string; end: string; mine: boolean; memberName: string | null; status: string; outcome: string | null; waiting: Array<{ id: string; name: string; role: string; since: string }>; inVisit: number; window: 'early' | 'open' | 'expired'; joinFrom: string }
export const OUTCOMES: Array<{ value: string; label: string; help: string }> = [
  { value: 'completed', label: 'Completed', help: 'The visit took place.' },
  { value: 'interrupted', label: 'Interrupted', help: 'It started but could not be finished.' },
  { value: 'cancelled', label: 'Cancelled', help: 'It was called off before it started.' },
  { value: 'abandoned', label: 'Abandoned', help: 'The member left before being seen.' },
  { value: 'no_show', label: 'No-show', help: 'The member did not arrive.' },
  { value: 'technical_failure', label: 'Attempted, but failed for a technical reason', help: 'Sound or picture could not be made to work.' },
];

export const openVisitFor = (event: string) => api<{ id: string }>('/api/visits/for-event', { json: { event } });
export const getVisit = (id: string) => api<VisitView>(`/api/visits/${id}`);
export const takeSeat = (id: string) => api<Seat>(`/api/visits/${id}/seat`, { json: {} });
export const getQueue = () => api<{ now: string; visits: QueueVisit[] }>('/api/visits/queue');
export const setLock = (id: string, locked: boolean) => api<{ locked: boolean }>(`/api/visits/${id}/lock`, { json: { locked } });
export const setPasscode = (id: string, code: string | null) => api<{ hasPasscode: boolean }>(`/api/visits/${id}/passcode`, { json: { code } });
export const makeGuestLink = (id: string, role: string) => api<{ url: string; role: string }>(`/api/visits/${id}/guest-links`, { json: { role } });
export const saveChecks = (id: string, body: Record<string, unknown>) => api<VisitView>(`/api/visits/${id}/checks`, { json: body });
export const setModality = (id: string, modality: 'video' | 'audio_only') => api<VisitView>(`/api/visits/${id}/modality`, { json: { modality } });
export const logFallback = (id: string, what: 'called_callback_number' | 'resent_link' | 'other', note?: string | null) => api<VisitView>(`/api/visits/${id}/fallback`, { json: { what, note: note ?? null } });
export const setOutcome = (id: string, outcome: string, note?: string | null) => api<VisitView>(`/api/visits/${id}/outcome`, { json: { outcome, note: note ?? null } });
export const correctLog = (id: string, entryId: number, reason: string, correction: string) => api<VisitView>(`/api/visits/${id}/log/corrections`, { json: { entryId, reason, correction } });
export const sendInvite = (id: string, channel: 'sms' | 'email') => api<{ sent: boolean; heldUntil: string | null; reasons: string[] }>(`/api/visits/${id}/invite`, { json: { channel } });
export const publicInfo = (room: string, guest: string | null) => api<PublicInfo>(`/api/public/visit/${room}${guest ? `?g=${encodeURIComponent(guest)}` : ''}`);
export const publicJoin = (room: string, body: Record<string, unknown>) => api<Seat>(`/api/public/visit/${room}/join`, { json: body });
