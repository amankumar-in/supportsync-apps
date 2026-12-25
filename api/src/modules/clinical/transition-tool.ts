// The Transition of Care Tool (DHCS 8765 B) from a clinician's decision to the member being connected. The tool cannot start without the decision;
// its fields are the printed ones and nothing else; the Medi-Cal number field takes the member's CIN only; the destination plan's numbers come only
// from a contact a person verified; and the case keeps a task open until the new provider is recorded. Nothing here closes an episode or sends anything.
import { z } from 'zod';
import { query } from '../../db/client.js';
import type { Ctx } from '../../lib/context.js';
import { assertCan } from '../../lib/context.js';
import { badRequest, forbidden } from '../../lib/errors.js';
import { defineAction, fieldError } from '../../platform/actions.js';
import { memberReach } from '../members/contact-use.js';
import { getRecord, onRecordEvent, updateRecord } from '../../platform/engine.js';
import type { RecordRow } from '../../platform/types.js';
import { closeTask, createTask, logEvent, sys, sysCreate, sysUpdate, taskAssignee, todayOf } from './common.js';
import { allFields, type Answers } from './forms-eval.js';
import { transitionTool } from './transition-tool-form.js';

export const TOOL_KEY = transitionTool.key;
const connectKey = (decisionId: string) => `toc:${decisionId}:connect`;
const DESTINATION: Record<string, { name: string; fields: Array<[string, 'fax' | 'phone' | 'toll_free' | 'tty']>; label: string }> = {
  mcp: { name: 'b43', fields: [['b44', 'fax'], ['b45', 'phone'], ['b46', 'toll_free'], ['b47', 'tty']], label: 'managed care plan' },
  county_mhp: { name: 'b48', fields: [['b49', 'fax'], ['b50', 'phone'], ['b51', 'toll_free'], ['b52', 'tty']], label: 'county mental health plan' },
};
const DESTINATION_KEYS = new Set(Object.values(DESTINATION).flatMap((d) => [d.name, ...d.fields.map(([k]) => k)]));
const KEYS = new Set(allFields(transitionTool).map((f) => f.key));

/** The decision waiting for its tool, newest first. */
export async function openDecision(ctx: Ctx, memberId: string): Promise<RecordRow | null> {
  const [row] = await query<RecordRow>(`select * from o_transition_decision where agency_id = $1 and member_id = $2 and response_id is null and deleted_at is null order by created_at desc limit 1`, [ctx.agency.id, memberId]);
  return row ?? null;
}

const verified = (ctx: Ctx, kind: string) => query<RecordRow>(`select * from o_destination_contact where agency_id = $1 and kind = $2 and verified_on is not null and deleted_at is null order by name`, [ctx.agency.id, kind]);
const contactAnswers = (kind: string, contact: RecordRow): Answers => {
  const d = DESTINATION[kind]!;
  return { [d.name]: String(contact.name), ...Object.fromEntries(d.fields.map(([key, from]) => [key, (contact[from] as string | null) ?? null]).filter(([, v]) => v)) };
};

/** What is known when the tool starts: the member's own details, the decision, and the destination contact when exactly one is verified. */
export async function startingAnswers(ctx: Ctx, decision: RecordRow): Promise<Answers> {
  const m = await getRecord(ctx, 'member', String(decision.member_id));
  const destination = String(decision.destination);
  const found = await verified(ctx, destination);
  const home = memberReach(m, 'print').address;
  const base: Answers = {
    b01: destination === 'county_mhp' ? 'mcp' : 'county_mhp', b41: decision.kind,
    b11: [m.first_name, m.middle_name, m.last_name].filter(Boolean).join(' '), b12: m.date_of_birth ? String(m.date_of_birth).slice(0, 10) : null, b13: m.preferred_name,
    b17: [home?.street, home?.unit].filter(Boolean).join(', '), b18: home?.city, b19: home?.state, b20: home?.zip, b21: m.phone, b22: m.email, b25: m.cin,
    ...(found.length === 1 ? contactAnswers(destination, found[0]!) : {}),
  };
  return Object.fromEntries(Object.entries(base).filter(([, v]) => v !== null && v !== undefined && v !== ''));
}

