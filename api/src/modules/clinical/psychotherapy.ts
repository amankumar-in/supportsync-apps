// Psychotherapy notes: a therapist's private process notes (HIPAA, 45 CFR 164.501), kept apart from the chart (CLIN-083).
// They have a table of their own, so no list, search, report, records request, member website, assistant or FHIR reader can
// reach them: only these actions do, and only for their author. Use or release needs the member's specific authorization
// (45 CFR 164.508(a)(2)); it is recorded here before the author can print the note for it.
import { z } from 'zod';
import { query } from '../../db/client.js';
import { now } from '../../lib/clock.js';
import type { Ctx } from '../../lib/context.js';
import { badRequest, forbidden, notFound } from '../../lib/errors.js';
import { defineAction, fieldError } from '../../platform/actions.js';
import { audit } from '../../platform/audit.js';
import { registerDdl } from '../../platform/ddl.js';
import { getRecord } from '../../platform/engine.js';
import { assistantScope } from '../assistant/scope.js';
import { todayOf } from './common.js';

registerDdl(
  `create table if not exists psychotherapy_note (id uuid primary key default gen_random_uuid(), agency_id uuid not null references agency(id) on delete cascade, author_id text not null, member_id uuid not null,
    session_date date not null, body text not null, authorization_recipient text, authorization_signed_on date, authorization_expires_on date, created_at timestamptz not null, updated_at timestamptz not null, deleted_at timestamptz)`,
  `create index if not exists psychotherapy_note_author_idx on psychotherapy_note (agency_id, author_id, member_id)`,
);

export interface PsychotherapyNote {
  id: string; member_id: string; member: string; session_date: string; body: string;
  authorization_recipient: string | null; authorization_signed_on: string | null; authorization_expires_on: string | null; updated_at: string;
}
/** The one way in: a person at the screen, asking for their own. */
function ownOnly(ctx: Ctx): void {
  if (assistantScope()) throw forbidden('Psychotherapy notes are never opened by the assistant.');
  if (!ctx.can('notes.psychotherapy')) throw forbidden('Your role does not allow psychotherapy notes.');
}
const SELECT = `select n.id, n.member_id, concat_ws(', ', m.last_name, m.first_name) as member, to_char(n.session_date, 'YYYY-MM-DD') as session_date, n.body, n.authorization_recipient,
    to_char(n.authorization_signed_on, 'YYYY-MM-DD') as authorization_signed_on, to_char(n.authorization_expires_on, 'YYYY-MM-DD') as authorization_expires_on, n.updated_at
  from psychotherapy_note n join o_member m on m.id = n.member_id where n.agency_id = $1 and n.author_id = $2 and n.deleted_at is null`;
async function own(ctx: Ctx, id: string): Promise<PsychotherapyNote> {
  const [note] = await query<PsychotherapyNote>(`${SELECT} and n.id = $3`, [ctx.agency.id, ctx.user.id, id]);
  if (!note) throw notFound('Psychotherapy note');
  return note;
}
// The audit log says that it happened and never what was written.
const log = (ctx: Ctx, action: string, id: string, summary: string) => audit({ agencyId: ctx.agency.id, userId: ctx.user.id, userName: ctx.user.name, action, object: 'psychotherapy_note', recordId: id, summary, ip: ctx.ip, userAgent: ctx.userAgent });
const id = z.uuid('Note is required.').describe('The psychotherapy note.');
const day = z.string().regex(/^\d{4}-\d{2}-\d{2}$/, 'Enter a date as YYYY-MM-DD.');

defineAction({
  name: 'list_psychotherapy_notes', title: 'List my psychotherapy notes', effect: 'read', permission: ['notes.psychotherapy'], description: 'The signed-in person’s own psychotherapy notes. Nobody else’s are ever listed.',
  input: z.object({ member_id: z.uuid().optional().describe('Only this member.') }),
  run: async (ctx, i) => { ownOnly(ctx); return { notes: await query<PsychotherapyNote>(`${SELECT} ${i.member_id ? 'and n.member_id = $3' : ''} order by n.session_date desc, n.created_at desc limit 500`, [ctx.agency.id, ctx.user.id, ...(i.member_id ? [i.member_id] : [])]) }; },
});

