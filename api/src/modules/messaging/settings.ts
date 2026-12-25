// The agency's own communication settings (kept in agency.settings.messaging) and each person's settings.
import { memberLink } from '../portal/links.js';
import { query } from '../../db/client.js';
import { now } from '../../lib/clock.js';
import type { AgencyRow, Ctx } from '../../lib/context.js';
import { count, phoneText } from '../../lib/words.js';
import { recordSetupChange, registerSetupItem, sameState } from '../../platform/setup-history.js';
import type { RichDoc } from './rich-text.js';
import type { OfficeHours } from './hours.js';
import type { OutOfOffice } from './rules.js';

registerSetupItem({ kind: 'messaging', label: 'Texting and email', permission: 'setup.customize' });

export interface MessagingSettings {
  /** The name every text starts with. Never a service type. */
  displayName: string;
  /** Default quiet hours (the person's own quiet hours on their record win). Proposed default, not confirmed by counsel. */
  quietStart: string | null; quietEnd: string | null;
  /** Texts per phone number. Proposed from the research; marked not confirmed until the agency's counsel signs off. */
  capPerDay: number | null; capPerWeek: number | null; capsConfirmed: boolean;
  /** Topics that may go by text to a number given for care, without a written agreement. The federal list is not confirmed: the agency's counsel decides. */
  givenTopics: string[];
  /** Let staff type their own texts. Off means texts use approved templates only. */
  freeTextSms: boolean;
  requireVerified: boolean;
  maxSmsLength: number | null;
  /** Default first-reply target in minutes when a team inbox has none. No value is assumed. */
  responseTargetMinutes: number | null;
  helpPhone: string | null; /** A name that says nothing about the agency's work, for members with discreet notifications. */ discreetName: string | null;
  /** Where "You have a new secure message" links to: the agency's member website, unless the agency names another page. */
  secureLink: string | null;
  inboundEmail: string | null;
  /** Stands under every email from staff, for example a confidentiality notice. The agency's own words. */
  emailNotice: string | null;
  /** Says that help in other languages is free and how to get it. Under every email and on the member website’s messages (COMM-131). Empty: off. */
  languageNotice: string | null;
  /** Out of use: cleared at the start (clearAutoClose), and no screen sets it. */
  autoCloseDays: number | null;
  /** When the office is open, for reply targets and the after-hours reply. A team inbox may have its own. None: always open. */
  officeHours: OfficeHours | null;
  defaultLanguage: string;
  /** Broadcasts to members and prospective members are off until the agency turns them on. Partners can always be chosen. */
  broadcastTo: Array<'member' | 'lead'>;
  /** Whether a text to a member may tell the day, time or place of an appointment: "agreed" only after the warning about unencrypted texts, "all" for everybody. "all" is not confirmed: the agency's counsel decides. */
  textDetails: 'agreed' | 'all';
  /** START from a number that opted out turns texts on again by itself. Off and not confirmed: staff ask and record a new agreement. */
  startRestores: boolean;
  /** Which notifications to staff are urgent here and come through quiet hours. What is not named follows the standard. */
  urgentEvents: Record<string, boolean>;
}

export const DEFAULT_SETTINGS: Omit<MessagingSettings, 'displayName'> = {
  quietStart: '19:00', quietEnd: '09:00', capPerDay: 1, capPerWeek: 3, capsConfirmed: false, givenTopics: ['appointments', 'care_notices', 'conversation'], freeTextSms: true, requireVerified: true, maxSmsLength: 320,
  responseTargetMinutes: null, helpPhone: null, discreetName: null, secureLink: null, inboundEmail: null, emailNotice: null, languageNotice: null, autoCloseDays: null, officeHours: null, defaultLanguage: 'english', broadcastTo: [], textDetails: 'agreed', startRestores: false, urgentEvents: {},
};

/** The number for "Please call us" in an email. Null for an agency that writes under a neutral name: its number would name it. */
export const numberOf = (agency: Parameters<typeof messagingSettings>[0]): string | null => { const s = messagingSettings(agency); return s.helpPhone && s.displayName === agency.name ? phoneText(s.helpPhone) : null; };
export function messagingSettings(agency: Pick<AgencyRow, 'name' | 'phone' | 'settings'> & { slug?: string }): MessagingSettings {
  const saved = ((agency.settings ?? {}) as Record<string, unknown>).messaging as Partial<MessagingSettings> | undefined;
  const merged = { ...DEFAULT_SETTINGS, displayName: agency.name, helpPhone: agency.phone ?? null, ...(saved ?? {}) };
  return { ...merged, helpPhone: phoneText(merged.helpPhone || agency.phone) || null, secureLink: merged.secureLink || (agency.slug ? memberLink({ slug: agency.slug }, '/messages') : null), displayName: (merged.displayName || agency.name).trim() };
}

