// What the window that logs a contact (ContactDialog.tsx) and the place "Notes and contacts" (NotesAndContacts.tsx) share: how it is safe to reach the member and what was tried, which outcomes fit
// a way of making contact, and the note that a contact becomes with its words.
import { useQuery, useQueryClient } from '@tanstack/react-query';
import { App } from 'antd';
import { useState } from 'react';
import { useNavigate } from 'react-router';
import { ApiError, api } from '../../lib/api';
import { zoned } from '../../lib/format';
import { memberAddress } from '../../lib/member-places';
import { useMeta } from '../../lib/meta';
import type { IconName } from '../../ui/Icon';
import { cPost, errorText } from '../clinical/api';

export interface Attempt { id: string; attempted_at: string; method: string; outcome: string; outcome_own?: string | null; staff_id: string | null; duration_minutes: number | null; comment: string | null; next_attempt_on: string | null; contact_used: string | null; source: string | null; consent_exception: string | null; corrects_id: string | null; place_of_service?: string | null; mobile_team?: boolean | null; episode_id?: string | null }
export interface ContactContext {
  member: { id: string; name: string; text_gap: string | null; email_gap: string | null; phone: string | null; safe_phone?: string | null; phone_alt: string | null; email: string | null; language: string | null; best_time: string | null; preferred_contact: string | null; ok_voicemail: boolean | null; ok_text: boolean | null; ok_email: boolean | null; ok_mail: boolean | null; phone_no_calls: boolean; phone_alt_no_calls: boolean; phone_alt_ok_voicemail: boolean | null; quiet_start: string | null; quiet_end: string | null; no_fixed_address: boolean; location_notes: string | null; location_times?: string | null; location_ask_for?: string | null; mail_returned_on?: string | null; safety_hold: boolean };
  notes: string[]; cautions: string[]; helpers: Array<{ id: string; first_name: string | null; last_name: string | null; relationship: string | null; phone: string | null; may_discuss: boolean | null; language: string | null; may_be_told: { words: string; basis: 'consent' | 'authority' | 'emergency' | 'none' } | null }>;
  episode: null | { id: string; number: string; stage: string; agreed: boolean; attempts: number; required: number | null; in_person: number; minimum_met: boolean; started: string | null; last_contact_on: string | null; engagement_status: string | null };
  referralId: string | null; nextAttemptOn: string | null; today: string; canLog: boolean; startable?: Array<{ id: string; name: string; type: string }>;
  unableToReach: { applies: boolean; eligible: boolean; needs: string[]; review: null | { id: string; status: string; comment: string | null } };
  cadence: null | { attempts: number; days: number | null; spacing: number | null; methods: number | null; confirmed: boolean; source: string | null };
  attempts: Attempt[];
}
export const useContactContext = (memberId: string, on = true) => useQuery({ queryKey: ['member-contact', memberId], queryFn: () => api<ContactContext>(`/api/members/${memberId}/contact`), enabled: on });
/** Everything on the screen that a contact changes. */
export function useContactChanged(memberId: string) {
  const client = useQueryClient();
  return () => Promise.all([['member-contact', memberId], ['activity', 'member', memberId], ['case', memberId], ['records', 'outreach_attempt'], ['records', 'task'], ['list'], ['record', 'member', memberId]].map((queryKey) => client.invalidateQueries({ queryKey })));
}

export const WAYS = ['phone', 'in_person', 'text', 'email', 'video', 'mail', 'street', 'collateral'];
export const WAY_ICON: Record<string, IconName> = { phone: 'phone', in_person: 'visit', text: 'chat', email: 'mail', video: 'video', mail: 'send', street: 'place', collateral: 'group', mass: 'send' };
export const isInPerson = (way: unknown) => way === 'in_person' || way === 'street';
/** Outreach ends with the enrollment: before it a contact is a try that the plan counts. */
export const isOutreach = (stage: string | null | undefined) => stage === 'referral' || stage === 'outreach';

/** Every outcome there is, in the order of a call. */
export const OUTCOMES = ['reached', 'left_message', 'no_answer', 'not_home', 'reached_helper', 'booked', 'wrong_number', 'declined', 'do_not_call', 'refused_contact', 'deceased', 'other'];
/** Somebody spoke with the member or with who speaks for them (api casework/contact.ts, REACHED). */
export const REACHED = ['reached', 'reached_helper', 'booked'];
/** Nobody was there: the next try has a day. */
export const NOT_REACHED = ['left_message', 'no_answer', 'not_home'];
/** The usual outcomes of each way stand open; the others that can happen with it stand behind "More". What cannot happen that way (nobody at the door, by phone) is not offered. */
const REST = ['booked', 'declined', 'refused_contact', 'deceased', 'other'];
export const FITS: Record<string, { usual: string[]; more: string[] }> = {
  phone: { usual: ['reached', 'left_message', 'no_answer', 'reached_helper', 'wrong_number'], more: [...REST, 'do_not_call'] },
  video: { usual: ['reached', 'no_answer', 'reached_helper'], more: [...REST, 'left_message', 'do_not_call'] },
  text: { usual: ['left_message', 'reached', 'wrong_number'], more: [...REST, 'no_answer', 'reached_helper', 'do_not_call'] },
  email: { usual: ['left_message', 'reached', 'wrong_number'], more: [...REST, 'no_answer', 'reached_helper'] },
  mail: { usual: ['left_message', 'reached', 'no_answer'], more: [...REST, 'reached_helper', 'wrong_number'] },
  in_person: { usual: ['reached', 'not_home', 'reached_helper'], more: [...REST, 'left_message', 'no_answer'] },
  street: { usual: ['reached', 'not_home', 'reached_helper'], more: [...REST, 'left_message', 'no_answer'] },
  collateral: { usual: ['reached_helper', 'reached', 'left_message', 'no_answer'], more: [...REST, 'wrong_number'] },
};

