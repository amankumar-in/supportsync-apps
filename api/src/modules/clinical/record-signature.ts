// The member's signature, or that of whoever signs for them, on a note or a care plan (CLIN-076). Precedent: DocuSign inside Epic: the page to be signed is made
// from the record as it stands, the signer signs it on their own link, on a device handed over, or in ink, and nobody else types a name for them. It is the
// product's one e-signature engine; this file only writes the page, says who may sign, and puts the result on the record.
import { z } from 'zod';
import { query } from '../../db/client.js';
import { now } from '../../lib/clock.js';
import type { Ctx } from '../../lib/context.js';
import { badRequest, conflict } from '../../lib/errors.js';
import { defineAction, fieldError } from '../../platform/actions.js';
import { getRecord } from '../../platform/engine.js';
import type { RecordRow } from '../../platform/types.js';
import type { Block } from '../documents/doc-pdf.js';
import { createRequest, sendRequest, startInPerson, suggestSigners, type SignerInput } from '../documents/esign.js';
import { onRequestCompleted, onRequestDeclined } from '../documents/sign-events.js';
import { fingerprint } from '../documents/signed-doc.js';
import { plainOf } from '../documents/words.js';
import { closeTask, createTask, sysUpdate, todayOf } from './common.js';

type Kind = 'note' | 'care_plan';
const TITLE: Record<Kind, string> = { note: 'Visit note', care_plan: 'Care plan' };
const KIND = 'record_signature';

/** The page in words: the same parts as the fixed copy of the record, without its signature lines, because this page gets its own. */
function pageText(facts: Array<[string, string | null | undefined]>, blocks: Block[]): string {
  const out: string[] = [facts.filter(([, v]) => v).map(([k, v]) => `${k}: ${v}`).join('\n')]; let skip = false;
  for (const b of blocks) {
    if (b.kind === 'heading') { skip = b.text === 'Signatures'; if (!skip) out.push(`## ${b.text}`); continue; }
    if (skip || b.kind === 'signatures') continue;
    if (b.kind === 'about') out.push(b.text);
    else if (b.kind === 'words') out.push([b.lead && `**${b.lead}**`, plainOf(b.blocks)].filter(Boolean).join(' '));
    else out.push(b.rows.map((r) => `- ${r.map((cell, i) => (i && cell && b.head[i] ? `${b.head[i]}: ${cell}` : cell)).filter(Boolean).join('. ')}`).join('\n'));
  }
  return out.filter(Boolean).join('\n\n');
}

/** The words of a plan that is still being written. When they changed after the page was made, the signature belongs to other words. */
async function planWords(ctx: Ctx, planId: string): Promise<string> {
  const rows = await query<{ w: string }>(
    `select concat_ws('|', p.member_words, p.summary, p.preferences, p.culture, p.strengths, p.barriers, p.graduation) as w, 0 as o, null::timestamptz as at, p.id from o_care_plan p where p.agency_id = $1 and p.id = $2
     union all select concat_ws('|', g.goal, g.problem, g.member_words, g.measurable, g.target_date::text, g.objectives::text), 1, g.created_at, g.id from o_care_plan_goal g where g.agency_id = $1 and g.care_plan_id = $2 and g.deleted_at is null
     union all select concat_ws('|', i.description, i.due_date::text, i.responsible_type, i.responsible_name), 2, i.created_at, i.id from o_care_plan_intervention i where i.agency_id = $1 and i.care_plan_id = $2 and i.deleted_at is null and i.status <> 'cancelled'
     order by o, at, id`, [ctx.agency.id, planId]);
  return fingerprint(rows.map((r) => r.w).join('\n'));
}

/** Why nobody can sign this now, or null. */
function notNow(kind: Kind, r: RecordRow): string | null {
  if (!r.member_id) return 'This note is not about a member.';
  if (kind === 'note') return ['signed', 'amended', 'pending_cosign'].includes(String(r.status)) ? null : r.status === 'draft' ? 'Sign the note first. The member signs what you signed.' : 'This note is no longer current.';
  if (['superseded', 'closed'].includes(String(r.status))) return 'This version of the plan is no longer current.';
  return r.member_signed_at ? 'The member’s signature is already recorded.' : null;
}