/** Saves some settings and writes the old and the new values of those into the setup history. */
export async function saveMessagingSettings(ctx: Ctx, patch: Partial<MessagingSettings>): Promise<void> {
  const before = messagingSettings((await loadAgency(ctx.agency.id)) ?? ctx.agency); await write(ctx.agency.id, patch);
  const keys = Object.keys(patch).filter((k) => !sameState(before[k as keyof MessagingSettings], patch[k as keyof MessagingSettings])) as Array<keyof MessagingSettings>; if (!keys.length) return;
  await recordSetupChange(ctx, { kind: 'messaging', item: 'settings', label: 'Texting and email', before: Object.fromEntries(keys.map((k) => [k, before[k]])), after: Object.fromEntries(keys.map((k) => [k, patch[k]])) });
}
/** Once: conversations no longer close by themselves. Where an agency had set a number of days it is cleared, with a line in the setup history that says so. */
export async function clearAutoClose(): Promise<void> {
  for (const a of await query<{ id: string; days: string }>(`select id, settings->'messaging'->>'autoCloseDays' as days from agency where settings->'messaging'->>'autoCloseDays' is not null`)) {
    await write(a.id, { autoCloseDays: null });
    await recordSetupChange({ agencyId: a.id, userId: null, userName: 'SupportSync' }, { kind: 'messaging', item: 'settings', label: 'Texting and email', before: { autoCloseDays: Number(a.days) }, after: { autoCloseDays: null }, note: `Conversations no longer close automatically. Before, they closed after ${count(Number(a.days), 'day')} without a reply.` });
  }
}
/** Once: staff may write their own texts unless an administrator turns that off (COMM-110). An agency that never chose gets the setting's new start. */
export async function freeTextOn(): Promise<void> {
  await query(`update agency a set settings = settings #- '{messaging,freeTextSms}', updated_at = $1 where settings->'messaging'->>'freeTextSms' = 'false'
    and not exists (select 1 from setup_change c where c.agency_id = a.id and c.kind = 'messaging' and c.after::jsonb ? 'freeTextSms')`, [now()]);
}
/** The minutes of the day, as true where a message may go: from `from` up to `to`, over midnight where `from` is the later. No hours, or two equal ones, close nothing. */
const openMinutes = (from: string | null | undefined, to: string | null | undefined): boolean[] => {
  const at = (t: string) => Number(t.split(':')[0]) * 60 + Number(t.split(':')[1]);
  return Array.from({ length: 1440 }, (_, m) => (!from || !to || from === to ? true : at(from) < at(to) ? m >= at(from) && m < at(to) : m >= at(from) || m < at(to)));
};
/** The hours that both settings allow, as one window: the longest stretch of them, so that no hour that was closed before opens. Null when they share none. */
export function hoursBothAllow(one: boolean[], other: boolean[]): { from: string; to: string } | null {
  const both = one.map((v, m) => v && other[m]!); if (both.every(Boolean)) return null;
  let best = { start: 0, length: 0 }; let run = 0;
  for (let i = 0; i < 2880; i++) { run = both[i % 1440] ? run + 1 : 0; if (run > best.length) best = { start: i - run + 1, length: run }; }
  const words = (m: number) => `${String(Math.floor((m % 1440) / 60)).padStart(2, '0')}:${String(m % 60).padStart(2, '0')}`;
  return best.length ? { from: words(best.start), to: words(best.start + best.length) } : null;
}
/** Once (R-2603): the hours for messages to members were set twice, under Scheduling rules and under Texting and email. They are one setting now: what both allowed, or the texting hours where they shared none. */
export async function joinMessageHours(): Promise<void> {
  // Done for good once a start came through: an agency made later, or hours widened later, are never narrowed again. A mark of a start (start_mark) would not do, because it goes when tables change.
  const [done] = await query(`select 1 from pc_check where name = 'start:message_hours' and ok`);
  if (done) return;
  for (const a of await query<AgencyRow>(`select * from agency where settings->'messaging'->>'hoursJoined' is null`)) {
    const now_ = messagingSettings(a); const old = ((a.settings ?? {}) as Record<string, any>).scheduling ?? {};
    const shared = hoursBothAllow(openMinutes(now_.quietEnd, now_.quietStart), openMinutes(old.contact_from ?? '09:00', old.contact_to ?? '19:00'));
    if (shared && (shared.from !== now_.quietEnd || shared.to !== now_.quietStart)) {
      await write(a.id, { quietStart: shared.to, quietEnd: shared.from });
      await recordSetupChange({ agencyId: a.id, userId: null, userName: 'SupportSync' }, { kind: 'messaging', item: 'settings', label: 'Texting and email', before: { quietStart: now_.quietStart, quietEnd: now_.quietEnd }, after: { quietStart: shared.to, quietEnd: shared.from }, note: 'The hours for messages to members are now one setting. It holds the hours that the scheduling rules and the texting rules both allowed.' });
    }
    // The agency's own mark, for a start that broke off between two agencies.
    await query(`update agency set settings = jsonb_set(coalesce(settings, '{}'::jsonb) #- '{scheduling,contact_from}' #- '{scheduling,contact_to}', '{messaging}', coalesce(settings->'messaging', '{}'::jsonb) || '{"hoursJoined": true}'::jsonb), updated_at = $2 where id = $1`, [a.id, now()]);
  }
}
async function write(agencyId: string, patch: Partial<MessagingSettings>): Promise<void> {
  await query(`update agency set settings = jsonb_set(coalesce(settings, '{}'::jsonb), '{messaging}', coalesce(settings->'messaging', '{}'::jsonb) || $2::jsonb), updated_at = $3 where id = $1`, [agencyId, JSON.stringify(patch), now()]);
}

