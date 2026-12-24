// What an agency can change about video visits without a code change. Unconfirmed defaults are marked as such
// where they are shown.
import type { AgencyRow } from '../../lib/context.js';

/** What can be captured in a session. Each is switched on by itself, and each has its own exceptions. */
export const CAPTURES = ['recording', 'transcription', 'notes'] as const;
export type Capture = (typeof CAPTURES)[number];
/** Records that need the Privacy Officer's yes before a session about them may be captured. */
export const TAGS = { safety_hold: 'Safety hold', minor_consent: 'Minor consent', part2: 'Substance use treatment (42 CFR Part 2)', restricted: 'Restricted note' } as const;
export type Tag = keyof typeof TAGS;
export interface Except { programs: string[]; roles: string[]; noteTypes: string[] }
/** How long something captured is kept. The most specific rule counts; without a rule it stays until someone deletes it. */
export interface KeepRule { what: 'audio' | 'transcript'; from: 'signed' | 'made'; days: number; program: string | null; noteType: string | null }
export interface TagAllowed { recording: boolean; ai: boolean; by: string; at: string; /** Part 2 records: the lawyer who confirmed that a processor may receive them. */ lawyer: string | null }
export interface CaptureSettings {
  transcription: boolean; notes: boolean; except: Record<Capture, Except>;
  /** Set by the Privacy Officer: nothing new is captured anywhere in the agency while this stands. */
  stopped: { by: string; at: string; reason: string } | null;
  tags: Partial<Record<Tag, TagAllowed>>;
  /** What happens to the part already recorded when someone takes their agreement back. */
  onWithdraw: 'ask' | 'keep' | 'delete';
  keep: KeepRule[];
  /** An AI draft nobody approved is deleted after this many days. */
  draftDays: number;
  /** Words the speech service should expect: programs, local agencies, medicines, staff names. Never a member's name. */
  vocabulary: string[];
}
/** What a person sees while they wait. The staff member's own comes first, then the program's, then the agency's. */
export interface WaitingContent { for: 'agency' | 'program' | 'staff'; id: string | null; en: string; es: string; mediaId: string | null; /** What the picture or video shows, for people who cannot see it. */ alt: string }
/** The interpreter service the agency uses. Without one, the button says so and offers a guest link. */
export interface InterpreterService { name: string; phone: string | null; email: string | null; instructions: string | null }
/** How note drafts are made. Nothing here can switch off a rule of the draft itself (scribe-write.ts). */
export interface ScribeSettings {
  /** The draft is made by itself when a recorded session is over. */ auto: boolean;
  /** Note templates that may be drafted, by form id. Null: all of them. */ templates: string[] | null;
  /** Sections a draft leaves empty, by template ("none" is a note without a template). */ leaveOut: Record<string, string[]>;
  length: 'brief' | 'detailed'; style: 'bullets' | 'narrative'; person: 'first' | 'third';
  /** Reasons to choose from when a draft was not good. */ reasons: string[];
  /** Contact details a conversation may suggest. The list can only be shortened. */ fields: string[];
  /** Lists health conditions that were named, for a clinician to pick from by hand. */ diagnoses: boolean;
  memberSummary: boolean; /** Staff who may approve a summary in Spanish. */ spanishReviewers: string[];
}
export interface VisitSettings {
  scribe: ScribeSettings;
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
  /** Programs that ask for another number of identifiers than the agency. */
  identifiersByProgram: Record<string, number>;
  waiting: WaitingContent[];
  /** Each staff member who runs visits may have a personal link that stays the same. */
  personalRooms: boolean;
  /** Chat messages and files are kept with the visit and filed in the member's documents. Otherwise nothing of the chat is kept. */
  saveChat: boolean;
  /** The closing screen shows the member's next appointment. */
  showNext: boolean;
  interpreter: InterpreterService | null;
  /** What members read for "video visit", per language. */
  visitName: { en: string; es: string };
  quickReplies: string[];
  /** Pictures people may put behind themselves on camera, chosen by the agency. */
  backgrounds: Array<{ mediaId: string; name: string }>;
  /** The agency's own number that phone visits are called from. Null: no line. */
  phoneLine: string | null;
  /** Group visits: what members read of each other's names. */
  group: { firstNames: boolean; hideList: boolean };
  features: { chat: boolean; screenShare: boolean; guests: boolean; reactions: boolean; whiteboard: boolean; breakouts: boolean; /** Files in the chat. */ files: boolean; /** Pictures of the member's video, each with the member's yes. */ snapshots: boolean; /** Sound recording for the visit note, with everyone's consent. Off unless the agency turns it on. */ recording: boolean; captions: boolean };
  /** Where a transcript and captions come from. No service is connected; 'simulator' produces marked test text and works only for an agency with no real members. */
  speechToText: 'none' | 'simulator' | 'self_hosted';
  /** The language spoken in visits, for captions: 'auto' lets the service decide for each stretch of speech. */
  speechLanguage: 'auto' | 'en' | 'es';
  /** The agency's own telehealth consent wording, shown to a member who joins with no consent on file. Empty until
   *  the agency records its lawyer's approval; until then consent is taken by staff, not on the join page. */
  consentText: { en: string; es: string };
  consentApprovedBy: string | null; consentApprovedOn: string | null;
  capture: CaptureSettings;
}
const noExcept = (): Except => ({ programs: [], roles: [], noteTypes: [] });