defineAction({
  name: 'save_psychotherapy_note', title: 'Save psychotherapy note', effect: 'change', permission: ['notes.psychotherapy'], description: 'Writes or changes one of your own psychotherapy notes. It is not part of the chart.',
  input: z.object({ note_id: z.uuid().optional().describe('The note to change. Leave out for a new one.'), member_id: z.uuid('Member is required.').describe('The member.'), session_date: day.describe('The day of the session.'), body: z.string().trim().min(1, 'Note is required.').max(50000).describe('The process note.') }),
  run: async (ctx, i) => {
    ownOnly(ctx);
    await getRecord(ctx, 'member', i.member_id);
    if (i.session_date > todayOf(ctx)) throw fieldError('session_date', 'Session date can’t be in the future.');
    if (i.note_id) {
      await own(ctx, i.note_id);
      await query(`update psychotherapy_note set member_id = $3, session_date = $4, body = $5, updated_at = $6 where agency_id = $1 and id = $2`, [ctx.agency.id, i.note_id, i.member_id, i.session_date, i.body, now()]);
      await log(ctx, 'update', i.note_id, 'Psychotherapy note changed');
      return { id: i.note_id };
    }
    const [row] = await query<{ id: string }>(`insert into psychotherapy_note (agency_id, author_id, member_id, session_date, body, created_at, updated_at) values ($1, $2, $3, $4, $5, $6, $6) returning id`, [ctx.agency.id, ctx.user.id, i.member_id, i.session_date, i.body, now()]);
    await log(ctx, 'create', row!.id, 'Psychotherapy note written');
    return { id: row!.id };
  },
});

defineAction({
  name: 'delete_psychotherapy_note', title: 'Delete psychotherapy note', effect: 'final', permission: ['notes.psychotherapy'], description: 'Removes one of your own psychotherapy notes.',
  input: z.object({ note_id: id }),
  run: async (ctx, i) => { ownOnly(ctx); await own(ctx, i.note_id); await query(`update psychotherapy_note set deleted_at = $3 where agency_id = $1 and id = $2`, [ctx.agency.id, i.note_id, now()]); await log(ctx, 'delete', i.note_id, 'Psychotherapy note deleted'); return { ok: true }; },
});

defineAction({
  name: 'record_psychotherapy_authorization', title: 'Record authorization for a psychotherapy note', effect: 'change', permission: ['notes.psychotherapy'], description: 'Records the member’s specific written authorization to use or release one psychotherapy note.',
  input: z.object({ note_id: id, recipient: z.string().trim().min(2, 'Recipient is required.').max(200).describe('Who the authorization names.'), signed_on: day.describe('The date the member signed it.'), expires_on: day.nullable().default(null).describe('The date it ends, if it says one.') }),
  run: async (ctx, i) => {
    ownOnly(ctx); await own(ctx, i.note_id);
    if (i.signed_on > todayOf(ctx)) throw fieldError('signed_on', 'Date signed can’t be in the future.');
    if (i.expires_on && i.expires_on < i.signed_on) throw fieldError('expires_on', 'The end date is before the date signed.');
    await query(`update psychotherapy_note set authorization_recipient = $3, authorization_signed_on = $4, authorization_expires_on = $5, updated_at = $6 where agency_id = $1 and id = $2`, [ctx.agency.id, i.note_id, i.recipient, i.signed_on, i.expires_on, now()]);
    await log(ctx, 'update', i.note_id, 'Authorization recorded for a psychotherapy note');
    return { ok: true };
  },
});

defineAction({
  name: 'release_psychotherapy_note', title: 'Release psychotherapy note', effect: 'final', permission: ['notes.psychotherapy'], description: 'Gives the text of one psychotherapy note to print for the recipient named in a current authorization. Recorded in the audit log.',
  input: z.object({ note_id: id }),
  run: async (ctx, i) => {
    ownOnly(ctx); const note = await own(ctx, i.note_id);
    if (!note.authorization_signed_on) throw badRequest('Record the member’s authorization first.');
    if (note.authorization_expires_on && note.authorization_expires_on < todayOf(ctx)) throw badRequest('The authorization has ended. Record a new one.');
    await log(ctx, 'export', i.note_id, `Psychotherapy note released to ${note.authorization_recipient}`);
    return { note };
  },
});