/** After the tool is started: it is tied to its decision, and a missing destination contact becomes a task. */
export async function started(ctx: Ctx, decision: RecordRow, response: RecordRow): Promise<void> {
  await sysUpdate(ctx, 'transition_decision', decision.id, { response_id: response.id });
  if (!(await verified(ctx, String(decision.destination))).length) await createTask(ctx, {
    subject: `Check the contact details of the ${DESTINATION[String(decision.destination)]!.label} for a transition`, short: 'Check the contact details', type: 'follow_up', priority: 'high', due_date: todayOf(ctx), member_id: String(response.member_id), episode_id: response.episode_id as string | null,
    assignee_id: ctx.user.id, description: 'No verified destination contact is on file, so the fields on the Transition of Care Tool are blank. Add one under Screening and assessment setup, then fill it on the form.', source: 'Transition of care', source_key: `toc:${decision.id}:destination`,
  });
}

/** Checks every change to the answers: no field that is not printed, the CIN only, and no typed destination contact. */
export function checkAnswers(current: Answers, next: Answers, cin: string | null): void {
  const extra = Object.keys(next).filter((k) => !KEYS.has(k));
  if (extra.length) throw badRequest('This state form takes no other fields. Attach anything more as a document.');
  const number = String(next.b25 ?? '').trim();
  if (number && /^\d{3}[- ]?\d{2}[- ]?\d{4}$/.test(number)) throw fieldError('b25', 'This looks like a Social Security number. Enter the Medi-Cal ID (CIN) only.');
  if (number && number.toUpperCase() !== String(cin ?? '').toUpperCase()) throw fieldError('b25', cin ? 'Enter the member’s Medi-Cal ID (CIN) exactly as it appears on the member record.' : 'The member record has no Medi-Cal ID (CIN). Record it there first.');
  for (const key of DESTINATION_KEYS) if (String(next[key] ?? '') !== String(current[key] ?? '')) throw fieldError(key, 'Destination contacts can be filled in only from a verified contact.');
}

/** Puts a verified contact into the destination fields. */
export async function fillDestination(ctx: Ctx, responseId: string, contactId?: string | null) {
  assertCan(ctx, 'form_response.edit');
  const response = await getRecord(ctx, 'form_response', responseId);
  if (response.form_key !== TOOL_KEY || response.status !== 'draft') throw badRequest('You can add a destination contact only to an open Transition of Care Tool.');
  const [decision] = await query<RecordRow>(`select * from o_transition_decision where agency_id = $1 and response_id = $2 and deleted_at is null`, [ctx.agency.id, responseId]);
  if (!decision) throw badRequest('No decision is linked to this form.');
  const destination = String(decision.destination);
  const found = await verified(ctx, destination);
  const contact = contactId ? found.find((c) => c.id === contactId) : found.length === 1 ? found[0] : undefined;
  if (!contact) throw badRequest(found.length ? 'Choose which verified contact applies.' : `No verified ${DESTINATION[destination]!.label} contact is on file.`);
  const answers = { ...((response.answers ?? {}) as Answers) };
  for (const key of DESTINATION_KEYS) delete answers[key];
  await updateRecord(ctx, 'form_response', responseId, sys({ answers: { ...answers, ...contactAnswers(destination, contact) } }), { system: true });
  await closeTask(ctx, `toc:${decision.id}:destination`);
  return { id: responseId };
}

defineAction({
  name: 'record_transition_decision', title: 'Record a decision to transition or add services', effect: 'final', permission: ['notes.sign'],
  description: 'Records a clinician’s own decision, with their name and date, to transition a member’s mental health services to the other delivery system or add services from it. The Transition of Care Tool can be started after it.',
  input: z.object({ member_id: z.uuid().describe('The member.'), episode_id: z.uuid().nullish().describe('The episode.'), kind: z.enum(['transition', 'add_services']).describe('Transition of care, or addition of services.'), destination: z.enum(['county_mhp', 'mcp']).describe('The delivery system that receives the member.') }),
  run: async (ctx, i) => {
    if (!ctx.membership.credentials) throw forbidden('The decision is a clinician’s. Your staff record has no credentials.');
    await getRecord(ctx, 'member', i.member_id);
    const [episode] = await query<{ id: string }>(`select id from o_episode where agency_id = $1 and member_id = $2 and deleted_at is null and coalesce(stage, '') <> 'closed' ${i.episode_id ? 'and id = $3' : ''} order by created_at desc limit 1`, i.episode_id ? [ctx.agency.id, i.member_id, i.episode_id] : [ctx.agency.id, i.member_id]);
    if (i.episode_id && !episode) throw badRequest('Choose an open episode of this member.');
    if (await openDecision(ctx, i.member_id)) throw badRequest('A decision is already waiting for its Transition of Care Tool.');
    const saved = await sysCreate(ctx, 'transition_decision', { member_id: i.member_id, episode_id: episode?.id ?? null, kind: i.kind, destination: i.destination, clinician_id: ctx.user.id, clinician_name: `${ctx.user.name}, ${ctx.membership.credentials}`, decided_on: todayOf(ctx) });
    await createTask(ctx, {
      subject: 'Confirm the member is connected to the new mental health provider', short: 'Confirm the new provider', type: 'follow_up', priority: 'high', due_date: todayOf(ctx), member_id: i.member_id, episode_id: episode?.id ?? null,
      assignee_id: await taskAssignee(ctx, 'care_manager', ctx.user.id, episode?.id), description: 'Keep providing services and coordinate until the new provider accepts and services are available. Record the connection on the member’s assessments; this task closes then.', source: 'Transition of care', source_key: connectKey(saved.id),
    });
    return { id: saved.id };
  },
});