export const VISIT_DEFAULTS: VisitSettings = {
  opensMinutesBefore: 15, closesHoursAfter: 24, joinButtonMinutes: 10, lateAfterMinutes: 10, rejoinMinutes: 10, endWarningMinutes: 5,
  waitingMessage: { en: 'Thank you for joining.', es: 'Gracias por conectarse.' },
  closingMessage: { en: 'Thank you for joining today.', es: 'Gracias por acompañarnos hoy.' },
  identifiers: ['Full name', 'Date of birth', 'Address', 'Medi-Cal ID (CIN)', 'Photo ID shown on camera', 'Known to staff by sight or voice'],
  scribe: { auto: true, templates: null, leaveOut: {}, length: 'detailed', style: 'narrative', person: 'third', reasons: ['Something was missing', 'Something was wrong', 'Wrong person or speaker', 'Too long', 'Too short', 'Wording'], fields: ['phone', 'phone_alt', 'email', 'address_line1', 'address_line2', 'city', 'zip'], diagnoses: false, memberSummary: false, spanishReviewers: [] },
  identifiersRequired: 0, identifiersByProgram: {}, waiting: [], personalRooms: false, saveChat: false, showNext: true, interpreter: null, visitName: { en: 'Video visit', es: 'Visita por video' },
  quickReplies: ['I am running about 5 minutes late.', 'I will be with you in a moment.', 'Please check that your camera and microphone are on.'],
  group: { firstNames: true, hideList: false }, phoneLine: null, backgrounds: [],
  features: { chat: true, screenShare: true, guests: true, reactions: true, whiteboard: true, breakouts: true, files: true, snapshots: true, recording: false, captions: false }, speechToText: 'none', speechLanguage: 'auto',
  consentText: { en: '', es: '' }, consentApprovedBy: null, consentApprovedOn: null,
  capture: { transcription: false, notes: false, except: { recording: noExcept(), transcription: noExcept(), notes: noExcept() }, stopped: null, tags: {}, onWithdraw: 'ask', keep: [], draftDays: 14, vocabulary: [] },
};

/** Which defaults came from a source and which are proposals not yet confirmed by the agency. */
export const VISIT_SETTING_NOTES: Record<string, string> = {
  opensMinutesBefore: 'Proposed default (15 minutes). Not confirmed.',
  closesHoursAfter: 'Proposed default (24 hours). Not confirmed.',
  joinButtonMinutes: 'Proposed default (10 minutes).',
  identifiersRequired: 'Off unless a program requires it. One county therapy program in the research asks for two.',
  onWithdraw: 'Proposed default (ask the member). Not confirmed.',
  keep: 'No retention period is set by the law sources on file. Your lawyer sets it. Not confirmed.',
  draftDays: 'Proposed default (14 days). Not confirmed.',
  consentText: 'Use only wording your lawyer approved. Until approval is recorded, members are not asked to accept consent on the join page; staff take it.',
};