interface Line { request_id: string; number: string; document_id: string; signed_document_id: string | null; status: string; name: string; relationship: string | null; signed_at: string | null; wants_paper: boolean; decline_reason: string | null }
async function linesOf(ctx: Ctx, kind: Kind, id: string): Promise<Line[]> {
  return query<Line>(`select r.id as request_id, r.number, r.document_id, r.signed_document_id, r.status, s.name, s.relationship, s.signed_at, s.wants_paper_at is not null as wants_paper, s.decline_reason
    from o_signature_request r join sig_signer s on s.request_id = r.id where r.agency_id = $1 and r.related_object = $2 and r.related_id::text = $3 and r.keys ->> 'kind' = $4 and r.deleted_at is null and r.status not in ('draft', 'voided', 'expired') order by r.created_at desc`, [ctx.agency.id, kind, id, KIND]);
}

async function signersFor(ctx: Ctx, kind: Kind, r: RecordRow) {
  const found = (await suggestSigners(ctx, String(r.member_id))).signers.filter((s) => s.kind === 'member' || s.kind === 'helper');
  // A restricted note is shown to the member alone: a helper's signature would hand them the note.
  const closed = kind === 'note' && (r.sensitive === true || ((r.sensitive_tags as string[] | null) ?? []).length > 0);
  return found.map((s) => (closed && s.kind === 'helper' && !s.blocked ? { ...s, blocked: 'This note is restricted. Only the member can sign it.' } : s)) as Array<Record<string, unknown> & { kind: string; name: string; contact_id?: string | null; blocked?: string | null; email?: string | null; phone?: string | null }>;
}

const which = { object: z.enum(['note', 'care_plan']).describe('What is signed.'), record_id: z.uuid('Record is required.').describe('The note or care plan.') };

defineAction({
  name: 'show_member_signature', title: 'Show member signature', effect: 'read', permission: ['member.view'],
  description: 'The member’s signature on a note or a care plan: who signed and when, what still waits, and who may sign.',
  input: z.object(which),
  run: async (ctx, i) => {
    const r = await getRecord(ctx, i.object, i.record_id); const why = notNow(i.object, r); const lines = await linesOf(ctx, i.object, i.record_id);
    const may = ctx.can('signature_request.create') && (i.object === 'note' ? ctx.can('note.edit') : ctx.can('care_plan.edit'));
    const signers = may && !why ? await signersFor(ctx, i.object, r) : [];
    return { may, why, lines: lines.map((l) => ({ ...l, waiting: !['completed', 'declined'].includes(l.status) && !l.signed_at })), signers: signers.map((s) => ({ key: String(s.contact_id ?? 'member'), name: s.name, member: s.kind === 'member', relationship: s.relationship ?? null, email: s.email ?? null, phone: s.phone ?? null, blocked: s.blocked ?? null })) };
  },
});

defineAction({
  name: 'ask_member_signature', title: 'Ask for member signature', effect: 'final', permission: ['signature_request.create'],
  description: 'Asks the member, or whoever signs for them, to sign a signed note or a care plan: by a private link, on this device, or on paper.',
  input: z.object({ ...which, signer: z.string().min(1, 'Signer is required.').describe('“member”, or the contact who signs for the member.'), delivery: z.enum(['send', 'in_person', 'paper']).describe('A private link, on this device, or on paper.') }),
  run: async (ctx, i) => {
    const r = await getRecord(ctx, i.object, i.record_id); const why = notNow(i.object, r); if (why) throw conflict(why);
    if (!ctx.can(i.object === 'note' ? 'note.edit' : 'care_plan.edit')) throw badRequest('Your role cannot ask for signatures on this record.');
    const open = (await linesOf(ctx, i.object, i.record_id)).find((l) => !l.signed_at && !['completed', 'declined'].includes(l.status));
    if (open) throw conflict(`${open.name} was already asked to sign (${open.number}).`);
    const signer = (await signersFor(ctx, i.object, r)).find((s) => (s.contact_id ?? 'member') === i.signer);
    if (!signer) throw fieldError('signer', 'Choose who signs.'); if (signer.blocked) throw fieldError('signer', String(signer.blocked));
    if (i.delivery === 'send' && !signer.email && !signer.phone) throw fieldError('delivery', `${signer.name} has no email address or phone number that may be used.`);
    const { KINDS } = await import('../documents/record-copies.js'); const copy = await KINDS[i.object]!.make(ctx, i.record_id); if (!copy?.document) throw badRequest('This record has nothing to sign yet.');
    const request = await createRequest(ctx, {
      title: i.object === 'note' ? `Visit note, ${copy.document.facts.find(([k]) => k === 'Date of service')?.[1] ?? r.number}` : `Care plan ${r.number}, version ${r.version}`, memberId: String(r.member_id), episodeId: (r.episode_id as string | null) ?? null,
      object: i.object, recordId: i.record_id, signers: [signer as unknown as SignerInput], payload: { kind: KIND, words: i.object === 'care_plan' ? await planWords(ctx, i.record_id) : null },
      text: { title: TITLE[i.object], body: pageText(copy.document.facts, copy.document.blocks), footer: copy.footer, category: 'clinical', language: 'en' },
    });
    if (copy.sensitive) await query(`update o_document set sensitive = true where id = $1 and agency_id = $2`, [request.document_id, ctx.agency.id]);
    const sent = await sendRequest(ctx, request.id, i.delivery === 'paper' ? { paper: true } : i.delivery === 'in_person' ? { inPerson: true } : {});
    const [line] = await query<{ id: string }>(`select id from sig_signer where agency_id = $1 and request_id = $2 limit 1`, [ctx.agency.id, request.id]);
    if (i.delivery === 'paper') await query(`update sig_signer set wants_paper_at = $3 where agency_id = $1 and request_id = $2`, [ctx.agency.id, request.id, now()]);
    await closeTask(ctx, `${i.object}:${i.record_id}:member_signature`);
    return { request_id: request.id, number: request.number, document_id: request.document_id, sign_path: i.delivery === 'in_person' ? (await startInPerson(ctx, request.id, line!.id)).url : null, link: i.delivery === 'send' ? sent.links[0]?.url ?? null : null, delivered: i.delivery === 'send' && Boolean(sent.links[0]?.delivered), refused: i.delivery === 'send' ? sent.links[0]?.refused ?? null : null };
  },
});