export interface NoteOf { id: string; contact_id?: unknown; service_date?: unknown; contact_method?: unknown; start_time?: unknown }
/** Which contact each note is about: the same day and way, and the same time where the note has one. The two records do not name each other, so one note stands for one contact at most. */
export function pairNotes<T extends NoteOf>(attempts: Attempt[], notes: T[]): Map<string, T> {
  const of = new Map<string, T>(); const taken = new Set<string>();
  // A note written from a contact names it. The others are matched by day, way and time.
  for (const n of notes) { const id = n.contact_id ? String(n.contact_id) : ''; if (id && !of.has(id) && attempts.some((a) => a.id === id)) { of.set(id, n); taken.add(n.id); } }
  for (const timed of [true, false]) for (const n of notes) {
    if (Boolean(n.start_time) !== timed || taken.has(n.id)) continue; const [h, m] = String(n.start_time ?? '0:0').split(':').map(Number); const day = String(n.service_date).slice(0, 10);
    const off = (a: Attempt) => { const at = zoned(a.attempted_at); return Math.abs(at.hour() * 60 + at.minute() - (h! * 60 + m!)); };
    const fits = attempts.filter((a) => !of.has(a.id) && a.method === n.contact_method && zoned(a.attempted_at).format('YYYY-MM-DD') === day && (!timed || off(a) <= 15));
    const a = timed ? fits.sort((x, y) => off(x) - off(y))[0] : fits.find((x) => REACHED.includes(x.outcome)) ?? fits[0]; if (a) { of.set(a.id, n); taken.add(n.id); }
  }
  return of;
}

const TYPE: Record<string, string> = { phone: 'phone_contact', collateral: 'collateral_contact' };
/** Opens a draft note that already says what the contact said: the day, the time, the minutes, the way, the place and the words. Nobody types them twice. */
export function useNoteFrom(memberId: string) {
  const { message, modal } = App.useApp(); const navigate = useNavigate(); const { can } = useMeta(); const client = useQueryClient(); const [busy, setBusy] = useState<string | null>(null);
  const start = async (a: Attempt, episode: { id: string; stage: string } | null): Promise<boolean> => {
    setBusy(a.id); const at = zoned(a.attempted_at); const outreach = isOutreach(episode?.stage); const met = REACHED.includes(a.outcome); const end = a.duration_minutes ? at.add(a.duration_minutes, 'minute') : null;
    const values = {
      member_id: memberId, episode_id: a.episode_id ?? episode?.id, contact_id: a.id, type: outreach ? (met ? 'successful_outreach' : 'outreach') : TYPE[a.method] ?? (a.place_of_service === '12' ? 'home_visit' : 'member_engagement'), service_date: at.format('YYYY-MM-DD'), contact_method: a.method, place_of_service: a.place_of_service, mobile_team: a.mobile_team || undefined,
      encounter_status: met ? 'completed' : 'attempted', ...(met ? { start_time: at.format('HH:mm'), ...(end && end.isSame(at, 'day') ? { end_time: end.format('HH:mm'), duration_minutes: a.duration_minutes } : {}) } : { billable: false }), narrative: a.comment?.trim() || undefined,
    };
    try {
      const r = await cPost<{ note: { id: string } }>('/notes', Object.fromEntries(Object.entries(values).filter(([, v]) => v !== undefined && v !== null && v !== '')));
      void client.invalidateQueries({ queryKey: ['records', 'note'] }); void navigate(`/notes/${r.note.id}`); return true;
    } catch (e) {
      if (e instanceof ApiError && e.code === 'needs_appointment' && can('calendar_event.create')) modal.confirm({ title: 'This note needs a visit first', content: errorText(e), okText: 'Book visit', cancelText: 'Not now', onOk: () => void navigate(`${memberAddress(memberId, 'visits')}&add=visit`) });
      else void message.error(errorText(e, 'The note could not be started.'));
      return false;
    } finally { setBusy(null); }
  };
  return { start, busy };
}