const num = (v: unknown, fallback: number, min: number, max: number) => (typeof v === 'number' && Number.isFinite(v) ? Math.min(max, Math.max(min, Math.round(v))) : fallback);
const two = (v: unknown, fallback: { en: string; es: string }) => { const o = (v ?? {}) as Record<string, unknown>; return { en: typeof o.en === 'string' ? o.en.slice(0, 4000) : fallback.en, es: typeof o.es === 'string' ? o.es.slice(0, 4000) : fallback.es }; };
const list = (v: unknown, fallback: string[]) => (Array.isArray(v) ? v.filter((x): x is string => typeof x === 'string' && x.trim().length > 0).map((x) => x.trim().slice(0, 200)).slice(0, 20) : fallback);

const interpreterOf = (v: unknown): InterpreterService | null => { const o = (v ?? {}) as Record<string, unknown>; const t = (x: unknown, n: number) => (typeof x === 'string' && x.trim() ? x.trim().slice(0, n) : null); const name = t(o.name, 120); return name ? { name, phone: t(o.phone, 40), email: t(o.email, 160), instructions: t(o.instructions, 500) } : null; };
/** How many ways of confirming who the member is this visit's program asks for. */
export const identifiersFor = (s: VisitSettings, programId: string | null | undefined) => (programId && s.identifiersByProgram[programId] !== undefined ? s.identifiersByProgram[programId]! : s.identifiersRequired);
/** What the waiting room shows for this staff member and program. */
export function waitingFor(s: VisitSettings, programId: string | null | undefined, staffId: string | null | undefined): { message: { en: string; es: string }; mediaId: string | null; alt: string } {
  const w = s.waiting.find((x) => x.for === 'staff' && x.id === staffId) ?? s.waiting.find((x) => x.for === 'program' && x.id === programId) ?? s.waiting.find((x) => x.for === 'agency');
  return { message: { en: w?.en || s.waitingMessage.en, es: w?.es || s.waitingMessage.es }, mediaId: w?.mediaId ?? null, alt: w?.alt ?? '' };
}
const day = (v: unknown) => (typeof v === 'string' ? v : '');
function captureSettings(raw: unknown): CaptureSettings {
  const c = (raw ?? {}) as Record<string, any>; const d = VISIT_DEFAULTS.capture;
  const names = (v: unknown) => (Array.isArray(v) ? [...new Set(v.filter((x): x is string => typeof x === 'string' && x.length > 0))].slice(0, 200) : []);
  return {
    transcription: c.transcription === true, notes: c.notes === true,
    except: Object.fromEntries(CAPTURES.map((k) => [k, { programs: names(c.except?.[k]?.programs), roles: names(c.except?.[k]?.roles), noteTypes: names(c.except?.[k]?.noteTypes) }])) as Record<Capture, Except>,
    stopped: c.stopped?.at ? { by: day(c.stopped.by), at: day(c.stopped.at), reason: day(c.stopped.reason) } : null,
    tags: Object.fromEntries(Object.keys(TAGS).flatMap((t) => { const a = c.tags?.[t]; return a?.at ? [[t, { recording: a.recording === true, ai: a.ai === true, by: day(a.by), at: day(a.at), lawyer: day(a.lawyer) || null }]] : []; })),
    onWithdraw: c.onWithdraw === 'keep' || c.onWithdraw === 'delete' ? c.onWithdraw : d.onWithdraw,
    keep: Array.isArray(c.keep) ? c.keep.filter((r: KeepRule) => ['audio', 'transcript'].includes(r?.what) && ['signed', 'made'].includes(r?.from) && Number.isInteger(r?.days) && r.days >= 0).map((r: KeepRule) => ({ what: r.what, from: r.from, days: Math.min(r.days, 36500), program: r.program || null, noteType: r.noteType || null })).slice(0, 100) : [],
    draftDays: num(c.draftDays, d.draftDays, 1, 365),
    vocabulary: Array.isArray(c.vocabulary) ? [...new Set(c.vocabulary.filter((x: unknown): x is string => typeof x === 'string' && x.trim().length > 0).map((x: string) => x.trim().slice(0, 60)))].slice(0, 200) as string[] : [],
  };
}