export async function loadAgency(agencyId: string): Promise<AgencyRow | null> {
  const rows = await query<AgencyRow>(`select * from agency where id = $1`, [agencyId]);
  return rows[0] ?? null;
}

// ----- Per person -----

export type EmailPref = 'off' | 'instant' | 'hourly' | 'daily' | 'weekly';
export type TextPref = 'off' | 'instant' | 'hourly' | 'daily';
export interface EventPref { in_app: boolean; email: EmailPref; push: boolean; text: TextPref }
/** The person's own mobile number for notifications. Only a number that answered with its code gets any. */
export interface NoticePhone { number: string; confirmed_at: string | null; code_hash?: string | null; code_until?: string | null; tries?: number; asked?: string[] }
export interface NotifyPrefs { phone?: NoticePhone | null; events: Record<string, Partial<EventPref>>; digestHour: number; quietStart: string | null; quietEnd: string | null; pausedUntil: string | null }
export const UNDO_CHOICES = [0, 5, 10, 20, 30] as const;
export interface NamedSignature { name: string; doc: RichDoc }
export interface UserSetting { named_signatures: NamedSignature[]; signature: string | null; /** The same signature with its formatting. */ signature_doc: RichDoc | null; /** For replies; empty uses the one above. */ reply_signature_doc: RichDoc | null; /** Seconds in which a text or email can be taken back after Send. */ undo_seconds: number; out_of_office: OutOfOffice; notify: NotifyPrefs; digest_sent_at: string | null; push_subscriptions: Array<{ endpoint: string; keys?: Record<string, string>; added_at?: string }> }

const emptyNotify = (): NotifyPrefs => ({ events: {}, digestHour: 8, quietStart: null, quietEnd: null, pausedUntil: null });

export async function userSetting(agencyId: string, userId: string): Promise<UserSetting> {
  const rows = await query<{ signature: string | null; signature_doc: RichDoc | null; reply_signature_doc: RichDoc | null; named_signatures: NamedSignature[] | null; undo_seconds: number | null; out_of_office: OutOfOffice; notify: Partial<NotifyPrefs>; digest_sent_at: string | null; push_subscriptions: UserSetting['push_subscriptions'] }>(
    `select named_signatures, signature, signature_doc, reply_signature_doc, undo_seconds, out_of_office, notify, digest_sent_at, push_subscriptions from msg_user_setting where agency_id = $1 and user_id = $2`, [agencyId, userId]);
  const row = rows[0];
  return {
    named_signatures: row?.named_signatures ?? [], signature: row?.signature ?? null, signature_doc: row?.signature_doc ?? null, reply_signature_doc: row?.reply_signature_doc ?? null, undo_seconds: row?.undo_seconds ?? 10, out_of_office: { from: null, until: null, ...(row?.out_of_office ?? {}) }, notify: { ...emptyNotify(), ...(row?.notify ?? {}), events: { ...(row?.notify?.events ?? {}) } },
    digest_sent_at: row?.digest_sent_at ?? null, push_subscriptions: row?.push_subscriptions ?? [],
  };
}

export async function saveUserSetting(agencyId: string, userId: string, patch: Partial<Pick<UserSetting, 'named_signatures' | 'signature' | 'signature_doc' | 'reply_signature_doc' | 'undo_seconds' | 'out_of_office' | 'notify' | 'push_subscriptions'>>): Promise<UserSetting> {
  const current = await userSetting(agencyId, userId);
  const next = { ...current, ...patch };
  await query(
    `insert into msg_user_setting (agency_id, user_id, signature, out_of_office, notify, push_subscriptions, updated_at, signature_doc, undo_seconds, reply_signature_doc, named_signatures) values ($1,$2,$3,$4,$5,$6,$7,$8,$9,$10,$11)
     on conflict (agency_id, user_id) do update set named_signatures = excluded.named_signatures, reply_signature_doc = excluded.reply_signature_doc, signature = excluded.signature, out_of_office = excluded.out_of_office, notify = excluded.notify, push_subscriptions = excluded.push_subscriptions, updated_at = excluded.updated_at, signature_doc = excluded.signature_doc, undo_seconds = excluded.undo_seconds`,
    [agencyId, userId, next.signature, JSON.stringify(next.out_of_office ?? {}), JSON.stringify(next.notify), JSON.stringify(next.push_subscriptions ?? []), now(), next.signature_doc ? JSON.stringify(next.signature_doc) : null, next.undo_seconds, next.reply_signature_doc ? JSON.stringify(next.reply_signature_doc) : null, JSON.stringify(next.named_signatures ?? [])],
  );
  return next;
}
