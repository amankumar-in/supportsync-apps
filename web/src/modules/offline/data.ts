// What a visit kept on the device holds (api/src/modules/offline/pack.ts), and the words of an entry. Nothing here asks the server or the agency's setup: it has to work where there is neither.
import dayjs from 'dayjs';
import type { FormDefinition } from '../clinical/forms-eval';
import type { Kind, Visit, Waiting } from '../../lib/offline';

export interface Choice { value: string; label: string }
export interface Kept {
  time_zone: string; event_id: string; occurrence: string | null; start_at: string; end_at: string; /** Set alone, with the time: nothing else about this visit may be on a device. */ check_online?: string;
  title: string | null; location: string | null; location_type: string | null; location_notes: string | null; interpreter_needed: boolean; episode_id: string | null;
  member: { id: string; name: string; preferred_name: string | null; pronouns: string | null; date_of_birth: string | null; language: string | null; phone: string | null; phone_no_calls: boolean; ok_voicemail: boolean; phone_alt: string | null; phone_alt_no_calls: boolean; phone_why: string | null; address: string[] | string | null; address_why: string | null; location_notes: string | null; safety_flags: string[]; safety_notes: string | null };
  allergies: Array<{ id: string; allergen: string | null; reaction: string | null; severity?: string | null }> | null; medications: Array<{ id: string; name: string | null; dose: string | null; frequency: string | null }> | null; goals: Array<{ id: string; goal: string | null; target_date: string | null }> | null;
  forms: Array<{ id: string; name: string; definition: FormDefinition; facts: Record<string, unknown> }>; may: { outreach: boolean; note: boolean; form: boolean; photo: boolean }; options: Record<'note_type' | 'outreach_method' | 'outreach_outcome' | 'place_of_service' | 'safety_flag', Choice[]>;
}
export const keptOf = (v: Visit) => v.content as unknown as Kept;
export const KIND: Record<Kind, string> = { outreach: 'Outreach attempt', note: 'Note', form: 'Form', photo: 'Photo', lead: 'Lead', contact: 'Contact', activity: 'Activity' };
export const labelIn = (list: Choice[] | undefined, value: unknown) => list?.find((o) => o.value === value)?.label ?? null;
/** Whether an entry belongs to this visit. One for the same member that was made from another place is listed only under what waits. */
export const isOf = (w: Waiting, k: Kept) => w.data.event_id === k.event_id && (w.data.occurrence ?? null) === k.occurrence;
/** Minutes between two times of one day, or null when they do not say it. */
export function minutesBetween(from: unknown, to: unknown): number | null { if (typeof from !== 'string' || typeof to !== 'string' || !from || !to) return null; const n = dayjs(to, 'HH:mm').diff(dayjs(from, 'HH:mm'), 'minute'); return n > 0 ? n : null; }

const LARGE = 8_000_000; const LONGEST = 3000;
/** A photo as text for the outbox. One that is too large to send in one piece is made smaller first. */
export async function photoOf(file: File): Promise<{ name: string; file: string }> {
  let body: Blob = file; let name = file.name || 'photo.jpg';
  if (file.size > LARGE) {
    const picture = await createImageBitmap(file); const by = Math.min(1, LONGEST / Math.max(picture.width, picture.height)); const canvas = document.createElement('canvas'); canvas.width = Math.round(picture.width * by); canvas.height = Math.round(picture.height * by);
    canvas.getContext('2d')!.drawImage(picture, 0, 0, canvas.width, canvas.height); picture.close(); body = await new Promise<Blob>((done, fail) => canvas.toBlob((b) => (b ? done(b) : fail(new Error('This photo could not be read.'))), 'image/jpeg', 0.88)); name = name.replace(/\.[^.]+$/, '') + '.jpg';
  }
  const url = await new Promise<string>((done, fail) => { const r = new FileReader(); r.onload = () => done(String(r.result)); r.onerror = () => fail(new Error('This photo could not be read.')); r.readAsDataURL(body); }); return { name, file: url.slice(url.indexOf(',') + 1) };
}
