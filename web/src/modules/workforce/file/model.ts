// A staff file as the server works it out (api modules/workforce/staff-file.ts), and the words this page puts to it.
import type { Credential } from '../people/Qualifications';

export type FileState = 'match' | 'blocked' | 'decide' | 'waiting' | 'returned' | 'expired' | 'missing' | 'overdue' | 'expiring' | 'due' | 'ok';
export type Reader = 'worker' | 'hr' | 'supervisor';
export interface FileItem {
  key: string; kind: 'credential' | 'document' | 'check' | 'training' | 'contact'; type: string | null; title: string; state: FileState; words: string; move: 'worker' | 'hr' | null;
  expires: string | null; needed: boolean; id: string | null; document_id: string | null; file_name?: string; file_type?: string; facts?: { number: string | null; issued_by: string | null; license_type: string | null; license_standing: string | null; done_on: string | null; source: string | null }; hr_only?: boolean; added_on?: string | null; override?: { until: string; by: string } | null;
}
export interface Named { user_id: string; name: string; suffix: string | null; until?: string | null; substitute?: boolean }
export interface StaffFileData {
  today: string; reader: Reader; guided: boolean;
  person: { user_id: string; profile_id: string | null; name: string; suffix: string | null; preferred_name: string | null; job_title: string | null; start_date: string | null; image: string | null; active: boolean };
  direct: Named | null; clinical: Named | null; clinical_right: { on: boolean; license: string | null; set_by: string | null; set_on: string | null; supervises: string[] };
  clearance: { cleared: boolean; enforced: boolean; missing: number } | null;
  items: FileItem[]; earlier: FileItem[]; next: FileItem | null; done_trainings: number;
  has: { contacts: number; personal: boolean; equipment: number; checkins: number }; sees: { personal: boolean; emergency: boolean; openings: boolean; checkins: boolean };
  may: { add: boolean; decide: boolean; name_supervisor: boolean; give_right: boolean; edit_profile: boolean };
}
export type Screenings = Array<{ list: string; last_checked: string | null; result: string | null; due: boolean }>;
export type { Credential };

/** What HR records itself; it stands with the checks, not with what the person brings. */
export const HR_RECORDS = ['background_check', 'fingerprint_clearance'];
/** Health items: only a date is kept, never a paper. */
export const HEALTH = ['tb_test', 'immunization'];
/** Types of which a person may have several, so each needs its own name. */
export const NAMED = ['certification', 'board_certification', 'immunization', 'other'];
/** Red is for danger and for what is late. */
export const isLate = (i: Pick<FileItem, 'state'>) => ['match', 'blocked', 'expired', 'overdue'].includes(i.state);
export const fullName = (n: Named) => `${n.name}${n.suffix ? `, ${n.suffix}` : ''}`;
/** "Auto insurance" inside a sentence is "auto insurance"; a name with capitals of its own (CPR, Medi-Cal) stays as it is. */
const inside = (title: string) => (/^[A-Z][a-z’']+( [a-z]|$|,)/.test(title) ? title[0]!.toLowerCase() + title.slice(1) : title);
const firstName = (f: StaffFileData) => (f.person.preferred_name || f.person.name).split(' ')[0]!;

/** The one thing to do now, as an act of the person who reads. */
export function stepOf(i: FileItem, f: StaffFileData): { title: string; button: string | null; who: string | null } {
  if (f.reader === 'supervisor') return { title: i.title, button: null, who: i.move === 'worker' ? `${firstName(f)} adds this in My file.` : i.move === 'hr' ? 'HR takes care of this.' : null };
  if (i.kind === 'contact') return { title: 'Add an emergency contact', button: 'Add contact', who: null };
  if (f.reader === 'worker') {
    if (i.kind === 'training') return { title: `Take ${inside(i.title)}`, button: 'Open training', who: null };
    return i.state === 'expired' || i.state === 'expiring' ? { title: `Renew ${inside(i.title)}`, button: 'Add the new one', who: null } : { title: i.state === 'returned' ? `Add ${inside(i.title)} again` : `Add ${inside(i.title)}`, button: 'Add', who: null };
  }
  if (i.state === 'match') return { title: `Review the possible match`, button: 'Review match', who: i.title };
  if (i.kind === 'check') return { title: i.state === 'due' ? `Check ${inside(i.title)} again` : `Check ${inside(i.title)}`, button: 'Check now', who: null };
  if (i.state === 'waiting' || i.state === 'decide') return { title: `Review ${inside(i.title)}`, button: 'Review', who: null };
  return { title: i.state === 'missing' ? `Add ${inside(i.title)}` : `Renew ${inside(i.title)}`, button: 'Add', who: null };
}
