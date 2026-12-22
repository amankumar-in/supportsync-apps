// What an agency can change about video visits without a code change. Unconfirmed defaults are marked as such
// where they are shown.
import type { AgencyRow } from '../../lib/context.js';

export interface VisitSettings {
  /** The join link opens this many minutes before the start. */
  opensMinutesBefore: number;
  /** The join link stops working this many hours after the end. */
  closesHoursAfter: number;
  /** "Join" appears on the appointment this many minutes before the start. */
  joinButtonMinutes: number;
  /** Staff are prompted when the member has not arrived this many minutes after the start. */
  lateAfterMinutes: number;
  /** A dropped participant returns without the waiting room for this many minutes. */
  rejoinMinutes: number;
  /** The host is warned this many minutes before the scheduled end. */
  endWarningMinutes: number;
  /** Shown to a person in the waiting room, per language. */
  waitingMessage: { en: string; es: string };
  /** Shown to the member after the visit, per language. */
  closingMessage: { en: string; es: string };
  /** Identifiers staff may tick when confirming who the member is. */
  identifiers: string[];
  /** How many identifiers must be ticked before the check counts; 0 turns the check off. */
  identifiersRequired: number;
  quickReplies: string[];
  features: { chat: boolean; screenShare: boolean; guests: boolean; reactions: boolean; whiteboard: boolean; breakouts: boolean; /** Sound recording for the visit note, with everyone's consent. Off unless the agency turns it on. */ recording: boolean; captions: boolean };
  /** Where a transcript and captions come from. No service is connected; 'simulator' produces marked test text and works only for an agency with no real members. */
  speechToText: 'none' | 'simulator' | 'self_hosted';
  /** The language spoken in visits, for captions: 'auto' lets the service decide for each stretch of speech. */
  speechLanguage: 'auto' | 'en' | 'es';
  /** The agency's own telehealth consent wording, shown to a member who joins with no consent on file. Empty until
   *  the agency records its lawyer's approval; until then consent is taken by staff, not on the join page. */
  consentText: { en: string; es: string };
  consentApprovedBy: string | null; consentApprovedOn: string | null;
}

export const VISIT_DEFAULTS: VisitSettings = {
  opensMinutesBefore: 15, closesHoursAfter: 24, joinButtonMinutes: 10, lateAfterMinutes: 10, rejoinMinutes: 10, endWarningMinutes: 5,
  waitingMessage: { en: 'Thank you for joining. Your care team member will let you in shortly.', es: 'Gracias por conectarse. Un miembro de su equipo de atención le dará acceso en breve.' },
  closingMessage: { en: 'Your visit has ended. Thank you.', es: 'Su visita ha terminado. Gracias.' },
  identifiers: ['Full name', 'Date of birth', 'Address', 'Medi-Cal ID (CIN)', 'Photo ID shown on camera', 'Known to staff by sight or voice'],
  identifiersRequired: 0,
  quickReplies: ['I am running about 5 minutes late.', 'I will be with you in a moment.', 'Please check that your camera and microphone are on.'],
  features: { chat: true, screenShare: true, guests: true, reactions: true, whiteboard: true, breakouts: true, recording: false, captions: false }, speechToText: 'none', speechLanguage: 'auto',
  consentText: { en: '', es: '' }, consentApprovedBy: null, consentApprovedOn: null,
};

/** Which defaults came from a source and which are proposals not yet confirmed by the agency. */
export const VISIT_SETTING_NOTES: Record<string, string> = {
  opensMinutesBefore: 'Proposed default (15 minutes). Not confirmed.',
  closesHoursAfter: 'Proposed default (24 hours). Not confirmed.',
  joinButtonMinutes: 'Proposed default (10 minutes).',
  identifiersRequired: 'Off unless a program requires it. One county therapy program in the research asks for two.',
  consentText: 'Use only wording your lawyer approved. Until approval is recorded, members are not asked to accept consent on the join page; staff take it.',
};

const num = (v: unknown, fallback: number, min: number, max: number) => (typeof v === 'number' && Number.isFinite(v) ? Math.min(max, Math.max(min, Math.round(v))) : fallback);
const two = (v: unknown, fallback: { en: string; es: string }) => { const o = (v ?? {}) as Record<string, unknown>; return { en: typeof o.en === 'string' ? o.en.slice(0, 4000) : fallback.en, es: typeof o.es === 'string' ? o.es.slice(0, 4000) : fallback.es }; };
const list = (v: unknown, fallback: string[]) => (Array.isArray(v) ? v.filter((x): x is string => typeof x === 'string' && x.trim().length > 0).map((x) => x.trim().slice(0, 200)).slice(0, 20) : fallback);

export function visitSettings(agency: Pick<AgencyRow, 'settings'>): VisitSettings {
  const raw = ((agency.settings ?? {}) as Record<string, unknown>).visits as Record<string, unknown> | undefined ?? {};
  const f = (raw.features ?? {}) as Record<string, unknown>;
  const d = VISIT_DEFAULTS;
  const identifiers = list(raw.identifiers, d.identifiers);
  return {
    opensMinutesBefore: num(raw.opensMinutesBefore, d.opensMinutesBefore, 0, 240), closesHoursAfter: num(raw.closesHoursAfter, d.closesHoursAfter, 0, 168),
    joinButtonMinutes: num(raw.joinButtonMinutes, d.joinButtonMinutes, 0, 240), lateAfterMinutes: num(raw.lateAfterMinutes, d.lateAfterMinutes, 1, 120),
    rejoinMinutes: num(raw.rejoinMinutes, d.rejoinMinutes, 1, 120), endWarningMinutes: num(raw.endWarningMinutes, d.endWarningMinutes, 0, 60),
    waitingMessage: two(raw.waitingMessage, d.waitingMessage), closingMessage: two(raw.closingMessage, d.closingMessage),
    identifiers, identifiersRequired: num(raw.identifiersRequired, d.identifiersRequired, 0, identifiers.length),
    quickReplies: list(raw.quickReplies, d.quickReplies),
    features: { chat: f.chat !== false, screenShare: f.screenShare !== false, guests: f.guests !== false, reactions: f.reactions !== false, whiteboard: f.whiteboard !== false, breakouts: f.breakouts !== false, recording: f.recording === true, captions: f.captions === true },
    speechToText: raw.speechToText === 'simulator' ? 'simulator' : raw.speechToText === 'self_hosted' ? 'self_hosted' : 'none',
    speechLanguage: raw.speechLanguage === 'en' || raw.speechLanguage === 'es' ? raw.speechLanguage : 'auto',
    consentText: two(raw.consentText, d.consentText),
    consentApprovedBy: typeof raw.consentApprovedBy === 'string' && raw.consentApprovedBy.trim() ? raw.consentApprovedBy.trim().slice(0, 200) : null,
    consentApprovedOn: typeof raw.consentApprovedOn === 'string' && /^\d{4}-\d{2}-\d{2}$/.test(raw.consentApprovedOn) ? raw.consentApprovedOn : null,
  };
}
