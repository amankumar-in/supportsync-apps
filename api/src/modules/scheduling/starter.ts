// A starter set of appointment types for an agency that has none, so the first appointment can be booked on day one.
// The set follows how Enhanced Care Management contacts happen (home, office, community, phone, video, and the
// assessment, care plan and care team meetings). It names no procedure code: the code and modifier come from the
// contract and the staff member's type when the note is signed. An agency renames, changes or retires them under
// Calendar settings; once an agency has any type of its own this never runs for it again.
import { query } from '../../db/client.js';
import { inAgency } from '../../db/scope.js';
import { createRecord } from '../../platform/engine.js';
import { systemCtx } from '../workflow/store.js';

const SYSTEM = Symbol.for('supportsync.system_write');
const STARTER: Array<Record<string, unknown>> = [
  { name: 'Home visit', default_duration: 60, modalities: ['home_visit'], default_location_type: 'member_home', place_of_service: '12', note_type: 'home_visit', ride_task: false, interpreter_task: true },
  { name: 'Office visit', default_duration: 45, modalities: ['in_person'], default_location_type: 'site', place_of_service: '11', interpreter_task: true, ride_task: true },
  { name: 'Community visit', default_duration: 45, modalities: ['community'], default_location_type: 'community', interpreter_task: true },
  { name: 'Phone check-in', default_duration: 20, modalities: ['phone'], default_location_type: 'phone', place_of_service: '02', note_type: 'phone_contact' },
  { name: 'Video visit', default_duration: 30, modalities: ['video'], default_location_type: 'telehealth', place_of_service: '02', telehealth_allowed: true, interpreter_task: true },
  { name: 'Comprehensive assessment', default_duration: 90, modalities: ['home_visit', 'in_person', 'video'], default_location_type: 'member_home', note_type: 'assessment', telehealth_allowed: true, interpreter_task: true },
  { name: 'Care plan meeting', default_duration: 60, modalities: ['home_visit', 'in_person', 'video'], default_location_type: 'member_home', note_type: 'care_plan', telehealth_allowed: true, interpreter_task: true },
  { name: 'Care team conference', default_duration: 30, modalities: ['in_person', 'video', 'phone'], default_location_type: 'telehealth', note_type: 'care_coordination', telehealth_allowed: true },
];

/** Gives every agency that has no appointment type the starter set. Returns how many agencies were set up. */
export async function ensureStarterAppointmentTypes(): Promise<number> {
  const agencies = await query<{ id: string }>(`select a.id from agency a where a.status <> 'closed' and not exists (select 1 from o_appointment_type t where t.agency_id = a.id)`);
  for (const agency of agencies) await inAgency(agency.id, async () => {
    const ctx = await systemCtx(agency.id);
    for (const [position, type] of STARTER.entries()) await createRecord(ctx, 'appointment_type', { ...type, status: 'active', position, [SYSTEM]: true }, { system: true });
  });
  return agencies.length;
}
