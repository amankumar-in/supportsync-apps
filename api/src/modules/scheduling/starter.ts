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
export const STARTER_TYPES: Array<Record<string, unknown>> = [
  { name: 'Home visit', name_es: 'Visita a domicilio', default_duration: 60, modalities: ['home_visit'], default_location_type: 'member_home', place_of_service: '12', note_type: 'home_visit', ride_task: false, interpreter_task: true },
  { name: 'Office visit', name_es: 'Cita en la oficina', default_duration: 45, modalities: ['in_person'], default_location_type: 'site', place_of_service: '11', note_type: 'member_engagement', interpreter_task: true, ride_task: true },
  { name: 'Community visit', name_es: 'Visita en la comunidad', default_duration: 45, modalities: ['community'], default_location_type: 'community', note_type: 'member_engagement', interpreter_task: true },
  { name: 'Phone check-in', name_es: 'Llamada de seguimiento', default_duration: 20, modalities: ['phone'], default_location_type: 'phone', place_of_service: '02', note_type: 'phone_contact' },
  { name: 'Video visit', name_es: 'Visita por video', default_duration: 30, modalities: ['video'], default_location_type: 'telehealth', place_of_service: '02', note_type: 'member_engagement', telehealth_allowed: true, interpreter_task: true },
  { name: 'Comprehensive assessment', name_es: 'Evaluación completa', default_duration: 90, modalities: ['home_visit', 'in_person', 'video'], default_location_type: 'member_home', note_type: 'assessment', telehealth_allowed: true, interpreter_task: true },
  { name: 'Care plan meeting', name_es: 'Reunión sobre su plan de atención', default_duration: 60, modalities: ['home_visit', 'in_person', 'video'], default_location_type: 'member_home', note_type: 'care_plan', telehealth_allowed: true, interpreter_task: true },
  { name: 'Care team conference', name_es: 'Reunión del equipo de atención', default_duration: 30, modalities: ['in_person', 'video', 'phone'], default_location_type: 'telehealth', note_type: 'care_coordination', telehealth_allowed: true },
  { name: 'Group session', name_es: 'Sesión de grupo', default_duration: 60, modalities: ['in_person', 'video'], default_location_type: 'site', note_type: 'group_session', group_allowed: true, telehealth_allowed: true, interpreter_task: true },
];

/** Gives every agency that has no appointment type the starter set. Returns how many agencies were set up. */
export async function ensureStarterAppointmentTypes(): Promise<number> {
  // A starter type that still has its name gets its Spanish one, so that a Spanish reader does not meet English.
  const named = await query<{ id: string }>(`select a.id from agency a where exists (select 1 from o_appointment_type t where t.agency_id = a.id and t.name = any($1::text[]) and coalesce(t.name_es, '') = '')`, [STARTER_TYPES.map((t) => t.name)]);
  for (const agency of named) await inAgency(agency.id, async () => {
    for (const t of STARTER_TYPES) await query(`update o_appointment_type set name_es = $3 where agency_id = $1 and name = $2 and coalesce(name_es, '') = ''`, [agency.id, t.name, t.name_es]);
  });
  const agencies = await query<{ id: string }>(`select a.id from agency a where a.status <> 'closed' and not exists (select 1 from o_appointment_type t where t.agency_id = a.id)`);
  for (const agency of agencies) await inAgency(agency.id, async () => {
    const ctx = await systemCtx(agency.id);
    for (const [position, type] of STARTER_TYPES.entries()) await createRecord(ctx, 'appointment_type', { ...type, status: 'active', position, [SYSTEM]: true }, { system: true });
  });
  // An agency that still works with the starter set alone, from before it had a type for groups, gets that one too: without it no group can be booked at all.
  const old = await query<{ id: string }>(`select a.id from agency a where a.status <> 'closed' and exists (select 1 from o_appointment_type t where t.agency_id = a.id) and not exists (select 1 from o_appointment_type t where t.agency_id = a.id and (t.group_allowed is true or not (t.name = any($1::text[])) or t.name = 'Group session'))`, [STARTER_TYPES.map((t) => t.name)]);
  for (const agency of old) await inAgency(agency.id, async () => { await createRecord(await systemCtx(agency.id), 'appointment_type', { ...STARTER_TYPES.find((t) => t.group_allowed), status: 'active', position: STARTER_TYPES.length - 1, [SYSTEM]: true }, { system: true }); });
  return agencies.length;
}