defineAction({
  name: 'record_transition_connection', title: 'Record that the member is connected', effect: 'change', permission: ['transition_decision.view', 'form_response.edit'],
  description: 'Records that the member is connected to the new mental health provider, with the provider and date. It closes the task that was waiting for it.',
  input: z.object({ decision_id: z.uuid().describe('The transition decision.'), connected_on: z.string().regex(/^\d{4}-\d{2}-\d{2}$/).describe('The day the member was connected.'), provider: z.string().trim().min(2, 'New provider is required.').max(200).describe('The new provider.'), note: z.string().trim().max(1000).optional().describe('How it was confirmed.') }),
  run: async (ctx, i) => {
    const d = await getRecord(ctx, 'transition_decision', i.decision_id);
    if (d.connected_on) throw badRequest('The connection is already recorded.');
    if (i.connected_on > todayOf(ctx)) throw fieldError('connected_on', 'The date cannot be in the future.');
    await sysUpdate(ctx, 'transition_decision', d.id, { connected_on: i.connected_on, connected_provider: i.provider, connected_by: ctx.user.id, connected_note: i.note ?? null });
    await closeTask(ctx, connectKey(d.id));
    await logEvent(ctx, 'transition_decision', d, 'update', `Connected to ${i.provider}`);
    return { id: d.id };
  },
});

defineAction({
  name: 'fill_destination_contact', title: 'Fill in the destination contact', effect: 'change', permission: ['form_response.edit'],
  description: 'Fills the destination plan fields of an open Transition of Care Tool from a verified contact.',
  input: z.object({ response_id: z.uuid().describe('The open Transition of Care Tool.'), contact_id: z.uuid().nullish().describe('The verified contact, when more than one applies.') }),
  run: (ctx, i) => fillDestination(ctx, i.response_id, i.contact_id),
});

defineAction({
  name: 'mark_destination_contact_verified', title: 'Verify a destination contact', effect: 'change', permission: ['destination_contact.edit'],
  description: 'Records that a named person checked a plan’s fax and telephone numbers against a source. Only verified contacts are put on the Transition of Care Tool.',
  input: z.object({ contact_id: z.uuid().describe('The destination contact.'), source: z.string().trim().min(3, 'Verification source is required.').max(250).describe('Where the numbers were checked.') }),
  run: async (ctx, i) => {
    const c = await getRecord(ctx, 'destination_contact', i.contact_id);
    if (!['fax', 'phone', 'toll_free', 'tty'].some((k) => c[k])) throw badRequest('Add at least one number first.');
    await sysUpdate(ctx, 'destination_contact', c.id, { source: i.source, verified_on: todayOf(ctx), verified_by: ctx.user.id });
    return { id: c.id };
  },
});

// Ticking the task off by hand does not connect the member: it opens again until the connection is recorded.
onRecordEvent(async ({ type, ctx, object, record }) => {
  if (object !== 'task' || type !== 'updated' || record.status !== 'done') return;
  const match = /^toc:([0-9a-f-]{36}):connect$/.exec(String(record.source_key ?? ''));
  if (!match) return;
  const [d] = await query<{ connected_on: string | null }>(`select connected_on from o_transition_decision where id = $1 and agency_id = $2 and deleted_at is null`, [match[1], ctx.agency.id]);
  if (d && !d.connected_on) await updateRecord(ctx, 'task', record.id, { status: 'open' }, { system: true });
});