function scribeSettings(raw: unknown): ScribeSettings {
  const c = (raw ?? {}) as Record<string, any>; const d = VISIT_DEFAULTS.scribe; const texts = (v: unknown, n = 200) => (Array.isArray(v) ? [...new Set(v.filter((x): x is string => typeof x === 'string' && x.trim().length > 0).map((x) => x.trim().slice(0, 120)))].slice(0, n) : null);
  return { auto: c.auto !== false, templates: texts(c.templates), leaveOut: Object.fromEntries(Object.entries(c.leaveOut ?? {}).map(([k, v]) => [k, texts(v) ?? []])), length: c.length === 'brief' ? 'brief' : 'detailed', style: c.style === 'bullets' ? 'bullets' : 'narrative', person: c.person === 'first' ? 'first' : 'third',
    reasons: texts(c.reasons, 12)?.length ? texts(c.reasons, 12)! : d.reasons, fields: texts(c.fields)?.filter((f) => d.fields.includes(f)) ?? d.fields, diagnoses: c.diagnoses === true, memberSummary: c.memberSummary === true, spanishReviewers: texts(c.spanishReviewers) ?? [] };
}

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
    identifiersByProgram: Object.fromEntries(Object.entries((raw.identifiersByProgram ?? {}) as Record<string, unknown>).filter(([, v]) => typeof v === 'number').map(([k, v]) => [k, num(v, 0, 0, identifiers.length)])),
    waiting: (Array.isArray(raw.waiting) ? raw.waiting as WaitingContent[] : []).filter((w) => ['agency', 'program', 'staff'].includes(w?.for)).slice(0, 200).map((w) => ({ for: w.for, id: w.for === 'agency' ? null : w.id || null, en: String(w.en ?? '').slice(0, 1000), es: String(w.es ?? '').slice(0, 1000), mediaId: w.mediaId || null, alt: String(w.alt ?? '').slice(0, 200) })),
    personalRooms: raw.personalRooms === true, saveChat: raw.saveChat === true, showNext: raw.showNext !== false,
    interpreter: interpreterOf(raw.interpreter), visitName: two(raw.visitName, d.visitName),
    quickReplies: list(raw.quickReplies, d.quickReplies),
    backgrounds: (Array.isArray(raw.backgrounds) ? raw.backgrounds as Array<{ mediaId?: unknown; name?: unknown }> : []).filter((b) => typeof b?.mediaId === 'string' && typeof b?.name === 'string' && b.name.trim()).map((b) => ({ mediaId: String(b.mediaId), name: String(b.name).trim().slice(0, 60) })).slice(0, 8),
    phoneLine: typeof raw.phoneLine === 'string' && raw.phoneLine.trim() ? raw.phoneLine.trim().slice(0, 40) : null,
    group: { firstNames: (raw.group as { firstNames?: unknown } | undefined)?.firstNames !== false, hideList: (raw.group as { hideList?: unknown } | undefined)?.hideList === true },
    features: { chat: f.chat !== false, screenShare: f.screenShare !== false, guests: f.guests !== false, reactions: f.reactions !== false, whiteboard: f.whiteboard !== false, breakouts: f.breakouts !== false, files: f.files !== false, snapshots: f.snapshots !== false, recording: f.recording === true, captions: f.captions === true },
    speechToText: raw.speechToText === 'simulator' ? 'simulator' : raw.speechToText === 'self_hosted' ? 'self_hosted' : 'none',
    speechLanguage: raw.speechLanguage === 'en' || raw.speechLanguage === 'es' ? raw.speechLanguage : 'auto',
    consentText: two(raw.consentText, d.consentText),
    consentApprovedBy: typeof raw.consentApprovedBy === 'string' && raw.consentApprovedBy.trim() ? raw.consentApprovedBy.trim().slice(0, 200) : null,
    consentApprovedOn: typeof raw.consentApprovedOn === 'string' && /^\d{4}-\d{2}-\d{2}$/.test(raw.consentApprovedOn) ? raw.consentApprovedOn : null,
    capture: captureSettings(raw.capture), scribe: scribeSettings(raw.scribe),
  };
}

/** The agency's background pictures, as the screens load them. */
export const backgroundsOf = (s: VisitSettings) => s.backgrounds.map((b) => ({ url: `/api/visits/media/${b.mediaId}`, name: b.name }));