const ours = (request: { payload?: unknown; related_id?: unknown }) => (request.payload as { kind?: string } | null)?.kind === KIND && Boolean(request.related_id);

onRequestCompleted(async (ctx, request) => {
  if (!ours(request) || request.related_object !== 'care_plan') return;
  const plan = await getRecord(ctx, 'care_plan', String(request.related_id), { system: true }); if (plan.member_signed_at) return;
  const [signer] = await query<{ name: string; relationship: string | null; kind: string; signed_at: string; wants_paper_at: string | null }>(`select name, relationship, kind, signed_at, wants_paper_at from sig_signer where agency_id = $1 and request_id = $2 and signed_at is not null order by position limit 1`, [ctx.agency.id, request.id]); if (!signer) return;
  // The plan went on being written after the page was made: the signed page is kept, but it is no signature on the words that stand there now.
  const asked = (request.payload as { words?: string | null }).words;
  if (asked && !plan.approved_at && asked !== (await planWords(ctx, plan.id))) {
    await createTask(ctx, { subject: 'Ask for the care plan signature again', short: 'Ask for the signature again', description: 'The plan was changed after the page for the member was made.', assignee_id: (request.owner_id as string | null) ?? (plan.author_id as string | null), member_id: String(plan.member_id), episode_id: plan.episode_id as string | null, type: 'signature_needed', due_date: todayOf(ctx), source: 'Care plan', source_key: `care_plan:${plan.id}:member_signature` });
    return;
  }
  await sysUpdate(ctx, 'care_plan', plan.id, { member_signed_at: new Date(signer.signed_at).toISOString(), member_signer_name: signer.name, member_signer_relationship: signer.kind === 'member' ? null : signer.relationship, member_signature_method: signer.wants_paper_at ? 'written' : 'electronic', member_signature_note: null, member_declined_signature: false, member_decline_reason: null });
});

onRequestDeclined(async (ctx, request, signer, reason) => {
  if (!ours(request)) return; const kind = request.related_object as Kind; const r = await getRecord(ctx, kind, String(request.related_id), { system: true });
  if (kind === 'care_plan' && !r.member_signed_at) await sysUpdate(ctx, 'care_plan', r.id, { member_declined_signature: true, member_decline_reason: 'declined', member_signature_note: reason?.trim() || null });
  await createTask(ctx, { subject: `Find out why the signature on the ${TITLE[kind].toLowerCase()} was declined`, short: 'Ask about the signature', lines: [[TITLE[kind], String(r.number)]], assignee_id: request.owner_id as string | null, member_id: String(r.member_id), episode_id: r.episode_id as string | null, type: 'follow_up', due_date: todayOf(ctx), source: TITLE[kind], source_key: `${kind}:${r.id}:member_declined`, words: true });
  void signer;
});
