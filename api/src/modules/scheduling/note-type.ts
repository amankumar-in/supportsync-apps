// The type of the note about an appointment: what its appointment type says, else what the appointment itself tells. The member reads it on the member website and
// an outside doctor in a health summary, so a visit with the member is never named after work with another professional.
import { query } from '../../db/client.js';

export interface NoteTypeFacts { note_type?: string | null; is_group?: boolean | null; location_type?: string | null }
export const noteTypeFor = (e: NoteTypeFacts): string => e.note_type ?? (e.is_group ? 'group_session' : e.location_type === 'member_home' ? 'home_visit' : e.location_type === 'phone' ? 'phone_contact' : 'member_engagement');

/** What decides the note type of one calendar entry. */
export async function noteTypeFacts(agencyId: string, eventId: string): Promise<NoteTypeFacts> {
  const [row] = await query<NoteTypeFacts & Record<string, unknown>>(`select t.note_type, e.is_group, e.location_type from o_calendar_event e left join o_appointment_type t on t.id = e.appointment_type_id and t.agency_id = e.agency_id where e.id = $1 and e.agency_id = $2`, [eventId, agencyId]);
  return row ?? {};
}
